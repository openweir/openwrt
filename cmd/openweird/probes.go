package main

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/netip"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/openweir/openwrt/internal/control"
	"github.com/openweir/openwrt/internal/router"
	"github.com/openweir/openwrt/internal/subscription"
)

type probeResult struct {
	Measured int64            `json:"measured_at"`
	Fallback string           `json:"fallback,omitempty"`
	Node     string           `json:"node"`
	Latency  *control.Latency `json:"latency,omitempty"`
	Error    string           `json:"error,omitempty"`
}

type probeSet struct {
	sync.Mutex
	cancel  context.CancelFunc
	path    string
	sources *subscription.Store
	results map[string]map[string]probeResult
	slots   chan struct{}
	dirty   bool
	auto    sync.Mutex
}

func (p *probeSet) open(path string, sources *subscription.Store) error {
	p.path, p.sources = path, sources
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var results map[string]map[string]probeResult
	if err = json.Unmarshal(b, &results); err != nil {
		return err
	}
	p.results = results
	return p.save()
}

func (p *probeSet) save() error {
	p.Lock()
	defer p.Unlock()
	if p.path == "" || len(p.results) == 0 {
		return nil
	}
	live := map[string]bool{router.WARP: true}
	if err := p.sources.WalkNodes(func(n subscription.Node) {
		live[n.ID] = true
	}); err != nil {
		return err
	}
	for _, results := range p.results {
		for id := range results {
			if !live[id] {
				delete(results, id)
				p.dirty = true
			}
		}
	}
	if !p.dirty {
		return nil
	}
	b, err := json.Marshal(p.results)
	if err != nil {
		return err
	}
	if err = router.Atomic(p.path, b, 0600); err == nil {
		p.dirty = false
	}
	return err
}

func (p *probeSet) stop() {
	p.Lock()
	defer p.Unlock()
	if p.cancel != nil {
		p.cancel()
		p.cancel = nil
	}
}

func probeMethod(method string) (string, error) {
	switch method {
	case "", "url", "connect":
		return "connect", nil
	case "tcp", "icmp":
		return method, nil
	default:
		return "", errors.New("unknown probe method")
	}
}

func (p *probeSet) snapshot(profile subscription.Profile, method string) (map[string]probeResult, error) {
	method, err := probeMethod(method)
	if err != nil {
		return nil, err
	}
	p.Lock()
	defer p.Unlock()
	out := map[string]probeResult{}
	for _, n := range append(slices.Clone(profile.Nodes), warpExit) {
		if v, ok := p.results[method][n.ID]; ok {
			out[n.ID] = v
		}
	}
	return out, nil
}

func probeIDs(raw json.RawMessage) ([]string, error) {
	var in struct {
		Nodes []string `json:"nodes"`
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if dec.Decode(&in) != nil || len(in.Nodes) == 0 || len(in.Nodes) > 4096 {
		return nil, errors.New("choose between 1 and 4096 imported nodes")
	}
	seen := map[string]bool{}
	for _, id := range in.Nodes {
		if id != router.WARP && (len(id) != 37 || !strings.HasPrefix(id, "node:")) || seen[id] {
			return nil, errors.New("invalid or duplicate node")
		}
		seen[id] = true
		if id == router.WARP {
			continue
		}
		if _, err := hex.DecodeString(id[5:]); err != nil {
			return nil, errors.New("invalid node identifier")
		}
	}
	return in.Nodes, nil
}

// Unrecognized identifiers never become probe destinations or occupy the result cache.
func probeTargets(profile subscription.Profile, ids []string) (map[string]subscription.Node, error) {
	nodes := make(map[string]subscription.Node, len(profile.Nodes)+1)
	nodes[router.WARP] = warpExit
	for _, n := range profile.Nodes {
		nodes[n.ID] = n
	}
	for _, id := range ids {
		if _, ok := nodes[id]; !ok {
			return nil, errors.New("node no longer belongs to the active configuration")
		}
	}
	return nodes, nil
}

func measureDirect(ctx context.Context, node subscription.Node, icmp bool) probeResult {
	result := probeResult{Node: node.ID}
	network, port, ok := node.TCPProbeEndpoint()
	if !ok {
		result.Error = "not_applicable"
		return result
	}
	// Resolve once before timing the handshake or echo.
	addr, err := netip.ParseAddr(node.Server)
	if err != nil {
		family := strings.Replace(network, "tcp", "ip", 1)
		addrs, err := net.DefaultResolver.LookupNetIP(ctx, family, node.Server)
		if err != nil || len(addrs) == 0 {
			result.Error = "no confirmed measurement"
			return result
		}
		addr = addrs[0]
	}
	var elapsed time.Duration
	if icmp {
		elapsed, err = ping(ctx, addr)
	} else {
		started := time.Now()
		var conn net.Conn
		conn, err = (&net.Dialer{}).DialContext(ctx, network, net.JoinHostPort(addr.String(), strconv.Itoa(port)))
		elapsed = time.Since(started)
		if conn != nil {
			conn.Close()
		}
	}
	if err != nil {
		result.Error = "no confirmed measurement"
		return result
	}

	result.Latency = &control.Latency{Measured: time.Now().Unix(), Delay: uint64((elapsed + time.Millisecond - 1) / time.Millisecond)}
	return result
}

func (p *probeSet) begin(parent context.Context) (context.Context, context.CancelFunc) {
	p.Lock()
	defer p.Unlock()
	if p.cancel != nil {
		p.cancel()
	}
	ctx, cancel := context.WithCancel(parent)
	p.cancel = cancel
	return ctx, cancel
}

func (p *probeSet) run(ctx context.Context, method string, ids []string, measure func(context.Context, string) probeResult, after func(context.Context, string, probeResult)) error {
	p.Lock()
	if p.slots == nil {
		p.slots = make(chan struct{}, 4)
	}
	if p.results == nil {
		p.results = map[string]map[string]probeResult{}
	}
	if p.results[method] == nil {
		p.results[method] = map[string]probeResult{}
	}
	p.Unlock()
	queue := make(chan string)
	var wg sync.WaitGroup
	for range min(cap(p.slots), len(ids)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for id := range queue {
				select {
				case p.slots <- struct{}{}:
				case <-ctx.Done():
					return
				}
				r := measure(ctx, id)
				r.Node = id
				r.Measured = time.Now().Unix()
				if r.Latency != nil {
					r.Measured = r.Latency.Measured
				}
				p.Lock()
				kept := ctx.Err() == nil
				if kept {
					p.results[method][id] = r
					p.dirty = true
				}
				p.Unlock()
				if kept && after != nil {
					after(ctx, id, r)
				}
				<-p.slots
			}
		}()
	}
dispatch:
	for _, id := range ids {
		select {
		case queue <- id:
		case <-ctx.Done():
			break dispatch
		}
	}
	close(queue)
	wg.Wait()
	if err := p.save(); err != nil {
		return err
	}
	return ctx.Err()
}

