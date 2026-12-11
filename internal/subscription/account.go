package subscription

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/openweir/openwrt/internal/atomicfile"
)

var (
	errInvalidLogin           = errors.New("invalid_login")
	errInvalidCredentials     = errors.New("invalid_credentials")
	errInvalidLoginResponse   = errors.New("invalid_login_response")
	errInvalidLoginToken      = errors.New("invalid_login_token")
	errInvalidEmail           = errors.New("invalid_email")
	errInvalidEmailCode       = errors.New("invalid_email_code")
	errInvalidTwoFactorCode   = errors.New("invalid_two_factor_code")
	errTwoFactorExpired       = errors.New("provider_two_factor_expired")
	errCaptchaRequired        = errors.New("provider_captcha_required")
	errSignInUnsupported      = errors.New("provider_sign_in_unsupported")
	errEmailUnverified        = errors.New("provider_email_unverified")
	errRateLimited            = errors.New("provider_rate_limited")
	errInvalidSignInMethods   = errors.New("invalid_sign_in_methods")
	errPlatformSourceRequired = errors.New("platform_source_required")
)

// The two-factor step of a sign-in lasts as long as Better Auth's two_factor cookie.
const challengeTTL = 600 * time.Second

// clientHeader names the router to the provider, which asks its own clients for no human check
// at sign-in: a router has no page to show one.
func clientHeader() http.Header { return http.Header{"X-Openweir-Client": {"openwrt"}} }

// billingNote receives the plan a refresh reads from billing.
type billingNote struct{ plan *Plan }

func (n *billingNote) note(p Plan) {
	if n != nil {
		n.plan = &p
	}
}

func accountName(s string) bool { return safeLabel(s) && len(s) <= 256 }

func validEmail(s string) bool {
	return strings.Contains(s, "@") && len(s) <= 254 && safeLabel(s) && !strings.ContainsAny(s, " \t")
}

func instant(s string) (time.Time, bool) {
	t, err := time.Parse(time.RFC3339Nano, s)
	return t, err == nil
}

// nextReset is when the plan's traffic starts over, as the desktop app reckons it for providers
// whose billing does not say: purchase_day periods are whole months from the purchase (Jan 31,
// Feb 28, Mar 31), month_start ones start on the 1st in zone, and none never resets.
func (p Plan) nextReset(zone *time.Location) string {
	period, ok := instant(p.PeriodStart)
	if !ok {
		return ""
	}
	switch p.ResetMode {
	case "", "purchase_day":
		start, ok := instant(p.StartAt)
		if !ok {
			return ""
		}
		start, period = start.UTC(), period.UTC()
		months := (period.Year()-start.Year())*12 + int(period.Month()) - int(start.Month())
		next := addMonths(start, max(1, months))
		if !next.After(period) {
			next = addMonths(start, months+1)
		}
		return next.Format(time.RFC3339)
	case "month_start":
		period = period.In(zone)
		return time.Date(period.Year(), period.Month()+1, 1, 0, 0, 0, 0, zone).UTC().Format(time.RFC3339)
	}
	return ""
}

func addMonths(t time.Time, n int) time.Time {
	index := int(t.Month()) - 1 + n
	year, month := t.Year()+index/12, time.Month(index%12+1)
	last := time.Date(year, month+1, 0, 0, 0, 0, 0, time.UTC).Day()
	return time.Date(year, month, min(t.Day(), last), t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), time.UTC)
}

// SignInMethods is how the router can sign in to a provider. Its own clients pass the sign_in
// captcha, so only a captcha on sending codes rules a method out.
type SignInMethods struct {
	Password  bool `json:"password"`
	Code      bool `json:"code"`
	Username  bool `json:"username"`
	OTPLength int  `json:"otp_length"`
}

