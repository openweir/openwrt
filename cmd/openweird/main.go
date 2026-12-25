package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/openweir/openwrt/internal/cnlist"
	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/router"
	"github.com/openweir/openwrt/internal/subscription"
)

const socket = router.RunDir + "/manager.sock"

var errRejected = errors.New("manager rejected request")

// updaterReasons are the fixed failure messages of /usr/libexec/openweir/package-update.
var updaterReasons = map[string]bool{
	"A package update is already in progress": true, "APK identity does not match release": true,
	"Cannot compare package versions": true, "Cannot download a package matching the release digest": true,
	"Cannot plan the offline APK upgrade": true, "Cannot read the router architecture": true,
	"Cannot verify the official release metadata": true, "Checking plugin updates requires the ucode command": true,
	"Checking plugin updates requires an HTTPS downloader (uclient-fetch, curl or GNU Wget)": true,
	"Installed APK providers changed during preflight":                                       true, "Insufficient temporary storage for update": true,
	"Invalid installed package version": true, "IPK identity does not match release": true,
	"Package manager did not apply the requested version": true, "Refusing package downgrade": true,
}

type request struct {
	Method    string `json:"method,omitempty"`
	scheduled bool
	Query     string          `json:"query,omitempty"`
	Revision  *uint64         `json:"revision,omitempty"`
	Source    string          `json:"source,omitempty"`
	Region    string          `json:"region,omitempty"`
	Group     string          `json:"group,omitempty"`
	Node      string          `json:"node,omitempty"`
	Mode      string          `json:"mode,omitempty"`
	Page      string          `json:"page,omitempty"`
	Offset    int             `json:"offset,omitempty"`
	Limit     int             `json:"limit,omitempty"`
	Today     int64           `json:"today,omitempty"` // milliseconds since the viewer's midnight
	Task      string          `json:"task,omitempty"`
	ID        string          `json:"id,omitempty"`
	Action    string          `json:"action,omitempty"`
	Token     string          `json:"token,omitempty"`
	Args      json.RawMessage `json:"args,omitempty"`
	Policy    router.Policy   `json:"policy,omitempty"`
	Lang      string          `json:"lang,omitempty"`
}
type job struct {
	ID     string          `json:"id"`
	Stage  string          `json:"stage"`
	Action string          `json:"action"`
	Result json.RawMessage `json:"result,omitempty"`
	Error  string          `json:"error,omitempty"`
}
type app struct {
	paths           jobPaths
	edits           sync.Mutex
	sequence        uint64
	mutation        sync.Mutex
	stopJobs        context.CancelFunc
	activeJobs      sync.WaitGroup
	clockEvents     chan struct{}
	refreshes       refreshWork
	sizes           ruleSizes
	tests           probeSet
	exits           exitCache
	places          *placer
	traces          sync.Mutex
	m               *router.Manager
	sys             *router.System
	usage           *router.Usage
	ctx             context.Context
	mu              sync.Mutex
	jobs            map[string]job
	order           []string
	busy            map[string]bool
	journalError    error
	bootstrapCancel context.CancelFunc
	bootstrapDone   chan struct{}
	closing         bool
}

// lockDaemon takes the lock only one manager holds at a time, without waiting; held says
// whether it did. Closing the file releases it.
func lockDaemon() (f *os.File, held bool, e error) {
	if f, e = os.OpenFile(router.RunDir+"/daemon.lock", os.O_CREATE|os.O_RDWR, 0600); e != nil {
		return nil, false, e
	}
	return f, syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) == nil, nil
}

