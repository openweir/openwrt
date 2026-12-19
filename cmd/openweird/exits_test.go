package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/openweir/openwrt/internal/control"
	"github.com/openweir/openwrt/internal/exits"
	"github.com/openweir/openwrt/internal/router"
)

func TestExitsViewMeshSecret(t *testing.T) {
	old := router.ExitsDir
	router.ExitsDir = t.TempDir()
	t.Cleanup(func() { router.ExitsDir = old })
	i := router.Intent{Policy: router.Policy{Mesh: []router.Mesh{{ID: "home", Kind: "tailscale"}, {ID: "work", Kind: "easytier"}}}}
	if err := router.SaveMeshSecret("home", "private-test-key"); err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(exitsView(i, nil, false))
	if err != nil || strings.Contains(string(b), "private-test-key") {
		t.Fatal("failed to encode public exit state", err)
	}
	var view struct {
		Mesh map[string]map[string]any `json:"mesh"`
	}
	if err := json.Unmarshal(b, &view); err != nil || view.Mesh["home"]["has_secret"] != true || view.Mesh["work"]["has_secret"] != false {
		t.Fatal(err, view)
	}
}

func TestMeshState(t *testing.T) {
	for _, tt := range []struct {
		state      string
		on, liveOK bool
		want       string
	}{
		{"online", true, true, "online"},
		{"needs-login", true, true, "waiting"},
		{"waiting", true, true, "waiting"},
		{"failed", true, true, "off"},
		{"starting", true, true, "connecting"},
		{"", true, true, "connecting"},
		{"online", false, true, ""},
		{"online", true, false, ""},
	} {
		i := router.Intent{Policy: router.Policy{Mesh: []router.Mesh{{ID: "home", Kind: "tailscale", Enabled: &tt.on}}}}
		var live []control.MeshStatus
		if tt.state != "" {
			live = []control.MeshStatus{{Name: "mesh:home", State: tt.state, Addresses: []string{"100.64.0.2/32", "fd00::2/128"}, PeerCount: 4}}
		}
		v := exitsView(i, live, tt.liveOK)["mesh"].(map[string]meshView)["home"]
		if v.State != tt.want {
			t.Fatal(tt, v)
		}
		if tt.want == "" || tt.state == "" {
			if v.Address != "" || v.Devices != 0 {
				t.Fatal(tt, v)
			}
		} else if v.Address != "100.64.0.2/32" || v.Devices != 4 {
			t.Fatal(tt, v)
		}
	}
}

func TestMeshAddresses(t *testing.T) {
	old := router.MeshDir
	router.MeshDir = t.TempDir()
	t.Cleanup(func() { router.MeshDir = old })
	dir := filepath.Join(router.MeshDir, "work")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "identity.public"), []byte("123456789a:0:public"), 0600); err != nil {
		t.Fatal(err)
	}
	i := router.Intent{Policy: router.Policy{Mesh: []router.Mesh{{ID: "work", Kind: "zerotier"}, {ID: "lab", Kind: "easytier"}}}}
	live := []control.MeshStatus{
		{Name: "mesh:lab", State: "online", Addresses: []string{"10.0.0.1/24"}, PeerCount: 2},
		{Name: "mesh:work", State: "online", NodeID: "abcdef0123", PeerCount: 3},
	}
	mesh := exitsView(i, live, true)["mesh"].(map[string]meshView)
	if mesh["work"].Address != "abcdef0123" || mesh["work"].Devices != 0 || mesh["lab"].Address != "10.0.0.1/24" || mesh["lab"].Devices != 0 {
		t.Fatal(mesh)
	}
	live[1].NodeID = ""
	if v := exitsView(i, live, true)["mesh"].(map[string]meshView)["work"]; v.Address != "123456789a" {
		t.Fatal(v)
	}
	if v := exitsView(i, nil, false)["mesh"].(map[string]meshView)["work"]; v.NodeID != "123456789a" || v.Address != "" {
		t.Fatal(v)
	}
}

func TestMeshLogin(t *testing.T) {
	status := router.Status{Phase: "running"}
	status.Intent.Policy.Mesh = []router.Mesh{
		{ID: "home", Kind: "tailscale"}, {ID: "work", Kind: "zerotier"},
		{ID: "disabled", Kind: "tailscale", Enabled: new(bool)}, {ID: "lab", Kind: "easytier"},
	}
	unexpected := func(context.Context, string) (string, error) {
		t.Fatal("unexpected login")
		return "", nil
	}
	for _, id := range []string{"unknown", "disabled", "lab"} {
		if _, err := meshLogin(t.Context(), status, id, unexpected); err == nil {
			t.Fatal(id)
		}
	}
	for _, raw := range []string{"http://example.org", "//example.org", "https:opaque", "https:///login", "https://:443", ""} {
		login := func(context.Context, string) (string, error) { return raw, nil }
		if _, err := meshLogin(t.Context(), status, "home", login); err != exits.ErrMeshLogin {
			t.Fatal(raw, err)
		}
	}
	for _, id := range []string{"home", "work"} {
		const link = "https://example.org/login?token=abc"
		got, err := meshLogin(t.Context(), status, id, func(ctx context.Context, name string) (string, error) {
			if _, ok := ctx.Deadline(); !ok || name != "mesh:"+id {
				t.Fatal(name, ok)
			}
			return link, nil
		})
		if err != nil || got["url"] != link {
			t.Fatal(got, err)
		}
	}
	status.Phase = "stopped"
	if _, err := meshLogin(t.Context(), status, "home", unexpected); err == nil {
		t.Fatal("login while stopped")
	}
}
