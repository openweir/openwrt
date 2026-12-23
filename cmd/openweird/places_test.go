package main

import (
	"context"
	"net/http"
	"path/filepath"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/openweir/openwrt/internal/control"
	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/router"
	"github.com/openweir/openwrt/internal/subscription"
)

// tracePlacer probes through a fake core: each trace address answers with body, and a probe holds
// its listener until release says.
func tracePlacer(t *testing.T, body func(url string) string, release <-chan struct{}) (*placer, *atomic.Int32) {
	t.Helper()
	var calls atomic.Int32
	p := newPlacer(exitplace.Open(filepath.Join(t.TempDir(), "exits.json")), func(ctx context.Context, slot control.ExitProbe, node string, do func(*http.Client) bool) bool {
		calls.Add(1)
		if release != nil {
			select {
			case <-release:
			case <-ctx.Done():
				return false
			}
		}
		return do(&http.Client{Transport: providerTransport(func(r *http.Request) (*http.Response, error) {
			if b := body(r.URL.String()); b != "" {
				return answer(200, b)
			}
			return answer(502, "")
		})})
	})
	return p, &calls
}

var unnamed = subscription.Node{ID: "node:0123456789abcdef0123456789abcdef", Name: "Premium 01", Protocol: "shadowsocks",
	Server: "203.0.113.70", Port: 8388, Outbound: map[string]any{"type": "ss"}}

// Two triggers for one node share one probe and its answer.
func TestTriggersForOneNodeShareAProbe(t *testing.T) {
	release := make(chan struct{})
	p, calls := tracePlacer(t, func(string) string { return "ip=203.0.113.7\nloc=JP\n" }, release)
	var wg sync.WaitGroup
	got := make([]exitplace.Exit, 2)
	wg.Add(1)
	go func() { defer wg.Done(); got[0], _ = p.probe(t.Context(), unnamed, time.Second) }()
	for deadline := time.Now().Add(5 * time.Second); calls.Load() == 0; time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("no probe started")
		}
	}
	wg.Add(1)
	go func() { defer wg.Done(); got[1], _ = p.probe(t.Context(), unnamed, time.Second) }()
	time.Sleep(100 * time.Millisecond)
	close(release)
	wg.Wait()
	if calls.Load() != 1 || got[0].Country != "JP" || got[0] != got[1] {
		t.Fatal(calls.Load(), got)
	}
	if e := p.store.Read().Exits[exitplace.NodeKey(unnamed)]; e.Country != "JP" || e.IP != "203.0.113.7" || e.At == 0 {
		t.Fatal(e)
	}
	p.mu.Lock()
	moved := p.moved
	p.mu.Unlock()
	if !moved {
		t.Fatal("a node that left 其他 did not move")
	}
}

// A probe that fails, or finds a country no region has, leaves nothing; the next trigger tries
// again.
func TestFailedProbesAreNotKept(t *testing.T) {
	reply := ""
	p, calls := tracePlacer(t, func(string) string { return reply }, nil)
	before := p.revision.Load()
	for _, body := range []string{"", "ip=203.0.113.7\nloc=XX\n", "ip=203.0.113.7\nloc=QQ\n", "ip=203.0.113.7\nloc=ZZ\n"} {
		reply = body
		if e, ok := p.probe(t.Context(), unnamed, time.Second); ok {
			t.Fatal(body, e)
		}
		if len(p.store.Read().Exits) != 0 {
			t.Fatal(body, p.store.Read().Exits)
		}
	}
	if calls.Load() != 4 || p.revision.Load() != before {
		t.Fatal(calls.Load(), p.revision.Load()-before)
	}
	reply = "ip=203.0.113.7\nloc=SG\n"
	if e, ok := p.probe(t.Context(), unnamed, time.Second); !ok || e.Country != "SG" || p.revision.Load() == before {
		t.Fatal(e, ok)
	}
}