func serve(ctx context.Context) error {
	if e := os.MkdirAll(router.RunDir, 0711); e != nil {
		return e
	}
	lf, held, e := lockDaemon()
	if e != nil {
		return e
	}
	defer lf.Close()
	if !held {
		return errors.New("manager already running")
	}
	if e = os.Remove(socket); e != nil && !os.IsNotExist(e) {
		return e
	}
	l, e := net.Listen("unix", socket)
	if e != nil {
		return e
	}
	defer l.Close()
	if e = os.Chmod(socket, 0600); e != nil {
		return e
	}
	sys := router.NewSystem()
	m := router.New(router.Disk{Path: router.Root + "/private/intent.json"}, sys, router.DefaultTiming)
	jobsCtx, stopJobs := context.WithCancel(ctx)
	defer stopJobs()
	s := &app{paths: daemonJobPaths, clockEvents: make(chan struct{}, 1), m: m, sys: sys, usage: router.NewUsage(), ctx: jobsCtx, stopJobs: stopJobs, busy: map[string]bool{}, jobs: map[string]job{}, exits: exitCache{lookup: lookupExit}}
	s.sizes.open(router.Root + "/private/rule_sets.json")
	if err := s.tests.open(router.Root+"/private/latencies.json", router.Sources()); err != nil {
		sys.Records().Log("subscription", "warn", "node probe failed")
	}
	m.ProbeSource = s.autoProbe
	s.places = newPlacer(exitplace.Default, s.through)
	m.AfterLoad = func(ctx context.Context) error {
		s.places.coreLoaded()
		return s.followRegions(ctx)
	}
	m.Switched = s.places.switched
	s.journalError = s.loadJobs()
	// The capture method follows the firewall; store it before the first takeover.
	router.EnsureMethod(ctx)
	// Read UCI only once per boot. Restarting the manager on the same boot retains
	// the last explicit operation, including a manual stop.
	if _, err := os.Stat(router.RunDir + "/boot-policy"); os.IsNotExist(err) {
		b, _ := exec.CommandContext(ctx, "uci", "-q", "get", "openweir.main.enabled").Output()
		if _, e = m.Change(nil, func(i *router.Intent) error { i.Enabled = strings.TrimSpace(string(b)) == "1"; return nil }); e == nil {
			e = router.Atomic(router.RunDir+"/boot-policy", []byte("1"), 0600)
			if e != nil {
				return e
			}
		}
	}
	if router.SettleDefaults(ctx) != nil {
		sys.Records().Log("service", "warn", "defaults_settle_failed")
	}
	sources := router.Sources()
	if list, err := sources.List(); err != nil || router.SettleAutoUpdate(ctx, list) != nil {
		sys.Records().Log("subscription", "warn", "auto_update_settle_failed")
	}
	if err := sources.CollectSets(router.Root + "/rulesets"); err != nil {
		sys.Records().Log("subscription", "warn", "rule_provider_cleanup_failed")
	}
	if _, err := selectInitialSource(m, sources, ""); err != nil {
		sys.Records().Log("service", "warn", "initial_subscription_select_failed")
	}
	s.queueFirstKernel()
	go s.schedule(jobsCtx)
	go s.keepChinaLists(jobsCtx)
	go s.keepRouting(jobsCtx)
	go s.passes(jobsCtx)
	go s.followUse(jobsCtx)
	countCtx, stopCounting := context.WithCancel(ctx)
	counting := make(chan struct{})
	go func() { s.usage.Run(countCtx); close(counting) }()
	// After an uninstall nothing is written to disk: a purge may already have removed it.
	defer func() {
		stopCounting()
		<-counting
		s.mu.Lock()
		closing := s.closing
		s.mu.Unlock()
		if !closing {
			s.usage.Keep()
			if err := s.places.store.Close(true); err != nil {
				fmt.Fprintln(os.Stderr, "cannot save exit cache language:", err)
			}
		}
	}()
	done := make(chan struct{})
	go func() { m.Run(ctx); close(done) }()
	server := &http.Server{Handler: s, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 25 * time.Second, WriteTimeout: 70 * time.Second, MaxHeaderBytes: 4096}
	go func() { <-ctx.Done(); _ = server.Close() }()
	e = server.Serve(l)
	if errors.Is(e, http.ErrServerClosed) {
		<-done
		return nil
	}
	return e
}
func (s *app) flushLanguage() {
	if err := s.places.store.FlushLanguage(); err != nil {
		fmt.Fprintln(os.Stderr, "cannot save exit cache language:", err)
	}
}

