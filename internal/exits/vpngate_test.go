package exits

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"os"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

func pemBlock(kind, seed string) string {
	body := base64.StdEncoding.EncodeToString([]byte(strings.Repeat(seed, 48)))
	var lines []string
	for len(body) > 64 {
		lines = append(lines, body[:64])
		body = body[64:]
	}
	lines = append(lines, body)
	return "-----BEGIN " + kind + "-----\n" + strings.Join(lines, "\n") + "\n-----END " + kind + "-----"
}

// ovpn is a configuration as VPN Gate's servers write theirs; extra lines go before the files.
func ovpn(remote string, port int, extra ...string) string {
	lines := []string{
		"# OpenVPN 2.0 Sample Configuration File", "dev tun", "proto tcp", fmt.Sprintf("remote %s %d", remote, port),
		";http-proxy [proxy server] [proxy port]", "cipher AES-128-CBC", "data-ciphers AES-128-CBC", "auth SHA1",
		"resolv-retry infinite", "nobind", "persist-key", "persist-tun", "client", "verb 3", "#auth-user-pass",
	}
	lines = append(lines, extra...)
	lines = append(lines,
		"<ca>", pemBlock("CERTIFICATE", "ca"), "</ca>",
		"<cert>", pemBlock("CERTIFICATE", "client"), "</cert>",
		"<key>", pemBlock("RSA PRIVATE KEY", "key"), "</key>",
	)
	return strings.Join(lines, "\r\n") + "\r\n"
}

type row struct {
	host, ip, country, operator, message, config string
	score                                        int
}

func list(rows ...row) []byte {
	var out bytes.Buffer
	out.WriteString("*vpn_servers\r\n#HostName,IP,Score,Ping,Speed,CountryLong,CountryShort,NumVpnSessions,Uptime,TotalUsers,TotalTraffic,LogType,Operator,Message,OpenVPN_ConfigData_Base64\r\n")
	w := csv.NewWriter(&out)
	w.UseCRLF = true
	for _, r := range rows {
		if r.config == "" {
			r.config = ovpn(r.ip, 443)
		}
		_ = w.Write([]string{r.host, r.ip, fmt.Sprint(r.score), "12", "84012345", "Somewhere", r.country, "7", "123", "45", "678",
			"2weeks", r.operator, r.message, base64.StdEncoding.EncodeToString([]byte(r.config))})
	}
	w.Flush()
	out.WriteString("*\r\n")
	return out.Bytes()
}

func hosts(servers []Server) []string {
	var names []string
	for _, s := range servers {
		names = append(names, s.HostName)
	}
	return names
}

func TestParseFixture(t *testing.T) {
	body, err := os.ReadFile("testdata/vpngate.csv")
	if err != nil {
		t.Fatal(err)
	}
	servers, err := Parse(body)
	if err != nil {
		t.Fatal(err)
	}
	// Left out: the project's own server, a UDP one, one that wants a password, and a second
	// row for the first host.
	if got := hosts(servers); !slices.Equal(got, []string{"vpn482019233", "vpn771002934", "vpn550012034"}) {
		t.Fatalf("servers = %v", got)
	}
	first := servers[0]
	if first.IP != "219.100.37.12" || first.Country != "JP" || first.Score != 1520389 || first.PingMs != 8 || first.SpeedBps != 126314955 {
		t.Fatalf("first = %+v", first)
	}
	o := first.OpenVPN
	if o.Server != "219.100.37.12" || o.Port != 443 || o.Proto != "tcp" || o.Cipher != "AES-128-CBC" || o.Auth != "SHA1" ||
		o.CompLZO != "" || o.DataCiphers != nil || o.TLSAuth != "" || o.KeyDirection != "" {
		t.Fatalf("openvpn = %+v", o)
	}
	for name, block := range map[string]string{"ca": o.CA, "cert": o.Cert, "key": o.Key} {
		if !strings.HasPrefix(block, "-----BEGIN ") || !strings.HasSuffix(block, "-----\n") || strings.Contains(block, "\r") {
			t.Errorf("%s = %q", name, block)
		}
	}
	if korea := servers[1]; korea.Country != "KR" || korea.OpenVPN.Port != 1698 || korea.OpenVPN.CompLZO != "yes" {
		t.Fatalf("korea = %+v", korea)
	}
	if thai := servers[2]; thai.Country != "TH" || thai.PingMs != 0 || thai.Score != 412093 {
		t.Fatalf("thailand = %+v", thai)
	}
}

