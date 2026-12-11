package subscription

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// platformHost is a provider serving its site and the routes, by "METHOD /path"; any other
// request fails the test.
func platformHost(t *testing.T, routes map[string]http.HandlerFunc) *httptest.Server {
	t.Helper()
	host := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if h := routes[r.Method+" "+r.URL.Path]; h != nil {
			h(w, r)
			return
		}
		if r.Method == http.MethodGet && r.URL.Path == "/api/v1/app/site" {
			fmt.Fprint(w, `{"name":"Platform"}`)
			return
		}
		t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
		http.NotFound(w, r)
	}))
	t.Cleanup(host.Close)
	return host
}

func body(t *testing.T, r *http.Request) map[string]any {
	t.Helper()
	var v map[string]any
	if err := json.NewDecoder(r.Body).Decode(&v); err != nil {
		t.Error(err)
	}
	return v
}

func answer(w http.ResponseWriter, status int, text string) {
	w.WriteHeader(status)
	fmt.Fprint(w, text)
}

// signedAccount saves an account signed in to host and returns its sources' IDs by plan.
func signedAccount(t *testing.T, store *Store, a Account) map[int]string {
	t.Helper()
	intent, err := store.BeginLogin(a.origin)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.SaveAccount(a, intent); err != nil {
		t.Fatal(err)
	}
	ids := map[int]string{}
	for _, p := range a.Plans {
		ids[p.ID] = a.Source(p).ID
	}
	return ids
}

func TestSignInMethodsFollowProvidersAndCaptcha(t *testing.T) {
	for _, tc := range []struct {
		name, providers, captcha string
		want                     SignInMethods
		err                      string
	}{
		{"all", `[{"type":"email_password","options":{"allowSignUp":true}},{"type":"username"},{"type":"email_otp","options":{"otpLength":8}},{"type":"github"}]`, "",
			SignInMethods{Password: true, Code: true, Username: true, OTPLength: 8}, ""},
		// The router's own sign-in passes the sign_in captcha; sending a code does not.
		{"captcha", `[{"type":"email_password"},{"type":"email_otp"}]`, `{"scenes":["sign_in","send_code"]}`,
			SignInMethods{Password: true, OTPLength: 6}, ""},
		{"code behind captcha", `[{"type":"email_otp"},{"type":"passkey"}]`, `{"scenes":["send_code"]}`, SignInMethods{}, "provider_captcha_required"},
		{"web only", `[{"type":"github"},{"type":"magic_link"}]`, "", SignInMethods{}, "provider_sign_in_unsupported"},
		{"odd code length", `[{"type":"email_otp","options":{"otpLength":0}}]`, "", SignInMethods{}, "invalid_sign_in_methods"},
		{"no list", `{"items":[]}`, "", SignInMethods{}, "invalid_sign_in_methods"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			host := platformHost(t, map[string]http.HandlerFunc{
				"GET /api/v1/app/auth-settings/providers": func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, tc.providers) },
				"GET /api/v1/app/captcha": func(w http.ResponseWriter, r *http.Request) {
					if tc.captcha == "" {
						answer(w, 404, `{"code":"NOT_FOUND"}`)
						return
					}
					fmt.Fprint(w, tc.captcha)
				},
			})
			got, err := Fetcher{Client: host.Client()}.Methods(t.Context(), host.URL)
			if tc.err != "" {
				if err == nil || err.Error() != tc.err {
					t.Fatalf("got %v, want %s", err, tc.err)
				}
				return
			}
			if err != nil || got != tc.want {
				t.Fatalf("%+v, %v", got, err)
			}
		})
	}
	if _, err := (Fetcher{}).Methods(t.Context(), "https://platform.example/path"); err == nil || err.Error() != "invalid_origin" {
		t.Fatal(err)
	}
}

