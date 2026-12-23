package router

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/openweir/openwrt/internal/exits"
	"github.com/openweir/openwrt/internal/kernel"
	"github.com/openweir/openwrt/internal/subscription"
)

func registeredWARP(t *testing.T) {
	t.Helper()
	was := []string{ExitsDir, MeshDir, VPNGateList}
	t.Cleanup(func() { ExitsDir, MeshDir, VPNGateList = was[0], was[1], was[2] })
	dir := t.TempDir()
	ExitsDir, MeshDir, VPNGateList = filepath.Join(dir, "exits"), filepath.Join(dir, "mesh"), filepath.Join(dir, "vpngate.json")
	if err := SaveWARP(exits.Account{Protocol: exits.ProtocolMASQUE, PrivateKey: "YQ==", PeerPublicKey: "peer", AddressV4: "192.0.2.1", Endpoint: "192.0.2.2:443"}); err != nil {
		t.Fatal(err)
	}
}

func withWARP(i Intent, via string) Intent {
	i.Policy.Exits = &Exits{WARP: &WARPExit{Enabled: true, Via: via}}
	return i
}

func warpDialer(t *testing.T, c map[string]any) any {
	t.Helper()
	for _, v := range c["proxies"].([]any) {
		if x := v.(map[string]any); x["name"] == WARP {
			return x["dialer-proxy"]
		}
	}
	t.Fatal("WARP is missing", c["proxies"])
	return nil
}

func TestWARPIsTheLastMemberOfEverySelector(t *testing.T) {
	registeredWARP(t)
	p, r := placedProfile(t), bundledRouting(t)
	i := initial()
	i.Source = p.Source
	groups := []LocalGroup{
		{ID: "local:pick", Name: "Pick", Others: []string{WARP, "region:HK", "@direct"}},
		{ID: "local:only", Name: "Only", Others: []string{WARP}},
		{ID: "local:empty", Name: "Empty"},
	}
	for _, kind := range []string{"urltest", "fallback", "loadbalance"} {
		groups = append(groups, LocalGroup{ID: "local:" + kind, Name: kind, Kind: kind, Others: []string{WARP}, All: true})
	}
	own := usePlan(i, Plan{ID: "mine", Groups: groups})
	if e := ValidatePolicy(own.Policy); e != nil {
		t.Fatal(e)
	}
	for name, i := range map[string]Intent{"template": i, "own": own} {
		off := map[string]map[string]any{}
		for _, on := range []bool{false, true} {
			v := withWARP(i, "")
			v.Policy.Exits.WARP.Enabled = on
			for id, g := range groupsOf(planConfig(t, v, p, r)) {
				members := proxiesOf(g)
				if !on {
					off[id] = g
					if slices.Contains(members, WARP) {
						t.Fatal(name, id, "holds WARP while it is off")
					}
					continue
				}
				want := proxiesOf(off[id])
				switch {
				case strings.HasPrefix(id, "@exit-probe"):
					want = append(want, WARP, autoGroup)
				case id == "local:only":
					want = []string{WARP}
				case g["type"] == "select" && id != "local:empty":
					want = append(want, WARP)
				}
				if !slices.Equal(members, want) {
					t.Fatal(name, id, members, want)
				}
			}
		}
	}
	c := planConfig(t, withWARP(own, ""), p, r)
	if d := warpDialer(t, c); d != autoGroup {
		t.Fatal("WARP does not connect through Auto", d)
	}
	if got := proxiesOf(groupsOf(c)["local:pick"]); got[0] != "region:HK" || got[len(got)-1] != WARP {
		t.Fatal(got)
	}
}

