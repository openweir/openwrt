package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/openweir/openwrt/internal/control"
	"github.com/openweir/openwrt/internal/exits"
	"github.com/openweir/openwrt/internal/router"
	"github.com/openweir/openwrt/internal/subscription"
)

func TestTCPProbeOnlyDialsAnImportedNodeOnce(t *testing.T) {
	l, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	l.SetDeadline(time.Now().Add(3 * time.Second))
	id := "node:00000000000000000000000000000001"
	if _, err := probeIDs(json.RawMessage(`{"nodes":["` + id + `"],"port":1234}`)); err == nil {
		t.Fatal("accepted untrusted endpoint")
	}
	ids, err := probeIDs(json.RawMessage(`{"nodes":["` + id + `"]}`))
	if err != nil {
		t.Fatal(err)
	}
	n := subscription.Node{ID: id, Protocol: "snell", Server: "127.0.0.1", Port: l.Addr().(*net.TCPAddr).Port}
	profile := subscription.Profile{Nodes: []subscription.Node{n}}
	if _, err := probeTargets(profile, []string{"node:00000000000000000000000000000002"}); err == nil {
		t.Fatal("accepted unknown node")
	}
	nodes, err := probeTargets(profile, ids)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if r := measureDirect(ctx, nodes[id], false); r.Error != "" || r.Latency == nil || r.Latency.Measured == 0 {
		t.Fatalf("no measurement: %+v", r)
	}
	c, err := l.AcceptTCP()
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.SetReadDeadline(time.Now().Add(time.Second))
	if n, err := c.Read(make([]byte, 1)); n != 0 || err != io.EOF {
		t.Fatalf("probe sent application traffic: %d %v", n, err)
	}
	n.Protocol = "tuic"
	if r := measureDirect(ctx, n, false); r.Error != "not_applicable" || r.Latency != nil {
		t.Fatal("UDP-only node measured")
	}
	l.SetDeadline(time.Now())
	if extra, err := l.Accept(); err == nil {
		extra.Close()
		t.Fatal("unexpected extra dial")
	}
}

func TestProbeMethodsStaySeparateAndLateWorkersCannotPublish(t *testing.T) {
	set := new(probeSet)
	first := subscription.Profile{Nodes: []subscription.Node{{ID: "node"}, {ID: "1"}}}
	second := subscription.Profile{Nodes: []subscription.Node{{ID: "new"}}}
	parent, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	for i, method := range []string{"connect", "tcp", "icmp"} {
		ctx, stop := set.begin(parent)
		err := set.run(ctx, method, []string{"node"}, func(context.Context, string) probeResult {
			return probeResult{Latency: &control.Latency{Delay: uint64(i + 1)}}
		}, nil)
		stop()
		if err != nil {
			t.Fatal(err)
		}
	}
	for i, method := range []string{"url", "tcp", "icmp"} {
		results, err := set.snapshot(first, method)
		if err != nil || results["node"].Latency == nil || results["node"].Latency.Delay != uint64(i+1) {
			t.Fatalf("wrong results for %q: %v", method, results)
		}
	}
	if _, err := set.snapshot(first, "bogus"); err == nil {
		t.Fatal("accepted invalid method")
	}
	ids := []string{"1", "2", "3", "4", "5", "6", "7", "8"}
	old, stopOld := set.begin(parent)
	defer stopOld()
	started := make(chan bool, 8)
	release := make(chan struct{})
	done := make(chan error, 1)
	go func() {
		done <- set.run(old, "connect", ids, func(ctx context.Context, id string) probeResult {
			started <- true
			select {
			case <-release:
			case <-parent.Done():
			}
			return probeResult{Node: id}
		}, nil)
	}()
	for range 4 {
		select {
		case <-started:
		case <-parent.Done():
			t.Fatal("workers did not start")
		}
	}
	current, stop := set.begin(parent)
	defer stop()
	newDone := make(chan error, 1)
	go func() {
		newDone <- set.run(current, "tcp", []string{"new"}, func(ctx context.Context, id string) probeResult {
			return probeResult{Node: id}
		}, nil)
	}()
	select {
	case <-newDone:
		t.Fatal("concurrent batches exceeded 4 connections")
	case <-time.After(20 * time.Millisecond):
	}
	close(release)
	if !errors.Is(<-done, context.Canceled) || <-newDone != nil {
		t.Fatal("incorrect replacement outcome")
	}
	set.stop()
	results, _ := set.snapshot(second, "tcp")
	if len(results) != 1 || results["new"].Node != "new" {
		t.Fatal(results)
	}
	if results, _ := set.snapshot(first, "connect"); len(results) != 1 || results["node"].Latency == nil {
		t.Fatal("switch lost the previous measurement or published cancelled work", results)
	}
}

