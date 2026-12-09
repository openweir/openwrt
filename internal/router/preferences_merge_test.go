package router

import (
	"encoding/json"
	"slices"
	"testing"
)

// A page sends only what it changes; decoding it over a copy of the stored settings keeps the
// rest, and leaves the stored value as it was for the comparison that follows.
func TestChangesLieOverACopyOfTheStoredSettings(t *testing.T) {
	on, region := true, BypassMainland
	stored := Preferences{UpdateHours: 6, Enabled: true, DNS: true, FailOpen: &on, RegionBypass: &region, DNSDomestic: []string{"223.5.5.5"}, Networks: []string{"lan"}}
	next := stored.Clone()
	if e := json.Unmarshal([]byte(`{"enabled":false,"fail_open":false,"region_bypass":"off","dns_domestic":["119.29.29.29"],"networks":["lan","guest"]}`), &next); e != nil {
		t.Fatal(e)
	}
	if next.UpdateHours != 6 || !next.DNS || next.Enabled || *next.FailOpen || *next.RegionBypass != BypassOff || next.Networks[1] != "guest" {
		t.Fatalf("the change did not lie over the stored settings: %+v", next)
	}
	if !*stored.FailOpen || *stored.RegionBypass != BypassMainland || !slices.Equal(stored.DNSDomestic, []string{"223.5.5.5"}) || len(stored.Networks) != 1 {
		t.Fatalf("decoding changed the stored settings: %+v", stored)
	}
}