func (s *app) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		http.Error(w, "POST required", 405)
		return
	}
	limit := int64(12 << 20)
	if r.URL.Path == "/validate_source" {
		limit = 26 << 20
	}
	if r.ContentLength > limit {
		http.Error(w, "request too large", 413)
		return
	}
	var req request
	if r.Body != http.NoBody || r.ContentLength > 0 {
		body := &io.LimitedReader{R: r.Body, N: limit + 1}
		valid := decodeRequest(body, r.ContentLength, &req)
		if body.N == 0 {
			http.Error(w, "request too large", 413)
			return
		}
		if !valid {
			http.Error(w, "invalid request", 400)
			return
		}
	}
	v, e := s.handle(r.Context(), strings.TrimPrefix(r.URL.Path, "/"), req)
	w.Header().Set("Content-Type", "application/json")
	if e != nil {
		w.WriteHeader(409)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": e.Error()})
		return
	}
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
}

type itemList struct {
	Items           any  `json:"items"`
	HardwareOffload bool `json:"hardware_offload,omitempty"`
}

func items[T any](v []T) itemList {
	if v == nil {
		v = []T{}
	}
	return itemList{Items: v}
}
func (s *app) handle(ctx context.Context, method string, r request) (any, error) {
	events := s.sys.Records()
	switch method {
	case "validate_source":
		return s.reviewSource(ctx, r)
	case "environment":
		return router.EnvironmentStatus(), nil
	case "devices":
		v, e := router.Devices(ctx)
		s.usage.Fill(v, time.Now(), time.Duration(r.Today)*time.Millisecond)
		out := items(v)
		if r.Today > 0 && router.HardwareOffload(ctx) {
			out.HardwareOffload = true
		}
		return out, e
	case "device_traffic":
		today, counted := s.usage.Today(time.Now(), time.Duration(r.Today)*time.Millisecond)
		return map[string]any{"counted": counted, "devices": today}, nil
	case "network_preferences":
		return router.ReadPreferences(ctx)
	case "custom_rules":
		return items(s.m.Status().Intent.CurrentPlan().Editable().Rules), nil
	case "latencies":
		status := s.m.Status()
		if r.Method == "" {
			r.Method = router.ReadLatency(ctx).Method
		}
		if r.Source == "" {
			r.Source = status.Intent.Source
		}
		profile, err := s.probeProfile(r.Source, status.Intent)
		if err != nil {
			return nil, errors.New("subscription unavailable")
		}
		return s.tests.snapshot(profile, r.Method)
	case "status":
		status := s.m.StatusView()
		status.Version = subscription.PackageVersion()
		if t := cnlist.Updated(); !t.IsZero() {
			status.ChinaLists = t.UnixMilli()
		}
		status.SideRouter = router.SideRouter()
		if s.sys != nil {
			if status.Phase == "starting" {
				status.ConfirmationSeconds = s.sys.ConfirmationSeconds()
			}
			status.Repair = router.Repairs(status, s.sys.AuditError())
		}
		status.Exit = s.exits.read(s.ctx, exitState(status, s.m), time.Now())
		if s.places != nil {
			status.Places = s.places.revision.Load()
		}
		return status, nil
	case "groups":
		return s.m.GroupState(s.m.StatusView().Intent.Scope()), nil
	case "live_groups":
		v, e := s.sys.Client().Groups(ctx)
		return items(v), e
	case "traffic":
		return s.sys.Client().Traffic(ctx)
	case "logs", "connections":
		if r.Limit == 0 {
			r.Limit = 50
		}
		if method == "logs" {
			return items(events.Logs(r.Offset, r.Limit)), nil
		}
		events.Viewed()
		return items(events.Connections(r.Offset, r.Limit)), nil
	case "rule_sets":
		var fetch func(context.Context) (map[string]int, error)
		if phase, _, _ := s.m.RuntimeState(); phase == "running" {
			fetch = s.sys.Client().RuleSets
		}
		return map[string]any{"sets": s.sizes.read(ctx, fetch)}, nil
	case "regions":
		s.setLang(r.Lang)
		return regionsView(s.exitSpots()), nil
	case "providers":
		// A job: the list may need several addresses, longer than a page's call waits.
		return s.runJob("providers", "providers", func(ctx context.Context) (json.RawMessage, error) {
			list, err := fetchProviders(ctx, providerClient, providerURLs(ctx))
			if err != nil {
				return nil, err
			}
			return json.Marshal(map[string][]provider{"providers": list})
		})
	case "rule_test":
		if !s.traces.TryLock() {
			return nil, errors.New("operation already in progress")
		}
		defer s.traces.Unlock()
		// The plan the rules page shows, which need not be the one in use.
		view := s.m.Status().Intent
		if r.ID != "" {
			view.Policy.PlanID = r.ID
		}
		return router.TraceRules(ctx, view, r.Query)
	case "task":
		return s.task(r.Task)
	case "notify_clock":
		select {
		case s.clockEvents <- struct{}{}:
		default:
		}
		return map[string]bool{"accepted": true}, nil
	case "notify_network":
		s.m.NetworkNotice(ctx)
		return map[string]bool{"accepted": true}, nil
	case "notify_source":
		status := s.m.Status()
		if r.Action == "unchanged" {
			s.m.SourceUpdated(r.Source, false)
			return map[string]bool{"accepted": true}, nil
		}
		if err := s.tests.save(); err != nil {
			events.Log("subscription", "warn", "node probe failed")
		}
		if status.Intent.Source == "" && r.Source != "" {
			selected, err := selectInitialSource(s.m, router.Sources(), r.Source)
			if err != nil {
				return nil, err
			}
			if selected {
				if s.places != nil {
					s.places.arm()
				}
				return map[string]bool{"accepted": true}, nil
			}
		}
		if r.Source == "" || status.Intent.ReferencesSource(r.Source) {
			if s.places != nil {
				s.places.arm()
			}
		}
		p, loadErr := router.Sources().Load(r.Source)
		if loadErr == nil {
			s.m.PruneChoices(r.Source, p)
		}
		s.pruneExits()
		if loadErr == nil && slices.Contains([]string{"refresh", "rollback", "add_node", "edit_node", "restore_node", "remove_node"}, r.Action) {
			s.m.SourceUpdated(r.Source, true)
		} else {
			s.m.Refresh(r.Source)
		}
		return map[string]bool{"accepted": true}, nil
	case "exits":
		status := s.m.Status()
		if status.Phase != "running" {
			return exitsView(status.Intent, nil, false), nil
		}
		c, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		live, err := s.sys.Client().Mesh(c)
		return exitsView(status.Intent, live, err == nil), nil
	case "close_connections":
		// One connection by its ID, or every one the core relays.
		if phase, _, _ := s.m.RuntimeState(); phase != "running" {
			return nil, errors.New("core is not running")
		}
		if r.ID != "" {
			return map[string]bool{"closed": true}, s.sys.Client().CloseConnection(ctx, r.ID)
		}
		return map[string]bool{"closed": true}, s.sys.Client().CloseConnections(ctx)
	case "clear":
		if r.Page != "logs" && r.Page != "connections" {
			return nil, errors.New("unknown log type")
		}
		events.Clear(r.Page)
		return map[string]bool{"cleared": true}, nil
	}
	s.mutation.Lock()
	defer s.mutation.Unlock()
	s.mu.Lock()
	closing := s.closing
	s.mu.Unlock()
	if closing {
		if method == "uninstall" {
			return revisionTask(s.m.Status().Intent.Revision), nil
		}
		return nil, errors.New("uninstall in progress")
	}
	switch method {
	case "save_network":
		var probe router.Preferences
		if json.Unmarshal(r.Args, &probe) != nil {
			return nil, errors.New("invalid network preferences")
		}
		return s.runJob("uci", "save_network", func(ctx context.Context) (json.RawMessage, error) {
			old, oldErr := router.ReadPreferences(ctx)
			// The fields sent lie over the stored settings, so a change made elsewhere in between
			// to another setting stays.
			prefs := old.AsStored(ctx)
			if json.Unmarshal(r.Args, &prefs) != nil {
				return nil, errors.New("invalid network preferences")
			}
			// The capture method is chosen automatically at startup, not by the page.
			prefs.Method = router.StoredMethod(ctx)
			if prefs.Validate() != nil {
				return nil, errors.New("invalid network preferences")
			}
			prefs.SettleRegion(old)
			if e := router.SavePreferences(ctx, prefs); e != nil {
				return nil, e
			}
			// Refresh period and boot autostart are read when used;
			// only settings that shape the takeover need a new start.
			now, nowErr := router.ReadPreferences(ctx)
			if oldErr != nil || nowErr != nil || !old.SameNetwork(now) {
				s.m.Refresh("")
			}
			return nil, nil
		})
	case "mode", "source", "policy", "save_rules", "pool":
		return s.change(ctx, method, r)
	case "routing":
		return routingView(ctx, s.m.Status().Intent, r.ID)
	case "template_check":
		return s.runJob("routing", "routing/check", s.checkRouting)
	case "start", "stop", "uninstall":
		id, e := s.m.Change(r.Revision, func(i *router.Intent) error {
			i.Enabled = method == "start"
			return nil
		})
		// A manager that cannot read its state keeps the network direct and leaves the file as
		// it is, so the package can still be removed.
		if method == "uninstall" && errors.Is(e, router.ErrNotReady) {
			e = nil
		}
		if e == nil {
			events.Log("service", "info", method)
			if method == "uninstall" {
				s.mu.Lock()
				s.closing = true
				s.stopJobs()
				s.mu.Unlock()
				if s.places != nil {
					_ = s.places.store.Close(false)
				}
				s.activeJobs.Wait()
			}
		}
		return revisionTask(id), e
	case "exit_write":
		return s.exitWrite(ctx, s.m.Status(), r)
	case "test_nodes":
		return s.probes(r)
	case "cancel_tests":
		s.tests.stop()
		return map[string]bool{"cancelled": true}, nil
	case "select_node", "select_region":
		status := s.m.Status()
		if (r.Source != "" && r.Source != status.Intent.Source) || (method == "select_region" && r.Source == "") {
			return nil, errors.New("source has changed")
		}
		p, e := router.LoadProfile(status.Intent, router.Sources())
		if e != nil {
			return nil, errors.New("source unavailable")
		}
		usable := selectableProfile(ctx, p)
		if method == "select_region" {
			id, e := s.m.ChooseRegion(status, r.Group, r.Region, usable, s.delays(ctx, p))
			return revisionTask(id), e
		}
		if !offered(status.Intent, p, usable, r.Group, r.Node) {
			return nil, errors.New("unknown selectable member")
		}
		for _, n := range p.Nodes {
			if n.ID == r.Node {
				if key := n.CapabilityKey(); key != "" && subscription.CurrentCoreFeatures(ctx).Availability(key) == "unsupported" {
					return nil, errors.New("mihomo_protocol_unsupported")
				}
			}
		}
		id, e := s.m.Choose(status, r.Group, r.Node)
		return revisionTask(id), e
	case "health_check":
		if phase, _, _ := s.m.RuntimeState(); phase != "running" {
			return nil, errors.New("core is not running")
		}
		return s.runJob("health", "health_check", func(ctx context.Context) (json.RawMessage, error) {
			p, e := router.ReadPreferences(ctx)
			if e != nil {
				return nil, e
			}
			return json.Marshal(s.sys.Checks(ctx, p.DNS))
		})
	case "repair":
		return s.repair(s.m.Status(), r.Action)
	case "plugin_check", "plugin_update":
		if method == "plugin_update" {
			return s.runJob("plugin", method, s.applyUpdate)
		}
		return s.runJob("plugin", method, func(ctx context.Context) (json.RawMessage, error) {
			cmd := exec.CommandContext(ctx, "/usr/libexec/openweir/package-update", "check")
			out, e := cmd.Output()
			if e != nil {
				var exit *exec.ExitError
				if errors.As(e, &exit) {
					return updateOutcome(out, exit.Stderr, e)
				}
				return nil, errUpdateFailed
			}
			if json.Valid(out) {
				return out, nil
			}
			return nil, nil
		})
	case "subscription_read", "subscription_write", "kernel_read", "kernel_write", "conflicts":
		return s.dispatch(ctx, method, r)
	case "source_url":
		// The link carries the provider's credential, so it is read with write access only.
		body, _ := json.Marshal(map[string]string{"source": r.Source})
		return child(ctx, "openweir-subscription", []string{"url"}, body)
	}
	return nil, errors.New("unknown operation")
}

