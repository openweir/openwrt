package exits

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestMeshOutbound(t *testing.T) {
	for _, c := range []struct {
		network Network
		secret  string
		want    map[string]any
	}{
		{
			Network{ID: "home", Name: "家里", Kind: KindTailscale, Hostname: "router", ControlURL: "https://hs.example.com", Dialer: "节点选择"},
			"tskey-auth-k123-abc",
			map[string]any{
				"name": "家里", "type": "tailscale", "state-dir": "mesh/home", "hostname": "router", "auth-key": "tskey-auth-k123-abc",
				"control-url": "https://hs.example.com", "accept-routes": true, "udp": true, "dialer-proxy": "节点选择",
			},
		},
		{
			Network{ID: "home", Name: "家里", Kind: KindTailscale},
			"",
			map[string]any{"name": "家里", "type": "tailscale", "state-dir": "mesh/home", "accept-routes": true, "udp": true},
		},
		{
			Network{ID: "office", Name: "公司", Kind: KindZeroTier, NetworkID: "8056C2E21C000001", Hostname: "ignored"},
			"",
			map[string]any{"name": "公司", "type": "zerotier", "network": "8056c2e21c000001", "state-dir": "mesh/office", "udp": true},
		},
		{
			Network{ID: "lab", Name: "实验室", Kind: KindEasyTier, NetworkName: "lab", Peers: []string{"tcp://peer.example.com:11010"},
				IPv4: "10.144.144.2/24", Hostname: "router", Dialer: "自动选择"},
			"s3cret",
			map[string]any{
				"name": "实验室", "type": "easytier", "network-name": "lab", "network-secret": "s3cret",
				"peers": []string{"tcp://peer.example.com:11010"}, "ipv4": "10.144.144.2/24", "hostname": "router",
				"state-dir": "mesh/lab", "no-listener": true, "enable-exit-node": false, "udp": true, "dialer-proxy": "自动选择",
			},
		},
		{
			Network{ID: "lab", Name: "实验室", Kind: KindEasyTier, NetworkName: "lab", Peers: []string{"udp://198.51.100.7:11010"}},
			"s3cret",
			map[string]any{
				"name": "实验室", "type": "easytier", "network-name": "lab", "network-secret": "s3cret",
				"peers": []string{"udp://198.51.100.7:11010"}, "dhcp": true, "state-dir": "mesh/lab",
				"no-listener": true, "enable-exit-node": false, "udp": true,
			},
		},
	} {
		if err := CheckNetwork(c.network, c.secret); err != nil {
			t.Errorf("%+v: %v", c.network, err)
		}
		if got := MeshOutbound(c.network, c.secret, MeshStateDir(c.network.ID)); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%+v:\n got %v\nwant %v", c.network, got, c.want)
		}
	}
	if MeshOutbound(Network{ID: "x", Name: "x", Kind: "wireguard"}, "", "mesh/x") != nil {
		t.Fatal("an outbound of an unknown kind")
	}
}

