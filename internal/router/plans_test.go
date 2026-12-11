package router

import (
	"slices"
	"strings"
	"testing"

	"github.com/openweir/openwrt/internal/subscription"
)

func placedProfile(t *testing.T) subscription.Profile {
	t.Helper()
	p, e := subscription.Parse("alpha", []byte("http://127.0.0.1:3210#香港 01\nhttp://127.0.0.1:3211#日本 02\nhttp://127.0.0.1:3212#香港 NAS"))
	if e != nil {
		t.Fatal(e)
	}
	p.Local = true
	return p
}

func groupsOf(c map[string]any) map[string]map[string]any {
	out := map[string]map[string]any{}
	for _, v := range c["proxy-groups"].([]any) {
		x := v.(map[string]any)
		out[x["name"].(string)] = x
	}
	return out
}

func proxiesOf(g map[string]any) []string {
	var out []string
	for _, v := range g["proxies"].([]any) {
		out = append(out, v.(string))
	}
	return out
}

func TestOlderSettingsBecomeTheFirstPlan(t *testing.T) {
	v, e := decodeIntent([]byte(`{"schema_version":1,"revision":4,"mode":"smart","policy":{"rules":[{"id":"r","match":{"domain":"a.example"},"target":"@direct"}]}}`))
	if e != nil || v.Policy.PlanID != DefaultPlan || !v.Policy.Upgraded || len(v.Policy.Rules) != 1 {
		t.Fatal(v.Policy, e)
	}
	if i := initial(); i.Policy.PlanID != DefaultPlan || i.Policy.Upgraded || ValidatePolicy(i.Policy) != nil {
		t.Fatal(i.Policy)
	}
}

func TestRegionGroupsFollowNodeNames(t *testing.T) {
	p := placedProfile(t)
	i := initial()
	i.Source = p.Source
	n := Network{Method: "tproxy", Resolver: "192.0.2.53"}
	groups := groupsOf(configForTest(t, i, p, n))
	if hk := groups["region:HK"]; hk == nil || hk["type"] != "url-test" || hk["lazy"] != true || len(proxiesOf(hk)) != 2 || groups["region:JP"] == nil {
		t.Fatal(groups)
	}
	i.Policy.Hidden = []string{"HK"}
	if groups = groupsOf(configForTest(t, i, p, n)); groups["region:HK"] != nil || groups["region:JP"] == nil {
		t.Fatal(groups)
	}
}

func TestGroupsMatchNamesAndHoldOtherMembers(t *testing.T) {
	p := placedProfile(t)
	i := initial()
	i.Source = p.Source
	i.Policy.Groups = []LocalGroup{
		{ID: "local:nas", Name: "NAS", Kind: "fallback", Filter: "(?i)nas"},
		{ID: "local:pick", Name: "Pick", Members: []NodeRef{{p.Source, p.Nodes[1].ID}}, Others: []string{"local:nas", "region:JP", "exit:warp", "@direct"}},
	}
	if e := ValidatePolicy(i.Policy); e != nil {
		t.Fatal(e)
	}
	groups := groupsOf(configForTest(t, i, p, Network{Method: "tproxy", Resolver: "192.0.2.53"}))
	if got := proxiesOf(groups["local:nas"]); !slices.Equal(got, []string{p.Nodes[2].ID}) {
		t.Fatal(got)
	}
	if got := proxiesOf(groups["local:pick"]); !slices.Equal(got, []string{p.Nodes[1].ID, "local:nas", "region:JP", "DIRECT"}) {
		t.Fatal(got)
	}
	bad := i.Policy
	bad.Groups = []LocalGroup{{ID: "local:x", Name: "X", Filter: "("}}
	if ValidatePolicy(bad) == nil {
		t.Fatal("a broken name filter was accepted")
	}
}

func TestSubscriptionRoutingLeavesThePlanOut(t *testing.T) {
	p := placedProfile(t)
	i := initial()
	i.Source = p.Source
	i.Policy.Groups = []LocalGroup{{ID: "local:pick", Name: "Pick", Members: []NodeRef{{p.Source, p.Nodes[0].ID}}}}
	i.Policy.Rules = []CustomRule{
		{ID: "warp", Rule: subscription.Rule{Match: obj{"domain": "warp.example"}, Target: "exit:warp"}},
		{ID: "pick", Rule: subscription.Rule{Match: obj{"domain": "pick.example"}, Target: "local:pick"}},
	}
	i.Policy.Devices = []DeviceRule{{"192.168.10.2/32", "local:pick"}}
	n := Network{Method: "tproxy", Resolver: "192.0.2.53"}
	c := configForTest(t, i, p, n)
	rules := strings.Join(toStrings(c["rules"]), "\n")
	if strings.Contains(rules, "warp.example") || !strings.Contains(rules, "pick.example") || !strings.Contains(rules, "192.168.10.2/32,local:pick") {
		t.Fatal(rules)
	}
	i.Policy.Routing = RoutingSubscription
	c = configForTest(t, i, p, n)
	rules = strings.Join(toStrings(c["rules"]), "\n")
	if strings.Contains(rules, "pick.example") || strings.Contains(rules, "local:pick") || groupsOf(c)["local:pick"] != nil || groupsOf(c)["region:HK"] != nil {
		t.Fatal(rules)
	}
}

func TestPlansAreChecked(t *testing.T) {
	base := initial().Policy
	cases := map[string]func(*Policy){
		"routing": func(p *Policy) { p.Routing = "other" },
		"plan id": func(p *Policy) { p.Plans = []Plan{{ID: DefaultPlan}} },
		"plan rule": func(p *Policy) {
			p.Plans = []Plan{{ID: "games", Rules: []CustomRule{{ID: "x", Rule: subscription.Rule{Match: obj{"domain": "a"}, Target: "nowhere"}}}}}
		},
		"mesh": func(p *Policy) { p.Mesh = []Mesh{{ID: "home", Name: "Home", Kind: "wireguard"}} },
		"control": func(p *Policy) {
			p.Mesh = []Mesh{{ID: "home", Name: "Home", Kind: "tailscale", ControlURL: "http://hs.example"}}
		},
		"exit":     func(p *Policy) { p.Exits = &Exits{VPNGate: &VPNGateExit{Count: 11}} },
		"override": func(p *Policy) { p.Override = strings.Repeat("a", 65<<10) },
		"region":   func(p *Policy) { p.Hidden = []string{"hk"} },
	}
	for name, edit := range cases {
		p := base
		edit(&p)
		if ValidatePolicy(p) == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	good := base
	good.Plans = []Plan{{ID: "games", Name: "游戏"}}
	good.Mesh = []Mesh{{ID: "home", Name: "家里", Kind: "tailscale", Hostname: "openwrt", ControlURL: "https://hs.example"}}
	good.Exits = &Exits{WARP: &WARPExit{Enabled: true, Via: "group:proxy", Protocol: "masque"}, VPNGate: &VPNGateExit{Countries: []string{"JP", "KR"}, Count: 3, Mode: "site"}}
	good.Rules = []CustomRule{{ID: "w", Rule: subscription.Rule{Match: obj{"domain": "a.example"}, Target: "exit:warp"}}}
	if e := ValidatePolicy(good); e != nil {
		t.Fatal(e)
	}
}

func toStrings(v any) []string {
	var out []string
	for _, x := range v.([]any) {
		out = append(out, x.(string))
	}
	return out
}
