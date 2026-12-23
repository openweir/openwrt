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
	ErrWarpCheck        = errors.New("warp_check_failed")
	ErrWarpNode         = errors.New("warp_no_node")

	ErrVPNGateUnreachable = errors.New("vpngate_unreachable")
	ErrVPNGateList        = errors.New("vpngate_list_invalid")

	ErrMeshKind          = errors.New("mesh_kind_unknown")
	ErrMeshLogin         = errors.New("mesh_login_failed")
	ErrMeshID            = errors.New("mesh_id_invalid")
	ErrMeshName          = errors.New("mesh_name_invalid")
	ErrMeshDialer        = errors.New("mesh_dialer_invalid")
	ErrMeshHostname      = errors.New("mesh_hostname_invalid")
	ErrMeshControlURL    = errors.New("mesh_control_url_invalid")
	ErrMeshAuthKey       = errors.New("mesh_auth_key_invalid")
	ErrMeshNetworkID     = errors.New("mesh_network_id_invalid")
	ErrMeshNetworkName   = errors.New("mesh_network_name_invalid")
	ErrMeshSecretMissing = errors.New("mesh_network_secret_missing")
	ErrMeshSecret        = errors.New("mesh_network_secret_invalid")
	ErrMeshPeersMissing  = errors.New("mesh_peers_missing")
	ErrMeshPeer          = errors.New("mesh_peer_invalid")
	ErrMeshIPv4          = errors.New("mesh_ipv4_invalid")
)

// Error is a code with what the far side said, for logs; Error() is the code alone.
type Error struct {
	Code   error
	Detail string
	// refused is set when the service answered that it did nothing.
	refused bool
}

func (e *Error) Error() string { return e.Code.Error() }
func (e *Error) Unwrap() error { return e.Code }

func failure(code error, detail string) error {
	return &Error{Code: code, Detail: detail}
}