func TestProbePersistenceAndDirectFallback(t *testing.T) {
	store := subscription.OpenStore(t.TempDir())
	path := filepath.Join(t.TempDir(), "private", "latencies.json")
	profiles := map[string]subscription.Profile{}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	for _, source := range []string{"first", "second"} {
		if err := store.Configure(subscription.Source{ID: source, Name: source, Kind: "file"}); err != nil {
			t.Fatal(err)
		}
		_, err := (subscription.Fetcher{}).Refresh(t.Context(), store, source, []byte("http://"+listener.Addr().String()+"#"+source), subscription.Policy{})
		if err != nil {
			t.Fatal(err)
		}
		profile, err := store.Load(source)
		if err != nil {
			t.Fatal(err)
		}
		profiles[source] = profile
	}
	s := &app{m: router.New(router.Disk{Path: filepath.Join(t.TempDir(), "intent.json")}, nil, router.DefaultTiming), sys: router.NewSystem()}
	if _, err := selectInitialSource(s.m, store, "first"); err != nil {
		t.Fatal(err)
	}
	if err := s.tests.open(path, store); err != nil {
		t.Fatal(err)
	}
	for _, source := range []string{"first", "second"} {
		if source == "second" {
			listener.Close()
		}
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
		err := s.testSource(ctx, source, "connect", router.DefaultLatency(), nil)
		cancel()
		if err != nil {
			t.Fatal(err)
		}
	}
	first := profiles["first"].Nodes[0].ID
	second := profiles["second"].Nodes[0].ID
	if err := s.tests.run(t.Context(), "tcp", []string{first, second}, func(context.Context, string) probeResult {
		return probeResult{Latency: &control.Latency{Delay: 42, Measured: 123}}
	}, nil); err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"start", "stop"} {
		if _, err := s.handle(t.Context(), method, request{}); err != nil {
			t.Fatal(err)
		}
	}
	for _, source := range []string{"", "second"} {
		v, err := s.handle(t.Context(), "latencies", request{Source: source, Method: "connect"})
		if err != nil {
			t.Fatal(err)
		}
		id := first
		if source != "" {
			id = second
		}
		if got := v.(map[string]probeResult); len(got) != 1 || got[id].Node != id {
			t.Fatal(got)
		}
	}
	restarted := new(app)
	restored := &restarted.tests
	if err := restored.open(path, store); err != nil {
		t.Fatal(err)
	}
	for source, profile := range profiles {
		id := profile.Nodes[0].ID
		results, err := restored.snapshot(profile, "url")
		if err != nil || len(results) != 1 || results[id].Fallback != "tcp" || results[id].Measured == 0 || (results[id].Error != "") != (source == "second") {
			t.Fatal(source, results, err)
		}
		tcp, err := restored.snapshot(profile, "tcp")
		if err != nil || len(tcp) != 1 || tcp[id].Latency == nil || tcp[id].Latency.Delay != 42 || tcp[id].Measured != 123 {
			t.Fatal(tcp, err)
		}
	}
	t.Setenv("PATH", t.TempDir())
	if got := restarted.delays(t.Context(), profiles["first"]); len(got) != 1 || got[first] == 0 {
		t.Fatal(got)
	}
	if got := restarted.delays(t.Context(), profiles["second"]); len(got) != 0 {
		t.Fatal(got)
	}
	if err := store.Revoke("first"); err != nil {
		t.Fatal(err)
	}
	if err := restored.save(); err != nil {
		t.Fatal(err)
	}
	var disk map[string]map[string]probeResult
	b, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(b, &disk) != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"connect", "tcp"} {
		if len(disk[method]) != 1 || disk[method][second].Node != second {
			t.Fatal(disk)
		}
	}
}

func TestConnectUsesRunningCoreOnly(t *testing.T) {
	n := subscription.Node{ID: "node", Protocol: "tuic"}
	calls := 0
	core := func(_ context.Context, id, url string, d time.Duration) (control.Latency, error) {
		calls++
		if id != n.ID || url != "target" || d != time.Second {
			t.Fatal(id, url, d)
		}
		return control.Latency{Measured: 123, Delay: 64}, nil
	}
	for _, method := range []string{"connect", "tcp", "icmp"} {
		r := measureNode(t.Context(), n, method, "target", time.Second, core, subscription.CoreFeatures{})
		if method == "connect" {
			if r.Latency == nil || r.Latency.Delay != 64 || r.Fallback != "" {
				t.Fatal(r)
			}
		} else if r.Error != "not_applicable" || r.Fallback != "" {
			t.Fatal(r)
		}
	}
	r := measureNode(t.Context(), n, "connect", "target", time.Second, nil, subscription.CoreFeatures{})
	if r.Fallback != "tcp" || r.Error != "not_applicable" || calls != 1 {
		t.Fatal(r, calls)
	}
}

