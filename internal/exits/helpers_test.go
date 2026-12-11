package exits

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"
)

// redirect sends every request to a loopback server and remembers where it was meant to go,
// so no test reaches Cloudflare or VPN Gate.
type redirect struct {
	target *httptest.Server
	mu     sync.Mutex
	asked  []string
}

func (r *redirect) RoundTrip(request *http.Request) (*http.Response, error) {
	r.mu.Lock()
	r.asked = append(r.asked, request.Method+" "+request.URL.String())
	r.mu.Unlock()
	target, _ := url.Parse(r.target.URL)
	out := request.Clone(request.Context())
	out.URL.Scheme, out.URL.Host, out.Host = target.Scheme, target.Host, ""
	return r.target.Client().Transport.RoundTrip(out)
}

func (r *redirect) requests() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.asked...)
}

func loopback(t *testing.T, handler http.Handler) (*http.Client, *redirect) {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	r := &redirect{target: server}
	return &http.Client{Transport: r}, r
}

type refusing struct{}

func (refusing) RoundTrip(*http.Request) (*http.Response, error) {
	return nil, errors.New("connect: connection refused")
}
