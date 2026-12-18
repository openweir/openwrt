package exitplace

import (
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/openweir/openwrt/internal/atomicfile"
	"github.com/openweir/subconv/regions"
)

// A Place is where ip-api.com placed an exit address, and the language it named the city in.
type Place struct {
	City    string  `json:"city"`
	Lat     float64 `json:"lat"`
	Lon     float64 `json:"lon"`
	Country string  `json:"country"`
	Lang    string  `json:"lang"`
	At      int64   `json:"at"`
}

// A Cache is what the router learned: the exit of each node by its Key, and the place of each exit
// address. A failed lookup leaves no trace in it.
type Cache struct {
	Exits  map[string]Exit  `json:"exits,omitempty"`
	Places map[string]Place `json:"places,omitempty"`
	// Lang is the language ip-api.com names cities in for the pages, as they last said.
	Lang string `json:"lang,omitempty"`
}

// Placeable says whether a trace's country places a node: a region of the table, not Other. Any
// other country (XX, T1, one the table lacks) leaves the exit unknown.
func Placeable(t *regions.Table, country string) bool {
	_, ok := t.Get(country)
	return ok && country != Other
}

// exit is the node's exit when its country places it.
func (c *Cache) exit(t *regions.Table, key string) (Exit, bool) {
	e, ok := c.Exits[key]
	return e, ok && Placeable(t, e.Country)
}

// Region is the region a node is placed in: its exit's country, however old the exit, else what
// its name says, else Other.
func (c *Cache) Region(t *regions.Table, key, name string) string {
	if e, ok := c.exit(t, key); ok {
		return e.Country
	}
	if code := t.Of(name); code != "" {
		return code
	}
	return Other
}

// Seen says whether a node's exit was seen within d before now.
func (c *Cache) Seen(t *regions.Table, key string, now time.Time, d time.Duration) bool {
	e, ok := c.exit(t, key)
	age := now.Sub(time.Unix(e.At, 0))
	return ok && age >= 0 && age < d
}

// Unplaced says whether an update of the node's subscription probes it: its name says no region
// and its exit was not seen within Fresh.
func (c *Cache) Unplaced(t *regions.Table, key, name string, now time.Time) bool {
	return t.Of(name) == "" && !c.Seen(t, key, now, Fresh)
}

// Unnamed says whether an exit address has no city in lang yet.
func (c *Cache) Unnamed(ip, lang string) bool {
	p, ok := c.Places[ip]
	return !ok || p.Lang != lang
}

// A Spot is where the map shows a node: its exit country, and the city when ip-api.com placed its
// exit address in that country.
type Spot struct {
	Country string   `json:"country"`
	City    string   `json:"city,omitempty"`
	Lat     *float64 `json:"lat,omitempty"`
	Lon     *float64 `json:"lon,omitempty"`
}

// Spot is the node's Spot, or nil while its exit is unknown.
func (c *Cache) Spot(t *regions.Table, key string) *Spot {
	e, ok := c.exit(t, key)
	if !ok {
		return nil
	}
	s := &Spot{Country: e.Country}
	if p, ok := c.Places[e.IP]; ok && p.City != "" && p.Country == e.Country {
		lat, lon := p.Lat, p.Lon
		s.City, s.Lat, s.Lon = p.City, &lat, &lon
	}
	return s
}

// Keep records a node's exit when its country places it (Placeable); an exit that does not is
// unknown, and nothing is kept. It reports whether it kept the exit, whether the node changed
// region, and whether what the pages show of it changed.
func (c *Cache) Keep(t *regions.Table, key, name string, e Exit) (kept, moved, shown bool) {
	if !Placeable(t, e.Country) {
		return false, false, false
	}
	before := c.Region(t, key, name)
	old, had := c.exit(t, key)
	c.Exits[key] = e
	return true, c.Region(t, key, name) != before, !had || old.IP != e.IP || old.Country != e.Country
}