func TestEmailCodeAndUsernameSignIn(t *testing.T) {
	var sent atomic.Int32
	var sendStatus atomic.Value
	sendStatus.Store(`200 {"success":true}`)
	auth := func(t *testing.T, r *http.Request) map[string]any {
		if r.Header.Get("Origin") != "https://"+r.Host || r.Header.Get("X-Openweir-Client") != "openwrt" || r.Header.Get("Cookie") != "" {
			t.Error("sign-in step without the origin or client")
		}
		return body(t, r)
	}
	signedIn := func(w http.ResponseWriter, user string) {
		w.Header().Set("Set-Auth-Token", "member-session")
		fmt.Fprintf(w, `{"token":"unsigned","user":%s}`, user)
	}
	host := platformHost(t, map[string]http.HandlerFunc{
		"POST /api/auth/email-otp/send-verification-otp": func(w http.ResponseWriter, r *http.Request) {
			if v := auth(t, r); v["email"] != "member@example.com" || v["type"] != "sign-in" {
				t.Error("code request", v)
			}
			sent.Add(1)
			status, text, _ := strings.Cut(sendStatus.Load().(string), " ")
			code := map[string]int{"200": 200, "400": 400, "429": 429}[status]
			answer(w, code, text)
		},
		"POST /api/auth/sign-in/email-otp": func(w http.ResponseWriter, r *http.Request) {
			v := auth(t, r)
			if v["email"] != "member@example.com" {
				t.Error("code sign-in", v)
			}
			if v["otp"] != "12345678" {
				answer(w, 400, `{"code":"INVALID_OTP","message":"Invalid OTP"}`)
				return
			}
			signedIn(w, `{"id":"member","email":"member@example.com"}`)
		},
		"POST /api/auth/sign-in/username": func(w http.ResponseWriter, r *http.Request) {
			if v := auth(t, r); v["username"] != "member" || v["password"] != "fixture" {
				answer(w, 401, `{"code":"INVALID_USERNAME_OR_PASSWORD"}`)
				return
			}
			signedIn(w, `{"id":"member","email":"13800000000@phone.invalid","username":"member","displayUsername":"Member"}`)
		},
		"GET /api/v1/app/billing/subscriptions": func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer member-session" {
				t.Error("plans read without the signed token")
			}
			fmt.Fprint(w, `[{"id":7,"userId":"member","status":"active","usable":true}]`)
		},
	})
	f := Fetcher{Client: host.Client()}
	if err := f.SendCode(t.Context(), host.URL, "not-an-email"); err == nil || err.Error() != "invalid_email" || sent.Load() != 0 {
		t.Fatal("bad address sent", err)
	}
	if err := f.SendCode(t.Context(), host.URL, " member@example.com "); err != nil || sent.Load() != 1 {
		t.Fatal(err)
	}
	for status, want := range map[string]string{
		`400 {"code":"MISSING_RESPONSE"}`: "provider_captcha_required",
		`429 {"code":"RATE_LIMITED"}`:     "provider_rate_limited",
		`400 {"code":"VALIDATION_ERROR"}`: "invalid_email",
	} {
		sendStatus.Store(status)
		if err := f.SendCode(t.Context(), host.URL, "member@example.com"); err == nil || err.Error() != want {
			t.Fatalf("%s: got %v, want %s", status, err, want)
		}
	}
	if _, _, err := f.SignIn(t.Context(), host.URL, Credentials{Identifier: "member@example.com", Code: "00000000"}); err == nil || err.Error() != "invalid_email_code" {
		t.Fatal(err)
	}
	a, c, err := f.SignIn(t.Context(), host.URL, Credentials{Identifier: "member@example.com", Code: " 12345678 "})
	if err != nil || c != nil || a.Name() != "member@example.com" || len(a.Plans) != 1 || a.token != "member-session" {
		t.Fatal(err, c, a.Name())
	}
	if _, _, err = f.SignIn(t.Context(), host.URL, Credentials{Identifier: "member", Password: "wrong"}); err == nil || err.Error() != "invalid_credentials" {
		t.Fatal(err)
	}
	// A phone sign-up's placeholder email is not what the account is called.
	if a, _, err = f.SignIn(t.Context(), host.URL, Credentials{Identifier: "member", Password: "fixture"}); err != nil || a.Name() != "Member" {
		t.Fatal(err, a.Name())
	}
	for _, c := range []Credentials{{Identifier: "member@example.com"}, {Identifier: "member@example.com", Password: "x", Code: "1"}, {Identifier: "member", Code: "1"}} {
		if _, _, err = f.SignIn(t.Context(), host.URL, c); err == nil || (err.Error() != "invalid_login" && err.Error() != "invalid_email") {
			t.Fatal(c, err)
		}
	}
}

