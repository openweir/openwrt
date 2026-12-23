package router

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// A page sends only what it changes; decoding it over a copy of the stored settings keeps the
// rest, and leaves the stored value as it was for the comparison that follows.
func TestChangesLieOverACopyOfTheStoredSettings(t *testing.T) {
	on, sorted, region, mainland, auto := true, true, BypassMainland, true, true
	stored := Preferences{UpdateHours: 6, AutoUpdate: &auto, Enabled: true, DNS: true, FailOpen: &on, SortByLatency: &sorted, RegionBypass: &region, BypassCN: &mainland, DNSDomestic: []string{"223.5.5.5"}, DNSForeign: []string{"1.1.1.1"}, Networks: []string{"lan"}}
	next := stored.Clone()
	if e := json.Unmarshal([]byte(`{"enabled":false,"auto_update":false,"fail_open":false,"sort_by_latency":false,"region_bypass":"off","bypass_cn":false,"dns_domestic":["119.29.29.29"],"dns_foreign":["8.8.8.8"],"networks":["lan","guest"]}`), &next); e != nil {
		t.Fatal(e)
	}
	if next.UpdateHours != 6 || *next.AutoUpdate || !next.DNS || next.Enabled || *next.FailOpen || *next.SortByLatency || *next.RegionBypass != BypassOff || next.Networks[1] != "guest" {
		t.Fatalf("the change did not lie over the stored settings: %+v", next)
	}
	if !*stored.AutoUpdate || !*stored.FailOpen || !*stored.SortByLatency || *stored.RegionBypass != BypassMainland || !*stored.BypassCN || !slices.Equal(stored.DNSDomestic, []string{"223.5.5.5"}) ||
		!slices.Equal(stored.DNSForeign, []string{"1.1.1.1"}) || len(stored.Networks) != 1 {
		t.Fatalf("decoding changed the stored settings: %+v", stored)
	}
}

func TestOnlySettingsOffTheirDefaultAreStored(t *testing.T) {
	p := Preferences{Latency: DefaultLatency(), DNSDomestic: DomesticDNS, DNSForeign: ForeignDNS, Networks: []string{"lan"}}
	options := []string{"latency_method", "latency_url", "latency_interval", "latency_timeout", "latency_tolerance", "dns_domestic", "dns_foreign"}
	script := preferencesScript(p)
	for _, k := range options {
		if !strings.Contains(script, "delete openweir.main."+k+"\n") || strings.Contains(script, "openweir.main."+k+"=") {
			t.Fatal(k, script)
		}
	}
	p.Latency.Tolerance, p.Latency.Timeout, p.DNSForeign = 0, 5, []string{"https://9.9.9.9/dns-query"}
	script = preferencesScript(p)
	for _, line := range []string{"set openweir.main.latency_tolerance='0'\n", "set openweir.main.latency_timeout='5'\n", "add_list openweir.main.dns_foreign='https://9.9.9.9/dns-query'\n", "delete openweir.main.latency_interval\n"} {
		if !strings.Contains(script, line) {
			t.Fatal(line, script)
		}
	}
}

// What an earlier release wrote out untouched follows the new defaults; what was changed stays.
func TestStoredDefaultsAreForgottenOnce(t *testing.T) {
	stored := map[string]string{"latency_method": "connect", "latency_url": "https://probe.example", "latency_interval": "600", "latency_timeout": "5", "latency_tolerance": "0",
		"dns_domestic": strings.Join(DomesticDNS, " "), "dns_foreign": "1.1.1.1"}
	script := defaultsScript(func(k string) string { return stored[k] })
	var deleted []string
	for line := range strings.Lines(script) {
		if k, ok := strings.CutPrefix(line, "delete openweir.main."); ok {
			deleted = append(deleted, strings.TrimSpace(k))
		}
	}
	slices.Sort(deleted)
	if !slices.Equal(deleted, []string{"dns_domestic", "latency_interval", "latency_method", "latency_tolerance"}) || !strings.Contains(script, "set openweir.main.defaults='1'\n") {
		t.Fatal(script)
	}
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	if err := os.WriteFile(filepath.Join(dir, "uci"), []byte("#!/bin/sh\n[ \"$1\" = -q ] && [ \"$2\" = get ] || exit 1\ncase $3 in *.defaults) echo 1;; *.latency_tolerance) echo 0;; esac\n"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := SettleDefaults(t.Context()); err != nil || ReadLatency(t.Context()).Tolerance != 0 {
		t.Fatal("a later choice of the old default did not stick", err)
	}
}
