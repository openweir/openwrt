package router

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"go.yaml.in/yaml/v3"
	"maps"
	"net"
	"net/netip"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/openweir/openwrt/internal/cnlist"
	"github.com/openweir/openwrt/internal/control"
	"github.com/openweir/openwrt/internal/kernel"
	"github.com/openweir/openwrt/internal/subscription"
)

const Global = "@global"
const Local = "@default"
const TProxyPort = 19762
const MixedPort = 19763
const DNSPort = 19764

type Network struct {
	Latency  LatencySettings
	Family6  bool
	DNS      bool
	Method   string
	Resolver string
	LAN      map[string][]netip.Prefix
	// FakeIP follows DNS protection where the router's own connections to fake addresses are
	// captured too (fw4); elsewhere the core answers real addresses.
	FakeIP bool
	// FailOpen and Bypass are read by the network helper when it applies the takeover; Compile
	// reads Bypass for the rules and the fake-ip filter. Bypass is the saved region bypass
	// (BypassMainland, BypassOverseas), empty on fw3, which has no nftables sets; regionBypass
	// adds the mode.
	FailOpen bool
	Bypass   string
	// SideRouter (旁路由): the IPv4 default route leaves through a managed LAN; the network
	// helper then masquerades the flows it forwards direct.
	SideRouter bool
	// Empty lists mean the built-in upstreams.
	Domestic, Foreign []string
}
type DeviceRule struct {
	Address string `json:"address"`
	Target  string `json:"target"`
}
type CustomRule struct {
	Note    string `json:"note,omitempty"`
	ID      string `json:"id"`
	Enabled *bool  `json:"enabled,omitempty"`
	subscription.Rule
}

// Policy holds the routing plans and the plan in use, and what every plan shares: the device
// routes, the chained exits and the networks.
type Policy struct {
	AutoFailover      *bool        `json:"auto_failover,omitempty"` // unset means on
	DefaultDirect     bool         `json:"default_direct,omitempty"`
	RecordConnections *bool        `json:"record_connections,omitempty"`
	Devices           []DeviceRule `json:"devices,omitempty"`
	Exits             *Exits       `json:"exits,omitempty"`
	Mesh              []Mesh       `json:"mesh,omitempty"`
	// PlanID is the plan in use: DefaultPlan, SubscriptionPlan or one of Plans.
	PlanID string `json:"plan_id,omitempty"`
	Plans  []Plan `json:"plans,omitempty"`
	// Layout is planLayout once plans hold the routing whole; older releases kept the plan in use
	// inline, over the subscription's routing (upgradeIntent).
	Layout int `json:"layout,omitempty"`
	// Defaults is policyDefaults once saved values an earlier default left behind were dropped
	// (settleWARP).
	Defaults int `json:"defaults,omitempty"`
	// Override (全局覆写) merges into every configuration; Overrides by source, into that
	// subscription's when it routes by its own rules.
	Override  string            `json:"override,omitempty"`
	Overrides map[string]string `json:"overrides,omitempty"`
	// Upgraded marks an older release's custom rules and groups moved into a plan of their own,
	// until the rules page's note about it is dismissed.
	Upgraded bool `json:"upgraded,omitempty"`

	legacy *legacyPolicy // an older release's plans, until upgradeIntent moves them
}

func (p Policy) recording() bool { return p.RecordConnections == nil || *p.RecordConnections }

const (
	planLayout     = 2
	policyDefaults = 1
)

// Legacy reports a policy as an older release wrote it.
func (p Policy) Legacy() bool { return p.legacy != nil }

// UnmarshalJSON keeps what an older release's policy held, saved or from a backup, for Upgrade.
// The exits and networks older releases kept in each plan join the router's own, the plan in
// use's first.
func (p *Policy) UnmarshalJSON(b []byte) error {
	type plain Policy
	raw := struct {
		*plain
		Plans []struct {
			Plan
			Exits *Exits `json:"exits"`
			Mesh  []Mesh `json:"mesh"`
		} `json:"plans"`
	}{plain: (*plain)(p)}
	if err := json.Unmarshal(b, &raw); err != nil {
		return err
	}
	p.Plans = nil
	for _, pl := range raw.Plans {
		p.Plans = append(p.Plans, pl.Plan)
	}
	current := (Intent{Policy: *p}).CurrentPlan().ID
	for _, active := range []bool{true, false} {
		for _, pl := range raw.Plans {
			if (pl.ID == current) == active {
				p.MergeExits(pl.Exits, pl.Mesh)
			}
		}
	}
	p.legacy = nil
	if p.Layout < planLayout {
		p.legacy = &legacyPolicy{}
		return json.Unmarshal(b, p.legacy)
	}
	return nil
}

// MergeExits adds the exits and networks p lacks: a network by its ID, WARP and VPN Gate each
// where p has none.
func (p *Policy) MergeExits(x *Exits, mesh []Mesh) {
	if x != nil && (x.WARP != nil || x.VPNGate != nil) {
		merged := Exits{}
		if p.Exits != nil {
			merged = *p.Exits
		}
		if merged.WARP == nil {
			merged.WARP = x.WARP
		}
		if merged.VPNGate == nil {
			merged.VPNGate = x.VPNGate
		}
		p.Exits = &merged
	}
	for _, m := range mesh {
		if !slices.ContainsFunc(p.Mesh, func(n Mesh) bool { return n.ID == m.ID }) {
			p.Mesh = append(p.Mesh, m)
		}
	}
}

// Exits are the chained exits: traffic leaves through Via, a group or node, and then WARP or VPN Gate.
type Exits struct {
	WARP    *WARPExit    `json:"warp,omitempty"`
	VPNGate *VPNGateExit `json:"vpngate,omitempty"`
}
type WARPExit struct {
	Enabled  bool   `json:"enabled,omitempty"`
	Via      string `json:"via,omitempty"`      // unset means Auto
	Protocol string `json:"protocol,omitempty"` // masque (default) or wireguard
}
type VPNGateExit struct {
	Enabled   bool     `json:"enabled,omitempty"`
	Via       string   `json:"via,omitempty"`
	Countries []string `json:"countries,omitempty"`
	Count     int      `json:"count,omitempty"`
	Mode      string   `json:"mode,omitempty"` // site (default) or single
}

