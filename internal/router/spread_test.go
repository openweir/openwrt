package router

import (
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/subscription"
)

// The cases name group types as mihomo does; these are the router's kinds.
var caseKinds = map[string]string{"select": "selector", "url-test": "urltest", "fallback": "fallback", "load-balance": "loadbalance"}

func TestRegionMembers(t *testing.T) {
	raw, err := os.ReadFile("testdata/region-members.json")
	if err != nil {
		t.Fatal(err)
	}
	var table struct {
		Cases []struct {
			Name   string      `json:"name"`
			Nodes  [][2]string `json:"nodes"`
			Groups []struct {
				Name    string   `json:"name"`
				Type    string   `json:"type"`
				Members []string `json:"members"`
			} `json:"groups"`
			Want map[string][]string `json:"want"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &table); err != nil {
		t.Fatal(err)
	}
	for _, tc := range table.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			codes := map[string]string{}
			for _, pair := range tc.Nodes {
				codes[pair[0]] = pair[1]
			}
			var groups []subscription.Group
			for _, g := range tc.Groups {
				groups = append(groups, subscription.Group{ID: g.Name, Name: g.Name, Kind: caseKinds[g.Type], Members: slices.Clone(g.Members)})
			}
			spreadRegions(groups, func(id string) (string, bool) { code, ok := codes[id]; return code, ok })
			for i, g := range groups {
				want, ok := tc.Want[g.ID]
				if !ok {
					want = tc.Groups[i].Members
				}
				if !slices.Equal(g.Members, want) {
					t.Errorf("%s = %v, want %v", g.ID, g.Members, want)
				}
			}
		})
	}
}

func TestRegionGroups(t *testing.T) {
	raw, err := os.ReadFile("testdata/region-members.json")
	if err != nil {
		t.Fatal(err)
	}
	var table struct {
		Regions []struct {
			Name  string              `json:"name"`
			Nodes []string            `json:"nodes"`
			Want  map[string][]string `json:"want"`
		} `json:"regions"`
	}
	if err := json.Unmarshal(raw, &table); err != nil {
		t.Fatal(err)
	}
	for _, tc := range table.Regions {
		t.Run(tc.Name, func(t *testing.T) {
			p := parseNodes(t, tc.Nodes)
			names := map[string]string{}
			for _, n := range p.Nodes {
				names[n.ID] = n.Name
			}
			composed := compose(usePlan(Intent{}, Plan{ID: "mine"}), p, nil, subscription.Routing{})
			got := map[string][]string{}
			var order []string
			for _, g := range composed.Groups {
				code, ok := strings.CutPrefix(g.ID, "region:")
				if !ok {
					continue
				}
				order = append(order, code)
				for _, id := range g.Members {
					got[code] = append(got[code], names[id])
				}
			}
			if !maps.EqualFunc(got, tc.Want, slices.Equal[[]string]) {
				t.Errorf("region groups = %v, want %v", got, tc.Want)
			}
			if i := slices.Index(order, exitplace.Other); i >= 0 && i != len(order)-1 {
				t.Errorf("其他 is not the last region group: %v", order)
			}
			var offered []string
			for _, g := range composed.Groups {
				if g.ID != proxyGroup {
					continue
				}
				for _, id := range g.Members {
					if code, ok := strings.CutPrefix(id, "region:"); ok {
						offered = append(offered, code)
					}
				}
			}
			if !slices.Equal(offered, order) {
				t.Errorf("Proxy offers regions %v, want %v", offered, order)
			}
		})
	}
}

func TestSelectorsHoldTheNodesOfTheirRegionGroups(t *testing.T) {
	p, err := subscription.Parse("alpha", []byte("http://127.0.0.1:3210#香港 01\nhttp://127.0.0.1:3211#日本 02\nhttp://127.0.0.1:3212#香港 03"))
	if err != nil {
		t.Fatal(err)
	}
	hk1, jp2, hk3 := p.Nodes[0].ID, p.Nodes[1].ID, p.Nodes[2].ID

	plan := usePlan(Intent{}, Plan{ID: "games", Name: "游戏", Groups: []LocalGroup{{ID: "local:pick", Name: "Pick", Others: []string{regionAll, subscription.Direct}}}})
	composed := compose(plan, p, nil, subscription.Routing{})
	var regions []string
	for _, g := range composed.Groups {
		if strings.HasPrefix(g.ID, "region:") {
			regions = append(regions, g.ID)
		}
	}
	if want := slices.Concat(regions, []string{subscription.Direct, hk1, hk3, jp2}); len(regions) != 2 || !slices.Equal(composed.Groups[0].Members, want) {
		t.Fatalf("Pick = %v, want %v", composed.Groups[0].Members, want)
	}

	var own Intent
	own.Policy.PlanID = SubscriptionPlan
	p.Groups = []subscription.Group{
		{ID: "pick", Name: "Pick", Kind: "selector", Members: []string{"hk", "all", subscription.Direct}},
		{ID: "hk", Name: "Hong Kong", Kind: "urltest", Members: []string{hk1, hk3}},
		{ID: "all", Name: "All", Kind: "urltest", Members: []string{hk1, jp2}},
	}
	composed = compose(own, p, nil, subscription.Routing{})
	if want := []string{"hk", "all", subscription.Direct, hk1, hk3}; !slices.Equal(composed.Groups[0].Members, want) {
		t.Fatalf("Pick = %v, want %v", composed.Groups[0].Members, want)
	}
	if !slices.Equal(composed.Groups[1].Members, p.Groups[1].Members) || !slices.Equal(composed.Groups[2].Members, p.Groups[2].Members) {
		t.Fatalf("groups = %v", composed.Groups)
	}
}

// parseNodes is a subscription of http nodes with these names.
func parseNodes(t *testing.T, names []string) subscription.Profile {
	t.Helper()
	var y strings.Builder
	y.WriteString("proxies:\n")
	for i, name := range names {
		fmt.Fprintf(&y, "  - {name: %q, type: http, server: n%d.example, port: 80}\n", name, i)
	}
	p, err := subscription.Parse("alpha", []byte(y.String()))
	if err != nil || len(p.Nodes) != len(names) {
		t.Fatal(err, p.Nodes)
	}
	return p
}

func TestRegionNames(t *testing.T) {
	raw, err := os.ReadFile("testdata/region-members.json")
	if err != nil {
		t.Fatal(err)
	}
	var table struct {
		Names []struct {
			Name   string            `json:"name"`
			Locale string            `json:"locale"`
			Groups []string          `json:"groups"`
			Nodes  []string          `json:"nodes"`
			Want   map[string]string `json:"want"`
		} `json:"names"`
	}
	if err := json.Unmarshal(raw, &table); err != nil {
		t.Fatal(err)
	}
	defer func(saved func() string) { groupLocale = saved }(groupLocale)
	for _, tc := range table.Names {
		t.Run(tc.Name, func(t *testing.T) {
			groupLocale = func() string { return tc.Locale }
			plan := Plan{ID: "mine"}
			for i, name := range tc.Groups {
				plan.Groups = append(plan.Groups, LocalGroup{ID: fmt.Sprintf("local:g%d", i), Name: name, Kind: "selector", Members: []NodeRef{}})
			}
			composed := compose(usePlan(Intent{}, plan), parseNodes(t, tc.Nodes), nil, subscription.Routing{})
			got := map[string]string{}
			for _, g := range composed.Groups {
				if code, ok := strings.CutPrefix(g.ID, "region:"); ok {
					got[code] = g.Name
				}
			}
			if !maps.Equal(got, tc.Want) {
				t.Errorf("region groups = %v, want %v", got, tc.Want)
			}
		})
	}
}
