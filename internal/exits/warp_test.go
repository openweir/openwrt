package exits

import (
	"context"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"net/http"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	deviceID    = "4f2c91d0-0000-4000-8000-000000000001"
	deviceToken = "t0k3n-0000-4000-8000-000000000001"
	wgPeer      = "bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo="
	regPath     = "/v0a4471/reg"
)

// cloudflare answers as the registration API does.
type cloudflare struct {
	t          *testing.T
	mu         sync.Mutex
	calls      []string
	bodies     []map[string]any
	key        string
	enabled    bool
	masquePeer string
	fail       func(w http.ResponseWriter, body map[string]any) bool
}

func newCloudflare(t *testing.T) (*cloudflare, *http.Client, *redirect) {
	t.Helper()
	peer, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, _ := x509.MarshalPKIXPublicKey(&peer.PublicKey)
	c := &cloudflare{t: t, masquePeer: string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der}))}
	client, r := loopback(t, c)
	return c, client, r
}

func (c *cloudflare) with(f func()) {
	c.mu.Lock()
	defer c.mu.Unlock()
	f()
}

func (c *cloudflare) body(i int) map[string]any {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.bodies[i]
}

func (c *cloudflare) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.calls = append(c.calls, r.Method+" "+r.URL.Path)
	if r.Header.Get("User-Agent") != "WARP for Android" || r.Header.Get("CF-Client-Version") != "a-6.35-4471" ||
		r.Header.Get("Content-Type") != "application/json; charset=UTF-8" {
		c.t.Errorf("%s %s: headers %v", r.Method, r.URL.Path, r.Header)
	}
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		c.t.Errorf("%s %s: body: %v", r.Method, r.URL.Path, err)
	}
	c.bodies = append(c.bodies, body)
	if c.fail != nil && c.fail(w, body) {
		return
	}
	switch {
	case r.Method == http.MethodPost && r.URL.Path == regPath:
		if r.Header.Get("Authorization") != "" {
			c.t.Error("registration sent a token")
		}
		c.key = body["key"].(string)
		c.answer(w, body["tunnel_type"].(string), true)
	case r.Method == http.MethodPatch && r.URL.Path == regPath+"/"+deviceID:
		if r.Header.Get("Authorization") != "Bearer "+deviceToken {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"success":false,"errors":[{"code":10000,"message":"Authentication error"}]}`))
			return
		}
		if enabled, ok := body["warp_enabled"]; ok {
			c.enabled = enabled.(bool)
			c.answer(w, "masque", false)
			return
		}
		c.key = body["key"].(string)
		c.answer(w, body["tunnel_type"].(string), false)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func (c *cloudflare) answer(w http.ResponseWriter, tunnel string, withToken bool) {
	peer := map[string]any{
		"public_key": wgPeer,
		"endpoint":   map[string]any{"v4": "162.159.192.7:0", "v6": "[2606:4700:d0::a29f:c007]:0", "host": "engage.cloudflareclient.com:2408"},
	}
	if tunnel == "masque" {
		peer = map[string]any{
			"public_key": c.masquePeer,
			"endpoint":   map[string]any{"v4": "162.159.198.1:0", "v6": "[2606:4700:103::1]:0"},
		}
	}
	device := map[string]any{
		"id":           deviceID,
		"key":          c.key,
		"tunnel_type":  tunnel,
		"warp_enabled": c.enabled,
		"created":      "2026-10-30T08:00:00.123456Z",
		"config": map[string]any{
			"client_id": "U4An",
			"peers":     []any{peer},
			"interface": map[string]any{"addresses": map[string]any{"v4": "172.16.0.2", "v6": "2606:4700:110:8a36::2"}},
		},
	}
	if withToken {
		device["token"] = deviceToken
	}
	_ = json.NewEncoder(w).Encode(device)
}

var created = time.Date(2026, 10, 30, 8, 0, 0, 123456000, time.UTC)

func TestRegisterMASQUE(t *testing.T) {
	fake, client, r := newCloudflare(t)
	a, err := Register(context.Background(), client, ProtocolMASQUE)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"POST https://api.cloudflareclient.com/v0a4471/reg", "PATCH https://api.cloudflareclient.com/v0a4471/reg/" + deviceID}
	if got := r.requests(); !slices.Equal(got, want) {
		t.Fatalf("requests = %v", got)
	}
	posted := fake.body(0)
	install, _ := posted["install_id"].(string)
	if posted["key_type"] != "secp256r1" || posted["tunnel_type"] != "masque" || posted["type"] != "Android" ||
		posted["model"] != "PC" || posted["locale"] != "en-US" || !regexp.MustCompile(`^[A-Za-z0-9]{22}$`).MatchString(install) ||
		!regexp.MustCompile(`^`+install+`:APA91b[A-Za-z0-9]{134}$`).MatchString(posted["fcm_token"].(string)) || len(posted) != 9 {
		t.Fatalf("registration = %v", posted)
	}
	if tos, err := time.Parse("2006-01-02T15:04:05.000Z", posted["tos"].(string)); err != nil || time.Since(tos) > time.Minute {
		t.Fatalf("tos %v: %v", posted["tos"], err)
	}
	if enable := fake.body(1); len(enable) != 1 || enable["warp_enabled"] != true {
		t.Fatalf("enable = %v", enable)
	}

	privateDER, _ := base64.StdEncoding.DecodeString(a.PrivateKey)
	private, err := x509.ParseECPrivateKey(privateDER)
	if err != nil {
		t.Fatal(err)
	}
	publicDER, _ := x509.MarshalPKIXPublicKey(&private.PublicKey)
	if base64.StdEncoding.EncodeToString(publicDER) != posted["key"] || a.PublicKey != posted["key"] {
		t.Fatal("the private key does not match the key sent to Cloudflare")
	}
	peerDER, _ := base64.StdEncoding.DecodeString(a.PeerPublicKey)
	if peer, err := x509.ParsePKIXPublicKey(peerDER); err != nil {
		t.Fatalf("peer key: %v", err)
	} else if _, ok := peer.(*ecdsa.PublicKey); !ok {
		t.Fatalf("peer key is a %T", peer)
	}
	a.PrivateKey, a.PublicKey, a.PeerPublicKey = "", "", ""
	if want := (Account{
		ID: deviceID, Token: deviceToken, Protocol: ProtocolMASQUE, ClientID: "U4An", Endpoint: "162.159.198.1:443",
		AddressV4: "172.16.0.2", AddressV6: "2606:4700:110:8a36::2", RegisteredAt: created,
	}); !reflect.DeepEqual(a, want) {
		t.Fatalf("account = %+v", a)
	}
}

func TestRegisterWireGuard(t *testing.T) {
	fake, client, _ := newCloudflare(t)
	a, err := Register(context.Background(), client, ProtocolWireGuard)
	if err != nil {
		t.Fatal(err)
	}
	posted := fake.body(0)
	if posted["key_type"] != "curve25519" || posted["tunnel_type"] != "wireguard" {
		t.Fatalf("registration = %v", posted)
	}
	raw, _ := base64.StdEncoding.DecodeString(a.PrivateKey)
	private, err := ecdh.X25519().NewPrivateKey(raw)
	if err != nil {
		t.Fatal(err)
	}
	if base64.StdEncoding.EncodeToString(private.PublicKey().Bytes()) != posted["key"] {
		t.Fatal("the private key does not match the key sent to Cloudflare")
	}
	if a.Protocol != ProtocolWireGuard || a.PeerPublicKey != wgPeer || a.Endpoint != "162.159.192.7:2408" {
		t.Fatalf("account = %+v", a)
	}
	if o := Outbound(a, "WARP", ""); !reflect.DeepEqual(o["reserved"], []int{83, 128, 39}) || o["type"] != "wireguard" {
		t.Fatalf("outbound = %v", o)
	}
}

func TestSwitchKeepsTheDevice(t *testing.T) {
	fake, client, r := newCloudflare(t)
	fake.with(func() { fake.enabled = true })
	before := Account{ID: deviceID, Token: deviceToken, Protocol: ProtocolMASQUE, RegisteredAt: time.Unix(1, 0)}
	a, err := Switch(context.Background(), client, before, ProtocolWireGuard)
	if err != nil {
		t.Fatal(err)
	}
	if got := r.requests(); len(got) != 1 || got[0] != "PATCH https://api.cloudflareclient.com/v0a4471/reg/"+deviceID {
		t.Fatalf("requests = %v", got)
	}
	if body := fake.body(0); len(body) != 3 || body["key_type"] != "curve25519" || body["tunnel_type"] != "wireguard" || body["key"] != a.PublicKey {
		t.Fatalf("rekey = %v", body)
	}
	if a.ID != deviceID || a.Token != deviceToken || a.Protocol != ProtocolWireGuard || !a.RegisteredAt.Equal(created) {
		t.Fatalf("account = %+v", a)
	}

	fake.with(func() { fake.enabled = false })
	back, err := Switch(context.Background(), client, a, ProtocolMASQUE)
	enabled := false
	fake.with(func() { enabled = fake.enabled })
	if err != nil || back.Protocol != ProtocolMASQUE || back.Endpoint != "162.159.198.1:443" || !enabled {
		t.Fatalf("back to MASQUE: %+v, %v", back, err)
	}

	calls := len(r.requests())
	for _, c := range []struct {
		account  Account
		protocol string
		want     error
	}{
		{Account{ID: deviceID}, ProtocolMASQUE, ErrWarpAccount},
		{Account{ID: "../reg", Token: deviceToken}, ProtocolMASQUE, ErrWarpAccount},
		{before, "masque-h3", ErrWarpProtocol},
	} {
		if _, err := Switch(context.Background(), client, c.account, c.protocol); err != c.want {
			t.Errorf("%+v %s: %v", c.account, c.protocol, err)
		}
	}
	if len(r.requests()) != calls {
		t.Fatal("a refused switch reached Cloudflare")
	}
	if _, err := Switch(context.Background(), client, Account{ID: deviceID, Token: "wrong"}, ProtocolMASQUE); !errors.Is(err, ErrWarpAccount) {
		t.Fatalf("a revoked token: %v", err)
	}
}

// Only a refusal leaves the key the device had: everything else may have come after the new one was taken.
func TestUndecidedSwitch(t *testing.T) {
	fake, client, _ := newCloudflare(t)
	a, err := Register(context.Background(), client, ProtocolMASQUE)
	if err != nil {
		t.Fatal(err)
	}
	answer := func(status int, enabling bool) func(http.ResponseWriter, map[string]any) bool {
		return func(w http.ResponseWriter, body map[string]any) bool {
			if _, ok := body["warp_enabled"]; ok != enabling {
				return false
			}
			w.WriteHeader(status)
			return true
		}
	}
	for _, c := range []struct {
		status    int
		enabling  bool
		undecided bool
		want      error
	}{
		{http.StatusForbidden, false, false, ErrWarpRegistration},
		{http.StatusTooManyRequests, false, false, ErrWarpRateLimited},
		{http.StatusUnauthorized, false, false, ErrWarpAccount},
		{http.StatusGatewayTimeout, false, true, ErrWarpRegistration},
		{http.StatusOK, false, true, ErrWarpBadResponse},
		{http.StatusTooManyRequests, true, true, ErrWarpRateLimited},
	} {
		fake.with(func() { fake.fail, fake.enabled = answer(c.status, c.enabling), !c.enabling })
		if _, err := Switch(context.Background(), client, a, ProtocolWireGuard); !errors.Is(err, c.want) || err.Error() != c.want.Error() || Undecided(err) != c.undecided {
			t.Errorf("%+v: %v, undecided %t", c, err, Undecided(err))
		}
	}
	if _, err := Switch(context.Background(), &http.Client{Transport: refusing{}}, a, ProtocolWireGuard); !Undecided(err) {
		t.Errorf("no answer: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Switch(ctx, client, a, ProtocolWireGuard); !Undecided(err) || !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled: %v", err)
	}
}

func TestRegistrationFailures(t *testing.T) {
	fake, client, _ := newCloudflare(t)
	for _, c := range []struct {
		status int
		body   string
		want   error
	}{
		{http.StatusTooManyRequests, "Too Many Requests", ErrWarpRateLimited},
		{http.StatusForbidden, "error code: 1015", ErrWarpRateLimited},
		{http.StatusBadRequest, `{"success":false,"errors":[{"code":1001,"message":"Invalid public key"}]}`, ErrWarpRegistration},
		{http.StatusInternalServerError, strings.Repeat("é", 2000), ErrWarpRegistration},
		{http.StatusOK, "<html>captive portal</html>", ErrWarpBadResponse},
		{http.StatusOK, `{"id":"x"}`, ErrWarpBadResponse},
		{http.StatusOK, `{"id":"` + deviceID + `","token":"t","warp_enabled":true,"config":{"peers":[]}}`, ErrWarpBadResponse},
	} {
		fake.with(func() {
			fake.fail = func(w http.ResponseWriter, _ map[string]any) bool {
				w.WriteHeader(c.status)
				_, _ = w.Write([]byte(c.body))
				return true
			}
		})
		_, err := Register(context.Background(), client, "")
		var detailed *Error
		if !errors.Is(err, c.want) || err.Error() != c.want.Error() || !errors.As(err, &detailed) {
			t.Errorf("%d %.40s: %v", c.status, c.body, err)
			continue
		}
		if len(detailed.Detail) > maxDetail+16 || c.status == http.StatusBadRequest && !strings.Contains(detailed.Detail, "Invalid public key") {
			t.Errorf("%d: detail %q", c.status, detailed.Detail)
		}
	}

	fake.with(func() {
		fake.fail = func(w http.ResponseWriter, body map[string]any) bool {
			if _, ok := body["warp_enabled"]; ok {
				fake.answer(w, "masque", false)
				return true
			}
			return false
		}
	})
	if _, err := Register(context.Background(), client, ProtocolMASQUE); err != ErrWarpNotEnabled {
		t.Fatalf("WARP left off: %v", err)
	}

	refused := &http.Client{Transport: refusing{}}
	if _, err := Register(context.Background(), refused, ProtocolMASQUE); !errors.Is(err, ErrWarpUnreachable) || err.Error() != "warp_unreachable" {
		t.Fatalf("unreachable: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Register(ctx, client, ProtocolMASQUE); err != context.Canceled {
		t.Fatalf("cancelled: %v", err)
	}
	if _, err := Register(context.Background(), client, "openvpn"); err != ErrWarpProtocol {
		t.Fatalf("unknown protocol: %v", err)
	}
}

func testAccount(t *testing.T, protocol string) Account {
	t.Helper()
	key, err := newWarpKey(protocol)
	if err != nil {
		t.Fatal(err)
	}
	return Account{
		ID: deviceID, Token: deviceToken, Protocol: key.protocol, PrivateKey: key.private, PublicKey: key.public,
		ClientID: "U4An", PeerPublicKey: wgPeer, Endpoint: "162.159.192.7:2408",
		AddressV4: "172.16.0.2", AddressV6: "2606:4700:110:8a36::2", RegisteredAt: created,
	}
}

func TestOutbound(t *testing.T) {
	m := testAccount(t, ProtocolMASQUE)
	m.Endpoint = "162.159.198.1:443"
	want := map[string]any{
		"name": "WARP 出口", "type": "masque", "server": "162.159.198.1", "port": 443,
		"private-key": m.PrivateKey, "public-key": wgPeer, "ip": "172.16.0.2", "ipv6": "2606:4700:110:8a36::2",
		"network": "h2", "mtu": 1280, "udp": true, "remote-dns-resolve": true,
		"dns": []string{"1.1.1.1", "2606:4700:4700::1111"}, "dialer-proxy": "节点选择",
	}
	if got := Outbound(m, "WARP 出口", "节点选择"); !reflect.DeepEqual(got, want) {
		t.Fatalf("masque = %v", got)
	}

	w := testAccount(t, ProtocolWireGuard)
	w.AddressV6 = ""
	want = map[string]any{
		"name": "WARP", "type": "wireguard", "server": "162.159.192.7", "port": 2408,
		"private-key": w.PrivateKey, "public-key": wgPeer, "ip": "172.16.0.2", "reserved": []int{83, 128, 39},
		"mtu": 1280, "udp": true, "remote-dns-resolve": true, "dns": []string{"1.1.1.1", "2606:4700:4700::1111"},
	}
	if got := Outbound(w, "WARP", ""); !reflect.DeepEqual(got, want) {
		t.Fatalf("wireguard = %v", got)
	}

	for name, broken := range map[string]func(*Account){
		"protocol":  func(a *Account) { a.Protocol = "masque-h3" },
		"key":       func(a *Account) { a.PrivateKey = "" },
		"key64":     func(a *Account) { a.PrivateKey = "%%%" },
		"peer":      func(a *Account) { a.PeerPublicKey = "" },
		"addresses": func(a *Account) { a.AddressV4, a.AddressV6 = "", "" },
		"port":      func(a *Account) { a.Endpoint = "162.159.192.7:0" },
		"endpoint":  func(a *Account) { a.Endpoint = "162.159.192.7" },
		"client_id": func(a *Account) { a.ClientID = "AAAAAA==" },
	} {
		a := testAccount(t, ProtocolWireGuard)
		broken(&a)
		if a.Validate() != ErrWarpAccount || Outbound(a, "WARP", "") != nil {
			t.Errorf("%s: an outbound from %+v", name, a)
		}
	}
}

func TestAccountJSON(t *testing.T) {
	a := testAccount(t, ProtocolWireGuard)
	data, err := json.Marshal(a)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{`"id"`, `"token"`, `"protocol"`, `"private_key"`, `"public_key"`, `"client_id"`, `"peer_public_key"`, `"endpoint"`, `"address_v4"`, `"address_v6"`, `"registered_at":"2026-10-30T08:00:00.123456Z"`} {
		if !strings.Contains(string(data), key) {
			t.Errorf("%s lacks %s", data, key)
		}
	}
	var back Account
	if err := json.Unmarshal(data, &back); err != nil || !reflect.DeepEqual(back, a) {
		t.Fatalf("round trip: %+v, %v", back, err)
	}
}

func TestShortID(t *testing.T) {
	for id, want := range map[string]string{
		deviceID:       "4f2c91",
		"AB-CD-EF-012": "abcdef",
		"4f2":          "4f2",
		"":             "",
	} {
		if got := (Account{ID: id}).ShortID(); got != want {
			t.Errorf("ShortID(%q) = %q", id, got)
		}
	}
}
