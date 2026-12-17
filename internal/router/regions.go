package router

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"strings"

	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/subscription"
	"github.com/openweir/subconv/regions"
)

// regionOf is the region a node is in, by the table the router places nodes by
// (subscription.Regions), as the pages read it: where its traffic was seen to leave, else what
// its name says, else exitplace.Other (其他).
func regionOf(t *regions.Table, c *exitplace.Cache, n subscription.Node) string {
	return c.Region(t, exitplace.NodeKey(n), n.Name)
}

// otherNames are 其他's names by language, as subconv's table gives the other regions'.
var otherNames = map[string]string{"en": "Other regions", "zh-CN": "其他地区", "zh-TW": "其他地區", "ja": "その他の地域", "ko": "기타 지역",
	"de": "Andere Regionen", "fr": "Autres régions", "es": "Otras regiones", "it": "Altre regioni", "pt": "Outras regiões"}

// groupLocale is the language region groups are named in: LuCI's, else simplified Chinese when it
// follows each browser's.
var groupLocale = func() string {
	b, _ := command(context.Background(), "uci", "-q", "get", "luci.main.lang")
	if lang := strings.TrimSpace(string(b)); lang != "" && lang != "auto" {
		return lang
	}
	return "zh-CN"
}

// regionGroupName is a region's name in a locale. When a node or another group has that name, the
// region's code follows it in parentheses, and a number after that while that is taken too.
func regionGroupName(code, locale string, taken map[string]bool) string {
	region, ok := subscription.Regions().Get(code)
	switch {
	case code == exitplace.Other:
		region = regions.Region{Code: code, Names: otherNames}
	case !ok:
		region = regions.Region{Code: code, Names: map[string]string{"en": code}}
	}
	name := region.Name(locale)
	if !taken[name] {
		return name
	}
	coded := name + " (" + code + ")"
	name = coded
	for i := 2; taken[name]; i++ {
		name = coded + " " + strconv.Itoa(i)
	}
	return name
}

// automaticKinds are the group kinds that pick a member by themselves.
var automaticKinds = []string{"urltest", "fallback", "loadbalance"}

// spreadRegions gives each selector group the nodes of its members that pick by themselves among
// nodes of one region and nothing else, after its own, so a node there is picked in the selector
// itself. region says the region of a member that is a node.
func spreadRegions(groups []subscription.Group, region func(id string) (string, bool)) {
	picks := map[string][]string{}
	for _, g := range groups {
		if !slices.Contains(automaticKinds, g.Kind) || len(g.Members) == 0 {
			continue
		}
		first, _ := region(g.Members[0])
		if !slices.ContainsFunc(g.Members, func(id string) bool { code, node := region(id); return !node || code != first }) {
			picks[g.ID] = g.Members
		}
	}
	for k, g := range groups {
		if g.Kind != "selector" {
			continue
		}
		members := slices.Clone(g.Members)
		for _, id := range g.Members {
			for _, n := range picks[id] {
				if !slices.Contains(members, n) {
					members = append(members, n)
				}
			}
		}
		groups[k].Members = members
	}
}

// nodeRegions says the region of each of p's nodes: its exit's, else its name's, else ZZ.
func nodeRegions(p subscription.Profile) func(id string) (string, bool) {
	table, exits := subscription.Regions(), exitplace.Default.Read()
	codes := make(map[string]string, len(p.Nodes))
	for _, n := range p.Nodes {
		codes[n.ID] = regionOf(table, exits, n)
	}
	return func(id string) (string, bool) { code, ok := codes[id]; return code, ok }
}

func fastest(p subscription.Profile, group, region string, delays map[string]uint64) string {
	all := group == Global || group == Local && p.Local
	members := map[string]bool{}
	if !all {
		for _, g := range p.Groups {
			if g.ID == group && g.Kind == "selector" {
				for _, id := range g.Members {
					members[id] = true
				}
				break
			}
		}
	}
	table, exits := subscription.Regions(), exitplace.Default.Read()
	best := ""
	for _, n := range p.Nodes {
		if !all && !members[n.ID] {
			continue
		}
		if regionOf(table, exits, n) != region {
			continue
		}
		d, measured := delays[n.ID]
		fastestDelay, known := delays[best]
		if best == "" || measured && (!known || d < fastestDelay) {
			best = n.ID
		}
	}
	return best
}

func (m *Manager) ChooseRegion(i Intent, group, region string, p subscription.Profile, delays map[string]uint64) (uint64, error) {
	node := fastest(p, group, region, delays)
	if node == "" {
		return 0, errors.New("unknown selectable member")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.state.Intent.Revision != i.Revision {
		return 0, ErrRevisionChanged
	}
	return m.chooseLocked(i.Scope(), group, node, region)
}

func (m *Manager) FollowRegions(i Intent, p subscription.Profile, delays map[string]uint64) error {
	scope := i.Scope()
	next := map[string]string{}
	for group, region := range i.Follow[scope] {
		node := fastest(p, group, region, delays)
		if node != i.Choices[scope][group] {
			next[group] = node
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.state.Intent.Revision != i.Revision {
		return ErrRevisionChanged
	}
	for group, node := range next {
		region := i.Follow[scope][group]
		if node == "" {
			current := m.state.Intent.clone()
			delete(current.Follow[scope], group)
			current.Revision++
			if e := m.store.Save(current); e != nil {
				return e
			}
			if m.state.Applied == m.state.Intent.Revision {
				m.state.Applied = current.Revision
			}
			m.state.Intent = current
			continue
		}
		if _, e := m.chooseLocked(scope, group, node, region); e != nil {
			return e
		}
	}
	return nil
}