func TestWARPStaysOutOfTheGroupsItConnectsThrough(t *testing.T) {
	registeredWARP(t)
	p, err := subscription.Parse("alpha", []byte(`proxies:
 - {name: 香港 01, type: http, server: a.example, port: 80}
 - {name: 日本 02, type: http, server: b.example, port: 80, dialer-proxy: Front}
proxy-groups:
 - {name: Front, type: select, proxies: [香港 01]}
 - {name: Main, type: select, proxies: [日本 02, 香港 01]}
rules:
 - MATCH,Main`))
	if err != nil {
		t.Fatal(err)
	}
	front := p.Groups[slices.IndexFunc(p.Groups, func(g subscription.Group) bool { return g.Name == "Front" })].ID
	i := initial()
	i.Source = p.Source
	i = usePlan(i, Plan{ID: "mine", Groups: []LocalGroup{
		{ID: "local:out", Name: "Out", Others: []string{"local:in", "@direct"}},
		{ID: "local:in", Name: "In", Others: []string{"region:HK"}},
		{ID: "local:gate", Name: "Gate", Others: []string{"exit:vpngate"}},
		{ID: "local:net", Name: "Net", Others: []string{"mesh:home", "@direct"}},
	}})
	for _, c := range []struct {
		via, resolved string
		gate, mesh    string
		blocked       []string
	}{
		{"", autoGroup, "", "", []string{autoGroup, front}},
		{"local:gone", autoGroup, "", "", []string{autoGroup, front}},
		{"region:JP", "region:JP", "", "", []string{"region:JP", front}},
		{"region:HK", "region:HK", "", "", []string{"region:HK"}},
		{p.Nodes[0].ID, p.Nodes[0].ID, "", "", nil},
		{subscription.Direct, subscription.Direct, "", "", nil},
		{"local:in", "local:in", "", "", []string{"local:in", "region:HK"}},
		{"local:out", "local:out", "", "", []string{"local:out", "local:in", "region:HK"}},
		{"local:gate", "local:gate", "local:in", "", []string{"local:in", "local:gate", "region:HK"}},
		{"local:gate", "local:gate", "local:gone", "", []string{"local:gate", proxyGroup, autoGroup, "region:HK", "region:JP", front}},
		{"local:net", "local:net", "", "local:out", []string{"local:out", "local:in", "local:net", "region:HK"}},
	} {
		v := withWARP(i, c.via)
		if c.gate != "" {
			v.Policy.Exits.VPNGate = &VPNGateExit{Enabled: true, Via: c.gate}
		}
		v.Policy.Mesh = []Mesh{{ID: "home", Name: "Home", Kind: "tailscale", Via: c.mesh}}
		profile := compose(v, p, nil, subscription.Routing{})
		route := v.WARPRoute(profile)
		slices.Sort(route.Blocked)
		slices.Sort(c.blocked)
		if !route.Ready || route.Via != c.resolved || !slices.Equal(route.Blocked, c.blocked) {
			t.Fatal(c, route)
		}
		for _, g := range profile.Groups {
			if want := g.Kind == "selector" && !slices.Contains(c.blocked, g.ID); slices.Contains(g.Members, WARP) != want {
				t.Fatal(c.via, g.ID, g.Members)
			}
		}
	}
	if route := i.WARPRoute(p); route.Ready || route.Via != "" || route.Blocked != nil {
		t.Fatal("WARP is ready while it is off", route)
	}
}

// Without a node the core can use in WARP's region, WARP goes through Auto, and the groups Auto
// reaches are the ones without it.
func TestWARPLeavesAViaTheCoreLacks(t *testing.T) {
	registeredWARP(t)
	p := placedProfile(t)
	p.Nodes[1].Outbound["type"] = "nowhere"
	p.Nodes[1].Protocol = "nowhere"
	i := withWARP(initial(), "region:JP")
	i.Source = p.Source
	caps := kernel.TargetCapabilities{Control: kernel.Controller, TProxy: true, ProtocolSupport: map[string]bool{"nowhere": false}}
	for _, mode := range []string{"smart", "global"} {
		i.Mode = mode
		c, err := build(i, compose(i, p, nil, subscription.Routing{}), caps, Network{Method: "tproxy"}, strings.Repeat("s", 32), nil)
		if err != nil {
			t.Fatal(mode, err)
		}
		for _, x := range c["proxies"].([]obj) {
			if x["name"] == WARP && x["dialer-proxy"] != autoGroup {
				t.Fatal(mode, x)
			}
		}
		for _, g := range c["proxy-groups"].([]obj) {
			if g["name"] == "region:JP" || g["name"] == autoGroup && len(g["proxies"].([]string)) != 2 {
				t.Fatal(mode, g)
			}
		}
	}
	// The pages and the choice of a member read the same route from the profile the core has.
	whole := compose(i, p, nil, subscription.Routing{})
	route := i.WARPRoute(Usable(whole, func(n subscription.Node) bool { return incompatible(n, caps) }))
	if !route.Ready || route.Via != autoGroup || route.Error != "" {
		t.Fatal(route)
	}
	if u := Usable(whole, func(subscription.Node) bool { return false }); len(u.Nodes) != len(whole.Nodes) || len(u.Groups) != len(whole.Groups) {
		t.Fatal("a profile the core can use lost something", u.Groups)
	}
	// A selector left without a member of its own does not start on WARP, and goes there once chosen.
	i.Mode = "smart"
	i = usePlan(i, Plan{ID: "mine", Groups: []LocalGroup{
		{ID: "local:jp", Name: "JP", Members: []NodeRef{{p.Source, p.Nodes[1].ID}}},
		{ID: "local:gate", Name: "Gate", Others: []string{"exit:vpngate"}},
	}})
	for _, c := range []struct {
		saved, chosen string
	}{{"", ""}, {WARP, WARP}, {"exit:vpngate", ""}} {
		i.Choices = map[string]map[string]string{i.Scope(): {"local:jp": c.saved, "local:gate": c.saved}}
		config, err := build(i, compose(i, p, nil, subscription.Routing{}), caps, Network{Method: "tproxy"}, strings.Repeat("s", 32), nil)
		if err != nil {
			t.Fatal(c, err)
		}
		for _, g := range config["proxy-groups"].([]obj) {
			if g["name"] != "local:jp" && g["name"] != "local:gate" {
				continue
			}
			if chosen, _ := g["default-selected"].(string); chosen != c.chosen || !slices.Equal(g["proxies"].([]string), []string{"COMPATIBLE", WARP}) {
				t.Fatal(c, g)
			}
		}
	}
}

