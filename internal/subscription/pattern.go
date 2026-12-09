package subscription

import (
	"time"

	"github.com/dlclark/regexp2"
)

// compilePattern reads a filter or rename expression as mihomo does, with regexp2 and its
// default options, so lookarounds pick the same nodes here as on the core.
func compilePattern(expr string) (r *regexp2.Regexp, ok bool) {
	defer func() {
		if recover() != nil {
			r, ok = nil, false
		}
	}()
	r, err := regexp2.Compile(expr, regexp2.None)
	if err != nil {
		return nil, false
	}
	// A pattern that backtracks without end must not hold up a refresh on the router.
	r.MatchTimeout = 100 * time.Millisecond
	return r, true
}

func matchPattern(r *regexp2.Regexp, s string) bool {
	ok, err := r.MatchString(s)
	return ok && err == nil
}

func replacePattern(r *regexp2.Regexp, s, with string) string {
	if out, err := r.Replace(s, with, 0, -1); err == nil {
		return out
	}
	return s
}