// ip-api.com's limits hold back the next request of the kind for as long as it says.
func TestCityRequestsWaitOutTheLimit(t *testing.T) {
	var asked atomic.Int32
	p := newPlacer(exitplace.Open(filepath.Join(t.TempDir(), "exits.json")), func(ctx context.Context, slot control.ExitProbe, node string, do func(*http.Client) bool) bool {
		return do(&http.Client{Transport: providerTransport(func(r *http.Request) (*http.Response, error) {
			asked.Add(1)
			res, err := answer(200, `{"status":"success","countryCode":"JP","city":"Tokyo","lat":35.6893,"lon":139.6899,"query":"203.0.113.7"}`)
			res.Header = http.Header{"X-Rl": {"0"}, "X-Ttl": {"30"}}
			return res, err
		})})
	})
	if p.ask(t.Context(), "single", unnamed.ID, http.MethodGet, exitplace.CityURL("203.0.113.7", "en"), nil, "en", oneCity) {
		t.Fatal("the limit was not kept")
	}
	if p.store.Read().Unnamed("203.0.113.7", "en") {
		t.Fatal("the city of the answer was not kept")
	}
	if p.ask(t.Context(), "single", unnamed.ID, http.MethodGet, exitplace.CityURL("203.0.113.8", "en"), nil, "en", oneCity) || asked.Load() != 1 {
		t.Fatal("a request went out within the limit", asked.Load())
	}
}

// WARP leaves near what it connects through: in use, it is asked again whenever that may have
// changed, else like a node. It is in no region group, so the core has nothing to follow.
func TestWARPIsPlacedWhereItLeaves(t *testing.T) {
	reply := "ip=203.0.113.9\nloc=SG\n"
	p, calls := tracePlacer(t, func(string) string { return reply }, nil)
	used := []subscription.Node{unnamed, warpExit}
	names := func(nodes []subscription.Node) (out []string) {
		for _, n := range nodes {
			out = append(out, n.ID)
		}
		return out
	}
	p.switched()
	if got := names(p.due([]subscription.Node{unnamed}, time.Now())); !slices.Equal(got, []string{unnamed.ID}) {
		t.Fatal(got)
	}
	due := p.due(used, time.Now())
	if got := names(due); !slices.Equal(got, []string{unnamed.ID, router.WARP}) {
		t.Fatal(got)
	}
	before := p.revision.Load()
	if e, ok := p.probe(t.Context(), warpExit, time.Second); !ok || e.Country != "SG" || calls.Load() != 1 || p.revision.Load() == before || p.moved {
		t.Fatal(e, ok, calls.Load(), p.moved)
	}
	s := &app{places: p}
	if spot := s.exitSpots()[router.WARP]; spot == nil || spot.Country != "SG" {
		t.Fatal(spot)
	}
	p.probe(t.Context(), unnamed, time.Second)
	if got := p.due(used, time.Now()); len(got) != 0 {
		t.Fatal("asked again within half an hour", names(got))
	}
	for _, change := range []func(){p.switched, p.coreLoaded} {
		change()
		if got := names(p.due(used, time.Now())); !slices.Equal(got, []string{router.WARP}) {
			t.Fatal(got)
		}
	}
	if got := names(p.due(used, time.Now().Add(2*exitplace.Recent))); !slices.Equal(got, []string{unnamed.ID, router.WARP}) {
		t.Fatal(got)
	}
	reply = ""
	if _, ok := p.probe(t.Context(), warpExit, time.Second); ok || s.exitSpots()[router.WARP] == nil {
		t.Fatal("a probe that failed forgot where WARP leaves")
	}
}

func TestWARPIsInUseWhileARouteEndsInIt(t *testing.T) {
	nodes := map[string]subscription.Node{unnamed.ID: unnamed, router.WARP: warpExit}
	selected := map[string]string{"local:Proxy": "local:Auto", "local:Auto": unnamed.ID, "local:video": "local:site", "local:site": unnamed.ID}
	starts := []string{"local:Proxy", "local:video", "local:site"}
	if got := routeEnds(nodes, selected, starts); len(got) != 1 || got[0].ID != unnamed.ID {
		t.Fatal(got)
	}
	selected["local:site"] = router.WARP
	if got := routeEnds(nodes, selected, starts); len(got) != 2 || got[1].ID != router.WARP {
		t.Fatal(got)
	}
	delete(nodes, router.WARP)
	if got := routeEnds(nodes, selected, starts); len(got) != 1 {
		t.Fatal("WARP is in use while it is off", got)
	}
}
