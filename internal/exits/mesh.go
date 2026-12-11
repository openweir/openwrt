package exits

import (
	"io"
	"net/netip"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	KindTailscale = "tailscale"
	KindZeroTier  = "zerotier"
	KindEasyTier  = "easytier"

	MeshArchUnsupported = "mesh_arch_unsupported"
	MeshMemoryLow       = "mesh_memory_low"
)

// Network is a mesh network the user added, without its secret.
type Network struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Hostname string `json:"hostname,omitempty"`
	Dialer   string `json:"dialer,omitempty"`

	ControlURL  string   `json:"control_url,omitempty"`
	NetworkID   string   `json:"network_id,omitempty"`
	NetworkName string   `json:"network_name,omitempty"`
	Peers       []string `json:"peers,omitempty"`
	IPv4        string   `json:"ipv4,omitempty"`
}

type Secrets struct {
	AuthKey       string `json:"auth_key,omitempty"`
	NetworkSecret string `json:"network_secret,omitempty"`
}

// For is the secret MeshOutbound takes for kind.
func (s Secrets) For(kind string) string {
	switch kind {
	case KindTailscale:
		return s.AuthKey
	case KindEasyTier:
		return s.NetworkSecret
	}
	return ""
}

// MeshStateDir is the network's state directory relative to mihomo's home, which mihomo
// keeps state-dir inside of.
func MeshStateDir(id string) string {
	return path.Join("mesh", id)
}

// MeshOutbound is the network as mihomo's outbound of its kind, nil for an unknown kind.
// It only goes out: no peer connects to it and it is no one's exit node.
func MeshOutbound(n Network, secret, stateDir string) map[string]any {
	o := map[string]any{"name": n.Name, "type": n.Kind, "state-dir": stateDir, "udp": true}
	switch n.Kind {
	case KindTailscale:
		// Routes other devices announce reach through this outbound only, not the router's table.
		o["accept-routes"] = true
		setNonEmpty(o, "control-url", n.ControlURL)
		setNonEmpty(o, "auth-key", secret)
	case KindZeroTier:
		o["network"] = strings.ToLower(n.NetworkID)
	case KindEasyTier:
		o["network-name"] = n.NetworkName
		o["network-secret"] = secret
		o["peers"] = slices.Clone(n.Peers)
		o["no-listener"] = true
		o["enable-exit-node"] = false
		if n.IPv4 != "" {
			o["ipv4"] = n.IPv4
		} else {
			o["dhcp"] = true
		}
	default:
		return nil
	}
	if n.Kind != KindZeroTier {
		setNonEmpty(o, "hostname", n.Hostname)
	}
	setNonEmpty(o, "dialer-proxy", n.Dialer)
	return o
}

func setNonEmpty(o map[string]any, key, value string) {
	if value != "" {
		o[key] = value
	}
}

// CheckNetwork checks the network and its secret as the user entered them.
func CheckNetwork(n Network, secret string) error {
	if n.Kind != KindTailscale && n.Kind != KindZeroTier && n.Kind != KindEasyTier {
		return ErrMeshKind
	}
	if !validMeshID(n.ID) {
		return ErrMeshID
	}
	if !validName(n.Name, 64) || slices.Contains(builtinTargets, n.Name) || n.Name == "GLOBAL" {
		return ErrMeshName
	}
	if n.Dialer != "" && (!validName(n.Dialer, 256) || slices.Contains(builtinTargets, n.Dialer)) {
		return ErrMeshDialer
	}
	if n.Hostname != "" && n.Kind != KindZeroTier {
		if err := CheckHostname(n.Hostname); err != nil {
			return err
		}
	}
	switch n.Kind {
	case KindTailscale:
		if n.ControlURL != "" {
			if err := CheckControlURL(n.ControlURL); err != nil {
				return err
			}
		}
		if secret != "" {
			return CheckAuthKey(secret, n.ControlURL)
		}
	case KindZeroTier:
		return CheckZeroTierNetworkID(n.NetworkID)
	case KindEasyTier:
		if !validName(n.NetworkName, 128) {
			return ErrMeshNetworkName
		}
		if secret == "" {
			return ErrMeshSecretMissing
		}
		if len(secret) > 256 || !printable(secret) {
			return ErrMeshSecret
		}
		if len(n.Peers) == 0 {
			return ErrMeshPeersMissing
		}
		for _, p := range n.Peers {
			if !validPeer(p) {
				return ErrMeshPeer
			}
		}
		if n.IPv4 != "" {
			if prefix, err := netip.ParsePrefix(n.IPv4); err != nil || !prefix.Addr().Is4() {
				return ErrMeshIPv4
			}
		}
	}
	return nil
}

var builtinTargets = []string{"DIRECT", "REJECT", "REJECT-DROP", "PASS", "COMPATIBLE"}

