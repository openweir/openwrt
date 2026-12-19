package main

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os/exec"
	"strings"
	"time"

	"github.com/openweir/openwrt/internal/router"
)

// uhttpd supplies the session, rejecting caller-supplied tokens. A local
// ubus call from root has no session. Never pass a token in argv or to a job.
func canReadCredentials(ctx context.Context, session string) (bool, error) {
	const check = `
import { stdin } from "fs";
import { connect } from "ubus";
let result = connect().call("session", "access", {
 ubus_rpc_session: stdin.read("all"), object: "openweir", "function": "source_url"
});
if (result && type(result.access) == "bool") print(result.access ? "yes" : "no");
`
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/ucode", "-e", check)
	cmd.Stdin = strings.NewReader(session)
	out, err := cmd.Output()
	if err != nil {
		return false, err
	}
	if string(out) != "yes" && string(out) != "no" {
		return false, errors.New("invalid helper response")
	}
	return string(out) == "yes", nil
}

func rpcCall(ctx context.Context, method string, r io.Reader, access func(context.Context, string) (bool, error), send func(context.Context, string, []byte) ([]byte, error)) ([]byte, error) {
	b, e := io.ReadAll(io.LimitReader(r, (12<<20)+1))
	if e != nil {
		return nil, e
	}
	if len(b) > 12<<20 {
		return nil, errors.New("RPC body too large")
	}
	if len(b) == 0 {
		return send(ctx, method, nil)
	}
	var fields map[string]json.RawMessage
	if e = json.Unmarshal(b, &fields); e != nil || fields == nil {
		return nil, errors.New("expected an RPC object")
	}
	raw, ok := fields["ubus_rpc_session"]
	if !ok {
		return send(ctx, method, b)
	}
	var session string
	if json.Unmarshal(raw, &session) != nil || len(session) != 32 {
		return nil, errors.New("invalid request")
	}
	if _, err := hex.DecodeString(session); err != nil {
		return nil, errors.New("invalid request")
	}
	delete(fields, "ubus_rpc_session")
	b, e = json.Marshal(fields)
	if e != nil {
		return nil, e
	}

	if method == "subscription_read" {
		// Check the same normalized JSON the daemon decodes, including case aliases.
		var req struct{ Action string }
		if json.Unmarshal(b, &req) != nil {
			return nil, errors.New("invalid request")
		}
		if req.Action == "node" {
			allowed, err := access(ctx, session)
			if err != nil {
				return nil, err
			}
			if !allowed {
				return []byte(`{"ok":false,"error":"Permission denied"}`), nil
			}
		}
	}
	out, e := send(ctx, method, b)
	if method != "status" || !bytes.Contains(out, []byte(`"override`)) {
		return out, e
	}
	if e != nil {
		return nil, e
	}
	allowed, err := access(ctx, session)
	if err != nil {
		return nil, err
	}
	if allowed {
		return out, nil
	}
	var st router.Status
	if err = json.Unmarshal(out, &st); err != nil {
		return nil, err
	}
	hidden := st.Intent.Policy.Override != "" || len(st.Intent.Policy.Overrides) != 0
	st.Intent.Policy.Override = ""
	st.Intent.Policy.Overrides = nil
	return json.Marshal(struct {
		router.Status
		OverridesHidden bool `json:"overrides_hidden,omitempty"`
	}{st, hidden})
}

func decodeStream(body *io.LimitedReader, req *request) bool {
	before := body.N
	d := json.NewDecoder(body)
	d.DisallowUnknownFields()
	err := d.Decode(req)
	return err == io.EOF && body.N == before || err == nil && d.Decode(&struct{}{}) == io.EOF
}
