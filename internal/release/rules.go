package release

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/openweir/subconv/mirrors"
)

// A pin's source is a file of meta-rules-dat at a commit, as repo@ref/path, which any host of the
// repository's files serves (subconv's mirrors).
const rulesRepo = "MetaCubeX/meta-rules-dat"

var rulesSource = regexp.MustCompile(`^MetaCubeX/meta-rules-dat@([0-9a-f]{40})/(.+)$`)

var (
	ruleAssets = map[string]string{"geoip-cn.mrs": "geo/geoip/cn.mrs", "geosite-cn.mrs": "geo/geosite/cn.mrs"}
	geoData    = map[string]string{"GeoIP.dat": "geoip.dat", "GeoSite.dat": "geosite.dat", "country.mmdb": "country.mmdb", "ASN.mmdb": "GeoLite2-ASN.mmdb"}
	hexSHA     = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

type pin struct {
	name, sha, ref, path string
	length               int
}

func readCatalog(path string, expected map[string]string) ([]pin, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var pins []pin
	seen := map[string]bool{}
	for _, row := range splitLines(string(raw)) {
		f := strings.Fields(row)
		if len(f) != 4 {
			return nil, fmt.Errorf("invalid asset record in %s", filepath.Base(path))
		}
		length, err := strconv.Atoi(f[1])
		path, known := expected[f[2]]
		source := rulesSource.FindStringSubmatch(f[3])
		if err != nil || !known || seen[f[2]] || !hexSHA.MatchString(f[0]) || length <= 0 || length >= 64<<20 || source == nil || source[2] != path {
			return nil, fmt.Errorf("invalid asset record for %s", f[2])
		}
		seen[f[2]] = true
		pins = append(pins, pin{f[2], f[0], source[1], path, length})
	}
	if len(seen) != len(expected) {
		return nil, fmt.Errorf("missing pins in %s", filepath.Base(path))
	}
	return pins, nil
}

// CheckRules verifies the pinned MetaCubeX rule assets in dir. With refresh, it downloads
// the pinned sources, from the first host whose copy matches, and rewrites the files instead.
func CheckRules(dir string, refresh bool) error {
	pinned, err := readCatalog(filepath.Join(dir, "CATALOG"), ruleAssets)
	if err != nil {
		return err
	}
	if _, err := readCatalog(filepath.Join(dir, "GEODATA"), geoData); err != nil {
		return err
	}
	client := &http.Client{Timeout: 60 * time.Second}
	for _, p := range pinned {
		path := filepath.Join(dir, p.name)
		if !refresh {
			data, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			if !p.matches(data) {
				return fmt.Errorf("incorrect content for %s", p.name)
			}
			continue
		}
		var data []byte
		for _, u := range mirrors.Files(rulesRepo, p.ref, p.path) {
			if data = download(client, u, p.length); p.matches(data) {
				break
			}
		}
		if !p.matches(data) {
			return fmt.Errorf("no host serves %s as pinned", p.name)
		}
		if err := os.WriteFile(path, data, 0o644); err != nil {
			return err
		}
	}
	return nil
}

func (p pin) matches(data []byte) bool {
	sum := sha256.Sum256(data)
	return len(data) == p.length && hex.EncodeToString(sum[:]) == p.sha
}

func download(client *http.Client, u string, length int) []byte {
	resp, err := client.Get(u)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, int64(length)+1))
	return data
}
