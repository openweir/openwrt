// Package exitplace finds where a node's traffic leaves the internet, as every OpenWeir client
// does: the country Cloudflare's trace reports through the node, and the city ip-api.com places
// that address in. It keeps what it learns per node and per address, and places a node by its
// exit before its name.
package exitplace

import (
	"encoding/json"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"github.com/openweir/openwrt/internal/subscription"
)

// Every address a lookup of where traffic leaves goes to.
const (
	// Asked through a node, in plain HTTP inside the node's tunnel; the second only when the
	// first fails. Cloudflare sees the node's exit address.
	nodeTrace       = "http://cp.cloudflare.com/cdn-cgi/trace"
	nodeTraceSecond = "http://openweir.org/cdn-cgi/trace"

	// Raced directly over HTTPS for the router's own address, which Cloudflare sees.
	localTrace1 = "https://1.1.1.1/cdn-cgi/trace"
	localTrace2 = "https://1.0.0.1/cdn-cgi/trace"
	localTrace3 = "https://[2606:4700:4700::1111]/cdn-cgi/trace"
	localTrace4 = "https://[2606:4700:4700::1001]/cdn-cgi/trace"
	localTrace5 = "https://openweir.org/cdn-cgi/trace"
	localTrace6 = "https://www.openweir.org/cdn-cgi/trace"

	// Where ip-api.com places an address: exit addresses through a node, and the router's own
	// address directly, for its own city only.
	ipAPI    = "http://ip-api.com"
	ipFields = "status,countryCode,city,lat,lon,query"
)

var (
	// NodeTraces are asked through a node, in order.
	NodeTraces = [...]string{nodeTrace, nodeTraceSecond}
	// LocalTraces race for the router's own address, in order.
	LocalTraces = [...]string{localTrace1, localTrace2, localTrace3, localTrace4, localTrace5, localTrace6}
)

const (
	// MaxTrace is the most of a trace's body read.
	MaxTrace = 4096
	// Stagger is the time between two requests of the race for the router's own address.
	Stagger = 250 * time.Millisecond
	// Fresh is how long a node's exit holds before an update of its subscription probes it again.
	Fresh = 7 * 24 * time.Hour
	// Recent is how long a node in use keeps its exit before a connection or switch probes it again.
	Recent = 30 * time.Minute
	// Slots is how many nodes the router probes at once.
	Slots = 2
	// BatchSize is the most addresses one batch request to ip-api.com asks for.
	BatchSize = 100
	// Other is the code of 其他, where a node no region claims goes.
	Other = "ZZ"
)

// An Exit is where a node's traffic leaves: its address, the country Cloudflare places it in, and
// when that was seen (Unix seconds).
type Exit struct {
	IP      string `json:"ip"`
	Country string `json:"country"`
	At      int64  `json:"at,omitempty"`
}

// ParseTrace reads a Cloudflare trace: status 200, a line ip= with an address and a line loc= with
// two capital letters that are neither XX (unknown) nor T1 (Tor).
func ParseTrace(status int, body []byte) (Exit, bool) {
	if status != http.StatusOK {
		return Exit{}, false
	}
	var e Exit
	for _, line := range strings.Split(string(body), "\n") {
		key, value, _ := strings.Cut(strings.TrimSuffix(line, "\r"), "=")
		switch key {
		case "ip":
			if a, err := netip.ParseAddr(value); err == nil && a.Zone() == "" {
				e.IP = a.String()
			}
		case "loc":
			if countryCode(value) {
				e.Country = value
			}
		}
	}
	return e, e.IP != "" && e.Country != ""
}

func countryCode(s string) bool {
	return len(s) == 2 && s[0] >= 'A' && s[0] <= 'Z' && s[1] >= 'A' && s[1] <= 'Z' && s != "XX"
}

// A City is where ip-api.com places an address.
type City struct {
	IP      string  `json:"ip"`
	Country string  `json:"country"`
	City    string  `json:"city"`
	Lat     float64 `json:"lat"`
	Lon     float64 `json:"lon"`
}

