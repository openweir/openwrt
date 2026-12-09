package subscription

import (
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/openweir/subconv"
)

// Values the YAML round trip turns into other types: integral floats, large and special ones,
// strings that read as other scalars, nulls, nested lists and mappings, and empty parts.
var documentCases = []string{
	`proxies:
  - {name: "1", type: ss, server: 1.2.3.4, port: 8388.0, cipher: aes-128-gcm, password: "123", udp: true, up: 1e6, down: 2.5, ip-version: ipv4}
  - {name: "true", type: http, server: "null", port: 80, headers: {X-A: "1", X-B: [a, 3, null]}, tls: false}
proxy-groups:
  - {name: G, type: url-test, proxies: ["1", "true"], interval: 300, tolerance: 1.5e2, lazy: true}
rules: [MATCH,G]
`,
	`{"outbounds":[{"type":"shadowsocks","tag":"S","server":"s.example","server_port":8388,"method":"aes-128-gcm","password":"x"},
 {"type":"vmess","tag":"V","server":"v.example","server_port":443.0,"uuid":"8f1e3c6a-0000-4c1b-9a2e-5d6f7a8b9c0d","alter_id":0}],
 "route":{"rules":[{"domain_suffix":["a.example"],"outbound":"S"}],"final":"V"}}`,
	"ss://YWVzLTEyOC1nY206eA@1.2.3.4:8388#%E8%8A%82%E7%82%B9\nvless://8f1e3c6a-0000-4c1b-9a2e-5d6f7a8b9c0d@v.example:443?security=tls&sni=v.example#V\n",
	`proxy-providers:
  air: {type: http, url: "https://p.example/n", interval: 3600, health-check: {enable: true, url: "https://cp.cloudflare.com", interval: 600}}
proxy-groups: [{name: A, type: select, use: [air]}]
rule-providers:
  r: {type: http, behavior: domain, url: "https://r.example/r.yaml", interval: 86400}
rules: [RULE-SET,r,A, MATCH,A]
`,
}

// The YAML round trip read a mapping key that looks like a number as one, which left the whole
// mapping unreadable: a rule provider named 2024 cost the subscription all its rule providers.
func TestDocumentKeepsKeysThatReadAsNumbers(t *testing.T) {
	r, err := subconv.Build(t.Context(), []byte(`proxies: [{name: A, type: http, server: a.example, port: 80}]
rule-providers:
  "2024": {type: http, behavior: domain, url: "https://r.example/r.yaml"}
  ads: {type: http, behavior: domain, url: "https://r.example/ads.yaml"}
rules: [RULE-SET,2024,A, RULE-SET,ads,REJECT, MATCH,A]
`), subconv.Options{ConvertsRuleSets: true, Rules: subconv.RulesSubscription})
	if err != nil {
		t.Fatal(err)
	}
	doc, err := document(r)
	if err != nil {
		t.Fatal(err)
	}
	if providers := object(doc["rule-providers"]); len(providers) != 2 || object(providers["2024"]) == nil {
		t.Fatal(doc["rule-providers"])
	}
	if old, _ := documentYAML(r); object(old["rule-providers"]) != nil {
		t.Fatal("the round trip reads the providers now")
	}
}

func TestDocumentReadsAsTheYAMLRoundTrip(t *testing.T) {
	bodies := append([][]byte{largeClash(50, 50)}, func() (out [][]byte) {
		for _, c := range documentCases {
			out = append(out, []byte(c))
		}
		return
	}()...)
	// subconv's own corpus, when its module is in the cache.
	if dir, err := exec.Command("go", "list", "-m", "-f", "{{.Dir}}", "github.com/openweir/subconv").Output(); err == nil {
		files, _ := filepath.Glob(filepath.Join(strings.TrimSpace(string(dir)), "testdata", "*", "*"))
		for _, f := range files {
			if b, err := os.ReadFile(f); err == nil && !strings.HasSuffix(f, ".golden") {
				bodies = append(bodies, b)
			}
		}
	}
	compared := 0
	for i, body := range bodies {
		for _, rules := range []string{subconv.RulesSubscription} {
			r, err := subconv.Build(t.Context(), body, subconv.Options{ConvertsRuleSets: true, Rules: rules})
			if err != nil {
				continue
			}
			for _, part := range []any{r.Proxies, r.ProxyProviders, r.Groups, r.RuleProviders, r.Rules} {
				if _, ok := plain(part); !ok {
					t.Fatalf("body %d falls back to the round trip", i)
				}
			}
			direct, err := document(r)
			if err != nil {
				t.Fatal(i, err)
			}
			viaYAML, err := documentYAML(r)
			if err != nil {
				continue
			}
			if !reflect.DeepEqual(direct, viaYAML) {
				t.Fatalf("body %d (%s) reads differently:\n%#v\n%#v", i, rules, direct, viaYAML)
			}
			compared++
		}
	}
	if compared < len(documentCases) {
		t.Fatal("compared", compared)
	}
	t.Log("compared", compared, "conversions of", len(bodies), "bodies")
}
