package router

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Region bypass (区域绕过): which destinations the firewall sends straight out in smart mode,
// skipping the core. Overseas suits people abroad who need only mainland sites through the
// proxy, as OpenClash's Bypass Overseas.
const (
	BypassOff      = "off"
	BypassMainland = "mainland"
	BypassOverseas = "overseas"
)

type Preferences struct {
	Latency       LatencySettings `json:"latency"`
	UpdateHours   int             `json:"update_hours"`
	Enabled       bool            `json:"enabled"`
	Method        string          `json:"method"`
	DNS           bool            `json:"dns"`
	AutoUpdate    *bool           `json:"auto_update,omitempty"`
	FailOpen      *bool           `json:"fail_open,omitempty"`
	SortByLatency *bool           `json:"sort_by_latency,omitempty"`
	RegionBypass  *string         `json:"region_bypass,omitempty"`
	// BypassCN is the mainland switch of pages from before region_bypass (SettleRegion).
	BypassCN    *bool    `json:"bypass_cn,omitempty"`
	DNSDomestic []string `json:"dns_domestic,omitempty"`
	DNSForeign  []string `json:"dns_foreign,omitempty"`
	Networks    []string `json:"networks"`
}

var networkName = regexp.MustCompile("^[A-Za-z0-9_]{1,32}$")

const MaxUpdateHours = 720

func (p Preferences) Validate() error {
	if err := p.Latency.Validate(); err != nil {
		return err
	}
	if p.UpdateHours < 0 || p.UpdateHours > MaxUpdateHours {
		return errors.New("invalid subscription refresh period")
	}
	if p.Method != "tproxy" && p.Method != "tun" {
		return errors.New("unsupported network method")
	}
	if p.RegionBypass != nil && !validRegion(*p.RegionBypass) {
		return errors.New("unknown region bypass")
	}
	for _, list := range [][]string{p.DNSDomestic, p.DNSForeign} {
		if list != nil && (len(list) == 0 || len(list) > 4) {
			return errors.New("choose one to four DNS upstreams")
		}
		for _, v := range list {
			if !validUpstream(v) {
				return errors.New("invalid DNS upstream")
			}
		}
	}
	if len(p.Networks) == 0 || len(p.Networks) > 16 {
		return errors.New("choose at least one LAN network")
	}
	seen := map[string]bool{}
	for _, n := range p.Networks {
		if !networkName.MatchString(n) || n == "wan" || n == "wan6" || n == "loopback" || seen[n] {
			return errors.New("invalid or duplicate LAN network")
		}
		seen[n] = true
	}
	return nil
}

// SameNetwork reports whether two preference sets produce the same takeover.
func (p Preferences) SameNetwork(o Preferences) bool {
	return p.Latency.groups() == o.Latency.groups() && p.Method == o.Method && p.DNS == o.DNS && slices.Equal(p.Networks, o.Networks) &&
		sameBit(p.FailOpen, o.FailOpen) && (p.RegionBypass == nil || o.RegionBypass == nil || *p.RegionBypass == *o.RegionBypass) &&
		sameList(p.DNSDomestic, o.DNSDomestic) && sameList(p.DNSForeign, o.DNSForeign)
}

func validRegion(v string) bool { return v == BypassOff || v == BypassMainland || v == BypassOverseas }

// AsStored is the base a page's change lies over: a copy of p, as ReadPreferences gave it, with
// the DNS lists the router left at the built-in default and the mainland switch unset, so a save
// keeps following the default and a missing or null field keeps the stored value. Decoding over
// the copy leaves p as it was.
func (p Preferences) AsStored(ctx context.Context) Preferences {
	c := p.Clone()
	c.BypassCN = nil
	if uci(ctx, "dns_domestic") == "" {
		c.DNSDomestic = nil
	}
	if uci(ctx, "dns_foreign") == "" {
		c.DNSForeign = nil
	}
	return c
}