// Global mode runs without VPN Gate and the networks: a group it connects through that is on one of
// them starts from its first member there, and smart mode keeps the choice.
func TestGlobalModeLeavesTheExitsItsGroupsAreOn(t *testing.T) {
	registeredWARP(t)
	p := placedProfile(t)
	for _, c := range []struct {
		name  string
		warp  bool
		group LocalGroup
		first string
	}{
		{"WARP connects through it", true, LocalGroup{ID: "local:pick", Name: "Pick", Others: []string{autoGroup, "exit:vpngate", "mesh:home"}}, autoGroup},
		{"it is Auto", false, LocalGroup{ID: autoGroup, Name: "Auto", Kind: "selector", Others: []string{"region:HK", "exit:vpngate", "mesh:home"}}, "region:HK"},
	} {
		for _, saved := range []string{"exit:vpngate", "mesh:home"} {
			i := initial()
			i.Source, i.Mode = p.Source, "global"
			i = usePlan(i, Plan{ID: "mine", Groups: []LocalGroup{c.group}})
			i.Policy.Exits = &Exits{WARP: &WARPExit{Enabled: c.warp, Via: c.group.ID}, VPNGate: &VPNGateExit{Enabled: true}}
			i.Policy.Mesh = []Mesh{{ID: "home", Name: "Home", Kind: "tailscale"}}
			i.Choices = map[string]map[string]string{i.Scope(): {c.group.ID: saved}}
			config := planConfig(t, i, p, subscription.Routing{})
			g := groupsOf(config)[c.group.ID]
			if g == nil || g["default-selected"] != nil || proxiesOf(g)[0] != c.first || slices.Contains(proxiesOf(g), saved) {
				t.Fatal(c.name, saved, g)
			}
			if c.warp && warpDialer(t, config) != c.group.ID {
				t.Fatal(c.name, saved)
			}
			// Smart mode has the network, and refuses to leave VPN Gate, which has no list here.
			i.Mode = "smart"
			caps := kernel.TargetCapabilities{Control: kernel.Controller, TProxy: true}
			smart, e := build(i, compose(i, p, nil, subscription.Routing{}), caps, Network{Method: "tproxy"}, strings.Repeat("s", 32), nil)
			if saved == "exit:vpngate" {
				if e == nil || !strings.Contains(e.Error(), "saved member unavailable") {
					t.Fatal(c.name, e)
				}
				continue
			}
			if e != nil || !slices.ContainsFunc(smart["proxy-groups"].([]obj), func(g obj) bool { return g["name"] == c.group.ID && g["default-selected"] == saved }) {
				t.Fatal(c.name, saved, e)
			}
		}
	}
}

// A local profile and the subscription's own plan have no Auto of their own.
func TestWARPBringsAutoWhereItIsMissing(t *testing.T) {
	registeredWARP(t)
	local := placedProfile(t)
	own := placedProfile(t)
	own.Local = false
	own.Groups = []subscription.Group{
		{ID: "group:main", Name: "Main", Kind: "selector", Members: []string{own.Nodes[0].ID, own.Nodes[1].ID}},
		{ID: "group:auto", Name: "自动", Kind: "urltest", Members: []string{own.Nodes[0].ID, own.Nodes[1].ID}},
	}
	own.Final = "group:main"
	for _, c := range []struct {
		name, mode, plan, group string
		p                       subscription.Profile
	}{
		{"global", "global", DefaultPlan, Global, local},
		{"local", "smart", SubscriptionPlan, Local, local},
		{"subscription", "smart", SubscriptionPlan, "group:main", own},
		{"global over the subscription's plan", "global", SubscriptionPlan, Global, own},
	} {
		i := initial()
		i.Source, i.Mode, i.Policy.PlanID = c.p.Source, c.mode, c.plan
		before := groupsOf(planConfig(t, i, c.p, subscription.Routing{}))
		config := planConfig(t, withWARP(i, ""), c.p, subscription.Routing{})
		groups := groupsOf(config)
		auto := groups[autoGroup]
		if (before[autoGroup] != nil) != (c.mode == "global") || auto == nil || auto["type"] != "url-test" || auto["lazy"] == false || len(proxiesOf(auto)) != len(c.p.Nodes) || slices.Contains(proxiesOf(auto), WARP) {
			t.Fatal(c.name, auto)
		}
		if warpDialer(t, config) != autoGroup {
			t.Fatal(c.name, "WARP has no way to connect")
		}
		if before[c.group]["default-selected"] != nil || slices.Contains(proxiesOf(before[c.group]), WARP) {
			t.Fatal(c.name, before[c.group])
		}
		if want := append(proxiesOf(before[c.group]), WARP); !slices.Equal(proxiesOf(groups[c.group]), want) {
			t.Fatal(c.name, proxiesOf(groups[c.group]), want)
		}
		if g := groups["group:auto"]; g != nil && slices.Contains(proxiesOf(g), WARP) {
			t.Fatal(c.name, g)
		}
		if groups["exit:vpngate"] != nil {
			t.Fatal(c.name)
		}
	}
	// Global mode compiles the group WARP connects through, and the groups inside it.
	i := withWARP(initial(), proxyGroup)
	i.Source, i.Mode = local.Source, "global"
	c := planConfig(t, i, local, subscription.Routing{})
	groups := groupsOf(c)
	if warpDialer(t, c) != proxyGroup || groups[proxyGroup] == nil || groups[autoGroup] == nil || groups["region:HK"] == nil || slices.Contains(proxiesOf(groups[proxyGroup]), WARP) {
		t.Fatal(slices.Collect(maps.Keys(groups)))
	}
	// Connecting directly needs no group.
	if i.Policy.Exits.WARP.Via = subscription.Direct; warpDialer(t, planConfig(t, i, local, subscription.Routing{})) != nil {
		t.Fatal("a direct WARP goes through a group")
	}
}

