package subscription

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"slices"
	"time"

	"github.com/openweir/openwrt/internal/proxyspec"
)

const ManualSource = "local:manual"

func (p Profile) nodeName(id string) string {
	for _, n := range p.Nodes {
		if n.ID == id {
			return n.Name
		}
	}
	for _, g := range p.Groups {
		if g.ID == id {
			return g.Name
		}
	}
	return id
}

func (p Profile) NodeDocument(id string) (map[string]any, bool, error) {
	for _, n := range p.Nodes {
		if n.ID != id {
			continue
		}
		doc := maps.Clone(n.Outbound)
		doc["name"] = n.Name
		if via := n.Dialer(); via != "" {
			doc["dialer-proxy"] = p.nodeName(via)
		}
		_, edited := p.Originals[n.Name]
		return doc, edited, nil
	}
	return nil, false, errors.New("not_found")
}

// nodeError answers a refused node with the import notice that names why.
func nodeError(code string) error {
	switch code {
	case "invalid_endpoint":
		return errors.New("invalid_endpoint")
	case "node_limit":
		return errors.New("node_limit")
	case "mesh_node_skipped":
		return errors.New("mesh_node_skipped")
	case "mihomo_protocol_unsupported":
		return errors.New("mihomo_protocol_unsupported")
	case "node_missing_credential":
		return errors.New("node_missing_credential")
	case errInvalidCredential.Error():
		return errInvalidCredential
	case errSnellCredential.Error():
		return errSnellCredential
	case "dialer_proxy_unavailable":
		return errors.New("dialer_proxy_unavailable")
	case "dialer_proxy_cycle":
		return errors.New("dialer_proxy_cycle")
	}
	return errors.New("unsupported_node")
}

func (p *Profile) parseNode(doc map[string]any) (Node, error) {
	if doc == nil {
		return Node{}, errors.New("invalid_endpoint")
	}
	if err := proxyspec.Safe(doc); err != nil {
		return Node{}, err
	}
	// Resolve chains against this source, not the single proxy being parsed.
	via, chained := doc["dialer-proxy"]
	delete(doc, "dialer-proxy")
	body, err := json.Marshal(map[string]any{"proxies": []any{doc}})
	if err != nil {
		return Node{}, errors.New("invalid_request")
	}
	parsed, err := Parse(p.Source, body)
	if err != nil || len(parsed.Nodes) != 1 {
		for _, notice := range parsed.Notices {
			if notice.Code != "" {
				return Node{}, nodeError(notice.Code)
			}
		}
		if err != nil {
			return Node{}, err
		}
		return Node{}, errors.New("unsupported_node")
	}
	n := parsed.Nodes[0]
	if chained {
		name, ok := via.(string)
		if !ok || name == "" {
			return Node{}, errors.New("unsupported_node")
		}
		if clashTarget(name) != Direct {
			id := ""
			for _, other := range p.Nodes {
				if other.Name == name {
					id = other.ID
				}
			}
			for _, g := range p.Groups {
				if g.Name == name {
					id = g.ID
				}
			}
			if id == "" {
				return Node{}, errors.New("dialer_proxy_unavailable")
			}
			n.Outbound["dialer-proxy"] = id
		}
	}
	return n, nil
}

func (p *Profile) checkChains() error {
	ids := map[string]string{}
	for _, n := range p.Nodes {
		ids[n.ID] = n.ID
	}
	for _, g := range p.Groups {
		ids[g.ID] = g.ID
	}
	before := len(p.Notices)
	p.chains(ids, func(id string) bool { return ids[id] == "" })
	if len(p.Notices) > before {
		return nodeError(p.Notices[before].Code)
	}
	return nil
}

func (p *Profile) applyEdits(old *Profile) error {
	if old == nil || len(old.Originals) == 0 || len(p.Originals) > 0 {
		return nil
	}
	edits := map[string]Node{}
	byName := map[string]string{}
	for _, n := range p.Nodes {
		byName[n.Name] = n.ID
	}
	for _, g := range p.Groups {
		byName[g.Name] = g.ID
	}
	for _, n := range old.Nodes {
		if _, ok := old.Originals[n.Name]; ok {
			edits[n.Name] = n
		}
	}
	ids := map[string]string{}
	p.Originals = map[string]Node{}
	for i, n := range p.Nodes {
		if edit, ok := edits[n.Name]; ok {
			ids[n.ID] = edit.ID
			n.ID = edit.ID
			p.Originals[n.Name] = n
			edit.Outbound = maps.Clone(edit.Outbound)
			if via := edit.Dialer(); via != "" {
				target := byName[old.nodeName(via)]
				if target == "" {
					return errors.New("dialer_proxy_unavailable")
				}
				edit.Outbound["dialer-proxy"] = target
			}
			p.Nodes[i] = edit
		}
	}
	// The edits of nodes the update no longer has go with them; the subscription's details count them.
	p.DroppedEdits = len(edits) - len(p.Originals)
	remap := func(id string) string {
		if next, ok := ids[id]; ok {
			return next
		}
		return id
	}
	for _, n := range p.Nodes {
		if via := n.Dialer(); via != "" {
			n.Outbound["dialer-proxy"] = remap(via)
		}
	}
	for _, n := range p.Originals {
		if via := n.Dialer(); via != "" {
			n.Outbound["dialer-proxy"] = remap(via)
		}
	}
	for _, g := range p.Groups {
		for i, id := range g.Members {
			g.Members[i] = remap(id)
		}
		if id := field(g.Options, "default"); id != "" {
			g.Options["default"] = remap(id)
		}
	}
	for i, r := range p.Rules {
		p.Rules[i].Target = remap(r.Target)
	}
	p.Final = remap(p.Final)
	return p.checkChains()
}