// Clone copies the lists and switches too, so decoding over the copy leaves p as it was.
func (p Preferences) Clone() Preferences {
	c := p
	c.DNSDomestic, c.DNSForeign, c.Networks = slices.Clone(p.DNSDomestic), slices.Clone(p.DNSForeign), slices.Clone(p.Networks)
	for _, f := range []**bool{&c.AutoUpdate, &c.FailOpen, &c.SortByLatency, &c.BypassCN} {
		if *f != nil {
			v := **f
			*f = &v
		}
	}
	if c.RegionBypass != nil {
		v := *c.RegionBypass
		c.RegionBypass = &v
	}
	return c
}

// SettleRegion turns the mainland switch a page from before region_bypass sends into the region
// it asks for. Such a page left open across the upgrade sends back the saved region it read
// along with its switch: when the two disagree and that region is still the saved one, the
// switch is what changed.
func (p *Preferences) SettleRegion(saved Preferences) {
	if p.BypassCN == nil {
		return
	}
	asked := BypassOff
	if *p.BypassCN {
		asked = BypassMainland
	}
	readBack := p.RegionBypass != nil && saved.RegionBypass != nil && *p.RegionBypass == *saved.RegionBypass
	if p.RegionBypass == nil || ((*p.RegionBypass == BypassMainland) != *p.BypassCN && readBack) {
		p.RegionBypass = &asked
	}
	p.BypassCN = nil
}

// savedRegion reads the region bypass; builds before it stored only the mainland switch.
func savedRegion(ctx context.Context) string {
	if v := uci(ctx, "region_bypass"); validRegion(v) {
		return v
	}
	if uci(ctx, "bypass_cn") == "1" {
		return BypassMainland
	}
	return BypassOff
}

// An omitted list keeps its saved value.
func sameList(a, b []string) bool { return a == nil || b == nil || slices.Equal(a, b) }

// An omitted switch keeps its saved value.
func sameBit(a, b *bool) bool { return a == nil || b == nil || *a == *b }

func ReadUpdatePreferences(ctx context.Context) Preferences {
	hours, _ := strconv.Atoi(uci(ctx, "update_hours"))
	auto := uci(ctx, "auto_update") == "1"
	return Preferences{UpdateHours: hours, AutoUpdate: &auto}
}

func ReadPreferences(ctx context.Context) (Preferences, error) {
	p := ReadUpdatePreferences(ctx)
	p.Latency = ReadLatency(ctx)
	p.Enabled = uci(ctx, "enabled") == "1"
	p.Method = uci(ctx, "method")
	p.DNS = uci(ctx, "dns") == "1"
	p.Networks = strings.Fields(uci(ctx, "network"))
	failOpen := uci(ctx, "fail_open") != "0"
	p.FailOpen = &failOpen
	sorted := uci(ctx, "sort_by_latency") != "0"
	p.SortByLatency = &sorted
	// Narrows what the firewall hands to the core, so it stays off unless chosen. The mainland
	// switch is read back for a page from before region_bypass.
	region := savedRegion(ctx)
	mainland := region == BypassMainland
	p.RegionBypass, p.BypassCN = &region, &mainland
	p.DNSDomestic = upstreams(uci(ctx, "dns_domestic"), DomesticDNS)
	p.DNSForeign = upstreams(uci(ctx, "dns_foreign"), ForeignDNS)
	return p, p.Validate()
}

// SavePreferences stores the settings. A latency setting or DNS list at its default is left out of
// the file, so it follows the default.
func SavePreferences(ctx context.Context, p Preferences) error {
	if e := p.Validate(); e != nil {
		return e
	}
	if uciBatch(ctx, preferencesScript(p)) != nil {
		return errors.New("could not save network preferences")
	}
	return nil
}

