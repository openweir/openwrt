package exits

import (
	"encoding/hex"
	"encoding/pem"
	"net"
	"net/netip"
	"slices"
	"strconv"
	"strings"
)

// OpenVPN holds the options of mihomo's openvpn outbound that a VPN Gate server needs.
type OpenVPN struct {
	Server       string   `json:"server"`
	Port         int      `json:"port"`
	Proto        string   `json:"proto"`
	Cipher       string   `json:"cipher"`
	DataCiphers  []string `json:"data_ciphers,omitempty"`
	Auth         string   `json:"auth"`
	CompLZO      string   `json:"comp_lzo,omitempty"`
	CA           string   `json:"ca"`
	Cert         string   `json:"cert"`
	Key          string   `json:"key"`
	TLSAuth      string   `json:"tls_auth,omitempty"`
	KeyDirection string   `json:"key_direction,omitempty"`
}

const maxOpenVPNConfig = 64 << 10

var (
	openVPNBlocks  = []string{"ca", "cert", "key", "tls-auth"}
	openVPNCiphers = []string{"AES-128-GCM", "AES-192-GCM", "AES-256-GCM", "AES-128-CBC", "AES-192-CBC", "AES-256-CBC", "CHACHA20-POLY1305"}
	openVPNAuths   = []string{"MD5", "SHA1", "SHA256", "SHA384", "SHA512"}
)

// convertOpenVPN reads a VPN Gate server's client configuration, which comes from the
// network: only the options the outbound takes are read, and only TCP servers at a public
// address that mihomo's ClientConfig.Prepare would accept are kept.
func convertOpenVPN(config string) (OpenVPN, bool) {
	var o OpenVPN
	if len(config) > maxOpenVPNConfig {
		return o, false
	}
	inline := map[string]*strings.Builder{}
	block, remote := "", ""
	for _, raw := range strings.Split(config, "\n") {
		line := strings.TrimSpace(raw)
		if block != "" {
			if line == "</"+block+">" {
				block = ""
			} else {
				inline[block].WriteString(line)
				inline[block].WriteByte('\n')
			}
			continue
		}
		if strings.HasPrefix(line, "<") && strings.HasSuffix(line, ">") && !strings.HasPrefix(line, "</") {
			block = line[1 : len(line)-1]
			if !slices.Contains(openVPNBlocks, block) || inline[block] != nil {
				return o, false
			}
			inline[block] = &strings.Builder{}
			continue
		}
		words := strings.Fields(line)
		if len(words) == 0 || strings.HasPrefix(words[0], "#") || strings.HasPrefix(words[0], ";") {
			continue
		}
		arg := func(i int) string {
			if i+1 < len(words) {
				return words[i+1]
			}
			return ""
		}
		switch strings.ToLower(words[0]) {
		case "dev":
			if !strings.HasPrefix(strings.ToLower(arg(0)), "tun") {
				return o, false
			}
		case "proto":
			o.Proto = arg(0)
		case "remote":
			if remote != "" {
				continue
			}
			if len(words) < 3 {
				return o, false
			}
			remote = net.JoinHostPort(words[1], words[2])
			if len(words) > 3 {
				o.Proto = words[3]
			}
		case "cipher":
			o.Cipher = arg(0)
		case "data-ciphers":
			if arg(0) != "" {
				o.DataCiphers = strings.Split(arg(0), ":")
			}
		case "auth":
			o.Auth = arg(0)
		case "comp-lzo":
			o.CompLZO = "yes"
			if arg(0) != "" {
				o.CompLZO = arg(0)
			}
		case "key-direction":
			o.KeyDirection = arg(0)
		case "auth-user-pass", "tls-crypt", "tls-crypt-v2":
			return o, false
		}
	}
	if block != "" || !setRemote(&o, remote) {
		return o, false
	}
	for name, field := range map[string]*string{"ca": &o.CA, "cert": &o.Cert, "key": &o.Key, "tls-auth": &o.TLSAuth} {
		if b := inline[name]; b != nil {
			*field = b.String()
		}
	}
	return o, prepareOpenVPN(&o)
}