type cityAnswer struct {
	Status      string   `json:"status"`
	CountryCode string   `json:"countryCode"`
	City        string   `json:"city"`
	Lat         *float64 `json:"lat"`
	Lon         *float64 `json:"lon"`
	Query       string   `json:"query"`
}

func (a cityAnswer) city() (City, bool) {
	ip, err := netip.ParseAddr(a.Query)
	if err != nil || a.Status != "success" || a.City == "" || a.Lat == nil || a.Lon == nil {
		return City{}, false
	}
	if *a.Lat < -90 || *a.Lat > 90 || *a.Lon < -180 || *a.Lon > 180 {
		return City{}, false
	}
	return City{IP: ip.String(), Country: a.CountryCode, City: a.City, Lat: *a.Lat, Lon: *a.Lon}, true
}

// ParseCity reads ip-api.com's answer for one address: a success with a city and coordinates on
// the globe.
func ParseCity(body []byte) (City, bool) {
	var a cityAnswer
	if json.Unmarshal(body, &a) != nil {
		return City{}, false
	}
	return a.city()
}

// ParseBatch reads ip-api.com's answer for a batch: the cities of the addresses it placed.
func ParseBatch(body []byte) []City {
	var answers []cityAnswer
	if json.Unmarshal(body, &answers) != nil {
		return nil
	}
	var out []City
	for _, a := range answers {
		if c, ok := a.city(); ok {
			out = append(out, c)
		}
	}
	return out
}

// BatchBody is the body of a batch request for the addresses.
func BatchBody(ips []string) []byte {
	b, _ := json.Marshal(ips)
	return b
}

func ipQuery(lang string) string { return "?fields=" + ipFields + "&lang=" + lang }

// BatchURL is where a batch of addresses is placed, the cities named in lang.
func BatchURL(lang string) string { return ipAPI + "/batch" + ipQuery(lang) }

// CityURL is where one address is placed.
func CityURL(ip, lang string) string { return ipAPI + "/json/" + ip + ipQuery(lang) }

// LocalCityURL is where the address the request comes from is placed.
func LocalCityURL(lang string) string { return ipAPI + "/json/" + ipQuery(lang) }

// Lang is the language ip-api.com names cities in for the pages' language tag: Chinese in
// simplified characters, Portuguese as in Brazil, English for a language it does not have.
func Lang(tag string) string {
	language, _, _ := strings.Cut(strings.ToLower(strings.ReplaceAll(tag, "_", "-")), "-")
	switch language {
	case "zh":
		return "zh-CN"
	case "pt":
		return "pt-BR"
	case "en", "de", "es", "fr", "ja", "ru":
		return language
	}
	return "en"
}

// Wait is how long to send ip-api.com nothing more of a kind after an answer: X-Ttl seconds, a
// minute without it, after a 429 or an X-Rl of 0; otherwise nothing.
func Wait(status int, h http.Header) time.Duration {
	if status != http.StatusTooManyRequests && h.Get("X-Rl") != "0" {
		return 0
	}
	if s, err := strconv.Atoi(h.Get("X-Ttl")); err == nil && s >= 0 {
		return time.Duration(s) * time.Second
	}
	return time.Minute
}

// Key names a node by its address, as every client does: the protocol, the host in lowercase
// without a final dot, an IPv6 host in brackets, and the port.
func Key(protocol, host string, port int) string {
	host = strings.TrimSuffix(strings.ToLower(host), ".")
	return strings.ToLower(protocol) + "://" + net.JoinHostPort(host, strconv.Itoa(port))
}

// NodeKey is a node's Key, by the Clash type of its outbound.
func NodeKey(n subscription.Node) string {
	kind, _ := n.Outbound["type"].(string)
	if kind == "" {
		kind = n.Protocol
	}
	return Key(kind, n.Server, n.Port)
}
