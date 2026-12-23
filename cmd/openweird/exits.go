package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/openweir/openwrt/internal/control"
	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/exits"
	"github.com/openweir/openwrt/internal/router"
	"github.com/openweir/openwrt/internal/subscription"
)

// chainClient reaches Cloudflare and VPN Gate the way the house does: through the core's mixed port
// while it runs, directly otherwise.
var chainClient = func(running bool) *http.Client {
	t := &http.Transport{Proxy: nil, TLSHandshakeTimeout: 15 * time.Second, ResponseHeaderTimeout: 30 * time.Second}
	if running {
		t.Proxy = http.ProxyURL(&url.URL{Scheme: "http", Host: "127.0.0.1:" + strconv.Itoa(router.MixedPort)})
	}
	return &http.Client{Transport: t, Timeout: 90 * time.Second}
}

type warpView struct {
	Registered   bool                `json:"registered"`
	RegisteredAt string              `json:"registered_at,omitempty"`
	ShortID      string              `json:"short_id,omitempty"`
	Protocol     string              `json:"protocol,omitempty"`
	Failure      *router.WARPFailure `json:"failure,omitempty"`
}

// warpCheck is where traffic through WARP leaves, and how long a request through it takes.
type warpCheck struct {
	IP      string `json:"ip"`
	Country string `json:"country"`
	City    string `json:"city,omitempty"`
	Delay   uint64 `json:"delay_ms,omitempty"`
}
type serverView struct {
	Name    string `json:"name"`
	Country string `json:"country"`
	Ping    int64  `json:"ping,omitempty"`
}
type gateView struct {
	FetchedAt string       `json:"fetched_at,omitempty"`
	Countries []string     `json:"countries,omitempty"`
	InUse     []serverView `json:"in_use"`
	Servers   int          `json:"servers"`
}
type meshView struct {
	State     string `json:"state,omitempty"`
	Address   string `json:"address,omitempty"`
	Devices   int    `json:"devices,omitempty"`
	HasSecret bool   `json:"has_secret"`
	NodeID    string `json:"node_id,omitempty"`
	Warning   string `json:"warning,omitempty"`
}
type supportView struct {
	Supported bool   `json:"supported"`
	Warning   string `json:"warning,omitempty"`
}

func warpState() warpView {
	a, ok := router.ReadWARP()
	if !ok {
		return warpView{Failure: router.ReadWARPFailure()}
	}
	return warpView{Registered: true, RegisteredAt: a.RegisteredAt.Format(time.RFC3339), ShortID: a.ShortID(), Protocol: a.Protocol, Failure: router.ReadWARPFailure()}
}

func gateState(v *router.VPNGateExit) gateView {
	c, ok := router.ReadVPNGate()
	out := gateView{InUse: []serverView{}}
	if !ok {
		return out
	}
	out.FetchedAt, out.Servers = c.FetchedAt.Format(time.RFC3339), len(c.Servers)
	seen := map[string]bool{}
	for _, s := range c.Servers {
		if !seen[s.Country] {
			seen[s.Country] = true
			out.Countries = append(out.Countries, s.Country)
		}
	}
	for _, s := range router.VPNGateServers(v) {
		out.InUse = append(out.InUse, serverView{Name: s.HostName, Country: s.Country, Ping: s.PingMs})
	}
	return out
}

// memTotal is the router's memory as the kernel reports it, or 0 when unknown.
func memTotal() uint64 {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return 0
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		if rest, ok := strings.CutPrefix(sc.Text(), "MemTotal:"); ok {
			kb, _ := strconv.ParseUint(strings.TrimSuffix(strings.TrimSpace(rest), " kB"), 10, 64)
			return kb << 10
		}
	}
	return 0
}

// exitsView is what the settings page shows of the exits and networks.
func exitsView(i router.Intent, live []control.MeshStatus, liveOK bool) map[string]any {
	var gate *router.VPNGateExit
	if i.Policy.Exits != nil {
		gate = i.Policy.Exits.VPNGate
	}
	mem := memTotal()
	platform := map[string]supportView{}
	for _, kind := range []string{exits.KindTailscale, exits.KindZeroTier, exits.KindEasyTier} {
		ok, warning := exits.Supported(kind, runtime.GOARCH, mem)
		platform[kind] = supportView{ok, warning}
	}
	report := make(map[string]control.MeshStatus, len(live))
	for _, entry := range live {
		report[entry.Name] = entry
	}
	mesh := map[string]meshView{}
	for _, m := range i.Policy.Mesh {
		v := meshView{HasSecret: router.ReadMeshSecret(m.ID) != "", Warning: platform[m.Kind].Warning}
		if m.Kind == exits.KindZeroTier {
			v.NodeID, _ = exits.ZeroTierNodeID(filepath.Join(router.MeshDir, m.ID))
		}
		if liveOK && m.On() {
			entry := report["mesh:"+m.ID]
			switch entry.State {
			case "online":
				v.State = "online"
			case "needs-login", "waiting":
				v.State = "waiting"
			case "failed":
				v.State = "off"
			default:
				// A restarting core may not list the network yet.
				v.State = "connecting"
			}
			if m.Kind == exits.KindZeroTier {
				v.Address = entry.NodeID
				if v.Address == "" {
					v.Address = v.NodeID
				}
			} else if len(entry.Addresses) > 0 {
				v.Address = entry.Addresses[0]
			}
			if m.Kind == exits.KindTailscale {
				v.Devices = entry.PeerCount
			}
		}
		mesh[m.ID] = v
	}
	return map[string]any{"warp": warpState(), "vpngate": gateState(gate), "mesh": mesh, "platform": platform}
}

