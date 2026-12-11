package router

import (
	"errors"
	"regexp"
	"slices"
	"strconv"

	"go.yaml.in/yaml/v3"
)

// What an override may set: the keys a router does not need for taking over the traffic. The
// rules, nodes and groups are added to with prepend- and append-, never replaced, so the router's
// own routes and the groups the pages show stay.
var (
	overrideKeys = []string{"dns", "hosts", "sniffer", "rule-providers", "proxy-providers", "log-level", "ipv6", "tcp-concurrent",
		"unified-delay", "keep-alive-interval", "keep-alive-idle", "global-client-fingerprint", "global-ua", "ntp", "experimental",
		"prepend-rules", "append-rules", "prepend-proxies", "append-proxies", "prepend-proxy-groups", "append-proxy-groups"}
	overrideDNSKeys = []string{"enable", "listen", "enhanced-mode", "fake-ip-range", "fake-ip-filter", "fake-ip-filter-mode"}
	yamlLine        = regexp.MustCompile(`line (\d+)`)
)

// OverrideError names the line of an override the router cannot use, or 0 for the whole of it.
type OverrideError struct {
	Line   int
	Reason string
}

func (e OverrideError) Error() string {
	if e.Line > 0 {
		return e.Reason + " line " + strconv.Itoa(e.Line)
	}
	return e.Reason
}

// parseOverride reads an override, refusing what a router keeps for itself.
func parseOverride(text string) (obj, error) {
	var root yaml.Node
	if e := yaml.Unmarshal([]byte(text), &root); e != nil {
		line := 0
		if m := yamlLine.FindStringSubmatch(e.Error()); m != nil {
			line, _ = strconv.Atoi(m[1])
		}
		return nil, OverrideError{line, "override_yaml"}
	}
	if len(root.Content) == 0 {
		return obj{}, nil
	}
	doc := root.Content[0]
	if doc.Kind != yaml.MappingNode {
		return nil, OverrideError{doc.Line, "override_not_mapping"}
	}
	for j := 0; j+1 < len(doc.Content); j += 2 {
		key, value := doc.Content[j], doc.Content[j+1]
		switch {
		case key.Value == "rules" || key.Value == "proxies" || key.Value == "proxy-groups":
			return nil, OverrideError{key.Line, "override_replaces_routing"}
		case !slices.Contains(overrideKeys, key.Value):
			return nil, OverrideError{key.Line, "override_router_key"}
		case key.Value == "dns" && value.Kind == yaml.MappingNode:
			for k := 0; k+1 < len(value.Content); k += 2 {
				if slices.Contains(overrideDNSKeys, value.Content[k].Value) {
					return nil, OverrideError{value.Content[k].Line, "override_router_key"}
				}
			}
		case len(key.Value) > 8 && (key.Value[:8] == "prepend-" || key.Value[:7] == "append-") && value.Kind != yaml.SequenceNode:
			return nil, OverrideError{value.Line, "override_not_list"}
		}
	}
	var out obj
	if e := doc.Decode(&out); e != nil {
		return nil, OverrideError{doc.Line, "override_yaml"}
	}
	return out, nil
}

// applyOverrides lays the global override, then the subscription's own when it routes by its own
// rules, over a built configuration. Added rules go after the router's own (LAN, devices, QUIC) and
// before the custom and subscription rules, or before the final one.
func applyOverrides(config obj, i Intent, origins []ruleOrigin) error {
	texts := []string{i.Policy.Override}
	if i.Policy.Routing == RoutingSubscription {
		texts = append(texts, i.Policy.Overrides[i.Source])
	}
	for _, text := range texts {
		if text == "" {
			continue
		}
		o, err := parseOverride(text)
		if err != nil {
			return err
		}
		rules, _ := config["rules"].([]string)
		head := 0
		for head < len(origins) && slices.Contains([]string{"lan", "device", "builtin"}, origins[head].kind) {
			head++
		}
		for key, value := range o {
			switch key {
			case "prepend-rules", "append-rules":
				lines, err := lineList(value)
				if err != nil {
					return err
				}
				at := head
				if key == "append-rules" {
					at = max(len(rules)-1, 0)
				}
				rules = slices.Insert(rules, min(at, len(rules)), lines...)
				blank := make([]ruleOrigin, len(lines))
				origins = slices.Insert(origins, min(at, len(origins)), blank...)
			case "prepend-proxies", "append-proxies", "prepend-proxy-groups", "append-proxy-groups":
				list, ok := value.([]any)
				if !ok {
					return OverrideError{0, "override_not_list"}
				}
				field := key[len("prepend-"):]
				if key[0] == 'a' {
					field = key[len("append-"):]
				}
				existing, _ := config[field].([]obj)
				var added []obj
				for _, item := range list {
					m, ok := item.(obj)
					if !ok {
						return OverrideError{0, "override_not_mapping"}
					}
					added = append(added, m)
				}
				if key[0] == 'p' {
					config[field] = append(added, existing...)
				} else {
					config[field] = append(existing, added...)
				}
			case "rule-providers":
				// The router keeps its sets by name; an override adds or changes sets beside them.
				sets, _ := config[key].(map[string]obj)
				if sets == nil {
					sets = map[string]obj{}
				}
				more, ok := value.(obj)
				if !ok {
					return OverrideError{0, "override_not_mapping"}
				}
				for name, set := range more {
					m, ok := set.(obj)
					if !ok {
						return OverrideError{0, "override_not_mapping"}
					}
					old, _ := toMap(sets[name])
					sets[name] = merge(old, m).(obj)
				}
				config[key] = sets
			default:
				config[key] = merge(config[key], value)
			}
		}
		config["rules"] = rules
	}
	return nil
}

func lineList(v any) ([]string, error) {
	list, ok := v.([]any)
	if !ok {
		return nil, OverrideError{0, "override_not_list"}
	}
	out := make([]string, 0, len(list))
	for _, x := range list {
		s, ok := x.(string)
		if !ok {
			return nil, OverrideError{0, "override_not_list"}
		}
		out = append(out, s)
	}
	return out, nil
}

// merge lays b over a: mappings merge key by key, anything else replaces.
func merge(a, b any) any {
	am, aok := toMap(a)
	bm, bok := toMap(b)
	if !aok || !bok {
		return b
	}
	out := obj{}
	for k, v := range am {
		out[k] = v
	}
	for k, v := range bm {
		out[k] = merge(out[k], v)
	}
	return out
}

func toMap(v any) (obj, bool) {
	m, ok := v.(obj)
	return m, ok
}

// CheckOverride reads an override as the router would apply it.
func CheckOverride(text string) error {
	if len(text) > overrideMax {
		return errors.New("override too large")
	}
	_, err := parseOverride(text)
	return err
}