func (p *Profile) changeNode(action, id string, doc map[string]any) (string, error) {
	manual := p.Source == ManualSource
	index := slices.IndexFunc(p.Nodes, func(n Node) bool { return n.ID == id })
	doc = maps.Clone(doc)
	if action == "add_node" {
		if !manual {
			return "", errors.New("invalid_request")
		}
		if len(p.Nodes) >= maxNodes {
			return "", errors.New("node_limit")
		}
		index = len(p.Nodes)
	} else if index < 0 {
		return "", errors.New("not_found")
	}
	switch action {
	case "remove_node":
		if !manual {
			return "", errors.New("invalid_request")
		}
		p.Nodes = slices.Delete(p.Nodes, index, index+1)
	case "restore_node":
		name := p.Nodes[index].Name
		original, ok := p.Originals[name]
		if !ok {
			return "", errors.New("invalid_request")
		}
		p.Nodes[index] = original
		delete(p.Originals, name)
	case "edit_node", "add_node":
		if !manual && doc != nil {
			doc["name"] = p.Nodes[index].Name
		}
		n, err := p.parseNode(doc)
		if err != nil {
			return "", err
		}
		for i, other := range p.Nodes {
			if i != index && other.Name == n.Name {
				return "", errors.New("duplicate_node")
			}
		}
		if action == "add_node" {
			n.ID = ref("node", []string{p.Source, n.Name, n.ID})
			for slices.ContainsFunc(p.Nodes, func(other Node) bool { return other.ID == n.ID }) {
				n.ID = ref("node", n.ID)
			}
			id = n.ID
			p.Nodes = append(p.Nodes, n)
		} else {
			if !manual {
				if p.Originals == nil {
					p.Originals = map[string]Node{}
				}
				if _, ok := p.Originals[n.Name]; !ok {
					p.Originals[n.Name] = p.Nodes[index]
				}
			}
			n.ID = id
			p.Nodes[index] = n
		}
	default:
		return "", errors.New("invalid_request")
	}
	return id, p.checkChains()
}

func (s *Store) ChangeNode(ctx context.Context, action, source, id, name string, doc map[string]any, validate Validator) (string, error) {
	r, err := s.read(source)
	if errors.Is(err, os.ErrNotExist) && action == "add_node" && source == ManualSource {
		r = &record{Source: source, Epoch: 1}
	} else if err != nil {
		return "", err
	}
	var p Profile
	creating := action == "add_node" && source == ManualSource && r.Current == nil
	if creating {
		if !safeLabel(name) {
			return "", errors.New("invalid_source")
		}
		p = Profile{Source: source, SchemaVersion: SchemaVersion, Format: "clash", Local: true}
	} else {
		p, err = currentProfile(r, nil)
		if err != nil {
			return "", err
		}
	}
	id, err = p.changeNode(action, id, doc)
	if err != nil {
		return "", err
	}
	var confirm func() error
	if validate != nil && len(p.Nodes) > 0 {
		confirm, err = validate(ctx, p)
		if err != nil {
			return "", err
		}
		if confirm == nil {
			return "", errors.New("preflight_revision_missing")
		}
	}
	err = s.updateContext(ctx, source, func(now *record) error {
		if now.Epoch != r.Epoch || now.Generation != r.Generation || now.Revoked != r.Revoked {
			return ErrSuperseded
		}
		if len(p.Nodes) == 0 {
			now.revoke()
			return nil
		}
		if confirm != nil {
			if err := confirm(); err != nil {
				return err
			}
		}
		if creating {
			now.Config = &Source{ID: source, Kind: "file", Name: name}
			if now.Revoked {
				now.Epoch++
				now.Revoked = false
			}
		}
		diff := changes(now.Current, p, nil)
		now.LastChange = &ChangeCounts{len(diff.Added), len(diff.Removed), len(diff.Groups)}
		now.Previous, now.Current = now.Current, &p
		now.Generation++
		now.PendingUpdate = nil
		now.Providers = nil
		now.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
		return nil
	})
	return id, err
}