func TestCheckNetwork(t *testing.T) {
	tailscale := Network{ID: "a1", Name: "家里", Kind: KindTailscale}
	zerotier := Network{ID: "a2", Name: "公司", Kind: KindZeroTier, NetworkID: "8056c2e21c000001"}
	easytier := Network{ID: "a3", Name: "实验室", Kind: KindEasyTier, NetworkName: "lab", Peers: []string{"tcp://198.51.100.7:11010"}}
	edit := func(n Network, f func(*Network)) Network {
		n.Peers = append([]string(nil), n.Peers...)
		f(&n)
		return n
	}
	for _, c := range []struct {
		network Network
		secret  string
		want    error
	}{
		{tailscale, "", nil},
		{tailscale, "tskey-auth-kAbCd1CNTRL-0123456789abcdef", nil},
		{tailscale, "tskey-client-kAbCd1CNTRL-secret?ephemeral=false&preauthorized=true", nil},
		{tailscale, "0123456789abcdef0123456789abcdef0123456789abcdef", ErrMeshAuthKey},
		{edit(tailscale, func(n *Network) { n.ControlURL = "https://hs.example.com:8443" }), "0123456789abcdef0123456789abcdef0123456789abcdef", nil},
		{tailscale, "tskey auth", ErrMeshAuthKey},
		{edit(tailscale, func(n *Network) { n.ControlURL = "http://hs.example.com" }), "", ErrMeshControlURL},
		{edit(tailscale, func(n *Network) { n.Hostname = "my-router" }), "", nil},
		{edit(tailscale, func(n *Network) { n.Hostname = "my router" }), "", ErrMeshHostname},
		{edit(tailscale, func(n *Network) { n.Kind = "wireguard" }), "", ErrMeshKind},
		{edit(tailscale, func(n *Network) { n.ID = "../etc" }), "", ErrMeshID},
		{edit(tailscale, func(n *Network) { n.ID = "" }), "", ErrMeshID},
		{edit(tailscale, func(n *Network) { n.ID = strings.Repeat("a", 65) }), "", ErrMeshID},
		{edit(tailscale, func(n *Network) { n.Name = "" }), "", ErrMeshName},
		{edit(tailscale, func(n *Network) { n.Name = " 家里" }), "", ErrMeshName},
		{edit(tailscale, func(n *Network) { n.Name = "a,b" }), "", ErrMeshName},
		{edit(tailscale, func(n *Network) { n.Name = "a\nb" }), "", ErrMeshName},
		{edit(tailscale, func(n *Network) { n.Name = "DIRECT" }), "", ErrMeshName},
		{edit(tailscale, func(n *Network) { n.Name = strings.Repeat("网", 65) }), "", ErrMeshName},
		{edit(tailscale, func(n *Network) { n.Dialer = "REJECT" }), "", ErrMeshDialer},
		{edit(tailscale, func(n *Network) { n.Dialer = "a,b" }), "", ErrMeshDialer},
		{zerotier, "", nil},
		{edit(zerotier, func(n *Network) { n.NetworkID = "8056c2e21c00000" }), "", ErrMeshNetworkID},
		{edit(zerotier, func(n *Network) { n.Hostname = "not used" }), "", nil},
		{easytier, "s3cret", nil},
		{easytier, "", ErrMeshSecretMissing},
		{easytier, "s3\ncret", ErrMeshSecret},
		{easytier, strings.Repeat("s", 257), ErrMeshSecret},
		{edit(easytier, func(n *Network) { n.NetworkName = "" }), "s3cret", ErrMeshNetworkName},
		{edit(easytier, func(n *Network) { n.NetworkName = " lab" }), "s3cret", ErrMeshNetworkName},
		{edit(easytier, func(n *Network) { n.Peers = nil }), "s3cret", ErrMeshPeersMissing},
		{edit(easytier, func(n *Network) { n.Peers = append(n.Peers, "faketcp://198.51.100.7:11013") }), "s3cret", ErrMeshPeer},
		{edit(easytier, func(n *Network) { n.Peers = []string{"tcp://user@198.51.100.7:11010"} }), "s3cret", ErrMeshPeer},
		{edit(easytier, func(n *Network) { n.Peers = []string{"tcp://:11010"} }), "s3cret", ErrMeshPeer},
		{edit(easytier, func(n *Network) { n.Peers = []string{"tcp://198.51.100.7:70000"} }), "s3cret", ErrMeshPeer},
		{edit(easytier, func(n *Network) { n.Peers = []string{"wss://[2001:db8::1]:443/path", "txt://peers.example.com"} }), "s3cret", nil},
		{edit(easytier, func(n *Network) { n.IPv4 = "10.144.144.2/24" }), "s3cret", nil},
		{edit(easytier, func(n *Network) { n.IPv4 = "10.144.144.2" }), "s3cret", ErrMeshIPv4},
		{edit(easytier, func(n *Network) { n.IPv4 = "fd00::2/64" }), "s3cret", ErrMeshIPv4},
	} {
		if err := CheckNetwork(c.network, c.secret); err != c.want {
			t.Errorf("%+v %q: %v, want %v", c.network, c.secret, err, c.want)
		}
	}
}

func TestCheckHelpers(t *testing.T) {
	for name, want := range map[string]bool{
		"router": true, "OpenWrt-1": true, "a": true, strings.Repeat("a", 63): true,
		"": false, "-router": false, "router-": false, "my_router": false, "路由器": false, "a.b": false, strings.Repeat("a", 64): false,
	} {
		if got := CheckHostname(name) == nil; got != want {
			t.Errorf("CheckHostname(%q) = %v", name, got)
		}
	}
	for raw, want := range map[string]bool{
		"https://hs.example.com": true, "https://hs.example.com:8443/": true, "https://[2001:db8::1]": true,
		"http://hs.example.com": false, "https://": false, "https://user:pw@hs.example.com": false,
		"https://hs.example.com/?a=b": false, "https://hs.example.com/#x": false, "https://hs.example.com:0": false,
		"hs.example.com": false, "https:hs.example.com": false,
	} {
		if got := CheckControlURL(raw) == nil; got != want {
			t.Errorf("CheckControlURL(%q) = %v", raw, got)
		}
	}
	for id, want := range map[string]bool{
		"8056c2e21c000001": true, "8056C2E21C000001": true, "ff00000000000000": true, "ff0123456789abcd": true,
		"0000000000000000": false, "0000000000000001": false, "ffffffffff000001": true, "ff12345678000001": true,
		"0000000000ffffff": false, "ffabcdef01000001": true, "8056c2e21c00000": false, "8056c2e21c0000011": false,
		"8056c2e21c00000g": false, "+056c2e21c000001": false, "0x56c2e21c000001": false,
	} {
		if got := CheckZeroTierNetworkID(id) == nil; got != want {
			t.Errorf("CheckZeroTierNetworkID(%q) = %v", id, got)
		}
	}
	if CheckZeroTierNetworkID("fe12345678000001") != nil || CheckZeroTierNetworkID("0012345678000001") != nil {
		t.Error("a controller address that is not reserved")
	}
	for key, want := range map[string]bool{
		"tskey-auth-k1": true, "tskey-": false, "tskey-a\tb": false, "hskey-auth-abcdef": false, strings.Repeat("k", 513): false,
	} {
		if got := CheckAuthKey(key, "") == nil; got != want {
			t.Errorf("CheckAuthKey(%q) = %v", key, got)
		}
	}
	if CheckAuthKey("hskey-auth-abcdef", "https://hs.example.com") != nil {
		t.Error("Headscale's key refused")
	}
}

