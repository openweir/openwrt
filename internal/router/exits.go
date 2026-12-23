package router

import (
	"encoding/json"
	"os"
	"path/filepath"
	"time"

	"github.com/openweir/openwrt/internal/exits"
	"github.com/openweir/openwrt/internal/subscription"
)

// Where the exits keep what they learn: the WARP device and the networks' keys on flash, private;
// VPN Gate's list in memory, fetched again after an hour; each network's identity under MeshDir,
// which the core reaches as mesh/ in its home.
var (
	ExitsDir    = Root + "/exits"
	MeshDir     = Root + "/mesh"
	VPNGateList = RunDir + "/vpngate.json"
)

// VPNGateCache is VPN Gate's list as the router last fetched it.
type VPNGateCache struct {
	FetchedAt time.Time            `json:"fetched_at"`
	Servers   []exits.Server       `json:"servers"`
	Failed    map[string]time.Time `json:"failed,omitempty"`
}

func ReadWARP() (exits.Account, bool) {
	var a exits.Account
	b, err := os.ReadFile(filepath.Join(ExitsDir, "warp.json"))
	if err != nil || json.Unmarshal(b, &a) != nil || a.Validate() != nil {
		return exits.Account{}, false
	}
	return a, true
}

// SaveWARP keeps a registered device, and forgets why an earlier registration failed.
func SaveWARP(a exits.Account) error {
	b, err := json.Marshal(a)
	if err != nil {
		return err
	}
	if err = Atomic(filepath.Join(ExitsDir, "warp.json"), b, 0600); err == nil {
		_ = os.Remove(warpFailurePath())
	}
	return err
}

func ReadVPNGate() (VPNGateCache, bool) {
	var c VPNGateCache
	b, err := os.ReadFile(VPNGateList)
	if err != nil || json.Unmarshal(b, &c) != nil {
		return VPNGateCache{}, false
	}
	return c, true
}

func SaveVPNGate(c VPNGateCache) error {
	b, err := json.Marshal(c)
	if err != nil {
		return err
	}
	return Atomic(VPNGateList, b, 0600)
}

func meshSecretPath(id string) string { return filepath.Join(ExitsDir, "mesh-"+id+".secret") }

func ReadMeshSecret(id string) string {
	b, _ := os.ReadFile(meshSecretPath(id))
	return string(b)
}

func SaveMeshSecret(id, secret string) error {
	if !meshID.MatchString(id) {
		return os.ErrInvalid
	}
	return Atomic(meshSecretPath(id), []byte(secret), 0600)
}

// RemoveMesh forgets a network: its key and its identity.
func RemoveMesh(id string) error {
	if !meshID.MatchString(id) {
		return os.ErrInvalid
	}
	_ = os.Remove(meshSecretPath(id))
	return os.RemoveAll(filepath.Join(MeshDir, id))
}

// VPNGateServers are the servers the VPN Gate exit picks from the cached list.
func VPNGateServers(v *VPNGateExit) []exits.Server {
	c, ok := ReadVPNGate()
	if !ok || v == nil {
		return nil
	}
	countries := v.Countries
	if len(countries) == 0 {
		countries = []string{exits.DefaultCountry}
	}
	count := v.Count
	if count == 0 {
		count = exits.DefaultCount
	}
	return exits.Pick(c.Servers, countries, count, c.Failed)
}

// addExits adds the router's exits and networks to a configuration: their outbounds, VPN Gate's group,
// and their names as rule targets. An exit without its device or list, or a network without its key,
// is left out; rules to it wait.
func addExits(policy Policy, warp WARPRoute, proxies []obj, groups []obj, available, targets map[string]bool, fallback string) ([]obj, []obj) {
	dialer := func(via string) string {
		if via == "" {
			return ""
		}
		if !available[via] {
			via = fallback
		}
		if via == subscription.Direct || via == subscription.Reject {
			return ""
		}
		return coreTarget(via)
	}
	if a, ok := ReadWARP(); ok && warp.Ready {
		if o := exits.Outbound(a, WARP, dialer(warp.Via)); o != nil {
			proxies = append(proxies, obj(o))
			available[WARP], targets[WARP] = true, true
		}
	}
	if x := policy.Exits; x != nil {
		if v := x.VPNGate; v != nil && v.Enabled {
			if servers := VPNGateServers(v); len(servers) > 0 {
				var names []string
				for _, o := range exits.Outbounds(servers, dialer(v.Via)) {
					proxies = append(proxies, obj(o))
					names = append(names, o["name"].(string))
				}
				mode := v.Mode
				if mode == "" {
					mode = exits.ModeSite
				}
				groups = append(groups, obj(exits.Group("exit:vpngate", names, mode)))
				available["exit:vpngate"], targets["exit:vpngate"] = true, true
			}
		}
	}
	for _, m := range policy.Mesh {
		if !m.On() {
			continue
		}
		n := exits.Network{ID: m.ID, Name: "mesh:" + m.ID, Kind: m.Kind, Hostname: m.Hostname, Dialer: dialer(m.Via), ControlURL: m.ControlURL, Peers: m.Peers}
		if m.Kind == exits.KindZeroTier {
			n.NetworkID = m.Network
		} else {
			n.NetworkName = m.Network
		}
		secret := ReadMeshSecret(m.ID)
		if m.Kind == exits.KindEasyTier && secret == "" {
			continue
		}
		if o := exits.MeshOutbound(n, secret, exits.MeshStateDir(m.ID)); o != nil {
			proxies = append(proxies, obj(o))
			available["mesh:"+m.ID], targets["mesh:"+m.ID] = true, true
		}
	}
	return proxies, groups
}

// meshKey names the networks the core runs: the core keeps a replaced network's node alive until it
// is collected, so a change starts the core again instead of reloading it.
func meshKey(i Intent) string {
	b, _ := json.Marshal(i.Policy.Mesh)
	return string(b)
}