// Mesh is a Tailscale, ZeroTier or EasyTier network, a rule target only; its key is kept apart.
type Mesh struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Kind       string   `json:"kind"`
	Enabled    *bool    `json:"enabled,omitempty"` // unset means on
	Hostname   string   `json:"hostname,omitempty"`
	Via        string   `json:"via,omitempty"`
	ControlURL string   `json:"control_url,omitempty"`
	Network    string   `json:"network,omitempty"`
	Peers      []string `json:"peers,omitempty"`
}

func (m Mesh) On() bool { return m.Enabled == nil || *m.Enabled }

// waits reports a target that may be missing for a while: an exit turned off, a network turned off,
// EasyTier without its secret, or a region without nodes the core can use.
func waits(s string) bool {
	return strings.HasPrefix(s, "exit:") || strings.HasPrefix(s, "mesh:") || strings.HasPrefix(s, "region:")
}

// setsLoaded reports whether the core has every rule set a rule names.
func setsLoaded(r subscription.Rule, providers map[string]obj, coreSet func(string) string) bool {
	for _, tag := range r.SetTags() {
		if _, ok := providers[coreSet(tag)]; !ok {
			return false
		}
	}
	line, _ := r.Match["clash"].(string)
	for _, m := range ruleSetRef.FindAllStringSubmatch(line, -1) {
		if _, ok := providers[coreSet(strings.TrimSpace(m[2]))]; !ok {
			return false
		}
	}
	return true
}

// planTarget reports a target beyond 直连, 拦截 and the subscription's groups: a plan's group or
// region, or the router's exits and networks.
func planTarget(s string) bool {
	return localID.MatchString(s) || strings.HasPrefix(s, "region:") || strings.HasPrefix(s, "exit:") || strings.HasPrefix(s, "mesh:")
}

// Failover reports whether a lost node switches to another one in its group; it is on unless turned off.
func (p Policy) Failover() bool { return p.AutoFailover == nil || *p.AutoFailover }

type obj = map[string]any

// noMember is what the core has a group without members on.
const noMember = "COMPATIBLE"

func stringOption(m obj, k string) string { s, _ := m[k].(string); return s }

// Native Mihomo names are the stable per-source IDs, independent of display names.
func coreTarget(s string) string {
	switch s {
	case subscription.Direct:
		return "DIRECT"
	case subscription.Reject:
		return "REJECT"
	default:
		return s
	}
}

// Issue is a configuration problem the kernel helper or the compiler names by its object.
type Issue struct {
	Kind   string `json:"kind"`
	Object string `json:"object"`
	Reason string `json:"reason"`
}

func (i Issue) Error() string {
	if i.Object == "" {
		return i.Reason
	}
	return i.Object + ": " + i.Reason
}

// incompatible reports a node whose protocol this core release does not support.
func incompatible(n subscription.Node, c kernel.TargetCapabilities) bool {
	return c.Control == kernel.Controller && subscription.CapabilityAvailability(n.CapabilityKey(), &c.Naive, c.ProtocolSupport) == "unsupported"
}

// unchain adds to unsupported the nodes that connect through a proxy the core will not have:
// one missing from the profile or unsupported here, or a group without a usable member.
// Groups skip them like any unsupported member.
func unchain(p subscription.Profile, unsupported map[string]bool) {
	known := map[string]bool{subscription.Direct: true, subscription.Reject: true}
	for _, n := range p.Nodes {
		known[n.ID] = true
	}
	for _, g := range p.Groups {
		known[g.ID] = true
	}
	down := maps.Clone(unsupported)
	usable := func(id string) bool { return known[id] && !down[id] }
	for changed := true; changed; {
		changed = false
		for _, n := range p.Nodes {
			if via := n.Dialer(); via != "" && !down[n.ID] && !usable(via) {
				down[n.ID], unsupported[n.ID], changed = true, true, true
			}
		}
		for _, g := range p.Groups {
			if !down[g.ID] && !slices.ContainsFunc(g.Members, usable) {
				down[g.ID], changed = true, true
			}
		}
	}
}

// Usable is the profile as the core has it: without the nodes it cannot use, those that connect
// through them, and the regions left without a node.
func Usable(p subscription.Profile, unsupported func(subscription.Node) bool) subscription.Profile {
	down := map[string]bool{}
	for _, n := range p.Nodes {
		if unsupported(n) {
			down[n.ID] = true
		}
	}
	unchain(p, down)
	p.Nodes = slices.DeleteFunc(slices.Clone(p.Nodes), func(n subscription.Node) bool { return down[n.ID] })
	p.Groups = slices.DeleteFunc(slices.Clone(p.Groups), func(g subscription.Group) bool {
		return strings.HasPrefix(g.ID, "region:") && !slices.ContainsFunc(g.Members, func(m string) bool { return !down[m] })
	})
	return p
}

// chainGroups lists, in profile order, the groups that usable chained nodes connect through, those
// that more names, and the groups inside them: modes that compile no subscription groups still need
// these.
func chainGroups(p subscription.Profile, unsupported map[string]bool, more ...string) []subscription.Group {
	byID := map[string]subscription.Group{}
	for _, g := range p.Groups {
		byID[g.ID] = g
	}
	need := map[string]bool{}
	var visit func(string)
	visit = func(id string) {
		if g, ok := byID[id]; ok && !need[id] {
			need[id] = true
			for _, m := range g.Members {
				visit(m)
			}
		}
	}
	for _, n := range p.Nodes {
		if !unsupported[n.ID] {
			visit(n.Dialer())
		}
	}
	for _, id := range more {
		visit(id)
	}
	var out []subscription.Group
	for _, g := range p.Groups {
		if need[g.ID] {
			out = append(out, g)
		}
	}
	return out
}

