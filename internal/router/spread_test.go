package router

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"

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
