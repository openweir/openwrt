package subscription

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/openweir/openwrt/internal/atomicfile"
	"github.com/openweir/subconv/rules"
	"go.yaml.in/yaml/v3"
)

// Routing is subconv's routing template as the router's plans route by it: its groups, rules and
// rule providers, and the providers' rule sets the router has. Plans copy it; subscriptions only
// bring nodes.
type Routing struct {
	// Version is the rules branch's manifest version: the Unix time it was built.
	Version   int64                     `json:"version"`
	Generated string                    `json:"generated,omitempty"`
	Groups    []RoutingGroup            `json:"groups"`
	Rules     []string                  `json:"rules"`
	Providers map[string]rules.Provider `json:"providers,omitempty"`
	// Sets are the rule sets of the providers, by provider name, without their data: it is in the
	// rule set directory (MaterializeSets).
	Sets map[string]BinarySet `json:"sets,omitempty"`
}

// RoutingGroup is a template's proxy group (rules.Group) as JSON.
type RoutingGroup struct {
	Name          string   `json:"name"`
	Type          string   `json:"type"`
	Proxies       []string `json:"proxies,omitempty"`
	IncludeAll    bool     `json:"include_all,omitempty"`
	Filter        string   `json:"filter,omitempty"`
	ExcludeFilter string   `json:"exclude_filter,omitempty"`
	URL           string   `json:"url,omitempty"`
	Interval      int      `json:"interval,omitempty"`
	Tolerance     int      `json:"tolerance,omitempty"`
	Timeout       int      `json:"timeout,omitempty"`
	Lazy          *bool    `json:"lazy,omitempty"`
	Strategy      string   `json:"strategy,omitempty"`
	Hidden        bool     `json:"hidden,omitempty"`
}

var errRoutingUnavailable = errors.New("routing_unavailable")

// Where the package's copy of the template is, where the router keeps what it last got of it, and
// where rule sets go. Tests point them elsewhere.
var (
	RoutingBundle = "/usr/share/openweir/routing"
	RoutingIndex  = "/etc/openweir/routing.json"
	RuleSetDir    = "/etc/openweir/rulesets"
)

// ParseRouting reads a template as subconv's rules branch serves it.
func ParseRouting(data []byte, version int64, generated string) (Routing, error) {
	if err := rules.Validate(data); err != nil {
		return Routing{}, err
	}
	var doc struct {
		Groups    []rules.Group             `yaml:"proxy-groups"`
		Providers map[string]rules.Provider `yaml:"rule-providers"`
		Rules     []string                  `yaml:"rules"`
	}
	if err := yaml.Unmarshal(data, &doc); err != nil {
		return Routing{}, err
	}
	r := Routing{Version: version, Generated: generated, Rules: doc.Rules, Providers: doc.Providers}
	for _, g := range doc.Groups {
		r.Groups = append(r.Groups, RoutingGroup{Name: g.Name, Type: g.Type, Proxies: g.Proxies, IncludeAll: g.IncludeAll, Filter: g.Filter,
			ExcludeFilter: g.ExcludeFilter, URL: g.URL, Interval: g.Interval, Tolerance: g.Tolerance, Timeout: g.Timeout, Lazy: g.Lazy, Strategy: g.Strategy, Hidden: g.Hidden})
	}
	return r, nil
}

type bundleVersion struct {
	Version   int64  `json:"version"`
	Generated string `json:"generated"`
}

func readBundle() (Routing, error) {
	raw, err := os.ReadFile(filepath.Join(RoutingBundle, "version.json"))
	if err != nil {
		return Routing{}, err
	}
	var v bundleVersion
	if err := json.Unmarshal(raw, &v); err != nil || v.Version <= 0 {
		return Routing{}, errRoutingUnavailable
	}
	data, err := os.ReadFile(filepath.Join(RoutingBundle, "template.yaml"))
	if err != nil {
		return Routing{}, err
	}
	return ParseRouting(data, v.Version, v.Generated)
}