func TestGroupsLeaveWARPWhenItIsOff(t *testing.T) {
	registeredWARP(t)
	p := placedProfile(t)
	i := withWARP(initial(), "")
	i.Source = p.Source
	i.Choices = map[string]map[string]string{i.Scope(): {proxyGroup: WARP, Global: WARP}}
	for _, mode := range []string{"smart", "global"} {
		i.Mode = mode
		id := map[string]string{"smart": proxyGroup, "global": Global}[mode]
		for _, on := range []bool{true, false, true} {
			i.Policy.Exits.WARP.Enabled = on
			g := groupsOf(planConfig(t, i, p, subscription.Routing{}))[id]
			if chosen := g["default-selected"] == WARP; chosen != on || slices.Contains(proxiesOf(g), WARP) != on {
				t.Fatal(mode, on, g)
			}
		}
	}

	// The core starts the group from its first member: nothing waits for WARP or tries it again, and
	// other choices are acknowledged.
	i.Mode, i.Enabled, i.Policy.Exits.WARP.Enabled = "smart", true, false
	selects := make(chan string, 8)
	m := New(&fakeStore{i: i}, fakeService{selectNode: func(_ context.Context, group, node string) error {
		selects <- group + " " + node
		return nil
	}}, DefaultTiming)
	m.mu.Lock()
	m.session = t.Context()
	m.state.Phase = "running"
	m.mu.Unlock()
	scope := i.Scope()
	m.publish(t.Context(), i, map[string]string{proxyGroup: autoGroup, "local:other": "@direct"})
	if g := m.GroupState(scope)[proxyGroup]; g.State != "saved" || g.Saved != WARP || g.Applied != autoGroup || g.Error != "" {
		t.Fatal(g)
	}
	if st := m.Status(); st.Applied != st.Intent.Revision {
		t.Fatal("the running configuration is not acknowledged")
	}
	rev, err := m.Choose(m.Status(), "local:other", "@direct")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, func() bool { return m.Status().Applied == rev })
	if got := <-selects; got != "local:other @direct" || len(selects) != 0 {
		t.Fatal(got, len(selects))
	}
	m.publish(t.Context(), m.Status().Intent, map[string]string{proxyGroup: WARP, "local:other": "@direct"})
	if g := m.GroupState(scope)[proxyGroup]; g.State != "applied" || g.Applied != WARP {
		t.Fatal(g)
	}
	// Nor does a choice in a group left without a member of its own.
	m.publish(t.Context(), m.Status().Intent, map[string]string{proxyGroup: autoGroup, "local:other": "COMPATIBLE"})
	if g := m.GroupState(scope)["local:other"]; g.State != "saved" || g.Saved != "@direct" || g.Error != "" || m.Status().Applied != rev {
		t.Fatal(g)
	}
	if rev, err = m.Choose(m.Status(), "local:third", autoGroup); err != nil {
		t.Fatal(err)
	}
	eventually(t, func() bool { return m.Status().Applied == rev })
	if got := <-selects; got != "local:third "+autoGroup || len(selects) != 0 {
		t.Fatal(got, len(selects))
	}
}