// dropEmpty leaves out the subscription's groups without a member the core can use, adding them to
// unsupported: global mode takes a group only to connect through it, and does not wait for these.
func dropEmpty(groups []subscription.Group, unsupported map[string]bool) []subscription.Group {
	for before := -1; before != len(groups); {
		before = len(groups)
		groups = slices.DeleteFunc(groups, func(g subscription.Group) bool {
			if planTarget(g.ID) || slices.ContainsFunc(g.Members, func(m string) bool { return m != WARP && !unsupported[m] }) {
				return false
			}
			unsupported[g.ID] = true
			return true
		})
	}
	return groups
}

var digestName = regexp.MustCompile("^[a-f0-9]{64}$")

const dnsDomesticSet = "openweir-dns-cn"
const domesticIPSet = "openweir-ip-cn"
const realIPSet = "openweir-real-ip"
const proxiedCNSet = "openweir-cn-proxied"
const routedSet = "openweir-routed"

// profileSet moves a subscription's rule set out of the openweir- names, which belong to the
// built-in and device sets, so that no subscription can replace or collide with them.
func profileSet(tag string) string {
	if strings.HasPrefix(tag, "openweir-") {
		return "openweir-sub-" + tag
	}
	return tag
}

var ruleSetRef = regexp.MustCompile(`(?i)(RULE-SET\s*,\s*)([^,()]+)`)

// mainlandSets maps the tags GEOSITE,CN and GEOIP,CN rules name in a profile to the built-in
// sets of the same lists. The core loads every rule provider on its own, so a list under two
// names would be read and kept twice.
var mainlandSets = map[string]string{subscription.DomesticDomainSet: dnsDomesticSet, subscription.DomesticIPSet: domesticIPSet}

// routedByName lists what a rule matches by name alone: patterns for a domain set, and
// fake-ip filter rules for the other name matches the filter accepts. Conditions on
// addresses, ports or logical combinations are left out. coreSet names a rule set in the core.
func routedByName(r subscription.Rule, behavior map[string]string, coreSet func(string) string) (names, filters []string) {
	add := func(kind, value string) {
		switch kind {
		case "DOMAIN":
			names = append(names, value)
		case "DOMAIN-SUFFIX":
			names = append(names, "+."+value)
		case "DOMAIN-KEYWORD", "DOMAIN-REGEX", "DOMAIN-WILDCARD", "GEOSITE":
			filters = append(filters, kind+","+value+",fake-ip")
		case "RULE-SET":
			// The filter refuses address sets; classical ones match by their name rules.
			if b := behavior[value]; b == "domain" || b == "classical" {
				filters = append(filters, "RULE-SET,"+coreSet(value)+",fake-ip")
			}
		}
	}
	if line, ok := r.Match["clash"].(string); ok {
		if r.Match["src"] != true {
			kind, value, _ := strings.Cut(line, ",")
			add(strings.ToUpper(strings.TrimSpace(kind)), strings.TrimSpace(value))
		}
		return names, filters
	}
	for _, f := range [][2]string{{"domain", "DOMAIN"}, {"domain_suffix", "DOMAIN-SUFFIX"}, {"domain_keyword", "DOMAIN-KEYWORD"}, {"domain_regex", "DOMAIN-REGEX"}, {"rule_set", "RULE-SET"}} {
		values, _ := matchValues(r.Match[f[0]])
		for _, v := range values {
			add(f[1], v)
		}
	}
	return names, filters
}

// unique drops repeats and keeps the first order, so the configuration stays the same.
func unique(list []string) []string {
	seen := map[string]bool{}
	return slices.DeleteFunc(list, func(s string) bool {
		if seen[s] {
			return true
		}
		seen[s] = true
		return false
	})
}

// mainlandRule reports whether a profile rule matches by the mainland lists: the built-in
// sets (mainlandSets), a set or GEOSITE category named as a cn one, or GEOIP,CN.
func mainlandRule(r subscription.Rule) bool {
	if _, ok := mainlandSets[r.RuleSet]; ok {
		return true
	}
	line, _ := r.Match["clash"].(string)
	kind, payload, _ := strings.Cut(line, ",")
	payload = strings.ToLower(strings.TrimSpace(payload))
	switch strings.ToUpper(strings.TrimSpace(kind)) {
	case "GEOIP":
		return payload == "cn"
	case "GEOSITE", "RULE-SET":
		// cn, geosite-cn, geolocation-cn, category-games@cn; not geolocation-!cn.
		return slices.Contains(strings.FieldsFunc(payload, func(c rune) bool { return c == '-' || c == '_' || c == '@' }), "cn")
	}
	return false
}

// Mainland names whose mainland servers refuse traffic that leaves through a foreign exit,
// which breaks Google Play downloads and updates (OpenClash #5074). They come from OpenClash's
// default China route pass list and are handled as foreign names: they resolve abroad, keep
// fake addresses under the China shortcut and, in smart mode, take the default route.
var proxiedCN = []string{"+.googleapis.cn", "+.xn--ngstr-lra8j.com"}

// Mainland names and addresses keep QUIC. The address check uses no-resolve: a connection
// that only names its host matches by name, without a lookup for the rule.
// quicProxied refuses QUIC to mainland names the proxy must carry; records.js labels it.
var quicProxied = "AND,((NETWORK,UDP),(DST-PORT,443),(RULE-SET," + proxiedCNSet + ")),REJECT"

var quicBlock = "AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((RULE-SET," + dnsDomesticSet + "))),(NOT,((RULE-SET," + domesticIPSet + ",no-resolve)))),REJECT"

// Under the overseas bypass the proxy carries mainland destinations alone, so QUIC to them is
// refused instead. Mainland names the proxy must carry elsewhere leave directly there.
var quicMainland = "AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((RULE-SET," + proxiedCNSet + "))),(OR,((RULE-SET," + dnsDomesticSet + "),(RULE-SET," + domesticIPSet + ",no-resolve)))),REJECT"