func setRemote(o *OpenVPN, remote string) bool {
	host, port, err := net.SplitHostPort(remote)
	if err != nil {
		return false
	}
	address, err := netip.ParseAddr(host)
	if err != nil || !public(address) {
		return false
	}
	n, err := strconv.Atoi(port)
	if err != nil || n <= 0 || n > 0xffff {
		return false
	}
	o.Server, o.Port = address.Unmap().String(), n
	return true
}

// prepareOpenVPN follows ClientConfig.Prepare of the fork's transport/openvpn, then keeps
// TCP and client certificates only.
func prepareOpenVPN(o *OpenVPN) bool {
	switch strings.ToLower(strings.TrimSpace(o.Proto)) {
	case "tcp", "tcp-client", "tcp4", "tcp4-client":
		o.Proto = "tcp"
	default:
		return false
	}
	o.Cipher = strings.ToUpper(strings.TrimSpace(o.Cipher))
	switch o.Cipher {
	case "":
		o.Cipher = "AES-128-GCM"
	case "AES-CBC":
		o.Cipher = "AES-128-CBC"
	}
	o.Auth = strings.ToUpper(strings.TrimSpace(o.Auth))
	switch o.Auth {
	case "":
		o.Auth = "SHA256"
	case "SHA-1":
		o.Auth = "SHA1"
	}
	o.CompLZO = strings.ToLower(strings.TrimSpace(o.CompLZO))
	if o.CompLZO == "adaptive" {
		o.CompLZO = "yes"
	}
	if strings.TrimSpace(o.TLSAuth) == "" {
		o.TLSAuth = ""
	}
	return slices.Contains(openVPNCiphers, o.Cipher) && slices.Contains(openVPNAuths, o.Auth) &&
		(o.KeyDirection == "" || o.KeyDirection == "0" || o.KeyDirection == "1") &&
		isPEM(o.CA) && isPEM(o.Cert) && isPEM(o.Key) && (o.TLSAuth == "" || staticKey(o.TLSAuth))
}

func isPEM(text string) bool {
	block, _ := pem.Decode([]byte(text))
	return strings.TrimSpace(text) != "" && block != nil
}

// staticKey is DecodeStaticKey of the fork: 256 bytes of hex between the markers.
func staticKey(text string) bool {
	var lines []string
	for _, raw := range strings.Split(text, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") ||
			strings.HasPrefix(line, "-----BEGIN OpenVPN Static key") || strings.HasPrefix(line, "-----END OpenVPN Static key") {
			continue
		}
		lines = append(lines, line)
	}
	key, err := hex.DecodeString(strings.Join(lines, ""))
	return err == nil && len(key) == 256
}

// special are the special-purpose ranges of RFC 6890 and the IANA registries after it;
// 198.18.0.0/15 is also mihomo's fake-ip pool.
var special = func() []netip.Prefix {
	var prefixes []netip.Prefix
	for _, text := range []string{
		"0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
		"192.0.0.0/24", "192.0.2.0/24", "192.31.196.0/24", "192.52.193.0/24", "192.88.99.0/24",
		"192.168.0.0/16", "192.175.48.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
		"224.0.0.0/4", "240.0.0.0/4",
		"64:ff9b::/96", "64:ff9b:1::/48", "100::/64", "2001::/23", "2001:db8::/32", "2002::/16",
		"2620:4f:8000::/48", "3fff::/20", "5f00::/16", "fc00::/7", "fe80::/10", "ff00::/8",
	} {
		prefixes = append(prefixes, netip.MustParsePrefix(text))
	}
	return prefixes
}()

var globalUnicast = netip.MustParsePrefix("2000::/3")

func public(address netip.Addr) bool {
	address = address.Unmap()
	if !address.IsValid() || address.Zone() != "" || !address.IsGlobalUnicast() {
		return false
	}
	if address.Is6() && !globalUnicast.Contains(address) {
		return false
	}
	for _, prefix := range special {
		if prefix.Contains(address) {
			return false
		}
	}
	return true
}
