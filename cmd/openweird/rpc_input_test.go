package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/openweir/openwrt/internal/router"
)

func TestRPCCredentialAccess(t *testing.T) {
	const sid = "0123456789abcdef0123456789abcdef"
	const status = `{"phase":"direct","saved":{"mode":"smart","policy":{"layout":2,"override":"password","overrides":{"one":"token"}}}}`
	for _, tc := range []struct {
		method, body        string
		writer, check, send bool
		want                string
	}{
		{"subscription_read", `"action":"list"`, false, false, true, "list"},
		{"subscription_read", `"action":"node"`, false, true, false, "Permission denied"},
		{"subscription_read", `"ACTION":"node"`, false, true, false, "Permission denied"},
		{"subscription_read", `"Action":"list","action":"node"`, false, true, false, "Permission denied"},
		{"subscription_read", `"action":"node"`, true, true, true, "node"},
		{"status", `"limit":0`, false, true, true, "direct"},
		{"status", `"limit":0`, true, true, true, "password"},
	} {
		checked, sent := false, false
		access := func(_ context.Context, session string) (bool, error) {
			checked = true
			if session != sid {
				t.Fatal("wrong session")
			}
			return tc.writer, nil
		}
		send := func(_ context.Context, method string, b []byte) ([]byte, error) {
			sent = true
			if method != tc.method || strings.Contains(string(b), sid) || strings.Contains(string(b), "ubus_rpc_session") {
				t.Fatal("session forwarded or method changed")
			}
			if method == "status" {
				return []byte(status), nil
			}
			return b, nil
		}
		out, err := rpcCall(t.Context(), tc.method, strings.NewReader(`{"ubus_rpc_session":"`+sid+`",`+tc.body+`}`), access, send)
		if err != nil || sent != tc.send || checked != tc.check || !json.Valid(out) || !strings.Contains(string(out), tc.want) {
			t.Fatal(tc, string(out), err)
		}
		if tc.method == "status" {
			var reply map[string]json.RawMessage
			if err := json.Unmarshal(out, &reply); err != nil {
				t.Fatal(err)
			}
			flag, present := reply["overrides_hidden"]
			if present == tc.writer || (!tc.writer && string(flag) != "true") {
				t.Fatal("unexpected overrides_hidden", string(out))
			}
		}
		if !tc.writer && (strings.Contains(string(out), "password") || strings.Contains(string(out), "token")) {
			t.Fatal("credentials exposed")
		}
	}
}

func TestRPCReaderWithoutOverrides(t *testing.T) {
	access := func(context.Context, string) (bool, error) { return false, nil }
	send := func(context.Context, string, []byte) ([]byte, error) {
		return []byte(`{"phase":"direct","saved":{"policy":{"overrides":{}}}}`), nil
	}
	out, err := rpcCall(t.Context(), "status", strings.NewReader(`{"ubus_rpc_session":"0123456789abcdef0123456789abcdef"}`), access, send)
	if err != nil || !json.Valid(out) || strings.Contains(string(out), "overrides_hidden") {
		t.Fatal(string(out), err)
	}
}

func TestRPCCredentialCheckFailsClosed(t *testing.T) {
	access := func(_ context.Context, sid string) (bool, error) {
		if sid != "0123456789abcdef0123456789abcdef" {
			t.Fatal("invalid session sent to helper")
		}
		return false, errors.New("ubus unavailable")
	}
	send := func(context.Context, string, []byte) ([]byte, error) { t.Fatal("sent private read"); return nil, nil }
	for _, sid := range []string{`null`, `""`, `"0123456789abcdef0123456789abcdeg"`, `"0123456789abcdef0123456789abcdef"`} {
		out, err := rpcCall(t.Context(), "subscription_read", strings.NewReader(`{"ubus_rpc_session":`+sid+`,"action":"node"}`), access, send)
		if err == nil || out != nil {
			t.Fatal("unverified session")
		}
	}
}

func TestRPCStatusLookupFailureDiscardsPrivateReply(t *testing.T) {
	const authenticated = `{"ubus_rpc_session":"0123456789abcdef0123456789abcdef"}`
	const private = `{"saved":{"policy":{"layout":2,"overrides":{"one":"token"}}}}`
	const public = `{"phase":"direct"}`
	lookupErr := errors.New("ubus unavailable")
	access := func(context.Context, string) (bool, error) { return false, lookupErr }
	reply := private
	send := func(context.Context, string, []byte) ([]byte, error) { return []byte(reply), nil }
	call := func(input string) ([]byte, error) {
		return rpcCall(t.Context(), "status", strings.NewReader(input), access, send)
	}
	if out, err := call(authenticated); out != nil || !errors.Is(err, lookupErr) {
		t.Fatal("private reply survived failed session access", err)
	}
	if out, err := call(`{}`); err != nil || string(out) != private {
		t.Fatal("local root status was restricted", err)
	}
	reply = public
	if out, err := call(authenticated); err != nil || string(out) != public {
		t.Fatal("public status depended on session access", err)
	}
}

