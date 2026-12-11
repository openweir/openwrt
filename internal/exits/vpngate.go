package exits

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/csv"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const (
	vpnGateAPI     = "https://www.vpngate.net/api/iphone/"
	VPNGateTimeout = 60 * time.Second
	maxVPNGateList = 16 << 20
	MaxServers     = 500
	// maxServerBytes bounds the list as the caller keeps it, well under what it reads.
	maxServerBytes = 6 << 20

	DefaultCountry = "JP"
	DefaultCount   = 5
	MaxCount       = 10
	FailedFor      = time.Hour

	ModeSite   = "site"
	ModeSingle = "single"

	testURL = "https://www.gstatic.com/generate_204"
)

var vpnGateDNS = []string{"1.1.1.1", "8.8.8.8"}

type Server struct {
	HostName string  `json:"hostname"`
	IP       string  `json:"ip"`
	Country  string  `json:"country"`
	Score    int64   `json:"score"`
	PingMs   int64   `json:"ping_ms"`
	SpeedBps int64   `json:"speed_bps"`
	OpenVPN  OpenVPN `json:"openvpn"`
}

// Name is the server's outbound name, as Outbounds writes it.
func (s Server) Name() string {
	return "VPN Gate " + s.Country + " " + s.HostName
}

// Fetch downloads VPN Gate's list and reads it as Parse does.
func Fetch(ctx context.Context, client *http.Client) ([]Server, error) {
	parent := ctx
	ctx, cancel := context.WithTimeout(ctx, VPNGateTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, vpnGateAPI, nil)
	if err != nil {
		return nil, err
	}
	unreachable := func(err error) error {
		if parent.Err() != nil {
			return parent.Err()
		}
		return failure(ErrVPNGateUnreachable, err.Error())
	}
	response, err := client.Do(request)
	if err != nil {
		return nil, unreachable(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, maxVPNGateList+1))
	switch {
	case err != nil:
		return nil, unreachable(err)
	case response.StatusCode < 200 || response.StatusCode > 299:
		return nil, failure(ErrVPNGateUnreachable, fmt.Sprintf("%d %s", response.StatusCode, quote(body)))
	case len(body) > maxVPNGateList:
		return nil, failure(ErrVPNGateList, "larger than 16 MiB")
	}
	return Parse(body)
}

var vpnGateRequired = []string{"HostName", "IP", "Score", "CountryShort", "OpenVPN_ConfigData_Base64"}

// Parse reads the list: the TCP OpenVPN servers mihomo can dial, best score first. A list
// without its header line is an error; servers it cannot use are left out.
func Parse(body []byte) ([]Server, error) {
	body = bytes.TrimPrefix(body, []byte("\xef\xbb\xbf"))
	var columns map[string]int
	var servers []Server
	seen := map[string]bool{}
	for _, line := range strings.Split(string(body), "\n") {
		line = strings.TrimRight(line, "\r")
		switch {
		case line == "" || strings.HasPrefix(line, "*"):
			continue
		case strings.HasPrefix(line, "#"):
			if header, err := csvFields(line[1:]); err == nil {
				columns = columnIndex(header)
			}
			continue
		case columns == nil:
			continue
		}
		row, err := csvFields(line)
		if err != nil {
			continue
		}
		s, ok := readServer(row, columns)
		if !ok || seen[s.HostName] {
			continue
		}
		seen[s.HostName] = true
		servers = append(servers, s)
	}
	if columns == nil {
		return nil, failure(ErrVPNGateList, quote(body))
	}
	slices.SortStableFunc(servers, func(a, b Server) int {
		if a.Score != b.Score {
			if a.Score > b.Score {
				return -1
			}
			return 1
		}
		return strings.Compare(a.HostName, b.HostName)
	})
	size := 0
	for n, s := range servers {
		o := s.OpenVPN
		size += len(o.CA) + len(o.Cert) + len(o.Key) + len(o.TLSAuth) + 512
		if n == MaxServers || size > maxServerBytes {
			return servers[:n], nil
		}
	}
	return servers, nil
}

func csvFields(line string) ([]string, error) {
	reader := csv.NewReader(strings.NewReader(line))
	reader.FieldsPerRecord = -1
	reader.LazyQuotes = true
	return reader.Read()
}

func columnIndex(header []string) map[string]int {
	columns := map[string]int{}
	for i, name := range header {
		columns[strings.TrimSpace(name)] = i
	}
	for _, name := range vpnGateRequired {
		if _, ok := columns[name]; !ok {
			return nil
		}
	}
	return columns
}

func readServer(row []string, columns map[string]int) (Server, bool) {
	field := func(name string) string {
		if i, ok := columns[name]; ok && i < len(row) {
			return strings.TrimSpace(row[i])
		}
		return ""
	}
	s := Server{HostName: field("HostName"), Country: strings.ToUpper(field("CountryShort"))}
	if !validServerHost(s.HostName) || !validCountry(s.Country) {
		return s, false
	}
	// The project's own servers say so; the exit leaves them to that use.
	if strings.Contains(fold(field("Operator")+" "+field("Message")), "academic use only") {
		return s, false
	}
	address, err := netip.ParseAddr(field("IP"))
	if err != nil {
		return s, false
	}
	encoded := strings.Join(strings.Fields(field("OpenVPN_ConfigData_Base64")), "")
	if base64.StdEncoding.DecodedLen(len(encoded)) > maxOpenVPNConfig+2 {
		return s, false
	}
	config, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return s, false
	}
	var ok bool
	if s.OpenVPN, ok = convertOpenVPN(string(config)); !ok {
		return s, false
	}
	s.IP = address.Unmap().String()
	s.Score = count(field("Score"))
	s.PingMs = count(field("Ping"))
	s.SpeedBps = count(field("Speed"))
	return s, true
}

