package proxyspec

import (
	"errors"
	"testing"
)

func TestRouterUnsafeOptionsAreRejected(t *testing.T) {
	base := map[string]any{"type": "naive", "server": "node.example", "port": 443}
	for k, v := range map[string]any{"interface-name": "wan", "routing-mark": 255, "certificate": "/tmp/local.pem", "dialer-proxy": 1, "plugin-path": "/usr/sbin/tool", "smux": map[string]any{"dialer-proxy": "other"}, "tls-opts": map[string]any{"key-file": "/etc/key"}} {
		base[k] = v
		if e := Safe(base); !errors.Is(e, ErrOption) {
			t.Fatalf("accepted %s", k)
		}
		delete(base, k)
	}
	if Safe(map[string]any{"type": "anytls", "server": "n.example", "port": 443, "reality-opts": map[string]any{"public-key": "a", "short-id": "b"}}) != nil {
		t.Fatal("safe option refused")
	}
}

func TestChainsKeepTheirDialerName(t *testing.T) {
	if e := Safe(map[string]any{"type": "http", "server": "exit.example", "port": 443, "dialer-proxy": "Front"}); e != nil {
		t.Fatal("chained node rejected", e)
	}
	if !Unsafe("interface-name", "wan") || !Unsafe("routing-mark", 1) || Unsafe("dialer-proxy", "Front") || Unsafe("udp", true) {
		t.Fatal("router-safety policy changed")
	}
	// Safety alone: completeness is the converter's concern.
	if Safe(map[string]any{"type": "vless", "server": "v.example"}) != nil || !errors.Is(Safe(map[string]any{"type": "direct"}), ErrProtocol) {
		t.Fatal("policy mixes safety with completeness")
	}
}

const openVPNCA = `-----BEGIN CERTIFICATE-----
MIIBEjCBugIJAMfaleNEZpkhMAoGCCqGSM49BAMCMBIxEDAOBgNVBAMMB3Rlc3Qt
Y2EwHhcNMjYxMjE5MTczMjUxWhcNMzYxMjE2MTczMjUxWjASMRAwDgYDVQQDDAd0
ZXN0LWNhMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEW+Ij1U9v3ZAiYPB8oqyP
EeYq1tNTCCXkof1+ZhogYRWJZFb4UxYT3h8RSTjraHgAP5kxb5qC0yu9tIneGJ+n
ZDAKBggqhkjOPQQDAgNHADBEAiAKZRY0Ewcn96YDBb1g+bYoMe/BkIg6/EfZHFsK
Tg5Q0wIgWSr1+IJ+yNq7PTWWi724zUAp16yPaC6omyErJ+R7Ad4=
-----END CERTIFICATE-----`

const masqueKey = "MHcCAQEEIDMYdC36hp7Yl0vvxY1VKz4UDMlHrt4zY3EItA9LnbeBoAoGCCqGSM49AwEHoUQDQgAEW+Ij1U9v3ZAiYPB8oqyPEeYq1tNTCCXkof1+ZhogYRWJZFb4UxYT3h8RSTjraHgAP5kxb5qC0yu9tIneGJ+nZA=="
const masquePub = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEW+Ij1U9v3ZAiYPB8oqyPEeYq1tNTCCXkof1+ZhogYRWJZFb4UxYT3h8RSTjraHgAP5kxb5qC0yu9tIneGJ+nZA=="

func TestCoreClientProtocolsAreAllowed(t *testing.T) {
	for _, v := range []map[string]any{
		{"type": "sudoku", "key": "fixture-key"},
		{"type": "trusttunnel", "username": "u", "password": "fixture-password"},
		{"type": "shadowquic", "username": "u", "password": "fixture-password"},
		{"type": "gost-relay", "username": "u", "password": "fixture-password"},
		{"type": "masque", "private-key": masqueKey, "public-key": masquePub, "ip": "172.16.0.2"},
		{"type": "openvpn", "ca": openVPNCA, "username": "u", "password": "fixture-password"},
	} {
		v["server"], v["port"] = "host.example", 443
		if e := Safe(v); e != nil {
			t.Fatal(v["type"], e)
		}
	}
	for _, typ := range []string{"tailscale", "zerotier", "easytier"} {
		if e := Safe(map[string]any{"type": typ}); !errors.Is(e, ErrMesh) {
			t.Fatal(typ, e)
		}
	}
	for _, typ := range []string{"juicity", "vless-reverse", "direct", "dns", "reject", "rematch"} {
		if e := Safe(map[string]any{"type": typ}); !errors.Is(e, ErrProtocol) {
			t.Fatal(typ, e)
		}
	}
}

func TestInlineKeysOnlyWhereTheCoreTakesThem(t *testing.T) {
	for _, v := range []map[string]any{
		{"type": "trojan", "private-key": masqueKey},
		{"type": "trusttunnel", "private-key": masqueKey},
		{"type": "hysteria2", "ca": openVPNCA},
		{"type": "openvpn", "tls-opts": map[string]any{"type": "openvpn", "ca": openVPNCA}},
		{"type": "masque", "tls-opts": map[string]any{"type": "masque", "private-key": masqueKey}},
	} {
		if e := Safe(v); !errors.Is(e, ErrOption) {
			t.Fatal(v["type"], e)
		}
	}
	if !Unsafe("ca", openVPNCA) {
		t.Fatal("accepted standalone ca")
	}
}