// Time sync names resolve over plain DNS sent straight out, not over encrypted DNS through
// the proxy: with a badly wrong clock, TLS fails and the clock could never be corrected.
var ntpNames = []string{
	"+.ntp.org", "*.ntp.org.cn", "*.time.edu.cn", "time.*.com", "time.*.gov", "time.*.edu.cn", "time.*.apple.com", "time-ios.apple.com",
	"time1.*.com", "time2.*.com", "time3.*.com", "time4.*.com", "time5.*.com", "time6.*.com", "time7.*.com",
	"ntp.*.com", "ntp1.*.com", "ntp2.*.com", "ntp3.*.com", "ntp4.*.com", "ntp5.*.com", "ntp6.*.com", "ntp7.*.com", "time1.cloud.tencent.com",
}

// Names that must keep real addresses, following OpenClash's filter: local and reserved
// names, time sync, connectivity checks, STUN and consoles, carrier one-tap login,
// VoWiFi, router setup pages, Windows domain controllers, Apple software update and iCloud
// Private Relay, whose Safari "Hide IP" otherwise fails Cloudflare challenges (OpenClash #4370).
var fakeIPFilter = slices.Concat([]string{
	"*.lan", "*.local", "*.localdomain", "*.localhost", "*.home.arpa", "*.example", "*.invalid", "*.test", "localhost.ptlink",
	"localhost.ptlogin2.qq.com", "localhost.sec.qq.com", "localhost.*.weixin.qq.com",
}, ntpNames, []string{
	"+.msftconnecttest.com", "+.msftncsi.com", "connectivitycheck.gstatic.com", "captive.apple.com", "detectportal.firefox.com", "network-test.debian.org",
	"stun.*.*", "stun.*.*.*", "+.stun.*.*", "+.stun.*.*.*", "+.stun.*.*.*.*", "stun.l.google.com", "global.stun.twilio.com", "global.turn.twilio.com",
	"+.srv.nintendo.net", "+.cdn.nintendo.net", "+.stun.playstation.net", "xbox.*.microsoft.com", "xbox.*.*.microsoft.com", "*.*.xboxlive.com", "xnotify.xboxlive.com",
	"+.battle.net", "+.battlenet.com.cn", "+.uu.163.com",
	"*.cmpassport.com", "id6.me", "open.e.189.cn", "opencloud.wostore.cn", "id.mail.wo.cn", "mdn.open.wo.cn", "hmrz.wo.cn", "nishub1.10010.com", "enrichgw.10010.com", "*.wosms.cn",
	"+.pub.3gppnetwork.org",
	"*.router.asus.com", "*.linksys.com", "*.linksyssmartwifi.com", "heartbeat.belkin.com",
	"PDC._msDCS.*.*", "DC._msDCS.*.*", "GC._msDCS.*.*",
	"mesu.apple.com", "swscan.apple.com", "swquery.apple.com", "swdownload.apple.com", "swcdn.apple.com", "swdist.apple.com",
	"mask.icloud.com", "mask-h2.icloud.com", "mask.apple-dns.net",
	"local.adguard.org", "injections.adguard.org", "resolver1.opendns.com",
	"probe.openweir.invalid",
})

// dnsPolicy lists nameserver-policy entries in the order the core tries them, which a map
// would lose to sorting. Time sync names come first and query plain resolvers through
// DIRECT, which also keeps them off respect-rules and the proxy. Mainland names the proxy
// must carry resolve abroad, ahead of the mainland set that may list them.
func dnsPolicy(resolver string, domestic, foreign []string) ordered {
	var plain []string
	for _, s := range []string{resolver, "223.5.5.5", "119.29.29.29"} {
		if a, err := netip.ParseAddr(s); err == nil && !a.IsLoopback() && !a.IsUnspecified() {
			plain = append(plain, "udp://"+netip.AddrPortFrom(a, 53).String()+"#DIRECT")
		}
	}
	return ordered{{strings.Join(ntpNames, ","), plain}, {"rule-set:" + proxiedCNSet, foreign}, {"rule-set:" + dnsDomesticSet, domestic}}
}

// ordered is a mapping written with its keys in the order given.
type ordered []struct {
	key   string
	value any
}

func (o ordered) MarshalJSON() ([]byte, error) {
	b := []byte{'{'}
	for i, e := range o {
		if i > 0 {
			b = append(b, ',')
		}
		k, err := json.Marshal(e.key)
		if err != nil {
			return nil, err
		}
		v, err := json.Marshal(e.value)
		if err != nil {
			return nil, err
		}
		b = append(append(append(b, k...), ':'), v...)
	}
	return append(b, '}'), nil
}

func (o ordered) MarshalYAML() (any, error) {
	node := &yaml.Node{Kind: yaml.MappingNode}
	for _, e := range o {
		value := &yaml.Node{}
		if err := value.Encode(e.value); err != nil {
			return nil, err
		}
		node.Content = append(node.Content, &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: e.key}, value)
	}
	return node, nil
}

// compiled is a core configuration and what the router checks it by, as it built it.
type compiled struct {
	data      []byte
	rules     []string
	providers map[string]obj
	// defaults holds the member each select group starts on, by group name.
	defaults map[string]string
}

// ruleOrigin is the part of the router's routing a rule line comes from, as TraceRules reports
// it: kind is a RuleStep kind, index the 1-based position in the custom rules, the device
// routes or the profile's rules, 0 for none.
type ruleOrigin struct {
	kind  string
	index int
	id    string // the plan's rule
}

// Compile writes the core configuration. It is JSON, which the core reads as YAML: the YAML
// encoder took most of the work on a router.
func Compile(i Intent, p subscription.Profile, c kernel.TargetCapabilities, n Network, secret string) ([]byte, error) {
	out, err := compile(i, p, c, n, secret)
	return out.data, err
}

func compile(i Intent, p subscription.Profile, c kernel.TargetCapabilities, n Network, secret string) (compiled, error) {
	var origins []ruleOrigin
	config, err := build(i, p, c, n, secret, &origins)
	if err != nil {
		return compiled{}, err
	}
	if err = applyOverrides(config, i, origins); err != nil {
		return compiled{}, err
	}
	data, err := marshalConfig(config)
	if err != nil {
		return compiled{}, err
	}
	out := compiled{data: data, rules: config["rules"].([]string), providers: config["rule-providers"].(map[string]obj), defaults: map[string]string{}}
	for _, g := range config["proxy-groups"].([]obj) {
		if d, _ := g["default-selected"].(string); g["type"] == "select" && d != "" {
			out.defaults[g["name"].(string)] = d
		}
	}
	return out, nil
}

