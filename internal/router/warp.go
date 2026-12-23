package router

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/openweir/openwrt/internal/exits"
	"github.com/openweir/openwrt/internal/subscription"
)

// WARP is the WARP exit's name in the core and in groups, rules and choices.
const WARP = "exit:warp"

// WARPRoute says whether WARP can be chosen, what it connects through, and the groups it cannot be
// chosen in because its own connection may pass through them. Error is why a WARP that is on and
// registered cannot be chosen at all.
type WARPRoute struct {
	Ready   bool     `json:"ready"`
	Via     string   `json:"via,omitempty"`
	Blocked []string `json:"blocked,omitempty"`
	Error   string   `json:"error,omitempty"`
}

// WARPRoute reads WARP's 经由 over a profile. A via that is empty or that the profile does not have
// is Auto, which build adds where the profile lacks it. A via that leads to no node would let WARP
// connect directly, so it leaves WARP out.
func (i Intent) WARPRoute(p subscription.Profile) WARPRoute {
	x := i.Policy.Exits
	if x == nil || x.WARP == nil || !x.WARP.Enabled {
		return WARPRoute{}
	}
	if _, ok := ReadWARP(); !ok {
		return WARPRoute{}
	}
	r := i.routes(p)
	route := WARPRoute{Via: x.WARP.Via}
	if !r.known[route.Via] {
		route.Via = autoGroup
	}
	reached := r.from(route.Via)
	for _, g := range p.Groups {
		if reached[g.ID] {
			route.Blocked = append(route.Blocked, g.ID)
		}
	}
	if i.Mode == "global" || p.Local {
		// These run without VPN Gate and the networks.
		reached = Intent{}.routes(p).from(route.Via)
	}
	route.Ready = route.Via == subscription.Direct || route.Via == subscription.Reject || r.node(reached)
	if !route.Ready {
		route.Error = exits.ErrWarpNode.Error()
	}
	return route
}

// Offer makes WARP the last member of every selector it can be chosen in, and of no other group. A
// selector without other members takes it only when it held WARP already.
func (r WARPRoute) Offer(groups []subscription.Group) {
	for k, g := range groups {
		members := slices.DeleteFunc(slices.Clone(g.Members), func(m string) bool { return m == WARP })
		if r.Ready && g.Kind == "selector" && len(g.Members) > 0 && !slices.Contains(r.Blocked, g.ID) {
			members = append(members, WARP)
		}
		groups[k].Members = members
	}
}

// GlobalAuto is Auto, which global mode offers and starts on, when it leads to nodes and not straight
// out; else "". build adds it where the profile lacks it.
func GlobalAuto(p subscription.Profile) string {
	r := Intent{}.routes(p)
	for _, n := range p.Nodes {
		delete(r.next, n.ID) // what a node connects through is not where Auto leaves
	}
	reached := r.from(autoGroup)
	if !r.node(reached) || reached[subscription.Direct] {
		return ""
	}
	return autoGroup
}

// routes are what a profile's nodes and groups, VPN Gate and the networks connect through.
type routes struct {
	next  map[string][]string
	nodes []subscription.Node
	known map[string]bool // the profile's nodes and groups, and the ways straight out
}

func (i Intent) routes(p subscription.Profile) routes {
	r := routes{map[string][]string{}, p.Nodes, map[string]bool{subscription.Direct: true, subscription.Reject: true}}
	for _, n := range p.Nodes {
		r.next[autoGroup] = append(r.next[autoGroup], n.ID)
		if d := n.Dialer(); d != "" {
			r.next[n.ID] = []string{d}
		}
		r.known[n.ID] = true
	}
	for _, g := range p.Groups {
		r.next[g.ID], r.known[g.ID] = g.Members, true
	}
	fallback := fallbackGroup(p.Groups, p.Final)
	through := func(via string) []string {
		if via == "" || r.known[via] {
			return []string{via}
		}
		return []string{via, fallback}
	}
	if x := i.Policy.Exits; x != nil && x.VPNGate != nil && x.VPNGate.Enabled {
		r.next["exit:vpngate"] = through(x.VPNGate.Via)
	}
	for _, m := range i.Policy.Mesh {
		if m.On() {
			r.next["mesh:"+m.ID] = through(m.Via)
		}
	}
	return r
}

// from is what a connection to id may pass through, id included; WARP's own way is left out.
func (r routes) from(id string) map[string]bool {
	reached := map[string]bool{}
	var visit func(string)
	visit = func(id string) {
		if id != WARP && !reached[id] {
			reached[id] = true
			for _, m := range r.next[id] {
				visit(m)
			}
		}
	}
	visit(id)
	return reached
}

func (r routes) node(reached map[string]bool) bool {
	return slices.ContainsFunc(r.nodes, func(n subscription.Node) bool { return reached[n.ID] })
}

// fallbackGroup takes the routes to a group the profile no longer has: its Proxy group, else the
// default route.
func fallbackGroup(groups []subscription.Group, end string) string {
	if k := slices.IndexFunc(groups, func(g subscription.Group) bool { return g.ID == proxyGroup || g.Name == "Proxy" }); k >= 0 {
		return groups[k].ID
	}
	return end
}

// WARPFailure is why the last registration failed, kept until one succeeds.
type WARPFailure struct {
	Error string    `json:"error"`
	At    time.Time `json:"at"`
}

func warpFailurePath() string { return filepath.Join(ExitsDir, "warp-failed.json") }

func ReadWARPFailure() *WARPFailure {
	var f WARPFailure
	b, err := os.ReadFile(warpFailurePath())
	if err != nil || json.Unmarshal(b, &f) != nil || f.Error == "" {
		return nil
	}
	return &f
}

func SaveWARPFailure(f WARPFailure) error {
	b, err := json.Marshal(f)
	if err != nil {
		return err
	}
	return Atomic(warpFailurePath(), b, 0600)
}