// repair runs one of the repairs the status offers (router.Repairs): "rules" puts the takeover's
// rules back while the core runs, "restart" starts the proxy again with the saved intent.
func (s *app) repair(status router.Status, action string) (any, error) {
	switch action {
	case "rules":
		if status.Phase != "running" {
			return nil, errors.New("core is not running")
		}
		return s.runJob("repair", "repair/rules", func(ctx context.Context) (json.RawMessage, error) {
			repaired, e := s.sys.RepairRules(ctx)
			if e != nil {
				return nil, e
			}
			return json.Marshal(map[string]bool{"repaired": repaired})
		})
	case "restart":
		if _, _, wantsProxy := s.m.RuntimeState(); !wantsProxy {
			return nil, errors.New("core is not running")
		}
		return s.runJob("repair", "repair/restart", func(ctx context.Context) (json.RawMessage, error) {
			return nil, s.m.Restart(ctx)
		})
	}
	return nil, errors.New("unknown operation")
}

const maxReply = 4 << 20

// Drain the pipe even on overflow so the helper can finish its cleanup.
type cappedOutput struct {
	data  []byte
	limit int
}

func (o *cappedOutput) Write(p []byte) (int, error) {
	o.data = append(o.data, p[:min(len(p), o.limit+1-len(o.data))]...)
	return len(p), nil
}

