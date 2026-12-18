package subscriptioncli

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/openweir/openwrt/internal/cnlist"
	sub "github.com/openweir/openwrt/internal/subscription"
)

// The tests stay off the network: no subscription fetches subconv's routing template.
func TestMain(m *testing.M) {
	sub.TemplateHosts = nil
	os.Exit(m.Run())
}

func TestPublicMethodsDoNotExposeRawSubscription(t *testing.T) {
	st := sub.OpenStore(t.TempDir())
	ctx := context.Background()
	for _, v := range []struct {
		method string
		in     input
	}{{"configure", input{Config: &sub.Source{ID: "file", Kind: "file", Name: "File"}}}, {"refresh", input{Source: "file", Content: "http://user:do-not-leak@private.example:8080#Edge"}}, {"list", input{}}, {"profile", input{Source: "file"}}, {"nodes", input{Source: "file"}}, {"groups", input{Source: "file"}}, {"rules", input{Source: "file"}}, {"status", input{Source: "file"}}} {
		out, _, e := run(ctx, st, v.method, v.in, sub.Fetcher{})
		if e != nil {
			t.Fatal(v.method, e)
		}
		raw, _ := json.Marshal(out)
		for _, s := range []string{"do-not-leak", "private.example", "server_port", "outbound"} {
			if strings.Contains(string(raw), s) {
				t.Fatal(v.method, "exposed", s)
			}
		}
	}
	if _, _, e := run(ctx, st, "profile", input{Source: "file", Limit: 999}, sub.Fetcher{}); e == nil {
		t.Fatal("unbounded read")
	}
	// A bad page is refused before the profile is read.
	for _, method := range []string{"profile", "nodes", "groups", "rules"} {
		if _, _, e := run(ctx, st, method, input{Source: "missing", Offset: -1}, sub.Fetcher{}); e == nil || e.Error() != "invalid_page" {
			t.Fatal(method, e)
		}
	}
}

func TestProviderNamesCannotReExposeCredentials(t *testing.T) {
	p, e := sub.Parse("source", []byte(`{"outbounds":[{"tag":"https://feed.example/sub?token=private-value","type":"http","server":"example.org","server_port":80},{"tag":"Bearer private-value","type":"selector","outbounds":["https://feed.example/sub?token=private-value"]}],"route":{"final":"Bearer private-value"}}`))
	if e != nil {
		t.Fatal(e)
	}
	encoded, _ := json.Marshal(p.Summary())
	if strings.Contains(string(encoded), "private-value") || p.Summary().Groups[0].Members[0] != p.Nodes[0].ID {
		t.Fatal("public label leaked a credential or lost the assigned member")
	}
}

func TestReadyPullProbesOnceAndOnlyChangesReload(t *testing.T) {
	st := sub.OpenStore(t.TempDir())
	ctx := t.Context()
	if err := st.Configure(sub.Source{ID: "file", Kind: "file", Name: "File"}); err != nil {
		t.Fatal(err)
	}
	checks := 0
	f := sub.Fetcher{BeforeCommit: func(context.Context, sub.Profile) (func() error, error) {
		checks++
		return func() error { return nil }, nil
	}}
	first := "http://old.example:81#Edge"
	next := "http://new.example:81#Edge"
	for i, text := range []string{first, next, next} {
		data, changes, err := run(ctx, st, "refresh", input{Source: "file", Content: text, Scheduled: i == 2}, f)
		if unchangedPull("refresh", data, changes, err) != (i == 2) {
			t.Fatalf("wrong probe-only notification on pull %d", i)
		}
		wantNotify := i < 2
		if err != nil || (len(changes) == 1) != wantNotify || len(changes) > 1 {
			t.Fatalf("refresh %d: %v, notified %v", i, err, changes)
		}
	}
	if checks != 2 {
		t.Fatalf("expected two candidate checks, got %d", checks)
	}
	if err := st.Rollback("file"); err != nil {
		t.Fatal(err)
	}
	actual, err := st.Load("file")
	original, _ := sub.Parse("file", []byte(first))
	if err != nil || actual.Nodes[0].ID != original.Nodes[0].ID {
		t.Fatal("identical refresh displaced rollback snapshot", err)
	}
}

