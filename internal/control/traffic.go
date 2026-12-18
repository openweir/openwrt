package control

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net"
	"regexp"
	"slices"
	"strings"
	"time"
)

type Traffic struct {
	Available bool   `json:"available"`
	Down      uint64 `json:"down_bytes_per_second"`
	Up        uint64 `json:"up_bytes_per_second"`
	DownTotal uint64 `json:"down_bytes"`
	UpTotal   uint64 `json:"up_bytes"`
}
type Connection struct {
	ID          string   `json:"id"`
	Source      string   `json:"device,omitempty"`
	Destination string   `json:"destination,omitempty"`
	Network     string   `json:"network,omitempty"`
	Rule        string   `json:"rule,omitempty"`
	Outbound    string   `json:"outbound,omitempty"`
	Chain       []string `json:"chain,omitempty"`
	Created     int64    `json:"created_at,omitempty"`
	Closed      int64    `json:"closed_at,omitempty"`
	Result      string   `json:"result"`
	Upload      uint64   `json:"upload,omitempty"`
	Download    uint64   `json:"download,omitempty"`
	// Bytes a second between the last two snapshots, while the connection is open.
	UpRate   uint64 `json:"up_rate,omitempty"`
	DownRate uint64 `json:"down_rate,omitempty"`
}
type tracked struct {
	ID          string    `json:"id"`
	Rule        string    `json:"rule"`
	RulePayload string    `json:"rulePayload"`
	Upload      uint64    `json:"upload"`
	Download    uint64    `json:"download"`
	Start       time.Time `json:"start"`
	Chains      []string  `json:"chains"`
	Metadata    struct {
		Network         string `json:"network"`
		Host            string `json:"host"`
		SourceIP        string `json:"sourceIP"`
		DestinationIP   string `json:"destinationIP"`
		DestinationPort string `json:"destinationPort"`
	} `json:"metadata"`
}

func join(host, port string) string {
	if host == "" || port == "" {
		return host
	}
	return net.JoinHostPort(host, port)
}

type counters struct{ upload, download, upRate, downRate uint64 }

type flow struct {
	counters
	chain []string
}

func (c counters) update(id string) Connection {
	result := "routed"
	if c.upload != 0 || c.download != 0 {
		result = "traffic_observed"
	}
	return Connection{ID: id, Result: result, Upload: c.upload, Download: c.download, UpRate: c.upRate, DownRate: c.downRate}
}

func (t *tracked) connection(c counters) Connection {
	m := t.Metadata
	dest := m.Host
	if dest == "" {
		dest = m.DestinationIP
	}
	r := c.update(t.ID)
	r.Source, r.Network, r.Destination = m.SourceIP, m.Network, join(dest, m.DestinationPort)
	r.Rule = t.Rule
	if t.RulePayload != "" {
		r.Rule += "," + t.RulePayload
	}
	r.Chain = t.Chains
	if len(r.Chain) > 0 {
		r.Outbound = r.Chain[0]
	}
	if !t.Start.IsZero() {
		r.Created = t.Start.UnixMilli()
	}
	return r
}

// dialFailure matches the core's report of a connection it could not open:
// [TCP] dial <outbound> [(match <rule>/<payload>)] <source>[(<process>)] --> <destination> error: <cause>
var dialFailure = regexp.MustCompile(`\[(TCP|UDP)\] dial (\S+) (?:\(match ([^/]+)/(.*?)\) )?(\S+?)(?:\(.*?\))? --> (\S+) error: `)

// FailedDial reads a core log line that reports a failed dial as a closed connection record.
// The cause stays out: it can carry node addresses and free-form server text.
func FailedDial(line string, now int64) (Connection, bool) {
	m := dialFailure.FindStringSubmatch(line)
	if m == nil {
		return Connection{}, false
	}
	source := m[5]
	if host, _, e := net.SplitHostPort(source); e == nil {
		source = host
	}
	out := fromCore(m[2])
	c := Connection{Source: source, Destination: m[6], Network: strings.ToLower(m[1]), Outbound: out, Chain: []string{out}, Created: now, Closed: now, Result: "failed"}
	if m[3] != "" {
		c.Rule = m[3] + "," + m[4]
	}
	return c, true
}

// Connections records each connection the core opens, changes or closes, and the traffic it has
// carried so far, comparing one snapshot with the next. wait sets the pace: a connection opened
// and closed between two snapshots is never seen.
func (c Client) Connections(ctx context.Context, wait func(context.Context) error, record func(Connection)) error {
	var previous map[string]flow
	var snapshot struct {
		Connections []tracked `json:"connections"`
	}
	var buf bytes.Buffer
	var last time.Time
	for {
		if err := c.callBuffered(ctx, "GET", "/connections", nil, &snapshot, &buf); err != nil {
			return err
		}
		if buf.Cap() > 1<<20 {
			buf = bytes.Buffer{}
		}
		now := time.Now()
		elapsed := now.Sub(last).Seconds()
		last = now
		active := make(map[string]flow, len(snapshot.Connections))
		for i := range snapshot.Connections {
			t := &snapshot.Connections[i]
			if t.ID == "" {
				continue
			}
			for j, name := range t.Chains {
				t.Chains[j] = fromCore(name)
			}
			old, ok := previous[t.ID]
			counts := counters{upload: t.Upload, download: t.Download}
			if ok && elapsed > 0 {
				counts.upRate, counts.downRate = rate(old.upload, t.Upload, elapsed), rate(old.download, t.Download, elapsed)
			}
			active[t.ID] = flow{counts, t.Chains}
			switch {
			case !ok || !slices.Equal(old.chain, t.Chains):
				record(t.connection(counts))
			case old.counters != counts:
				// Counter updates must never bring back a dropped record.
				record(counts.update(t.ID))
			}
		}
		for id, item := range previous {
			if _, ok := active[id]; !ok {
				item.upRate, item.downRate = 0, 0
				closed := item.update(id)
				closed.Closed = now.UnixMilli()
				record(closed)
			}
		}
		previous = active
		// Omitted JSON fields must not inherit values from an earlier snapshot.
		if cap(snapshot.Connections) > 4096 {
			snapshot.Connections = nil
		} else {
			clear(snapshot.Connections)
			snapshot.Connections = snapshot.Connections[:0]
		}
		if err := wait(ctx); err != nil {
			return err
		}
	}
}

func rate(before, after uint64, seconds float64) uint64 {
	if after <= before {
		return 0
	}
	return uint64(float64(after-before) / seconds)
}

func (c Client) Traffic(ctx context.Context) (Traffic, error) {
	r, e := c.request(ctx, "GET", "/traffic", nil)
	if e != nil {
		return Traffic{}, e
	}
	defer r.Close()
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 256), bufio.MaxScanTokenSize)
	if !scanner.Scan() {
		if e = scanner.Err(); e == nil {
			e = errors.New("empty traffic sample")
		}
		return Traffic{}, e
	}
	var sample struct {
		Up        uint64 `json:"up"`
		Down      uint64 `json:"down"`
		UpTotal   uint64 `json:"upTotal"`
		DownTotal uint64 `json:"downTotal"`
	}
	if e = json.Unmarshal(scanner.Bytes(), &sample); e != nil {
		return Traffic{}, e
	}
	return Traffic{Available: true, Up: sample.Up, Down: sample.Down, UpTotal: sample.UpTotal, DownTotal: sample.DownTotal}, nil
}
