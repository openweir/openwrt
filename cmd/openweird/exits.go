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

	"github.com/openweir/openwrt/internal/exits"
	"github.com/openweir/openwrt/internal/router"
)

// chainClient reaches Cloudflare and VPN Gate the way the house does: through the core's mixed port
// while it runs, directly otherwise.
func chainClient(running bool) *http.Client {
	t := &http.Transport{Proxy: nil, TLSHandshakeTimeout: 15 * time.Second, ResponseHeaderTimeout: 30 * time.Second}
	if running {
		t.Proxy = http.ProxyURL(&url.URL{Scheme: "http", Host: "127.0.0.1:" + strconv.Itoa(router.MixedPort)})
	}
	return &http.Client{Transport: t, Timeout: 90 * time.Second}
}

type warpView struct {
	Registered   bool   `json:"registered"`
	RegisteredAt string `json:"registered_at,omitempty"`
	ShortID      string `json:"short_id,omitempty"`
	Protocol     string `json:"protocol,omitempty"`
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
		return warpView{}
	}
	return warpView{Registered: true, RegisteredAt: a.RegisteredAt.Format(time.RFC3339), ShortID: a.ShortID(), Protocol: a.Protocol}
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
func exitsView(i router.Intent) map[string]any {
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
	mesh := map[string]meshView{}
	for _, m := range i.Policy.Mesh {
		v := meshView{HasSecret: router.ReadMeshSecret(m.ID) != "", Warning: platform[m.Kind].Warning}
		if m.Kind == exits.KindZeroTier {
			v.NodeID, _ = exits.ZeroTierNodeID(filepath.Join(router.MeshDir, m.ID))
		}
		mesh[m.ID] = v
	}
	return map[string]any{"warp": warpState(), "vpngate": gateState(gate), "mesh": mesh, "platform": platform}
}

type exitArgs struct {
	Protocol string `json:"protocol,omitempty"`
	ID       string `json:"id,omitempty"`
	Secret   string `json:"secret,omitempty"`
}

// exitWrite registers WARP, fetches VPN Gate's list again, or keeps or forgets a network's key. What
// changes the configuration starts the core's refresh.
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
			ctx, cancel := context.WithTimeout(ctx, exits.WarpTimeout)
			defer cancel()
			client := chainClient(running)
			a, ok := router.ReadWARP()
			var err error
			if ok {
				a, err = exits.Switch(ctx, client, a, args.Protocol)
			} else {
				a, err = exits.Register(ctx, client, args.Protocol)
			}
			if err != nil {
				return nil, err
			}
			if err = router.SaveWARP(a); err != nil {
				return nil, err
			}
			s.m.Refresh("")
			return json.Marshal(map[string]any{"warp": warpState()})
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