func TestEchoPackets(t *testing.T) {
	if method, e := probeMethod("url"); e != nil || method != "connect" {
		t.Fatal(method, e)
	}
	if r := measureDirect(t.Context(), subscription.Node{}, true); r.Error != "not_applicable" {
		t.Fatal(r)
	}
	for _, v4 := range []bool{true, false} {
		request := echoRequest(v4)
		reply := append([]byte(nil), request...)
		if v4 {
			var sum int
			for j := 0; j < len(request); j += 2 {
				sum += int(binary.BigEndian.Uint16(request[j:]))
			}
			if sum%65535 != 0 || request[0] != 8 {
				t.Fatal(request)
			}
			reply[0] = 0
		} else {
			if request[0] != 128 {
				t.Fatal(request)
			}
			reply[0] = 129
		}
		if !echoReply(request, reply) || echoReply(request, request) || echoReply(request, reply[:4]) {
			t.Fatal(reply)
		}
		reply[7] ^= 1
		if echoReply(request, reply) {
			t.Fatal("accepted a different echo")
		}
	}
}

func TestLocalEcho(t *testing.T) {
	ctx, end := context.WithTimeout(t.Context(), time.Second)
	defer end()
	_, err := ping(ctx, netip.MustParseAddr("127.0.0.1"))
	if errors.Is(err, os.ErrPermission) {
		t.Skip(err)
	}
	if err != nil {
		t.Fatal(err)
	}
}

func TestConnectSplitsImportedNodesByCoreMembership(t *testing.T) {
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	running := true
	present := map[string]bool{"loaded": true}
	calls := 0
	connect := func(_ context.Context, id, _ string, _ time.Duration) (control.Latency, error) {
		calls++
		if id != "loaded" {
			t.Fatal(id)
		}
		return control.Latency{Measured: 123, Delay: 27}, nil
	}
	measure := func(id string) probeResult {
		n := subscription.Node{ID: id, Protocol: "http", Server: "127.0.0.1", Port: l.Addr().(*net.TCPAddr).Port}
		return measureImported(t.Context(), n, "connect", "target", time.Second, connect, subscription.CoreFeatures{}, present, func() bool { return running })
	}
	if r := measure("loaded"); r.Fallback != "" || r.Latency == nil || r.Latency.Delay != 27 {
		t.Fatal(r)
	}
	if r := measure("absent"); r.Fallback != "tcp" || r.Latency == nil {
		t.Fatal(r)
	}
	running = false
	if r := measure("loaded"); r.Fallback != "tcp" || r.Latency == nil || calls != 1 {
		t.Fatal(r, calls)
	}
}

