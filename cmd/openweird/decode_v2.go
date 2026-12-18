//go:build go1.27 && goexperiment.jsonv2

package main

import (
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"io"
)

func decodeRequest(body *io.LimitedReader, size int64, req *request) bool {
	if size <= 0 {
		return decodeStream(body, req)
	}
	// net/http frames the body. Check its length before decoding from one allocation.
	data := make([]byte, size+1)
	n, err := io.ReadFull(body, data)
	if err != io.ErrUnexpectedEOF || int64(n) != size {
		return false
	}
	return jsonv2.Unmarshal(data[:n], req, json.DefaultOptionsV1(), jsonv2.RejectUnknownMembers(true)) == nil
}
