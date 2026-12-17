package subscription

import (
	"fmt"
	"slices"
	"strings"
)

// The router's mainland lists, which GEOSITE,CN and GEOIP,CN rules use.
const (
	DomesticDomainSet = "@openweir-geosite-cn"
	DomesticIPSet     = "@openweir-geoip-cn"
)

// ParseRule reads a Mihomo rule line: a rule, or the default route of a MATCH line. Only the
// target changes during compilation; compound matchers stay whole, commas within AND, OR and NOT
// included. GEOSITE,CN and GEOIP,CN use the router's mainland lists.
func ParseRule(raw string) (rule Rule, final string, ok bool) {
	line := strings.TrimSpace(raw)
	if len(line) > maxClashRuleLine || strings.ContainsAny(line, "\r\n\x00") {
		return Rule{}, "", false
	}
	fields := strings.Split(line, ",")
	if len(fields) < 2 {
		return Rule{}, "", false
	}
	last := len(fields) - 1
	opts, src := false, false
	for last > 1 {
		v := strings.ToLower(strings.TrimSpace(fields[last]))
		if v == "no-resolve" && !opts {
			opts = true
		} else if v == "src" && !src {
			src = true
		} else {
			break
		}
		last--
	}
	kind := strings.ToUpper(strings.TrimSpace(fields[0]))
	tgt := clashTarget(strings.TrimSpace(fields[last]))
	if !safeLabel(tgt) {
		return Rule{}, "", false
	}
	if kind == "MATCH" && last == 1 && !opts && !src {
		return Rule{}, tgt, true
	}
	if last < 2 || !nativeRuleTypes[kind] || kind == "RULE-SET" && last != 2 {
		return Rule{}, "", false
	}
	prefix := strings.TrimSpace(strings.Join(fields[:last], ","))
	rule = Rule{Match: map[string]any{"clash": prefix}, Target: tgt}
	if src {
		rule.Match["src"] = true
	}
	if opts {
		rule.Match["no_resolve"] = true
	}
	if last == 2 && strings.EqualFold(strings.TrimSpace(fields[1]), "CN") && (kind == "GEOIP" || kind == "GEOSITE") {
		rule.RuleSet = DomesticIPSet
		if kind == "GEOSITE" {
			rule.RuleSet = DomesticDomainSet
		}
		rule.Match["clash"] = "RULE-SET," + rule.RuleSet
	}
	if kind == "RULE-SET" {
		rule.RuleSet = strings.TrimSpace(fields[1])
	}
	return rule, "", true
}

func parseMihomoRule(p *Profile, raw string, index int) {
	at := fmt.Sprintf("rule %d", index)
	danger := rejects(strings.TrimSpace(raw))
	rule, final, ok := ParseRule(raw)
	if !ok || p.Final != "" {
		p.notice("mihomo_unsupported_rule", at, danger)
		return
	}
	if final != "" {
		p.Final = final
		return
	}
	if rule.RuleSet != "" && rule.RuleSet != DomesticIPSet && rule.RuleSet != DomesticDomainSet &&
		!slices.ContainsFunc(p.BinarySets, func(s BinarySet) bool { return s.Tag == rule.RuleSet }) {
		p.notice("rule_provider_reference_unavailable", at+" · "+publicLabel(rule.RuleSet, "rule set"), danger)
		return
	}
	p.Rules = append(p.Rules, rule)
}

var nativeRuleTypes = set("DOMAIN DOMAIN-SUFFIX DOMAIN-KEYWORD DOMAIN-REGEX DOMAIN-WILDCARD GEOSITE GEOIP SRC-GEOIP IP-ASN SRC-IP-ASN IP-CIDR IP-CIDR6 SRC-IP-CIDR IP-SUFFIX SRC-IP-SUFFIX DST-PORT SRC-PORT IN-PORT IN-TYPE NETWORK IP-VERSION DSCP RULE-SET AND OR NOT")
