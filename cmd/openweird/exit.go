package main

import (
	"bytes"
	"context"
	"io"
	"maps"
	"net/http"
	"os/exec"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/router"
	"github.com/openweir/openwrt/internal/subscription"
)

const (
	exitTimeout = 8 * time.Second
	exitTTL     = 2 * time.Minute
	exitRetry   = time.Minute
	// cityTimeout bounds a request to ip-api.com, and maxCities its answer.
	cityTimeout = 3 * time.Second
	maxCities   = 64 << 10
)

// The router's own traffic is not always captured, so a lookup while the core runs goes through
// it explicitly.
var (
	exitClient = func() *http.Client {
		tr := http.DefaultTransport.(*http.Transport).Clone()
		tr.Proxy = nil
		tr.DisableKeepAlives = true
		return &http.Client{Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}}
	}()
	throughCore = subscription.ThroughCore
)

// lookupExit finds where the household's traffic leaves. While the core runs, Cloudflare's trace
// through it (exitplace.NodeTraces), with the city the router learned of that address; otherwise
// the race over Cloudflare's addresses (exitplace.LocalTraces), and alongside it ip-api.com's
// city of the router's own address.
func lookupExit(ctx context.Context, proxy bool) (router.Exit, bool) {
	if proxy {
		e, ok := traces(ctx, throughCore(*exitClient), exitplace.NodeTraces[:], probeTimeout(router.ReadLatency(ctx)), nil)
		if !ok {
			return router.Exit{}, false
		}
		out := router.Exit{IP: e.IP, Country: e.Country, Via: "proxy"}
		if p, ok := exitplace.Default.Read().Places[e.IP]; ok && p.Country == e.Country {
			out.City = p.City
		}
		return out, true
	}
	cityCtx, stop := context.WithCancel(ctx)
	defer stop()
	var city exitplace.City
	var named bool
	done := make(chan struct{})
	go func() {
		defer close(done)
		city, named = localCity(cityCtx, exitClient, pagesLang(cityCtx))
	}()
	e, ok := localTrace(ctx, exitClient)
	if !ok {
		stop()
		<-done
		return router.Exit{}, false
	}
	<-done
	out := router.Exit{IP: e.IP, Country: e.Country, Via: "direct"}
	if named && city.Country == e.Country {
		out.City = city.City
	}
	return out, true
}

// send makes one request with c, within timeout (none when 0), its answer cut at limit bytes.
func send(ctx context.Context, c *http.Client, method, url string, body []byte, timeout time.Duration, limit int64) (int, http.Header, []byte, bool) {
	if timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, timeout)
		defer cancel()
	}
	var payload io.Reader
	if body != nil {
		payload = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, payload)
	if err != nil {
		return 0, nil, nil, false
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.Do(req)
	if err != nil {
		return 0, nil, nil, false
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, limit))
	if err != nil {
		return 0, nil, nil, false
	}
	return res.StatusCode, res.Header, data, true
}

// traces asks the trace addresses in turn, each within timeout, until one gives an exit that
// accept takes (any valid trace without accept).
func traces(ctx context.Context, c *http.Client, urls []string, timeout time.Duration, accept func(exitplace.Exit) bool) (exitplace.Exit, bool) {
	for _, u := range urls {
		status, _, body, ok := send(ctx, c, http.MethodGet, u, nil, timeout, exitplace.MaxTrace)
		if !ok {
			continue
		}
		if e, ok := exitplace.ParseTrace(status, body); ok && (accept == nil || accept(e)) {
			return e, true
		}
	}
	return exitplace.Exit{}, false
}

// localTrace races Cloudflare's addresses for the router's own: it starts the first, then the
// next every exitplace.Stagger, or at once when one fails, until a valid answer comes; that one
// wins and the others stop.
func localTrace(ctx context.Context, c *http.Client) (exitplace.Exit, bool) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	type result struct {
		exit exitplace.Exit
		ok   bool
	}
	urls := exitplace.LocalTraces
	results := make(chan result, len(urls))
	next := time.NewTimer(0)
	defer next.Stop()
	started, running := 0, 0
	for {
		select {
		case <-ctx.Done():
			return exitplace.Exit{}, false
		case r := <-results:
			running--
			switch {
			case r.ok:
				return r.exit, true
			case started < len(urls):
				next.Reset(0)
			case running == 0:
				return exitplace.Exit{}, false
			}
		case <-next.C:
			if started == len(urls) {
				continue
			}
			u := urls[started]
			started++
			running++
			go func() {
				status, _, body, ok := send(ctx, c, http.MethodGet, u, nil, 0, exitplace.MaxTrace)
				e, valid := exitplace.ParseTrace(status, body)
				results <- result{e, ok && valid}
			}()
			if started < len(urls) {
				next.Reset(exitplace.Stagger)
			}
		}
	}
}

