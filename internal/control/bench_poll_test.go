package control

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

func BenchmarkConnectionPoll(b *testing.B) {
	var buf strings.Builder
	buf.WriteString(`{"connections":[`)
	for i := range 2000 {
		if i > 0 {
			buf.WriteByte(',')
		}
		fmt.Fprintf(&buf, `{"id":"flow-%d","metadata":{"network":"tcp","sourceIP":"192.0.2.1","host":"example.org","destinationPort":"443"},"chains":["node-a","Proxy"],"rule":"Match","download":1000}`, i)
	}
	buf.WriteString("]}")
	body := buf.String()
	old := transport
	defer func() { transport = old }()
	transport = &http.Client{Transport: roundTrip(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	c := Client{Secret: "test-control-secret"}
	for b.Loop() {
		remaining := 3
		err := c.Connections(b.Context(), func(context.Context) error {
			remaining--
			if remaining == 0 {
				return context.Canceled
			}
			return nil
		}, func(Connection) {})
		if err != context.Canceled {
			b.Fatal(err)
		}
	}
}