func TestWARPMovesToTheDefaultViaOnce(t *testing.T) {
	disk := Disk{Path: filepath.Join(t.TempDir(), "intent.json")}
	for via, want := range map[string]string{proxyGroup: "", "": "", "local:gone": "", "region:HK": "region:HK"} {
		i := withWARP(initial(), via)
		i.Policy.Defaults = 0
		i.Policy.Exits.VPNGate = &VPNGateExit{Via: proxyGroup}
		if e := disk.Save(i); e != nil {
			t.Fatal(e)
		}
		got, e := disk.Load()
		if e != nil || got.Policy.Exits.WARP.Via != want || got.Policy.Exits.VPNGate.Via != proxyGroup || got.Policy.Defaults != policyDefaults || got.Policy.Layout != planLayout {
			t.Fatal(via, got.Policy.Exits.WARP, got.Policy.Defaults, e)
		}
		if i.Policy.Exits.WARP.Via != via {
			t.Fatal("the move changed the policy it read")
		}
		// Proxy chosen after the move stays.
		got.Policy.Exits.WARP.Via = proxyGroup
		if e = disk.Save(got); e != nil {
			t.Fatal(e)
		}
		if got, e = disk.Load(); e != nil || got.Policy.Exits.WARP.Via != proxyGroup {
			t.Fatal(via, got.Policy.Exits.WARP, e)
		}
	}
	// A policy from before the plans held everything moves too.
	var policy Policy
	if e := json.Unmarshal([]byte(`{"exits":{"warp":{"enabled":true,"via":"local:Proxy"}},"plan_id":"mine","plans":[]}`), &policy); e != nil || !policy.Legacy() {
		t.Fatal(e)
	}
	i := initial()
	i.Policy = policy
	if i = Upgrade(i); i.Policy.Legacy() || i.Policy.Exits.WARP.Via != "" || i.Policy.Defaults != policyDefaults {
		t.Fatal(i.Policy)
	}
}

// The dialog saved the first group of the plan in use, whatever it was.
func TestWARPMovesFromThePlansFirstGroup(t *testing.T) {
	old := readRouting
	template := bundledRouting(t)
	readRouting = func() subscription.Routing { return template }
	t.Cleanup(func() { readRouting = old })
	last := groupID(template.Groups[len(template.Groups)-1].Name)
	mine := Plan{ID: "mine", Groups: []LocalGroup{{ID: "local:front", Name: "Front", All: true}, {ID: "local:video", Name: "Video", All: true}}}
	other := Plan{ID: "other", Groups: []LocalGroup{{ID: "local:other", Name: "Other", All: true}}}
	for _, c := range []struct {
		plan, via, want string
	}{
		{"mine", "local:front", ""},
		{"mine", "local:video", "local:video"},
		{"mine", "local:other", "local:other"},
		{"other", "local:front", "local:front"},
		{"other", "local:other", ""},
		{"mine", "local:gone", ""},
		{DefaultPlan, "local:gone", ""},
		{DefaultPlan, groupID(template.Groups[0].Name), ""},
		{DefaultPlan, last, last},
		{SubscriptionPlan, "local:gone", ""},
		{SubscriptionPlan, proxyGroup, ""},
		{SubscriptionPlan, "local:front", "local:front"},
		{SubscriptionPlan, last, last},
		{SubscriptionPlan, "region:HK", "region:HK"},
		{SubscriptionPlan, "group:main", "group:main"},
		{SubscriptionPlan, subscription.Direct, subscription.Direct},
	} {
		i := withWARP(initial(), c.via)
		i.Policy.Defaults, i.Policy.PlanID, i.Policy.Plans = 0, c.plan, []Plan{mine, other}
		got := Upgrade(i)
		if got.Policy.Exits.WARP.Via != c.want || !got.Policy.Exits.WARP.Enabled || got.Policy.Defaults != policyDefaults || i.Policy.Exits.WARP.Via != c.via {
			t.Fatal(c, got.Policy.Exits.WARP)
		}
		got.Policy.Exits.WARP.Via = c.via
		if again := Upgrade(got); again.Policy.Exits.WARP.Via != c.via {
			t.Fatal(c, "a later choice moved", again.Policy.Exits.WARP)
		}
	}
	// A plan without groups of its own starts with Proxy.
	i := withWARP(initial(), proxyGroup)
	i.Policy.Defaults, i.Policy.PlanID, i.Policy.Plans = 0, "bare", []Plan{{ID: "bare"}}
	if got := Upgrade(i); got.Policy.Exits.WARP.Via != "" {
		t.Fatal(got.Policy.Exits.WARP)
	}
}

// On the subscription's own plan the dialog saved the ID its first group has in a copy, which a copy
// among the plans has too.
func TestWARPMovesFromTheSubscriptionsFirstGroup(t *testing.T) {
	p := placedProfile(t)
	p.Local, p.Final = false, "group:main"
	p.Groups = []subscription.Group{
		{ID: "group:hidden", Name: "隐藏", Kind: "selector", Members: []string{p.Nodes[0].ID}, Hidden: true},
		{ID: "group:main", Name: "节点选择", Kind: "selector", Members: []string{p.Nodes[0].ID}},
		{ID: "group:video", Name: "流媒体", Kind: "selector", Members: []string{p.Nodes[1].ID}},
	}
	store := profiles{p.Source: p}
	own := SubscriptionCopy(p)
	copied := Plan{ID: "copy", Edited: true, Groups: own.Groups, Final: own.Final}
	for _, c := range []struct {
		plan, via string
		cleared   bool
	}{
		{SubscriptionPlan, own.Groups[0].ID, true},
		{SubscriptionPlan, own.Groups[2].ID, false},
		{DefaultPlan, own.Groups[0].ID, false},
		{"copy", own.Groups[0].ID, true},
	} {
		i := withWARP(initial(), c.via)
		i.Source, i.Policy.Defaults, i.Policy.PlanID, i.Policy.Plans = p.Source, 0, c.plan, []Plan{copied}
		want := c.via
		if c.cleared {
			want = ""
		}
		if got := settleWARP(i, store).Policy.Exits.WARP.Via; got != want {
			t.Fatal(c, got)
		}
	}

	// The releases before the plans held everything listed the subscription's visible groups first.
	for via, want := range map[string]string{"group:main": "", "group:video": groupID("流媒体"), "group:gone": "", "local:mine": "local:mine", "region:HK": "region:HK"} {
		var policy Policy
		if e := json.Unmarshal([]byte(`{"exits":{"warp":{"enabled":true,"via":"`+via+`"}},"plan_id":"daily","routing":"subscription","groups":[{"id":"local:mine","name":"Mine","members":[],"others":["@direct"]}]}`), &policy); e != nil || !policy.Legacy() {
			t.Fatal(e)
		}
		i := initial()
		i.Source, i.Policy = p.Source, policy
		if got := settleWARP(upgradeIntent(i, store, bundledRouting(t)), store).Policy; got.Exits.WARP.Via != want || got.Defaults != policyDefaults {
			t.Fatal(via, got.Exits.WARP)
		}
	}
}