func (f Fetcher) Methods(ctx context.Context, origin string) (SignInMethods, error) {
	if !validOrigin(origin) {
		return SignInMethods{}, errors.New("invalid_origin")
	}
	origin = strings.TrimRight(origin, "/")
	f = f.withEgress()
	f.header = clientHeader()
	r, e := f.request(ctx, http.MethodGet, origin+"/api/v1/app/auth-settings/providers", nil, "", "", true, 128<<10)
	if e == nil {
		e = statusErr(r)
	}
	if e != nil {
		return SignInMethods{}, e
	}
	var providers []struct {
		Type    string
		Options *struct {
			OTPLength *int `json:"otpLength"`
		}
	}
	if json.Unmarshal(r.body, &providers) != nil || providers == nil {
		return SignInMethods{}, errInvalidSignInMethods
	}
	m := SignInMethods{OTPLength: 6}
	enabled := map[string]bool{}
	for _, p := range providers {
		if p.Type == "" {
			return SignInMethods{}, errInvalidSignInMethods
		}
		enabled[p.Type] = true
		if p.Type == "email_otp" && p.Options != nil && p.Options.OTPLength != nil {
			if m.OTPLength = *p.Options.OTPLength; m.OTPLength < 1 || m.OTPLength > 32 {
				return SignInMethods{}, errInvalidSignInMethods
			}
		}
	}
	r, e = f.request(ctx, http.MethodGet, origin+"/api/v1/app/captcha", nil, "", "", true, 128<<10)
	if e != nil {
		return SignInMethods{}, e
	}
	var captcha struct{ Scenes []string }
	if r.status != http.StatusNotFound {
		if e = statusErr(r); e != nil {
			return SignInMethods{}, e
		}
		if json.Unmarshal(r.body, &captcha) != nil {
			return SignInMethods{}, errInvalidSignInMethods
		}
	}
	m.Username = enabled["username"]
	m.Password = enabled["email_password"] || enabled["username"]
	m.Code = enabled["email_otp"] && !slices.Contains(captcha.Scenes, "send_code")
	switch {
	case m.Password || m.Code:
		return m, nil
	case enabled["email_otp"]:
		return SignInMethods{}, errCaptchaRequired
	}
	return SignInMethods{}, errSignInUnsupported
}

func (f Fetcher) SendCode(ctx context.Context, origin, email string) error {
	if !validOrigin(origin) {
		return errors.New("invalid_origin")
	}
	if email = strings.TrimSpace(email); !validEmail(email) {
		return errInvalidEmail
	}
	f = f.withEgress()
	f.header = clientHeader()
	r, e := f.auth(ctx, strings.TrimRight(origin, "/"), "/api/auth/email-otp/send-verification-otp", map[string]string{"email": email, "type": "sign-in"}, "")
	if e != nil {
		return e
	}
	if r.status != http.StatusOK {
		return signInFailure(r, errInvalidEmail)
	}
	return nil
}

// Credentials sign in with a password, Identifier an email or a user name, or with a code
// mailed to the email Identifier.
type Credentials struct {
	Identifier, Password, Code string
}

// Challenge is a sign-in that asks for an authenticator's code. Its cookies are secret.
type Challenge struct {
	site               Site
	origin, identifier string
	cookies            [][2]string
	expires            time.Time
}

// SignIn returns the signed-in account, or the two-factor step the sign-in still needs.
func (f Fetcher) SignIn(ctx context.Context, origin string, c Credentials) (Account, *Challenge, error) {
	f = f.withEgress()
	f.header = clientHeader()
	site, e := f.Site(ctx, origin)
	if e != nil {
		return Account{}, nil, e
	}
	origin = strings.TrimRight(origin, "/")
	identifier := strings.TrimSpace(c.Identifier)
	var path string
	var body map[string]string
	var rejected error
	switch {
	case c.Code != "" && c.Password == "":
		code := strings.TrimSpace(c.Code)
		if !validEmail(identifier) {
			return Account{}, nil, errInvalidEmail
		}
		if code == "" || len(code) > 32 || strings.IndexFunc(code, func(r rune) bool { return r <= ' ' || r >= 0x7f }) >= 0 {
			return Account{}, nil, errInvalidEmailCode
		}
		path, body, rejected = "/api/auth/sign-in/email-otp", map[string]string{"email": identifier, "otp": code}, errInvalidEmailCode
	case c.Password != "" && c.Code == "" && safeLabel(identifier) && len(c.Password) <= 8192:
		path, body = "/api/auth/sign-in/email", map[string]string{"email": identifier, "password": c.Password}
		if !strings.Contains(identifier, "@") {
			path, body = "/api/auth/sign-in/username", map[string]string{"username": identifier, "password": c.Password}
		}
		rejected = errInvalidCredentials
	default:
		return Account{}, nil, errInvalidLogin
	}
	r, e := f.auth(ctx, origin, path, body, "")
	if e != nil {
		return Account{}, nil, e
	}
	if r.status != http.StatusOK {
		return Account{}, nil, signInFailure(r, rejected)
	}
	var answer struct {
		TwoFactorRedirect bool `json:"twoFactorRedirect"`
	}
	if json.Unmarshal(r.body, &answer) == nil && answer.TwoFactorRedirect {
		now := time.Now()
		cookies := challengeCookies(r.header, now)
		if len(cookies) == 0 {
			return Account{}, nil, errInvalidLoginResponse
		}
		return Account{}, &Challenge{site: site, origin: origin, identifier: identifier, cookies: cookies, expires: now.Add(challengeTTL)}, nil
	}
	a, e := f.session(ctx, origin, identifier, site, r)
	return a, nil, e
}

