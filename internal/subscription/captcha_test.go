package subscription

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

func TestCaptchaPolicyAndProtectedRequests(t *testing.T) {
	const proof = "short-lived-proof"
	var routes []string
	host := platformHost(t, map[string]http.HandlerFunc{
		"GET /api/v1/app/auth-settings/providers": func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprint(w, `[{"type":"email_password"},{"type":"email_otp"}]`)
		},
		"GET /api/v1/app/captcha": func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprint(w, `{"scenes":["send_code","sign_in"],"presentation":"widget"}`)
		},
		"POST /api/v1/captcha/redeem": func(w http.ResponseWriter, r *http.Request) {
			data := body(t, r)
			if r.Header.Get("X-Captcha-Response") != "" || r.Header.Get("Authorization") != "" || len(data) != 2 || data["token"] != "challenge" {
				t.Error("unexpected redeem request")
			}
			routes = append(routes, "redeem")
			json.NewEncoder(w).Encode(map[string]any{"captchaToken": proof, "expiresAt": time.Now().Add(time.Minute)})
		},
		"POST /api/auth/email-otp/send-verification-otp": func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("X-Captcha-Response") != proof {
				t.Error("missing send proof")
			}
			routes = append(routes, "send")
			fmt.Fprint(w, "{}")
		},
		"POST /api/auth/sign-in/email": func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("X-Captcha-Response") != proof {
				t.Error("missing sign-in proof")
			}
			routes = append(routes, "password")
			answer(w, 401, "{}")
		},
		"POST /api/auth/sign-in/email-otp": func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("X-Captcha-Response") != "" {
				t.Error("proof sent with code")
			}
			routes = append(routes, "code")
			answer(w, 401, "{}")
		},
	})
	f := Fetcher{Client: host.Client()}
	m, e := f.Methods(t.Context(), host.URL)
	if e != nil || m.Captcha != (CaptchaPolicy{SignIn: true, SendCode: true, Widget: true}) {
		t.Fatal(m, e)
	}
	s := &CaptchaSolution{Token: "challenge", Nonces: strings.Fields(strings.Repeat("1 ", 32))}
	const email = "member@example.com"
	if e = f.SendCodeWithCaptcha(t.Context(), host.URL, email, s); e != nil {
		t.Fatal(e)
	}
	if _, _, e = f.SignIn(t.Context(), host.URL, Credentials{Identifier: email, Password: "fixture", Captcha: s}); e != errInvalidCredentials {
		t.Fatal(e)
	}
	if _, _, e = f.SignIn(t.Context(), host.URL, Credentials{Identifier: email, Code: "123456", Captcha: s}); e != errInvalidEmailCode {
		t.Fatal(e)
	}
	if strings.Join(routes, ",") != "redeem,send,redeem,password,code" {
		t.Fatal(routes)
	}
}

func TestCaptchaFileAndCache(t *testing.T) {
	expires := time.Now().Add(time.Minute).Truncate(time.Millisecond)
	payload := fmt.Sprintf(`{"seed":"AAECAwQFBgcICQoLDA0ODw","count":32,"bits":14,"exp":%d}`, expires.UnixMilli())
	token := base64.RawURLEncoding.EncodeToString([]byte(payload)) + ".signature"
	var file []byte
	if name := os.Getenv("OPENWEIR_TEST_WASM"); name != "" {
		bytes, err := os.ReadFile(name)
		if err != nil || len(bytes) == 0 {
			t.Fatal("invalid test file", err)
		}
		file = bytes
	}
	host := platformHost(t, map[string]http.HandlerFunc{
		"GET /api/v1/captcha/client.json": func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprintf(w, `{"version":1,"wasmSha256":%q}`, solverV1)
		},
		"GET /api/v1/captcha/pow.wasm": func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Query().Get("v") != solverV1 {
				t.Error("unversioned file")
			}
			w.Write(file)
		},
		"POST /api/v1/captcha/challenge": func(w http.ResponseWriter, r *http.Request) {
			json.NewEncoder(w).Encode(CaptchaChallenge{Token: token, Algorithm: "sha256", Count: 32, Bits: 14, ExpiresAt: expires})
		},
	})
	f := Fetcher{Client: host.Client()}
	job, e := f.Captcha(t.Context(), host.URL, false)
	if len(file) == 0 {
		if e != errCaptchaRequired {
			t.Error("corrupt solver accepted")
		}
	} else if e != nil || len(job.Solver) != len(file) || job.Challenge.Token != token {
		t.Fatal("official file rejected", e)
	}
	job, e = f.Captcha(t.Context(), host.URL, true)
	if e != nil || job.Solver != nil || job.Challenge.Token != token {
		t.Fatal("cached solver failed", e)
	}
}

func TestPolicyAndManifestAreRequired(t *testing.T) {
	for _, response := range []string{"", "{}", `{"scenes":null,"presentation":"widget"}`, `{"scenes":["sign_in"]}`, `{"scenes":[],"presentation":"future"}`} {
		reject := func(w http.ResponseWriter, r *http.Request) {
			if response == "" {
				http.NotFound(w, r)
				return
			}
			fmt.Fprint(w, response)
		}
		host := platformHost(t, map[string]http.HandlerFunc{
			"GET /api/v1/app/auth-settings/providers": func(w http.ResponseWriter, r *http.Request) {
				fmt.Fprint(w, `[{"type":"email_password"}]`)
			},
			"GET /api/v1/app/captcha":         reject,
			"GET /api/v1/captcha/client.json": reject,
		})
		f := Fetcher{Client: host.Client()}
		if _, err := f.Methods(t.Context(), host.URL); err == nil {
			t.Error("missing or invalid verification policy accepted")
		}
		for _, cached := range []bool{false, true} {
			if _, err := f.Captcha(t.Context(), host.URL, cached); err != errCaptchaRequired {
				t.Errorf("invalid manifest with cached=%t: %v", cached, err)
			}
		}
	}
}
