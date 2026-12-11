package exits

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"
)

// The outbounds and groups as the pinned core reads them: OPENWEIR_DIAGNOSTIC_CORE names it.
func TestMihomoBuildsTheOutbounds(t *testing.T) {
	bin := os.Getenv("OPENWEIR_DIAGNOSTIC_CORE")
	if bin == "" {
		t.Skip("OPENWEIR_DIAGNOSTIC_CORE is not set")
	}
	_, client, _ := newCloudflare(t)
	masque, err := Register(context.Background(), client, ProtocolMASQUE)
	if err != nil {
		t.Fatal(err)
	}
	wireguard, err := Register(context.Background(), client, ProtocolWireGuard)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := os.ReadFile("testdata/vpngate.csv")
	list, err := Parse(body)
	if err != nil {
		t.Fatal(err)
	}
	servers := Pick(list, []string{"JP", "KR", "TH"}, 3, nil)
	var names []string
	for _, s := range servers {
		names = append(names, s.Name())
	}

	const via = "节点选择"
	proxies := []any{Outbound(masque, "WARP 出口", via), Outbound(wireguard, "WARP WireGuard", "")}
	for _, o := range Outbounds(servers, via) {
		proxies = append(proxies, o)
	}
	for _, n := range []struct {
		network Network
		secret  string
	}{
		{Network{ID: "home", Name: "家里", Kind: KindTailscale, Hostname: "router", ControlURL: "https://hs.example.com", Dialer: via}, "tskey-auth-k123-abc"},
		{Network{ID: "office", Name: "公司", Kind: KindZeroTier, NetworkID: "8056C2E21C000001", Dialer: via}, ""},
		{Network{ID: "lab", Name: "实验室", Kind: KindEasyTier, NetworkName: "lab", Peers: []string{"tcp://198.51.100.7:11010"}, Hostname: "router", Dialer: via}, "s3cret"},
		{Network{ID: "lab2", Name: "实验室 2", Kind: KindEasyTier, NetworkName: "lab", Peers: []string{"udp://198.51.100.7:11010"}, IPv4: "10.144.144.2/24"}, "s3cret"},
	} {
		if err := CheckNetwork(n.network, n.secret); err != nil {
			t.Fatal(err)
		}
		proxies = append(proxies, MeshOutbound(n.network, n.secret, MeshStateDir(n.network.ID)))
	}
	config := map[string]any{
		"log-level": "warning",
		"proxies":   proxies,
		"proxy-groups": []any{
			map[string]any{"name": via, "type": "select", "proxies": []string{"DIRECT"}},
			Group("VPN Gate 出口", names, ModeSite),
			Group("VPN Gate single", names, ModeSingle),
			Group("VPN Gate empty", nil, ModeSite),
		},
		"rules": []string{"MATCH,VPN Gate 出口"},
	}
	data, err := yaml.Marshal(config)
	if err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	path := filepath.Join(home, "config.yaml")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	out, err := exec.Command(bin, "-t", "-d", home, "-f", path).CombinedOutput()
	if err != nil || !strings.Contains(string(out), "test is successful") {
		t.Fatalf("%v\n%s", err, out)
	}
}
