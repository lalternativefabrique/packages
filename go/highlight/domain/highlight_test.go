package domain

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

func TestPageRefFollowsTheSharedVectors(t *testing.T) {
	raw, err := os.ReadFile("testdata/page_refs.json")
	if err != nil {
		t.Fatal(err)
	}
	var pairs []struct{ In, Out, Address string }
	if err := json.Unmarshal(raw, &pairs); err != nil {
		t.Fatal(err)
	}
	for _, p := range pairs {
		if got := PageRef(p.In); got != p.Out {
			t.Errorf("PageRef(%q) = %q, want %q", p.In, got, p.Out)
		}
		if got := WebPage(p.In); got != p.Address {
			t.Errorf("WebPage(%q) = %q, want %q", p.In, got, p.Address)
		}
		if got := Normalize(p.Address); got != p.Address {
			t.Errorf("Normalize(%q) = %q", p.Address, got)
		}
	}
}

func TestATargetIsAnAddress(t *testing.T) {
	for target, ok := range map[string]bool{
		"web:page/https://Example.org/a#b": true,
		"web:page/ftp://example.org/a":     false,
		"web:page/":                        false,
		"kaiin:resource/42":                true,
		"messag:mail/box/7":                true,
		"kaiin:note":                       false,
		"https://example.org/a":            false,
		"kaiin note/1":                     false,
	} {
		_, err := Mark("h", "alice", Passage{Target: target, Quote: Quote{Exact: "x"}}, Marking{}, time.Now())
		if (err == nil) != ok {
			t.Errorf("%q: err %v", target, err)
		}
	}
}

func TestAWebPageIsKeptAsItsPage(t *testing.T) {
	h, err := Mark("h", "alice", Passage{Target: "web:page/https://Example.org/a?utm_source=x#top", Quote: Quote{Exact: "x"}}, Marking{}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if got := h.State().Target; got != "web:page/https:%2F%2Fexample.org%2Fa" {
		t.Errorf("target %q", got)
	}
}

func TestAPlaceFitsAPage(t *testing.T) {
	one, zero := 1, 0
	cases := []struct {
		place Place
		ok    bool
	}{
		{Place{Page: &one, Rects: []Rect{{X: 0.1, Y: 0.2, W: 0.5, H: 0.05}}}, true},
		{Place{Page: &zero}, false},
		{Place{Rects: []Rect{{X: 0.1, Y: 0.2, W: 0.5, H: 0.05}}}, false},
		{Place{Page: &one, Rects: []Rect{{X: 0.8, Y: 0.2, W: 0.5, H: 0.05}}}, false},
		{Place{View: "sheet"}, true},
		{Place{View: "poster"}, false},
	}
	for i, c := range cases {
		_, err := Mark("h", "alice", Passage{Target: "kaiin:resource/1", Quote: Quote{Exact: "x"}, Place: c.place}, Marking{}, time.Now())
		if (err == nil) != c.ok {
			t.Errorf("case %d: err %v", i, err)
		}
	}
}

func TestATagMergedOrDeletedFollows(t *testing.T) {
	h, _ := Mark("h", "alice", Passage{Target: "kaiin:resource/1", Quote: Quote{Exact: "x"}}, Marking{Tags: []string{"a", "b"}}, time.Now())
	_ = h.Retag("a", "b", time.Now())
	if got := h.State().Tags; len(got) != 1 || got[0] != "b" {
		t.Errorf("after merge %v", got)
	}
	_ = h.Untag("b", time.Now())
	if got := h.State().Tags; len(got) != 0 {
		t.Errorf("after delete %v", got)
	}
}

func TestOnlyAKeptHighlightIsShared(t *testing.T) {
	h, _ := Mark("h", "alice", Passage{Target: "kaiin:resource/1", Quote: Quote{Exact: "x"}}, Marking{Shared: true}, time.Now())
	if h.State().Shared {
		t.Error("a highlight kept nowhere is shared with no one")
	}
}

func TestAWebPageAddressIsOneSegmentEitherWayItIsSent(t *testing.T) {
	raw := "web:page/https://example.org/a/b?q=1&utm_medium=x#f"
	escaped := Normalize(raw)
	if escaped != "web:page/https:%2F%2Fexample.org%2Fa%2Fb%3Fq=1" {
		t.Fatalf("normalized %q", escaped)
	}
	if again := Normalize(escaped); again != escaped {
		t.Errorf("escaped form normalizes to %q", again)
	}
	if page := PageOf(escaped); page != "https://example.org/a/b?q=1" {
		t.Errorf("page %q", page)
	}
}
