package main

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"github.com/openweir/openwrt/internal/router"
	"github.com/openweir/openwrt/internal/subscription"
)

// keepRouting refreshes the routing template once the clock and the core settle after a start,
// then every six hours; a refresh that fails is tried again after ten minutes.
func (s *app) keepRouting(ctx context.Context) {
	timer := time.NewTimer(2 * time.Minute)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		next := 6 * time.Hour
		if _, err := s.checkRouting(ctx); err != nil {
			next = 10 * time.Minute
		}
		timer.Reset(next)
	}
}

// checkRouting has the subscription helper fetch the template and its rule sets, and rebuilds
// the configuration when a new version arrived.
func (s *app) checkRouting(ctx context.Context) (json.RawMessage, error) {
	table := subscription.Regions()
	out, err := child(ctx, "openweir-subscription", []string{"routing"}, []byte("{}"))
	moved := s.tableChanged(table)
	if err != nil {
		if moved {
			s.m.Refresh("")
		}
		return nil, err
	}
	var r struct {
		OK   bool `json:"ok"`
		Data struct {
			Updated bool `json:"updated"`
		} `json:"data"`
	}
	// The helper's answer names why it failed.
	if json.Unmarshal(out, &r) != nil || !r.OK {
		if moved {
			s.m.Refresh("")
		}
		return out, errRouting
	}
	if r.Data.Updated || moved {
		s.m.Refresh("")
	}
	return out, nil
}

var errRouting = errors.New("routing_unavailable")

// planEntry is a plan as the rules page lists it.
type planEntry struct {
	ID       string `json:"id"`
	Name     string `json:"name,omitempty"`
	Icon     string `json:"icon,omitempty"`
	Edited   bool   `json:"edited,omitempty"`
	ReadOnly bool   `json:"read_only,omitempty"`
	Template int64  `json:"template,omitempty"`
	Rules    int    `json:"rules"`
	Groups   int    `json:"groups"`
}

func entryOf(p router.Plan) planEntry {
	e := planEntry{ID: p.ID, Name: p.Name, Icon: p.Icon, Edited: p.Edited, Template: p.Template}
	p = p.Editable()
	e.Rules, e.Groups = len(p.Rules), len(p.RoutedGroups())
	return e
}

// groupView is a group of a plan as it routes: its members by ID.
type groupView struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Kind    string   `json:"kind"`
	Hidden  bool     `json:"hidden,omitempty"`
	Members []string `json:"members"`
}

// routingView is what the rules page shows of a plan (the plan in use unless id names another):
// the plans, the plan as an edit starts from, its groups with the pool's nodes in them by name,
// and the template's plan for a new one.
func routingView(i router.Intent, id string) (any, error) {
	r, _ := subscription.ReadRouting()
	store := router.Sources()
	current := i.CurrentPlan().ID
	plans := []planEntry{entryOf(router.Plan{ID: router.DefaultPlan})}
	primary, err := store.Load(i.Source)
	own := err == nil && !primary.Local && primary.Template == nil && (len(primary.Rules) > 0 || primary.Final != "")
	if own || current == router.SubscriptionPlan {
		plans = append(plans, planEntry{ID: router.SubscriptionPlan, ReadOnly: true, Rules: len(primary.Rules), Groups: len(primary.Groups)})
	}
	for _, p := range i.Policy.Plans {
		if p.ID == router.DefaultPlan {
			plans[0] = entryOf(p)
			continue
		}
		plans = append(plans, entryOf(p))
	}
	if id == "" {
		id = current
	}
	if !slices.ContainsFunc(plans, func(p planEntry) bool { return p.ID == id }) {
		return nil, errors.New("plan unavailable")
	}
	view := i
	view.Policy.PlanID = id
	plan := view.CurrentPlan().Editable()
	composed := router.ShowProfile(view, store)
	if id == router.SubscriptionPlan {
		plan = router.SubscriptionCopy(primary)
	}
	var groups []groupView
	for _, g := range composed.Groups {
		groups = append(groups, groupView{g.ID, g.Name, g.Kind, g.Hidden, g.Members})
	}
	nodes := map[string]string{}
	for _, n := range composed.Nodes {
		nodes[n.ID] = n.Summary().Name
	}
	return map[string]any{
		"template": map[string]any{"version": r.Version, "generated": r.Generated}, "template_plan": router.Plan{ID: router.DefaultPlan}.Editable(),
		"current": current, "plans": plans, "plan": plan, "groups": groups, "nodes": nodes, "final": composed.Final,
		"pool": i.Pool, "scope": view.Scope(), "choices": i.Choices[view.Scope()],
	}, nil
}