func preferencesScript(p Preferences) string {
	var b strings.Builder
	if p.AutoUpdate != nil {
		b.WriteString("set openweir.main.auto_update='" + bit(*p.AutoUpdate) + "'\n")
	}
	if p.FailOpen != nil {
		b.WriteString("set openweir.main.fail_open='" + bit(*p.FailOpen) + "'\n")
	}
	if p.SortByLatency != nil {
		b.WriteString("set openweir.main.sort_by_latency='" + bit(*p.SortByLatency) + "'\n")
	}
	if p.RegionBypass != nil {
		b.WriteString("set openweir.main.region_bypass='" + *p.RegionBypass + "'\ndelete openweir.main.bypass_cn\n")
	}
	for k, list := range map[string][]string{"dns_domestic": p.DNSDomestic, "dns_foreign": p.DNSForeign} {
		if list != nil {
			b.WriteString("delete openweir.main." + k + "\n")
			if slices.Equal(list, builtinDNS[k]) {
				continue
			}
			for _, v := range list {
				b.WriteString("add_list openweir.main." + k + "='" + v + "'\n")
			}
		}
	}
	l := p.Latency
	if l.Method == "url" {
		l.Method = "connect"
	}
	defaults := DefaultLatency().options()
	for k, v := range l.options() {
		if v == defaults[k] {
			b.WriteString("delete openweir.main." + k + "\n")
		} else {
			b.WriteString("set openweir.main." + k + "='" + strings.ReplaceAll(v, "'", `'\''`) + "'\n")
		}
	}
	for k, v := range map[string]string{"update_hours": strconv.Itoa(p.UpdateHours), "enabled": bit(p.Enabled), "method": p.Method, "dns": bit(p.DNS)} {
		b.WriteString("set openweir.main." + k + "='" + v + "'\n")
	}
	// Options from earlier builds that are no longer user settings: bypass lists, the DNS takeover
	// and DNS mode switches, IPv6, common ports and the tuning switches that now always use the
	// recommended value.
	for _, k := range []string{"bypass_ip", "bypass_port", "bypass_source", "proxy_ip", "dns_intercept", "ipv6", "common_ports",
		"dns_mode", "local_proxy", "block_quic", "fake_ip", "sniff", "tcp_concurrent", "unified_delay"} {
		b.WriteString("delete openweir.main." + k + "\n")
	}
	b.WriteString("delete openweir.main.network\n")
	for _, v := range p.Networks {
		b.WriteString("add_list openweir.main.network='" + v + "'\n")
	}
	b.WriteString("commit openweir\n")
	return b.String()
}

func bit(v bool) string {
	if v {
		return "1"
	}
	return "0"
}

func uciBatch(ctx context.Context, script string) error {
	tmp, e := os.MkdirTemp(RunDir, "uci-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(tmp)
	// -t stages changes in this job's directory and commits to /etc/config.
	// -P enables UCI's no-commit mode and would discard the update on cleanup.
	cmd := exec.CommandContext(ctx, "uci", "-q", "-t", tmp, "batch")
	cmd.Stdin = strings.NewReader(script)
	return cmd.Run()
}

var upstreamPattern = regexp.MustCompile(`^((https|tls|quic)://[A-Za-z0-9.:\[\]_-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~/-]*)?|[0-9.]+|[0-9A-Fa-f:]+)$`)

// validUpstream accepts DoH, DoT, DoQ or a plain resolver address; quotes and
// spaces are excluded so the value is safe in UCI and YAML.
func validUpstream(v string) bool { return len(v) <= 200 && upstreamPattern.MatchString(v) }

var (
	DomesticDNS = []string{"https://223.5.5.5/dns-query", "https://120.53.53.53/dns-query"}
	ForeignDNS  = []string{"https://1.1.1.1/dns-query", "https://8.8.8.8/dns-query"}
	builtinDNS  = map[string][]string{"dns_domestic": DomesticDNS, "dns_foreign": ForeignDNS}
)

func upstreams(saved string, fallback []string) []string {
	var r []string
	for _, v := range strings.Fields(saved) {
		if validUpstream(v) && len(r) < 4 {
			r = append(r, v)
		}
	}
	if len(r) == 0 {
		return slices.Clone(fallback)
	}
	return r
}