func validServerHost(host string) bool {
	if host == "" || len(host) > 64 {
		return false
	}
	for _, c := range []byte(host) {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '.' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

func validCountry(code string) bool {
	return len(code) == 2 && code[0] >= 'A' && code[0] <= 'Z' && code[1] >= 'A' && code[1] <= 'Z'
}

// fold lowers the text and makes every run of other than letters and digits one space.
func fold(text string) string {
	words := strings.FieldsFunc(strings.ToLower(strings.ToValidUTF8(text, " ")), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
	return strings.Join(words, " ")
}

// count reads a column the list may leave as "-" or empty.
func count(text string) int64 {
	n, err := strconv.ParseInt(text, 10, 64)
	if err != nil || n < 0 {
		return 0
	}
	return n
}

// Pick is the best count servers in countries that have not failed within FailedFor. Hosts
// in previous that are still usable keep their positions, so a load-balance group hashes
// sites to the same servers; new servers fill the gaps.
func Pick(servers []Server, countries []string, count int, skip map[string]time.Time, previous ...string) []Server {
	if len(countries) == 0 {
		countries = []string{DefaultCountry}
	}
	wanted := map[string]bool{}
	for _, c := range countries {
		wanted[strings.ToUpper(c)] = true
	}
	switch {
	case count <= 0:
		count = DefaultCount
	case count > MaxCount:
		count = MaxCount
	}
	now := time.Now()
	usable := map[string]Server{}
	var order []string
	for _, s := range servers {
		failed, ok := skip[s.HostName]
		if !wanted[s.Country] || ok && now.Sub(failed) < FailedFor {
			continue
		}
		if _, dup := usable[s.HostName]; !dup {
			usable[s.HostName] = s
			order = append(order, s.HostName)
		}
	}
	slots := make([]string, count)
	taken := map[string]bool{}
	for i, host := range previous {
		if i == count {
			break
		}
		if _, ok := usable[host]; ok && !taken[host] {
			slots[i], taken[host] = host, true
		}
	}
	next := 0
	for i := range slots {
		for slots[i] == "" && next < len(order) {
			if host := order[next]; !taken[host] {
				slots[i], taken[host] = host, true
			}
			next++
		}
	}
	var picked []Server
	for _, host := range slots {
		if host != "" {
			picked = append(picked, usable[host])
		}
	}
	return picked
}

// Outbounds are the servers as mihomo's openvpn outbounds, each named by Server.Name.
func Outbounds(servers []Server, dialer string) []map[string]any {
	var out []map[string]any
	seen := map[string]bool{}
	for _, s := range servers {
		if seen[s.HostName] {
			continue
		}
		seen[s.HostName] = true
		o := s.OpenVPN
		m := map[string]any{
			"name":   s.Name(),
			"type":   "openvpn",
			"server": o.Server,
			"port":   o.Port,
			"proto":  o.Proto,
			"cipher": o.Cipher,
			"auth":   o.Auth,
			"ca":     o.CA,
			// A handshake through the node may outlast a 5 s delay test; it goes on meanwhile.
			"handshake-timeout": 15,
			// Keepalive as VPN Gate's servers ask of OpenVPN's own client, so a dead tunnel restarts.
			"ping":               10,
			"ping-restart":       60,
			"udp":                true,
			"remote-dns-resolve": true,
			"dns":                slices.Clone(vpnGateDNS),
		}
		if len(o.DataCiphers) > 0 {
			m["data-ciphers"] = slices.Clone(o.DataCiphers)
		}
		for key, value := range map[string]string{"comp-lzo": o.CompLZO, "cert": o.Cert, "key": o.Key, "tls-auth": o.TLSAuth, "key-direction": o.KeyDirection} {
			if value != "" {
				m[key] = value
			}
		}
		if dialer != "" {
			m["dialer-proxy"] = dialer
		}
		out = append(out, m)
	}
	return out
}

// Group is the exit's group: ModeSite hashes each site to one server, so it keeps its
// address; ModeSingle uses the first server that works. With no members it rejects.
func Group(name string, members []string, mode string) map[string]any {
	g := map[string]any{
		"name":             name,
		"type":             "load-balance",
		"strategy":         "consistent-hashing",
		"proxies":          slices.Clone(members),
		"url":              testURL,
		"interval":         120,
		"timeout":          5000,
		"max-failed-times": 2,
		"lazy":             true,
	}
	if mode == ModeSingle {
		g["type"] = "fallback"
		delete(g, "strategy")
	}
	if len(members) == 0 {
		g["proxies"] = []string{"REJECT"}
	}
	return g
}