func TestSignInRefusalsNameTheirCause(t *testing.T) {
	for _, tc := range []struct{ status, text, want string }{
		{"403", `{"code":"EMAIL_NOT_VERIFIED"}`, "provider_email_unverified"},
		{"403", `{"message":"banned"}`, "platform account revoked"},
		{"404", `{}`, "provider_sign_in_unsupported"},
		{"400", `{"code":"EMAIL_PASSWORD_DISABLED"}`, "provider_sign_in_unsupported"},
		{"403", `{"code":"VERIFICATION_FAILED"}`, "provider_captcha_required"},
		{"502", `{}`, "subscription_http_502"},
	} {
		host := platformHost(t, map[string]http.HandlerFunc{
			"POST /api/auth/sign-in/email": func(w http.ResponseWriter, r *http.Request) {
				code := map[string]int{"400": 400, "403": 403, "404": 404, "502": 502}[tc.status]
				answer(w, code, tc.text)
			},
		})
		_, _, err := Fetcher{Client: host.Client()}.SignIn(t.Context(), host.URL, Credentials{Identifier: "member@example.com", Password: "fixture"})
		if err == nil || err.Error() != tc.want {
			t.Fatalf("%s %s: got %v, want %s", tc.status, tc.text, err, tc.want)
		}
	}
}

func TestTwoFactorSignInRoundTrip(t *testing.T) {
	var verifications atomic.Int32
	host := platformHost(t, map[string]http.HandlerFunc{
		"POST /api/auth/sign-in/email": func(w http.ResponseWriter, r *http.Request) {
			http.SetCookie(w, &http.Cookie{Name: "better-auth.session_token", Value: "", MaxAge: -1})
			http.SetCookie(w, &http.Cookie{Name: "better-auth.two_factor", Value: "signed.challenge", MaxAge: 600, Path: "/", HttpOnly: true, Secure: true})
			http.SetCookie(w, &http.Cookie{Name: "stale", Value: "old", Expires: time.Unix(1, 0)})
			fmt.Fprint(w, `{"twoFactorRedirect":true,"twoFactorMethods":["totp"]}`)
		},
		"POST /api/auth/two-factor/verify-totp": func(w http.ResponseWriter, r *http.Request) {
			verifications.Add(1)
			if r.Header.Get("Cookie") != "better-auth.two_factor=signed.challenge" || r.Header.Get("Origin") != "https://"+r.Host || r.Header.Get("Authorization") != "" {
				t.Error("verification without the sign-in's cookie or origin", r.Header.Get("Cookie"), r.Header.Get("Origin"))
			}
			switch body(t, r)["code"] {
			case "123456":
				w.Header().Set("Set-Auth-Token", "member-session")
				fmt.Fprint(w, `{"token":"unsigned"}`)
			case "000000":
				answer(w, 401, `{"code":"INVALID_TWO_FACTOR_COOKIE"}`)
			default:
				answer(w, 401, `{"code":"INVALID_CODE"}`)
			}
		},
		"GET /api/v1/app/me": func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer member-session" || r.Header.Get("Cookie") != "" {
				t.Error("account read without the new token, or with the challenge cookie")
			}
			fmt.Fprint(w, `{"id":"member","email":"member@example.com","name":"Member"}`)
		},
		"GET /api/v1/app/billing/subscriptions": func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprint(w, `[{"id":7,"userId":"member","planName":"West","status":"active","usable":true}]`)
		},
	})
	store := OpenStore(t.TempDir())
	f := Fetcher{Client: host.Client()}
	challenge := func() (string, *Challenge) {
		t.Helper()
		intent, err := store.BeginLogin(host.URL)
		if err != nil {
			t.Fatal(err)
		}
		a, c, err := f.SignIn(t.Context(), host.URL, Credentials{Identifier: "member@example.com", Password: "fixture-password"})
		if err != nil || c == nil || a.token != "" {
			t.Fatal("no two-factor step", err, c)
		}
		return intent, c
	}
	intent, c := challenge()
	if list, _ := store.List(); len(list) != 0 {
		t.Fatal("a sign-in at its two-factor step saved sources")
	}
	if err := store.HoldChallenge(intent, c); err != nil {
		t.Fatal(err)
	}
	path := store.challengePath(host.URL)
	st, err := os.Stat(path)
	raw, _ := os.ReadFile(path)
	if err != nil || st.Mode().Perm() != 0600 || !bytes.Contains(raw, []byte("signed.challenge")) || bytes.Contains(raw, []byte("fixture-password")) || bytes.Contains(raw, []byte("stale")) {
		t.Fatal("challenge kept", err, string(raw))
	}
	if _, _, err = f.VerifyTwoFactor(t.Context(), store, host.URL, "12345a"); err == nil || err.Error() != "invalid_two_factor_code" || verifications.Load() != 0 {
		t.Fatal("malformed code sent", err)
	}
	if _, _, err = f.VerifyTwoFactor(t.Context(), store, host.URL, "654321"); err == nil || err.Error() != "invalid_two_factor_code" {
		t.Fatal(err)
	}
	a, held, err := f.VerifyTwoFactor(t.Context(), store, host.URL, " 123456 ")
	if err != nil || held != intent || a.Name() != "member@example.com" || len(a.Plans) != 1 || a.Site.Name != "Platform" {
		t.Fatal(err, held == intent, a.Name())
	}
	if _, err = os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("verified challenge kept", err)
	}
	ids, err := store.SaveAccount(a, held)
	if err != nil || len(ids) != 1 {
		t.Fatal(ids, err)
	}
	if st, err := store.Status(ids[0]); err != nil || st.Account != "member@example.com" || st.Plan == nil || st.Plan.Name != "West" {
		t.Fatal(st, err)
	}
	if _, _, err = f.VerifyTwoFactor(t.Context(), store, host.URL, "123456"); !errors.Is(err, errTwoFactorExpired) {
		t.Fatal("challenge used twice", err)
	}

	// The provider ended the step.
	intent, c = challenge()
	if err = store.HoldChallenge(intent, c); err != nil {
		t.Fatal(err)
	}
	if _, _, err = f.VerifyTwoFactor(t.Context(), store, host.URL, "000000"); !errors.Is(err, errTwoFactorExpired) {
		t.Fatal(err)
	}
	if _, err = os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("ended challenge kept")
	}

	// Ten minutes passed.
	intent, c = challenge()
	c.expires = time.Now().Add(-time.Second)
	if err = store.HoldChallenge(intent, c); err != nil {
		t.Fatal(err)
	}
	before := verifications.Load()
	if _, _, err = f.VerifyTwoFactor(t.Context(), store, host.URL, "123456"); !errors.Is(err, errTwoFactorExpired) || verifications.Load() != before {
		t.Fatal("expired challenge verified", err)
	}

	// Another sign-in begun since drops the step and its intent.
	intent, c = challenge()
	if err = store.HoldChallenge(intent, c); err != nil {
		t.Fatal(err)
	}
	if _, err = store.BeginLogin(host.URL); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("challenge outlived a new sign-in")
	}
	if err = store.HoldChallenge(intent, c); !errors.Is(err, ErrSuperseded) {
		t.Fatal("superseded sign-in held its step", err)
	}
}