func TestParseRefusesWhatIsNotAList(t *testing.T) {
	for _, body := range []string{"", "<html>blocked</html>", "*vpn_servers\r\n*\r\n", "#HostName,IP\r\nvpn1,150.95.10.1\r\n"} {
		if _, err := Parse([]byte(body)); !errors.Is(err, ErrVPNGateList) || err.Error() != "vpngate_list_invalid" {
			t.Errorf("%q: %v", body, err)
		}
	}
	servers, err := Parse(list(row{host: "p", ip: "10.0.0.1", country: "JP"}))
	if err != nil || len(servers) != 0 {
		t.Fatalf("a list with nothing usable: %v, %v", servers, err)
	}
	servers, err = Parse(append([]byte("\xef\xbb\xbf"), list(row{host: "bom", ip: "150.95.10.1", country: "jp"})...))
	if err != nil || len(servers) != 1 || servers[0].Country != "JP" {
		t.Fatalf("with a byte order mark: %v, %v", servers, err)
	}
}

func TestParseLeavesOutWhatTheExitCannotUse(t *testing.T) {
	c := ovpn
	body := list(
		row{host: "keep", ip: "150.95.10.10", country: "JP", score: 1},
		row{host: "mapped", ip: "::ffff:150.95.10.3", country: "JP", config: c("150.95.10.3", 443)},
		row{host: "word", ip: "not-an-ip", country: "JP"},
		row{host: "none", ip: "", country: "JP", config: c("150.95.10.5", 443)},
		row{host: "private", ip: "192.168.1.2", country: "JP"},
		row{host: "named", ip: "150.95.10.41", country: "JP", config: c("vpn.example", 443)},
		row{host: "a,b", ip: "150.95.10.46", country: "JP"},
		row{host: strings.Repeat("h", 65), ip: "150.95.10.47", country: "JP"},
		row{host: "nowhere", ip: "150.95.10.45", country: "JPN"},
		row{host: "garbage", ip: "150.95.10.48", country: "JP", config: "%%%"},
	)
	body = bytes.Replace(body, []byte("\r\n*\r\n"), []byte("\r\nbroken,150.95.10.49,900,1,1,Japan,JP,1,1,1,1,2weeks,,,%%%\r\n*\r\n"), 1)
	servers, err := Parse(body)
	if err != nil || !bytes.Contains(body, []byte("\r\nbroken,")) {
		t.Fatal(err)
	}
	if got := hosts(servers); !slices.Equal(got, []string{"keep", "mapped"}) || servers[1].IP != "150.95.10.3" {
		t.Fatalf("servers = %v", got)
	}
}

