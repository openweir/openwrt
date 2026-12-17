package exitplace

import (
	"encoding/json"
	"net/http"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/openweir/subconv/regions"
)

// The cases every client shares, so that each places a node alike.
type cases struct {
	Names []struct{ Name, Region string } `json:"names"`
	Keys  []struct {
		Protocol, Server, Key string
		Port                  int
	} `json:"keys"`
	Traces []struct {
		Status int    `json:"status"`
		Body   string `json:"body"`
		Exit   *Exit  `json:"exit"`
	} `json:"traces"`
	Cities []struct {
		Body string `json:"body"`
		City *City  `json:"city"`
	} `json:"cities"`
	Batch struct {
		IPs     []string `json:"ips"`
		Request string   `json:"request"`
		Body    string   `json:"body"`
		Cities  []City   `json:"cities"`
	} `json:"batch"`
	URLs struct {
		Lang, Batch, Single, Local string
	} `json:"urls"`
	Langs  []struct{ Tag, Lang string } `json:"langs"`
	Limits []struct {
		Status  int               `json:"status"`
		Headers map[string]string `json:"headers"`
		Wait    int               `json:"wait"`
	} `json:"limits"`
	Regions []struct {
		Name    string  `json:"name"`
		Exit    *string `json:"exit"`
		AgeDays *int    `json:"age_days"`
		Region  string  `json:"region"`
		Probe   bool    `json:"probe"`
	} `json:"regions"`
	Learned []struct {
		Name   string `json:"name"`
		Loc    string `json:"loc"`
		Region string `json:"region"`
		Cached bool   `json:"cached"`
	} `json:"learned"`
	Places []struct {
		Exit  *Exit `json:"exit"`
		City  *City `json:"city"`
		Place *struct {
			Country string   `json:"country"`
			City    *string  `json:"city"`
			Lat     *float64 `json:"lat"`
			Lon     *float64 `json:"lon"`
		} `json:"place"`
	} `json:"places"`
}

