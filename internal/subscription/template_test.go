package subscription

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/openweir/subconv/regions"
	"github.com/openweir/subconv/rules"
)

// The suite stays off the network: only the tests that serve a rules branch use one.
func TestMain(m *testing.M) {
	TemplateHosts = nil
	os.Exit(m.Run())
}

// A routing template as the rules branch serves it, with a rule set on the branch.
const branchTemplate = `proxy-groups:
  - name: Proxy
    type: select
    proxies: [Auto, DIRECT]
    include-all: true
    exclude-filter: (?i)expire|剩余
  - name: Auto
    type: url-test
    include-all: true
    exclude-filter: (?i)expire|剩余
    url: https://www.gstatic.com/generate_204
    interval: 300
  - name: Domestic
    type: select
    proxies: [DIRECT, Proxy]
rule-providers:
  LAN:
    type: http
    behavior: classical
    format: text
    url: "{rules}/providers/dler/lan.classical.txt"
    path: ./rules/openweir/dler/lan.classical.txt
    interval: 86400
rules:
  - RULE-SET,LAN,DIRECT
  - GEOIP,CN,Domestic
  - MATCH,Proxy
`

const branchLAN = "IP-CIDR,192.168.0.0/16,no-resolve\nDOMAIN-SUFFIX,lan\n"

// testBranch serves a rules branch: its manifest, template and one rule set.
type testBranch struct {
	srv      *httptest.Server
	version  int64
	set      string // the rule set of the manifest, branchLAN when empty
	lan      string // served in place of the manifest's rule set when set
	regions  string // the region table of the manifest, none when empty
	served   string // served in place of the manifest's region table when set
	down     atomic.Bool
	setDown  atomic.Bool // the rule set alone is unavailable
	requests atomic.Int32
}

