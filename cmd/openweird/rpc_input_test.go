package main

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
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
		if !tc.writer && (strings.Contains(string(out), "password") || strings.Contains(string(out), "token")) {
			t.Fatal("credentials exposed")
		}
	}
}

func TestRPCCredentialCheckFailsClosed(t *testing.T) {
	access := func(context.Context, string) (bool, error) { return false, errors.New("ubus unavailable") }
	send := func(context.Context, string, []byte) ([]byte, error) { t.Fatal("sent private read"); return nil, nil }
	for _, sid := range []string{`null`, `""`, `"0123456789abcdef0123456789abcdef"`} {
		out, err := rpcCall(t.Context(), "subscription_read", strings.NewReader(`{"ubus_rpc_session":`+sid+`,"action":"node"}`), access, send)
		if err == nil || out != nil {
			t.Fatal("unverified session")
		}
	}
}