func TestConvertOpenVPN(t *testing.T) {
	static := "<tls-auth>\n-----BEGIN OpenVPN Static key V1-----\n" + strings.Repeat("ab", 256) + "\n-----END OpenVPN Static key V1-----\n</tls-auth>"
	o, ok := convertOpenVPN(ovpn("2a00:1450:4001::5", 443, "remote 150.95.10.9 443", "key-direction 1", "comp-lzo adaptive",
		"script-security 2", "up /bin/sh", static))
	if !ok || o.Server != "2a00:1450:4001::5" || o.KeyDirection != "1" || o.CompLZO != "yes" || !strings.Contains(o.TLSAuth, "Static key") ||
		!slices.Equal(o.DataCiphers, []string{"AES-128-CBC"}) {
		t.Fatalf("options = %+v, %v", o, ok)
	}
	if o, ok := convertOpenVPN(strings.Replace(ovpn("150.95.10.9", 443), "proto tcp", "proto TCP4-client", 1)); !ok || o.Proto != "tcp" {
		t.Fatalf("tcp4-client: %+v", o)
	}
	if o, ok := convertOpenVPN(strings.Replace(ovpn("150.95.10.9", 443), "auth SHA1", "auth sha-1", 1)); !ok || o.Auth != "SHA1" {
		t.Fatalf("sha-1: %+v", o)
	}
	base := ovpn("150.95.10.9", 443)
	for name, broken := range map[string]string{
		"udp":           strings.Replace(base, "proto tcp", "proto udp", 1),
		"no proto":      strings.Replace(base, "proto tcp", "", 1),
		"remote proto":  strings.Replace(base, "remote 150.95.10.9 443", "remote 150.95.10.9 443 udp", 1),
		"tap":           strings.Replace(base, "dev tun", "dev tap", 1),
		"no remote":     strings.Replace(base, "remote 150.95.10.9 443", "", 1),
		"port 0":        ovpn("150.95.10.9", 0),
		"loopback":      ovpn("127.0.0.1", 443),
		"ula":           ovpn("fd00::5", 443),
		"name":          ovpn("vpn.example", 443),
		"cipher":        strings.Replace(base, "cipher AES-128-CBC", "cipher BF-CBC", 1),
		"auth":          strings.Replace(base, "auth SHA1", "auth SHA224", 1),
		"password":      strings.Replace(base, "#auth-user-pass", "auth-user-pass", 1),
		"tls-crypt":     ovpn("150.95.10.9", 443, "<tls-crypt>", "x", "</tls-crypt>"),
		"tls-crypt-v2":  ovpn("150.95.10.9", 443, "tls-crypt-v2 client.key"),
		"other block":   ovpn("150.95.10.9", 443, "<connection>", "remote 150.95.10.9 443", "</connection>"),
		"twice":         ovpn("150.95.10.9", 443, "<ca>", pemBlock("CERTIFICATE", "ca"), "</ca>"),
		"open block":    strings.Replace(base, "</key>", "", 1),
		"no key":        strings.Replace(strings.Replace(base, "<key>", "", 1), "</key>", "", 1),
		"no cert":       strings.Replace(strings.Replace(base, "<cert>", "<!--", 1), "</cert>", "", 1),
		"not pem":       strings.Replace(base, "-----BEGIN CERTIFICATE-----", "", 1),
		"key-direction": ovpn("150.95.10.9", 443, "key-direction 2"),
		"tls-auth":      ovpn("150.95.10.9", 443, "<tls-auth>", "abcd", "</tls-auth>"),
		"too large":     strings.Replace(base, "</key>", strings.Repeat("A", 64<<10)+"\n</key>", 1),
	} {
		if o, ok := convertOpenVPN(broken); ok {
			t.Errorf("%s: converted %+v", name, o)
		}
	}
}

func TestPublicLeavesOutTheSpecialRanges(t *testing.T) {
	for text, want := range map[string]bool{
		"150.95.10.1": true, "219.100.37.218": true, "2a00:1450:4001::5": true, "::ffff:150.95.10.1": true,
		"0.1.2.3": false, "10.1.2.3": false, "100.64.0.1": false, "127.0.0.1": false, "169.254.1.1": false,
		"172.16.0.1": false, "192.0.2.1": false, "192.88.99.1": false, "192.168.1.1": false, "198.18.0.1": false,
		"198.51.100.1": false, "203.0.113.1": false, "224.0.0.1": false, "240.0.0.1": false, "255.255.255.255": false,
		"::": false, "::1": false, "64:ff9b::a00:1": false, "2001:db8::1": false, "2002:a00:1::1": false,
		"fd00::1": false, "fe80::1": false, "ff02::1": false, "4000::1": false,
	} {
		if got := public(netip.MustParseAddr(text)); got != want {
			t.Errorf("public(%s) = %v", text, got)
		}
	}
}

func TestAcademicUseOnlyIsFoundAsWritten(t *testing.T) {
	var rows []row
	for i, note := range [][2]string{
		{"Daiyuu Nobori_ Japan. Academic\tUse Only.", ""},
		{"ACADEMIC_USE_ONLY", ""},
		{"lab", "for academic  use only, please"},
		{"lab", "Academic-Use-Only"},
	} {
		rows = append(rows, row{host: fmt.Sprintf("vpn%d", i), ip: fmt.Sprintf("150.95.10.%d", i+1), country: "JP", operator: note[0], message: note[1]})
	}
	rows = append(rows, row{host: "open", ip: "150.95.10.9", country: "JP", operator: "lab", message: "academic research, any use"})
	servers, err := Parse(list(rows...))
	if err != nil || !slices.Equal(hosts(servers), []string{"open"}) {
		t.Fatalf("servers = %v, %v", hosts(servers), err)
	}
}