// VerifyTwoFactor completes the sign-in held at its two-factor step with an authenticator's
// code, returning the account and the sign-in's intent (Store.BeginLogin).
func (f Fetcher) VerifyTwoFactor(ctx context.Context, store *Store, origin, code string) (Account, string, error) {
	if !validOrigin(origin) {
		return Account{}, "", errors.New("invalid_origin")
	}
	c, intent, e := store.challenge(origin)
	if e != nil {
		return Account{}, "", e
	}
	if code = strings.TrimSpace(code); len(code) != 6 || strings.Trim(code, "0123456789") != "" {
		return Account{}, "", errInvalidTwoFactorCode
	}
	f = f.withEgress()
	f.header = clientHeader()
	pairs := make([]string, 0, len(c.cookies))
	for _, v := range c.cookies {
		pairs = append(pairs, v[0]+"="+v[1])
	}
	r, e := f.auth(ctx, c.origin, "/api/auth/two-factor/verify-totp", map[string]string{"code": code}, strings.Join(pairs, "; "))
	if e != nil {
		return Account{}, "", e
	}
	if r.status != http.StatusOK {
		e = signInFailure(r, errInvalidTwoFactorCode)
		if errors.Is(e, errTwoFactorExpired) {
			store.dropChallenge(c.origin)
		}
		return Account{}, "", e
	}
	store.dropChallenge(c.origin)
	a, e := f.session(ctx, c.origin, c.identifier, c.site, r)
	return a, intent, e
}

// auth posts to Better Auth, which checks the Origin of a request carrying cookies.
func (f Fetcher) auth(ctx context.Context, origin, path string, body any, cookies string) (response, error) {
	payload, _ := json.Marshal(body)
	header := f.header.Clone()
	if header == nil {
		header = http.Header{}
	}
	header.Set("Origin", origin)
	if cookies != "" {
		header.Set("Cookie", cookies)
	}
	f.header = header
	return f.request(ctx, http.MethodPost, origin+path, payload, "", "", true, 128<<10)
}

// signInFailure reads a refused sign-in step; rejected is what a 401 or refused input means
// for the step.
func signInFailure(r response, rejected error) error {
	var v struct{ Code string }
	_ = json.Unmarshal(r.body, &v)
	if r.status == http.StatusTooManyRequests {
		return errRateLimited
	}
	switch v.Code {
	case "EMAIL_NOT_VERIFIED":
		return errEmailUnverified
	case "INVALID_OTP", "OTP_EXPIRED", "TOO_MANY_ATTEMPTS":
		return errInvalidEmailCode
	case "INVALID_CODE", "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
		return errInvalidTwoFactorCode
	case "INVALID_TWO_FACTOR_COOKIE":
		return errTwoFactorExpired
	case "MISSING_RESPONSE", "VERIFICATION_FAILED":
		return errCaptchaRequired
	case "EMAIL_PASSWORD_DISABLED":
		return errSignInUnsupported
	case "INVALID_EMAIL_OR_PASSWORD", "INVALID_USERNAME_OR_PASSWORD", "INVALID_EMAIL", "INVALID_USERNAME",
		"USERNAME_TOO_SHORT", "USERNAME_TOO_LONG", "PASSWORD_TOO_LONG", "USER_NOT_FOUND", "VALIDATION_ERROR":
		return rejected
	}
	switch {
	case r.status == http.StatusUnauthorized:
		return rejected
	case r.status == http.StatusForbidden && (v.Code == "" || v.Code == "FORBIDDEN"):
		return errAccountRevoked
	case r.status == http.StatusNotFound:
		return errSignInUnsupported
	}
	return statusErr(r)
}