func TestAutoRenewKeepsTheAnsweredPlan(t *testing.T) {
	var refused atomic.Bool
	var patches atomic.Int32
	host := platformHost(t, map[string]http.HandlerFunc{
		"PATCH /api/v1/app/billing/subscriptions/7": func(w http.ResponseWriter, r *http.Request) {
			patches.Add(1)
			if r.Header.Get("Authorization") != "Bearer member-session" || r.Header.Get("Content-Type") != "application/json" {
				t.Error("auto-renew without the account's token")
			}
			if refused.Load() {
				answer(w, 401, `{"code":"UNAUTHORIZED"}`)
				return
			}
			on := body(t, r)["autoRenew"]
			fmt.Fprintf(w, `{"id":7,"userId":"member","planName":"West","status":"active","usable":true,"autoRenew":%t,"onlineDevices":2,"deviceLimit":3,"trial":true,
				"startAt":"2026-01-31T08:00:00.000Z","periodStart":"2026-11-30T08:00:00.000Z","resetMode":"purchase_day","nextResetAt":"2026-12-31T00:00:00.000Z","upload":10,"download":20}`, on)
		},
		"PATCH /api/v1/app/billing/subscriptions/8": func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprint(w, `{"id":7,"userId":"member","status":"active","usable":true,"autoRenew":true}`)
		},
	})
	store := OpenStore(t.TempDir())
	a := Account{origin: host.URL, userID: "member", token: "member-session", name: "member@example.com", Site: Site{Name: "Platform"},
		Plans: []Plan{{ID: 7, Name: "West", Status: "active", Usable: true}, {ID: 8, Name: "East", Status: "active", Usable: true}}}
	ids := signedAccount(t, store, a)
	f := Fetcher{Client: host.Client()}
	p, err := f.AutoRenew(t.Context(), store, ids[7], true)
	if err != nil || !p.AutoRenew || p.OnlineDevices != 2 || p.DeviceLimit != 3 || !p.Trial || p.NextResetAt != "2026-12-31T00:00:00Z" {
		t.Fatalf("%+v, %v", p, err)
	}
	st, err := store.Status(ids[7])
	if err != nil || st.Plan == nil || !st.Plan.AutoRenew || st.Plan.Upload != 10 || st.Account != "member@example.com" {
		t.Fatal(st.Plan, err)
	}
	if p, err = f.AutoRenew(t.Context(), store, ids[7], false); err != nil || p.AutoRenew {
		t.Fatal(err)
	}
	if st, _ = store.Status(ids[7]); st.Plan.AutoRenew {
		t.Fatal("stored plan kept the old switch")
	}
	if _, err = f.AutoRenew(t.Context(), store, ids[8], true); err == nil || err.Error() != "invalid_plan_detail" {
		t.Fatal("another plan's answer taken", err)
	}
	refused.Store(true)
	if _, err = f.AutoRenew(t.Context(), store, ids[7], true); !errors.Is(err, ErrLoginRequired) {
		t.Fatal(err)
	}
	for _, id := range ids {
		r, err := store.read(id)
		if err != nil || !r.LoginRequired || r.Config.Token != "" {
			t.Fatal("refused token kept on a source of the account", id, err)
		}
	}
	before := patches.Load()
	if _, err = f.AutoRenew(t.Context(), store, ids[7], true); !errors.Is(err, ErrLoginRequired) || patches.Load() != before {
		t.Fatal("request without a token", err)
	}
	if err = store.Configure(Source{ID: "file", Kind: "file", Name: "File"}); err != nil {
		t.Fatal(err)
	}
	if _, err = f.AutoRenew(t.Context(), store, "file", true); err == nil || err.Error() != "platform_source_required" {
		t.Fatal(err)
	}
}

