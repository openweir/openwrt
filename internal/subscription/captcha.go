package subscription

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

// A custom provider cannot authorize its own executable. Match the official
// v1 module before sending it to the LuCI browser worker.
const solverV1 = "44ee0036c1a20317a43942a2605f078bf9d065eb9e5ba25bfc256d4e2103d72c"

type CaptchaPolicy struct {
	SignIn   bool `json:"sign_in"`
	SendCode bool `json:"send_code"`
	Widget   bool `json:"widget"`
}

func (f Fetcher) captchaPolicy(ctx context.Context, origin string) (CaptchaPolicy, error) {
	r, err := f.request(ctx, http.MethodGet, origin+"/api/v1/app/captcha", nil, "", "", true, 16<<10)
	if err != nil {
		return CaptchaPolicy{}, err
	}
	if err = statusErr(r); err != nil {
		return CaptchaPolicy{}, err
	}
	var config struct {
		Scenes       []string
		Presentation string
	}
	if json.Unmarshal(r.body, &config) != nil || config.Scenes == nil || (config.Presentation != "invisible" && config.Presentation != "widget") {
		return CaptchaPolicy{}, errInvalidSignInMethods
	}
	return CaptchaPolicy{SignIn: slices.Contains(config.Scenes, "sign_in"), SendCode: slices.Contains(config.Scenes, "send_code"), Widget: config.Presentation == "widget"}, nil
}

type CaptchaChallenge struct {
	Token     string    `json:"token"`
	Algorithm string    `json:"algorithm"`
	Count     int       `json:"count"`
	Bits      int       `json:"bits"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// The challenge and module travel together only on a cold cache. The browser
// worker runs on the user's device, outside the router's forwarding path.
type CaptchaJob struct {
	Challenge CaptchaChallenge `json:"challenge"`
	Solver    []byte           `json:"solver,omitempty"`
}

func (f Fetcher) Captcha(ctx context.Context, origin string, cached bool) (CaptchaJob, error) {
	if !validOrigin(origin) {
		return CaptchaJob{}, errInvalidLogin
	}
	origin = strings.TrimRight(origin, "/")
	f = f.withEgress()
	f.header = clientHeader()
	var result CaptchaJob
	// Revalidate the manifest on this origin even when LuCI has the pinned module.
	r, err := f.request(ctx, http.MethodGet, origin+"/api/v1/captcha/client.json", nil, "", "", true, 4096)
	if err != nil {
		return CaptchaJob{}, err
	}
	var manifest struct {
		Version    int
		WasmSHA256 string
	}
	if r.status != http.StatusOK || json.Unmarshal(r.body, &manifest) != nil || manifest.Version != 1 || manifest.WasmSHA256 != solverV1 {
		return CaptchaJob{}, errCaptchaRequired
	}
	if !cached {
		r, err = f.request(ctx, http.MethodGet, origin+"/api/v1/captcha/pow.wasm?v="+manifest.WasmSHA256, nil, "", "", true, 64<<10)
		if err != nil {
			return CaptchaJob{}, err
		}
		if r.status != http.StatusOK || fmt.Sprintf("%x", sha256.Sum256(r.body)) != solverV1 {
			return CaptchaJob{}, errCaptchaRequired
		}
		result.Solver = r.body
	}
	f.header.Set("Origin", origin)
	r, err = f.request(ctx, http.MethodPost, origin+"/api/v1/captcha/challenge", nil, "", "", true, 16<<10)
	if err != nil {
		return CaptchaJob{}, err
	}
	if r.status == http.StatusTooManyRequests {
		return CaptchaJob{}, errRateLimited
	}
	c := &result.Challenge
	if r.status != http.StatusOK || json.Unmarshal(r.body, c) != nil || c.Algorithm != "sha256" || c.Count != 32 || !slices.Contains([]int{14, 16, 18}, c.Bits) || !c.ExpiresAt.After(time.Now()) || !captchaToken(c.Token) {
		return CaptchaJob{}, errCaptchaRequired
	}
	first, second, ok := strings.Cut(c.Token, ".")
	payload, err := base64.RawURLEncoding.DecodeString(first)
	var data struct {
		Seed        string
		Count, Bits int
		Exp         int64
	}
	if !ok || second == "" || strings.Contains(second, ".") || err != nil || json.Unmarshal(payload, &data) != nil || data.Count != c.Count || data.Bits != c.Bits || data.Exp != c.ExpiresAt.UnixMilli() {
		return CaptchaJob{}, errCaptchaRequired
	}
	if seed, err := base64.RawURLEncoding.DecodeString(data.Seed); err != nil || len(seed) != 16 {
		return CaptchaJob{}, errCaptchaRequired
	}
	return result, nil
}

func captchaToken(token string) bool {
	return token != "" && len(token) <= 8192 && strings.IndexFunc(token, func(r rune) bool { return r < 33 || r > 126 }) < 0
}

type CaptchaSolution struct {
	Token  string   `json:"token"`
	Nonces []string `json:"nonces"`
}

// Keep the one-use proof out of LuCI, saved accounts and all later requests.
func (f Fetcher) protectedAuth(ctx context.Context, origin, path string, body any, solution *CaptchaSolution) (response, error) {
	if solution != nil {
		if len(solution.Nonces) != 32 || !captchaToken(solution.Token) {
			return response{}, errCaptchaRequired
		}
		for _, v := range solution.Nonces {
			if n, err := strconv.ParseUint(v, 10, 64); err != nil || strconv.FormatUint(n, 10) != v {
				return response{}, errCaptchaRequired
			}
		}
		r, err := f.auth(ctx, origin, "/api/v1/captcha/redeem", solution, "")
		if err != nil {
			return response{}, err
		}
		if r.status == http.StatusTooManyRequests {
			return response{}, errRateLimited
		}
		var answer struct {
			CaptchaToken string
			ExpiresAt    time.Time
		}
		if r.status != http.StatusOK || json.Unmarshal(r.body, &answer) != nil || !captchaToken(answer.CaptchaToken) || !answer.ExpiresAt.After(time.Now()) {
			return response{}, errCaptchaRequired
		}
		f.header = f.header.Clone()
		f.header.Set("X-Captcha-Response", answer.CaptchaToken)
	}
	return f.auth(ctx, origin, path, body, "")
}
