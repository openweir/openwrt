package exits

import (
	"bytes"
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
	"fmt"
	"io"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	ProtocolMASQUE    = "masque"
	ProtocolWireGuard = "wireguard"
)

// What Cloudflare checks of a client; the one place to follow when it changes them.
const (
	warpAPI           = "https://api.cloudflareclient.com"
	warpAPIVersion    = "v0a4471"
	warpClientVersion = "a-6.35-4471"
	warpUserAgent     = "WARP for Android"
	warpContentType   = "application/json; charset=UTF-8"
	warpDeviceType    = "Android"
	warpDeviceModel   = "PC"
	warpLocale        = "en-US"

	// The registration answers with port 0; these are the ports the clients dial.
	warpMasquePort    = 443
	warpWireGuardPort = 2408
)

const (
	WarpTimeout   = 30 * time.Second
	maxWarpAnswer = 1 << 20
	maxDetail     = 512
)

var warpDNS = []string{"1.1.1.1", "2606:4700:4700::1111"}

type Account struct {
	ID            string    `json:"id"`
	Token         string    `json:"token"`
	Protocol      string    `json:"protocol"`
	PrivateKey    string    `json:"private_key"`
	PublicKey     string    `json:"public_key"`
	ClientID      string    `json:"client_id,omitempty"`
	PeerPublicKey string    `json:"peer_public_key"`
	Endpoint      string    `json:"endpoint"`
	AddressV4     string    `json:"address_v4,omitempty"`
	AddressV6     string    `json:"address_v6,omitempty"`
	RegisteredAt  time.Time `json:"registered_at"`
}

// ShortID is the start of the device id, for "设备 4f2c91".
func (a Account) ShortID() string {
	var short []byte
	for _, c := range []byte(strings.ToLower(a.ID)) {
		if len(short) == 6 {
			break
		}
		if c >= '0' && c <= '9' || c >= 'a' && c <= 'z' {
			short = append(short, c)
		}
	}
	return string(short)
}

// Validate reports whether the account can make an outbound.
func (a Account) Validate() error {
	if a.Protocol != ProtocolMASQUE && a.Protocol != ProtocolWireGuard {
		return ErrWarpAccount
	}
	if _, err := base64.StdEncoding.DecodeString(a.PrivateKey); err != nil || a.PrivateKey == "" || a.PeerPublicKey == "" {
		return ErrWarpAccount
	}
	if a.AddressV4 == "" && a.AddressV6 == "" {
		return ErrWarpAccount
	}
	if _, _, err := splitEndpoint(a.Endpoint); err != nil {
		return ErrWarpAccount
	}
	if a.Protocol == ProtocolWireGuard && a.ClientID != "" {
		if _, err := reserved(a.ClientID); err != nil {
			return ErrWarpAccount
		}
	}
	return nil
}

// Outbound is the account as mihomo's masque or wireguard outbound, nil when it cannot be one.
func Outbound(a Account, name, dialer string) map[string]any {
	if a.Validate() != nil {
		return nil
	}
	server, port, _ := splitEndpoint(a.Endpoint)
	o := map[string]any{
		"name":               name,
		"type":               ProtocolMASQUE,
		"server":             server,
		"port":               port,
		"private-key":        a.PrivateKey,
		"public-key":         a.PeerPublicKey,
		"mtu":                1280,
		"udp":                true,
		"remote-dns-resolve": true,
		"dns":                slices.Clone(warpDNS),
	}
	if a.AddressV4 != "" {
		o["ip"] = a.AddressV4
	}
	if a.AddressV6 != "" {
		o["ipv6"] = a.AddressV6
	}
	if a.Protocol == ProtocolWireGuard {
		o["type"] = ProtocolWireGuard
		if a.ClientID != "" {
			o["reserved"], _ = reserved(a.ClientID)
		}
	} else {
		// HTTP/2 needs only TCP of the node it goes through; without it mihomo speaks HTTP/3.
		o["network"] = "h2"
	}
	if dialer != "" {
		o["dialer-proxy"] = dialer
	}
	return o
}

// Register makes a new device with a key for protocol and turns WARP on for it.
func Register(ctx context.Context, client *http.Client, protocol string) (Account, error) {
	key, err := newWarpKey(protocol)
	if err != nil {
		return Account{}, err
	}
	install := randomText(22)
	d, err := warpCall(ctx, client, http.MethodPost, warpAPI+"/"+warpAPIVersion+"/reg", "", map[string]any{
		"key":         key.public,
		"key_type":    key.kind,
		"tunnel_type": key.tunnel,
		"install_id":  install,
		"fcm_token":   install + ":APA91b" + randomText(134),
		"tos":         time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		"type":        warpDeviceType,
		"model":       warpDeviceModel,
		"locale":      warpLocale,
	})
	if err != nil {
		return Account{}, err
	}
	if !validDeviceID(d.ID) || d.Token == "" {
		return Account{}, failure(ErrWarpBadResponse, "no device id or token")
	}
	return warpFinish(ctx, client, d, d.Token, key, time.Time{})
}

