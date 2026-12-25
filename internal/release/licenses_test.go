package release

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCopyNoticesOfEmbeddedCode(t *testing.T) {
	root, dest := t.TempDir(), t.TempDir()
	for _, name := range []string{"LICENSE", "ATTRIB", "zstd/zstd.go", "zstd/internal/xxhash/LICENSE.txt",
		"zstd/internal/xxhash/notice.go", "s2/LICENSE"} {
		file := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(name), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	found, err := copyNotices(root, filepath.Join(root, "zstd/internal/xxhash"), dest)
	if err != nil || !found {
		t.Fatalf("found %v, error %v", found, err)
	}
	for name, want := range map[string]bool{
		"LICENSE": true, "ATTRIB": true, "zstd/internal/xxhash/LICENSE.txt": true,
		"zstd/internal/xxhash/notice.go": false, "s2/LICENSE": false,
	} {
		if _, err := os.Stat(filepath.Join(dest, name)); (err == nil) != want {
			t.Errorf("%s copied: %v, want %v", name, err == nil, want)
		}
	}

	if err := os.Remove(filepath.Join(root, "LICENSE")); err != nil {
		t.Fatal(err)
	}
	if found, err := copyNotices(root, filepath.Join(root, "zstd/internal/xxhash"), dest); err != nil || found {
		t.Errorf("a module without its own notice: found %v, error %v", found, err)
	}
}
