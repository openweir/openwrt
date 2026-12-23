package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/openweir/openwrt/internal/router"
)

// rpcd lists, forwards and authorises the same methods. Other proxy plugins are stopped on start
// without asking, so nothing confirms a conflict any more.
func TestRPCMethodsMatchACL(t *testing.T) {
	script, err := os.ReadFile("../../files/usr/libexec/rpcd/openweir")
	if err != nil {
		t.Fatal(err)
	}
	_, rest, _ := strings.Cut(string(script), "<<'JSON'\n")
	list, _, _ := strings.Cut(rest, "\nJSON\n")
	var signatures map[string]json.RawMessage
	if err := json.Unmarshal([]byte(list), &signatures); err != nil {
		t.Fatal(err)
	}
	var listed []string
	for method := range signatures {
		listed = append(listed, method)
	}
	forward := regexp.MustCompile(`case "\$2" in ([a-z_|]+)\) exec /usr/sbin/openweird call`).FindStringSubmatch(string(script))
	if forward == nil {
		t.Fatal("rpcd call dispatch not found")
	}
	forwarded := strings.Split(forward[1], "|")

	b, err := os.ReadFile("../../files/usr/share/rpcd/acl.d/openweir.json")
	if err != nil {
		t.Fatal(err)
	}
	var acl map[string]struct {
		Read, Write struct {
			Ubus map[string][]string `json:"ubus"`
		}
	}
	if err := json.Unmarshal(b, &acl); err != nil {
		t.Fatal(err)
	}
	granted := slices.Concat(acl["openweir"].Read.Ubus["openweir"], acl["openweir"].Write.Ubus["openweir"])

	for _, set := range [][]string{listed, forwarded, granted} {
		slices.Sort(set)
	}
	if !slices.Equal(listed, forwarded) || !slices.Equal(listed, granted) {
		t.Fatalf("listed %v\nforwarded %v\ngranted %v", listed, forwarded, granted)
	}
	if !slices.Contains(listed, "conflicts") || slices.Contains(listed, "confirm_conflicts") {
		t.Fatal(listed)
	}
	// A subscription link carries the provider's credential: only write access reads it.
	if slices.Contains(acl["openweir"].Read.Ubus["openweir"], "source_url") || !slices.Contains(acl["openweir"].Write.Ubus["openweir"], "source_url") {
		t.Fatal("source_url must need write access")
	}
	s := &app{m: router.New(router.Disk{Path: filepath.Join(t.TempDir(), "intent.json")}, nil, router.DefaultTiming), sys: router.NewSystem()}
	if _, err := s.handle(context.Background(), "confirm_conflicts", request{Token: "token"}); err == nil || err.Error() != "unknown operation" {
		t.Fatal(err)
	}
	if _, err := s.handle(context.Background(), "subscription_read", request{Action: "url"}); err == nil || err.Error() != "unknown read operation" {
		t.Fatal(err)
	}
}

func BenchmarkReadRPC(b *testing.B) {
	m := router.New(router.Disk{Path: filepath.Join(b.TempDir(), "intent.json")}, nil, router.DefaultTiming)
	_, err := m.Change(nil, func(i *router.Intent) error {
		i.Choices["plan:default"] = make(map[string]string)
		for j := range 500 {
			i.Choices["plan:default"][fmt.Sprint(j)] = "node"
		}
		return nil
	})
	if err != nil {
		b.Fatal(err)
	}
	s := app{m: m, sys: router.NewSystem(), jobs: map[string]job{"test": {Stage: "done"}}}
	for j := range 512 {
		s.sys.Records().Log("service", "info", fmt.Sprint(j))
	}
	for _, method := range []string{"task", "logs"} {
		b.Run(method, func(b *testing.B) {
			for b.Loop() {
				if _, err := s.handle(b.Context(), method, request{Task: "test", Limit: 50}); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func TestStaleSelectionIsRejectedBeforeLoadingTheProfile(t *testing.T) {
	s := &app{m: router.New(router.Disk{Path: filepath.Join(t.TempDir(), "intent.json")}, nil, router.DefaultTiming), sys: router.NewSystem()}
	for _, method := range []string{"select_node", "select_region"} {
		if _, err := s.handle(t.Context(), method, request{Source: "previous"}); err == nil || err.Error() != "source has changed" {
			t.Fatal(method, err)
		}
	}
}

// A policy from an older release, as a restored backup sends it, keeps the groups that started on
// WARP there.
func TestAnOlderPolicyKeepsItsGroupsOnWARP(t *testing.T) {
	s := &app{m: router.New(router.Disk{Path: filepath.Join(t.TempDir(), "intent.json")}, nil, router.DefaultTiming), sys: router.NewSystem()}
	restore := func(raw string) router.Intent {
		t.Helper()
		var policy router.Policy
		if err := json.Unmarshal([]byte(raw), &policy); err != nil {
			t.Fatal(err)
		}
		if _, err := s.handle(t.Context(), "policy", request{Policy: policy}); err != nil {
			t.Fatal(err)
		}
		return s.m.Status().Intent
	}
	for _, defaults := range []string{"", `,"defaults":1`} {
		for id, others := range map[string]string{"first": `["exit:warp","@direct"]`, "last": `["@direct","exit:warp"]`} {
			id += strconv.Itoa(len(defaults))
			i := restore(`{"layout":2,"plan_id":"` + id + `","plans":[{"id":"` + id + `","name":"P","edited":true,"groups":[{"id":"local:video","name":"Video","members":[],"others":` + others + `}]}]` + defaults + `}`)
			want := ""
			if strings.HasPrefix(id, "first") {
				want = router.WARP
			}
			if got := i.Choices["plan:"+id]["local:video"]; got != want {
				t.Fatal(id, i.Choices)
			}
		}
	}
}
