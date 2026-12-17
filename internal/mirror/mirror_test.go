package mirror

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/openweir/subconv/mirrors"
)

type answer func(*http.Request) (*http.Response, error)

func (f answer) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Before any download worked, the hosts go in the order they answer; afterwards the one that
// worked leads, the others in the list's order, and each kind of download keeps its own.
func TestTheHostThatWorkedLeads(t *testing.T) {
	StateFile = filepath.Join(t.TempDir(), "state")
	files := mirrors.Files("o/r", "main", "a.json")
	client := &http.Client{Transport: answer(func(r *http.Request) (*http.Response, error) {
		if r.Method != http.MethodHead {
			t.Errorf("%s %s", r.Method, r.URL)
		}
		if r.URL.Host != "gcore.jsdelivr.net" {
			time.Sleep(200 * time.Millisecond)
		}
		return &http.Response{StatusCode: 200, Body: http.NoBody}, nil
	})}
	if got := Files(context.Background(), client, "o/r", "main", "a.json"); !strings.Contains(got[0], "gcore.jsdelivr.net") || len(got) != len(files) {
		t.Fatal(got)
	}
	Remember(files[3])
	quiet := &http.Client{Transport: answer(func(r *http.Request) (*http.Response, error) {
		t.Errorf("raced again: %s", r.URL)
		return nil, http.ErrHandlerTimeout
	})}
	want := append([]string{files[3]}, slices.Delete(slices.Clone(files), 3, 4)...)
	if got := Files(context.Background(), quiet, "o/r", "main", "a.json"); !slices.Equal(got, want) {
		t.Fatal(got)
	}
	releases := mirrors.Releases("o/r", "v1", "f.ipk")
	Remember(releases[1])
	if got := Releases(context.Background(), quiet, "o/r", "v1", "f.ipk"); !slices.Equal(got, []string{releases[1], releases[0]}) {
		t.Fatal(got)
	}
	if Leader("files") != "fastly.jsdelivr.net" || Leader("releases") != "gh-proxy.com" {
		t.Fatal(Leader("files"), Leader("releases"))
	}
	if b, _ := os.ReadFile(StateFile); !strings.Contains(string(b), `"releases":"gh-proxy.com"`) {
		t.Fatal(string(b))
	}
}

// The plugin updater is a shell script with its own copy of the release hosts.
func TestPackageUpdaterKeepsTheReleaseHosts(t *testing.T) {
	b, err := os.ReadFile("../../packaging/openwrt/package-update")
	if err != nil {
		t.Fatal(err)
	}
	line := regexp.MustCompile(`(?m)^ hosts='([^']*)'$`).FindSubmatch(b)
	var want []string
	for _, m := range mirrors.ReleaseHosts() {
		want = append(want, m.URL)
	}
	if line == nil || !slices.Equal(strings.Fields(string(line[1])), want) {
		t.Fatalf("package-update hosts %q, subconv %q", line, want)
	}
}
