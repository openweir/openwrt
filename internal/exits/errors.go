// Package exits builds the chained exits (Cloudflare WARP, VPN Gate) and the mesh networks
// (Tailscale, ZeroTier, EasyTier) that the router compiles into its mihomo configuration.
// mihomo runs as its own process: nothing here reaches into it.
package exits

import "errors"

var (
	ErrWarpProtocol     = errors.New("warp_protocol_unknown")
	ErrWarpAccount      = errors.New("warp_account_invalid")
	ErrWarpUnreachable  = errors.New("warp_unreachable")
	ErrWarpRateLimited  = errors.New("warp_rate_limited")
	ErrWarpRegistration = errors.New("warp_registration_failed")
	ErrWarpBadResponse  = errors.New("warp_bad_response")
	ErrWarpNotEnabled   = errors.New("warp_not_enabled")

	ErrVPNGateUnreachable = errors.New("vpngate_unreachable")
	ErrVPNGateList        = errors.New("vpngate_list_invalid")
)

// Error is a code with what the far side said, for logs; Error() is the code alone.
type Error struct {
	Code   error
	Detail string
}

func (e *Error) Error() string { return e.Code.Error() }
func (e *Error) Unwrap() error { return e.Code }

func failure(code error, detail string) error {
	return &Error{Code: code, Detail: detail}
}