func TestAccountRefreshAppliesBillingPlans(t *testing.T) {
	var status atomic.Int32
	status.Store(200)
	var plans atomic.Value
	plans.Store(`[{"id":2,"userId":"member","planName":"East","status":"active","usable":true,"upload":5,"onlineDevices":1},
		{"id":3,"userId":"member","planName":"South","status":"active","usable":false},
		{"id":4,"userId":"member","planName":"North","status":"active","usable":true},
		{"id":5,"userId":"member","planName":"Gone","status":"disabled","usable":false}]`)
	host := platformHost(t, map[string]http.HandlerFunc{
		"GET /api/v1/app/billing/subscriptions": func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer member-session" {
				t.Error("account read without its token")
			}
			if code := int(status.Load()); code != 200 {
				answer(w, code, `{"code":"ACCOUNT_REVOKED"}`)
				return
			}
			fmt.Fprint(w, plans.Load())
		},
		"GET /api/v1/app/me": func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprint(w, `{"id":"member","email":"member@example.com"}`)
		},
	})
	store := OpenStore(t.TempDir())
	// Signed in before the account's name was kept.
	a := Account{origin: host.URL, userID: "member", token: "member-session", Site: Site{Name: "Platform"}, Plans: []Plan{
		{ID: 1, Name: "West", Status: "active", Usable: true}, {ID: 2, Name: "East", Status: "active", Usable: true},
		{ID: 4, Name: "North", Status: "active", Usable: true}, {ID: 5, Name: "Gone", Status: "active", Usable: true}}}
	ids := signedAccount(t, store, a)
	// The administrator removed one plan.
	if err := store.Revoke(ids[4]); err != nil {
		t.Fatal(err)
	}
	f := Fetcher{Client: host.Client()}
	got, changed, err := f.RefreshAccount(t.Context(), store, ids[2])
	if err != nil || got.Name() != "member@example.com" || len(got.Plans) != 4 || got.Site.Name != "Platform" {
		t.Fatal(err, got.Name(), len(got.Plans))
	}
	newID := got.Source(got.Plans[1]).ID
	want := map[string]bool{ids[1]: true, ids[5]: true, newID: true}
	if len(changed) != len(want) {
		t.Fatal("changed", changed)
	}
	for _, id := range changed {
		if !want[id] {
			t.Fatal("changed", id)
		}
	}
	for id, revoked := range map[string]bool{ids[1]: true, ids[4]: true, ids[5]: true, ids[2]: false, newID: false} {
		st, err := store.Status(id)
		if err != nil || st.Revoked != revoked {
			t.Fatal(id, st.Revoked, err)
		}
	}
	st, _ := store.Status(ids[2])
	if st.Plan == nil || st.Plan.Upload != 5 || st.Plan.OnlineDevices != 1 || st.Account != "member@example.com" {
		t.Fatal("refreshed plan", st.Plan, st.Account)
	}
	st, _ = store.Status(newID)
	if st.Name != "Platform · South" || st.Account != "member@example.com" || !st.Suspended || st.LoginRequired || st.Kind != "platform" {
		t.Fatalf("new plan's source: %+v", st)
	}

	// The account answers no more.
	status.Store(401)
	if _, _, err = f.RefreshAccount(t.Context(), store, ids[2]); !errors.Is(err, ErrLoginRequired) {
		t.Fatal(err)
	}
	for _, id := range []string{ids[2], newID} {
		if st, _ := store.Status(id); !st.LoginRequired || st.Account != "member@example.com" {
			t.Fatal("source kept its refused token", id)
		}
	}

	// Signed in again, the provider withdraws the account.
	a.Plans, a.name = got.Plans[:1], "member@example.com"
	ids = signedAccount(t, store, a)
	status.Store(403)
	_, changed, err = f.RefreshAccount(t.Context(), store, ids[2])
	var withdrawal *AccountWithdrawal
	if !errors.As(err, &withdrawal) || len(withdrawal.Sources) == 0 || changed != nil {
		t.Fatal(err, changed)
	}
	if st, _ := store.Status(ids[2]); !st.Revoked {
		t.Fatal("withdrawn account's source kept")
	}
}

