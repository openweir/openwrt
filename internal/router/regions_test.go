package router

import (
	"os"
	"regexp"
	"testing"
)

func TestRegionsMatchThePages(t *testing.T) {
	b, err := os.ReadFile("../../files/www/luci-static/resources/openweir/regions.js")
	if err != nil {
		t.Fatal(err)
	}
	rows := regexp.MustCompile(`\['([A-Z]{2})', '[^']*', '[^']*', [-0-9.]+, [-0-9.]+, '([^']*)'\]`).FindAllStringSubmatch(string(b), -1)
	if len(rows) != len(regionTable) {
		t.Fatalf("regions.js has %d regions, the router %d", len(rows), len(regionTable))
	}
	for i, r := range rows {
		if r[1] != regionTable[i].code || r[2] != regionTable[i].words {
			t.Fatalf("region %d: pages %s %q, router %s %q", i, r[1], r[2], regionTable[i].code, regionTable[i].words)
		}
	}
}

func TestRegionOf(t *testing.T) {
	for name, want := range map[string]string{
		"香港 01": "HK", "深港专线 02": "HK", "🇯🇵 Tokyo": "JP", "🇩🇪 Node": "DE", "UK-03": "GB", "USA 01": "US",
		"印度尼西亚": "ID", "印度 孟买": "IN", "回国专线": "CN", "Node 7": "", "HKT 01": "",
	} {
		if got := regionOf(name); got != want {
			t.Errorf("regionOf(%q) = %q, want %q", name, got, want)
		}
	}
}
