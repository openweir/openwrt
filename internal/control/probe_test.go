package control

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func serveController(t *testing.T, handler func(*http.Request) (int, string)) Client {
	t.Helper()
	old := transport
	t.Cleanup(func() { transport = old })
	transport = &http.Client{Transport: roundTrip(func(req *http.Request) (*http.Response, error) {
		if req.URL.Host != Address || req.Header.Get("Authorization") != "Bearer test-control-secret" {
			t.Fatal("request left authenticated loopback")
		}
		code, body := handler(req)
		return &http.Response{StatusCode: code, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	return Client{Secret: "test-control-secret"}
}
func TestMeasureUsesDirectResponseAndSeparatesControlFailures(t *testing.T) {
	for _, test := range []struct {
		code       int
		nodeFailed bool
	}{{200, false}, {503, true}, {504, true}, {401, false}, {404, false}, {500, false}} {
		client := serveController(t, func(r *http.Request) (int, string) {
			if r.Method != "GET" || r.URL.EscapedPath() != "/proxies/HK%2F01/delay" || r.URL.Query().Get("url") != "https://example.org/a?x=1&y=2" || r.URL.Query().Get("timeout") != "7000" {
				t.Fatal(r.URL)
			}
			return test.code, `{"delay":18}`
		})
		s, e := client.Measure(context.Background(), "HK/01", "https://example.org/a?x=1&y=2", 7*time.Second)
		if test.code == 200 && (e != nil || s.Delay != 18 || s.Measured == 0) || test.code != 200 && (e == nil || errors.Is(e, ErrProbeFailed) != test.nodeFailed) {
			t.Fatal(test, s, e)
		}
	}
}
func TestSelectRequiresReadbackAndMapsDirect(t *testing.T) {
	selected := "old"
	calls := 0
	c := serveController(t, func(r *http.Request) (int, string) {
		if r.URL.Path != "/proxies/domestic" {
			t.Fatal(r.URL)
		}
		calls++
		if r.Method == "PUT" {
			b, _ := io.ReadAll(r.Body)
			if string(b) != `{"name":"DIRECT"}` {
				t.Fatal(string(b))
			}
			return 204, ""
		}
		return 200, `{"now":"` + selected + `"}`
	})
	if e := c.Select(context.Background(), "domestic", "@direct"); e == nil {
		t.Fatal("unconfirmed selection")
	}
	selected = "DIRECT"
	if e := c.Select(context.Background(), "domestic", "@direct"); e != nil || calls != 4 {
		t.Fatal(e, calls)
	}
}
func TestSnapshotConnectionUsesObservedChainAndBytes(t *testing.T) {
	c := serveController(t, func(*http.Request) (int, string) {
		return 200, `{"connections":[{"id":"flow","metadata":{"network":"tcp","sourceIP":"192.0.2.1","sourcePort":"91","host":"example.org","destinationPort":"443"},"chains":["DIRECT","Domestic"],"rule":"Match","upload":10}]}`
	})
	ctx, end := context.WithCancel(context.Background())
	defer end()
	var item Connection
	wait := func(ctx context.Context) error { <-ctx.Done(); return ctx.Err() }
	err := c.Connections(ctx, wait, func(v Connection) { item = v; end() })
	if !errors.Is(err, context.Canceled) || item.Outbound != "@direct" || item.Chain[1] != "Domestic" || item.Result != "traffic_observed" || item.Destination != "example.org:443" || item.Upload != 10 {
		t.Fatal(item, err)
	}
}
func TestConnectionIsRecordedAgainAsItsTrafficGrows(t *testing.T) {
	polls := 0
	c := serveController(t, func(*http.Request) (int, string) {
		polls++
		if polls == 4 {
			return 200, `{"connections":[]}`
		}
		download := []string{"5", "5", "40"}[polls-1]
		return 200, `{"connections":[{"id":"flow","metadata":{"network":"tcp","sourceIP":"192.0.2.1","host":"example.org","destinationPort":"443"},"chains":["node-a","Proxy"],"rule":"Match","download":` + download + `}]}`
	})
	ctx, end := context.WithCancel(context.Background())
	defer end()
	var seen []Connection
	wait := func(ctx context.Context) error {
		if polls >= 4 {
			end()
		}
		return ctx.Err()
	}
	_ = c.Connections(ctx, wait, func(v Connection) { seen = append(seen, v) })
	if len(seen) != 3 || seen[0].Download != 5 || seen[0].Destination != "example.org:443" {
		t.Fatalf("%+v", seen)
	}
	// Traffic and the close come as updates alone, so a record the history has dropped
	// cannot come back with them.
	for _, v := range seen[1:] {
		if v.ID != "flow" || v.Destination != "" || v.Created != 0 || v.Chain != nil {
			t.Fatalf("an update carried the whole connection: %+v", v)
		}
	}
	if seen[1].Download != 40 || seen[1].Closed != 0 || seen[2].Download != 40 || seen[2].Closed == 0 {
		t.Fatalf("%+v", seen)
	}
}

func TestControllerRuleCountsAndProxyIDs(t *testing.T) {
	client := serveController(t, func(r *http.Request) (int, string) {
		if r.Method == "GET" {
			switch r.URL.Path {
			case "/providers/rules":
				return 200, `{"providers":{"geo":{"ruleCount":1204,"type":"Rule"},"empty":{"ruleCount":0}}}`
			case "/proxies":
				return 200, `{"proxies":{"node:a":{},"DIRECT":{}}}`
			}
		}
		t.Fatal(r.URL)
		return 404, ""
	})
	counts, err := client.RuleSets(t.Context())
	if err != nil || len(counts) != 2 || counts["geo"] != 1204 || counts["empty"] != 0 {
		t.Fatal(counts, err)
	}
	ids, err := client.ProxyIDs(t.Context(), []string{"node:a", "node:b", "@direct"})
	if err != nil || !ids["node:a"] || ids["node:b"] || !ids["@direct"] {
		t.Fatal(ids, err)
	}
}

func TestConnectionPollClearsMissingFieldsAndPreservesHistory(t *testing.T) {
	replies := []string{
		`{"connections":[{"id":"a","metadata":{"host":"first"},"chains":["DIRECT"],"upload":10}]}`,
		`{"connections":[{"id":"a","chains":["REJECT"]}]}`,
		`{}`,
	}
	client := serveController(t, func(*http.Request) (int, string) {
		reply := replies[0]
		replies = replies[1:]
		return 200, reply
	})
	var seen []Connection
	err := client.Connections(t.Context(), func(context.Context) error {
		if len(replies) == 0 {
			return context.Canceled
		}
		return nil
	}, func(v Connection) { seen = append(seen, v) })
	if !errors.Is(err, context.Canceled) || len(seen) != 3 || seen[0].Chain[0] != "@direct" || seen[1].Outbound != "@reject" || seen[1].Upload != 0 || seen[1].Destination != "" || seen[2].Closed == 0 {
		t.Fatal(seen, err)
	}
}

func TestConnectionPollRejectsPartialSnapshots(t *testing.T) {
	for _, tail := range []string{"{}", strings.Repeat(" ", maxResponse)} {
		c := serveController(t, func(*http.Request) (int, string) { return 200, `{"connections":[{"id":"flow"}]}` + tail })
		err := c.Connections(t.Context(), func(context.Context) error { t.Fatal("wait after invalid poll"); return nil }, func(Connection) { t.Fatal("published invalid snapshot") })
		if err == nil {
			t.Fatal("accepted invalid snapshot")
		}
	}
}

func TestTrafficReadsOneLongSample(t *testing.T) {
	c := serveController(t, func(*http.Request) (int, string) {
		return 200, strings.Repeat(" ", 1024) + `{"up":4,"down":7,"upTotal":31,"downTotal":99}` + "\n{}\n"
	})
	got, err := c.Traffic(t.Context())
	if err != nil || got != (Traffic{Available: true, Up: 4, Down: 7, UpTotal: 31, DownTotal: 99}) {
		t.Fatal(got, err)
	}
}