func (s *app) probeProfile(source string, i router.Intent) (subscription.Profile, error) {
	if source == "" {
		return subscription.Profile{}, nil
	}
	if source == i.Source {
		return router.LoadProfile(i, s.tests.sources)
	}
	return s.tests.sources.Load(source)
}

func (s *app) probes(r request) (any, error) {
	settings := router.ReadLatency(s.ctx)
	if err := settings.Validate(); err != nil {
		return nil, err
	}
	if r.Method == "" {
		r.Method = settings.Method
	}
	method, err := probeMethod(r.Method)
	if err != nil {
		return nil, err
	}
	ids, err := probeIDs(r.Args)
	if err != nil {
		return nil, err
	}
	if r.Source == "" {
		return nil, errors.New("source required")
	}
	ctx, cancel := s.tests.begin(s.ctx)
	job, err := s.runJob("", "latency/"+method, func(jobCtx context.Context) (json.RawMessage, error) {
		stop := context.AfterFunc(jobCtx, cancel)
		defer stop()
		defer cancel()
		return nil, s.testSource(ctx, r.Source, method, settings, ids)
	})
	if err != nil {
		cancel()
	}
	return job, err
}

func (s *app) autoProbe(source string) {
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		return
	}
	s.activeJobs.Add(1)
	s.mu.Unlock()
	go func() {
		defer s.activeJobs.Done()
		s.tests.auto.Lock()
		defer s.tests.auto.Unlock()
		if s.ctx.Err() != nil {
			return
		}
		settings := router.ReadLatency(s.ctx)
		method, err := probeMethod(settings.Method)
		if err == nil {
			err = settings.Validate()
		}
		if err == nil {
			err = s.testSource(s.ctx, source, method, settings, nil)
		}
		if err != nil && s.ctx.Err() == nil {
			s.sys.Records().Log("subscription", "warn", "node probe failed")
		}
	}()
}

