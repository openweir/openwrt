package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/openweir/openwrt/internal/control"
	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/exits"
	"github.com/openweir/openwrt/internal/router"
)

func TestExitsViewMeshSecret(t *testing.T) {
	old := router.ExitsDir
	router.ExitsDir = t.TempDir()
	t.Cleanup(func() { router.ExitsDir = old })
	i := router.Intent{Policy: router.Policy{Mesh: []router.Mesh{{ID: "home", Kind: "tailscale"}, {ID: "work", Kind: "easytier"}}}}
	if err := router.SaveMeshSecret("home", "private-test-key"); err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(exitsView(i, nil, false))
	if err != nil || strings.Contains(string(b), "private-test-key") {
		t.Fatal("failed to encode public exit state", err)
	}
	var view struct {
		Mesh map[string]map[string]any `json:"mesh"`
	}
	if err := json.Unmarshal(b, &view); err != nil || view.Mesh["home"]["has_secret"] != true || view.Mesh["work"]["has_secret"] != false {
		t.Fatal(err, view)
	}
}

func TestMeshState(t *testing.T) {
	for _, tt := range []struct {
		state      string
		on, liveOK bool
		want       string
	}{
		{"online", true, true, "online"},
		{"needs-login", true, true, "waiting"},
		{"waiting", true, true, "waiting"},
		{"failed", true, true, "off"},
		{"starting", true, true, "connecting"},
		{"", true, true, "connecting"},
		{"online", false, true, ""},
		{"online", true, false, ""},
	} {
		i := router.Intent{Policy: router.Policy{Mesh: []router.Mesh{{ID: "home", Kind: "tailscale", Enabled: &tt.on}}}}
		var live []control.MeshStatus
		if tt.state != "" {
			live = []control.MeshStatus{{Name: "mesh:home", State: tt.state, Addresses: []string{"100.64.0.2/32", "fd00::2/128"}, PeerCount: 4}}
		}
		v := exitsView(i, live, tt.liveOK)["mesh"].(map[string]meshView)["home"]
		if v.State != tt.want {
			t.Fatal(tt, v)
		}
		if tt.want == "" || tt.state == "" {
			if v.Address != "" || v.Devices != 0 {
				t.Fatal(tt, v)
			}
		} else if v.Address != "100.64.0.2/32" || v.Devices != 4 {
			t.Fatal(tt, v)
		}
	}
}

func TestMeshAddresses(t *testing.T) {
	old := router.MeshDir
	router.MeshDir = t.TempDir()
	t.Cleanup(func() { router.MeshDir = old })
	dir := filepath.Join(router.MeshDir, "work")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "identity.public"), []byte("123456789a:0:public"), 0600); err != nil {
		t.Fatal(err)
	}
	i := router.Intent{Policy: router.Policy{Mesh: []router.Mesh{{ID: "work", Kind: "zerotier"}, {ID: "lab", Kind: "easytier"}}}}
	live := []control.MeshStatus{
		{Name: "mesh:lab", State: "online", Addresses: []string{"10.0.0.1/24"}, PeerCount: 2},
		{Name: "mesh:work", State: "online", NodeID: "abcdef0123", PeerCount: 3},
	}
	mesh := exitsView(i, live, true)["mesh"].(map[string]meshView)
	if mesh["work"].Address != "abcdef0123" || mesh["work"].Devices != 0 || mesh["lab"].Address != "10.0.0.1/24" || mesh["lab"].Devices != 0 {
		t.Fatal(mesh)
	}
	live[1].NodeID = ""
	if v := exitsView(i, live, true)["mesh"].(map[string]meshView)["work"]; v.Address != "123456789a" {
		t.Fatal(v)
	}
	if v := exitsView(i, nil, false)["mesh"].(map[string]meshView)["work"]; v.NodeID != "123456789a" || v.Address != "" {
		t.Fatal(v)
	}
}