// Switch gives the device a new key for protocol, keeping its id and token.
func Switch(ctx context.Context, client *http.Client, a Account, protocol string) (Account, error) {
	if !validDeviceID(a.ID) || a.Token == "" {
		return Account{}, ErrWarpAccount
	}
	key, err := newWarpKey(protocol)
	if err != nil {
		return Account{}, err
	}
	d, err := warpCall(ctx, client, http.MethodPatch, warpDeviceURL(a.ID), a.Token, map[string]any{
		"key":         key.public,
		"key_type":    key.kind,
		"tunnel_type": key.tunnel,
	})
	if err != nil {
		var answer *Error
		if errors.As(err, &answer) && answer.refused {
			return Account{}, err
		}
		return Account{}, undecided{err}
	}
	if d.ID == "" {
		d.ID = a.ID
	}
	if d.ID != a.ID {
		return Account{}, undecided{failure(ErrWarpBadResponse, "another device id")}
	}
	switched, err := warpFinish(ctx, client, d, a.Token, key, a.RegisteredAt)
	if err != nil {
		return Account{}, undecided{err}
	}
	return switched, nil
}

// undecided is why a Switch failed when the service may have taken the new key all the same.
type undecided struct{ error }

func (u undecided) Unwrap() error { return u.error }

// Undecided reports a failed Switch after which the service may hold another key than the account.
func Undecided(err error) bool { return errors.As(err, new(undecided)) }

func warpFinish(ctx context.Context, client *http.Client, d *warpDevice, token string, key *warpKey, registered time.Time) (Account, error) {
	if !d.WarpEnabled {
		enabled, err := warpCall(ctx, client, http.MethodPatch, warpDeviceURL(d.ID), token, map[string]any{"warp_enabled": true})
		if err != nil {
			return Account{}, err
		}
		if !enabled.WarpEnabled {
			return Account{}, ErrWarpNotEnabled
		}
	}
	config := d.Config
	if len(config.Peers) == 0 {
		return Account{}, failure(ErrWarpBadResponse, "no peer")
	}
	peer := config.Peers[0]
	peerKey := peer.PublicKey
	port := warpMasquePort
	if key.protocol == ProtocolWireGuard {
		port = warpWireGuardPort
		if _, p, err := net.SplitHostPort(peer.Endpoint.Host); err == nil {
			if n, err := strconv.Atoi(p); err == nil && n > 0 && n <= 0xffff {
				port = n
			}
		}
	} else if block, _ := pem.Decode([]byte(peerKey)); block != nil {
		// MASQUE's peer key comes as PEM; mihomo takes the DER in base64.
		peerKey = base64.StdEncoding.EncodeToString(block.Bytes)
	}
	host := hostOf(peer.Endpoint.V4)
	if host == "" {
		host = hostOf(peer.Endpoint.V6)
	}
	if created, err := time.Parse(time.RFC3339Nano, d.Created); err == nil {
		registered = created
	} else if registered.IsZero() {
		registered = time.Now()
	}
	a := Account{
		ID:            d.ID,
		Token:         token,
		Protocol:      key.protocol,
		PrivateKey:    key.private,
		PublicKey:     key.public,
		ClientID:      config.ClientID,
		PeerPublicKey: peerKey,
		Endpoint:      net.JoinHostPort(host, strconv.Itoa(port)),
		AddressV4:     config.Interface.Addresses.V4,
		AddressV6:     config.Interface.Addresses.V6,
		RegisteredAt:  registered.UTC(),
	}
	if host == "" || a.Validate() != nil {
		return Account{}, failure(ErrWarpBadResponse, "no usable peer key, endpoint or address")
	}
	return a, nil
}

type warpKey struct {
	protocol, private, public string
	kind, tunnel              string
}

func newWarpKey(protocol string) (*warpKey, error) {
	switch protocol {
	case ProtocolWireGuard:
		private, err := ecdh.X25519().GenerateKey(rand.Reader)
		if err != nil {
			return nil, err
		}
		return &warpKey{
			protocol: ProtocolWireGuard,
			private:  base64.StdEncoding.EncodeToString(private.Bytes()),
			public:   base64.StdEncoding.EncodeToString(private.PublicKey().Bytes()),
			kind:     "curve25519",
			tunnel:   "wireguard",
		}, nil
	case "", ProtocolMASQUE:
		private, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			return nil, err
		}
		privateDER, err := x509.MarshalECPrivateKey(private)
		if err != nil {
			return nil, err
		}
		publicDER, err := x509.MarshalPKIXPublicKey(&private.PublicKey)
		if err != nil {
			return nil, err
		}
		return &warpKey{
			protocol: ProtocolMASQUE,
			private:  base64.StdEncoding.EncodeToString(privateDER),
			public:   base64.StdEncoding.EncodeToString(publicDER),
			kind:     "secp256r1",
			tunnel:   "masque",
		}, nil
	}
	return nil, ErrWarpProtocol
}

