package kernel

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/openweir/openwrt/internal/mirror"
	"github.com/openweir/subconv/mirrors"
)

// A copy that fails its size and SHA-256 check moves on to the next host, and only a host whose
// copy passed is remembered.
func TestDownloadSkipsACopyThatFailsItsCheck(t *testing.T) {
	const tag = "v1.19.0"
	name := assetName(tag, "amd64")
	good, bad := []byte("the release archive"), []byte("<html>busy</html>")
	urls := mirrors.Releases(Repository, tag, name)
	if urls[0] != origin+"/"+tag+"/"+name {
		t.Fatal(urls[0])
	}
	serveReleases(t, map[string][]byte{urls[0]: bad, urls[1]: good})

	dst := filepath.Join(t.TempDir(), name)
	if err := downloadArchive(context.Background(), Source{}, tag, name, dst, pin{Name: name, Size: int64(len(good)), Hash: Digest(good)}); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(dst); !bytes.Equal(b, good) {
		t.Fatalf("%q", b)
	}
	if mirror.Leader("releases") != "gh-proxy.com" {
		t.Fatalf("remembered %q", mirror.Leader("releases"))
	}
}

// Where GitHub cannot be reached and a mirror's copy fails its check, the check is the error:
// it is no temporary outage to retry.
func TestDownloadReportsTheFailedCheckOverAnUnreachableAddress(t *testing.T) {
	const tag = "v1.19.0"
	name := assetName(tag, "amd64")
	urls := mirrors.Releases(Repository, tag, name)
	githubLeads(t)
	old := httpClient
	httpClient = &http.Client{Transport: releaseTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.String() == urls[1] {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("<html>busy</html>")), Header: make(http.Header)}, nil
		}
		return nil, errors.New("connection refused")
	})}
	t.Cleanup(func() { httpClient = old })

	err := downloadArchive(context.Background(), Source{}, tag, name, filepath.Join(t.TempDir(), name), pin{Name: name, Size: 19, Hash: Digest([]byte("the release archive"))})
	if err == nil || !strings.Contains(err.Error(), "SHA-256") {
		t.Fatal(err)
	}
	if mirror.Leader("releases") != "github.com" {
		t.Fatal("a failed copy was remembered")
	}
}
