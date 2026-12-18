package router

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/openweir/openwrt/internal/subscription"
)

func TestLatencySettings(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	l := ReadLatency(t.Context())
	if l != (LatencySettings{"connect", 600, 3, 0, "http://www.gstatic.com/generate_204"}) || l.Validate() != nil {
		t.Fatal(l)
	}
	if err := os.WriteFile(filepath.Join(dir, "uci"), []byte("#!/bin/sh\ncase $3 in *.latency_method) echo url;; *.latency_timeout) echo 7;; esac\n"), 0755); err != nil {
		t.Fatal(err)
	}
	if got := ReadLatency(t.Context()); got.Method != "connect" || got.Timeout != 7 {
		t.Fatal(got)
	}
	for _, bad := range []func(*LatencySettings){
		func(s *LatencySettings) { s.Method = "udp" },
		func(s *LatencySettings) { s.URL = "https:///foo" },
		func(s *LatencySettings) { s.URL = "file://host" },
		func(s *LatencySettings) { s.Timeout = 0 },
		func(s *LatencySettings) { s.Timeout = 31 },
		func(s *LatencySettings) { s.Interval = 29 },
		func(s *LatencySettings) { s.Interval = 86401 },
		func(s *LatencySettings) { s.Tolerance = -1 },
		func(s *LatencySettings) { s.Tolerance = 5001 },
	} {
		v := l
		bad(&v)
		if v.Validate() == nil {
			t.Fatal(v)
		}
	}
	for _, v := range []LatencySettings{{"icmp", 30, 1, 0, "https://example.org"}, {"tcp", 86400, 30, 5000, "http://example.org"}} {
		if v.Validate() != nil {
			t.Fatal(v)
		}
	}
}

func TestAutomaticGroupSettings(t *testing.T) {
	p, r := placedProfile(t), bundledRouting(t)
	i := initial()
	i.Source = p.Source
	n := Network{Method: "tproxy", Resolver: "192.0.2.53", Latency: LatencySettings{"tcp", 456, 7, 39, "https://example.org/test"}}
	check := func(g map[string]any, kind string, override string) {
		t.Helper()
		for k, v := range map[string]any{"url": n.Latency.URL, "interval": 456, "timeout": 7000, "tolerance": 39} {
			if k == override {
				v = map[string]any{"url": "https://user.example", "interval": 90, "timeout": 1500, "tolerance": 0}[k]
			}
			if k == "tolerance" && kind != "urltest" {
				v = nil
			}
			if g[k] != v {
				t.Fatalf("%s want %v in %v", k, v, g)
			}
		}
	}
	compiled := func(i Intent) map[string]map[string]any {
		return groupsOf(configForTest(t, i, compose(i, p, nil, r), n))
	}
	check(compiled(i)[autoGroup], "urltest", "")
	for _, kind := range []string{"urltest", "fallback", "loadbalance"} {
		own := p
		own.Local = false
		own.Groups = []subscription.Group{{ID: "group:auto", Name: "Own", Kind: kind, Members: []string{p.Nodes[0].ID}, Options: map[string]any{"url": "https://provider.example", "interval": 33, "timeout": 4000, "tolerance": 100}}}
		own.Final = "group:auto"
		sub := i
		sub.Policy.PlanID = SubscriptionPlan
		check(groupsOf(configForTest(t, sub, own, n))["group:auto"], kind, "")
		if len(SubscriptionCopy(own).Groups[0].Options) != 0 {
			t.Fatal("copied provider probe settings")
		}
		for key, value := range map[string]any{"url": "https://user.example", "interval": 90, "timeout": 1500, "tolerance": 0} {
			g := LocalGroup{ID: "local:test", Name: "Test", Kind: kind, All: true, Options: map[string]any{key: value}}
			for _, id := range []string{DefaultPlan, "mine"} {
				gs := compiled(usePlan(i, Plan{ID: id, Edited: id == DefaultPlan, Groups: []LocalGroup{g}}))
				check(gs[g.ID], kind, key)
				check(gs["region:HK"], "urltest", "")
			}
		}
	}
}

func TestRegionFollow(t *testing.T) {
	p := placedProfile(t)
	a, b := p.Nodes[0].ID, p.Nodes[2].ID
	const group = "group:watch"
	p.Groups = []subscription.Group{{ID: group, Kind: "selector", Members: []string{b, a}}}
	i := initial()
	i.Source = p.Source
	i.Policy.PlanID = SubscriptionPlan
	disk := Disk{Path: filepath.Join(t.TempDir(), "intent.json")}
	if e := disk.Save(i); e != nil {
		t.Fatal(e)
	}
	m := New(disk, fakeService{}, DefaultTiming)
	choose := func() {
		if _, e := m.ChooseRegion(m.Status().Intent, group, "HK", p, map[string]uint64{b: 25}); e != nil {
			t.Fatal(e)
		}
	}
	check := func(node, follow string) {
		t.Helper()
		g := m.GroupState(i.Source)[group]
		if g.Saved != node || g.Follow != follow {
			t.Fatal(g)
		}
	}
	choose()
	m = New(disk, fakeService{}, DefaultTiming)
	check(b, "HK")
	refresh := func(d map[string]uint64) {
		if e := m.FollowRegions(m.Status().Intent, p, d); e != nil {
			t.Fatal(e)
		}
	}
	refresh(map[string]uint64{a: 10, b: 15})
	check(a, "HK")
	old := m.Status().Intent
	if _, e := m.Choose(m.Status().Intent, group, b); e != nil {
		t.Fatal(e)
	}
	if e := m.FollowRegions(old, p, nil); e != ErrRevisionChanged {
		t.Fatal(e)
	}
	refresh(nil)
	check(b, "")
	choose()
	refresh(map[string]uint64{a: 10, b: 10})
	check(a, "HK")
	choose()
	refresh(nil)
	check(a, "HK")
	p.Nodes[0].Name = "12345"
	p.Groups[0].Members = []string{a}
	refresh(nil)
	check(a, "")
	if fastest(p, group, "ZZ", nil) != a {
		t.Fatal("unknown region")
	}
}
