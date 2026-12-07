// SPDX-License-Identifier: LicenseRef-Mesh-Sustainable-Use-License
// Copyright (C) 2026 Bright Interaction AB

package meshclient

import (
	"bufio"
	"context"
	"errors"
	"mime"
	"net/http"
	"strings"
	"time"
)

// StreamEvents subscribes to the hub's SSE nudge stream for a joined vault and
// requests a reconcile for every "head changed" event. Each reconnect reloads
// the saved credential, while remaining bound to the initial Hub and vault.
// A temporary credential read failure or Hub rejection backs off and retries.
// Missing initial credentials or a change of enrollment stops the stream.
func StreamEvents(ctx context.Context, vaultDir string, nudge chan<- struct{}) error {
	if ctx.Err() != nil {
		return nil
	}
	enrollment, err := readCredentials(vaultDir)
	if err != nil || enrollment.Token == "" || strings.TrimRight(enrollment.HubURL, "/") == "" {
		return errors.New("event credentials unavailable; check the joined vault")
	}
	enrollment.HubURL = strings.TrimRight(enrollment.HubURL, "/")
	if enrollment.VaultID == "" {
		state := readState(vaultDir)
		if strings.TrimRight(state.HubURL, "/") == enrollment.HubURL {
			enrollment.VaultID = state.VaultID
		}
	}
	const netBackoff = 3 * time.Second
	const authBackoff = 30 * time.Second
	reconnecting := false
	for ctx.Err() == nil {
		creds, err := readCredentials(vaultDir)
		if ctx.Err() != nil {
			return nil
		}
		backoff := netBackoff
		if err != nil || creds.Token == "" || strings.TrimRight(creds.HubURL, "/") == "" {
			backoff = authBackoff
			Logf("mesh: event credentials unavailable, retrying in %s", backoff)
		} else {
			if !acceptEventCredentials(&enrollment, creds) {
				return errors.New("event stream stopped because the saved Hub or vault enrollment changed")
			}
			status := streamOnce(ctx, creds, nudge, reconnecting)
			if ctx.Err() != nil {
				return nil
			}
			if status == http.StatusUnauthorized || status == http.StatusForbidden || status == http.StatusGone {
				backoff = authBackoff
				Logf("mesh: hub rejected the event stream (status %d); token may be revoked, retrying in %s", status, backoff)
			}
		}
		reconnecting = true
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(backoff):
		}
	}
	return nil
}

// A legacy file may have no vault ID. It can keep using its existing bearer
// and acquire an ID when sync hydrates the file. Replacing the bearer requires
// the same known vault on both sides, since the same Hub URL may be reused.
func acceptEventCredentials(enrollment *credentials, next credentials) bool {
	if strings.TrimRight(next.HubURL, "/") != enrollment.HubURL {
		return false
	}
	if enrollment.VaultID != "" && next.VaultID != "" && enrollment.VaultID != next.VaultID {
		return false
	}
	if next.Token != enrollment.Token && (next.VaultID == "" || enrollment.VaultID == "") {
		return false
	}
	if next.VaultID != "" {
		enrollment.VaultID = next.VaultID
	}
	enrollment.Token = next.Token
	return true
}

// Logf is an optional sink for non-fatal StreamEvents diagnostics (e.g. an
// auth-class rejection). Defaults to a no-op so the library stays quiet unless a
// caller (cmd/mesh) wires in a logger.
var Logf = func(string, ...any) {}

// streamOnce holds one SSE connection open until it drops or ctx is cancelled. It
// uses a client with NO timeout (the stream is long-lived); ctx is the only
// lifetime control. It returns the HTTP status it observed (0 if the request
// never completed), so the caller can pick an appropriate reconnect backoff.
func streamOnce(ctx context.Context, creds credentials, nudge chan<- struct{}, reconnecting bool) int {
	req, err := http.NewRequestWithContext(ctx, "GET", strings.TrimRight(creds.HubURL, "/")+"/v1/events", nil)
	if err != nil {
		return 0
	}
	req.Header.Set("Authorization", "Bearer "+creds.Token)
	req.Header.Set("Accept", "text/event-stream")
	resp, err := (&http.Client{}).Do(req)
	if err != nil {
		return 0
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return resp.StatusCode
	}
	if media, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type")); reconnecting && err == nil && media == "text/event-stream" {
		// A disconnected watcher may have missed the last event even if the
		// vault is now quiet. Queue one reconcile on a successful reconnect.
		sendEventNudge(nudge)
	}
	sc := bufio.NewScanner(resp.Body)
	sc.Buffer(make([]byte, 0, 4096), 1<<16)
	for sc.Scan() {
		// Each SSE message ends with a blank line; a "changed" event carries a
		// "data:" line (the new HEAD). Keepalives are comment lines (": ...") with
		// no data field, so nudging only on a data line ignores them.
		if strings.HasPrefix(sc.Text(), "data:") {
			sendEventNudge(nudge)
		}
	}
	return resp.StatusCode
}

func sendEventNudge(nudge chan<- struct{}) {
	select {
	case nudge <- struct{}{}:
	default: // a reconcile is already pending; coalesce
	}
}