func readIndex() (Routing, error) {
	raw, err := os.ReadFile(RoutingIndex)
	if err != nil {
		return Routing{}, err
	}
	var r Routing
	if err := json.Unmarshal(raw, &r); err != nil || r.Version <= 0 || len(r.Rules) == 0 {
		return Routing{}, errRoutingUnavailable
	}
	return r, nil
}

// ReadRouting is the template the router routes by: what it last got whole, or the package's copy
// when that is newer, with the rule sets the router has for its providers.
func ReadRouting() (Routing, error) {
	index, indexErr := readIndex()
	bundle, bundleErr := readBundle()
	switch {
	case indexErr != nil && bundleErr != nil:
		return Routing{}, bundleErr
	case bundleErr != nil || indexErr == nil && index.Version >= bundle.Version:
		return index, nil
	}
	// A provider's older rule set still routes until a refresh gets the bundle's version.
	for name, set := range index.Sets {
		if _, ok := bundle.Providers[name]; ok {
			if bundle.Sets == nil {
				bundle.Sets = map[string]BinarySet{}
			}
			bundle.Sets[name] = set
		}
	}
	return bundle, nil
}

// RefreshRouting gets the latest template and its rule sets and makes them the router's (ReadRouting).
// A version whose rule sets did not all arrive leaves the router's as it was. It reports the
// template the router routes by afterwards.
func (f Fetcher) RefreshRouting(ctx context.Context) (Routing, error) {
	current, _ := ReadRouting()
	if len(TemplateHosts) == 0 {
		return current, nil
	}
	b := f.branch(ctx)
	defer b.close()
	if bundle, err := readBundle(); err == nil {
		b.MinVersion = bundle.Version
	}
	t, err := b.Template(ctx)
	if err != nil {
		return current, err
	}
	regionCtx, cancel := context.WithDeadline(ctx, b.transport.until())
	refreshRegions(regionCtx, b.Client)
	cancel()
	if t.Version < current.Version || t.Version == current.Version && len(current.Sets) == len(current.Providers) {
		return current, nil
	}
	generated := ""
	if raw, ok := b.Cache.Get(rules.ManifestPath); ok {
		if m, err := rules.ParseManifest(raw); err == nil && m.Version == t.Version {
			generated = m.Generated
		}
	}
	next, err := ParseRouting(t.YAML, t.Version, generated)
	if err != nil {
		return current, err
	}
	urls := make(map[string]any, len(next.Providers))
	for name, p := range next.Providers {
		urls[name] = map[string]any{"url": strings.Replace(p.URL, rules.Placeholder, t.Base, 1)}
	}
	data, err := b.sets(ctx, t.Version, urls)
	if err != nil {
		return current, err
	}
	sets := make([]BinarySet, 0, len(data))
	next.Sets = make(map[string]BinarySet, len(data))
	for name, raw := range data {
		p := next.Providers[name]
		set, err := ruleSet(name, p.Format, p.Behavior, raw)
		if err != nil {
			return current, errTemplateSet
		}
		sets = append(sets, set)
		set.Data = nil
		next.Sets[name] = set
	}
	if err := MaterializeSets(Profile{BinarySets: sets}, RuleSetDir); err != nil {
		return current, err
	}
	index, err := json.Marshal(next)
	if err != nil {
		return current, err
	}
	if err := atomicfile.WriteFile(RoutingIndex, index, 0600, ".routing-*"); err != nil {
		return current, err
	}
	// A copy the router could not write only leaves it without this version offline.
	_ = b.promote()
	return next, nil
}

// routingSets are the rule set files the template the router routes by needs.
func routingSets() map[string]bool {
	keep := map[string]bool{}
	if r, err := readIndex(); err == nil {
		for _, s := range r.Sets {
			keep[s.Filename()] = true
		}
	}
	return keep
}
