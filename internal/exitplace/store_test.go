package exitplace

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/openweir/subconv/regions"
)

func TestStoreKeepsWhatItLearnedAcrossRestarts(t *testing.T) {
	path := filepath.Join(t.TempDir(), "private", "exits.json")
	s := Open(path)
	if got := s.Read(); len(got.Exits) != 0 || len(got.Places) != 0 {
		t.Fatalf("a new store holds %+v", got)
	}
	if err := s.Save(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("an unchanged store was written: %v", err)
	}
	now := time.Unix(1_765_950_000, 0)
	before := s.Read()
	s.Edit(func(c *Cache) bool {
		c.Keep(regions.Default(), "ss://203.0.113.7:8388", "Premium 01", Exit{IP: "203.0.113.7", Country: "JP", At: now.Unix()})
		c.Name([]City{{IP: "203.0.113.7", Country: "JP", City: "東京", Lat: 35.6893, Lon: 139.6899}}, "zh-CN", now)
		c.Lang = "zh-CN"
		return true
	})
	if len(before.Exits) != 0 {
		t.Fatal("an edit changed a cache already read")
	}
	if err := s.Save(); err != nil {
		t.Fatal(err)
	}
	if st, err := os.Stat(path); err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("store file %v %v", st, err)
	}
	got := Open(path).Read()
	if e := got.Exits["ss://203.0.113.7:8388"]; e.Country != "JP" || e.IP != "203.0.113.7" || e.At != now.Unix() {
		t.Fatalf("exit after a restart %+v", e)
	}
	if p := got.Places["203.0.113.7"]; p.City != "東京" || p.Lang != "zh-CN" || p.Country != "JP" {
		t.Fatalf("place after a restart %+v", p)
	}
	if got.Lang != "zh-CN" {
		t.Fatalf("lang after a restart %q", got.Lang)
	}
}

func TestStoreStartsEmptyFromABrokenFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "exits.json")
	if err := os.WriteFile(path, []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := Open(path).Read(); len(got.Exits) != 0 || got.Exits == nil || got.Places == nil {
		t.Fatalf("a broken file gave %+v", got)
	}
}

func TestAnEditThatChangesNothingIsNotWritten(t *testing.T) {
	path := filepath.Join(t.TempDir(), "exits.json")
	s := Open(path)
	if s.Edit(func(c *Cache) bool { c.Lang = "en"; return false }) {
		t.Fatal("an edit reporting no change was kept")
	}
	if s.Read().Lang != "" {
		t.Fatal("an edit reporting no change changed the cache")
	}
	if err := s.Save(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("store written without a change: %v", err)
	}
}

func TestExitsHoldForAWeekAndANodeInUseForHalfAnHour(t *testing.T) {
	now := time.Unix(1_765_950_000, 0)
	c := (&Cache{}).clone()
	c.Exits["a"] = Exit{IP: "203.0.113.7", Country: "JP", At: now.Add(-29 * time.Minute).Unix()}
	c.Exits["b"] = Exit{IP: "203.0.113.8", Country: "JP", At: now.Add(-31 * time.Minute).Unix()}
	c.Exits["c"] = Exit{IP: "203.0.113.9", Country: "JP", At: now.Add(-Fresh - time.Minute).Unix()}
	t0 := regions.Default()
	if !c.Seen(t0, "a", now, Recent) || c.Seen(t0, "b", now, Recent) || c.Seen(t0, "missing", now, Recent) {
		t.Fatal("a node in use is probed again only after half an hour")
	}
	if !c.Seen(t0, "b", now, Fresh) || c.Seen(t0, "c", now, Fresh) {
		t.Fatal("an exit holds for a week")
	}
	c.Exits["d"] = Exit{IP: "203.0.113.10", Country: "QQ", At: now.Unix()}
	if c.Seen(t0, "d", now, Recent) || c.Spot(t0, "d") != nil {
		t.Fatal("an exit in a country without a region counts as seen")
	}
	if Recent != 30*time.Minute || Fresh != 7*24*time.Hour {
		t.Fatalf("windows %v %v", Recent, Fresh)
	}
}

func TestACityIsNamedAgainInAnotherLanguage(t *testing.T) {
	c := (&Cache{}).clone()
	if !c.Unnamed("203.0.113.7", "en") {
		t.Fatal("an address never placed has a city")
	}
	c.Name([]City{{IP: "203.0.113.7", Country: "JP", City: "Tokyo", Lat: 35.6893, Lon: 139.6899}}, "en", time.Now())
	if c.Unnamed("203.0.113.7", "en") || !c.Unnamed("203.0.113.7", "zh-CN") {
		t.Fatal("a city is kept per language")
	}
	if c.Name([]City{{IP: "203.0.113.7", Country: "JP", City: "Tokyo", Lat: 35.6893, Lon: 139.6899}}, "en", time.Now()) {
		t.Fatal("the same city again is a change")
	}
}