// A manual group that listed WARP first started on it, and stays there once WARP stands last.
func TestGroupsThatStartedOnWARPStayOnIt(t *testing.T) {
	registeredWARP(t)
	p := placedProfile(t)
	first := func(id, kind string, others ...string) LocalGroup {
		return LocalGroup{ID: id, Name: id, Kind: kind, Others: others}
	}
	i := withWARP(initial(), "")
	i.Source = p.Source
	i.Policy.Plans = []Plan{
		{ID: "mine", Groups: []LocalGroup{
			first("local:video", "", WARP, proxyGroup),
			first("local:site", "selector", WARP, subscription.Direct),
			first("local:chosen", "", WARP, subscription.Direct),
			first("local:second", "", subscription.Direct, WARP),
			first("local:test", "urltest", WARP, "region:HK"),
			{ID: "local:nodes", Name: "Nodes", Others: []string{WARP}, All: true},
		}},
		{ID: "other", Groups: []LocalGroup{first("local:video", "", WARP, proxyGroup), first("local:plain", "", proxyGroup)}},
	}
	i.Policy.PlanID = "mine"
	i.Choices = map[string]map[string]string{"plan:mine": {"local:chosen": subscription.Direct}, "alpha": {"group:main": "x"}}
	want := map[string]map[string]string{
		"plan:mine":  {"local:video": WARP, "local:site": WARP, "local:nodes": WARP, "local:chosen": subscription.Direct},
		"plan:other": {"local:video": WARP},
		"alpha":      {"group:main": "x"},
	}
	got := Upgrade(i)
	if !reflect.DeepEqual(got.Choices, want) || len(i.Choices["plan:mine"]) != 1 || len(i.Choices) != 2 {
		t.Fatal(got.Choices, i.Choices)
	}
	groups := groupsOf(planConfig(t, got, p, subscription.Routing{}))
	for id, chosen := range map[string]any{"local:video": WARP, "local:site": WARP, "local:nodes": WARP, "local:chosen": "DIRECT", "local:second": nil} {
		if groups[id]["default-selected"] != chosen {
			t.Fatal(id, groups[id])
		}
	}
	got.Choices["plan:mine"]["local:video"] = proxyGroup
	if again := Upgrade(got); again.Choices["plan:mine"]["local:video"] != proxyGroup {
		t.Fatal("a later choice went back to WARP")
	}
}