func child(ctx context.Context, bin string, args []string, body []byte) (json.RawMessage, error) {
	cmd := exec.CommandContext(ctx, "/usr/sbin/"+bin, args...)
	cmd.Stdin = bytes.NewReader(body)
	cmd.WaitDelay = time.Second
	stdout, stderr := cappedOutput{limit: maxReply}, cappedOutput{limit: 64 << 10}
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	e := cmd.Run()
	out := stdout.data
	if len(out) > maxReply {
		return nil, errors.New("response too large")
	}
	if e != nil {
		if bin == "openweir-kernel" {
			var failure *exec.ExitError
			if errors.As(e, &failure) {
				return nil, publicKernelError(string(stderr.data))
			}
		}
		if bin == "openweir-subscription" || bin == "openweir-net" {
			if json.Valid(out) {
				return out, nil
			}
		}
		return nil, errors.New("operation failed")
	}
	if !json.Valid(out) {
		return nil, errors.New("invalid helper response")
	}
	return out, nil
}
func (s *app) dispatch(ctx context.Context, method string, r request) (any, error) {
	bin := "openweir-subscription"
	arg := []string{r.Action}
	body := r.Args
	lane := method
	switch method {
	case "subscription_read":
		if !slices.Contains([]string{"list", "status", "profile", "nodes", "groups", "rules", "agents", "node"}, r.Action) {
			return nil, errors.New("unknown read operation")
		}
		return child(ctx, bin, arg, body)
	case "subscription_write":
		if !slices.Contains([]string{"login", "configure", "preferences", "refresh", "rollback", "revoke", "logout", "site", "methods", "captcha", "send_code", "verify_two_factor", "account", "auto_renew", "add_node", "edit_node", "restore_node", "remove_node"}, r.Action) {
			return nil, errors.New("unknown subscription operation")
		}
		lane = ""
		if r.Action == "refresh" {
			guarded, e := protectReferences(body, s.m.Status().Intent)
			if e != nil {
				return nil, e
			}
			return s.runRefresh(guarded, r.scheduled)
		}
	case "kernel_read":
		bin = "openweir-kernel"
		if !slices.Contains([]string{"status", "capabilities", "target-capabilities", "versions"}, r.Action) {
			return nil, errors.New("unknown kernel query")
		}
		if r.Action == "status" {
			st, err := kernelStatus(ctx)
			if err != nil {
				return nil, err
			}
			return kernelView{Status: st, Bootstrap: s.bootstrapJob()}, nil
		}
		if r.Action != "versions" {
			return child(ctx, bin, arg, nil)
		}
	case "kernel_write":
		return s.kernelJob(r)
	case "conflicts":
		return child(ctx, "openweir-net", []string{"conflicts"}, nil)
	}
	return s.runJob(lane, method+"/"+r.Action, func(ctx context.Context) (json.RawMessage, error) {
		out, e := child(ctx, bin, arg, body)

		return out, e
	})
}
func (s *app) runJob(lane, action string, fn func(context.Context) (json.RawMessage, error)) (any, error) {
	b := make([]byte, 12)
	if _, e := rand.Read(b); e != nil {
		return nil, e
	}
	id := hex.EncodeToString(b)
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		return nil, errors.New("uninstall in progress")
	}
	if s.journalError != nil {
		e := s.journalError
		s.mu.Unlock()
		return nil, e
	}
	if lane != "" && s.busy[lane] || len(s.busy) >= 16 {
		s.mu.Unlock()
		return nil, errors.New("operation already in progress")
	}
	if lane == "" {
		lane = id
	}
	if action == "plugin_update" {
		for _, name := range []string{"/out", "/err"} {
			if e := os.Remove(s.paths.update + name); e != nil && !os.IsNotExist(e) {
				s.mu.Unlock()
				return nil, e
			}
		}
	}
	s.busy[lane] = true
	j := job{ID: id, Stage: "running", Action: action}
	s.jobs[id] = j
	s.order = append(s.order, id)
	if len(s.order) > 128 {
		for idx, v := range s.order {
			if s.jobs[v].Stage != "running" {
				delete(s.jobs, v)
				s.order = slices.Delete(s.order, idx, idx+1)
				break
			}
		}
	}
	if e := s.saveJobs(); e != nil {
		delete(s.jobs, id)
		delete(s.busy, lane)
		s.order = slices.Delete(s.order, len(s.order)-1, len(s.order))
		s.mu.Unlock()
		return nil, e
	}
	s.activeJobs.Add(1)
	s.mu.Unlock()
	go func() {
		defer s.activeJobs.Done()
		c := s.ctx
		if action != "plugin_update" {
			var end context.CancelFunc
			c, end = context.WithTimeout(c, 10*time.Minute)
			defer end()
		}
		out, e := fn(c)
		if action == "plugin_update" && c.Err() != nil {
			return
		}
		j.Stage = "done"
		if len(out) <= 64<<10 {
			j.Result = out
		}
		var response struct {
			OK    *bool           `json:"ok"`
			Error string          `json:"error"`
			Data  json.RawMessage `json:"data"`
		}
		if e == nil && json.Unmarshal(out, &response) == nil && response.OK != nil && !*response.OK {
			if len(response.Error) > 0 && len(response.Error) <= 64 && strings.Trim(response.Error, "abcdefghijklmnopqrstuvwxyz0123456789_-") == "" {
				e = errors.New(response.Error)
			} else {
				e = errors.New("subscription operation failed")
			}
		}
		if e != nil {
			j.Stage = "failed"
			j.Error = e.Error()
		}
		s.mu.Lock()
		s.jobs[id] = j
		delete(s.busy, lane)
		if err := s.saveJobs(); err != nil {
			s.sys.Records().Log("task", "warn", "task_journal_write_failed")
		}
		s.mu.Unlock()
		if quietTask(action, e) {
			return
		}
		event, level := action+" "+j.Stage+" "+id, map[bool]string{true: "warn", false: "info"}[e != nil]
		if action == bootstrapAction && j.Error != "" || response.Error != "" && response.Error == j.Error {
			event += " " + j.Error
		} else if action == bootstrapAction {
			event += " " + string(publicBootstrapResult(j.Result))
		} else if code := heldUpdate(action, response.Data); e == nil && code != "" {
			// The task is done, but the update it downloaded waits for the administrator.
			event, level = action+" held "+id+" "+code, "warn"
		}
		s.sys.Records().Log("task", level, event)
	}()
	return map[string]string{"task": id}, nil
}