// The daemon logs a refresh whose update was not applied by the code it returns.
func TestRefreshReturnsPendingUpdate(t *testing.T) {
	st := sub.OpenStore(t.TempDir())
	if err := st.Configure(sub.Source{ID: "file", Kind: "file", Name: "File"}); err != nil {
		t.Fatal(err)
	}
	const feed = "proxies: [{name: Edge, type: http, server: edge.example, port: 8080}]\nrules: ['DOMAIN,ads.example,REJECT', 'MATCH,DIRECT']"
	for i, text := range []string{feed, strings.Replace(feed, "REJECT", "DIRECT", 1)} {
		out, changed, err := run(t.Context(), st, "refresh", input{Source: "file", Content: text, Scheduled: true}, sub.Fetcher{})
		if i == 1 && (len(changed) != 0 || unchangedPull("refresh", out, changed, err)) {
			t.Fatal("held update triggered a probe")
		}
		raw, _ := json.Marshal(out)
		if pending := strings.Contains(string(raw), `"pending_update":{"code":"confirmation_required","notices":["rejection_removed"]}`); err != nil || pending != (i == 1) {
			t.Fatal(err, string(raw))
		}
	}
}

// decode reads a request as Main does, refusing fields the helper does not know.
func decode(raw string) (input, error) {
	var in input
	d := json.NewDecoder(strings.NewReader(raw))
	d.DisallowUnknownFields()
	return in, d.Decode(&in)
}

// An older page still sends a routing choice with a refresh. It is accepted and ignored:
// subscriptions bring only nodes.
func TestRefreshIgnoresARoutingChoice(t *testing.T) {
	st := sub.OpenStore(t.TempDir())
	if err := st.Configure(sub.Source{ID: "file", Kind: "file", Name: "File"}); err != nil {
		t.Fatal(err)
	}
	in, err := decode(`{"source":"file","content":"http://edge.example:81#Edge","rules":"template"}`)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := run(t.Context(), st, "refresh", in, sub.Fetcher{}); err != nil {
		t.Fatal(err)
	}
	if s, err := st.Status("file"); err != nil || !s.Ready {
		t.Fatal(err, s)
	}
}

// An older page still sends a routing choice with the other preferences. The save goes through,
// and the choice is ignored.
func TestPreferencesIgnoreARoutingChoice(t *testing.T) {
	st := sub.OpenStore(t.TempDir())
	if err := st.Configure(sub.Source{ID: "link", Kind: "external", Name: "Link", URL: "https://feed.example/sub"}); err != nil {
		t.Fatal(err)
	}
	in, err := decode(`{"source":"link","preferences":{"name":"Renamed","user_agent":"sing-box","filters":null,"allow_local_fallback":true,"rules":"template"}}`)
	if err != nil {
		t.Fatal("preferences with a routing choice refused", err)
	}
	if _, _, err := run(t.Context(), st, "preferences", in, sub.Fetcher{}); err != nil {
		t.Fatal(err)
	}
	s, err := st.Status("link")
	if err != nil || s.Name != "Renamed" || s.Agent != "sing-box" || !s.LocalFallback {
		t.Fatal("preferences with a routing choice", err, s.Name, s.Agent, s.LocalFallback)
	}
}

// The rules page checks a GEOSITE,CN or GEOIP,CN set, or a local profile's mainland routes,
// against the router's mainland lists: the sets the core routes them by.
func TestMainlandSetsMatchTheRoutersLists(t *testing.T) {
	saved := cnlist.Packaged
	t.Cleanup(func() { cnlist.Packaged = saved })
	cnlist.Packaged = "../../../files/usr/share/openweir/rules"
	st := sub.OpenStore(t.TempDir())
	for source, content := range map[string]string{
		"own":   "proxies: [{name: Edge, type: http, server: edge.example, port: 8080}]\nrules: ['GEOSITE,CN,DIRECT', 'GEOIP,CN,DIRECT,no-resolve', 'MATCH,Edge']",
		"local": "http://edge.example:81#Edge",
	} {
		if err := st.Configure(sub.Source{ID: source, Kind: "file", Name: source}); err != nil {
			t.Fatal(err)
		}
		if _, _, err := run(t.Context(), st, "refresh", input{Source: source, Content: content}, sub.Fetcher{}); err != nil {
			t.Fatal(err)
		}
		for _, q := range []struct {
			set, query string
			want       bool
		}{{sub.DomesticDomainSet, "www.baidu.com", true}, {sub.DomesticDomainSet, "www.example.org", false}, {sub.DomesticIPSet, "223.5.5.5", true}, {sub.DomesticIPSet, "8.8.8.8", false}} {
			out, _, err := run(t.Context(), st, "set_match", input{Source: source, RuleSet: q.set, Query: q.query}, sub.Fetcher{})
			if err != nil || out.(map[string]bool)["matched"] != q.want {
				t.Fatal(source, q, out, err)
			}
		}
	}
}

