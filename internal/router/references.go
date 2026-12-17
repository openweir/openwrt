package router

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/subscription"
)

// The plans every router has: the template's (分流模板), which follows the template until it is
// edited, and the primary subscription's own groups and rules, read only.
const (
	DefaultPlan      = "default"
	SubscriptionPlan = "subscription"
)

type NodeRef struct {
	Source string `json:"source"`
	ID     string `json:"node"`
}

// LocalGroup is a plan's proxy group. Its members are, in order, Others, the nodes picked by hand,
// then the pool's nodes All or Filter adds, less those Exclude names.
type LocalGroup struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind,omitempty"`
	// Others are members that are not nodes: groups, regions (region:* is every region group),
	// exits, networks, 直连 and 拦截.
	Others  []string  `json:"others,omitempty"`
	Members []NodeRef `json:"members"`
	All     bool      `json:"all,omitempty"`
	Filter  string    `json:"filter,omitempty"`
	Exclude string    `json:"exclude,omitempty"`
	Hidden  bool      `json:"hidden,omitempty"`
	// Options set how a group that tests its members does it: url, interval, tolerance, timeout,
	// lazy and strategy.
	Options map[string]any `json:"options,omitempty"`
}

// Plan is a routing plan (分流方案): its groups, its rules in order and the default route, and the
// regions, chained exits and networks it routes by.
type Plan struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
	// Icon names the plan's icon, as the apps draw it beside its name.
	Icon string `json:"icon,omitempty"`
	// Edited marks a default plan with groups and rules of its own; until then it follows the template.
	Edited bool `json:"edited,omitempty"`
	// Template is the version of the template the groups and rules were taken from.
	Template int64        `json:"template,omitempty"`
	Groups   []LocalGroup `json:"groups,omitempty"`
	Rules    []CustomRule `json:"rules,omitempty"`
	Final    string       `json:"final,omitempty"`
	Hidden   []string     `json:"hidden_regions,omitempty"`
	Exits    *Exits       `json:"exits,omitempty"`
	Mesh     []Mesh       `json:"mesh,omitempty"`
}

func (p Plan) followsTemplate() bool { return p.ID == DefaultPlan && !p.Edited }

// Editable is the plan as an edit starts from: where the default plan follows the template, its
// copy of the template's groups and rules.
func (p Plan) Editable() Plan {
	if p.followsTemplate() {
		r := readRouting()
		p.Groups, p.Rules, p.Final = templatePlan(r)
		p.Template, p.Edited = r.Version, true
	}
	return p
}

// CurrentPlan is the plan in use; the default one when none is chosen or the chosen one is gone.
func (i Intent) CurrentPlan() Plan {
	id := i.Policy.PlanID
	if id == "" {
		id = DefaultPlan
	}
	if id == SubscriptionPlan {
		return Plan{ID: SubscriptionPlan}
	}
	for _, p := range i.Policy.Plans {
		if p.ID == id {
			return p
		}
	}
	for _, p := range i.Policy.Plans {
		if p.ID == DefaultPlan {
			return p
		}
	}
	return Plan{ID: DefaultPlan}
}

// Scope keys the saved group selections: the subscription's own groups by the subscription, a
// plan's by the plan.
func (i Intent) Scope() string {
	if p := i.CurrentPlan(); p.ID != SubscriptionPlan {
		return "plan:" + p.ID
	}
	return i.Source
}

// sources are the subscriptions whose nodes route: the primary first, then the pool, then those
// the plan in use picks nodes of by hand.
func (i Intent) sources() []string {
	out := []string{i.Source}
	add := func(s string) {
		if s != "" && !slices.Contains(out, s) {
			out = append(out, s)
		}
	}
	for _, s := range i.Pool {
		add(s)
	}
	for _, g := range i.CurrentPlan().Groups {
		for _, r := range g.Members {
			add(r.Source)
		}
	}
	return out
}

func (i Intent) ReferencesSource(source string) bool { return slices.Contains(i.sources(), source) }

// groupID names a template's or a subscription's group as a plan's: by its name where the name
// can be an ID, else by a digest of it.
func groupID(name string) string {
	if planName.MatchString(name) {
		return "local:" + name
	}
	sum := sha256.Sum256([]byte(name))
	return "local:" + hex.EncodeToString(sum[:8])
}

var planName = regexp.MustCompile("^[A-Za-z0-9_-]{1,64}$")

var proxyGroup, autoGroup = groupID("Proxy"), groupID("Auto")

