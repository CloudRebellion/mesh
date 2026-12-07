// SPDX-License-Identifier: LicenseRef-Mesh-Sustainable-Use-License
// Copyright (C) 2026 Bright Interaction AB

package sshserve

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"net"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/bright-interaction/mesh/internal/index"
	gossh "golang.org/x/crypto/ssh"
)

// Only synthetic notes/keys are used. Exercise the actual listener, public-key
// handshake, PTY middleware, v2 renderer, session exit and read-only backend.
func TestSSHAuthenticatedPTYAndReadOnlySessions(t *testing.T) {
	t.Setenv("MESH_NO_UPDATE_CHECK", "1")
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "alpha.md"), []byte("---\nid: alpha\ntype: note\nwhen: 2026-01-01\n---\n# Alpha\nsynthetic session fixture\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	owner, err := index.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := index.ReindexFull(owner, dir); err != nil {
		owner.Close()
		t.Fatal(err)
	}
	if err := owner.Close(); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(dir, ".mesh", "mesh.db")
	db, err := os.ReadFile(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	before := sha256.Sum256(db)

	key := func() (gossh.Signer, []byte) {
		t.Helper()
		_, private, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		signer, err := gossh.NewSignerFromKey(private)
		if err != nil {
			t.Fatal(err)
		}
		der, err := x509.MarshalPKCS8PrivateKey(private)
		if err != nil {
			t.Fatal(err)
		}
		return signer, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})
	}
	trusted, _ := key()
	untrusted, _ := key()
	host, hostPEM := key()
	authFile, hostFile := filepath.Join(dir, "authorized_keys"), filepath.Join(dir, "host_key")
	if err := os.WriteFile(authFile, gossh.MarshalAuthorizedKey(trusted.PublicKey()), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(hostFile, hostPEM, 0o600); err != nil {
		t.Fatal(err)
	}
	probe, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := probe.Addr().String()
	if err := probe.Close(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- Serve(ctx, dir, Options{Addr: addr, HostKeyPath: hostFile, AuthKeysPath: authFile}) }()
	t.Cleanup(func() {
		cancel()
		select {
		case err := <-done:
			if err != nil {
				t.Errorf("server drain: %v", err)
			}
		case <-time.After(12 * time.Second):
			t.Error("server did not drain")
		}
	})
	deadline := time.Now().Add(10 * time.Second)
	for {
		c, err := net.DialTimeout("tcp", addr, 100*time.Millisecond)
		if err == nil {
			c.Close()
			break
		}
		select {
		case err := <-done:
			done <- err
			t.Fatalf("listener exited: %v", err)
		default:
		}
		if time.Now().After(deadline) {
			t.Fatal("listener did not become ready")
		}
		time.Sleep(10 * time.Millisecond)
	}
	dial := func(auth []gossh.AuthMethod) (*gossh.Client, error) {
		conn, err := net.DialTimeout("tcp", addr, time.Second)
		if err != nil {
			return nil, err
		}
		_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
		c, chans, reqs, err := gossh.NewClientConn(conn, addr, &gossh.ClientConfig{User: "fixture", Auth: auth, HostKeyCallback: gossh.FixedHostKey(host.PublicKey())})
		if err != nil {
			conn.Close()
			return nil, err
		}
		_ = conn.SetDeadline(time.Time{})
		return gossh.NewClient(c, chans, reqs), nil
	}
	for name, auth := range map[string][]gossh.AuthMethod{"anonymous": nil, "unlisted-key": {gossh.PublicKeys(untrusted)}} {
		t.Run(name, func(t *testing.T) {
			c, err := dial(auth)
			if c != nil {
				c.Close()
			}
			if err == nil {
				t.Fatal("unauthorized client completed authentication")
			}
		})
	}
	client, err := dial([]gossh.AuthMethod{gossh.PublicKeys(trusted)})
	if err != nil {
		t.Fatalf("authorized public-key handshake: %v", err)
	}
	defer client.Close()
	t.Run("requires-pty", func(t *testing.T) {
		s, err := client.NewSession()
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		out, err := s.CombinedOutput("true")
		var exit *gossh.ExitError
		if !errors.As(err, &exit) || exit.ExitStatus() != 1 || !bytes.Contains(out, []byte("Requires an active PTY")) || bytes.Contains(out, []byte("Alpha")) {
			t.Fatalf("non-PTY session was not refused: %v", err)
		}
	})
	for i := 0; i < 2; i++ {
		s, err := client.NewSession()
		if err != nil {
			t.Fatal(err)
		}
		output := &renderSignal{ready: make(chan struct{})}
		s.Stdout, s.Stderr = output, output
		input, err := s.StdinPipe()
		if err != nil {
			s.Close()
			t.Fatal(err)
		}
		if err := s.RequestPty("xterm-256color", 30, 120, gossh.TerminalModes{}); err != nil {
			s.Close()
			t.Fatal(err)
		}
		if err := s.Shell(); err != nil {
			s.Close()
			t.Fatal(err)
		}
		select {
		case <-output.ready:
		case <-time.After(10 * time.Second):
			s.Close()
			t.Fatal("PTY did not render the indexed synthetic note")
		}
		if err := s.WindowChange(40, 160); err != nil {
			s.Close()
			t.Fatal(err)
		}
		if _, err := input.Write([]byte("q")); err != nil {
			s.Close()
			t.Fatal(err)
		}
		finished := make(chan error, 1)
		go func() { finished <- s.Wait() }()
		select {
		case err := <-finished:
			if err != nil {
				s.Close()
				t.Fatalf("quit failed: %v", err)
			}
		case <-time.After(10 * time.Second):
			s.Close()
			t.Fatal("PTY did not exit after q")
		}
		s.Close()
	}
	if err := client.Close(); err != nil {
		t.Fatal(err)
	}
	after, err := os.ReadFile(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	if sha256.Sum256(after) != before {
		t.Fatal("SSH browsing changed the owning writer's database")
	}
	if fi, err := os.Stat(dbPath + "-wal"); err == nil && fi.Size() != 0 {
		t.Fatal("SSH browsing wrote WAL frames")
	}
}

// Bounded and synchronized: SSH can write stdout/stderr concurrently. Notify on
// actual rendered content, rather than depending on an arbitrary sleep.
type renderSignal struct {
	mu    sync.Mutex
	data  []byte
	ready chan struct{}
	once  sync.Once
}

func (w *renderSignal) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if len(w.data)+len(p) <= 64*1024 {
		w.data = append(w.data, p...)
	}
	if bytes.Contains(w.data, []byte("NOTES")) && bytes.Contains(w.data, []byte("Alpha")) {
		w.once.Do(func() { close(w.ready) })
	}
	return len(p), nil
}
