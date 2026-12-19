package main

import (
	"encoding/json"
	"strings"
	"testing"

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
	b, err := json.Marshal(exitsView(i))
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