// quietTask keeps routine outcomes out of the log, as OpenClash does: latency tests and
// connectivity checks show their results where they were started, and a settings change
// already logs itself as a service event. Failures are still logged, except a test that a
// newer one cancelled.
func quietTask(action string, e error) bool {
	routine := strings.HasPrefix(action, "latency/") || action == "health_check" || action == "exits/warp_check"
	return routine && (e == nil || errors.Is(e, context.Canceled)) || e == nil && strings.HasPrefix(action, "configure/")
}

func call(ctx context.Context, method string, data []byte) ([]byte, error) {
	t := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}
	defer t.CloseIdleConnections()
	req, e := http.NewRequestWithContext(ctx, "POST", "http://router/"+method, bytes.NewReader(data))
	if e != nil {
		return nil, e
	}
	resp, e := (&http.Client{Transport: t}).Do(req)
	if e != nil {
		return nil, e
	}
	defer resp.Body.Close()
	b, e := io.ReadAll(io.LimitReader(resp.Body, maxReply+1))
	if e != nil {
		return nil, e
	}
	if len(b) > maxReply {
		return []byte(`{"error":"response too large"}`), errRejected
	}
	if resp.StatusCode != 200 {
		return b, errRejected
	}
	return b, nil
}

// released says the network is direct for good: stopped, or held direct by a state the
// manager cannot read.
func released(st router.Status) bool {
	return st.Phase == "state_unavailable" || st.Phase == "direct" && !st.Intent.Enabled
}