func TestSupported(t *testing.T) {
	const mib = 1 << 20
	for _, c := range []struct {
		kind, arch string
		mem        uint64
		ok         bool
		warning    string
	}{
		{KindZeroTier, "mipsle", 64 * mib, true, ""},
		{KindZeroTier, "arm64", 0, true, ""},
		{KindTailscale, "mips", 490 * mib, true, ""},
		{KindTailscale, "arm", 240 * mib, true, MeshMemoryLow},
		{KindTailscale, "amd64", 0, true, ""},
		{KindEasyTier, "arm64", 1953 * mib, true, ""},
		{KindEasyTier, "amd64", 240 * mib, true, MeshMemoryLow},
		{KindEasyTier, "arm", 1953 * mib, false, MeshArchUnsupported},
		{KindEasyTier, "mipsle", 240 * mib, false, MeshArchUnsupported},
		{KindEasyTier, "riscv64", 0, false, MeshArchUnsupported},
		{"wireguard", "amd64", 0, false, "mesh_kind_unknown"},
	} {
		if ok, warning := Supported(c.kind, c.arch, c.mem); ok != c.ok || warning != c.warning {
			t.Errorf("Supported(%s, %s, %d) = %v, %q", c.kind, c.arch, c.mem, ok, warning)
		}
	}
}

func TestZeroTierNodeID(t *testing.T) {
	public := strings.Repeat("ab", 64)
	private := strings.Repeat("cd", 64)
	write := func(dir, name, text string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	dir := t.TempDir()
	if _, ok := ZeroTierNodeID(dir); ok {
		t.Fatal("a node id before the network started")
	}
	write(dir, "identity.secret", "a1b2c3d4e5:0:"+public+":"+private+"\n")
	if id, ok := ZeroTierNodeID(dir); !ok || id != "a1b2c3d4e5" {
		t.Fatalf("from the secret: %q, %v", id, ok)
	}
	write(dir, "identity.public", "A1B2C3D4E6:0:"+public)
	if id, ok := ZeroTierNodeID(dir); !ok || id != "a1b2c3d4e6" {
		t.Fatalf("from the public identity: %q, %v", id, ok)
	}
	for _, broken := range []string{"", "a1b2c3d4e5", "a1b2c3d4e5:1:" + public, "a1b2c3d4:0:" + public, "ff00000001:0:" + public,
		"0000000000:0:" + public, "a1b2c3d4eg:0:" + public} {
		dir := t.TempDir()
		write(dir, "identity.public", broken)
		if id, ok := ZeroTierNodeID(dir); ok {
			t.Errorf("%q: %q", broken, id)
		}
	}
}

func TestMeshJSON(t *testing.T) {
	n := Network{ID: "lab", Name: "实验室", Kind: KindEasyTier, NetworkName: "lab", Peers: []string{"tcp://198.51.100.7:11010"}, Dialer: "节点选择"}
	data, _ := json.Marshal(n)
	if string(data) != `{"id":"lab","name":"实验室","kind":"easytier","dialer":"节点选择","network_name":"lab","peers":["tcp://198.51.100.7:11010"]}` {
		t.Fatalf("network = %s", data)
	}
	var back Network
	if err := json.Unmarshal(data, &back); err != nil || !reflect.DeepEqual(back, n) {
		t.Fatalf("round trip: %+v, %v", back, err)
	}
	s := Secrets{AuthKey: "tskey-auth-k1", NetworkSecret: "s3cret"}
	data, _ = json.Marshal(s)
	if string(data) != `{"auth_key":"tskey-auth-k1","network_secret":"s3cret"}` {
		t.Fatalf("secrets = %s", data)
	}
	if s.For(KindTailscale) != "tskey-auth-k1" || s.For(KindEasyTier) != "s3cret" || s.For(KindZeroTier) != "" {
		t.Fatal("For")
	}
}