// A subscription's group without a node the core can use is refused, not sent straight out beside
// WARP. Global mode, which only connects through it, leaves it out.
func TestSubscriptionGroupsWithoutANode(t *testing.T) {
	registeredWARP(t)
	p := placedProfile(t)
	p.Local = false
	p.Nodes[1].Outbound["type"], p.Nodes[1].Protocol = "nowhere", "nowhere"
	p.Groups = []subscription.Group{
		{ID: "group:main", Name: "Main", Kind: "selector", Members: []string{"group:outer", p.Nodes[0].ID}},
		{ID: "group:outer", Name: "Outer", Kind: "selector", Members: []string{"group:jp"}},
		{ID: "group:jp", Name: "JP", Kind: "selector", Members: []string{p.Nodes[1].ID}},
	}
	p.Final = "group:main"
	caps := kernel.TargetCapabilities{Control: kernel.Controller, TProxy: true, ProtocolSupport: map[string]bool{"nowhere": false}}
	compile := func(i Intent) (obj, error) {
		return build(i, compose(i, p, nil, subscription.Routing{}), caps, Network{Method: "tproxy"}, strings.Repeat("s", 32), nil)
	}
	i := withWARP(initial(), "")
	i.Source, i.Policy.PlanID = p.Source, SubscriptionPlan
	var issue Issue
	if _, e := compile(i); !errors.As(e, &issue) || issue.Object != "group:outer" && issue.Object != "group:jp" {
		t.Fatal("a group without a usable node was taken", e)
	}
	i.Choices = map[string]map[string]string{i.Scope(): {"group:jp": WARP}}
	config, e := compile(i)
	if e != nil {
		t.Fatal(e)
	}
	for _, g := range config["proxy-groups"].([]obj) {
		if g["name"] == "group:jp" && (g["default-selected"] != WARP || !slices.Equal(g["proxies"].([]string), []string{noMember, WARP})) {
			t.Fatal(g)
		}
	}
	i.Choices, i.Mode = map[string]map[string]string{i.Scope(): {"group:main": "group:outer"}}, "global"
	p.Nodes[2].Outbound["dialer-proxy"] = "group:main"
	for via, want := range map[string]any{"group:main": "group:main", "group:jp": nil, p.Nodes[0].ID: p.Nodes[0].ID} {
		i.Policy.Exits.WARP.Via = via
		if config, e = compile(i); e != nil {
			t.Fatal(via, e)
		}
		var dialer any
		for _, x := range config["proxies"].([]obj) {
			if x["name"] == WARP {
				dialer = x["dialer-proxy"]
			}
		}
		if dialer != want {
			t.Fatal(via, dialer)
		}
		for _, g := range config["proxy-groups"].([]obj) {
			if g["name"] == "group:outer" || g["name"] == "group:jp" || g["name"] == "group:main" && g["proxies"].([]string)[0] != p.Nodes[0].ID {
				t.Fatal(via, g)
			}
		}
	}
}

// The default route to an exit or a network that is off goes through the Proxy group.
func TestDefaultRouteToAnExitThatIsOff(t *testing.T) {
	registeredWARP(t)
	p := placedProfile(t)
	off := false
	for _, final := range []string{WARP, "exit:vpngate", "mesh:gone", "mesh:off", "region:US"} {
		for _, c := range []struct {
			mode, bypass, match string
		}{{"smart", "", proxyGroup}, {"smart", BypassOverseas, "DIRECT"}, {"global", "", Global}} {
			i := initial()
			i.Source, i.Mode = p.Source, c.mode
			i.Policy.Mesh = []Mesh{{ID: "off", Name: "Off", Kind: "tailscale", Enabled: &off}}
			i = usePlan(i, Plan{ID: "mine", Final: final})
			network := Network{Method: "tproxy", DNS: true, Bypass: c.bypass}
			config := configForTest(t, i, compose(i, p, nil, subscription.Routing{}), network)
			rules := toStrings(config["rules"])
			if last := rules[len(rules)-1]; last != "MATCH,"+c.match {
				t.Fatal(final, c, last)
			}
			if play := "RULE-SET," + proxiedCNSet + "," + proxyGroup; c.mode == "smart" && c.bypass == "" && !slices.Contains(rules, play) {
				t.Fatal(final, c, rules)
			}
			if home := "RULE-SET," + dnsDomesticSet + "," + proxyGroup; c.bypass == BypassOverseas && !slices.Contains(rules, home) {
				t.Fatal(final, c, rules)
			}
		}
	}
}

func TestARegisteredDeviceForgetsTheFailure(t *testing.T) {
	registeredWARP(t)
	want := WARPFailure{Error: "warp_rate_limited", At: time.Unix(1700000000, 0).UTC()}
	if e := SaveWARPFailure(want); e != nil {
		t.Fatal(e)
	}
	if got := ReadWARPFailure(); got == nil || *got != want {
		t.Fatal(got)
	}
	a, ok := ReadWARP()
	if !ok {
		t.Fatal("a failure removed the device")
	}
	if e := SaveWARP(a); e != nil || ReadWARPFailure() != nil {
		t.Fatal(e, ReadWARPFailure())
	}
}

