package subscription

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"github.com/openweir/subconv/regions"
)

// A table the rules branch carried places nodes until a broken one would; then subconv's does.
func TestRegionsFollowTheBranchTable(t *testing.T) {
	old := RegionsFile
	RegionsFile = filepath.Join(t.TempDir(), "regions.json")
	t.Cleanup(func() { RegionsFile = old })
	if Regions() != regions.Default() || Regions().Of("Atlantis 01") != "" {
		t.Fatal("no table of the branch's yet")
	}
	newer := bytes.Replace(regions.JSON(), []byte(`"words":["香港"`), []byte(`"words":["atlantis","香港"`), 1)
	if err := os.WriteFile(RegionsFile, newer, 0o644); err != nil {
		t.Fatal(err)
	}
	if Regions().Of("Atlantis 01") != "HK" {
		t.Fatal("the branch's table is not used")
	}
	if err := os.WriteFile(RegionsFile, []byte(`[{"code":"ZZ"}]`), 0o644); err != nil {
		t.Fatal(err)
	}
	if Regions() != regions.Default() {
		t.Fatal("a broken table is used")
	}
}