// The account page's actions: sign-in methods, a mailed code, a sign-in held at its two-factor
// step and completed, the account's plans read again, and automatic renewal.
func TestAccountActions(t *testing.T) {
	autoRenew := false
	host := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		plan := func() string {
			return fmt.Sprintf(`{"id":7,"userId":"member","planName":"West","status":"active","usable":true,"autoRenew":%t,"deviceLimit":3,"onlineDevices":1}`, autoRenew)
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /api/v1/app/site":
			fmt.Fprint(w, `{"name":"Platform"}`)
		case "GET /api/v1/app/auth-settings/providers":
			fmt.Fprint(w, `[{"type":"email_password"},{"type":"email_otp","options":{"otpLength":6}}]`)
		case "POST /api/auth/email-otp/send-verification-otp":
			fmt.Fprint(w, `{"success":true}`)
		case "POST /api/auth/sign-in/email":
			http.SetCookie(w, &http.Cookie{Name: "better-auth.two_factor", Value: "challenge", MaxAge: 600})
			fmt.Fprint(w, `{"twoFactorRedirect":true}`)
		case "POST /api/auth/two-factor/verify-totp":
			if r.Header.Get("Cookie") != "better-auth.two_factor=challenge" {
				t.Error("verification without the challenge cookie")
			}
			w.Header().Set("Set-Auth-Token", "member-session")
			fmt.Fprint(w, `{"token":"unsigned","user":{"id":"member","email":"member@example.com"}}`)
		case "GET /api/v1/app/billing/subscriptions":
			fmt.Fprint(w, "["+plan()+"]")
		case "PATCH /api/v1/app/billing/subscriptions/7":
			var v struct{ AutoRenew bool }
			_ = json.NewDecoder(r.Body).Decode(&v)
			autoRenew = v.AutoRenew
			fmt.Fprint(w, plan())
		default:
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer host.Close()
	st := sub.OpenStore(t.TempDir())
	f := sub.Fetcher{Client: host.Client()}
	call := func(method, raw string) (any, []string, error) {
		t.Helper()
		in, err := decode(strings.ReplaceAll(raw, "ORIGIN", host.URL))
		if err != nil {
			t.Fatal(method, err)
		}
		return run(t.Context(), st, method, in, f)
	}
	shape := func(v any) map[string]any {
		t.Helper()
		raw, _ := json.Marshal(v)
		var out map[string]any
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	out, _, err := call("methods", `{"origin":"ORIGIN"}`)
	if m := shape(out); err != nil || m["password"] != true || m["code"] != true || m["username"] != false || m["otp_length"] != 6.0 {
		t.Fatal(m, err)
	}
	if out, _, err = call("send_code", `{"origin":"ORIGIN","email":"member@example.com"}`); err != nil || shape(out)["sent"] != true {
		t.Fatal(out, err)
	}
	out, changed, err := call("login", `{"origin":"ORIGIN","email":"member@example.com","password":"fixture"}`)
	if m := shape(out); err != nil || m["two_factor"] != true || len(m) != 1 || changed != nil {
		t.Fatal(m, changed, err)
	}
	if list, _ := st.List(); len(list) != 0 {
		t.Fatal("sources saved before the two-factor step")
	}
	out, changed, err = call("verify_two_factor", `{"origin":"ORIGIN","code":"123456"}`)
	m := shape(out)
	sources, _ := m["sources"].([]any)
	if err != nil || m["account"] != "member@example.com" || len(sources) != 1 || len(changed) != 1 || m["site"].(map[string]any)["name"] != "Platform" {
		t.Fatal(m, changed, err)
	}
	if strings.Contains(fmt.Sprint(m), "member-session") {
		t.Fatal("token returned")
	}
	id := sources[0].(string)
	if _, _, err = call("auto_renew", `{"source":"`+id+`"}`); err == nil || err.Error() != "invalid_request" {
		t.Fatal("auto-renew without a switch", err)
	}
	out, changed, err = call("auto_renew", `{"source":"`+id+`","on":true}`)
	if p, _ := shape(out)["plan"].(map[string]any); err != nil || p["autoRenew"] != true || p["deviceLimit"] != 3.0 || changed != nil {
		t.Fatal(out, err)
	}
	out, _, err = call("account", `{"source":"`+id+`"}`)
	if m = shape(out); err != nil || m["account"] != "member@example.com" || len(m["plans"].([]any)) != 1 {
		t.Fatal(m, err)
	}
	out, _, err = call("status", `{"source":"`+id+`"}`)
	if s := shape(out); err != nil || s["account"] != "member@example.com" || s["plan"].(map[string]any)["autoRenew"] != true {
		t.Fatal(s, err)
	}
	if _, _, err = call("verify_two_factor", `{"origin":"ORIGIN","code":"123456"}`); code(err) != "provider_two_factor_expired" {
		t.Fatal(err)
	}
}

func TestManualNodeActions(t *testing.T) {
	store := sub.OpenStore(t.TempDir())
	call := func(action string, in input) any {
		t.Helper()
		data, changed, err := run(t.Context(), store, action, in, sub.Fetcher{})
		if err != nil {
			t.Fatal(action, err)
		}
		if action == "node" || action == "list" || action == "nodes" {
			if len(changed) != 0 {
				t.Fatal(changed)
			}
		} else if len(changed) != 1 || changed[0] != sub.ManualSource {
			t.Fatal(changed)
		}
		return data
	}
	add := func(name string) input {
		doc := map[string]any{"name": name, "server": "host.example", "type": "ss", "cipher": "aes-128-gcm", "password": "secret", "port": 443}
		result := call("add_node", input{Name: "Hand", Document: doc}).(map[string]string)
		return input{Source: result["source"], Node: result["node"], Document: doc}
	}
	a, b := add("A"), add("B")
	list := call("list", input{}).([]sub.Status)
	if len(list) != 1 || list[0].Source != sub.ManualSource || list[0].Name != "Hand" || list[0].NodeCount != 2 {
		t.Fatal(list)
	}
	r := call("node", a).(map[string]any)
	doc := r["document"].(map[string]any)
	if r["manual"] != true || r["edited"] != false || doc["password"] != "secret" || doc["type"] != "ss" {
		t.Fatal(r)
	}
	a.Document["name"] = "B"
	if _, _, err := run(t.Context(), store, "edit_node", a, sub.Fetcher{}); code(err) != "duplicate_node" {
		t.Fatal(err)
	}
	a.Document["name"] = "C"
	call("edit_node", a)
	if call("node", a).(map[string]any)["document"].(map[string]any)["name"] != "C" {
		t.Fatal("rename lost")
	}
	call("remove_node", a)
	call("remove_node", b)
	if len(call("list", input{}).([]sub.Status)) != 0 {
		t.Fatal("manual source remains")
	}
}

func TestSubscriptionNodeActions(t *testing.T) {
	store := sub.OpenStore(t.TempDir())
	if err := store.Configure(sub.Source{ID: "file", Kind: "file", Name: "File"}); err != nil {
		t.Fatal(err)
	}
	call := func(action string, in input) map[string]any {
		t.Helper()
		out, _, err := run(t.Context(), store, action, in, sub.Fetcher{})
		if err != nil {
			t.Fatal(action, err)
		}
		result, _ := out.(map[string]any)
		return result
	}
	in := input{Source: "file", Content: "http://old.example:81#Edge"}
	call("refresh", in)
	in.Node = call("nodes", in)["items"].([]sub.Member)[0].ID
	in.Document = call("node", in)["document"].(map[string]any)
	in.Document["server"] = "local.example"
	call("edit_node", in)
	in.Content = "http://new.example:81#Edge"
	call("refresh", in)
	r := call("node", in)
	if r["manual"] != false || r["edited"] != true || r["document"].(map[string]any)["server"] != "local.example" || !call("nodes", in)["items"].([]sub.Member)[0].Edited {
		t.Fatal(r)
	}
	call("restore_node", in)
	if call("node", in)["document"].(map[string]any)["server"] != "new.example" {
		t.Fatal("restore lost latest endpoint")
	}
}
