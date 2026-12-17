package router

import (
	"errors"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/openweir/openwrt/internal/subscription"
)

var (
	planID      = regexp.MustCompile("^[A-Za-z0-9_-]{1,64}$")
	iconName    = regexp.MustCompile("^[a-z0-9-]{1,32}$")
	meshID      = regexp.MustCompile("^[a-z0-9-]{1,32}$")
	regionCode  = regexp.MustCompile("^[A-Z]{2}$")
	hostLabel   = regexp.MustCompile("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
	overrideMax = 64 << 10
)

// The plans travel whole in every status the pages read, so their rules stay within what a copy
// of a subscription's routing usually needs.
const (
	maxPlanRules  = 4096
	maxTotalRules = 8192
)

func ValidatePolicy(p Policy) error {
	if len(p.Devices) > 2048 {
		return errors.New("policy exceeds router limits")
	}
	for _, d := range p.Devices {
		if _, e := deviceMatch(d.Address); e != nil || (d.Target != "@proxy" && !validTarget(d.Target)) {
			return errors.New("invalid device route")
		}
	}
	if len(p.Plans) > 32 {
		return errors.New("invalid plan")
	}
	plans := map[string]bool{SubscriptionPlan: true}
	total := 0
	for _, plan := range p.Plans {
		if total += len(plan.Rules); total > maxTotalRules {
			return errors.New("policy exceeds router limits")
		}
		if !planID.MatchString(plan.ID) || plans[plan.ID] || utf8.RuneCountInString(plan.Name) > 64 || plan.Icon != "" && !iconName.MatchString(plan.Icon) {
			return errors.New("invalid plan")
		}
		plans[plan.ID] = true
		if e := validatePlan(plan); e != nil {
			return e
		}
	}
	if p.PlanID != "" && p.PlanID != DefaultPlan && !plans[p.PlanID] {
		return errors.New("plan unavailable")
	}
	if len(p.Override) > overrideMax || len(p.Overrides) > 256 {
		return errors.New("override too large")
	}
	for source, text := range p.Overrides {
		if source == "" || len(source) > 256 || len(text) > overrideMax {
			return errors.New("override too large")
		}
		if _, e := parseOverride(text); e != nil {
			return e
		}
	}
	_, e := parseOverride(p.Override)
	return e
}

// validTarget is where a device or rule can send traffic: 直连, 拦截, a group, a region, an exit or a network.
func validTarget(s string) bool {
	return s == subscription.Direct || s == subscription.Reject || s == Local || planTarget(s) && len(s) < 100 || strings.HasPrefix(s, "group:") && len(s) < 100
}

// validatePlan checks what a plan holds: its groups, rules, default route, hidden regions, exits
// and networks.
func validatePlan(p Plan) error {
	if e := validateGroups(p.Groups); e != nil {
		return e
	}
	if len(p.Rules) > maxPlanRules || len(p.Hidden) > 64 || len(p.Mesh) > 16 || p.Final != "" && !validTarget(p.Final) {
		return errors.New("policy exceeds router limits")
	}
	for _, code := range p.Hidden {
		if !regionCode.MatchString(code) {
			return errors.New("invalid region")
		}
	}
	via := func(s string) bool { return s == "" || validTarget(s) && !strings.HasPrefix(s, "exit:") }
	if x := p.Exits; x != nil {
		if w := x.WARP; w != nil && (!via(w.Via) || w.Protocol != "" && w.Protocol != "masque" && w.Protocol != "wireguard") {
			return errors.New("invalid chained exit")
		}
		if v := x.VPNGate; v != nil {
			if !via(v.Via) || v.Count < 0 || v.Count > 10 || len(v.Countries) > 32 || v.Mode != "" && v.Mode != "site" && v.Mode != "single" {
				return errors.New("invalid chained exit")
			}
			for _, c := range v.Countries {
				if !regionCode.MatchString(c) {
					return errors.New("invalid chained exit")
				}
			}
		}
	}
	meshes := map[string]bool{}
	for _, m := range p.Mesh {
		if !meshID.MatchString(m.ID) || meshes[m.ID] || strings.TrimSpace(m.Name) == "" || utf8.RuneCountInString(m.Name) > 64 ||
			!slices.Contains([]string{"tailscale", "zerotier", "easytier"}, m.Kind) || m.Hostname != "" && !hostLabel.MatchString(m.Hostname) ||
			!via(m.Via) || len(m.Network) > 128 || strings.ContainsAny(m.Network, "\r\n\x00") || len(m.Peers) > 8 || m.Kind == "easytier" && len(m.Peers) == 0 {
			return errors.New("invalid mesh network")
		}
		if m.ControlURL != "" {
			u, e := url.Parse(m.ControlURL)
			if e != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || len(m.ControlURL) > 256 {
				return errors.New("invalid mesh network")
			}
		}
		meshes[m.ID] = true
	}
	ids := map[string]bool{}
	for _, r := range p.Rules {
		if len([]rune(r.Note)) > 256 {
			return errors.New("custom rule note exceeds 256 characters")
		}
		if r.ID == "" || len(r.ID) > 128 || ids[r.ID] {
			return errors.New("invalid or duplicate custom rule identifier")
		}
		ids[r.ID] = true
		if len(r.Match) == 0 || len(r.Match) > 32 || !validTarget(r.Target) {
			return errors.New("invalid custom rule")
		}
		for k := range r.Match {
			switch k {
			case "domain", "domain_suffix", "domain_keyword", "ip_cidr", "source_ip_cidr", "network", "port", "port_range", "ip_version", "clash", "no_resolve", "src":
			default:
				return errors.New("unsupported custom rule condition")
			}
		}
		line, err := nativeRule(r.Match, coreTarget(r.Target))
		if err != nil {
			return err
		}
		// A rule in Mihomo's words is one the router reads as it reads a subscription's.
		if _, ok := r.Match["clash"]; ok {
			if parsed, final, ok := subscription.ParseRule(line); !ok || final != "" || parsed.RuleSet != r.RuleSet {
				return errors.New("invalid custom rule")
			}
		} else if r.RuleSet != "" {
			return errors.New("invalid custom rule")
		}
	}
	return nil
}