// challengeCookies are the cookies a sign-in answer sets, less those it deletes.
func challengeCookies(h http.Header, now time.Time) [][2]string {
	var out [][2]string
	for _, c := range (&http.Response{Header: h}).Cookies() {
		out = slices.DeleteFunc(out, func(v [2]string) bool { return v[0] == c.Name })
		if c.MaxAge >= 0 && (c.Expires.IsZero() || c.Expires.After(now)) && cookieText(c.Name) && cookieText(c.Value) {
			out = append(out, [2]string{c.Name, c.Value})
		}
	}
	return out
}

func cookieText(s string) bool {
	return s != "" && len(s) <= 4096 && strings.IndexFunc(s, func(r rune) bool {
		return r <= ' ' || r >= 0x7f || r == ';' || r == ',' || r == '"' || r == '\\'
	}) < 0
}

type apiUser struct {
	ID              string `json:"id"`
	Email           string `json:"email"`
	Name            string `json:"name"`
	Username        string `json:"username"`
	DisplayUsername string `json:"displayUsername"`
}

// display is what the router calls the account: its email, or when that is a placeholder
// (a phone sign-up's ends in ".invalid") its user name or name; else what was typed.
func (u apiUser) display(identifier string) string {
	name := u.Email
	if name == "" || strings.HasSuffix(name, ".invalid") {
		name = first(u.DisplayUsername, u.Username, u.Name, u.Email)
	}
	for _, s := range []string{name, identifier} {
		if accountName(s) {
			return s
		}
	}
	return ""
}

func (f Fetcher) me(ctx context.Context, origin, token string) (apiUser, error) {
	r, e := f.request(ctx, http.MethodGet, origin+"/api/v1/app/me", nil, token, subscriptionHeader(platformUserAgent), true, 128<<10)
	if e == nil {
		e = statusErr(r)
	}
	if e != nil {
		return apiUser{}, e
	}
	var u apiUser
	if json.Unmarshal(r.body, &u) != nil {
		return apiUser{}, errInvalidLoginResponse
	}
	return u, nil
}

// session reads a signed-in answer: its bearer token, the user (or GET /me when the answer has
// none, as a two-factor one may) and the account's plans.
func (f Fetcher) session(ctx context.Context, origin, identifier string, site Site, r response) (Account, error) {
	var answer struct {
		User *apiUser `json:"user"`
	}
	if json.Unmarshal(r.body, &answer) != nil {
		return Account{}, errInvalidLoginResponse
	}
	// Only the signed token passes as a bearer; the one in the body never does.
	token := r.header.Get("Set-Auth-Token")
	if token == "" || len(token) > 8192 || strings.ContainsAny(token, "\r\n\x00") {
		return Account{}, errInvalidLoginToken
	}
	user := answer.User
	if user == nil {
		u, e := f.me(ctx, origin, token)
		if errors.Is(e, ErrLoginRequired) {
			return Account{}, errInvalidLoginToken
		}
		if e != nil {
			return Account{}, e
		}
		user = &u
	}
	if !safeLabel(user.ID) {
		return Account{}, errInvalidLoginResponse
	}
	plans, e := f.ownedPlans(ctx, origin, token, user.ID)
	if errors.Is(e, ErrLoginRequired) {
		return Account{}, errInvalidLoginToken
	}
	if e != nil {
		return Account{}, e
	}
	return Account{Site: site, Plans: plans, origin: origin, userID: user.ID, token: token, name: user.display(identifier)}, nil
}

// AutoRenew turns a plan's automatic renewal on or off and keeps the plan billing answers.
func (f Fetcher) AutoRenew(ctx context.Context, store *Store, id string, on bool) (Plan, error) {
	src, e := store.platformSource(id)
	if e != nil {
		return Plan{}, e
	}
	f = f.withEgress()
	f.header = clientHeader()
	payload, _ := json.Marshal(map[string]bool{"autoRenew": on})
	endpoint := fmt.Sprintf("%s/api/v1/app/billing/subscriptions/%d", strings.TrimRight(src.Origin, "/"), src.PlanID)
	r, e := f.request(ctx, http.MethodPatch, endpoint, payload, src.Token, subscriptionHeader(platformUserAgent), true, 128<<10)
	if e == nil {
		e = statusErr(r)
	}
	if e != nil {
		return Plan{}, store.accountFailure(id, src, e)
	}
	var answer billingPlan
	if json.Unmarshal(r.body, &answer) != nil || !answer.valid(src.UserID) || answer.ID != src.PlanID {
		return Plan{}, errors.New("invalid_plan_detail")
	}
	p := answer.plan()
	return p, store.keepPlan(id, p)
}