// localQuiet is until when ip-api.com gets no request for the router's own city.
var localQuiet struct {
	sync.Mutex
	until time.Time
}

// localCity asks ip-api.com, directly, for the city of the router's own address.
func localCity(ctx context.Context, c *http.Client, lang string) (exitplace.City, bool) {
	localQuiet.Lock()
	quiet := time.Now().Before(localQuiet.until)
	localQuiet.Unlock()
	if quiet {
		return exitplace.City{}, false
	}
	status, header, body, ok := send(ctx, c, http.MethodGet, exitplace.LocalCityURL(lang), nil, cityTimeout, maxCities)
	if !ok {
		return exitplace.City{}, false
	}
	if wait := exitplace.Wait(status, header); wait > 0 {
		localQuiet.Lock()
		localQuiet.until = time.Now().Add(wait)
		localQuiet.Unlock()
	}
	if status != http.StatusOK {
		return exitplace.City{}, false
	}
	return exitplace.ParseCity(body)
}

// pagesLang is the language ip-api.com names cities in: the pages', as they last said, else
// LuCI's.
func pagesLang(ctx context.Context) string {
	if lang := exitplace.Default.Read().Lang; lang != "" {
		return lang
	}
	b, _ := exec.CommandContext(ctx, "uci", "-q", "get", "luci.main.lang").Output()
	tag := strings.TrimSpace(string(b))
	if tag == "auto" {
		tag = ""
	}
	return exitplace.Lang(tag)
}

// probeTimeout is how long a request through a node may take: the latency tests' timeout.
func probeTimeout(l router.LatencySettings) time.Duration {
	if l.Timeout < 1 {
		l.Timeout = router.DefaultLatency().Timeout
	}
	return time.Duration(l.Timeout) * time.Second
}

// exitKey is the connection state an exit was looked up in. While the core runs it includes the
// saved and applied revisions and the members the core confirmed; automatic groups switch inside
// the core unseen, which the TTL covers.
type exitKey struct {
	phase             string
	since             int64
	revision, applied uint64
	members           string
}

func exitState(st router.Status, m *router.Manager) exitKey {
	k := exitKey{phase: st.Phase, since: st.RunningSince}
	if st.Phase != "running" {
		return k
	}
	k.revision, k.applied = st.Intent.Revision, st.Applied
	groups := m.GroupState(st.Intent.Scope())
	var members strings.Builder
	size := 0
	for id, g := range groups {
		size += len(id) + len(g.Applied) + 2
	}
	members.Grow(size)
	for _, id := range slices.Sorted(maps.Keys(groups)) {
		members.WriteString(id)
		members.WriteByte(0)
		members.WriteString(groups[id].Applied)
		members.WriteByte(0)
	}
	k.members = members.String()
	return k
}

// exitCache keeps the last exit lookup of one connection state. Reading never waits: a missing
// or stale value starts a lookup in the background, one at a time. Without lookup it stays empty.
type exitCache struct {
	lookup func(context.Context, bool) (router.Exit, bool)

	mu      sync.Mutex
	key     exitKey
	exit    *router.Exit
	started time.Time // of the last lookup for key
	busy    bool
	gen     uint64
	cancel  context.CancelFunc
}

func (c *exitCache) read(ctx context.Context, k exitKey, now time.Time) *router.Exit {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.lookup == nil {
		return nil
	}
	if k != c.key {
		if c.cancel != nil {
			c.cancel()
		}
		c.key, c.exit, c.started = k, nil, time.Time{}
		c.gen++
	}
	wait := exitTTL
	if c.exit == nil {
		wait = exitRetry
	}
	if !c.busy && (c.started.IsZero() || now.Sub(c.started) >= wait) {
		lookup, cancel := context.WithTimeout(ctx, exitTimeout)
		c.busy, c.started, c.cancel = true, now, cancel
		go c.run(lookup, cancel, k.phase == "running", c.gen)
	}
	if c.exit == nil {
		return nil
	}
	e := *c.exit
	return &e
}

func (c *exitCache) run(ctx context.Context, cancel context.CancelFunc, proxy bool, gen uint64) {
	defer cancel()
	e, ok := c.lookup(ctx, proxy)
	c.mu.Lock()
	defer c.mu.Unlock()
	c.busy = false
	if gen != c.gen {
		return
	}
	c.exit = nil
	if ok {
		c.exit = &e
	}
}
