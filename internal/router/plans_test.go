package router

import (
	"encoding/json"
	"fmt"
	"os"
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

func toStrings(v any) []string {
	var out []string
	for _, x := range v.([]any) {
		out = append(out, x.(string))
	}
	return out
}

// bundledRouting is the template the package ships.
func bundledRouting(t *testing.T) subscription.Routing {
	t.Helper()
	data, err := os.ReadFile("../../files/usr/share/openweir/routing/template.yaml")
	if err != nil {
		t.Fatal(err)
	}
	r, err := subscription.ParseRouting(data, 1797516670, "2026-12-17T14:11:10Z")
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// usePlan puts a plan in use.
func usePlan(i Intent, plan Plan) Intent {
	i.Policy.Plans = append(slices.Clone(i.Policy.Plans), plan)
	i.Policy.PlanID = plan.ID
	return i
}

// planConfig compiles the plan in use over p and the pool, by template r.
func planConfig(t *testing.T, i Intent, p subscription.Profile, r subscription.Routing, pool ...subscription.Profile) map[string]any {
	t.Helper()
	return configForTest(t, i, compose(i, p, pool, r), Network{Method: "tproxy", Resolver: "192.0.2.53"})
}

func TestDefaultPlanRoutesByTheTemplate(t *testing.T) {
	p, r := placedProfile(t), bundledRouting(t)
	i := initial()
	i.Source = p.Source
	if i.CurrentPlan().ID != DefaultPlan || ValidatePolicy(i.Policy) != nil || i.Scope() != "plan:default" {
		t.Fatal(i.Policy)
	}
	c := planConfig(t, i, p, r)
	groups := groupsOf(c)
	proxy := proxiesOf(groups[proxyGroup])
	if !slices.Equal(proxy[:4], []string{autoGroup, "region:HK", "region:JP", "DIRECT"}) || len(proxy) != 7 {
		t.Fatal("Proxy offers", proxy)
	}
	if groups[groupID("Disney Plus")] == nil || groups[autoGroup]["type"] != "url-test" || groups[autoGroup]["tolerance"] != 50 {
		t.Fatal(groups[autoGroup])
	}
	rules := toStrings(c["rules"])
	// The template's rule sets are not on the router yet: their rules wait.
	if !slices.Contains(rules, "DST-PORT,22,DIRECT") || !slices.Contains(rules, "RULE-SET,"+domesticIPSet+","+groupID("Domestic")) ||
		slices.ContainsFunc(rules, func(l string) bool { return strings.HasPrefix(l, "RULE-SET,AdBlock") }) || rules[len(rules)-1] != "MATCH,"+groupID("Others") {
		t.Fatal(rules)
	}
	// Once the router has a rule set, its rules route.
	r.Sets = map[string]subscription.BinarySet{"AdBlock": {Tag: "AdBlock", Behavior: "domain", Format: "mrs", SHA256: strings.Repeat("a", 64)}}
	c = planConfig(t, i, p, r)
	if rules = toStrings(c["rules"]); !slices.Contains(rules, "RULE-SET,AdBlock,"+groupID("AdBlock")) {
		t.Fatal(rules)
	}
	if set := c["rule-providers"].(map[string]any)["AdBlock"].(map[string]any); set["path"] != "./rulesets/"+strings.Repeat("a", 64)+".mrs" {
		t.Fatal(set)
	}
}

func TestRegionGroupsFollowNodeNames(t *testing.T) {
	p, r := placedProfile(t), bundledRouting(t)
	i := initial()
	i.Source = p.Source
	groups := groupsOf(planConfig(t, i, p, r))
	if hk := groups["region:HK"]; hk == nil || hk["type"] != "url-test" || hk["lazy"] != true || len(proxiesOf(hk)) != 2 || groups["region:JP"] == nil {
		t.Fatal(groups)
	}
	i = usePlan(i, Plan{ID: DefaultPlan, Hidden: []string{"HK"}})
	if groups = groupsOf(planConfig(t, i, p, r)); groups["region:HK"] != nil || groups["region:JP"] == nil || slices.Contains(proxiesOf(groups[proxyGroup]), "region:HK") {
		t.Fatal(groups)
	}
}

func TestGroupsMatchNamesAndHoldOtherMembers(t *testing.T) {
	p := placedProfile(t)
	i := usePlan(initial(), Plan{ID: "mine", Groups: []LocalGroup{
		{ID: "local:nas", Name: "NAS", Kind: "fallback", Filter: "(?i)nas"},
		{ID: "local:hk", Name: "HK", All: true, Exclude: "NAS"},
		{ID: "local:pick", Name: "Pick", Members: []NodeRef{{p.Source, p.Nodes[1].ID}}, Others: []string{"local:nas", "region:JP", "exit:warp", "@direct"}},
	}})
	i.Source = p.Source
	if e := ValidatePolicy(i.Policy); e != nil {
		t.Fatal(e)
	}
	groups := groupsOf(planConfig(t, i, p, subscription.Routing{}))
	if got := proxiesOf(groups["local:nas"]); !slices.Equal(got, []string{p.Nodes[2].ID}) {
		t.Fatal(got)
	}
	if got := proxiesOf(groups["local:hk"]); !slices.Equal(got, []string{p.Nodes[0].ID, p.Nodes[1].ID}) {
		t.Fatal(got)
	}
	// The WARP exit is off: the group waits for it. NAS picks among Hong Kong's nodes alone, so
	// Pick holds its node too.
	if got := proxiesOf(groups["local:pick"]); !slices.Equal(got, []string{"local:nas", "region:JP", "DIRECT", p.Nodes[1].ID, p.Nodes[2].ID}) {
		t.Fatal(got)
	}
	// A plan without them still has the Proxy and Auto groups.
	if got := proxiesOf(groups[proxyGroup]); !slices.Equal(got[:4], []string{autoGroup, "region:HK", "region:JP", "DIRECT"}) {
		t.Fatal(got)
	}
	bad := i.Policy
	bad.Plans = []Plan{{ID: "mine", Groups: []LocalGroup{{ID: "local:x", Name: "X", Filter: "("}}}}
	if ValidatePolicy(bad) == nil {
		t.Fatal("a broken name filter was accepted")
	}
}

// A rule to a group the plan does not have goes through the Proxy group; one to an exit that is
// off waits; a group with nothing to route by routes nowhere.
func TestMissingTargetsGoThroughProxy(t *testing.T) {
	p := placedProfile(t)
	i := usePlan(initial(), Plan{ID: "mine", Final: "local:gone",
		Groups: []LocalGroup{{ID: "local:empty", Name: "Empty", Filter: "nothing"}},
		Rules: []CustomRule{
			{ID: "gone", Rule: subscription.Rule{Match: obj{"domain": "gone.example"}, Target: "local:gone"}},
			{ID: "warp", Rule: subscription.Rule{Match: obj{"domain": "warp.example"}, Target: "exit:warp"}},
			{ID: "empty", Rule: subscription.Rule{Match: obj{"domain": "empty.example"}, Target: "local:empty"}},
		}})
	i.Source = p.Source
	c := planConfig(t, i, p, subscription.Routing{})
	rules := toStrings(c["rules"])
	if !slices.Contains(rules, "DOMAIN,gone.example,"+proxyGroup) || slices.ContainsFunc(rules, func(l string) bool { return strings.Contains(l, "warp.example") }) ||
		!slices.Contains(rules, "DOMAIN,empty.example,local:empty") || rules[len(rules)-1] != "MATCH,"+proxyGroup {
		t.Fatal(rules)
	}
	if got := proxiesOf(groupsOf(c)["local:empty"]); !slices.Equal(got, []string{"COMPATIBLE"}) {
		t.Fatal(got)
	}
}

// The pool's nodes join the plan's groups; with the subscription's own routing, its groups that
// hold every node of its own.
func TestPoolNodesJoinTheGroups(t *testing.T) {
	p := placedProfile(t)
	q, err := subscription.Parse("beta", []byte("http://127.0.0.1:4000#美国 01"))
	if err != nil {
		t.Fatal(err)
	}
	p.Local = false
	p.Groups = []subscription.Group{{ID: "group:all", Name: "All", Kind: "selector", Members: []string{p.Nodes[0].ID, p.Nodes[1].ID, p.Nodes[2].ID}},
		{ID: "group:some", Name: "Some", Kind: "selector", Members: []string{p.Nodes[0].ID}}}
	p.Final = "group:all"
	i := initial()
	i.Source, i.Pool = p.Source, []string{q.Source}
	if !i.ReferencesSource(q.Source) || !slices.Equal(i.sources(), []string{p.Source, q.Source}) {
		t.Fatal(i.sources())
	}
	groups := groupsOf(planConfig(t, i, p, bundledRouting(t), q))
	if groups["region:US"] == nil || !slices.Contains(proxiesOf(groups[proxyGroup]), q.Nodes[0].ID) || groups["group:all"] != nil {
		t.Fatal(groups)
	}
	i.Policy.PlanID = SubscriptionPlan
	if i.Scope() != p.Source {
		t.Fatal(i.Scope())
	}
	groups = groupsOf(planConfig(t, i, p, bundledRouting(t), q))
	if !slices.Contains(proxiesOf(groups["group:all"]), q.Nodes[0].ID) || slices.Contains(proxiesOf(groups["group:some"]), q.Nodes[0].ID) || groups[proxyGroup] != nil {
		t.Fatal(groups)
	}
}

// A plan copied from the template keeps the template's groups and rules in plan form, which the
// router checks as it checks any plan.
func TestTemplateCopiesIntoAPlan(t *testing.T) {
	r := bundledRouting(t)
	groups, rules, final := templatePlan(r)
	if len(groups) != len(r.Groups) || len(rules) != len(r.Rules)-1 || final != groupID("Others") {
		t.Fatal(len(groups), len(rules), final)
	}
	plan := (Plan{ID: DefaultPlan}).Editable()
	if !plan.Edited || ValidatePolicy(Policy{Plans: []Plan{{ID: "copy", Groups: groups, Rules: rules, Final: final}}}) != nil {
		t.Fatal(ValidatePolicy(Policy{Plans: []Plan{{ID: "copy", Groups: groups, Rules: rules, Final: final}}}))
	}
}

func TestPlansAreChecked(t *testing.T) {
	base := initial().Policy
	plan := func(edit func(*Plan)) func(*Policy) {
		return func(p *Policy) {
			x := Plan{ID: "games"}
			edit(&x)
			p.Plans = []Plan{x}
		}
	}
	cases := map[string]func(*Policy){
		"plan id":     func(p *Policy) { p.Plans = []Plan{{ID: SubscriptionPlan}} },
		"plan in use": func(p *Policy) { p.PlanID = "gone" },
		"twice":       func(p *Policy) { p.Plans = []Plan{{ID: "a"}, {ID: "a"}} },
		"plan rule": plan(func(x *Plan) {
			x.Rules = []CustomRule{{ID: "x", Rule: subscription.Rule{Match: obj{"domain": "a"}, Target: "nowhere"}}}
		}),
		"native rule": plan(func(x *Plan) {
			x.Rules = []CustomRule{{ID: "x", Rule: subscription.Rule{Match: obj{"clash": "MATCH"}, Target: "@direct"}}}
		}),
		"set elsewise": plan(func(x *Plan) {
			x.Rules = []CustomRule{{ID: "x", Rule: subscription.Rule{Match: obj{"clash": "RULE-SET,a"}, RuleSet: "b", Target: "@direct"}}}
		}),
		"final": plan(func(x *Plan) { x.Final = "nowhere" }),
		"option": plan(func(x *Plan) {
			x.Groups = []LocalGroup{{ID: "local:a", Name: "A", Options: map[string]any{"dialer-proxy": "x"}}}
		}),
		"mesh": func(x *Policy) { x.Mesh = []Mesh{{ID: "home", Name: "Home", Kind: "wireguard"}} },
		"control": func(x *Policy) {
			x.Mesh = []Mesh{{ID: "home", Name: "Home", Kind: "tailscale", ControlURL: "http://hs.example"}}
		},
		"exit":     func(x *Policy) { x.Exits = &Exits{VPNGate: &VPNGateExit{Count: 11}} },
		"override": func(p *Policy) { p.Override = strings.Repeat("a", 65<<10) },
		"region":   plan(func(x *Plan) { x.Hidden = []string{"hk"} }),
	}
	for name, edit := range cases {
		p := base
		edit(&p)
		if ValidatePolicy(p) == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	good := base
	good.PlanID = "games"
	good.Mesh = []Mesh{{ID: "home", Name: "家里", Kind: "tailscale", Hostname: "openwrt", ControlURL: "https://hs.example"}}
	good.Exits = &Exits{WARP: &WARPExit{Enabled: true, Via: "local:pick", Protocol: "masque"}, VPNGate: &VPNGateExit{Countries: []string{"JP", "KR"}, Count: 3, Mode: "site"}}
	good.Plans = []Plan{{ID: "games", Name: "游戏", Final: "local:pick",
		Groups: []LocalGroup{{ID: "local:pick", Name: "Pick", All: true, Others: []string{regionAll}, Options: map[string]any{"interval": 300.0, "lazy": true}}},
		Rules: []CustomRule{{ID: "w", Rule: subscription.Rule{Match: obj{"domain": "a.example"}, Target: "exit:warp"}},
			{ID: "s", Rule: subscription.Rule{Match: obj{"clash": "RULE-SET,AdBlock (IP)", "no_resolve": true}, RuleSet: "AdBlock (IP)", Target: "@reject"}}}}}
	if e := ValidatePolicy(good); e != nil {
		t.Fatal(e)
	}
}

const legacyIntent = `{"schema_version":1,"revision":4,"mode":"smart","source":"alpha","policy":{"plan_id":"daily","plan_name":"日常",
"rules":[{"id":"r","match":{"domain":"a.example"},"target":"@direct"},{"id":"t1","match":{"domain":"b.example"},"target":"group:%s"}],
"groups":[{"id":"local:mine","name":"Mine","members":[],"others":["group:%s","@direct"]}],
"devices":[{"address":"192.168.1.9/32","target":"group:%s"}],
"exits":{"warp":{"via":"group:missing"}},"mesh":[{"id":"home","kind":"tailscale","name":"Home","via":"group:missing"}],
"plans":[{"id":"bare","name":"空","exits":{"vpngate":{"via":"group:missing"}}}]},
"choices":{"alpha":{"local:mine":"@direct","group:%s":"%s","@global":"%s"}}}`

// An older release's plans move into plans that hold the routing whole: laid over the template,
// each takes the template's groups and rules after its own rules; a plan that added nothing is the
// default plan. Routes and selections of the subscription's groups follow them by name.
func TestOlderPlansMoveIntoWholePlans(t *testing.T) {
	r := bundledRouting(t)
	p := placedProfile(t)
	p.Groups = []subscription.Group{{ID: "group:" + strings.Repeat("1", 32), Name: "Proxy", Kind: "selector", Members: []string{p.Nodes[0].ID, p.Nodes[1].ID}}}
	p.Template = &subscription.TemplateUse{Version: 1}
	old := strings.Repeat("1", 32)
	v, err := decodeIntent(fmt.Appendf(nil, legacyIntent, old, old, old, old, p.Nodes[1].ID, p.Nodes[0].ID))
	if err != nil || v.Policy.legacy == nil {
		t.Fatal(err)
	}
	v = upgradeIntent(v, profiles{p.Source: p}, r)
	if e := ValidatePolicy(v.Policy); e != nil || v.Policy.Layout != planLayout || !v.Policy.Upgraded || v.Policy.PlanID != "daily" || len(v.Policy.Plans) != 2 {
		t.Fatal(e, v.Policy.PlanID, len(v.Policy.Plans))
	}
	if x := v.Policy.Exits; x == nil || x.WARP == nil || x.WARP.Via != proxyGroup || x.VPNGate == nil || x.VPNGate.Via != proxyGroup || len(v.Policy.Mesh) != 1 || v.Policy.Mesh[0].Via != proxyGroup {
		t.Fatal(x, v.Policy.Mesh)
	}
	daily, bare := v.Policy.Plans[0], v.Policy.Plans[1]
	if daily.Name != "日常" || !daily.Edited || daily.Template != r.Version || daily.Final != groupID("Others") || daily.Rules[0].ID != "r" ||
		daily.Rules[1].Target != proxyGroup || daily.Rules[2].ID != "t1-" || len(daily.Rules) != len(r.Rules)+1 || daily.Groups[0].ID != "local:mine" ||
		!slices.Equal(daily.Groups[0].Others, []string{proxyGroup, "@direct"}) || len(daily.Groups) != len(r.Groups)+1 {
		t.Fatal(daily.Name, daily.Rules[:3], daily.Groups[0])
	}
	if bare.ID != DefaultPlan || bare.Edited || len(bare.Rules) != 0 {
		t.Fatal(bare)
	}
	if v.Policy.Devices[0].Target != proxyGroup {
		t.Fatal(v.Policy.Devices)
	}
	if got := v.Choices["plan:daily"]; got["local:mine"] != "@direct" || got[proxyGroup] != p.Nodes[1].ID || got[Global] != p.Nodes[0].ID {
		t.Fatal(got)
	}
	if _, err := LoadProfile(v, profiles{p.Source: p}); err != nil {
		t.Fatal(err)
	}
}

// Laid over the subscription's own rules, a plan takes a copy of them; 订阅自带 is the
// subscription plan.
func TestOlderPlansOverOwnRulesCopyThem(t *testing.T) {
	p := placedProfile(t)
	p.Local = false
	p.Groups = []subscription.Group{{ID: "group:x", Name: "节点选择", Kind: "selector", Members: []string{p.Nodes[0].ID, subscription.Direct}}}
	p.Rules = []subscription.Rule{{Match: obj{"clash": "DOMAIN-SUFFIX,c.example"}, Target: "group:x"}}
	p.Final = "group:x"
	v, err := decodeIntent([]byte(`{"schema_version":1,"mode":"smart","source":"alpha","policy":{"plan_id":"daily","rules":[{"id":"r","match":{"domain":"a.example"},"target":"group:x"}]},"choices":{"alpha":{"group:x":"@direct"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	v = upgradeIntent(v, profiles{p.Source: p}, bundledRouting(t))
	daily := v.Policy.Plans[0]
	copied := groupID("节点选择")
	if e := ValidatePolicy(v.Policy); e != nil || daily.Template != 0 || daily.Final != copied || len(daily.Rules) != 2 || daily.Rules[0].Target != copied ||
		daily.Rules[1].Match["clash"] != "DOMAIN-SUFFIX,c.example" || !slices.Equal(daily.Groups[0].Others, []string{"@direct"}) || daily.Groups[0].Members[0].ID != p.Nodes[0].ID {
		t.Fatal(e, daily)
	}
	if v.Choices["plan:daily"][copied] != "@direct" {
		t.Fatal(v.Choices)
	}

	v, _ = decodeIntent([]byte(`{"schema_version":1,"mode":"smart","source":"alpha","policy":{"plan_id":"daily","routing":"subscription"}}`))
	if v = upgradeIntent(v, profiles{p.Source: p}, bundledRouting(t)); v.Policy.PlanID != SubscriptionPlan || v.Scope() != "alpha" || ValidatePolicy(v.Policy) != nil {
		t.Fatal(v.Policy)
	}

	// Routing too long to copy into each plan: they take the template, and still save.
	for range maxPlanRules {
		p.Rules = append(p.Rules, p.Rules[0])
	}
	v, _ = decodeIntent([]byte(`{"schema_version":1,"mode":"smart","source":"alpha","policy":{"plan_id":"daily","rules":[{"id":"r","match":{"domain":"a.example"},"target":"group:x"}]}}`))
	v = upgradeIntent(v, profiles{p.Source: p}, bundledRouting(t))
	if daily := v.Policy.Plans[0]; ValidatePolicy(v.Policy) != nil || daily.Template == 0 || daily.Rules[0].Target != proxyGroup {
		t.Fatal(ValidatePolicy(v.Policy), daily.Template)
	}
}

func TestPlanExitsMoveToPolicy(t *testing.T) {
	i, err := decodeIntent([]byte(`{"schema_version":1,"mode":"smart","policy":{"layout":2,"plan_id":"work","plans":[
 {"id":"default","mesh":[{"id":"a","name":"Other"},{"id":"b"}],"exits":{"vpngate":{"count":3}}},
 {"id":"work","mesh":[{"id":"a","name":"Active"}],"exits":{"warp":{"enabled":true}}}
 ]}}`))
	if err != nil {
		t.Fatal(err)
	}
	p := i.Policy
	if len(p.Mesh) != 2 || p.Mesh[0].ID != "a" || p.Mesh[0].Name != "Active" || p.Mesh[1].ID != "b" || p.Exits == nil || p.Exits.WARP == nil || !p.Exits.WARP.Enabled || p.Exits.VPNGate == nil || p.Exits.VPNGate.Count != 3 {
		t.Fatal(p)
	}
	b, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	var saved struct {
		Plans []map[string]json.RawMessage `json:"plans"`
	}
	if err := json.Unmarshal(b, &saved); err != nil || len(saved.Plans) != 2 {
		t.Fatal(err, string(b))
	}
	for _, pl := range saved.Plans {
		if pl["mesh"] != nil || pl["exits"] != nil {
			t.Fatal(string(b))
		}
	}
}

func TestGlobalSettingsPrecedeDefaultPlanFallback(t *testing.T) {
	for _, id := range []string{"", "gone"} {
		var p Policy
		err := json.Unmarshal(fmt.Appendf(nil, `{"layout":2,"plan_id":%q,"exits":{"warp":{"enabled":false}},"mesh":[{"id":"home","enabled":false}],"plans":[
 {"id":"other","mesh":[{"id":"a"},{"id":"b","name":"Other"}]},
 {"id":"default","exits":{"warp":{"enabled":true}},"mesh":[{"id":"home"},{"id":"b","name":"Default"}]}
 ]}`, id), &p)
		if err != nil || p.Exits == nil || p.Exits.WARP == nil || p.Exits.WARP.Enabled || len(p.Mesh) != 3 || p.Mesh[0].On() || p.Mesh[1].Name != "Default" || p.Mesh[2].ID != "a" {
			t.Fatal(id, err, p)
		}
	}
}