// serveBranch serves a rules branch to the router, which keeps what it gets in a fresh directory
// and ships a copy of version 40 without rule sets.
func serveBranch(t *testing.T, version int64) *testBranch {
	t.Helper()
	b := &testBranch{version: version}
	file := func(path, kind, data string) rules.File {
		sum := sha256.Sum256([]byte(data))
		return rules.File{Path: path, Size: int64(len(data)), SHA256: hex.EncodeToString(sum[:]), Kind: kind, Updated: "2026-11-21"}
	}
	b.srv = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b.requests.Add(1)
		if b.down.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		switch r.URL.Path {
		case "/" + rules.ManifestPath:
			files := []rules.File{
				file(rules.TemplatePath, "template", branchTemplate),
				file("providers/dler/lan.classical.txt", "rule-set", first(b.set, branchLAN)),
			}
			if b.regions != "" {
				files = append(files, file(rules.RegionsPath, "regions", b.regions))
			}
			m, _ := json.Marshal(rules.Manifest{Version: b.version, Generated: "2026-11-21T00:00:00Z", Files: files})
			w.Write(m)
		case "/" + rules.RegionsPath:
			w.Write([]byte(first(b.served, b.regions)))
		case "/" + rules.TemplatePath:
			w.Write([]byte(branchTemplate))
		case "/providers/dler/lan.classical.txt":
			if b.setDown.Load() {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			w.Write([]byte(first(b.lan, b.set, branchLAN)))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(b.srv.Close)
	shipRouting(t, 40)
	hosts, dir, table := TemplateHosts, TemplateDir, RegionsFile
	TemplateHosts, TemplateDir, RegionsFile = []rules.Host{{Base: b.srv.URL, Operator: "test"}}, t.TempDir(), filepath.Join(t.TempDir(), "regions.json")
	t.Cleanup(func() { TemplateHosts, TemplateDir, RegionsFile = hosts, dir, table })
	return b
}

// The region table the branch lists places nodes, once it arrived as listed; a copy that differs
// from the manifest leaves the router's.
func TestRoutingRefreshKeepsTheBranchRegions(t *testing.T) {
	b := serveBranch(t, 42)
	b.regions = strings.Replace(string(regions.JSON()), `"words":["香港"`, `"words":["atlantis","香港"`, 1)
	b.served = strings.Replace(b.regions, "atlantis", "lemuria", 1)
	if _, err := b.fetcher().RefreshRouting(t.Context()); err != nil || Regions().Of("Lemuria 01") != "" {
		t.Fatal("a table that differs from the manifest was kept", err)
	}
	b.served, b.version = "", 43
	if _, err := b.fetcher().RefreshRouting(t.Context()); err != nil || Regions().Of("Atlantis 01") != "HK" {
		t.Fatal("the branch's table is not used", err)
	}
}

// After every fetch of a subscription the router keeps the branch's region table; an unchanged
// table costs the manifest alone.
func TestSubscriptionFetchRefreshesTheRegions(t *testing.T) {
	b := serveBranch(t, 42)
	b.regions = strings.Replace(string(regions.JSON()), `"words":["香港"`, `"words":["atlantis","香港"`, 1)
	if !b.fetcher().RefreshRegions(t.Context()) || Regions().Of("Atlantis 01") != "HK" {
		t.Fatal("the branch's table is not kept")
	}
	before := b.requests.Load()
	if b.fetcher().RefreshRegions(t.Context()) {
		t.Fatal("an unchanged table changed")
	}
	if got := b.requests.Load() - before; got != 1 {
		t.Fatalf("an unchanged table took %d requests", got)
	}
}

// shipRouting points the router at fresh directories, with the package's copy at version.
func shipRouting(t *testing.T, version int64) {
	t.Helper()
	bundle, index, sets := RoutingBundle, RoutingIndex, RuleSetDir
	RoutingBundle, RoutingIndex, RuleSetDir = t.TempDir(), filepath.Join(t.TempDir(), "routing.json"), filepath.Join(t.TempDir(), "rulesets")
	t.Cleanup(func() { RoutingBundle, RoutingIndex, RuleSetDir = bundle, index, sets })
	os.WriteFile(filepath.Join(RoutingBundle, "template.yaml"), []byte(branchTemplate), 0644)
	os.WriteFile(filepath.Join(RoutingBundle, "version.json"), fmt.Appendf(nil, `{"version":%d,"generated":"2026-11-01T00:00:00Z"}`, version), 0644)
}

func (b *testBranch) fetcher() Fetcher { return Fetcher{embeddedClient: b.srv.Client()} }

func fileSource(t *testing.T) (*Store, string) {
	t.Helper()
	store := OpenStore(t.TempDir())
	if err := store.Configure(Source{ID: "s", Name: "test", Kind: "file"}); err != nil {
		t.Fatal(err)
	}
	return store, "s"
}

const ownRules = `proxies:
  - {name: HK 01, type: ss, server: hk.example.com, port: 8388, cipher: aes-128-gcm, password: p}
proxy-groups:
  - {name: Mine, type: select, proxies: [HK 01]}
rules:
  - DOMAIN-SUFFIX,a.example,Mine
  - MATCH,Mine
`

// routesBy reports the template the router routes by: its version and whether it has the rule set.
func routesBy(t *testing.T) (int64, bool) {
	t.Helper()
	r, err := ReadRouting()
	if err != nil {
		t.Fatal(err)
	}
	set, ok := r.Sets["LAN"]
	if ok {
		data, err := os.ReadFile(filepath.Join(RuleSetDir, set.Filename()))
		ok = err == nil && string(data) == branchLAN
	}
	return r.Version, ok
}

func TestRoutingRefreshTakesTheTemplateWithItsRuleSets(t *testing.T) {
	b := serveBranch(t, 42)
	if v, set := routesBy(t); v != 40 || set {
		t.Fatal("the package's copy:", v, set)
	}
	r, err := b.fetcher().RefreshRouting(t.Context())
	if err != nil || r.Version != 42 || r.Generated != "2026-11-21T00:00:00Z" || len(r.Groups) != 3 || r.Rules[2] != "MATCH,Proxy" {
		t.Fatal(err, r.Version, r.Generated, r.Groups)
	}
	if v, set := routesBy(t); v != 42 || !set {
		t.Fatal("the router routes by", v, set)
	}
	// Nothing new: no rule set is downloaded again.
	before := b.requests.Load()
	if r, err := b.fetcher().RefreshRouting(t.Context()); err != nil || r.Version != 42 || b.requests.Load()-before > 2 {
		t.Fatal(err, r.Version, b.requests.Load()-before)
	}
}

// Without hosts, or when none answers, the router routes by what it has.
func TestRoutingRefreshOfflineKeepsWhatTheRouterHas(t *testing.T) {
	b := serveBranch(t, 42)
	b.down.Store(true)
	if _, err := b.fetcher().RefreshRouting(t.Context()); err == nil {
		t.Fatal("a refresh without an answer succeeded")
	}
	if v, _ := routesBy(t); v != 40 {
		t.Fatal(v)
	}
	b.down.Store(false)
	if _, err := b.fetcher().RefreshRouting(t.Context()); err != nil {
		t.Fatal(err)
	}
	b.down.Store(true)
	if r, err := b.fetcher().RefreshRouting(t.Context()); err != nil || r.Version != 42 {
		t.Fatal("the router's copy did not serve", err, r.Version)
	}
	if v, set := routesBy(t); v != 42 || !set {
		t.Fatal(v, set)
	}
}

// A host serving an older branch is not followed back, nor one older than the package's copy.
func TestRoutingRefusesARollback(t *testing.T) {
	b := serveBranch(t, 39)
	if _, err := b.fetcher().RefreshRouting(t.Context()); err == nil {
		t.Fatal("a version older than the package's copy accepted")
	}
	b.version = 42
	if _, err := b.fetcher().RefreshRouting(t.Context()); err != nil {
		t.Fatal(err)
	}
	b.version = 41
	b.fetcher().RefreshRouting(t.Context())
	if v, set := routesBy(t); v != 42 || !set {
		t.Fatal(v, set)
	}
}

// A rule set unlike the manifest, or one the router cannot use, is not taken, nor its version.
func TestRoutingRuleSetsMustMatchTheManifest(t *testing.T) {
	b := serveBranch(t, 42)
	b.lan = "DOMAIN-SUFFIX,tampered.example\n"
	if _, err := b.fetcher().RefreshRouting(t.Context()); err == nil {
		t.Fatal("a rule set unlike the manifest accepted")
	}
	if v, _ := routesBy(t); v != 40 {
		t.Fatal(v)
	}
	b.lan, b.set = "", "<!DOCTYPE html><html><body>Not found</body></html>\n"
	if _, err := b.fetcher().RefreshRouting(t.Context()); err == nil {
		t.Fatal("an unusable rule set accepted")
	}
	if _, err := os.Stat(RoutingIndex); err == nil {
		t.Fatal("a version without its rule sets became the router's")
	}
}

// A version that arrives in part leaves the router's as it was, until its rule sets arrive.
func TestRoutingArrivingInPartKeepsWhatTheRouterHas(t *testing.T) {
	b := serveBranch(t, 42)
	if _, err := b.fetcher().RefreshRouting(t.Context()); err != nil {
		t.Fatal(err)
	}
	b.version, b.set = 43, branchLAN+"DOMAIN-SUFFIX,new.example\n"
	b.setDown.Store(true)
	if _, err := b.fetcher().RefreshRouting(t.Context()); err == nil {
		t.Fatal("a version without its rule set accepted")
	}
	if r, _ := ReadRouting(); r.Version != 42 || len(r.Sets) != 1 {
		t.Fatal(r.Version, r.Sets)
	}
	b.setDown.Store(false)
	if r, err := b.fetcher().RefreshRouting(t.Context()); err != nil || r.Version != 43 {
		t.Fatal(err, r.Version)
	}
}

// A package newer than what the router got routes by its own template, and by the rule sets the
// router has of its providers until a refresh gets the new ones.
func TestNewerPackageKeepsTheRuleSets(t *testing.T) {
	b := serveBranch(t, 42)
	if _, err := b.fetcher().RefreshRouting(t.Context()); err != nil {
		t.Fatal(err)
	}
	os.WriteFile(filepath.Join(RoutingBundle, "version.json"), []byte(`{"version":50}`), 0644)
	if v, set := routesBy(t); v != 50 || !set {
		t.Fatal(v, set)
	}
}

// Cleaning up after a subscription keeps the template's rule sets.
func TestCollectSetsKeepsTheTemplatesRuleSets(t *testing.T) {
	b := serveBranch(t, 42)
	if _, err := b.fetcher().RefreshRouting(t.Context()); err != nil {
		t.Fatal(err)
	}
	store, _ := fileSource(t)
	if err := store.CollectSets(RuleSetDir); err != nil {
		t.Fatal(err)
	}
	if _, set := routesBy(t); !set {
		t.Fatal("the template's rule set was removed")
	}
}

// The package's copy is the rules branch's template as subconv accepts it.
func TestPackagedTemplate(t *testing.T) {
	bundle := RoutingBundle
	RoutingBundle = "../../files/usr/share/openweir/routing"
	defer func() { RoutingBundle = bundle }()
	r, err := readBundle()
	if err != nil || r.Version < 1797516670 || len(r.Providers) == 0 || !strings.HasPrefix(r.Rules[len(r.Rules)-1], "MATCH,") {
		t.Fatal(err, r.Version)
	}
	if r.Groups[0].Name != "Proxy" || r.Groups[len(r.Groups)-1].Name != "Auto" {
		t.Fatal("the template's groups changed:", r.Groups[0].Name, r.Groups[len(r.Groups)-1].Name)
	}
}

// Seventy rule sets arrive six at a time.
func TestTemplateSetsDownloadInParallel(t *testing.T) {
	var active, peak atomic.Int32
	files := []rules.File{}
	providers := map[string]any{}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/"+rules.ManifestPath {
			m, _ := json.Marshal(rules.Manifest{Version: 7, Files: files})
			w.Write(m)
			return
		}
		n := active.Add(1)
		defer active.Add(-1)
		for p := peak.Load(); n > p && !peak.CompareAndSwap(p, n); p = peak.Load() {
		}
		time.Sleep(20 * time.Millisecond)
		w.Write([]byte("DOMAIN," + strings.TrimPrefix(r.URL.Path, "/") + "\n"))
	}))
	defer srv.Close()
	files = append(files, rules.File{Path: rules.TemplatePath, Size: 1, SHA256: strings.Repeat("0", 64)})
	for i := range 70 {
		path := fmt.Sprintf("providers/set%d.txt", i)
		data := "DOMAIN," + path + "\n"
		sum := sha256.Sum256([]byte(data))
		files = append(files, rules.File{Path: path, Size: int64(len(data)), SHA256: hex.EncodeToString(sum[:])})
		providers[fmt.Sprintf("s%d", i)] = map[string]any{"type": "http", "url": srv.URL + "/" + path}
	}
	client := &rules.Client{HTTP: srv.Client(), Hosts: []rules.Host{{Base: srv.URL, Operator: "test"}}, Cache: &rules.MemoryCache{}}
	sets, err := fetchTemplateSets(t.Context(), client, 7, providers)
	if err != nil || len(sets) != 70 || string(sets["s3"]) != "DOMAIN,providers/set3.txt\n" {
		t.Fatal(err, len(sets))
	}
	if p := peak.Load(); p < 2 || p > templateParallel {
		t.Fatal("concurrent downloads:", p)
	}
}