// marshalConfig writes JSON, unless a key is longer than the 1024 characters YAML reads as a
// plain key: a node's options from the subscription keep their keys as they came.
func marshalConfig(config obj) ([]byte, error) {
	if longKey(reflect.ValueOf(config)) {
		return yaml.Marshal(config)
	}
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(config); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

func longKey(v reflect.Value) bool {
	switch v.Kind() {
	case reflect.Interface, reflect.Pointer:
		return !v.IsNil() && longKey(v.Elem())
	case reflect.Map:
		for it := v.MapRange(); it.Next(); {
			if k := it.Key(); k.Kind() == reflect.String && utf8.RuneCountInString(k.String()) > 1024 || longKey(it.Value()) {
				return true
			}
		}
	case reflect.Slice:
		if v.Type().Elem().Kind() == reflect.Uint8 {
			return false
		}
		for i := range v.Len() {
			if longKey(v.Index(i)) {
				return true
			}
		}
	}
	return false
}

func build(i Intent, p subscription.Profile, c kernel.TargetCapabilities, n Network, secret string, origins *[]ruleOrigin) (obj, error) {
	if p.SchemaVersion != subscription.SchemaVersion || i.Source == "" || i.Source != p.Source {
		return nil, errors.New("no authorized primary source")
	}
	if c.Control != kernel.Controller {
		return nil, errors.New("unsupported core control interface")
	}
	if len(secret) < 16 {
		return nil, errors.New("missing control secret")
	}
	if !validMode(i.Mode) {
		return nil, errors.New("unknown routing mode")
	}
	if n.Method != "tproxy" && n.Method != "tun" {
		return nil, errors.New("unknown interception method")
	}
	if n.Method == "tun" && !c.TUN || n.Method == "tproxy" && !c.TProxy {
		return nil, errors.New("selected release lacks the configured interception method")
	}
	domesticDNS, foreignDNS := n.Domestic, n.Foreign
	if len(domesticDNS) == 0 {
		domesticDNS = DomesticDNS
	}
	if len(foreignDNS) == 0 {
		foreignDNS = ForeignDNS
	}
	// The WAN resolver is optional (see networkOptions): the public pair alone bootstraps the core.
	defaultDNS := []string{"223.5.5.5", "119.29.29.29"}
	if resolver, err := netip.ParseAddr(n.Resolver); err == nil && !resolver.IsLoopback() && !resolver.IsUnspecified() {
		defaultDNS = append([]string{resolver.String()}, defaultDNS...)
	}
	config := obj{"mode": "rule", "mixed-port": MixedPort, "allow-lan": false, "external-controller": control.Address, "secret": secret, "ipv6": n.Family6,
		"log-level": "warning", "profile": obj{"store-selected": false, "store-fake-ip": false}, "geodata-mode": true, "geo-auto-update": false,
		"hosts": obj{"probe.openweir.invalid": "192.0.2.1"}, "dns": obj{"enable": true, "listen": "", "enhanced-mode": "redir-host", "use-hosts": true,
			"use-system-hosts": false, "ipv6": false, "default-nameserver": defaultDNS,
			// As in OpenClash, the core answers no AAAA records even with IPv6 proxying on: under
			// fake-ip, AAAA lookups for proxied names otherwise wait on the remote resolver and
			// stall browsers, and devices fall back to IPv4 that always works. Native IPv6
			// traffic is still taken over and the core still dials IPv6 destinations.
			// Foreign names resolve over encrypted DNS through the proxy; mainland
			// names and node hostnames use domestic resolvers so CDNs stay local.
			"nameserver": foreignDNS, "proxy-server-nameserver": domesticDNS, "direct-nameserver": domesticDNS, "respect-rules": true,
			"nameserver-policy": dnsPolicy(n.Resolver, domesticDNS, foreignDNS), "fake-ip-range": "172.30.254.1/30"},
		"find-process-mode": "off", "tcp-concurrent": true, "unified-delay": true, "keep-alive-interval": 15, "keep-alive-idle": 600}
	// With DNS protection the sniffed domain only steers the rules and the connection still goes
	// to the address the device chose, as OpenClash's sniffer has it (override-destination
	// false). A device's own proxy app dials its node by address with a TLS or QUIC name that is
	// often a disguise (REALITY, Hysteria2 and TUIC with a borrowed SNI); dialling that name
	// would reach the disguise site and break the device's tunnel, while DNS protection already
	// hands devices fake addresses the core maps back to their names. Without it devices resolve
	// through the ISP, blocked names come back poisoned and only the sniffed name reaches the
	// real site, so the core dials that name instead.
	config["sniffer"] = obj{"enable": true, "override-destination": !n.DNS, "parse-pure-ip": true, "force-dns-mapping": true,
		// Push and smart-home services break when their destination is rewritten.
		"skip-domain": []string{"+.push.apple.com", "Mijia Cloud", "+.mi.com", "+.xiaomi.net", "dlg.io.mi.com", "+.oray.com", "+.sunlogin.net"},
		// The router's own programs on the mixed port name their destination or pin a checked
		// address (the subscription fallback); their sniffed names must not steer the rules.
		"skip-src-address": []string{"127.0.0.0/8", "::1/128"},
		"sniff":            obj{"TLS": obj{"ports": []string{"443", "8443"}}, "HTTP": obj{"ports": []string{"80", "8080-8880"}}, "QUIC": obj{"ports": []string{"443"}}}}
	// quic-go's UDP segmentation offload breaks Hysteria2 and TUIC nodes on OpenWrt 24.10
	// kernels (apernet/hysteria#1233); OpenClash turns it off as well.
	config["experimental"] = obj{"quic-go-disable-gso": true}
	if n.DNS {
		dns := config["dns"].(obj)
		dns["listen"] = net.JoinHostPort("127.0.0.1", strconv.Itoa(DNSPort))
		if n.FakeIP {
			dns["enhanced-mode"] = "fake-ip"
			dns["fake-ip-range"] = "198.18.0.1/16"
			dns["fake-ip-filter"] = fakeIPFilter
			config["profile"].(obj)["store-fake-ip"] = true
		}
	}
	// Built-in listeners share a bind address. Keep the diagnostic SOCKS/HTTP
	// socket loopback-only, and bind only the dedicated transparent socket to LAN.
	var listeners []obj
	if n.Method == "tproxy" {
		host := "0.0.0.0"
		if n.Family6 {
			host = "::"
		}
		listeners = append(listeners, obj{"name": "lan-tproxy", "type": "tproxy", "listen": host, "port": TProxyPort, "udp": true})
	} else {
		tun := obj{"enable": true, "device": "owtun0", "stack": "system", "auto-route": false, "auto-redirect": false, "auto-detect-interface": false, "dns-hijack": []string{}, "inet6-address": []string{}}
		if n.Family6 {
			tun["inet6-address"] = []string{"fd7e:5745:4952::1/126"}
		}
		config["tun"] = tun
	}
	proxies := []obj{}
	available := map[string]bool{subscription.Direct: true, subscription.Reject: true}
	targets := maps.Clone(available)
	usable := Usable(p, func(n subscription.Node) bool { return incompatible(n, c) })
	unsupported := map[string]bool{}
	for _, node := range p.Nodes {
		unsupported[node.ID] = true
	}
	var nodes []string
	for _, node := range usable.Nodes {
		delete(unsupported, node.ID)
		if node.ID == "" || available[node.ID] || node.Outbound == nil {
			return nil, errors.New("invalid or duplicate node identity")
		}
		proxy := maps.Clone(node.Outbound)
		proxy["name"] = node.ID
		proxies = append(proxies, proxy)
		available[node.ID] = true
		nodes = append(nodes, node.ID)
	}
	if len(nodes) == 0 {
		return nil, errors.New("no compatible general-purpose nodes on this release")
	}
	config["proxies"] = proxies
	groups := []obj{}
	latency := n.Latency
	if latency == (LatencySettings{}) {
		latency = DefaultLatency()
	}
	overrides := map[string]map[string]any{}
	if plan := i.CurrentPlan(); plan.ID != SubscriptionPlan && !plan.followsTemplate() {
		for _, group := range plan.Groups {
			overrides[group.ID] = group.Options
		}
	}
	addGroup := func(id, kind string, members []string, opts obj) error {
		native := map[string]string{"selector": "select", "urltest": "url-test", "fallback": "fallback", "loadbalance": "load-balance", "load-balance": "load-balance"}[kind]
		if native == "" {
			return fmt.Errorf("unsupported group type %s", kind)
		}
		usable := []string{}
		for _, member := range members {
			// An exit turned off, a network removed or a region without nodes waits.
			if unsupported[member] || waits(member) && !available[member] {
				continue
			}
			if !available[member] {
				return fmt.Errorf("member unavailable in %s", id)
			}
			usable = append(usable, member)
		}
		saved := i.Choices[i.Scope()][id]
		// WARP stands beside a group's own members, not in for them: without one it is there to choose.
		if len(members) > 1 && slices.Equal(usable, []string{WARP}) {
			members, usable = []string{WARP}, nil
			if planTarget(id) || saved == WARP {
				usable = []string{noMember, WARP}
			}
		}
		if len(usable) == 0 {
			if !planTarget(id) {
				return Issue{"group", id, "no compatible members on this device"}
			}
			// A plan's group without a member the core can use routes nowhere, as in Mihomo.
			usable = []string{noMember}
		}
		g := obj{"type": native, "name": id}
		for _, k := range []string{"lazy", "max-failed-times", "expected-status", "strategy", "disable-udp", "hidden", "icon"} {
			if v, ok := opts[k]; ok {
				g[k] = v
			}
		}
		if native != "select" {
			g["url"], g["interval"], g["timeout"] = latency.URL, latency.Interval, latency.Timeout*1000
			if native == "url-test" {
				g["tolerance"] = latency.Tolerance
			}
			for _, key := range []string{"url", "interval", "timeout", "tolerance"} {
				if v, ok := overrides[id][key]; ok && (key != "tolerance" || native == "url-test") {
					g[key] = v
				}
			}
		}
		if raw, ok := g["interval"].(string); ok {
			if d, e := time.ParseDuration(raw); e == nil && d > 0 && d%time.Second == 0 {
				g["interval"] = int64(d / time.Second)
			}
		}
		if native == "select" {
			if saved == "" {
				saved = stringOption(opts, "default")
			}
			// A choice the group no longer has starts from its first member.
			if saved != "" && slices.Contains(members, saved) {
				if slices.Contains(usable, saved) {
					g["default-selected"] = coreTarget(saved)
				} else if i.Mode != "global" {
					return Issue{"group", id, "saved member unavailable on this device"}
				}
				// Global mode runs without VPN Gate and the networks: the groups it connects through
				// start from their first member instead.
			}
		}
		for j, v := range usable {
			usable[j] = coreTarget(v)
		}
		g["proxies"] = usable
		groups = append(groups, g)
		targets[id] = true
		available[id] = true
		return nil
	}
	end := p.Final
	warp := i.WARPRoute(usable)
	compiled, chained := usable.Groups, i.Policy
	// Global mode and a local profile route everything through one group of the nodes and WARP;
	// chained nodes and WARP still connect through theirs. Global mode starts on Auto.
	single, every, auto := i.Mode == "global" || p.Local, nodes, ""
	if single {
		needed := []string{warp.Via}
		end = Local
		if i.Mode == "global" {
			end = Global
			if auto = GlobalAuto(usable); auto != "" {
				needed = append(needed, auto)
				every = slices.Concat([]string{auto}, nodes)
			}
		}
		compiled, chained = chainGroups(usable, nil, needed...), Policy{}
		if i.Mode == "global" {
			compiled = dropEmpty(compiled, unsupported)
		}
	}
	if (auto != "" || warp.Ready && warp.Via == autoGroup) && !slices.ContainsFunc(compiled, func(g subscription.Group) bool { return g.ID == autoGroup }) {
		compiled = append(compiled, subscription.Group{ID: autoGroup, Name: "Auto", Kind: "urltest", Members: nodes, Options: obj{"lazy": true, "hidden": true}})
	}
	warp.Offer(compiled)
	for _, g := range compiled {
		if available[g.ID] || g.ID == "" {
			return nil, errors.New("duplicate group identity")
		}
		available[g.ID] = true
	}
	fallback := fallbackGroup(compiled, end)
	config["proxies"], groups = addExits(chained, warp, proxies, groups, available, targets, fallback)
	if single {
		one := []subscription.Group{{ID: end, Kind: "selector", Members: every}}
		warp.Offer(one)
		if err := addGroup(end, one[0].Kind, one[0].Members, nil); err != nil {
			return nil, err
		}
	}
	for _, g := range compiled {
		if err := addGroup(g.ID, g.Kind, g.Members, g.Options); err != nil {
			return nil, err
		}
	}
	if end == "" && len(p.Groups) > 0 {
		end = p.Groups[0].ID
	}
	if !targets[end] && targets[fallback] {
		end = fallback
	}
	// Where a node's or WARP's traffic leaves is asked through a loopback listener whose hidden
	// selector the daemon points at it, past the rules; a new WARP device is registered through
	// WARP's 经由. Last, so that the core lists the plan's groups first.
	reach := slices.Clone(nodes)
	if available[WARP] {
		reach = append(reach, WARP)
		if via := warp.Via; targets[via] && via != subscription.Direct && via != subscription.Reject {
			reach = append(reach, via)
		}
	}
	for _, probe := range control.ExitProbes {
		groups = append(groups, obj{"type": "select", "name": probe.Group, "proxies": slices.Clone(reach), "hidden": true})
		listeners = append(listeners, obj{"name": strings.TrimPrefix(probe.Group, "@"), "type": "http", "listen": "127.0.0.1", "port": probe.Port, "proxy": probe.Group})
	}
	config["proxy-groups"] = groups
	var rules []string
	emit := func(kind string, index int, lines ...string) {
		rules = append(rules, lines...)
		if origins != nil {
			for range lines {
				*origins = append(*origins, ruleOrigin{kind: kind, index: index})
			}
		}
	}
	config["listeners"] = listeners
	for _, prefix := range []string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "169.254.0.0/16", "::1/128", "fc00::/7", "fe80::/10"} {
		emit("lan", 0, "IP-CIDR,"+prefix+",DIRECT,no-resolve")
	}
	providers := map[string]obj{}
	var exceptions []string
	for position, d := range i.Policy.Devices {
		if i.Mode == "global" && d.Target != subscription.Direct {
			continue
		}
		match, err := deviceMatch(d.Address)
		if err != nil {
			return nil, err
		}
		var cond, src string
		if mac, ok := match["source_mac_address"].(string); ok {
			name := macProviderName(mac)
			providers[name] = obj{"type": "file", "format": "text", "behavior": "ipcidr", "path": "./devices/" + name + ".txt"}
			cond = "RULE-SET," + name
			src = ",src"
		} else {
			cond = "SRC-IP-CIDR," + stringOption(match, "source_ip_cidr")
		}
		if d.Target == "@proxy" {
			exceptions = append(exceptions, "NOT,(("+cond+src+"))")
			continue
		}
		target := d.Target
		if !targets[target] {
			target = fallback
		}
		if !targets[target] {
			return nil, fmt.Errorf("unavailable device target %s", d.Target)
		}
		emit("device", position+1, cond+","+coreTarget(target)+src)
	}
	if i.Mode == "smart" && i.Policy.DefaultDirect {
		conditions := append([]string{"IN-TYPE," + strings.ToUpper(n.Method)}, exceptions...)
		emit("builtin", 0, logical("AND", conditions)+",DIRECT")
	}
	// As in OpenClash, QUIC that may be proxied is refused so browsers fall back to TCP, where
	// sniffing and routing are reliable. Direct devices and mainland destinations keep QUIC,
	// and so does other UDP on port 443 to the mainland (WireGuard, DTLS). Mainland names the
	// proxy must carry count as foreign. The overseas bypass proxies the mainland alone.
	bypass := regionBypass(i, n)
	overseas := bypass == BypassOverseas
	if overseas {
		emit("builtin", 0, quicMainland)
	} else {
		emit("builtin", 0, quicProxied, quicBlock)
	}
	// The only providers of the mainland lists: DNS policy, the QUIC rule, the fake-ip filter and
	// every mainland routing rule (mainlandSets) use these two.
	providers[dnsDomesticSet] = obj{"type": "file", "format": "mrs", "behavior": "domain", "path": chinaList(cnlist.Domains)}
	providers[domesticIPSet] = obj{"type": "file", "format": "mrs", "behavior": "ipcidr", "path": chinaList(cnlist.Addresses)}
	providers[proxiedCNSet] = obj{"type": "inline", "behavior": "domain", "payload": proxiedCN}
	// With the China shortcut the firewall sends mainland addresses straight out. As with
	// OpenClash's China route, mainland names then get real addresses from the domestic
	// resolvers, so their traffic also leaves in the kernel instead of through the core.
	// Names the proxy must carry, and names that rules other than the mainland lists send
	// anywhere but DIRECT (a group may switch between direct and a proxy at any time), keep fake
	// addresses so the core still routes them. Device routes cannot be kept this way: the filter sees only the name, not
	// which device asks, so a device sent to a proxy still reaches mainland names directly.
	//
	// The overseas bypass is the other way round: mainland names get fake addresses, so their
	// traffic reaches the core, and other names real ones, so it leaves in the kernel. Names that
	// rules other than the mainland lists send anywhere but DIRECT keep fake addresses here too.
	shortcut := n.DNS && n.FakeIP && bypass == BypassMainland
	fakeOverseas := n.DNS && n.FakeIP && overseas
	var routedNames, routedRules []string
	if i.Mode == "smart" {
		// A rule names a profile's set by its tag; moved holds the sets the core knows by another name.
		moved := map[string]string{}
		behavior := map[string]string{subscription.DomesticDomainSet: "domain", subscription.DomesticIPSet: "ipcidr"}
		for _, set := range p.BinarySets {
			if !digestName.MatchString(set.SHA256) || filepath.Base(set.Filename()) != set.Filename() {
				return nil, errors.New("invalid rule provider digest")
			}
			format := set.Format
			if !slices.Contains([]string{"yaml", "mrs", "text"}, format) {
				return nil, errors.New("unsupported rule provider format")
			}
			name := profileSet(set.Tag)
			if _, exists := providers[name]; exists {
				return nil, errors.New("rule provider name collision")
			}
			if name != set.Tag {
				moved[set.Tag] = name
			}
			behavior[set.Tag] = set.Behavior
			providers[name] = obj{"type": "file", "format": format, "behavior": set.Behavior, "path": "./rulesets/" + set.Filename()}
		}
		// GEOSITE,CN and GEOIP,CN rules use the built-in sets, as a local profile's mainland routes
		// do, so each mainland list loads once. A set the profile declares under that tag is its own.
		for tag, name := range mainlandSets {
			if _, declared := providers[tag]; !declared {
				moved[tag] = name
			}
		}
		coreSet := func(tag string) string {
			if name, ok := moved[tag]; ok {
				return name
			}
			return tag
		}
		addRule := func(r subscription.Rule, kind string, index int) error {
			if !targets[r.Target] {
				r.Target = fallback
			}
			if !targets[r.Target] {
				return fmt.Errorf("unavailable rule target %s", r.Target)
			}
			// The mainland lists themselves are what the shortcut switch takes over, even when a
			// profile sends them to a group (ACL4SSR-style "全球直连"); other rules keep their names.
			if (shortcut || fakeOverseas) && r.Target != subscription.Direct && !mainlandRule(r) {
				names, filters := routedByName(r, behavior, coreSet)
				routedNames, routedRules = append(routedNames, names...), append(routedRules, filters...)
			}
			line, err := nativeRule(r.Match, coreTarget(r.Target))
			// Only a line that names a rule set can follow a moved one; skipping the regex for the
			// rest keeps compiling subscriptions of many thousand rules cheap on slow routers.
			if err == nil && strings.Contains(strings.ToUpper(line), "RULE-SET") {
				// References follow the sets that moved, inside logical rules too.
				line = ruleSetRef.ReplaceAllStringFunc(line, func(ref string) string {
					m := ruleSetRef.FindStringSubmatch(ref)
					if name, ok := moved[strings.TrimSpace(m[2])]; ok {
						return m[1] + name
					}
					return ref
				})
			}
			if err == nil {
				emit(kind, index, line)
				if r.ID != "" && origins != nil {
					(*origins)[len(*origins)-1].id = r.ID
				}
			}
			return err
		}
		// Mainland names the proxy must carry take the default route like foreign names, just
		// ahead of the first profile rule that would send them out as mainland names, or of the
		// default route; the profile's own rules before that still decide. A direct default
		// leaves them to the profile's rules.
		play := ""
		if end != subscription.Direct && end != subscription.Reject && targets[end] {
			play = "RULE-SET," + proxiedCNSet + "," + coreTarget(end)
		}
		placePlay := func() {
			if play != "" {
				emit("builtin", 0, play)
				play = ""
			}
		}
		switch {
		case overseas:
			// The overseas bypass (OpenClash's Bypass Overseas) sends everything but mainland
			// destinations straight out: what reaches the core is mainland traffic, carried home
			// through the default route. The profile's rules are written for devices in mainland
			// China and would send it back out directly, so they are left out; mainland names the
			// proxy must carry elsewhere leave directly like the rest.
			to := coreTarget(end)
			emit("builtin", 0, "RULE-SET,"+proxiedCNSet+",DIRECT")
			emit("rule", 0, "RULE-SET,"+dnsDomesticSet+","+to, "RULE-SET,"+domesticIPSet+","+to)
		case p.Local:
			placePlay()
			emit("rule", 0, "RULE-SET,"+dnsDomesticSet+",DIRECT", "RULE-SET,"+domesticIPSet+",DIRECT")
		default:
			for position, r := range p.Rules {
				// A rule to an exit turned off, a network removed, or by a rule set the router does
				// not have yet, waits.
				if waits(r.Target) && !targets[r.Target] || !setsLoaded(r, providers, coreSet) {
					continue
				}
				if mainlandRule(r) {
					placePlay()
				}
				kind := "rule"
				if r.ID != "" {
					kind = "custom"
				}
				if err := addRule(r, kind, position+1); err != nil {
					return nil, err
				}
			}
		}
		if !overseas {
			placePlay()
		}
	}
	if shortcut || fakeOverseas {
		providers[realIPSet] = obj{"type": "inline", "behavior": "domain", "payload": fakeIPFilter}
		// What the core carries gets fake addresses; what the firewall sends straight out, real ones.
		carried, mainland, rest := "fake-ip", "real-ip", "fake-ip"
		if fakeOverseas {
			carried, mainland, rest = "real-ip", "fake-ip", "real-ip"
		}
		filter := []string{"RULE-SET," + realIPSet + ",real-ip", "RULE-SET," + proxiedCNSet + "," + carried}
		if routedNames = unique(routedNames); len(routedNames) > 0 {
			providers[routedSet] = obj{"type": "inline", "behavior": "domain", "payload": routedNames}
			filter = append(filter, "RULE-SET,"+routedSet+",fake-ip")
		}
		dns := config["dns"].(obj)
		dns["fake-ip-filter-mode"] = "rule"
		dns["fake-ip-filter"] = append(append(filter, unique(routedRules)...), "RULE-SET,"+dnsDomesticSet+","+mainland, "MATCH,"+rest)
	}
	if !targets[end] {
		return nil, errors.New("default route has no available group")
	}
	final := coreTarget(end)
	if overseas {
		final = "DIRECT"
	}
	emit("final", 0, "MATCH,"+final)
	config["rule-providers"] = providers
	config["rules"] = rules
	return config, nil
}