// Global mode with nothing chosen starts on Auto, the plan's or the one it adds, else on the first
// node: never on WARP, a network or straight out.
func TestGlobalModeStartsOnAuto(t *testing.T) {
	registeredWARP(t)
	p := placedProfile(t)
	var nodes []string
	for _, n := range p.Nodes {
		nodes = append(nodes, n.ID)
	}
	auto := func(g LocalGroup) Plan {
		g.ID, g.Name, g.Kind = autoGroup, "Auto", first(g.Kind, "urltest")
		return Plan{ID: "mine", Groups: []LocalGroup{g}}
	}
	for _, c := range []struct {
		name string
		plan Plan
		auto bool
	}{
		{"the template's", Plan{ID: "mine"}, true},
		{"some nodes", auto(LocalGroup{Filter: "香港"}), true},
		{"a region", auto(LocalGroup{Kind: "selector", Others: []string{"region:JP"}}), true},
		{"no node", auto(LocalGroup{Filter: "火星"}), false},
		{"straight out", auto(LocalGroup{All: true, Others: []string{subscription.Direct}}), false},
		{"a network", auto(LocalGroup{Others: []string{"mesh:home"}}), false},
	} {
		i := withWARP(initial(), "region:JP")
		i.Source, i.Mode = p.Source, "global"
		i.Policy.Mesh = []Mesh{{ID: "home", Name: "Home", Kind: "tailscale"}}
		i = usePlan(i, c.plan)
		want := append(slices.Clone(nodes), WARP)
		if c.auto {
			want = append([]string{autoGroup}, want...)
		}
		profile := compose(i, p, nil, subscription.Routing{})
		g := groupsOf(planConfig(t, i, p, subscription.Routing{}))[Global]
		if !slices.Equal(proxiesOf(g), want) || g["default-selected"] != nil || (GlobalAuto(profile) != "") != c.auto {
			t.Fatal(c.name, g, GlobalAuto(profile))
		}
		i.Choices = map[string]map[string]string{i.Scope(): {Global: nodes[1]}}
		if g = groupsOf(planConfig(t, i, p, subscription.Routing{}))[Global]; g["default-selected"] != nodes[1] {
			t.Fatal(c.name, "a chosen node gave way", g)
		}
	}
	// The subscription's own plan has no Auto, and a group a node connects through may go straight out.
	own := placedProfile(t)
	own.Local = false
	own.Nodes[2].Outbound["dialer-proxy"] = "group:front"
	own.Groups = []subscription.Group{{ID: "group:front", Name: "Front", Kind: "selector", Members: []string{nodes[0], subscription.Direct}}}
	own.Final = "group:front"
	for name, p := range map[string]subscription.Profile{"local": p, "subscription": own} {
		i := initial()
		i.Source, i.Mode, i.Policy.PlanID = p.Source, "global", SubscriptionPlan
		groups := groupsOf(planConfig(t, i, p, subscription.Routing{}))
		g, auto := groups[Global], groups[autoGroup]
		if !slices.Equal(proxiesOf(g), append([]string{autoGroup}, nodes...)) || g["default-selected"] != nil {
			t.Fatal(name, g)
		}
		if auto["type"] != "url-test" || auto["lazy"] != true || !slices.Equal(proxiesOf(auto), nodes) {
			t.Fatal(name, auto)
		}
		for _, saved := range []string{nodes[1], autoGroup} {
			i.Choices = map[string]map[string]string{i.Scope(): {Global: saved}}
			if g = groupsOf(planConfig(t, i, p, subscription.Routing{}))[Global]; g["default-selected"] != saved {
				t.Fatal(name, "the saved choice gave way", g)
			}
		}
		i.Mode = "smart"
		if groups = groupsOf(planConfig(t, i, p, subscription.Routing{})); groups[autoGroup] != nil {
			t.Fatal(name, "smart mode needs no Auto of its own")
		}
	}
}

// A WARP that would connect through a group without a node connects nowhere, not directly.
func TestWARPWithoutANodeIsUnavailable(t *testing.T) {
	registeredWARP(t)
	p := placedProfile(t)
	i := initial()
	i.Source = p.Source
	i = usePlan(i, Plan{ID: "mine",
		Groups: []LocalGroup{{ID: autoGroup, Name: "Auto", Kind: "urltest", Filter: "火星"}, {ID: "local:gate", Name: "Gate", Others: []string{"exit:vpngate"}}},
		Rules:  []CustomRule{{ID: "warp", Rule: subscription.Rule{Match: obj{"domain": "warp.example"}, Target: WARP}}}})
	i.Policy.Exits = &Exits{WARP: &WARPExit{Enabled: true}, VPNGate: &VPNGateExit{Enabled: true, Via: proxyGroup}}
	i.Choices = map[string]map[string]string{i.Scope(): {proxyGroup: WARP, Global: WARP}}
	for _, c := range []struct {
		via, mode string
		ready     bool
	}{
		{"", "smart", false}, {"", "global", false}, {"local:gate", "global", false}, {"local:gate", "smart", true}, {"region:HK", "smart", true}, {subscription.Direct, "global", true},
	} {
		i.Mode, i.Policy.Exits.WARP.Via = c.mode, c.via
		route := i.WARPRoute(compose(i, p, nil, subscription.Routing{}))
		if route.Ready != c.ready || (route.Error == exits.ErrWarpNode.Error()) == c.ready || route.Via == "" {
			t.Fatal(c, route)
		}
		config := planConfig(t, i, p, subscription.Routing{})
		held := strings.Contains(strings.Join(toStrings(config["rules"]), "\n"), WARP)
		for _, v := range config["proxies"].([]any) {
			held = held || v.(map[string]any)["name"] == WARP
		}
		for id, g := range groupsOf(config) {
			held = held || slices.Contains(proxiesOf(g), WARP)
			if !c.ready && g["default-selected"] == WARP {
				t.Fatal(c, id)
			}
		}
		if held != c.ready {
			t.Fatal(c, "the core has WARP:", held)
		}
	}
	// Without a subscription the pages say the same.
	i.Policy.Exits.WARP.Via = ""
	if route := i.WARPRoute(compose(initial(), subscription.Profile{}, nil, subscription.Routing{})); route.Ready || route.Error == "" {
		t.Fatal(route)
	}
}