type exitArgs struct {
	Protocol string `json:"protocol,omitempty"`
	Again    bool   `json:"again,omitempty"` // register a new WARP device in place of the saved one
	ID       string `json:"id,omitempty"`
	Secret   string `json:"secret,omitempty"`
}

// meshLogin asks the core for the page that signs a Tailscale or ZeroTier network in. The page opens
// it in the browser, so only an https address passes.
func meshLogin(ctx context.Context, status router.Status, id string, login func(context.Context, string) (string, error)) (map[string]string, error) {
	for _, m := range status.Intent.Policy.Mesh {
		if m.ID != id {
			continue
		}
		if !m.On() || (m.Kind != exits.KindTailscale && m.Kind != exits.KindZeroTier) {
			return nil, exits.ErrMeshLogin
		}
		if status.Phase != "running" {
			return nil, errors.New("core is not running")
		}
		ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
		defer cancel()
		raw, err := login(ctx, "mesh:"+id)
		if err != nil {
			return nil, exits.ErrMeshLogin
		}
		u, err := url.Parse(raw)
		if err != nil || u.Scheme != "https" || u.Hostname() == "" {
			return nil, exits.ErrMeshLogin
		}
		return map[string]string{"url": raw}, nil
	}
	return nil, exits.ErrMeshID
}

// warpVia is what WARP connects through in the running core, or "".
func warpVia(ctx context.Context, status router.Status) string {
	if status.Phase != "running" {
		return ""
	}
	p, err := router.LoadProfile(status.Intent, router.Sources())
	if err != nil {
		return ""
	}
	return status.Intent.WARPRoute(selectableProfile(ctx, p)).Via
}

// registerWARP registers a device, or gives the saved one a key for another protocol. The saved
// device goes only once its successor is there; why a registration failed is kept for the page.
// It asks through via, WARP's own 经由, while the core has it: the way the house goes may lead
// through the very device being replaced.
func (s *app) registerWARP(ctx context.Context, running bool, via string, args exitArgs) error {
	ctx, cancel := context.WithTimeout(ctx, exits.WarpTimeout)
	defer cancel()
	held, saved := router.ReadWARP()
	var a exits.Account
	var err error
	asked, another := false, !saved || args.Again
	ask := func(c *http.Client) bool {
		asked = true
		if another {
			a, err = exits.Register(ctx, c, args.Protocol)
		} else if a, err = exits.Switch(ctx, c, held, args.Protocol); exits.Undecided(err) {
			rekey(ctx, c, held)
		}
		return err == nil
	}
	if via == subscription.Direct {
		running = false
	} else if via != "" {
		s.places.borrow(ctx, via, ask)
	}
	if !asked {
		ask(chainClient(running))
	}
	if err == nil {
		err = router.SaveWARP(a)
	}
	if err != nil && another && !errors.Is(err, context.Canceled) {
		_ = router.SaveWARPFailure(router.WARPFailure{Error: err.Error(), At: time.Now()})
	}
	return err
}

// rekey gives the saved device a new key for the protocol it has: the service may have taken the one
// for another protocol although no answer came. Failing that, the page offers another registration.
func rekey(ctx context.Context, c *http.Client, held exits.Account) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), exits.WarpTimeout)
	defer cancel()
	a, err := exits.Switch(ctx, c, held, held.Protocol)
	if err == nil {
		err = router.SaveWARP(a)
	}
	if err != nil {
		_ = router.SaveWARPFailure(router.WARPFailure{Error: err.Error(), At: time.Now()})
	}
}

// warpWait bounds each request of a check: the first one also brings WARP's own connection up.
const warpWait = 10 * time.Second

// checkWARP asks where traffic through WARP leaves, and measures a request through it.
func (s *app) checkWARP(ctx context.Context, measure func(context.Context, string, string, time.Duration) (control.Latency, error)) (warpCheck, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	var e exitplace.Exit
	if !s.places.borrow(ctx, router.WARP, func(c *http.Client) bool {
		var ok bool
		e, ok = traces(ctx, c, exitplace.NodeTraces[:], warpWait, nil)
		return ok
	}) {
		return warpCheck{}, exits.ErrWarpCheck
	}
	e.At = time.Now().Unix()
	s.places.keep(subscription.Regions(), warpExit, e)
	defer s.places.store.Save()
	out := warpCheck{IP: e.IP, Country: e.Country}
	if l, err := measure(ctx, router.WARP, router.ReadLatency(ctx).URL, warpWait); err == nil {
		out.Delay = l.Delay
	}
	lang := pagesLang(ctx)
	if exitplace.Placeable(subscription.Regions(), e.Country) && s.places.store.Read().Unnamed(e.IP, lang) {
		s.places.ask(ctx, "single", router.WARP, http.MethodGet, exitplace.CityURL(e.IP, lang), nil, lang, oneCity)
	}
	if p, ok := s.places.store.Read().Places[e.IP]; ok && p.Country == e.Country {
		out.City = p.City
	}
	return out, nil
}

