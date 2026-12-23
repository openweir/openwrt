package router

import (
	"context"
	"errors"
	"net/url"
	"strconv"
)

type LatencySettings struct {
	Method    string `json:"method"`
	Interval  int    `json:"interval"`
	Timeout   int    `json:"timeout"`
	Tolerance int    `json:"tolerance"`
	URL       string `json:"url"`
}

func DefaultLatency() LatencySettings {
	return LatencySettings{"connect", 600, 3, 50, "http://www.gstatic.com/generate_204"}
}

// options are the settings by the UCI options that keep them.
func (l LatencySettings) options() map[string]string {
	return map[string]string{"latency_method": l.Method, "latency_url": l.URL, "latency_interval": strconv.Itoa(l.Interval),
		"latency_timeout": strconv.Itoa(l.Timeout), "latency_tolerance": strconv.Itoa(l.Tolerance)}
}

func ReadLatency(ctx context.Context) LatencySettings {
	l := DefaultLatency()
	if v := uci(ctx, "latency_method"); v != "" && v != "url" {
		l.Method = v
	}
	if v := uci(ctx, "latency_url"); v != "" {
		l.URL = v
	}
	for key, p := range map[string]*int{"interval": &l.Interval, "timeout": &l.Timeout, "tolerance": &l.Tolerance} {
		if v := uci(ctx, "latency_"+key); v != "" {
			n, e := strconv.Atoi(v)
			if e != nil {
				n = -1
			}
			*p = n
		}
	}
	return l
}

func (l LatencySettings) Validate() error {
	u, e := url.Parse(l.URL)
	if e != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") ||
		l.Interval < 30 || l.Interval > 86400 || l.Timeout < 1 || l.Timeout > 30 || l.Tolerance < 0 || l.Tolerance > 5000 ||
		(l.Method != "connect" && l.Method != "tcp" && l.Method != "icmp" && l.Method != "url") {
		return errors.New("invalid network preferences")
	}
	return nil
}

// groups is what the automatic groups take from the settings: the probe method is the pages' own.
func (l LatencySettings) groups() LatencySettings {
	l.Method = ""
	return l
}
