// SPDX-License-Identifier: LicenseRef-Mesh-Sustainable-Use-License
// Copyright (C) 2026 Bright Interaction AB

package tui

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
	"github.com/bright-interaction/mesh/internal/retrieve"
	"github.com/bright-interaction/mesh/internal/updatecheck"
)

// ---- LocalBackend over a real indexed vault ----

func TestLocalBackend(t *testing.T) {
	dir := t.TempDir()
	write := func(rel, body string) {
		if err := os.WriteFile(filepath.Join(dir, rel), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("hub.md", "---\nid: hub\ntype: note\nwhen: 2026-01-01\ntags: [core]\n---\n# Hub\nthe storage decision links [[alpha]], [[beta]] and [[gamma]]\n")
	write("alpha.md", "---\nid: alpha\ntype: note\nwhen: 2026-01-01\n---\n# Alpha\nsee [[beta]]\n")
	write("beta.md", "---\nid: beta\ntype: note\nwhen: 2026-01-01\n---\n# Beta\nleaf\n")
	// gamma makes hub a REAL hub: three linked notes against alpha's and beta's two.
	// Without it every note in the triangle is equally connected and "hub-first" only
	// held because raw fan-out counted hub's extra tag and heading edges.
	write("gamma.md", "---\nid: gamma\ntype: note\nwhen: 2026-01-01\n---\n# Gamma\nleaf\n")

	// The owning writer indexes; the TUI reads. The backend used to index for itself,
	// which made every browser a second writer against a vault that already has one.
	seedIndex(t, dir)

	be, closeFn, err := NewLocalBackend(dir)
	if err != nil {
		t.Fatalf("NewLocalBackend: %v", err)
	}
	defer closeFn()

	notes := be.Notes()
	if len(notes) != 4 {
		t.Fatalf("want 4 notes, got %d", len(notes))
	}
	if notes[0].ID != "hub" {
		t.Fatalf("notes should be hub-first (most connected), got %q", notes[0].ID)
	}
	if notes[0].Degree != 3 {
		t.Fatalf("the hub links 3 notes, so its degree must be 3 (links, not headings), got %d", notes[0].Degree)
	}

	cards, err := be.Search("storage decision")
	if err != nil {
		t.Fatal(err)
	}
	if len(cards) == 0 {
		t.Fatal("search returned no cards")
	}

	d, err := be.Note("hub")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(d.Body, "# Hub") {
		t.Fatalf("note body missing: %q", d.Body)
	}
	if len(d.Neighbors) == 0 {
		t.Fatal("hub should have neighbors (alpha, beta)")
	}
	for _, n := range d.Neighbors {
		if n.ID == "hub" {
			t.Fatal("a note must not be its own neighbor")
		}
	}
}

// ---- App model, driven headlessly (no TTY) ----

type stubBackend struct{ notes []NoteRef }

func (s stubBackend) Notes() []NoteRef { return s.notes }
func (s stubBackend) Search(q string) ([]retrieve.Card, error) {
	if q == "" {
		return nil, nil
	}
	return []retrieve.Card{{NoteID: "b", Title: "Beta", Tier0: true}, {NoteID: "a", Title: "Alpha"}}, nil
}
func (s stubBackend) Note(id string) (NoteDetail, error) {
	return NoteDetail{ID: id, Title: "T-" + id, Path: id + ".md", Body: "# " + id + "\nbody line", Neighbors: []NeighborRef{{ID: "x", Title: "X", Rel: "references", Dir: "out"}}}, nil
}

func runes(s string) tea.KeyPressMsg { return tea.KeyPressMsg{Code: []rune(s)[0], Text: s} }

func TestAppNavigationHeadless(t *testing.T) {
	be := stubBackend{notes: []NoteRef{{ID: "a", Title: "Alpha", Degree: 5}, {ID: "b", Title: "Beta", Degree: 3}, {ID: "c", Title: "Gamma", Degree: 1}}}
	var a tea.Model = NewApp(be)
	send := func(m tea.Msg) tea.Cmd {
		next, cmd := a.Update(m)
		a = next
		return cmd
	}
	app := func() *App { return a.(*App) }

	send(tea.WindowSizeMsg{Width: 120, Height: 40})
	if app().View().Content == "" {
		t.Fatal("view empty after sizing")
	}
	if app().curID != "a" {
		t.Fatalf("preview should auto-load the first note, got %q", app().curID)
	}

	send(tea.KeyPressMsg{Code: tea.KeyTab})
	if app().focus != focusResults {
		t.Fatalf("tab should focus results, got %d", app().focus)
	}
	send(tea.KeyPressMsg{Code: tea.KeyTab, Mod: tea.ModShift})
	if app().focus != focusNotes {
		t.Fatal("shift+tab should return to notes")
	}

	send(runes("j"))
	if app().notesCur != 1 || app().curID != "b" {
		t.Fatalf("j should move + live-load preview: cur=%d id=%q", app().notesCur, app().curID)
	}

	send(runes("/"))
	if !app().editing || app().focus != focusResults {
		t.Fatal("/ should focus results and enter editing")
	}
	for _, r := range "beta" {
		send(runes(string(r)))
	}
	send(tea.KeyPressMsg{Code: tea.KeyEnter})
	if app().editing {
		t.Fatal("enter should exit editing")
	}
	if len(app().cards) != 2 || app().curID != "b" {
		t.Fatalf("search should load cards + preview first hit: cards=%d id=%q", len(app().cards), app().curID)
	}

	// q while editing must type into the search box, not quit.
	send(runes("/"))
	send(runes("q"))
	if !strings.Contains(app().search.Value(), "q") {
		t.Fatalf("q while editing must type into search, not quit (value=%q)", app().search.Value())
	}
	send(tea.KeyPressMsg{Code: tea.KeyEscape})

	send(runes("?"))
	if !app().help || app().View().Content == "" {
		t.Fatal("? should open a non-empty help view")
	}
	send(tea.KeyPressMsg{Code: tea.KeyEscape})
	if app().help {
		t.Fatal("esc should close help")
	}

	if cmd := send(runes("q")); cmd == nil {
		t.Fatal("q should return a quit command")
	}
}

func isQuit(cmd tea.Cmd) bool {
	if cmd == nil {
		return false
	}
	_, ok := cmd().(tea.QuitMsg)
	return ok
}

func TestResultsMarkIncompleteGuidance(t *testing.T) {
	a := NewApp(stubBackend{})
	a.Update(tea.WindowSizeMsg{Width: 160, Height: 40})
	a.cards = []retrieve.Card{{Title: "Historical claim", Tier0: true, MissingGuidance: []string{"do", "why"}}}
	if view := a.resultsView(); !strings.Contains(view, "[incomplete]") || !strings.Contains(view, "Historical") {
		t.Fatalf("TUI lost incomplete marker: %q", view)
	}
	a.cards[0].MissingGuidance = nil
	if view := a.resultsView(); strings.Contains(view, "[incomplete]") {
		t.Fatalf("complete note marked incomplete: %q", view)
	}
}

func TestCtrlCQuitsEverywhere(t *testing.T) {
	be := stubBackend{notes: []NoteRef{{ID: "a", Title: "A"}}}
	// In raw mode ctrl+c is a keystroke; it must quit from every mode.
	for _, setup := range []func(*App){
		func(a *App) {},                   // base
		func(a *App) { a.editing = true }, // editing search
		func(a *App) { a.help = true },    // help open
	} {
		a := NewApp(be)
		a.Update(tea.WindowSizeMsg{Width: 100, Height: 30})
		setup(a)
		_, cmd := a.Update(tea.KeyPressMsg{Code: 'c', Mod: tea.ModCtrl})
		if !isQuit(cmd) {
			t.Fatal("ctrl+c must quit from every mode")
		}
	}
}

func TestNotesCursorStaysVisible(t *testing.T) {
	notes := make([]NoteRef, 100)
	for i := range notes {
		notes[i] = NoteRef{ID: string(rune('a' + i%26)), Title: "note"}
	}
	var a tea.Model = NewApp(stubBackend{notes: notes})
	a.Update(tea.WindowSizeMsg{Width: 120, Height: 40})
	app := a.(*App)
	for i := 0; i < 60; i++ {
		a.Update(tea.KeyPressMsg{Code: 'j', Text: "j"})
	}
	rows := app.listRows() - 1 // notesView renders this many rows under the title
	if app.notesCur < app.notesOff || app.notesCur >= app.notesOff+rows {
		t.Fatalf("cursor %d out of the visible window [%d, %d)", app.notesCur, app.notesOff, app.notesOff+rows)
	}
}

func TestAppEmptySearchNoPanic(t *testing.T) {
	a := NewApp(stubBackend{notes: []NoteRef{{ID: "a", Title: "A"}}})
	a.Update(tea.WindowSizeMsg{Width: 100, Height: 30})
	a.runSearch("") // empty query clears, no crash
	if len(a.cards) != 0 {
		t.Fatal("empty query should clear cards")
	}
	_ = a.View().Content
}

func TestUpdateBannerUsesOneRowAndNamesExactUpgrade(t *testing.T) {
	a := NewApp(stubBackend{notes: []NoteRef{{ID: "a", Title: "A"}}})
	a.Update(tea.WindowSizeMsg{Width: 120, Height: 30})
	before := a.contentH
	a.Update(updateMsg{notice: updatecheck.Notice{
		Available: true, Current: "v0.11.0", Latest: "v0.12.0",
		Command: "go install github.com/bright-interaction/mesh/cmd/mesh@v0.12.0", PrebuiltCommand: "mesh upgrade",
	}})
	if a.contentH != before-1 {
		t.Fatalf("content height = %d, want one banner row below %d", a.contentH, before)
	}
	view := a.View().Content
	for _, want := range []string{"v0.12.0 available", "mesh upgrade"} {
		if !strings.Contains(view, want) {
			t.Fatalf("update view missing %q:\n%s", want, view)
		}
	}
}
