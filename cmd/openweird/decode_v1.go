//go:build !go1.27 || !goexperiment.jsonv2

package main

import "io"

func decodeRequest(body *io.LimitedReader, _ int64, req *request) bool {
	return decodeStream(body, req)
}