// RefreshAccount reads the plans of the account a source belongs to and applies them
// (Store.updateAccount).
func (f Fetcher) RefreshAccount(ctx context.Context, store *Store, id string) (Account, []string, error) {
	src, e := store.platformSource(id)
	if e != nil {
		return Account{}, nil, e
	}
	f = f.withEgress()
	f.header = clientHeader()
	site, e := f.Site(ctx, src.Origin)
	if e != nil {
		return Account{}, nil, e
	}
	origin := strings.TrimRight(src.Origin, "/")
	plans, e := f.ownedPlans(ctx, origin, src.Token, src.UserID)
	if e != nil {
		return Account{}, nil, store.accountFailure(id, src, e)
	}
	name := src.Account
	if name == "" {
		// The account was signed in to before its name was kept.
		if u, err := f.me(ctx, origin, src.Token); err == nil && u.ID == src.UserID {
			name = u.display("")
		}
	}
	a := Account{Site: site, Plans: plans, origin: src.Origin, userID: src.UserID, token: src.Token, name: name}
	changed, e := store.updateAccount(a)
	return a, changed, e
}

func (s *Store) platformSource(id string) (*Source, error) {
	r, e := s.read(id)
	switch {
	case e != nil:
		return nil, e
	case r.Revoked:
		return nil, ErrRevoked
	case r.Config == nil || r.Config.Kind != "platform":
		return nil, errPlatformSourceRequired
	case r.LoginRequired || r.Config.Token == "":
		return nil, ErrLoginRequired
	}
	return r.Config, nil
}

// accountFailure applies what an account's refused token means to all of its sources.
func (s *Store) accountFailure(id string, src *Source, err error) error {
	switch {
	case errors.Is(err, ErrLoginRequired):
		if e := s.loginExpired(src); e != nil {
			return e
		}
	case errors.Is(err, errAccountRevoked):
		ids, e := s.withdraw(id, func(r *record) error {
			if r.Config == nil || r.Config.Token != src.Token {
				return ErrSuperseded
			}
			return nil
		})
		if e != nil {
			return e
		}
		return &AccountWithdrawal{Sources: ids}
	}
	return err
}

// loginExpired asks to sign in again on every source of the account that holds the token.
func (s *Store) loginExpired(account *Source) error {
	list, e := s.List()
	if e != nil {
		return e
	}
	for _, st := range list {
		if st.Kind != "platform" || st.Origin != account.Origin {
			continue
		}
		e = s.update(st.Source, func(r *record) error {
			if r.Revoked || r.Config == nil || r.Config.UserID != account.UserID || r.Config.Token != account.Token {
				return errUnchanged
			}
			r.Generation++
			r.LoginRequired = true
			r.Config.Token = ""
			return nil
		})
		if e != nil {
			return e
		}
	}
	return nil
}

func (s *Store) keepPlan(id string, p Plan) error {
	return s.update(id, func(r *record) error {
		before := digest(r.Plan)
		if !r.Revoked {
			r.notePlan(&p)
		}
		if digest(r.Plan) == before {
			return errUnchanged
		}
		return nil
	})
}