// A refresh shows the plan as billing answered it, in the source's status file: its usage
// changes with every refresh, which leaves the record file and its profiles as they are.
func TestRefreshKeepsTheBilledPlan(t *testing.T) {
	var upload atomic.Int64
	var usable, broken atomic.Bool
	upload.Store(111111111)
	usable.Store(true)
	host := platformHost(t, map[string]http.HandlerFunc{
		"GET /api/v1/app/proxy/subscriptions/1/nodes": func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprint(w, `{"usable":true,"nodes":[]}`)
		},
		"GET /api/v1/app/billing/subscriptions/1": func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprintf(w, `{"id":1,"userId":"member","planName":"Plan","status":"active","usable":%t,"upload":%d,"download":0,"autoRenew":true,
				"deviceLimit":0,"onlineDevices":4,"url":null,"subscriptionAccess":"app"}`, usable.Load(), upload.Load())
		},
		"GET /api/v1/app/proxy/subscriptions/1/config": func(w http.ResponseWriter, r *http.Request) {
			if broken.Load() {
				answer(w, 502, `{}`)
				return
			}
			fmt.Fprint(w, primary)
		},
	})
	store := OpenStore(t.TempDir())
	ids := signedAccount(t, store, Account{origin: host.URL, userID: "member", token: "member-session", name: "member@example.com",
		Site: Site{Name: "Platform"}, Plans: []Plan{{ID: 1, Name: "Plan", Status: "active", Usable: true}}})
	id := ids[1]
	f := Fetcher{Client: host.Client()}
	if c, err := f.Refresh(t.Context(), store, id, nil, Policy{}); err != nil || c.Decision != "ready" {
		t.Fatal(err)
	}
	st, err := store.Status(id)
	if err != nil || st.Plan == nil || st.Plan.Upload != 111111111 || !st.Plan.AutoRenew || st.Plan.OnlineDevices != 4 || st.Account != "member@example.com" {
		t.Fatal(st.Plan, err)
	}
	record, _ := os.ReadFile(store.path(id))
	upload.Store(222222222)
	if c, err := f.Refresh(t.Context(), store, id, nil, Policy{}); err != nil || !c.Unchanged() {
		t.Fatal(err)
	}
	if st, _ = store.Status(id); st.Plan.Upload != 222222222 || st.Account != "member@example.com" {
		t.Fatal("usage of an unchanged refresh", st.Plan)
	}
	if again, _ := os.ReadFile(store.path(id)); !bytes.Equal(record, again) {
		t.Fatal("an unchanged refresh rewrote the record file")
	}
	broken.Store(true)
	upload.Store(250000000)
	if _, err = f.Refresh(t.Context(), store, id, nil, Policy{}); err == nil || err.Error() != "subscription_http_502" {
		t.Fatal(err)
	}
	if st, _ = store.Status(id); st.LastFailure != "subscription_http_502" || st.Plan.Upload != 250000000 || !st.Ready {
		t.Fatal("plan of a failed download", st.LastFailure, st.Plan)
	}
	broken.Store(false)
	usable.Store(false)
	upload.Store(333333333)
	if _, err = f.Refresh(t.Context(), store, id, nil, Policy{}); !errors.Is(err, ErrSuspended) {
		t.Fatal(err)
	}
	if st, _ = store.Status(id); !st.Suspended || st.Plan.Usable || st.Plan.Upload != 333333333 {
		t.Fatal("suspended plan", st.Plan)
	}
	// Signing in again shows the plan the sign-in read.
	signedAccount(t, store, Account{origin: host.URL, userID: "member", token: "member-session", name: "member",
		Site: Site{Name: "Platform"}, Plans: []Plan{{ID: 1, Name: "Plan", Status: "active", Usable: true, Upload: 5}}})
	if st, _ = store.Status(id); st.Plan.Upload != 5 || st.Account != "member" {
		t.Fatal("plan after a new sign-in", st.Plan, st.Account)
	}
}