func validMeshID(id string) bool {
	if id == "" || len(id) > 64 {
		return false
	}
	for _, c := range []byte(id) {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

// validName holds a name to what a rule line and a group's member list can carry.
func validName(name string, limit int) bool {
	return name != "" && strings.TrimSpace(name) == name && utf8.RuneCountInString(name) <= limit &&
		printable(name) && !strings.Contains(name, ",")
}

func printable(text string) bool {
	return utf8.ValidString(text) && !strings.ContainsFunc(text, unicode.IsControl)
}

// CheckHostname takes a DNS label: letters, digits and inner hyphens, at most 63.
func CheckHostname(name string) error {
	if name == "" || len(name) > 63 || name[0] == '-' || name[len(name)-1] == '-' {
		return ErrMeshHostname
	}
	for _, c := range []byte(name) {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '-') {
			return ErrMeshHostname
		}
	}
	return nil
}

// CheckControlURL takes the https origin of a control server such as Headscale.
func CheckControlURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 256 || u.Scheme != "https" || u.Hostname() == "" || u.User != nil ||
		u.RawQuery != "" || u.Fragment != "" || u.Opaque != "" {
		return ErrMeshControlURL
	}
	if port := u.Port(); port != "" {
		if n, err := strconv.Atoi(port); err != nil || n <= 0 || n > 0xffff {
			return ErrMeshControlURL
		}
	}
	return nil
}

// CheckAuthKey takes Tailscale's keys ("tskey-…", OAuth secrets with their "?…" options),
// and with a control server of one's own, any key it may issue.
func CheckAuthKey(key, controlURL string) error {
	if len(key) < 8 || len(key) > 512 {
		return ErrMeshAuthKey
	}
	for _, c := range []byte(key) {
		if c <= ' ' || c >= 0x7f {
			return ErrMeshAuthKey
		}
	}
	if controlURL == "" && !strings.HasPrefix(key, "tskey-") {
		return ErrMeshAuthKey
	}
	return nil
}

// CheckZeroTierNetworkID takes 16 hex digits whose controller address zerotier-go accepts.
func CheckZeroTierNetworkID(id string) error {
	if len(id) != 16 {
		return ErrMeshNetworkID
	}
	n, err := strconv.ParseUint(id, 16, 64)
	if err != nil || n == 0 {
		return ErrMeshNetworkID
	}
	if n>>56 != 0xff && reservedNode(n>>24) {
		return ErrMeshNetworkID
	}
	return nil
}

func reservedNode(address uint64) bool {
	address &= 1<<40 - 1
	return address == 0 || address>>32 == 0xff
}

var peerSchemes = []string{"tcp", "udp", "ws", "wss", "quic", "wg", "txt", "srv", "http", "https"}

func validPeer(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 512 || !printable(raw) || strings.ContainsAny(raw, " \t") ||
		!slices.Contains(peerSchemes, u.Scheme) || u.Hostname() == "" || u.User != nil {
		return false
	}
	if port := u.Port(); port != "" {
		if n, err := strconv.Atoi(port); err != nil || n <= 0 || n > 0xffff {
			return false
		}
	}
	return true
}

// lowMemory is MemTotal below which Tailscale and EasyTier get a warning; the kernel keeps
// part of a 512 MiB board for itself, so its MemTotal reads about 490 MiB.
const lowMemory = 448 << 20

// Supported reports whether kind may run on the router, and a warning code when it may but
// should not be expected to run well. memTotalBytes 0 means unknown.
func Supported(kind, goarch string, memTotalBytes uint64) (bool, string) {
	switch kind {
	case KindZeroTier:
		return true, ""
	case KindEasyTier:
		// EasyTier is WebAssembly; wazero compiles it only on these, and interprets it too slowly elsewhere.
		if goarch != "amd64" && goarch != "arm64" {
			return false, MeshArchUnsupported
		}
	case KindTailscale:
	default:
		return false, ErrMeshKind.Error()
	}
	if memTotalBytes != 0 && memTotalBytes < lowMemory {
		return true, MeshMemoryLow
	}
	return true, ""
}

// ZeroTierNodeID is the 10-hex node address in the identity zerotier-go keeps in the
// outbound's state directory, there once the network has started.
func ZeroTierNodeID(stateDir string) (string, bool) {
	for _, name := range []string{"identity.public", "identity.secret"} {
		file, err := os.Open(filepath.Join(stateDir, name))
		if err != nil {
			continue
		}
		head, _ := io.ReadAll(io.LimitReader(file, 1024))
		_ = file.Close()
		parts := strings.Split(strings.TrimSpace(string(head)), ":")
		if len(parts) < 3 || len(parts[0]) != 10 || parts[1] != "0" {
			continue
		}
		address, err := strconv.ParseUint(parts[0], 16, 64)
		if err != nil || reservedNode(address) {
			continue
		}
		return strings.ToLower(parts[0]), true
	}
	return "", false
}
