package router

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/openweir/openwrt/internal/exits"
	"github.com/openweir/openwrt/internal/subscription"
)

func TestExitsAndNetworksCompileAsRuleTargets(t *testing.T) {
	dir := t.TempDir()
	was := []string{ExitsDir, MeshDir, VPNGateList}
	t.Cleanup(func() { ExitsDir, MeshDir, VPNGateList = was[0], was[1], was[2] })
	ExitsDir, MeshDir, VPNGateList = filepath.Join(dir, "exits"), filepath.Join(dir, "mesh"), filepath.Join(dir, "vpngate.json")
	body, err := os.ReadFile("../exits/testdata/vpngate.csv")
	if err != nil {
		t.Fatal(err)
	}
	servers, err := exits.Parse(body)
	if err != nil || len(servers) == 0 {
		t.Fatal(servers, err)
	}
	if err = SaveVPNGate(VPNGateCache{FetchedAt: time.Now(), Servers: servers}); err != nil {
		t.Fatal(err)
	}
	p := placedProfile(t)
	i := initial()
	i.Source = p.Source
	i.Policy.Mesh = []Mesh{{ID: "office", Name: "办公室", Kind: "zerotier", Network: "8056c2e21c000001"}, {ID: "home", Name: "家里", Kind: "tailscale"}}
	i.Policy.Exits = &Exits{VPNGate: &VPNGateExit{Enabled: true, Via: proxyGroup, Countries: []string{servers[0].Country}, Count: 2}, WARP: &WARPExit{Enabled: true}}
	i = usePlan(i, Plan{ID: "mine",
		Rules: []CustomRule{
			{ID: "gate", Rule: subscription.Rule{Match: obj{"domain": "gate.example"}, Target: "exit:vpngate"}},
			{ID: "warp", Rule: subscription.Rule{Match: obj{"domain": "warp.example"}, Target: "exit:warp"}},
			{ID: "office", Rule: subscription.Rule{Match: obj{"ip_cidr": "10.147.0.0/16"}, Target: "mesh:office"}},
			{ID: "home", Rule: subscription.Rule{Match: obj{"ip_cidr": "100.64.0.0/10"}, Target: "mesh:home"}},
		}})
	if e := ValidatePolicy(i.Policy); e != nil {
		t.Fatal(e)
	}
	c := planConfig(t, i, p, subscription.Routing{})
	rules := strings.Join(toStrings(c["rules"]), "\n")
	// Only WARP waits for registration. Tailscale can sign in through the browser.
	if !strings.Contains(rules, "gate.example,exit:vpngate") || !strings.Contains(rules, "10.147.0.0/16,mesh:office") || strings.Contains(rules, "exit:warp") || !strings.Contains(rules, "100.64.0.0/10,mesh:home") {
		t.Fatal(rules)
	}
	gate := groupsOf(c)["exit:vpngate"]
	if gate == nil || len(proxiesOf(gate)) == 0 || len(proxiesOf(gate)) > 2 {
		t.Fatal(gate)
	}
	var office, home map[string]any
	for _, v := range c["proxies"].([]any) {
		x := v.(map[string]any)
		if x["name"] == "mesh:office" {
			office = x
		} else if x["name"] == "mesh:home" {
			home = x
		}
		if slices.Contains(proxiesOf(gate), x["name"].(string)) && x["dialer-proxy"] != proxyGroup {
			t.Fatal("a VPN Gate server does not go through its group", x)
		}
	}
	if _, keyed := home["auth-key"]; keyed || home["type"] != "tailscale" {
		t.Fatal(home)
	}
	if office == nil || office["type"] != "zerotier" || office["state-dir"] != "mesh/office" {
		t.Fatal(office)
	}
	if meshKey(i) == meshKey(initial()) {
		t.Fatal("the networks do not change the restart key")
	}
	if err := SaveWARP(exits.Account{Protocol: exits.ProtocolMASQUE, PrivateKey: "YQ==", PeerPublicKey: "peer", AddressV4: "192.0.2.1", Endpoint: "192.0.2.2:443"}); err != nil {
		t.Fatal(err)
	}
	i.Policy.Plans = append(i.Policy.Plans, Plan{ID: "second", Rules: i.CurrentPlan().Rules})
	for _, id := range []string{"mine", "second"} {
		i.Policy.PlanID = id
		rules = strings.Join(toStrings(planConfig(t, i, p, subscription.Routing{})["rules"]), "\n")
		if !strings.Contains(rules, "warp.example,exit:warp") || !strings.Contains(rules, "10.147.0.0/16,mesh:office") {
			t.Fatal(id, rules)
		}
	}
	key, routes := meshKey(i), routingKey(i, p)
	i.Policy.Mesh[0].Enabled = new(bool)
	if key == meshKey(i) || routes == routingKey(i, p) {
		t.Fatal("disabling a network did not change both keys")
	}
	c = planConfig(t, i, p, subscription.Routing{})
	if strings.Contains(strings.Join(toStrings(c["rules"]), "\n"), "mesh:office") {
		t.Fatal(c["rules"])
	}
	for _, v := range c["proxies"].([]any) {
		if v.(map[string]any)["name"] == "mesh:office" {
			t.Fatal(v)
		}
	}
}
