package router

import (
	"maps"
	"slices"
	"strconv"
	"strings"

	"github.com/openweir/openwrt/internal/subscription"
)

// legacyPolicy is how older releases kept plans: custom rules, groups and regions laid over the
// subscription's own routing or the template, the plan in use inline. Their exits and networks
// decode into the router's own (Policy.UnmarshalJSON).
type legacyPolicy struct {
	Groups   []LocalGroup `json:"groups"`
	Rules    []CustomRule `json:"rules"`
	Hidden   []string     `json:"hidden_regions"`
	Routing  string       `json:"routing"`
	PlanID   string       `json:"plan_id"`
	PlanName string       `json:"plan_name"`
	Plans    []Plan       `json:"plans"`
}

// StartOnWARP chooses WARP in the manual groups that list it first and have no choice yet: they
// started on it, which now stands last. Only an older release's plans put it before other members.
func StartOnWARP(i Intent) Intent {
	i = i.clone()
	for _, p := range i.Policy.Plans {
		scope := "plan:" + p.ID
		for _, g := range p.Groups {
			if len(g.Others) == 0 || g.Others[0] != WARP || g.Kind != "" && g.Kind != "selector" || i.Choices[scope][g.ID] != "" {
				continue
			}
			if i.Choices[scope] == nil {
				i.Choices[scope] = map[string]string{}
			}
			i.Choices[scope][g.ID] = WARP
		}
	}
	return i
}

// settleWARP drops, once, the 经由 WARP was always saved with unless told otherwise: Proxy, or the
// first group of the plan in use. For the subscription's own plan that was an ID the core never had,
// and so is one no plan has any more.
func settleWARP(i Intent, s profileStore) Intent {
	if i.Policy.Defaults >= policyDefaults {
		return i
	}
	i.Policy.Defaults = policyDefaults
	x := i.Policy.Exits
	if x == nil || x.WARP == nil || !strings.HasPrefix(x.WARP.Via, "local:") {
		return i
	}
	via, plan, byDefault := x.WARP.Via, i.CurrentPlan(), i
	if plan.ID == SubscriptionPlan {
		p, _ := s.Load(i.Source)
		plan = SubscriptionCopy(p)
	}
	byDefault.Policy.PlanID = DefaultPlan
	known := slices.ContainsFunc(append(slices.Clone(i.Policy.Plans), byDefault.CurrentPlan()), func(p Plan) bool {
		return slices.ContainsFunc(p.Editable().RoutedGroups(), func(g LocalGroup) bool { return g.ID == via })
	})
	if via == proxyGroup || via == plan.Editable().RoutedGroups()[0].ID || !known {
		exits, warp := *x, *x.WARP
		warp.Via = ""
		exits.WARP, i.Policy.Exits = &warp, &exits
	}
	return i
}