// regionAll stands for every region group.
const regionAll = "region:*"

var groupKinds = map[string]string{"select": "selector", "url-test": "urltest", "fallback": "fallback", "load-balance": "loadbalance"}

var groupOptions = []string{"url", "interval", "tolerance", "timeout", "lazy", "strategy"}

// templatePlan copies the template's groups and rules into a plan's. The Proxy group also offers
// every region group, after Auto.
func templatePlan(r subscription.Routing) (groups []LocalGroup, rules []CustomRule, final string) {
	names := map[string]string{"DIRECT": subscription.Direct, "REJECT": subscription.Reject, subscription.Direct: subscription.Direct, subscription.Reject: subscription.Reject}
	for _, g := range r.Groups {
		names[g.Name] = groupID(g.Name)
	}
	for _, g := range r.Groups {
		lg := LocalGroup{ID: groupID(g.Name), Name: g.Name, Kind: groupKinds[g.Type], All: g.IncludeAll, Filter: g.Filter, Exclude: g.ExcludeFilter, Hidden: g.Hidden, Members: []NodeRef{}}
		for _, p := range g.Proxies {
			if id := names[p]; id != "" && id != lg.ID {
				lg.Others = append(lg.Others, id)
				if lg.ID == proxyGroup && id == autoGroup {
					lg.Others = append(lg.Others, regionAll)
				}
			}
		}
		opts := map[string]any{}
		if g.Lazy != nil {
			opts["lazy"] = *g.Lazy
		}
		if g.Strategy != "" {
			opts["strategy"] = g.Strategy
		}
		if len(opts) > 0 {
			lg.Options = opts
		}
		groups = append(groups, lg)
	}
	for k, line := range r.Rules {
		rule, end, ok := subscription.ParseRule(line)
		if !ok {
			continue
		}
		if end != "" {
			final = names[end]
			break
		}
		if rule.Target = names[rule.Target]; rule.Target != "" {
			rules = append(rules, CustomRule{ID: "t" + strconv.Itoa(k+1), Rule: rule})
		}
	}
	return groups, rules, final
}

// copyRouting copies a subscription's groups and rules into a plan's: its groups by their names,
// with the nodes they hold picked by hand.
func copyRouting(p subscription.Profile) (groups []LocalGroup, rules []CustomRule, final string) {
	ids := map[string]string{subscription.Direct: subscription.Direct, subscription.Reject: subscription.Reject}
	nodes := map[string]bool{}
	for _, n := range p.Nodes {
		nodes[n.ID] = true
	}
	taken := map[string]bool{}
	for _, g := range p.Groups {
		id := groupID(g.Name)
		for n := 2; taken[id]; n++ {
			id = groupID(g.Name + " " + strconv.Itoa(n))
		}
		taken[id] = true
		ids[g.ID] = id
	}
	for _, g := range p.Groups {
		lg := LocalGroup{ID: ids[g.ID], Name: g.Name, Kind: g.Kind, Hidden: g.Hidden, Members: []NodeRef{}}
		for _, m := range g.Members {
			if nodes[m] {
				lg.Members = append(lg.Members, NodeRef{p.Source, m})
			} else if id := ids[m]; id != "" {
				lg.Others = append(lg.Others, id)
			}
		}
		for k, v := range g.Options {
			if k == "lazy" || k == "strategy" {
				if lg.Options == nil {
					lg.Options = map[string]any{}
				}
				lg.Options[k] = v
			}
		}
		groups = append(groups, lg)
	}
	for k, r := range p.Rules {
		if r.Target = ids[r.Target]; r.Target != "" {
			rules = append(rules, CustomRule{ID: "s" + strconv.Itoa(k+1), Rule: r})
		}
	}
	return groups, rules, ids[p.Final]
}

// RoutedGroups are the plan's groups as it routes by them: Proxy and Auto are there even where the
// plan leaves them out.
func (p Plan) RoutedGroups() []LocalGroup {
	groups := slices.Clone(p.Groups)
	if !slices.ContainsFunc(groups, func(g LocalGroup) bool { return g.ID == proxyGroup }) {
		groups = append(groups, LocalGroup{ID: proxyGroup, Name: "Proxy", Kind: "selector", All: true, Others: []string{autoGroup, regionAll, subscription.Direct}})
	}
	if !slices.ContainsFunc(groups, func(g LocalGroup) bool { return g.ID == autoGroup }) {
		groups = append(groups, LocalGroup{ID: autoGroup, Name: "Auto", Kind: "urltest", All: true})
	}
	return groups
}