// updateAccount applies the plans billing lists for an account, read with the token its sources
// hold: a plan new to the router becomes a source as at sign-in, one gone or disabled is
// withdrawn, and the others show the plan as read. A plan whose source was removed stays
// removed until the next sign-in.
func (s *Store) updateAccount(a Account) ([]string, error) {
	lock, e := s.lockAccounts()
	if e != nil {
		return nil, e
	}
	defer unlock(lock)
	if _, e = os.Stat(s.accountPath(&Source{Origin: a.origin, UserID: a.userID})); e == nil {
		return nil, ErrRevoked
	} else if !errors.Is(e, os.ErrNotExist) {
		return nil, e
	}
	listed := map[string]bool{}
	for _, p := range a.Plans {
		listed[a.Source(p).ID] = true
	}
	list, e := s.List()
	if e != nil {
		return nil, e
	}
	held := false
	var gone []string
	for _, st := range list {
		if st.Kind != "platform" || st.Origin != a.origin {
			continue
		}
		r, e := s.read(st.Source)
		if e != nil {
			return nil, e
		}
		if r.Revoked || r.Config == nil || r.Config.UserID != a.userID {
			continue
		}
		held = held || r.Config.Token == a.token
		if !listed[st.Source] {
			gone = append(gone, st.Source)
		}
	}
	// A sign-in since replaced the token, or a refused request dropped it.
	if !held {
		return nil, ErrSuperseded
	}
	var changed []string
	for _, id := range gone {
		if e = s.Revoke(id); e != nil {
			return changed, e
		}
		changed = append(changed, id)
	}
	for _, p := range a.Plans {
		src := a.Source(p)
		r, e := s.read(src.ID)
		missing := errors.Is(e, os.ErrNotExist)
		if e != nil && !missing {
			return changed, e
		}
		switch {
		case p.Status == "disabled":
			if missing || r.Revoked {
				continue
			}
			e = s.Revoke(src.ID)
		case missing:
			e = s.configure(src, true)
		case r.Revoked:
			continue
		default:
			e = s.update(src.ID, func(r *record) error {
				if r.Revoked || r.Config == nil {
					return errUnchanged
				}
				before := digest([]any{r.Plan, r.Config.Account})
				r.notePlan(&p)
				if a.name != "" {
					r.Config.Account = a.name
				}
				if digest([]any{r.Plan, r.Config.Account}) == before {
					return errUnchanged
				}
				return nil
			})
			if e != nil {
				return changed, e
			}
			continue
		}
		if e != nil {
			return changed, e
		}
		changed = append(changed, src.ID)
	}
	return changed, nil
}

// challengeFile keeps a two-factor step's secret cookies, readable by root alone, until the code
// is verified or the step expires.
type challengeFile struct {
	Intent     string      `json:"intent"`
	Origin     string      `json:"origin"`
	Identifier string      `json:"identifier"`
	Site       Site        `json:"site"`
	Cookies    [][2]string `json:"cookies"`
	Expires    int64       `json:"expires"`
}

func (s *Store) challengePath(origin string) string {
	return filepath.Join(s.dir, "challenge-"+digest(strings.TrimRight(origin, "/")))
}

// HoldChallenge keeps the two-factor step of the sign-in begun with intent.
func (s *Store) HoldChallenge(intent string, c *Challenge) error {
	lock, e := s.lockAccounts()
	if e != nil {
		return e
	}
	defer unlock(lock)
	raw, e := os.ReadFile(s.loginPath(c.origin))
	if e != nil || intent == "" || string(raw) != intent {
		return ErrSuperseded
	}
	data, e := json.Marshal(challengeFile{intent, c.origin, c.identifier, c.site, c.cookies, c.expires.Unix()})
	if e != nil {
		return e
	}
	return atomicfile.WriteFile(s.challengePath(c.origin), data, 0600, ".snapshot-*")
}

func (s *Store) challenge(origin string) (*Challenge, string, error) {
	origin = strings.TrimRight(origin, "/")
	raw, e := os.ReadFile(s.challengePath(origin))
	if errors.Is(e, os.ErrNotExist) {
		return nil, "", errTwoFactorExpired
	}
	if e != nil {
		return nil, "", e
	}
	var v challengeFile
	if len(raw) > 64<<10 || json.Unmarshal(raw, &v) != nil || v.Origin != origin || v.Intent == "" || len(v.Cookies) == 0 ||
		slices.ContainsFunc(v.Cookies, func(c [2]string) bool { return !cookieText(c[0]) || !cookieText(c[1]) }) ||
		!time.Now().Before(time.Unix(v.Expires, 0)) {
		s.dropChallenge(origin)
		return nil, "", errTwoFactorExpired
	}
	return &Challenge{site: v.Site, origin: v.Origin, identifier: v.Identifier, cookies: v.Cookies, expires: time.Unix(v.Expires, 0)}, v.Intent, nil
}

func (s *Store) dropChallenge(origin string) { _ = os.Remove(s.challengePath(origin)) }