func TestManagerRequestBoundaries(t *testing.T) {
	s := app{sys: router.NewSystem()}
	for _, tc := range []struct {
		body string
		code int
	}{
		{"", 200}, {" ", 400}, {"{}", 200}, {"{}{}", 400}, {"{} false", 400}, {`{"other":1}`, 400},
	} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest("POST", "/logs", strings.NewReader(tc.body)))
		if w.Code != tc.code {
			t.Fatal(tc, w.Code)
		}
	}
	for _, size := range []int{12 << 20, 12<<20 + 1} {
		w := httptest.NewRecorder()
		req := httptest.NewRequest("POST", "/logs", strings.NewReader("{}"+strings.Repeat(" ", size-2)))
		req.ContentLength = -1
		s.ServeHTTP(w, req)
		if size == 12<<20 && w.Code != 200 || size > 12<<20 && w.Code != 413 {
			t.Fatal(size, w.Code)
		}
	}
}

func TestCappedOutputDrainsAfterOverflow(t *testing.T) {
	o := cappedOutput{limit: 4}
	for _, p := range []string{"123", "4", "56", "789"} {
		if n, err := o.Write([]byte(p)); err != nil || n != len(p) {
			t.Fatal(n, err)
		}
	}
	if string(o.data) != "12345" {
		t.Fatal(string(o.data))
	}
}

func TestManagerUsesSameValidationForFramedAndStreamedRequests(t *testing.T) {
	s := app{sys: router.NewSystem()}
	for _, tc := range []struct {
		body string
		code int
	}{
		{"", 200}, {"   ", 400}, {`{"ARGS":{"anything":true}}`, 200},
		{`{"args":{},"other":0}`, 400}, {`{"args":{},"other":0,"args":null}`, 400},
		{`{"limit":1} []`, 400}, {`{"args":{"content":"` + strings.Repeat("x", 1<<20) + `"}}`, 200},
	} {
		for _, stream := range []bool{false, true} {
			w := httptest.NewRecorder()
			req := httptest.NewRequest("POST", "/logs", strings.NewReader(tc.body))
			if stream {
				req.ContentLength = -1
			}
			s.ServeHTTP(w, req)
			if w.Code != tc.code {
				t.Fatalf("stream %v, %.40q: got %d, want %d", stream, tc.body, w.Code, tc.code)
			}
		}
	}
}

func TestRequestFrameLength(t *testing.T) {
	s := app{sys: router.NewSystem()}
	for _, test := range []struct {
		body string
		size int64
	}{
		{"{}", 3}, {"{} ", 2}, {"", 2},
	} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "/logs", strings.NewReader(test.body))
		if test.body == "" {
			r.Body = http.NoBody
		}
		r.ContentLength = test.size
		s.ServeHTTP(w, r)
		if w.Code != 400 {
			t.Errorf("%q advertised as %d bytes returned %d", test.body, test.size, w.Code)
		}
	}
}

func FuzzManagerRequestDecoders(f *testing.F) {
	for _, body := range []string{
		"", " ", "null", "[]", "{}{}", "{} false", "{", "{}\n", `{"other":true}`,
		`{"ACTION":"list","action":"node","action":null}`,
		`{"args":{"future":1,"future":2},"revision":18446744073709551615}`,
		`{"policy":{"layout":2,"unknown":true},"args":null}`,
		`{"policy":{"layout":2},"policy":{"devices":[{}]}}`,
		`{"revision":18446744073709551616}`, `{"limit":1.0}`, `{"limit":"2"}`,
		`{"args":1e99999,"limit":0,"limit":3}`, `{"source":"\ud800"}`, "{\"node\":\"\xff\"}",
	} {
		f.Add(body)
	}
	f.Fuzz(func(t *testing.T, body string) {
		size := int64(len(body))
		reader := func() *io.LimitedReader {
			return &io.LimitedReader{R: strings.NewReader(body), N: size + 1}
		}
		var framed, stream request
		a := decodeRequest(reader(), size, &framed)
		b := decodeStream(reader(), &stream)
		if a != b || a && !reflect.DeepEqual(framed, stream) {
			t.Fatalf("decoder mismatch for %.100q: framed=%v stream=%v", body, a, b)
		}
	})
}