func TestMeshLogin(t *testing.T) {
	status := router.Status{Phase: "running"}
	status.Intent.Policy.Mesh = []router.Mesh{
		{ID: "home", Kind: "tailscale"}, {ID: "work", Kind: "zerotier"},
		{ID: "disabled", Kind: "tailscale", Enabled: new(bool)}, {ID: "lab", Kind: "easytier"},
	}
	unexpected := func(context.Context, string) (string, error) {
		t.Fatal("unexpected login")
		return "", nil
	}
	for _, id := range []string{"unknown", "disabled", "lab"} {
		if _, err := meshLogin(t.Context(), status, id, unexpected); err == nil {
			t.Fatal(id)
		}
	}
	for _, raw := range []string{"http://example.org", "//example.org", "https:opaque", "https:///login", "https://:443", ""} {
		login := func(context.Context, string) (string, error) { return raw, nil }
		if _, err := meshLogin(t.Context(), status, "home", login); err != exits.ErrMeshLogin {
			t.Fatal(raw, err)
		}
	}
	for _, id := range []string{"home", "work"} {
		const link = "https://example.org/login?token=abc"
		got, err := meshLogin(t.Context(), status, id, func(ctx context.Context, name string) (string, error) {
			if _, ok := ctx.Deadline(); !ok || name != "mesh:"+id {
				t.Fatal(name, ok)
			}
			return link, nil
		})
		if err != nil || got["url"] != link {
			t.Fatal(got, err)
		}
	}
	status.Phase = "stopped"
	if _, err := meshLogin(t.Context(), status, "home", unexpected); err == nil {
		t.Fatal("login while stopped")
	}
}

// warpServer answers WARP registrations, each POST with a device of its own; status refuses them, and
// the answers to the next lost ones do not arrive.
type warpServer struct {
	calls  []string
	made   int
	status int
	lost   int
}

func (w *warpServer) client() *http.Client {
	return &http.Client{Transport: providerTransport(func(r *http.Request) (*http.Response, error) {
		id := path.Base(r.URL.Path)
		w.calls = append(w.calls, r.Method+" "+id)
		if w.status != 0 {
			return answer(w.status, "{}")
		}
		if w.lost > 0 {
			w.lost--
			return nil, io.ErrUnexpectedEOF
		}
		if r.Method == http.MethodPost {
			w.made++
			id = fmt.Sprintf("device-%p-%d", w, w.made)
		}
		return answer(200, `{"id":"`+id+`","token":"token","warp_enabled":true,"config":{"client_id":"U4An","peers":[{"public_key":"cGVlcg==","endpoint":{"v4":"192.0.2.7:0"}}],"interface":{"addresses":{"v4":"192.0.2.1"}}}}`)
	})}
}

func TestWARPRegistration(t *testing.T) {
	old, house := router.ExitsDir, chainClient
	router.ExitsDir = t.TempDir()
	t.Cleanup(func() { router.ExitsDir, chainClient = old, house })
	home, core := &warpServer{status: http.StatusTooManyRequests}, &warpServer{}
	chainClient = func(bool) *http.Client { return home.client() }
	var outbounds []string
	known := true
	s := &app{places: newPlacer(exitplace.Open(filepath.Join(t.TempDir(), "exits.json")), func(_ context.Context, _ control.ExitProbe, outbound string, do func(*http.Client) bool) bool {
		outbounds = append(outbounds, outbound)
		return known && do(core.client())
	})}
	register := func(running bool, via string, again bool) error {
		t.Helper()
		err := s.registerWARP(t.Context(), running, via, exitArgs{Protocol: exits.ProtocolWireGuard, Again: again})
		if len(s.places.slots) != exitplace.Slots {
			t.Fatal("a probe slot was not released", len(s.places.slots))
		}
		return err
	}
	account := func() string { a, _ := router.ReadWARP(); return a.ID }

	// Refused: the reason stays until a registration succeeds.
	if err := register(false, "", false); !errors.Is(err, exits.ErrWarpRateLimited) || len(outbounds) != 0 {
		t.Fatal(err, outbounds)
	}
	if v := warpState(); v.Registered || v.Failure == nil || v.Failure.Error != "warp_rate_limited" || v.Failure.At.IsZero() {
		t.Fatal(v)
	}
	home.status = 0
	if err := register(true, "", false); err != nil {
		t.Fatal(err)
	}
	if v := warpState(); !v.Registered || v.Failure != nil {
		t.Fatal(v)
	}
	saved := account()

	// Another protocol keeps the device; 重新注册 replaces it, through WARP's own way out, and only
	// once the new one is there.
	home.calls = nil
	if err := register(true, "", false); err != nil || account() != saved || !slices.Equal(home.calls, []string{"PATCH " + saved}) {
		t.Fatal(err, account(), home.calls)
	}
	home.status = http.StatusForbidden
	if err := register(true, "", false); !errors.Is(err, exits.ErrWarpRegistration) || warpState().Failure != nil {
		t.Fatal("a protocol the device could not take is no failed registration", err)
	}
	// An answer that got lost: the device's key may be another one now, so it gets a third.
	key := func() string { a, _ := router.ReadWARP(); return a.PrivateKey }
	before := key()
	home.status, home.lost, home.calls = 0, 1, nil
	if err := register(true, "", false); !errors.Is(err, exits.ErrWarpUnreachable) || account() != saved || key() == before || warpState().Failure != nil ||
		!slices.Equal(home.calls, []string{"PATCH " + saved, "PATCH " + saved}) {
		t.Fatal(err, account(), home.calls, warpState())
	}
	before = key()
	home.lost = 2
	if err := register(true, "", false); !errors.Is(err, exits.ErrWarpUnreachable) || key() != before || warpState().Failure == nil {
		t.Fatal("a device whose key is unknown offers another registration", err, warpState())
	}
	core.status, home.status, home.calls = http.StatusForbidden, 0, nil
	if err := register(true, "local:Auto", true); !errors.Is(err, exits.ErrWarpRegistration) || account() != saved || len(home.calls) != 0 || !slices.Equal(outbounds, []string{"local:Auto"}) {
		t.Fatal(err, account(), home.calls, outbounds)
	}
	if v := warpState(); !v.Registered || v.Failure == nil {
		t.Fatal(v)
	}
	core.status = 0
	if err := register(true, "local:Auto", true); err != nil || account() == saved || warpState().Failure != nil || core.calls[len(core.calls)-1] != "POST reg" {
		t.Fatal(err, account(), core.calls)
	}
	// A core that does not have the way yet leaves it to the house's.
	known = false
	if err := register(true, "local:Auto", true); err != nil || !slices.Equal(home.calls, []string{"POST reg"}) {
		t.Fatal(err, home.calls)
	}
	// A task that was stopped is no failure.
	stopped, stop := context.WithCancel(t.Context())
	stop()
	chainClient = func(bool) *http.Client {
		return &http.Client{Transport: providerTransport(func(r *http.Request) (*http.Response, error) { return nil, r.Context().Err() })}
	}
	if err := s.registerWARP(stopped, false, "", exitArgs{Protocol: exits.ProtocolWireGuard, Again: true}); err == nil || warpState().Failure != nil {
		t.Fatal(err, warpState())
	}
}

