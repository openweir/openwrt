package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/binary"
	"net"
	"net/netip"
	"time"
)

func echoRequest(v4 bool) []byte {
	b := make([]byte, 24)
	rand.Read(b[4:])
	b[0] = 128
	if v4 {
		b[0] = 8
		var sum uint32
		for i := 0; i < len(b); i += 2 {
			sum += uint32(binary.BigEndian.Uint16(b[i:]))
		}
		for sum > 65535 {
			sum = sum>>16 + sum&65535
		}
		binary.BigEndian.PutUint16(b[2:], ^uint16(sum))
	}
	return b
}

func echoReply(request, reply []byte) bool {
	typ := byte(129)
	if request[0] == 8 {
		typ = 0
	}
	return len(reply) == len(request) && reply[0] == typ && reply[1] == 0 && bytes.Equal(request[4:], reply[4:])
}

func ping(ctx context.Context, addr netip.Addr) (time.Duration, error) {
	addr = addr.Unmap()
	network := "ip6:ipv6-icmp"
	if addr.Is4() {
		network = "ip4:icmp"
	}
	c, err := net.DialIP(network, nil, &net.IPAddr{IP: addr.AsSlice(), Zone: addr.Zone()})
	if err != nil {
		return 0, err
	}
	defer c.Close()
	stop := context.AfterFunc(ctx, func() { c.Close() })
	defer stop()
	request := echoRequest(addr.Is4())
	start := time.Now()
	if _, err = c.Write(request); err != nil {
		return 0, err
	}
	var buf [256]byte
	for {
		n, _, err := c.ReadFromIP(buf[:])
		if err != nil {
			return 0, err
		}
		if echoReply(request, buf[:n]) {
			return time.Since(start), nil
		}
	}
}