// SubscriptionCopy is a subscription's own routing as a plan, to show or to copy.
func SubscriptionCopy(p subscription.Profile) Plan {
	plan := Plan{ID: SubscriptionPlan}
	plan.Groups, plan.Rules, plan.Final = copyRouting(p)
	return plan
}

// readRouting is the template the plans route by.
var readRouting = func() subscription.Routing {
	r, _ := subscription.ReadRouting()
	return r
}

type profileStore interface {
	Load(string) (subscription.Profile, error)
}

// LoadProfile is what the router routes by: the pool's nodes, with the plan in use's groups,
// rules and default route. A subscription of the pool that cannot be read leaves it.
func LoadProfile(i Intent, s profileStore) (subscription.Profile, error) {
	p, e := s.Load(i.Source)
	if e != nil {
		return p, e
	}
	var pool []subscription.Profile
	for _, src := range i.sources()[1:] {
		if other, e := s.Load(src); e == nil {
			pool = append(pool, other)
		}
	}
	return compose(i, p, pool, readRouting()), nil
}

// ShowProfile is LoadProfile for showing a plan: without the subscription in use, the plan's groups
// have no nodes.
func ShowProfile(i Intent, s profileStore) subscription.Profile {
	if p, e := LoadProfile(i, s); e == nil {
		return p
	}
	return compose(i, subscription.Profile{}, nil, readRouting())
}

// compose lays the plan in use over the pool's nodes. A plan's groups take the nodes they pick; a
// node picked by hand that is gone is left out. The subscription's own routing takes the pool's
// other nodes into its groups that hold every node of its own.
func compose(i Intent, p subscription.Profile, pool []subscription.Profile, r subscription.Routing) subscription.Profile {
	seen := map[string]bool{}
	for _, n := range p.Nodes {
		seen[n.ID] = true
	}
	own := len(p.Nodes)
	var added []string
	for _, o := range pool {
		for _, n := range o.Nodes {
			if !seen[n.ID] {
				seen[n.ID] = true
				p.Nodes = append(slices.Clip(p.Nodes), n)
				added = append(added, n.ID)
			}
		}
	}
	var chains []subscription.Group
	for _, o := range pool {
		chains = append(chains, chainGroups(o, map[string]bool{})...)
	}
	plan := i.CurrentPlan()
	if plan.ID == SubscriptionPlan {
		mine := map[string]bool{}
		for _, n := range p.Nodes[:own] {
			mine[n.ID] = true
		}
		groups := slices.Clone(p.Groups)
		for k, g := range groups {
			holds := map[string]bool{}
			for _, m := range g.Members {
				if mine[m] {
					holds[m] = true
				}
			}
			if len(added) > 0 && own > 0 && len(holds) == own {
				groups[k].Members = slices.Concat(g.Members, added)
			}
		}
		spreadRegions(groups, nodeRegions(p))
		p.Groups = append(groups, chains...)
		return p
	}
	chains = append(chainGroups(p, map[string]bool{}), chains...)

	// The template's rule sets are on disk already (subscription.Fetcher.RefreshRouting); a plan
	// copied from a subscription also routes by the subscription's.
	tags := map[string]bool{}
	var sets []subscription.BinarySet
	if !plan.followsTemplate() {
		for _, s := range p.BinarySets {
			tags[s.Tag] = true
			sets = append(sets, s)
		}
	}
	for _, name := range slices.Sorted(maps.Keys(r.Sets)) {
		if s := r.Sets[name]; !tags[s.Tag] {
			tags[s.Tag] = true
			s.Data = nil
			sets = append(sets, s)
		}
	}
	p.BinarySets, p.Local, p.Template = sets, false, nil
	if plan.followsTemplate() {
		plan.Groups, plan.Rules, plan.Final = templatePlan(r)
	}
	groups := plan.RoutedGroups()
	ids := map[string]bool{}
	for _, g := range groups {
		ids[g.ID] = true
	}

	// A group for each region the pool's nodes are in, by their exits or names, then 其他 for the
	// nodes neither places, but those hidden.
	var regions []string
	byRegion := map[string][]string{}
	table, exits := subscription.Regions(), exitplace.Default.Read()
	for _, n := range p.Nodes {
		code := regionOf(table, exits, n)
		if slices.Contains(plan.Hidden, code) {
			continue
		}
		if byRegion[code] == nil && code != exitplace.Other {
			regions = append(regions, code)
		}
		byRegion[code] = append(byRegion[code], n.ID)
	}
	if byRegion[exitplace.Other] != nil {
		regions = append(regions, exitplace.Other)
	}
	// The plan's groups first, as the pages list them, then the regions'.
	out := make([]subscription.Group, 0, len(regions)+len(groups)+len(chains))
	for _, g := range groups {
		var members []string
		add := func(id string) {
			if !slices.Contains(members, id) {
				members = append(members, id)
			}
		}
		for _, o := range g.Others {
			switch {
			case o == regionAll:
				for _, code := range regions {
					add("region:" + code)
				}
			case o == g.ID, strings.HasPrefix(o, "local:") && !ids[o]:
			default:
				add(o)
			}
		}
		for _, ref := range g.Members {
			if seen[ref.ID] {
				add(ref.ID)
			}
		}
		if g.All || g.Filter != "" {
			match, _ := regexp.Compile(g.Filter)
			exclude, _ := regexp.Compile(g.Exclude)
			for _, n := range p.Nodes {
				if (g.All || match != nil && match.MatchString(n.Name)) && (g.Exclude == "" || exclude == nil || !exclude.MatchString(n.Name)) {
					add(n.ID)
				}
			}
		}
		kind := g.Kind
		if kind == "" {
			kind = "selector"
		}
		out = append(out, subscription.Group{ID: g.ID, Name: g.Name, Kind: kind, Members: members, Options: maps.Clone(g.Options), Hidden: g.Hidden})
	}
	// A region group's name gives way to a node's and another group's.
	taken := map[string]bool{}
	for _, n := range p.Nodes {
		taken[n.Name] = true
	}
	for _, g := range slices.Concat(out, chains) {
		taken[g.Name] = true
	}
	locale := groupLocale()
	for _, code := range regions {
		name := regionGroupName(code, locale, taken)
		taken[name] = true
		out = append(out, subscription.Group{ID: "region:" + code, Name: name, Kind: "urltest", Members: byRegion[code],
			Options: map[string]any{"lazy": true}})
	}
	spreadRegions(out, nodeRegions(p))
	p.Groups = append(out, chains...)
	p.Rules = nil
	for _, cr := range plan.Rules {
		if cr.Enabled == nil || *cr.Enabled {
			rule := cr.Rule
			rule.ID = cr.ID
			p.Rules = append(p.Rules, rule)
		}
	}
	p.Final = plan.Final
	if p.Final == "" || strings.HasPrefix(p.Final, "local:") && !ids[p.Final] {
		p.Final = proxyGroup
	}
	return p
}