func TestAnExitMovesAnUnnamedNodeOutOfOther(t *testing.T) {
	c := (&Cache{}).clone()
	const key, name = "vmess://[2001:db8::1]:443", "Premium 01"
	if got := c.Region(regions.Default(), key, name); got != Other {
		t.Fatalf("an unnamed node without an exit is in %s", got)
	}
	kept, moved, shown := c.Keep(regions.Default(), key, name, Exit{IP: "2001:db8::5", Country: "JP", At: 1})
	if !kept || !moved || !shown || c.Region(regions.Default(), key, name) != "JP" {
		t.Fatalf("kept %v moved %v shown %v region %s", kept, moved, shown, c.Region(regions.Default(), key, name))
	}
	kept, moved, shown = c.Keep(regions.Default(), key, name, Exit{IP: "2001:db8::5", Country: "JP", At: 2})
	if !kept || moved || shown {
		t.Fatal("the same exit seen again moved the node")
	}
	kept, moved, _ = c.Keep(regions.Default(), key, name, Exit{IP: "203.0.113.7", Country: "QQ", At: 3})
	if kept || moved || c.Exits[key].Country != "JP" {
		t.Fatal("an exit in a country without a region replaced a known one")
	}
	kept, moved, shown = c.Keep(regions.Default(), key, name, Exit{IP: "203.0.113.7", Country: "US", At: 4})
	if !kept || !moved || !shown || c.Region(regions.Default(), key, name) != "US" {
		t.Fatal("a node did not follow its exit to another region")
	}
}

func TestPruneDropsWhatNoNodeUses(t *testing.T) {
	c := (&Cache{}).clone()
	c.Exits["kept"] = Exit{IP: "203.0.113.7", Country: "JP"}
	c.Exits["gone"] = Exit{IP: "203.0.113.8", Country: "US"}
	c.Name([]City{
		{IP: "203.0.113.7", Country: "JP", City: "Tokyo", Lat: 35.6893, Lon: 139.6899},
		{IP: "203.0.113.8", Country: "US", City: "Ashburn", Lat: 39.03, Lon: -77.5},
	}, "en", time.Now())
	if !c.Prune(map[string]bool{"kept": true}) {
		t.Fatal("nothing was dropped")
	}
	if _, ok := c.Exits["gone"]; ok {
		t.Fatal("the exit of a node gone was kept")
	}
	if _, ok := c.Places["203.0.113.8"]; ok {
		t.Fatal("a place no exit leads to was kept")
	}
	if _, ok := c.Places["203.0.113.7"]; !ok {
		t.Fatal("a place in use was dropped")
	}
	if c.Prune(map[string]bool{"kept": true}) {
		t.Fatal("pruning again dropped something")
	}
}

func TestLanguageChangesShareExitsUntilCheckpoint(t *testing.T) {
	path := filepath.Join(t.TempDir(), "exits.json")
	s := Open(path)
	old := s.Read()
	if !s.SetLanguage("en") || s.SetLanguage("en") || old.Lang != "" || s.Read().Lang != "en" {
		t.Fatal("language change not isolated")
	}
	if err := s.Save(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("language alone wrote the exit cache", err)
	}
	if err := s.FlushLanguage(); err != nil || Open(path).Read().Lang != "en" {
		t.Fatal("checkpoint lost language", err)
	}
	s.SetLanguage("ja")
	s.Edit(func(c *Cache) bool { c.Exits["node"] = Exit{Country: "JP"}; return true })
	if err := s.Save(); err != nil {
		t.Fatal(err)
	}
	if got := Open(path).Read(); got.Lang != "ja" || got.Exits["node"].Country != "JP" || len(old.Exits) != 0 {
		t.Fatal(got, old)
	}
}

func TestCloseCheckpointsLastLanguage(t *testing.T) {
	path := filepath.Join(t.TempDir(), "exits.json")
	s := Open(path)
	s.SetLanguage("en")
	if err := s.FlushLanguage(); err != nil {
		t.Fatal(err)
	}
	s.SetLanguage("ja")
	if err := s.Close(true); err != nil {
		t.Fatal(err)
	}
	if s.SetLanguage("de") || Open(path).Read().Lang != "ja" {
		t.Fatal("shutdown lost the last language or accepted a late change")
	}
}
