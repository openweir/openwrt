package main

import (
	"context"
	"maps"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/openweir/openwrt/internal/control"
	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/router"
	"github.com/openweir/openwrt/internal/subscription"
	"github.com/openweir/subconv/regions"
)

// warpExit stands for WARP among the nodes: it has no name to place it by, only where it leaves.
var warpExit = subscription.Node{ID: router.WARP, Protocol: "warp"}

// controlWait bounds a call to the core's controller made for a probe.
const controlWait = 5 * time.Second

// placer learns where nodes' traffic leaves (exitplace) through the core's probe listeners
// (control.ExitProbes): when a latency test finds an unplaced node, after a subscription update,
// and when the core loads or applies a choice. Nothing runs on a timer.
type placer struct {
	store *exitplace.Store
	// via sends do's requests through node by the listener of slot. It reports whether do did
	// and the requests went through node from start to end.
	via   func(ctx context.Context, slot control.ExitProbe, node string, do func(*http.Client) bool) bool
	slots chan control.ExitProbe
	// revision changes whenever what the pages show of nodes' exits changes.
	revision atomic.Uint64
	// wake looks for an update's pass to run, use at the nodes in use.
	wake, use chan struct{}

	mu      sync.Mutex
	flights map[string]*flight
	quiet   map[string]time.Time // until when ip-api.com gets no request of a kind
	tried   map[string]bool      // keys probed since the last subscription update
	pending bool                 // a subscription update waits for its pass
	tests   int                  // latency tests running
	moved   bool                 // a node changed region since the core was last refreshed
	beneath bool                 // what WARP connects through may have changed since it was last probed
}

// A flight is a probe running for a key, whose answer every trigger for the key takes.
type flight struct {
	done chan struct{}
	exit exitplace.Exit
	ok   bool
}

func newPlacer(store *exitplace.Store, via func(context.Context, control.ExitProbe, string, func(*http.Client) bool) bool) *placer {
	p := &placer{store: store, via: via, slots: make(chan control.ExitProbe, len(control.ExitProbes)),
		wake: make(chan struct{}, 1), use: make(chan struct{}, 1),
		flights: map[string]*flight{}, quiet: map[string]time.Time{}, tried: map[string]bool{}}
	for _, slot := range control.ExitProbes[:min(exitplace.Slots, len(control.ExitProbes))] {
		p.slots <- slot
	}
	p.revision.Store(uint64(time.Now().Unix()))
	return p
}

func kick(c chan struct{}) {
	select {
	case c <- struct{}{}:
	default:
	}
}

// probe learns a node's exit, one probe per key at a time: a probe of the key already running
// gives its answer instead. Only an exit whose country places the node is kept.
func (p *placer) probe(ctx context.Context, n subscription.Node, timeout time.Duration) (exitplace.Exit, bool) {
	key := exitplace.NodeKey(n)
	if n.ID == router.WARP {
		timeout = max(timeout, warpWait)
	}
	p.mu.Lock()
	p.tried[key] = true
	if f, ok := p.flights[key]; ok {
		p.mu.Unlock()
		select {
		case <-f.done:
			return f.exit, f.ok
		case <-ctx.Done():
			return exitplace.Exit{}, false
		}
	}
	f := &flight{done: make(chan struct{})}
	p.flights[key] = f
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		delete(p.flights, key)
		p.mu.Unlock()
		close(f.done)
	}()
	table := subscription.Regions()
	var e exitplace.Exit
	if !p.borrow(ctx, n.ID, func(c *http.Client) bool {
		var ok bool
		e, ok = traces(ctx, c, exitplace.NodeTraces[:], timeout, func(e exitplace.Exit) bool { return exitplace.Placeable(table, e.Country) })
		return ok
	}) {
		return exitplace.Exit{}, false
	}
	e.At = time.Now().Unix()
	p.keep(table, n, e)
	f.exit, f.ok = e, true
	return e, true
}

// borrow sends do's requests through an outbound of the core by a probe listener, once one is free.
func (p *placer) borrow(ctx context.Context, outbound string, do func(*http.Client) bool) bool {
	select {
	case slot := <-p.slots:
		defer func() { p.slots <- slot }()
		return p.via(ctx, slot, outbound, do)
	case <-ctx.Done():
		return false
	}
}

func (p *placer) keep(t *regions.Table, n subscription.Node, e exitplace.Exit) {
	var moved, shown bool
	p.store.Edit(func(c *exitplace.Cache) bool {
		var kept bool
		kept, moved, shown = c.Keep(t, exitplace.NodeKey(n), n.Name, e)
		return kept
	})
	if moved && n.ID != router.WARP { // no region group holds WARP
		p.mu.Lock()
		p.moved = true
		p.mu.Unlock()
	}
	if shown {
		p.revision.Add(1)
	}
}

