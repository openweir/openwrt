package router

import (
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/subscription"
)

func TestRegionOf(t *testing.T) {
	empty := exitplace.Open(filepath.Join(t.TempDir(), "exits.json")).Read()
	for name, want := range map[string]string{
		"香港 01": "HK", "深港专线 02": "HK", "🇯🇵 Tokyo": "JP", "🇩🇪 Node": "DE", "UK-03": "GB", "USA 01": "US",
		"印度尼西亚": "ID", "印度 孟买": "IN", "回国专线": "CN", "Node 7": "ZZ", "HKT 01": "ZZ",
		"索马里 01": "SO", "Oman 02": "OM", "Romania 03": "RO", "中国香港 IPLC": "HK", "CN2 GIA 洛杉矶": "US",
		"🇺🇲 美西 02": "US", "🇨🇳 TW 01": "TW", "上海 地区": "ZZ",
	} {
		n := subscription.Node{Name: name, Protocol: "http", Server: "127.0.0.1", Port: 3210}
		if got := regionOf(subscription.Regions(), empty, n); got != want {
			t.Errorf("regionOf(%q) = %q, want %q", name, got, want)
		}
	}
}

// useExits makes the router place nodes by a store of the test's own.
func useExits(t *testing.T) *exitplace.Store {
	t.Helper()
	old := exitplace.Default
	exitplace.Default = exitplace.Open(filepath.Join(t.TempDir(), "exits.json"))
	t.Cleanup(func() { exitplace.Default = old })
	return exitplace.Default
}

// A node whose name says no region leaves 其他 for the region of its exit, and one whose exit is
// in another region than its name says goes there too; the core's region groups and the
// fastest node of a region follow.
func TestExitsPlaceNodesBeforeTheirNames(t *testing.T) {
	store := useExits(t)
	p, e := subscription.Parse("alpha", []byte("http://127.0.0.1:3210#香港 01\nhttp://127.0.0.1:3211#Premium 01\nhttp://127.0.0.1:3212#日本 02"))
	if e != nil {
		t.Fatal(e)
	}
	p.Local = true
	r := bundledRouting(t)
	i := initial()
	i.Source = p.Source
	hk, premium, jp := p.Nodes[0], p.Nodes[1], p.Nodes[2]

	groups := groupsOf(planConfig(t, i, p, r))
	if got := proxiesOf(groups["region:JP"]); !slices.Equal(got, []string{jp.ID}) {
		t.Fatalf("before any exit, region:JP holds %v", got)
	}
	if fastest(p, Global, exitplace.Other, nil) != premium.ID {
		t.Fatal("an unnamed node without an exit is not in 其他")
	}

	now := time.Now().Unix()
	store.Edit(func(c *exitplace.Cache) bool {
		c.Exits[exitplace.NodeKey(premium)] = exitplace.Exit{IP: "203.0.113.7", Country: "JP", At: now}
		c.Exits[exitplace.NodeKey(hk)] = exitplace.Exit{IP: "203.0.113.8", Country: "SG", At: now}
		return true
	})
	groups = groupsOf(planConfig(t, i, p, r))
	if got := proxiesOf(groups["region:JP"]); !slices.Equal(got, []string{premium.ID, jp.ID}) {
		t.Fatalf("region:JP holds %v", got)
	}
	if got := proxiesOf(groups["region:SG"]); !slices.Equal(got, []string{hk.ID}) {
		t.Fatalf("region:SG holds %v", got)
	}
	if groups["region:HK"] != nil || groups["region:ZZ"] != nil {
		t.Fatal("a region no node is in has a group", groups)
	}
	if got := fastest(p, Global, "JP", map[string]uint64{premium.ID: 80, jp.ID: 120}); got != premium.ID {
		t.Fatalf("the fastest of JP is %s", got)
	}
	if got := fastest(p, Global, exitplace.Other, nil); got != "" {
		t.Fatalf("其他 still holds %s", got)
	}
}