func TestParseKeepsTheBestWithinItsBounds(t *testing.T) {
	var rows []row
	for i := range MaxServers + 20 {
		ip := fmt.Sprintf("150.95.%d.%d", i/200+1, i%200+1)
		rows = append(rows, row{host: fmt.Sprintf("vpn%04d", i), ip: ip, country: "JP", score: 10000 - i})
	}
	servers, err := Parse(list(rows...))
	if err != nil || len(servers) != MaxServers || servers[0].HostName != "vpn0000" || servers[MaxServers-1].HostName != fmt.Sprintf("vpn%04d", MaxServers-1) {
		t.Fatalf("%d servers, %v", len(servers), err)
	}

	padded := func(ip string) string {
		return strings.Replace(ovpn(ip, 443), "</key>", strings.Repeat(strings.Repeat("A", 64)+"\n", 900)+"</key>", 1)
	}
	rows = rows[:0]
	for i := range 120 {
		ip := fmt.Sprintf("150.95.10.%d", i+1)
		rows = append(rows, row{host: fmt.Sprintf("big%03d", i), ip: ip, country: "JP", score: 1000 - i, config: padded(ip)})
	}
	servers, err = Parse(list(rows...))
	size := 0
	for _, s := range servers {
		size += len(s.OpenVPN.Key)
	}
	if err != nil || len(servers) == 0 || len(servers) >= 120 || size > maxServerBytes || servers[len(servers)-1].HostName != fmt.Sprintf("big%03d", len(servers)-1) {
		t.Fatalf("%d servers of %d bytes, %v", len(servers), size, err)
	}
}

func TestFetch(t *testing.T) {
	body, _ := os.ReadFile("testdata/vpngate.csv")
	status := http.StatusOK
	var mu sync.Mutex
	answer := func(s int, b []byte) {
		mu.Lock()
		status, body = s, b
		mu.Unlock()
	}
	client, r := loopback(t, http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		w.WriteHeader(status)
		_, _ = w.Write(body)
	}))
	servers, err := Fetch(context.Background(), client)
	if err != nil || len(servers) != 3 {
		t.Fatalf("%d servers, %v", len(servers), err)
	}
	if got := r.requests(); !slices.Equal(got, []string{"GET https://www.vpngate.net/api/iphone/"}) {
		t.Fatalf("requests = %v", got)
	}

	answer(http.StatusServiceUnavailable, []byte("busy\n"))
	var detailed *Error
	if _, err := Fetch(context.Background(), client); !errors.Is(err, ErrVPNGateUnreachable) || !errors.As(err, &detailed) || detailed.Detail != "503 busy" {
		t.Fatalf("a refusal: %v", err)
	}
	answer(http.StatusOK, bytes.Repeat([]byte("*"), maxVPNGateList+1))
	if _, err := Fetch(context.Background(), client); !errors.Is(err, ErrVPNGateList) {
		t.Fatalf("too large: %v", err)
	}
	if _, err := Fetch(context.Background(), &http.Client{Transport: refusing{}}); !errors.Is(err, ErrVPNGateUnreachable) {
		t.Fatalf("unreachable: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Fetch(ctx, client); err != context.Canceled {
		t.Fatalf("cancelled: %v", err)
	}
}

func server(host, country string, score int64) Server {
	return Server{HostName: host, Country: country, Score: score}
}

