// Package mirror is where the router fetches what lives on GitHub, from subconv's host list, which
// OpenWeir's apps use too: a repository's files from jsDelivr, its mirrors and GitHub, a release's
// assets from GitHub and a proxy of it. The first download of each kind races the hosts and the
// fastest leads from then on; a host that fails gives way to the next in the list's order. Hosts
// are not trusted: every caller checks what it gets against a size and SHA-256 learned elsewhere,
// or, as the China lists do, against what a working copy must hold.
package mirror

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/openweir/openwrt/internal/atomicfile"
	"github.com/openweir/subconv/mirrors"
)

// StateFile remembers the host that leads each kind of download, until the router restarts.
var StateFile = "/var/run/openweir/download-mirror"

const raceTimeout = 3 * time.Second

// Files returns the URLs of a repository's file at ref, in the order to try them.
func Files(ctx context.Context, client *http.Client, repo, ref, path string) []string {
	return order(ctx, client, mirrors.Files(repo, ref, path))
}

// Releases returns the URLs of a release's asset, in the order to try them; tag "latest" names
// the latest release.
func Releases(ctx context.Context, client *http.Client, repo, tag, file string) []string {
	return order(ctx, client, mirrors.Releases(repo, tag, file))
}

// order puts the host that led last first, the others in the list's order; before any download
// worked, the hosts in the order they answered. The caller remembers the one that worked.
func order(ctx context.Context, client *http.Client, urls []string) []string {
	lead := leaders()[kind(urls[0])]
	if lead == "" {
		return mirrors.Fastest(ctx, client, urls, raceTimeout)
	}
	if i := slices.IndexFunc(urls, func(u string) bool { return host(u) == lead }); i > 0 {
		return append([]string{urls[i]}, append(urls[:i:i], urls[i+1:]...)...)
	}
	return urls
}

// Remember makes the host of a URL that just worked lead its kind of download.
func Remember(u string) {
	if k := kind(u); k != "" {
		remember(k, host(u))
	}
}

func remember(kind, host string) {
	l := leaders()
	if l[kind] == host {
		return
	}
	l[kind] = host
	b, _ := json.Marshal(l)
	if os.MkdirAll(filepath.Dir(StateFile), 0o755) == nil {
		_ = atomicfile.WriteFile(StateFile, b, 0o644, "."+filepath.Base(StateFile)+"-*")
	}
}

// Leader returns the host that leads a kind of download ("files" or "releases"), or "".
func Leader(kind string) string { return leaders()[kind] }

func leaders() map[string]string {
	l := map[string]string{}
	if b, err := os.ReadFile(StateFile); err == nil {
		_ = json.Unmarshal(b, &l)
	}
	return l
}

func kind(u string) string {
	h := host(u)
	for k, hosts := range map[string][]mirrors.Mirror{"files": mirrors.FileHosts("", ""), "releases": mirrors.ReleaseHosts()} {
		if slices.ContainsFunc(hosts, func(m mirrors.Mirror) bool { return host(m.URL) == h }) {
			return k
		}
	}
	return ""
}

func host(u string) string {
	p, err := url.Parse(u)
	if err != nil {
		return ""
	}
	return p.Host
}