// The rules branch is reached as a provider is: a host on a private address is refused.
func TestBranchKeepsTheProviderPolicy(t *testing.T) {
	b := serveBranch(t, 42)
	if _, err := (Fetcher{}).RefreshRouting(t.Context()); err == nil || b.requests.Load() != 0 {
		t.Fatal("reached a branch on loopback", err, b.requests.Load())
	}
}

// The stage starts at its first request, and ends before the refresh's reserve.
func TestTemplateStageDeadline(t *testing.T) {
	start := time.Now()
	tr := &branchTransport{}
	if d := tr.until(); d.Before(start.Add(templateTimeout)) || d.After(time.Now().Add(templateTimeout)) {
		t.Fatal("without a refresh deadline:", d.Sub(start))
	}
	end := time.Now().Add(templateReserve + 5*time.Second)
	tr = &branchTransport{latest: end.Add(-templateReserve)}
	if d := tr.until(); !d.Equal(end.Add(-templateReserve)) || !tr.until().Equal(d) {
		t.Fatal("not before the reserve:", d.Sub(start))
	}
}

func TestSelectionsOfRemovedGroupsReset(t *testing.T) {
	prev := mustParse(t, ownRules)
	next := mustParse(t, strings.ReplaceAll(ownRules, "Mine", "Other"))
	gone, node := prev.Groups[0].ID, prev.Nodes[0].ID
	if c := Assess(next, &prev, Policy{Choices: map[string]string{gone: node}}); c.Decision != "ready" {
		t.Fatal("a selection of a removed group blocked the update", c.Decision)
	}
	kept := next.Groups[0].ID
	if c := Assess(next, &prev, Policy{Choices: map[string]string{kept: "node:" + strings.Repeat("0", 32)}}); c.Decision != "blocked" {
		t.Fatal("a selection in a kept group lost its member silently", c.Decision)
	}
}

// Every notice the router reports has a text in LuCI.
func TestNoticesHaveTexts(t *testing.T) {
	js, err := os.ReadFile("../../files/www/luci-static/resources/openweir/pages/sources.js")
	if err != nil {
		t.Fatal(err)
	}
	for _, code := range []string{"provider_option_ignored", "dialer_proxy_unavailable"} {
		if !strings.Contains(string(js), "\n    "+code+": ") {
			t.Error("no text for", code)
		}
	}
}