func TestPick(t *testing.T) {
	var all []Server
	for i := range 14 {
		all = append(all, server(fmt.Sprintf("jp%02d", i), "JP", int64(100-i)))
	}
	all = append(all, server("kr00", "KR", 50), server("kr01", "KR", 40), server("jp00", "JP", 1))

	if got := hosts(Pick(all, nil, 0, nil)); !slices.Equal(got, []string{"jp00", "jp01", "jp02", "jp03", "jp04"}) {
		t.Fatalf("defaults = %v", got)
	}
	if got := Pick(all, []string{"jp"}, 50, nil); len(got) != MaxCount {
		t.Fatalf("at most %d, got %d", MaxCount, len(got))
	}
	if got := hosts(Pick(all, []string{"KR", "TW"}, 5, nil)); !slices.Equal(got, []string{"kr00", "kr01"}) {
		t.Fatalf("korea = %v", got)
	}
	skip := map[string]time.Time{"jp00": time.Now().Add(-10 * time.Minute), "jp01": time.Now().Add(-2 * time.Hour)}
	if got := hosts(Pick(all, []string{"JP"}, 3, skip)); !slices.Equal(got, []string{"jp01", "jp02", "jp03"}) {
		t.Fatalf("after a failure = %v", got)
	}
	// What is still usable keeps its place; the failed one's place goes to the best left.
	if got := hosts(Pick(all, []string{"JP"}, 4, skip, "jp07", "jp00", "jp05", "gone", "jp09")); !slices.Equal(got, []string{"jp07", "jp01", "jp05", "jp02"}) {
		t.Fatalf("kept = %v", got)
	}
	if got := hosts(Pick(all, []string{"JP"}, 2, nil, "jp03", "jp03")); !slices.Equal(got, []string{"jp03", "jp00"}) {
		t.Fatalf("a repeated host = %v", got)
	}
}

func TestOutboundsAndGroup(t *testing.T) {
	body, _ := os.ReadFile("testdata/vpngate.csv")
	servers, err := Parse(body)
	if err != nil {
		t.Fatal(err)
	}
	out := Outbounds(append(servers[:2:2], servers[0]), "节点选择")
	if len(out) != 2 {
		t.Fatalf("%d outbounds", len(out))
	}
	o := servers[1].OpenVPN
	want := map[string]any{
		"name": "VPN Gate KR vpn771002934", "type": "openvpn", "server": "121.141.152.3", "port": 1698, "proto": "tcp",
		"cipher": "AES-128-CBC", "auth": "SHA1", "comp-lzo": "yes", "ca": o.CA, "cert": o.Cert, "key": o.Key,
		"handshake-timeout": 15, "ping": 10, "ping-restart": 60, "udp": true, "remote-dns-resolve": true,
		"dns": []string{"1.1.1.1", "8.8.8.8"}, "dialer-proxy": "节点选择",
	}
	if !reflect.DeepEqual(out[1], want) {
		t.Fatalf("outbound = %v", out[1])
	}
	if _, ok := Outbounds(servers, "")[0]["dialer-proxy"]; ok {
		t.Fatal("a dialer-proxy without a dialer")
	}

	names := []string{servers[0].Name(), servers[1].Name()}
	site := Group("VPN Gate 出口", names, ModeSite)
	if want := map[string]any{
		"name": "VPN Gate 出口", "type": "load-balance", "strategy": "consistent-hashing", "proxies": names,
		"url": "https://www.gstatic.com/generate_204", "interval": 120, "timeout": 5000, "max-failed-times": 2, "lazy": true,
	}; !reflect.DeepEqual(site, want) {
		t.Fatalf("site = %v", site)
	}
	single := Group("VPN Gate 出口", names, ModeSingle)
	if _, ok := single["strategy"]; single["type"] != "fallback" || ok {
		t.Fatalf("single = %v", single)
	}
	if empty := Group("VPN Gate 出口", nil, ModeSite); !reflect.DeepEqual(empty["proxies"], []string{"REJECT"}) {
		t.Fatalf("empty = %v", empty)
	}
}

func TestServerJSON(t *testing.T) {
	body, _ := os.ReadFile("testdata/vpngate.csv")
	servers, _ := Parse(body)
	data, err := json.Marshal(servers)
	if err != nil {
		t.Fatal(err)
	}
	var back []Server
	if err := json.Unmarshal(data, &back); err != nil || !reflect.DeepEqual(back, servers) {
		t.Fatalf("round trip: %v", err)
	}
	if !bytes.Contains(data, []byte(`"hostname":"vpn482019233","ip":"219.100.37.12","country":"JP","score":1520389,"ping_ms":8,"speed_bps":126314955,"openvpn":{"server":"219.100.37.12","port":443,"proto":"tcp"`)) {
		t.Fatalf("json = %.300s", data)
	}
}
