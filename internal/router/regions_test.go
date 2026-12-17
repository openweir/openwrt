package router

import "testing"

func TestRegionOf(t *testing.T) {
	for name, want := range map[string]string{
		"香港 01": "HK", "深港专线 02": "HK", "🇯🇵 Tokyo": "JP", "🇩🇪 Node": "DE", "UK-03": "GB", "USA 01": "US",
		"印度尼西亚": "ID", "印度 孟买": "IN", "回国专线": "CN", "Node 7": "", "HKT 01": "",
		"索马里 01": "SO", "Oman 02": "OM", "Romania 03": "RO", "中国香港 IPLC": "HK", "CN2 GIA 洛杉矶": "US",
		"🇺🇲 美西 02": "US", "🇨🇳 TW 01": "TW", "上海 地区": "",
	} {
		if got := regionOf(name); got != want {
			t.Errorf("regionOf(%q) = %q, want %q", name, got, want)
		}
	}
}
