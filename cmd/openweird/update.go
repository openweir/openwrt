package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"strings"
	"syscall"
)

var errUpdateFailed = errors.New("verified plugin update failed")

func updateOutcome(out, stderr []byte, exitErr error) (json.RawMessage, error) {
	if exitErr == nil && json.Valid(out) {
		return out, nil
	}
	msg := strings.TrimSpace(string(stderr))
	last := strings.TrimSpace(msg[strings.LastIndexByte(msg, '\n')+1:])
	if updaterReasons[last] {
		return nil, errors.New(last)
	}
	return nil, errUpdateFailed
}

func (s *app) applyUpdate(ctx context.Context) (json.RawMessage, error) {
	dir := s.paths.update
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, errUpdateFailed
	}
	const flags = os.O_CREATE | os.O_TRUNC | os.O_WRONLY
	out, err := os.OpenFile(dir+"/out", flags, 0600)
	if err != nil {
		return nil, errUpdateFailed
	}
	defer out.Close()
	stderr, err := os.OpenFile(dir+"/err", flags, 0600)
	if err != nil {
		return nil, errUpdateFailed
	}
	defer stderr.Close()
	cmd := exec.Command("/usr/libexec/openweir/package-update", "apply")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	cmd.Stdout, cmd.Stderr = out, stderr
	if err := cmd.Start(); err != nil {
		return nil, errUpdateFailed
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case err := <-done:
		result, err := s.readUpdate(err)
		if err == os.ErrNotExist {
			return nil, errUpdateFailed
		}
		return result, err
	}
}

func (s *app) updateRunning() bool {
	f, err := os.Open(s.paths.lock)
	if err != nil {
		return false
	}
	defer f.Close()
	return syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) == syscall.EWOULDBLOCK
}

func (s *app) readUpdate(exitErr error) (json.RawMessage, error) {
	out, outErr := os.ReadFile(s.paths.update + "/out")
	stderr, err := os.ReadFile(s.paths.update + "/err")
	if os.IsNotExist(outErr) && os.IsNotExist(err) {
		return nil, os.ErrNotExist
	}
	return updateOutcome(out, stderr, exitErr)
}

func (s *app) recoverUpdate(j *job) {
	// package-update prints JSON only as its final successful command.
	out, err := s.readUpdate(nil)
	j.Result = nil
	switch err {
	case os.ErrNotExist:
		j.Stage, j.Error = "interrupted", "manager restarted before completion"
	case nil:
		j.Stage, j.Error = "done", ""
		if len(out) <= 64<<10 {
			j.Result = out
		}
	default:
		j.Stage, j.Error = "failed", err.Error()
	}
}