func TestNextReset(t *testing.T) {
	east := time.FixedZone("UTC+8", 8*3600)
	for _, tc := range []struct {
		mode, start, period string
		zone                *time.Location
		want                string
	}{
		{"purchase_day", "2026-01-31T08:00:00.000Z", "2026-01-31T08:00:00.000Z", time.UTC, "2026-02-28T08:00:00Z"},
		{"purchase_day", "2026-01-31T08:00:00Z", "2026-02-28T08:00:00Z", time.UTC, "2026-03-31T08:00:00Z"},
		{"", "2024-01-31T00:00:00Z", "2024-01-31T00:00:00Z", time.UTC, "2024-02-29T00:00:00Z"},
		{"purchase_day", "2025-12-15T09:30:00Z", "2026-11-15T09:30:00Z", time.UTC, "2026-12-15T09:30:00Z"},
		{"month_start", "", "2026-11-30T16:00:00Z", east, "2026-12-31T16:00:00Z"},
		{"month_start", "", "2026-12-01T00:00:00Z", time.UTC, "2027-01-01T00:00:00Z"},
		{"none", "2026-01-31T08:00:00Z", "2026-02-28T08:00:00Z", time.UTC, ""},
		{"purchase_day", "", "2026-02-28T08:00:00Z", time.UTC, ""},
	} {
		if got := (Plan{ResetMode: tc.mode, StartAt: tc.start, PeriodStart: tc.period}).nextReset(tc.zone); got != tc.want {
			t.Errorf("%s from %s, period %s: got %q, want %q", tc.mode, tc.start, tc.period, got, tc.want)
		}
	}
	for raw, want := range map[string]string{
		// The provider's own reset counts, null included.
		`"nextResetAt":"2026-12-16T00:00:00.000Z"`: "2026-12-16T00:00:00Z",
		`"nextResetAt":null`:                       "",
		`"nextResetAt":"soon"`:                     "",
		// An older provider sends none.
		`"resetMode":"odd"`: "2026-03-31T08:00:00Z",
	} {
		var p billingPlan
		text := `{"id":1,"userId":"u","status":"active","usable":true,"startAt":"2026-01-31T08:00:00Z","periodStart":"2026-02-28T08:00:00Z",` + raw + `}`
		if err := json.Unmarshal([]byte(text), &p); err != nil || !p.valid("u") {
			t.Fatal(err)
		}
		if got := p.plan(); got.NextResetAt != want || got.ResetMode != "" && got.ResetMode != "purchase_day" {
			t.Errorf("%s: got %q (%q), want %q", raw, got.NextResetAt, got.ResetMode, want)
		}
	}
}

func TestPlatformAccountNameIsChecked(t *testing.T) {
	base := Source{ID: "plan:x", Name: "P", Kind: "platform", Origin: "https://platform.example", UserID: "u", Token: "t", PlanID: 1}
	for name, ok := range map[string]bool{"": true, "member@example.com": true, "bad\nname": false, strings.Repeat("a", 257): false} {
		s := base
		s.Account = name
		if (s.validate() == nil) != ok {
			t.Fatal(name, s.validate())
		}
	}
	if err := (Source{ID: "x", Name: "X", Kind: "external", URL: "https://feed.example/s", Account: "a"}).validate(); err == nil {
		t.Fatal("a link carried an account")
	}
}