// each probes the nodes, exitplace.Slots at a time.
func (p *placer) each(ctx context.Context, nodes []subscription.Node, timeout time.Duration) {
	queue := make(chan subscription.Node)
	var wg sync.WaitGroup
	for range min(exitplace.Slots, len(nodes)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for n := range queue {
				p.probe(ctx, n, timeout)
			}
		}()
	}
feed:
	for _, n := range nodes {
		select {
		case queue <- n:
		case <-ctx.Done():
			break feed
		}
	}
	close(queue)
	wg.Wait()
}

// ask sends ip-api.com one request of a kind through an outbound, unless an answer of the kind said to
// wait, and keeps the cities it names in lang. It reports whether another request of the kind
// may follow.
func (p *placer) ask(ctx context.Context, kind, outbound, method, u string, body []byte, lang string, parse func([]byte) []exitplace.City) bool {
	p.mu.Lock()
	quiet := time.Now().Before(p.quiet[kind])
	p.mu.Unlock()
	if quiet || ctx.Err() != nil {
		return false
	}
	var status int
	var header http.Header
	var data []byte
	var sent bool
	// The listener only reaches nodes and WARP: whichever carried the request, it did not go directly.
	p.borrow(ctx, outbound, func(c *http.Client) bool {
		status, header, data, sent = send(ctx, c, method, u, body, cityTimeout, maxCities)
		return sent
	})
	if !sent {
		return ctx.Err() == nil
	}
	if wait := exitplace.Wait(status, header); wait > 0 {
		p.mu.Lock()
		p.quiet[kind] = time.Now().Add(wait)
		p.mu.Unlock()
	}
	if status == http.StatusOK {
		if cities := parse(data); len(cities) > 0 {
			changed := false
			p.store.Edit(func(c *exitplace.Cache) bool {
				changed = c.Name(cities, lang, time.Now())
				return true
			})
			if changed {
				p.revision.Add(1)
			}
		}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return !time.Now().Before(p.quiet[kind])
}

func oneCity(body []byte) []exitplace.City {
	if c, ok := exitplace.ParseCity(body); ok {
		return []exitplace.City{c}
	}
	return nil
}

// arm has the next pass probe the nodes of an updated subscription, as soon as no latency test
// runs and the core does.
func (p *placer) arm() {
	p.mu.Lock()
	p.pending, p.tried = true, map[string]bool{}
	p.mu.Unlock()
	kick(p.wake)
}

// testing counts the latency tests running; the last to end lets a pass waiting for it run.
func (p *placer) testing(delta int) {
	p.mu.Lock()
	p.tests += delta
	idle := p.tests == 0
	p.mu.Unlock()
	if idle {
		kick(p.wake)
	}
}

// coreLoaded follows a start or reload of the core: the nodes in use may have changed, and a
// pass may have waited for the core.
func (p *placer) coreLoaded() {
	kick(p.wake)
	p.switched()
}

// switched follows a choice the core applied. It runs with the manager locked.
func (p *placer) switched() {
	p.mu.Lock()
	p.beneath = true
	p.mu.Unlock()
	kick(p.use)
}

// due lists the nodes in use to probe: those whose exits were not seen within exitplace.Recent, and
// WARP whenever what it connects through may have changed, as it leaves near that.
func (p *placer) due(nodes []subscription.Node, now time.Time) []subscription.Node {
	table, cache := subscription.Regions(), p.store.Read()
	seen := map[string]bool{}
	var out []subscription.Node
	for _, n := range nodes {
		key := exitplace.NodeKey(n)
		recent := cache.Seen(table, key, now, exitplace.Recent)
		if n.ID == router.WARP {
			p.mu.Lock()
			recent = recent && !p.beneath
			p.beneath = false
			p.mu.Unlock()
		}
		if !seen[key] && !recent {
			out = append(out, n)
		}
		seen[key] = true
	}
	return out
}

// through sends do's requests through node by a probe listener of the core: its selector holds
// node while they run, and a reload of the core that reset it voids them.
func (s *app) through(ctx context.Context, slot control.ExitProbe, node string, do func(*http.Client) bool) bool {
	if s.m.Status().Phase != "running" {
		return false
	}
	client := s.sys.Client()
	call, end := context.WithTimeout(ctx, controlWait)
	err := client.Select(call, slot.Group, node)
	end()
	if err != nil {
		return false
	}
	tr := &http.Transport{Proxy: http.ProxyURL(&url.URL{Scheme: "http", Host: net.JoinHostPort("127.0.0.1", strconv.Itoa(slot.Port))}), DisableKeepAlives: true}
	defer tr.CloseIdleConnections()
	c := &http.Client{Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if !do(c) {
		return false
	}
	call, end = context.WithTimeout(ctx, controlWait)
	now, err := client.Now(call, slot.Group)
	end()
	return err == nil && now == node
}

// settle writes what the router learned, and has the core place the nodes that changed region.
func (s *app) settle() {
	p := s.places
	_ = p.store.Save()
	p.mu.Lock()
	moved := p.moved
	p.moved = false
	p.mu.Unlock()
	if moved {
		s.m.Refresh("")
	}
}

// placeTested probes, right after its latency test answered, a node whose name places it
// nowhere and whose exit is not fresh.
func (s *app) placeTested(ctx context.Context, n subscription.Node, timeout time.Duration) {
	if s.places == nil || s.m.Status().Phase != "running" {
		return
	}
	if s.places.store.Read().Unplaced(subscription.Regions(), exitplace.NodeKey(n), n.Name, time.Now()) {
		s.places.probe(ctx, n, timeout)
	}
}

// passes runs the probes an update of a subscription calls for, once no latency test runs and
// the core does.
func (s *app) passes(ctx context.Context) {
	p := s.places
	for {
		select {
		case <-ctx.Done():
			return
		case <-p.wake:
		}
		running := s.m.Status().Phase == "running"
		p.mu.Lock()
		ready := p.pending && p.tests == 0 && running
		if ready {
			p.pending = false
		}
		p.mu.Unlock()
		if ready {
			s.updatePass(ctx)
			s.settle()
		}
	}
}

// updatePass probes the nodes whose names place them nowhere and whose exits are not fresh,
// leaving out those probed since the update and those whose latest latency test failed; then it
// names the cities of their exits.
func (s *app) updatePass(ctx context.Context) {
	st := s.m.Status()
	profile, err := router.LoadProfile(st.Intent, router.Sources())
	if err != nil {
		return
	}
	profile = selectableProfile(ctx, profile)
	settings := router.ReadLatency(ctx)
	tests, _ := s.tests.snapshot(profile, settings.Method)
	table, cache, now := subscription.Regions(), s.places.store.Read(), time.Now()
	s.places.mu.Lock()
	tried := maps.Clone(s.places.tried)
	s.places.mu.Unlock()
	seen := map[string]bool{}
	var queue []subscription.Node
	for _, n := range profile.Nodes {
		key := exitplace.NodeKey(n)
		if seen[key] {
			continue
		}
		seen[key] = true
		if r, ok := tests[n.ID]; tried[key] || ok && r.Latency == nil && r.Error != "" && r.Error != "not_applicable" {
			continue
		}
		if cache.Unplaced(table, key, n.Name, now) {
			queue = append(queue, n)
		}
	}
	s.places.each(ctx, queue, probeTimeout(settings))
	s.nameCities(ctx, profile)
}

// nameCities asks ip-api.com, through the node in use, for the cities of the profile's exits
// that have none in the pages' language, exitplace.BatchSize at a time.
func (s *app) nameCities(ctx context.Context, profile subscription.Profile) {
	lang := pagesLang(ctx)
	table, cache := subscription.Regions(), s.places.store.Read()
	seen := map[string]bool{}
	var ips []string
	for _, n := range profile.Nodes {
		e, ok := cache.Exits[exitplace.NodeKey(n)]
		if ok && !seen[e.IP] && exitplace.Placeable(table, e.Country) && cache.Unnamed(e.IP, lang) {
			seen[e.IP] = true
			ips = append(ips, e.IP)
		}
	}
	if len(ips) == 0 {
		return
	}
	nodes := s.inUse(ctx)
	if len(nodes) == 0 {
		return
	}
	for chunk := range slices.Chunk(ips, exitplace.BatchSize) {
		if !s.places.ask(ctx, "batch", nodes[0].ID, http.MethodPost, exitplace.BatchURL(lang), exitplace.BatchBody(chunk), lang, exitplace.ParseBatch) {
			return
		}
	}
}

// inUse lists the nodes in use, WARP among them while a group is on it, the route of everything
// the rules leave first: in global mode the one GLOBAL resolves to, otherwise every selector's.
func (s *app) inUse(ctx context.Context) []subscription.Node {
	st := s.m.Status()
	if st.Phase != "running" {
		return nil
	}
	profile, err := router.LoadProfile(st.Intent, router.Sources())
	if err != nil {
		return nil
	}
	nodes := map[string]subscription.Node{}
	for _, n := range profile.Nodes {
		nodes[n.ID] = n
	}
	if st.Intent.WARPRoute(selectableProfile(ctx, profile)).Ready {
		nodes[router.WARP] = warpExit
	}
	call, end := context.WithTimeout(ctx, controlWait)
	groups, err := s.sys.Client().Groups(call)
	end()
	if err != nil {
		return nil
	}
	global := st.Intent.Mode == "global"
	first := profile.Final
	switch {
	case global:
		first = router.Global
	case profile.Local:
		first = router.Local
	}
	selected := map[string]string{}
	starts := []string{first}
	for _, g := range groups {
		selected[g.Tag] = g.Selected
		if g.Selectable && !global {
			starts = append(starts, g.Tag)
		}
	}
	return routeEnds(nodes, selected, starts)
}

// routeEnds lists the nodes that the routes from starts end at, by the member each group selected.
func routeEnds(nodes map[string]subscription.Node, selected map[string]string, starts []string) []subscription.Node {
	var out []subscription.Node
	seen := map[string]bool{}
	for _, tag := range starts {
		for hops := 0; hops < 16; hops++ {
			next, ok := selected[tag]
			if !ok {
				break
			}
			tag = next
		}
		if n, ok := nodes[tag]; ok && !seen[n.ID] {
			seen[n.ID] = true
			out = append(out, n)
		}
	}
	return out
}

// followUse probes the nodes in use that are due whenever the core loads or applies a choice, and
// names the cities of their exits.
func (s *app) followUse(ctx context.Context) {
	p := s.places
	for {
		select {
		case <-ctx.Done():
			return
		case <-p.use:
		}
		nodes := s.inUse(ctx)
		if len(nodes) == 0 {
			continue
		}
		p.each(ctx, p.due(nodes, time.Now()), probeTimeout(router.ReadLatency(ctx)))
		table, lang := subscription.Regions(), pagesLang(ctx)
		for _, n := range nodes {
			cache := p.store.Read()
			e, ok := cache.Exits[exitplace.NodeKey(n)]
			if !ok || !exitplace.Placeable(table, e.Country) || !cache.Unnamed(e.IP, lang) {
				continue
			}
			if !p.ask(ctx, "single", n.ID, http.MethodGet, exitplace.CityURL(e.IP, lang), nil, lang, oneCity) {
				break
			}
		}
		s.settle()
	}
}

// setLang keeps the language the pages name cities in, and names the exits in use in it.
func (s *app) setLang(tag string) {
	if s.places == nil || tag == "" {
		return
	}
	if s.places.store.SetLanguage(exitplace.Lang(tag)) {
		kick(s.places.use)
	}
}

// pruneExits drops what the router learned of nodes no subscription has any more. While a
// ready subscription cannot be read, its nodes' exits stay.
func (s *app) pruneExits() {
	if s.places == nil {
		return
	}
	keys := map[string]bool{}
	if err := router.Sources().WalkNodes(func(n subscription.Node) {
		keys[exitplace.NodeKey(n)] = true
	}); err != nil {
		return
	}
	if _, ok := router.ReadWARP(); ok {
		keys[exitplace.NodeKey(warpExit)] = true
	}
	if s.places.store.Edit(func(c *exitplace.Cache) bool { return c.Prune(keys) }) {
		_ = s.places.store.Save()
		s.places.revision.Add(1)
	}
}

// exitSpots is where the pages show WARP and each node of the ready subscriptions whose exit the
// router knows, by node ID.
func (s *app) exitSpots() map[string]*exitplace.Spot {
	out := map[string]*exitplace.Spot{}
	if s.places == nil {
		return out
	}
	table, cache := subscription.Regions(), s.places.store.Read()
	if err := router.Sources().WalkNodes(func(n subscription.Node) {
		if spot := cache.Spot(table, exitplace.NodeKey(n)); spot != nil {
			out[n.ID] = spot
		}
	}); err != nil {
		return map[string]*exitplace.Spot{}
	}
	if spot := cache.Spot(table, exitplace.NodeKey(warpExit)); spot != nil {
		out[router.WARP] = spot
	}
	return out
}

// tableChanged follows a region table that changed since before: the pages read it again, and
// it reports whether the core's configuration must follow.
func (s *app) tableChanged(before *regions.Table) bool {
	if subscription.Regions() == before {
		return false
	}
	if s.places != nil {
		s.places.revision.Add(1)
	}
	return true
}
