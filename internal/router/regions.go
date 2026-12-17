package router

import (
	"errors"

	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/subscription"
	"github.com/openweir/subconv/regions"
)

// regionOf is the region a node is in, by the table the router places nodes by
// (subscription.Regions), as the pages read it: where its traffic was seen to leave, else what
// its name says, else exitplace.Other.
func regionOf(t *regions.Table, c *exitplace.Cache, n subscription.Node) string {
	return c.Region(t, exitplace.NodeKey(n), n.Name)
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