func (s *app) testSource(ctx context.Context, source, method string, settings router.LatencySettings, ids []string) error {
	st := s.m.Status()
	var profile subscription.Profile
	var err error
	if ids == nil {
		profile, err = s.tests.sources.Load(source)
	} else {
		profile, err = s.probeProfile(source, st.Intent)
	}
	if err != nil {
		return errors.New("subscription unavailable")
	}
	if ids == nil {
		for _, n := range profile.Nodes {
			ids = append(ids, n.ID)
		}
	}
	nodes, err := probeTargets(profile, ids)
	if err != nil {
		if source != st.Intent.Source {
			return errors.New("invalid node identifier")
		}
		return err
	}
	duration := time.Duration(settings.Timeout) * time.Second
	referenced := st.Intent.ReferencesSource(source)
	running := func() bool {
		if referenced {
			return s.m.RunningSource(source)
		}
		phase, _, _ := s.m.RuntimeState()
		return phase == "running"
	}
	var present map[string]bool
	var connect connectProbe
	var caps subscription.CoreFeatures
	if st.Phase == "running" && method == "connect" {
		client := s.sys.Client()
		inventory, end := context.WithTimeout(ctx, duration)
		present, _ = client.ProxyIDs(inventory, ids)
		end()
		if referenced || len(present) > 0 {
			connect = client.Measure
		}
		for _, id := range ids {
			if nodes[id].CapabilityKey() != "" {
				caps = subscription.CurrentCoreFeatures(ctx)
				break
			}
		}
	}
	ids = measured(ids, connect != nil && present[router.WARP])
	var after func(context.Context, string, probeResult)
	if connect != nil && s.places != nil {
		s.places.testing(1)
		defer s.places.testing(-1)
		defer s.settle()
		after = func(ctx context.Context, id string, r probeResult) {
			if id != router.WARP && r.Latency != nil && r.Fallback == "" && running() {
				s.placeTested(ctx, nodes[id], duration)
			}
		}
	}
	err = s.tests.run(ctx, method, ids, func(ctx context.Context, id string) probeResult {
		timeout, end := context.WithTimeout(ctx, duration)
		defer end()
		return measureImported(timeout, nodes[id], method, settings.URL, duration, connect, caps, present, running)
	}, after)
	if err == nil && s.m.Status().Intent.ReferencesSource(source) {
		err = s.followRegions(ctx)
	}
	return err
}

// measured leaves WARP out of a test unless the running core has it: nothing else can measure it.
func measured(ids []string, warp bool) []string {
	if warp {
		return ids
	}
	return slices.DeleteFunc(slices.Clone(ids), func(id string) bool { return id == router.WARP })
}

type connectProbe func(context.Context, string, string, time.Duration) (control.Latency, error)

func measureImported(ctx context.Context, node subscription.Node, method, url string, duration time.Duration, connect connectProbe, caps subscription.CoreFeatures, present map[string]bool, running func() bool) probeResult {
	if connect != nil {
		switch {
		case !running():
			if node.ID == router.WARP {
				return probeResult{Error: "active source changed or core stopped"}
			}
			connect = nil
		case caps.Availability(node.CapabilityKey()) == "unsupported":
			return probeResult{Error: "mihomo_protocol_unsupported"}
		case !present[node.ID]:
			connect = nil
		}
	}
	r := measureNode(ctx, node, method, url, duration, connect, caps)
	if connect != nil && r.Error != "" && !running() {
		r.Error = "active source changed or core stopped"
	}
	return r
}

func measureNode(ctx context.Context, node subscription.Node, method, url string, duration time.Duration, connect connectProbe, caps subscription.CoreFeatures) probeResult {
	if method != "connect" || connect == nil {
		r := measureDirect(ctx, node, method == "icmp")
		if method == "connect" {
			r.Fallback = "tcp"
		}
		return r
	}
	if caps.Availability(node.CapabilityKey()) == "unsupported" {
		return probeResult{Error: "mihomo_protocol_unsupported"}
	}
	latency, err := connect(ctx, node.ID, url, duration)
	if err != nil {
		return probeResult{Error: "no confirmed measurement"}
	}
	return probeResult{Latency: &latency}
}

func selectableProfile(ctx context.Context, p subscription.Profile) subscription.Profile {
	caps := sync.OnceValue(func() subscription.CoreFeatures { return subscription.CurrentCoreFeatures(ctx) })
	return router.Usable(p, func(n subscription.Node) bool {
		key := n.CapabilityKey()
		return key != "" && caps().Availability(key) == "unsupported"
	})
}

// offered says whether a group of the profile offers a member, as the pages list them: WARP by the
// profile the core has.
func offered(i router.Intent, p, usable subscription.Profile, group, member string) bool {
	warp := i.WARPRoute(usable)
	if group == router.Global || group == router.Local && p.Local {
		return slices.ContainsFunc(p.Nodes, func(n subscription.Node) bool { return n.ID == member }) || member == router.WARP && warp.Ready ||
			group == router.Global && member != "" && member == router.GlobalAuto(usable)
	}
	groups := slices.Clone(p.Groups)
	warp.Offer(groups)
	return slices.ContainsFunc(groups, func(g subscription.Group) bool {
		return g.ID == group && g.Kind == "selector" && slices.Contains(g.Members, member)
	})
}

func (s *app) delays(ctx context.Context, profile subscription.Profile) map[string]uint64 {
	results, _ := s.tests.snapshot(profile, router.ReadLatency(ctx).Method)
	delays := map[string]uint64{}
	for id, r := range results {
		if r.Latency != nil {
			delays[id] = r.Latency.Delay
		}
	}
	return delays
}

func (s *app) followRegions(ctx context.Context) error {
	for ctx.Err() == nil {
		st := s.m.StatusView()
		i := st.Intent
		if len(i.Follow[i.Scope()]) == 0 {
			return nil
		}
		p, e := router.LoadProfile(i, router.Sources())
		if e != nil {
			return e
		}
		delays := s.delays(ctx, p)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if e = s.m.FollowRegions(st, selectableProfile(ctx, p), delays); !errors.Is(e, router.ErrRevisionChanged) {
			return e
		}
	}
	return ctx.Err()
}