var localKinds = []string{"", "selector", "urltest", "fallback", "loadbalance"}

var localID = regexp.MustCompile("^local:[a-zA-Z0-9_-]{1,64}$")

// validateGroups checks a plan's groups.
func validateGroups(groups []LocalGroup) error {
	if len(groups) > 256 {
		return errors.New("too many local groups")
	}
	seen := map[string]bool{}
	for _, g := range groups {
		if !localID.MatchString(g.ID) || seen[g.ID] || strings.TrimSpace(g.Name) == "" || utf8.RuneCountInString(g.Name) > 128 || len(g.Members) > 4096 || len(g.Others) > 128 || !slices.Contains(localKinds, g.Kind) {
			return errors.New("invalid local group")
		}
		seen[g.ID] = true
		for _, re := range []string{g.Filter, g.Exclude} {
			if _, e := regexp.Compile(re); e != nil || len(re) > 256 {
				return errors.New("invalid group name filter")
			}
		}
		for _, o := range g.Others {
			if o == g.ID || len(o) > 100 || o != regionAll && o != subscription.Direct && o != subscription.Reject && !planTarget(o) {
				return errors.New("invalid local group")
			}
		}
		for _, r := range g.Members {
			if len(r.Source) == 0 || len(r.Source) > 256 || !strings.HasPrefix(r.ID, "node:") || len(r.ID) > 100 {
				return errors.New("invalid explicit source/node reference")
			}
		}
		for k, v := range g.Options {
			ok := slices.Contains(groupOptions, k)
			switch x := v.(type) {
			case string:
				ok = ok && len(x) <= 256 && !strings.ContainsAny(x, "\r\n\x00")
			case float64, int, bool:
			default:
				ok = false
			}
			if !ok {
				return errors.New("invalid group option")
			}
		}
	}
	return nil
}