// Name records the cities ip-api.com placed exit addresses in, named in lang. It reports whether
// a city or its place changed.
func (c *Cache) Name(cities []City, lang string, now time.Time) bool {
	changed := false
	for _, city := range cities {
		p := Place{City: city.City, Lat: city.Lat, Lon: city.Lon, Country: city.Country, Lang: lang, At: now.Unix()}
		old, had := c.Places[city.IP]
		if !had || old.City != p.City || old.Lat != p.Lat || old.Lon != p.Lon || old.Country != p.Country {
			changed = true
		}
		c.Places[city.IP] = p
	}
	return changed
}

// Prune drops the exits of the keys no node has any more, and the places no exit leads to. It
// reports whether it dropped any.
func (c *Cache) Prune(keys map[string]bool) bool {
	dropped := false
	used := map[string]bool{}
	for key, e := range c.Exits {
		if !keys[key] {
			delete(c.Exits, key)
			dropped = true
			continue
		}
		used[e.IP] = true
	}
	for ip := range c.Places {
		if !used[ip] {
			delete(c.Places, ip)
			dropped = true
		}
	}
	return dropped
}

func (c *Cache) clone() *Cache {
	next := &Cache{Exits: maps.Clone(c.Exits), Places: maps.Clone(c.Places), Lang: c.Lang}
	if next.Exits == nil {
		next.Exits = map[string]Exit{}
	}
	if next.Places == nil {
		next.Places = map[string]Place{}
	}
	return next
}

// A Store keeps a Cache on flash, so that it outlives restarts. Readers share one copy, which an
// edit replaces whole.
type Store struct {
	path      string
	mu        sync.Mutex
	cache     *Cache
	dirty     bool
	closed    bool
	savedLang string
}

// Open returns the store of a file, read when first needed.
func Open(path string) *Store { return &Store{path: path} }

// Default is the router's store, which the daemon fills and the core's configuration is
// composed by.
var Default = Open("/etc/openweir/private/exits.json")

// Read returns the cache as it stands, which must not be changed.
func (s *Store) Read() *Cache {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.loadLocked()
}

func (s *Store) loadLocked() *Cache {
	if s.cache != nil {
		return s.cache
	}
	c := &Cache{}
	if b, err := os.ReadFile(s.path); err == nil && json.Unmarshal(b, c) != nil {
		c = &Cache{}
	}
	s.cache = c.clone()
	s.savedLang = c.Lang
	return s.cache
}

// Edit changes a copy of the cache, which replaces it when edit reports a change. Save writes it.
func (s *Store) Edit(edit func(*Cache) bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return false
	}
	next := s.loadLocked().clone()
	if !edit(next) {
		return false
	}
	s.cache, s.dirty = next, true
	return true
}

// SetLanguage shares the immutable maps and defers a language-only write until
// the next checkpoint. Two viewers can prefer different languages.
func (s *Store) SetLanguage(lang string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return false
	}
	current := s.loadLocked()
	if current.Lang == lang {
		return false
	}
	next := *current
	next.Lang = lang
	s.cache = &next
	return true
}

func (s *Store) FlushLanguage() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.cache == nil || s.cache.Lang == s.savedLang {
		return nil
	}
	return s.saveLocked()
}

// Save writes the cache when an edit changed it since it was last written.
func (s *Store) Save() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || !s.dirty {
		return nil
	}
	return s.saveLocked()
}

// Close waits for any write in progress. Uninstall discards pending changes
// so that late probes and checkpoints cannot recreate a purged directory.
func (s *Store) Close(persist bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.closed && persist && s.cache != nil && (s.dirty || s.cache.Lang != s.savedLang) {
		if err := s.saveLocked(); err != nil {
			return err
		}
	}
	s.closed = true
	return nil
}

func (s *Store) saveLocked() error {
	b, err := json.Marshal(s.loadLocked())
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	if err = atomicfile.WriteFile(s.path, b, 0o600, ".exits-*"); err != nil {
		return err
	}
	s.savedLang = s.cache.Lang
	s.dirty = false
	return nil
}