// WARP has no server of its own to dial: without the running core it is not measured, nor recorded.
func TestWARPIsMeasuredThroughTheRunningCoreOnly(t *testing.T) {
	node := "node:0123456789abcdef0123456789abcdef"
	ids, err := probeIDs(json.RawMessage(`{"nodes":["` + node + `","exit:warp"]}`))
	if err != nil || !slices.Equal(ids, []string{node, router.WARP}) {
		t.Fatal(ids, err)
	}
	for _, bad := range []string{`{"nodes":["exit:warp","exit:warp"]}`, `{"nodes":["exit:vpngate"]}`, `{"nodes":["local:Proxy"]}`} {
		if _, err = probeIDs(json.RawMessage(bad)); err == nil {
			t.Fatal(bad)
		}
	}
	targets, err := probeTargets(subscription.Profile{Nodes: []subscription.Node{{ID: node}}}, ids)
	if err != nil || targets[router.WARP].ID != router.WARP {
		t.Fatal(targets, err)
	}
	if got := measured(ids, true); !slices.Equal(got, ids) {
		t.Fatal(got)
	}
	if got := measured(ids, false); !slices.Equal(got, []string{node}) || len(ids) != 2 || ids[1] != router.WARP {
		t.Fatal(got, ids)
	}
	running := true
	connect := func(_ context.Context, id, _ string, _ time.Duration) (control.Latency, error) {
		if id != router.WARP {
			t.Fatal(id)
		}
		return control.Latency{Measured: 123, Delay: 186}, nil
	}
	measure := func() probeResult {
		return measureImported(t.Context(), warpExit, "connect", "target", time.Second, connect, subscription.CoreFeatures{}, map[string]bool{router.WARP: true}, func() bool { return running })
	}
	if r := measure(); r.Latency == nil || r.Latency.Delay != 186 || r.Fallback != "" {
		t.Fatal(r)
	}
	running = false
	if r := measure(); r.Latency != nil || r.Fallback != "" || r.Error == "" {
		t.Fatal(r)
	}

	store := subscription.OpenStore(t.TempDir())
	if err = store.Configure(subscription.Source{ID: "first", Name: "first", Kind: "file"}); err != nil {
		t.Fatal(err)
	}
	if _, err = (subscription.Fetcher{}).Refresh(t.Context(), store, "first", []byte("http://127.0.0.1:1#first"), subscription.Policy{}); err != nil {
		t.Fatal(err)
	}
	s := &app{m: router.New(router.Disk{Path: filepath.Join(t.TempDir(), "intent.json")}, nil, router.DefaultTiming), sys: router.NewSystem()}
	if _, err = selectInitialSource(s.m, store, "first"); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "latencies.json")
	if err = s.tests.open(path, store); err != nil {
		t.Fatal(err)
	}
	results := func(set *probeSet) map[string]probeResult {
		t.Helper()
		got, err := set.snapshot(subscription.Profile{}, "connect")
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	if err = s.testSource(t.Context(), "first", "connect", router.DefaultLatency(), []string{router.WARP}); err != nil || len(results(&s.tests)) != 0 {
		t.Fatal("a stopped core measured WARP", results(&s.tests), err)
	}
	if err = s.tests.run(t.Context(), "connect", []string{router.WARP}, func(context.Context, string) probeResult {
		return probeResult{Latency: &control.Latency{Delay: 186, Measured: 123}}
	}, nil); err != nil {
		t.Fatal(err)
	}
	restarted := new(app)
	if err = restarted.tests.open(path, store); err != nil {
		t.Fatal(err)
	}
	if got := results(&restarted.tests); got[router.WARP].Latency == nil || got[router.WARP].Latency.Delay != 186 {
		t.Fatal(got)
	}
}

// A choice is checked against what the pages offer: WARP by the profile the core has, a node it
// cannot use by its own message.
func TestOfferedMembers(t *testing.T) {
	old := router.ExitsDir
	router.ExitsDir = t.TempDir()
	t.Cleanup(func() { router.ExitsDir = old })
	if err := router.SaveWARP(exits.Account{Protocol: exits.ProtocolMASQUE, PrivateKey: "YQ==", PeerPublicKey: "peer", AddressV4: "192.0.2.1", Endpoint: "192.0.2.2:443"}); err != nil {
		t.Fatal(err)
	}
	p := subscription.Profile{Source: "alpha", Final: "group:main",
		Nodes: []subscription.Node{{ID: "node:hk", Outbound: map[string]any{}}, {ID: "node:jp", Protocol: "nowhere", Outbound: map[string]any{"dialer-proxy": "group:front"}}},
		Groups: []subscription.Group{
			{ID: "group:main", Kind: "selector", Members: []string{"node:hk", "node:jp"}},
			{ID: "group:front", Kind: "selector", Members: []string{"node:hk"}},
			{ID: "group:auto", Kind: "urltest", Members: []string{"node:hk"}},
		}}
	i := router.Intent{Source: "alpha", Mode: "smart", Policy: router.Policy{PlanID: router.SubscriptionPlan, Exits: &router.Exits{WARP: &router.WARPExit{Enabled: true}}}}
	i.WARPRoute(p).Offer(p.Groups)
	usable := router.Usable(p, func(n subscription.Node) bool { return n.Protocol == "nowhere" })
	if slices.Contains(p.Groups[1].Members, router.WARP) {
		t.Fatal("the group WARP passes through offers it", p.Groups[1])
	}
	for _, c := range []struct {
		group, member string
		want          bool
	}{
		{"group:main", router.WARP, true},
		{"group:front", router.WARP, true},
		{"group:auto", router.WARP, false},
		{"group:main", "node:jp", true},
		{"group:main", "group:front", false},
		{"group:gone", "node:hk", false},
		{router.Global, router.WARP, true},
		{router.Global, "local:Auto", true},
		{router.Global, "node:hk", true},
		{router.Global, "", false},
		{router.Local, "node:hk", false},
	} {
		if got := offered(i, p, usable, c.group, c.member); got != c.want {
			t.Fatal(c)
		}
	}
	i.Policy.Exits.WARP.Enabled = false
	for _, group := range []string{"group:main", router.Global} {
		if offered(i, p, usable, group, router.WARP) {
			t.Fatal(group, "offers WARP while it is off")
		}
	}
}