// exitWrite registers or checks WARP, fetches VPN Gate's list again, signs a network in, or keeps or forgets a
// network's key. What changes the configuration starts the core's refresh.
func (s *app) exitWrite(ctx context.Context, status router.Status, r request) (any, error) {
	var args exitArgs
	if len(r.Args) > 0 {
		d := json.NewDecoder(strings.NewReader(string(r.Args)))
		d.DisallowUnknownFields()
		if d.Decode(&args) != nil {
			return nil, errors.New("invalid request")
		}
	}
	running := status.Phase == "running"
	switch r.Action {
	case "warp_register":
		return s.runJob("exits", "exits/warp", func(ctx context.Context) (json.RawMessage, error) {
			before, _ := router.ReadWARP()
			err := s.registerWARP(ctx, running, warpVia(ctx, status), args)
			if now, _ := router.ReadWARP(); now.PrivateKey != before.PrivateKey {
				s.m.Refresh("")
			}
			if err != nil {
				return nil, err
			}
			return json.Marshal(map[string]any{"warp": warpState()})
		})
	case "warp_check":
		if !running {
			return nil, errors.New("core is not running")
		}
		return s.runJob("warp_check", "exits/warp_check", func(ctx context.Context) (json.RawMessage, error) {
			// WARP may have been turned on just now: the core takes the saved configuration first.
			for range 30 {
				if st := s.m.StatusView(); st.Phase != "running" || st.Applied == st.Intent.Revision {
					break
				}
				select {
				case <-ctx.Done():
					return nil, ctx.Err()
				case <-time.After(500 * time.Millisecond):
				}
			}
			check, err := s.checkWARP(ctx, s.sys.Client().Measure)
			if err != nil {
				return nil, err
			}
			return json.Marshal(check)
		})
	case "vpngate_refresh":
		return s.runJob("exits", "exits/vpngate", func(ctx context.Context) (json.RawMessage, error) {
			if err := refreshVPNGate(ctx, running); err != nil {
				return nil, err
			}
			s.m.Refresh("")
			var gate *router.VPNGateExit
			if x := s.m.Status().Intent.Policy.Exits; x != nil {
				gate = x.VPNGate
			}
			return json.Marshal(map[string]any{"vpngate": gateState(gate)})
		})
	case "mesh_login":
		return meshLogin(ctx, status, args.ID, s.sys.Client().MeshLogin)
	case "mesh_secret":
		if args.Secret == "" || len(args.Secret) > 512 || strings.ContainsFunc(args.Secret, unicode.IsControl) {
			return nil, exits.ErrMeshSecret
		}
		if err := router.SaveMeshSecret(args.ID, args.Secret); err != nil {
			return nil, exits.ErrMeshID
		}
		return map[string]bool{"saved": true}, nil
	case "mesh_remove":
		for _, m := range status.Intent.Policy.Mesh {
			if m.ID == args.ID {
				return nil, errors.New("network still in use")
			}
		}
		if err := router.RemoveMesh(args.ID); err != nil {
			return nil, exits.ErrMeshID
		}
		return map[string]bool{"removed": true}, nil
	}
	return nil, errors.New("unknown operation")
}

func refreshVPNGate(ctx context.Context, running bool) error {
	ctx, cancel := context.WithTimeout(ctx, exits.VPNGateTimeout)
	defer cancel()
	servers, err := exits.Fetch(ctx, chainClient(running))
	if err != nil {
		return err
	}
	old, _ := router.ReadVPNGate()
	return router.SaveVPNGate(router.VPNGateCache{FetchedAt: time.Now(), Servers: servers, Failed: old.Failed})
}

// keepVPNGate fetches VPN Gate's list again once an hour while the exit is enabled.
func (s *app) keepVPNGate(ctx context.Context, now time.Time) {
	st := s.m.Status()
	i := st.Intent
	if x := i.Policy.Exits; x == nil || x.VPNGate == nil || !x.VPNGate.Enabled {
		return
	}
	if c, ok := router.ReadVPNGate(); ok && now.Sub(c.FetchedAt) < time.Hour {
		return
	}
	_, _ = s.runJob("exits", "exits/vpngate", func(ctx context.Context) (json.RawMessage, error) {
		if err := refreshVPNGate(ctx, st.Phase == "running"); err != nil {
			return nil, err
		}
		s.m.Refresh("")
		return nil, nil
	})
}
