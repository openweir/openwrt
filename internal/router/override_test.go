package router

import (
	"errors"
	"slices"
	"strings"
	"testing"
)

func TestOverridesMergeAroundTheRoutersOwn(t *testing.T) {
	p := placedProfile(t)
	i := initial()
	i.Source = p.Source
	i.Policy.Override = "rule-providers:\n  extra:\n    type: http\n    behavior: domain\n    url: https://rules.example/extra.yaml\n    path: ./rulesets/extra.yaml\ndns:\n  nameserver:\n    - https://dns.example/dns-query\nprepend-rules:\n  - DOMAIN-SUFFIX,intranet.example,DIRECT\nappend-rules:\n  - DOMAIN,last.example,REJECT\n"
	i.Policy.Overrides = map[string]string{p.Source: "prepend-rules:\n  - DOMAIN,own.example,DIRECT\n"}
	if e := ValidatePolicy(i.Policy); e != nil {
		t.Fatal(e)
	}
	n := Network{Method: "tproxy", Resolver: "192.0.2.53", DNS: true}
	c := configForTest(t, i, p, n)
	rules := toStrings(c["rules"])
	at := slices.Index(rules, "DOMAIN-SUFFIX,intranet.example,DIRECT")
	if at < 1 || !strings.HasPrefix(rules[0], "IP-CIDR,10.0.0.0/8") || strings.HasPrefix(rules[at-1], "DOMAIN") || rules[len(rules)-2] != "DOMAIN,last.example,REJECT" || !strings.HasPrefix(rules[len(rules)-1], "MATCH,") {
		t.Fatal(rules)
	}
	if slices.Contains(rules, "DOMAIN,own.example,DIRECT") {
		t.Fatal("a subscription's own override applied to a plan")
	}
	dns := c["dns"].(map[string]any)
	if ns := dns["nameserver"].([]any); len(ns) != 1 || ns[0] != "https://dns.example/dns-query" || dns["listen"] == nil {
		t.Fatal(dns)
	}
	i.Policy.Routing = RoutingSubscription
	if rules = toStrings(configForTest(t, i, p, n)["rules"]); !slices.Contains(rules, "DOMAIN,own.example,DIRECT") {
		t.Fatal(rules)
	}
}

func TestOverridesKeepTheRoutersSettings(t *testing.T) {
	for text, want := range map[string]OverrideError{
		"mixed-port: 7890\n":                             {1, "override_router_key"},
		"dns:\n  nameserver: []\n  listen: 0.0.0.0:53\n": {3, "override_router_key"},
		"rules:\n  - MATCH,DIRECT\n":                     {1, "override_replaces_routing"},
		"prepend-rules: DOMAIN,a,DIRECT\n":               {1, "override_not_list"},
		"dns: a\n  nameserver: b\n":                      {2, "override_yaml"},
		"- a\n":                                          {1, "override_not_mapping"},
	} {
		var got OverrideError
		if e := CheckOverride(text); !errors.As(e, &got) || got != want {
			t.Errorf("%q: %v, want %v", text, e, want)
		}
	}
	if CheckOverride("") != nil || CheckOverride("# only a comment\n") != nil {
		t.Fatal("an empty override refused")
	}
}