func uninstall(ctx context.Context) error {
	if _, e := os.Stat(socket); e == nil {
		if _, e = call(ctx, "uninstall", nil); e != nil {
			return e
		}
		for {
			b, e := call(ctx, "status", nil)
			if e != nil {
				return e
			}
			var st router.Status
			if json.Unmarshal(b, &st) == nil && released(st) {
				break
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(100 * time.Millisecond):
			}
		}
	}
	cmd := exec.CommandContext(ctx, "/usr/libexec/openweir/network", "release")
	if e := cmd.Run(); e != nil {
		return errors.New("network could not be restored")
	}
	return nil
}

// purgePaths lists what `openweird purge` deletes once the network is direct again: the
// kernels, subscriptions and accounts, private state, the WARP device, the mesh networks' keys
// and identities, rule sets, CN lists, the routing template cache with its index and region table,
// geodata and the files the user imported.
func purgePaths() []string {
	return []string{router.Root + "/kernel", "/tmp/openweir/kernel", router.Root + "/mihomo-kernel", router.Root + "/sources", router.Root + "/private", router.ExitsDir, router.MeshDir, router.Root + "/rulesets", cnlist.Dir, "/tmp/openweir/mihomo-kernel",
		subscription.TemplateDir, subscription.RoutingIndex, subscription.RegionsFile, router.GeodataDir, subscription.ImportDir}
}

