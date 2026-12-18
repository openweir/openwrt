//go:build !go1.27 || !goexperiment.jsonv2

package main

import "io"

func decodeRequest(body *io.LimitedReader, size int64, req *request) bool {
	before := body.N
	return decodeStream(body, req) && (size <= 0 || before-body.N == size)
}