// upgradeIntent moves an older release's plans into plans that hold the routing whole: each takes
// what it was laid over (the subscription's own groups and rules when it had them, else the
// template), its custom rules first. A plan that added nothing is the default plan. Routes and
// selections to the subscription's groups follow them by name; others go through the Proxy group.
// 订阅自带 is the subscription plan. Own routing too long to copy into every plan leaves them on
// the template, and the subscription plan keeps it.
func upgradeIntent(i Intent, s profileStore, r subscription.Routing) Intent {
	old := *i.Policy.legacy
	i.Policy.legacy = nil
	i.Policy.Layout, i.Policy.Plans = planLayout, nil

	p, err := s.Load(i.Source)
	own := err == nil && !p.Local && p.Template == nil && (len(p.Rules) > 0 || p.Final != "")
	total := 0
	for _, pl := range append([]Plan{{Rules: old.Rules}}, old.Plans...) {
		n := len(p.Rules) + len(pl.Rules)
		total += n
		own = own && n <= maxPlanRules && total <= maxTotalRules
	}
	var groups []LocalGroup
	var rules []CustomRule
	var final string
	var version int64
	if own {
		groups, rules, final = copyRouting(p)
	} else {
		groups, rules, final = templatePlan(r)
		version = r.Version
	}
	// The subscription's groups by their new IDs, found by name.
	renamed := map[string]string{}
	if err == nil {
		for _, g := range p.Groups {
			if k := slices.IndexFunc(groups, func(n LocalGroup) bool { return n.Name == g.Name }); k >= 0 {
				renamed[g.ID] = groups[k].ID
			}
		}
	}
	target := func(t string) string {
		if !strings.HasPrefix(t, "group:") {
			return t
		}
		if id := renamed[t]; id != "" {
			return id
		}
		return proxyGroup
	}

	if i.Policy.Exits != nil {
		x := *i.Policy.Exits
		if x.WARP != nil {
			w := *x.WARP
			// These releases offered the subscription's own groups first.
			if k := slices.IndexFunc(p.Groups, func(g subscription.Group) bool { return !g.Hidden }); k >= 0 && w.Via == p.Groups[k].ID {
				w.Via = ""
			}
			w.Via, x.WARP = target(w.Via), &w
		}
		if x.VPNGate != nil {
			v := *x.VPNGate
			v.Via, x.VPNGate = target(v.Via), &v
		}
		i.Policy.Exits = &x
	}
	i.Policy.Mesh = slices.Clone(i.Policy.Mesh)
	for k := range i.Policy.Mesh {
		i.Policy.Mesh[k].Via = target(i.Policy.Mesh[k].Via)
	}

	taken := map[string]bool{SubscriptionPlan: true}
	convert := func(pl Plan) Plan {
		if len(pl.Groups) == 0 && len(pl.Rules) == 0 && !own && !taken[DefaultPlan] {
			taken[DefaultPlan] = true
			return Plan{ID: DefaultPlan, Hidden: pl.Hidden}
		}
		base := pl.ID
		if !planID.MatchString(base) {
			base = "plan"
		}
		id := base
		for n := 2; taken[id]; n++ {
			id = base[:min(len(base), 56)] + "-" + strconv.Itoa(n)
		}
		taken[id] = true
		out := Plan{ID: id, Name: first(pl.Name, "我的方案"), Edited: true, Template: version, Final: final, Hidden: pl.Hidden}
		mine := map[string]bool{}
		for _, g := range pl.Groups {
			g.Others = slices.Clone(g.Others)
			for k, o := range g.Others {
				g.Others[k] = target(o)
			}
			mine[g.ID] = true
			out.Groups = append(out.Groups, g)
		}
		for _, g := range groups {
			if !mine[g.ID] {
				out.Groups = append(out.Groups, g)
			}
		}
		ruleIDs := map[string]bool{}
		for _, cr := range pl.Rules {
			cr.Target = target(cr.Target)
			ruleIDs[cr.ID] = true
			out.Rules = append(out.Rules, cr)
		}
		for _, cr := range rules {
			for ruleIDs[cr.ID] {
				cr.ID += "-"
			}
			out.Rules = append(out.Rules, cr)
		}
		i.Policy.Upgraded = true
		return out
	}
	active := convert(Plan{ID: first(old.PlanID, "daily"), Name: old.PlanName, Groups: old.Groups, Rules: old.Rules, Hidden: old.Hidden})
	i.Policy.Plans = append(i.Policy.Plans, active)
	for _, pl := range old.Plans {
		i.Policy.Plans = append(i.Policy.Plans, convert(pl))
	}
	i.Policy.PlanID = active.ID
	if old.Routing == "subscription" {
		i.Policy.PlanID = SubscriptionPlan
	} else {
		i.Policy.Devices = slices.Clone(i.Policy.Devices)
		for k, d := range i.Policy.Devices {
			i.Policy.Devices[k].Target = target(d.Target)
		}
	}

	// The selections of the plan in use's groups go with it.
	if saved := i.Choices[i.Source]; len(saved) > 0 && i.Policy.PlanID != SubscriptionPlan {
		scope := map[string]string{}
		for group, member := range saved {
			if strings.HasPrefix(group, "local:") || group == Global || group == Local {
				scope[group] = member
			} else if id := renamed[group]; id != "" && strings.HasPrefix(group, "group:") {
				scope[id] = member
			}
		}
		if len(scope) > 0 {
			i.Choices = maps.Clone(i.Choices)
			i.Choices["plan:"+active.ID] = scope
		}
	}
	return i
}

func first(v ...string) string {
	for _, s := range v {
		if s != "" {
			return s
		}
	}
	return ""
}