func runDaemon() {
	ctx, end := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer end()
	args := os.Args[1:]
	var e error
	switch {
	case len(args) == 1 && args[0] == "serve":
		e = serve(ctx)
	case len(args) == 1 && args[0] == "guard":
		e = router.Guard(ctx)
	case len(args) == 1 && args[0] == "uninstall":
		c, stop := context.WithTimeout(ctx, 25*time.Second)
		e = uninstall(c)
		stop()
	case len(args) == 1 && args[0] == "purge":
		c, stop := context.WithTimeout(ctx, 25*time.Second)
		e = uninstall(c)
		stop()
		if e == nil {
			for _, p := range purgePaths() {
				if e = os.RemoveAll(filepath.Clean(p)); e != nil {
					break
				}
			}
		}
	case (len(args) == 2 || len(args) == 3) && args[0] == "validate-source":
		e = validateSource(args)
	case (len(args) == 2 || len(args) == 3) && args[0] == "notify-source":
		r := request{Source: args[1]}
		if len(args) == 3 {
			r.Action = args[2]
		}
		b, _ := json.Marshal(r)
		_, e = call(ctx, "notify_source", b)
	case len(args) == 1 && args[0] == "notify-clock":
		c, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		_, e = call(c, "notify_clock", nil)
	case len(args) == 1 && args[0] == "notify-network":
		// Runs from every interface hotplug event, which netifd handles one at a time.
		c, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		_, e = call(c, "notify_network", nil)
	case len(args) == 2 && args[0] == "call":
		c, stop := context.WithTimeout(ctx, 30*time.Second)
		var b []byte
		b, e = rpcCall(c, args[1], os.Stdin, canReadCredentials, call)
		stop()
		if errors.Is(e, errRejected) && json.Valid(b) {
			e = nil
		}
		if len(b) > 0 {
			_, _ = os.Stdout.Write(b)
		}
	default:
		e = errors.New("expected serve, guard, uninstall, purge, notify-clock, notify-network, notify-source SOURCE or call METHOD")
	}
	if e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}
