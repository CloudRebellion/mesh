// SPDX-License-Identifier: LicenseRef-Mesh-Sustainable-Use-License
// Copyright (C) 2026 Bright Interaction AB

package tui

import (
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
)

func TestV2ViewKeepsAlternateScreen(t *testing.T) {
	a := NewApp(stubBackend{notes: []NoteRef{{ID: "a", Title: "Alpha"}}})
	check := func() {
		t.Helper()
		v := a.View()
		if !v.AltScreen || v.Content == "" {
			t.Fatalf("view lost terminal ownership or content: alt=%v", v.AltScreen)
		}
	}
	check() // before the terminal has supplied its dimensions
	a.Update(tea.WindowSizeMsg{Width: 120, Height: 40})
	check()
	a.Update(runes("?"))
	check()
	if !strings.Contains(a.View().Content, "cycle panes") {
		t.Fatal("help lost the keyboard navigation instructions")
	}
}

func TestV2PreviewResizeAndScrolling(t *testing.T) {
	a := NewApp(stubBackend{})
	a.Update(tea.WindowSizeMsg{Width: 120, Height: 30})
	a.preview.SetContent(strings.Repeat("preview line\n", 80))
	a.focus = focusPreview
	a.move(10)
	if got := a.preview.YOffset(); got != 10 {
		t.Fatalf("page down offset=%d, want10", got)
	}
	a.move(-1)
	if got := a.preview.YOffset(); got != 9 {
		t.Fatalf("line up offset=%d, want9", got)
	}
	a.Update(tea.WindowSizeMsg{Width: 160, Height: 45})
	if a.preview.Width() != a.colW[focusPreview] || a.preview.Height() != a.contentH-2 || a.search.Width() != a.colW[focusResults]-3 {
		t.Fatal("resize did not reach the preview and search components")
	}
}

func TestV2InputSeparatesPasteAndKeyRelease(t *testing.T) {
	a := NewApp(stubBackend{notes: []NoteRef{{ID: "a", Title: "Alpha"}}})
	a.Update(tea.WindowSizeMsg{Width: 120, Height: 40})
	for _, msg := range []tea.Msg{tea.KeyReleaseMsg{Code: tea.KeyTab}, tea.KeyReleaseMsg{Code: 'q', Text: "q"}, tea.PasteMsg{Content: "q"}} {
		if _, cmd := a.Update(msg); isQuit(cmd) || a.focus != focusNotes || a.search.Value() != "" {
			t.Fatal("release or out-of-input paste changed navigation, typed or quit")
		}
	}
	a.Update(runes("/"))
	a.Update(tea.PasteStartMsg{})
	a.Update(tea.PasteMsg{Content: "pasted search q"})
	a.Update(tea.PasteEndMsg{})
	a.Update(tea.KeyReleaseMsg{Code: 'q', Text: "q"})
	if a.search.Value() != "pasted search q" || !a.editing {
		t.Fatalf("search paste/release boundary failed: %q", a.search.Value())
	}
	a.Update(tea.KeyPressMsg{Code: tea.KeyEnter})
	if a.editing || a.lastQuery != "pasted search q" || len(a.cards) != 2 {
		t.Fatal("enter did not execute the complete pasted search")
	}
}
