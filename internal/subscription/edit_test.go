package subscription

import (
	"errors"
	"testing"
)

func TestNodeEditFollowsNameAndRestoresLatestPull(t *testing.T) {
	s := OpenStore(t.TempDir())
	if err := s.Configure(Source{ID: "feed", Name: "Feed", Kind: "file"}); err != nil {
		t.Fatal(err)
	}
	pull := func(name, host string) Profile {
		t.Helper()
		body := "proxies:\n - {name: " + name + ", type: http, server: " + host + ", port: 8080}\nproxy-groups:\n - {name: Pick, type: select, proxies: [" + name + "]}\nrules:\n - MATCH,Pick"
		c, err := (Fetcher{}).Refresh(t.Context(), s, "feed", []byte(body), Policy{})
		if err != nil || c.Decision != "ready" {
			t.Fatal(err, c.Decision, c.Notices)
		}
		p, err := s.Load("feed")
		if err != nil || len(p.Nodes) != 1 {
			t.Fatal(err, p.Nodes)
		}
		return p
	}
	p := pull("Edge", "old.example")
	id := p.Nodes[0].ID
	doc, edited, err := p.NodeDocument(id)
	if err != nil || edited || doc["type"] != "http" || doc["name"] != "Edge" {
		t.Fatal(doc, edited, err)
	}
	doc["server"], doc["name"] = "local.example", "Ignored"
	change := func(action string) {
		t.Helper()
		got, err := s.ChangeNode(t.Context(), action, "feed", id, "", doc, nil)
		if err != nil || got != id {
			t.Fatal(got, err)
		}
	}
	change("edit_node")
	p = pull("Edge", "new.example")
	if p.Nodes[0].Server != "local.example" || p.Nodes[0].Name != "Edge" || p.Nodes[0].ID != id || !p.Summary().Nodes[0].Edited || p.Groups[0].Members[0] != id {
		t.Fatal(p)
	}
	change("restore_node")
	p, err = s.Load("feed")
	if err != nil || p.Nodes[0].ID != id || p.Nodes[0].Server != "new.example" || p.Summary().Nodes[0].Edited {
		t.Fatal(p, err)
	}
	change("edit_node")
	p = pull("Other", "other.example")
	if len(p.Originals) != 0 || p.DroppedEdits != 1 {
		t.Fatal(p.Originals, p.DroppedEdits)
	}
	p = pull("Edge", "returned.example")
	if p.Nodes[0].Server != "returned.example" || p.Summary().Nodes[0].Edited || p.DroppedEdits != 0 {
		t.Fatal(p)
	}
}

func TestManualNodeHistoryAndValidation(t *testing.T) {
	s := OpenStore(t.TempDir())
	change := func(action, id string, doc map[string]any) (string, error) {
		return s.ChangeNode(t.Context(), action, ManualSource, id, "Hand", doc, nil)
	}
	mesh := map[string]any{"name": "Home", "type": "tailscale", "auth-key": "tskey-fixture"}
	if _, err := change("add_node", "", mesh); err == nil || err.Error() != "mesh_node_skipped" {
		t.Fatal(err)
	}
	doc := map[string]any{"name": "Edge", "type": "http", "server": "edge.example", "port": 80, "routing-mark": 1}
	if _, err := change("add_node", "", doc); err == nil || err.Error() != "unsupported_node" {
		t.Fatal(err)
	}
	delete(doc, "routing-mark")
	id, err := change("add_node", "", doc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = change("add_node", "", doc); err == nil || err.Error() != "duplicate_node" {
		t.Fatal(err)
	}
	doc["name"] = "Renamed"
	if got, err := change("edit_node", id, doc); err != nil || got != id {
		t.Fatal(got, err)
	}
	if err = s.Rollback(ManualSource); err != nil {
		t.Fatal(err)
	}
	p, err := s.Load(ManualSource)
	if err != nil || p.Nodes[0].Name != "Edge" {
		t.Fatal(p, err)
	}
	if _, err = change("remove_node", id, nil); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Load(ManualSource); !errors.Is(err, ErrRevoked) {
		t.Fatal(err)
	}
	if list, err := s.List(); err != nil || len(list) != 0 {
		t.Fatal(list, err)
	}
	if _, err = change("add_node", "", doc); err != nil {
		t.Fatal(err)
	}
}
