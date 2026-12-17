package router

import (
	"net/netip"
	"strings"
	"testing"

	"github.com/openweir/openwrt/internal/subscription"
)

// Reload closes open connections exactly when routingKey changes.
func TestSwitchingRoutingRulesResetsConnectionsButRefreshesDoNot(t *testing.T) {
	i := Intent{Mode: "smart", Source: "s", Policy: Policy{PlanID: SubscriptionPlan}}
	node := func(server string) subscription.Node {
		return subscription.Node{ID: "node:" + server, Name: "HK 01", Protocol: "trojan", Server: server, Port: 443}
	}
	group := []subscription.Group{{ID: "group:proxy", Name: "Proxy", Kind: "selector", Members: []string{"node:a.example"}}}
	own := subscription.Profile{Source: "s", Format: "clash", Nodes: []subscription.Node{node("a.example")}, Groups: group,
		Rules: []subscription.Rule{{Match: map[string]any{"domain_suffix": []any{"example.com"}}, Target: "group:proxy"}}, Final: "group:proxy"}
	template := own
	template.Rules = []subscription.Rule{{Match: map[string]any{"domain_suffix": []any{"google.com"}}, Target: "group:proxy"}}
	template.Template = &subscription.TemplateUse{Version: 1700000000, Reason: "requested"}
	local := own
	local.Local, local.Rules, local.Groups, local.Final = true, nil, nil, ""

	// Same nodes, different rules in effect.
	for _, c := range []struct {
		name     string
		from, to subscription.Profile
	}{{"own to template", own, template}, {"template to own", template, own}, {"own to local", own, local}, {"template to local", template, local}} {
		if routingKey(i, c.from) == routingKey(i, c.to) {
			t.Errorf("%s kept open connections on the old route", c.name)
		}
	}
	newer := template
	newer.Template = &subscription.TemplateUse{Version: 1700086400, Reason: "requested"}
	if routingKey(i, template) == routingKey(i, newer) {
		t.Error("a new template version kept open connections on the old route")
	}

	// Same rules in effect, nodes, plan and counters refreshed.
	refresh := func(p subscription.Profile) subscription.Profile {
		p.Nodes = []subscription.Node{node("b.example"), node("c.example")}
		if !p.Local {
			p.Groups = []subscription.Group{{ID: "group:proxy", Name: "Proxy", Kind: "selector", Members: []string{"node:b.example", "node:c.example"}}}
		}
		p.Notices = []subscription.Notice{{Code: "unsupported_node"}}
		p.Title = "1 GB left"
		if p.Template != nil {
			// The same template, from the router's copy this time and for another reason.
			p.Template = &subscription.TemplateUse{Version: p.Template.Version, Reason: "dropped_rules"}
		}
		return p
	}
	for name, p := range map[string]subscription.Profile{"own": own, "template": template, "local": local} {
		if routingKey(i, p) != routingKey(i, refresh(p)) {
			t.Errorf("refreshing a subscription on its %s rules closed open connections", name)
		}
	}

	// A plan: its rules count, the pool's nodes do not.
	plan := i
	plan.Policy.PlanID = DefaultPlan
	if routingKey(plan, own) == routingKey(i, own) || routingKey(plan, own) == routingKey(plan, template) {
		t.Error("another plan or a new template's rules kept open connections on the old route")
	}
	if routingKey(plan, own) != routingKey(plan, refresh(own)) {
		t.Error("refreshing the pool closed open connections")
	}
}

func TestGlobalModeTakesOverMainlandAddressesToo(t *testing.T) {
	smart, global := Intent{Mode: "smart"}, Intent{Mode: "global"}
	n := Network{Method: "tproxy", Bypass: BypassMainland}
	if regionBypass(smart, n) != BypassMainland || regionBypass(global, n) != "" {
		t.Fatal("the region bypass belongs to smart mode only")
	}
	overseas := n
	overseas.Bypass = BypassOverseas
	if regionBypass(smart, overseas) != BypassOverseas || regionBypass(global, overseas) != "" || networkKey(smart, n) == networkKey(smart, overseas) {
		t.Fatal("switching the bypassed region kept the old takeover")
	}
	// Switching modes with the shortcut on re-applies the firewall; without it, the core reloads in place.
	if networkKey(smart, n) == networkKey(global, n) {
		t.Fatal("mode switch kept the shortcut")
	}
	n.Bypass = BypassOff
	if networkKey(smart, n) != networkKey(global, n) {
		t.Fatal("mode switch without the shortcut forces a restart")
	}
	failOpen := n
	failOpen.FailOpen = true
	if networkKey(smart, n) == networkKey(smart, failOpen) {
		t.Fatal("fault fallback change kept the old takeover")
	}
}

// The network helper is told the family, the China shortcut, the router's role and the core's
// group: it exempts the group the manager launches the core in and resolves none of its own.
func TestApplyPassesTheCoreGroupToTheNetworkHelper(t *testing.T) {
	smart, global := Intent{Mode: "smart"}, Intent{Mode: "global"}
	for _, c := range []struct {
		i    Intent
		n    Network
		gid  int
		want string
	}{
		{smart, Network{}, 65534, "apply ipv4 main-router gid=65534"},
		{smart, Network{Family6: true, Bypass: BypassMainland}, 65534, "apply ipv6 china main-router gid=65534"},
		{global, Network{Bypass: BypassMainland, SideRouter: true}, 4242, "apply ipv4 side-router gid=4242"},
		{smart, Network{Bypass: BypassOverseas}, 7, "apply ipv4 overseas main-router gid=7"},
		{global, Network{Bypass: BypassOverseas}, 7, "apply ipv4 main-router gid=7"},
		{smart, Network{Bypass: BypassOff}, 7, "apply ipv4 main-router gid=7"},
		{smart, Network{Family6: true, SideRouter: true}, 99, "apply ipv6 side-router gid=99"},
	} {
		if got := strings.Join(applyArgs(c.i, c.n, c.gid), " "); got != c.want {
			t.Errorf("%+v %+v %d: %q, want %q", c.i, c.n, c.gid, got, c.want)
		}
	}
}

func TestRotatingIPv6PrefixKeepsAnIPv4OnlyTakeover(t *testing.T) {
	lan := func(v6 string) map[string][]netip.Prefix {
		return map[string][]netip.Prefix{"br-lan": {netip.MustParsePrefix("192.168.1.1/24"), netip.MustParsePrefix(v6)}}
	}
	i := Intent{Mode: "smart"}
	before, after := Network{Method: "tproxy", LAN: lan("240e:1::1/64")}, Network{Method: "tproxy", LAN: lan("240e:2::1/64")}
	if networkKey(i, before) != networkKey(i, after) {
		t.Fatal("a new delegated prefix restarted an IPv4-only takeover")
	}
	before.Family6, after.Family6 = true, true
	if networkKey(i, before) == networkKey(i, after) {
		t.Fatal("a new prefix kept the IPv6 takeover on the old one")
	}
	if len(before.LAN["br-lan"]) != 2 {
		t.Fatal("the key changed the network's own prefixes")
	}
}
