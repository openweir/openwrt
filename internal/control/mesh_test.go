package control

import (
	"errors"
	"net/http"
	"reflect"
	"testing"
)

func TestMeshControl(t *testing.T) {
	c := serveController(t, func(r *http.Request) (int, string) {
		switch r.Method + " " + r.URL.RequestURI() {
		case "GET /mesh":
			return 200, `{"mesh":[{"name":"mesh:home","type":"Tailscale","state":"online","addresses":["100.64.0.2/32"],"peerCount":3},{"name":"mesh:work","type":"ZeroTier","state":"waiting","nodeId":"123456789a","networkName":"office","loginUrl":"https://example.org/join","error":"pending"}]}`
		case "POST /mesh/start":
			return 204, ""
		case "POST /mesh/mesh:a%2Fb%3Fc/login":
			return 200, `{"url":"https://example.org/login"}`
		}
		t.Fatal(r.Method, r.URL)
		return 404, ""
	})
	if err := c.StartMesh(t.Context()); err != nil {
		t.Fatal(err)
	}
	want := []MeshStatus{
		{Name: "mesh:home", Type: "Tailscale", State: "online", Addresses: []string{"100.64.0.2/32"}, PeerCount: 3},
		{Name: "mesh:work", Type: "ZeroTier", State: "waiting", NodeID: "123456789a", NetworkName: "office", LoginURL: "https://example.org/join", Error: "pending"},
	}
	if got, err := c.Mesh(t.Context()); err != nil || !reflect.DeepEqual(got, want) {
		t.Fatal(got, err)
	}
	if url, err := c.MeshLogin(t.Context(), "mesh:a/b?c"); err != nil || url != "https://example.org/login" {
		t.Fatal(url, err)
	}
}

func TestMeshControlUnavailable(t *testing.T) {
	c := serveController(t, func(*http.Request) (int, string) { return 404, "" })
	_, list := c.Mesh(t.Context())
	_, login := c.MeshLogin(t.Context(), "mesh:home")
	for _, err := range []error{list, login, c.StartMesh(t.Context())} {
		if !errors.Is(err, ErrNoMeshControl) {
			t.Fatal(err)
		}
	}
}