func readCases(t *testing.T) cases {
	t.Helper()
	b, err := os.ReadFile("testdata/region-cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var c cases
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	return c
}

func TestNamesPlaceNodes(t *testing.T) {
	c := readCases(t)
	if len(c.Names) == 0 {
		t.Fatal("no names")
	}
	empty := &Cache{}
	for _, n := range c.Names {
		if got := empty.Region(regions.Default(), "ss://203.0.113.7:8388", n.Name); got != n.Region {
			t.Errorf("%q: region %s, want %s", n.Name, got, n.Region)
		}
	}
}

func TestKeysNameNodesByAddress(t *testing.T) {
	c := readCases(t)
	if len(c.Keys) == 0 {
		t.Fatal("no keys")
	}
	for _, k := range c.Keys {
		if got := Key(k.Protocol, k.Server, k.Port); got != k.Key {
			t.Errorf("%s %s %d: key %q, want %q", k.Protocol, k.Server, k.Port, got, k.Key)
		}
	}
}

func TestTracesGiveExits(t *testing.T) {
	c := readCases(t)
	if len(c.Traces) == 0 {
		t.Fatal("no traces")
	}
	for _, tr := range c.Traces {
		got, ok := ParseTrace(tr.Status, []byte(tr.Body))
		switch {
		case tr.Exit == nil && ok:
			t.Errorf("%d %q: exit %+v, want none", tr.Status, tr.Body, got)
		case tr.Exit != nil && (!ok || got != *tr.Exit):
			t.Errorf("%d %q: exit %+v %v, want %+v", tr.Status, tr.Body, got, ok, *tr.Exit)
		}
	}
}

func TestCitiesNeedACityOnTheGlobe(t *testing.T) {
	c := readCases(t)
	if len(c.Cities) == 0 {
		t.Fatal("no cities")
	}
	for _, city := range c.Cities {
		got, ok := ParseCity([]byte(city.Body))
		switch {
		case city.City == nil && ok:
			t.Errorf("%s: city %+v, want none", city.Body, got)
		case city.City != nil && (!ok || got != *city.City):
			t.Errorf("%s: city %+v %v, want %+v", city.Body, got, ok, *city.City)
		}
	}
}

func TestBatchAsksForEveryAddressAndKeepsThePlacedOnes(t *testing.T) {
	c := readCases(t)
	if got := string(BatchBody(c.Batch.IPs)); got != c.Batch.Request {
		t.Errorf("request %s, want %s", got, c.Batch.Request)
	}
	if got := ParseBatch([]byte(c.Batch.Body)); !reflect.DeepEqual(got, c.Batch.Cities) {
		t.Errorf("cities %+v, want %+v", got, c.Batch.Cities)
	}
	if got := ParseBatch([]byte(`{"status":"fail"}`)); got != nil {
		t.Errorf("an answer that is not a list gave %+v", got)
	}
}

func TestURLs(t *testing.T) {
	c := readCases(t)
	for _, u := range []struct{ got, want string }{
		{BatchURL(c.URLs.Lang), c.URLs.Batch},
		{CityURL("203.0.113.7", c.URLs.Lang), c.URLs.Single},
		{LocalCityURL(c.URLs.Lang), c.URLs.Local},
	} {
		if u.got != u.want {
			t.Errorf("url %s, want %s", u.got, u.want)
		}
	}
}

func TestLangs(t *testing.T) {
	c := readCases(t)
	if len(c.Langs) == 0 {
		t.Fatal("no langs")
	}
	for _, l := range c.Langs {
		if got := Lang(l.Tag); got != l.Lang {
			t.Errorf("%s: lang %s, want %s", l.Tag, got, l.Lang)
		}
	}
}

func TestLimitsSayHowLongToWait(t *testing.T) {
	c := readCases(t)
	if len(c.Limits) == 0 {
		t.Fatal("no limits")
	}
	for _, l := range c.Limits {
		h := http.Header{}
		for k, v := range l.Headers {
			h.Set(k, v)
		}
		if got := Wait(l.Status, h); got != time.Duration(l.Wait)*time.Second {
			t.Errorf("%d %v: wait %v, want %ds", l.Status, l.Headers, got, l.Wait)
		}
	}
}

func TestRegionsPreferTheExit(t *testing.T) {
	c := readCases(t)
	if len(c.Regions) == 0 {
		t.Fatal("no regions")
	}
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	const key = "ss://203.0.113.7:8388"
	for _, r := range c.Regions {
		cache := (&Cache{}).clone()
		if r.Exit != nil {
			age := 0
			if r.AgeDays != nil {
				age = *r.AgeDays
			}
			cache.Exits[key] = Exit{IP: "203.0.113.7", Country: *r.Exit, At: now.Add(-time.Duration(age) * 24 * time.Hour).Unix()}
		}
		if got := cache.Region(regions.Default(), key, r.Name); got != r.Region {
			t.Errorf("%q exit %v: region %s, want %s", r.Name, r.Exit, got, r.Region)
		}
		if got := cache.Unplaced(regions.Default(), key, r.Name, now); got != r.Probe {
			t.Errorf("%q exit %v: probe %v, want %v", r.Name, r.Exit, got, r.Probe)
		}
	}
}

// A trace's country places the node only when it is a region of the table: anything else leaves
// the exit unknown, and nothing is kept.
func TestTracesTeachRegions(t *testing.T) {
	c := readCases(t)
	if len(c.Learned) == 0 {
		t.Fatal("no learned cases")
	}
	const key = "ss://203.0.113.7:8388"
	for _, l := range c.Learned {
		cache := (&Cache{}).clone()
		kept := false
		if e, ok := ParseTrace(http.StatusOK, []byte("ip=203.0.113.7\nloc="+l.Loc+"\n")); ok {
			e.At = time.Now().Unix()
			kept, _, _ = cache.Keep(regions.Default(), key, l.Name, e)
		}
		_, stored := cache.Exits[key]
		if kept != l.Cached || stored != l.Cached {
			t.Errorf("%q loc %s: kept %v stored %v, want %v", l.Name, l.Loc, kept, stored, l.Cached)
		}
		if got := cache.Region(regions.Default(), key, l.Name); got != l.Region {
			t.Errorf("%q loc %s: region %s, want %s", l.Name, l.Loc, got, l.Region)
		}
	}
}

func TestPlacesShowTheCityOfTheExitCountry(t *testing.T) {
	c := readCases(t)
	if len(c.Places) == 0 {
		t.Fatal("no places")
	}
	const key = "ss://203.0.113.7:8388"
	for i, p := range c.Places {
		cache := (&Cache{}).clone()
		if p.Exit != nil {
			cache.Exits[key] = *p.Exit
		}
		if p.City != nil {
			cache.Name([]City{*p.City}, "en", time.Now())
		}
		got := cache.Spot(regions.Default(), key)
		if p.Place == nil {
			if got != nil {
				t.Errorf("place %d: %+v, want none", i, got)
			}
			continue
		}
		if got == nil {
			t.Fatalf("place %d: none, want %+v", i, p.Place)
		}
		city := ""
		if p.Place.City != nil {
			city = *p.Place.City
		}
		if got.Country != p.Place.Country || got.City != city || !sameCoordinate(got.Lat, p.Place.Lat) || !sameCoordinate(got.Lon, p.Place.Lon) {
			t.Errorf("place %d: %+v, want %+v", i, got, p.Place)
		}
	}
}

func sameCoordinate(a, b *float64) bool {
	return a == nil && b == nil || a != nil && b != nil && *a == *b
}

func TestEveryEndpointIsAskedInPlainHTTPThroughANodeAndHTTPSDirectly(t *testing.T) {
	want := []string{"http://cp.cloudflare.com/cdn-cgi/trace", "http://openweir.org/cdn-cgi/trace"}
	if !reflect.DeepEqual(NodeTraces[:], want) {
		t.Errorf("node traces %v, want %v", NodeTraces, want)
	}
	want = []string{"https://1.1.1.1/cdn-cgi/trace", "https://1.0.0.1/cdn-cgi/trace",
		"https://[2606:4700:4700::1111]/cdn-cgi/trace", "https://[2606:4700:4700::1001]/cdn-cgi/trace",
		"https://openweir.org/cdn-cgi/trace", "https://www.openweir.org/cdn-cgi/trace"}
	if !reflect.DeepEqual(LocalTraces[:], want) {
		t.Errorf("local traces %v, want %v", LocalTraces, want)
	}
}