func TestWARPCheck(t *testing.T) {
	reply := "ip=203.0.113.9\nloc=SG\nwarp=on\n"
	var outbounds []string
	s := &app{places: newPlacer(exitplace.Open(filepath.Join(t.TempDir(), "exits.json")), func(_ context.Context, _ control.ExitProbe, outbound string, do func(*http.Client) bool) bool {
		outbounds = append(outbounds, outbound)
		return do(&http.Client{Transport: providerTransport(func(r *http.Request) (*http.Response, error) {
			if strings.Contains(r.URL.Host, "ip-api.com") {
				return answer(200, `{"status":"success","countryCode":"SG","city":"Singapore","lat":1.35,"lon":103.8,"query":"203.0.113.9"}`)
			}
			if reply == "" {
				return answer(502, "")
			}
			return answer(200, reply)
		})})
	})}
	measure := func(_ context.Context, name, _ string, _ time.Duration) (control.Latency, error) {
		if name != router.WARP {
			t.Fatal(name)
		}
		return control.Latency{Delay: 212, Measured: 1}, nil
	}
	got, err := s.checkWARP(t.Context(), measure)
	if err != nil || got != (warpCheck{IP: "203.0.113.9", Country: "SG", City: "Singapore", Delay: 212}) {
		t.Fatal(got, err)
	}
	if !slices.Equal(outbounds, []string{router.WARP, router.WARP}) {
		t.Fatal(outbounds)
	}
	if spot := s.exitSpots()[router.WARP]; spot == nil || spot.Country != "SG" || spot.City != "Singapore" {
		t.Fatal("the map does not show what the check found", spot)
	}
	reply = ""
	if _, err = s.checkWARP(t.Context(), measure); !errors.Is(err, exits.ErrWarpCheck) || len(s.places.slots) != exitplace.Slots {
		t.Fatal(err, len(s.places.slots))
	}
	// Without a free slot it waits, and gives up with its task.
	for range exitplace.Slots {
		<-s.places.slots
	}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if _, err = s.checkWARP(ctx, measure); !errors.Is(err, exits.ErrWarpCheck) || len(s.places.slots) != 0 {
		t.Fatal(err, len(s.places.slots))
	}

	stopped := &app{busy: map[string]bool{}, jobs: map[string]job{}}
	if out, err := stopped.exitWrite(t.Context(), router.Status{Phase: "direct"}, request{Action: "warp_check"}); err == nil || err.Error() != "core is not running" || out != nil || len(stopped.jobs) != 0 {
		t.Fatal(out, err)
	}
}