type warpDevice struct {
	ID          string `json:"id"`
	Token       string `json:"token"`
	WarpEnabled bool   `json:"warp_enabled"`
	Created     string `json:"created"`
	Config      struct {
		ClientID string `json:"client_id"`
		Peers    []struct {
			PublicKey string `json:"public_key"`
			Endpoint  struct {
				V4   string `json:"v4"`
				V6   string `json:"v6"`
				Host string `json:"host"`
			} `json:"endpoint"`
		} `json:"peers"`
		Interface struct {
			Addresses struct {
				V4 string `json:"v4"`
				V6 string `json:"v6"`
			} `json:"addresses"`
		} `json:"interface"`
	} `json:"config"`
}

func warpDeviceURL(id string) string {
	return warpAPI + "/" + warpAPIVersion + "/reg/" + id
}

func validDeviceID(id string) bool {
	if id == "" || len(id) > 64 {
		return false
	}
	for _, c := range []byte(id) {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '-') {
			return false
		}
	}
	return true
}

func warpCall(parent context.Context, client *http.Client, method, url, token string, body any) (*warpDevice, error) {
	ctx, cancel := context.WithTimeout(parent, WarpTimeout)
	defer cancel()
	payload, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequestWithContext(ctx, method, url, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	request.Header.Set("User-Agent", warpUserAgent)
	request.Header.Set("CF-Client-Version", warpClientVersion)
	request.Header.Set("Content-Type", warpContentType)
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	response, err := client.Do(request)
	if err != nil {
		if parent.Err() != nil {
			return nil, parent.Err()
		}
		return nil, failure(ErrWarpUnreachable, err.Error())
	}
	defer response.Body.Close()
	text, err := io.ReadAll(io.LimitReader(response.Body, maxWarpAnswer))
	if err != nil {
		if parent.Err() != nil {
			return nil, parent.Err()
		}
		return nil, failure(ErrWarpUnreachable, err.Error())
	}
	detail := fmt.Sprintf("%d %s", response.StatusCode, quote(text))
	if status := response.StatusCode; status < 200 || status > 299 {
		code := ErrWarpRegistration
		switch {
		case status == http.StatusTooManyRequests || bytes.Contains(text, []byte("error code: 1015")):
			code = ErrWarpRateLimited
		case token != "" && (status == http.StatusUnauthorized || status == http.StatusNotFound):
			code = ErrWarpAccount
		}
		return nil, &Error{Code: code, Detail: detail, refused: status < 500}
	}
	var d warpDevice
	if err := json.Unmarshal(text, &d); err != nil {
		return nil, failure(ErrWarpBadResponse, detail)
	}
	return &d, nil
}

// hostOf drops the port, and IPv6's brackets, from "162.159.198.1:0" or "[2606:4700:103::1]:0".
func hostOf(endpoint string) string {
	if host, _, err := net.SplitHostPort(endpoint); err == nil {
		return host
	}
	return strings.Trim(endpoint, "[]")
}

func splitEndpoint(endpoint string) (string, int, error) {
	host, port, err := net.SplitHostPort(endpoint)
	if err != nil {
		return "", 0, err
	}
	n, err := strconv.Atoi(port)
	if err != nil || host == "" || n <= 0 || n > 0xffff {
		return "", 0, ErrWarpAccount
	}
	return host, n, nil
}

// reserved is WireGuard's three reserved bytes, which Cloudflare routes the device by.
func reserved(clientID string) ([]int, error) {
	decoded, err := base64.StdEncoding.DecodeString(clientID)
	if err != nil || len(decoded) != 3 {
		return nil, ErrWarpAccount
	}
	return []int{int(decoded[0]), int(decoded[1]), int(decoded[2])}, nil
}

func quote(text []byte) string {
	quoted := strings.TrimSpace(strings.ToValidUTF8(string(text), "�"))
	if len(quoted) > maxDetail {
		cut := maxDetail
		for cut > 0 && !utf8.RuneStart(quoted[cut]) {
			cut--
		}
		quoted = quoted[:cut] + "…"
	}
	return quoted
}

const alphanumeric = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"

func randomText(n int) string {
	text := make([]byte, n)
	var b [1]byte
	for i := range text {
		for {
			_, _ = rand.Read(b[:])
			// Rejecting the tail keeps the first letters from being likelier.
			if int(b[0]) < 256-256%len(alphanumeric) {
				text[i] = alphanumeric[int(b[0])%len(alphanumeric)]
				break
			}
		}
	}
	return string(text)
}
