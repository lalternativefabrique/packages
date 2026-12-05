package synthesis

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/lalternativefabrique/cortex/skill"
)

var emptyCall = skill.Call{}

type scriptedRunner struct {
	sheets []SynthesisSheet
	calls  []string
}

func (r *scriptedRunner) Run(_ context.Context, run Run) (Answer, error) {
	r.calls = append(r.calls, run.Skill.ID)
	if run.Skill.ID == "digest_source_part" {
		return Answer{Text: "claim [s1]"}, nil
	}
	next := r.sheets[0]
	if len(r.sheets) > 1 {
		r.sheets = r.sheets[1:]
	}
	data, _ := json.Marshal(next)
	return Answer{Data: data}, nil
}

func refs(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = fmt.Sprintf("s%d", i+1)
	}
	return out
}

func soundSheet() SynthesisSheet {
	return SynthesisSheet{Title: "T", Summary: "S", WhyItMatters: "W",
		Concepts:    []SheetConcept{{Text: "un", ChunkRefs: []string{"s1"}}, {Text: "deux", ChunkRefs: []string{"s2", "s3"}}},
		Development: []SheetDevelopment{{Axis: "a", Content: "d", ChunkRefs: []string{"s4"}}}}
}

func copiedSheet() SynthesisSheet {
	s := soundSheet()
	s.Concepts = []SheetConcept{{Text: "Le même bloc.", ChunkRefs: []string{"s1"}}, {Text: "le même  bloc.", ChunkRefs: []string{"s2"}}}
	return s
}

func citesEverything() SynthesisSheet {
	s := soundSheet()
	s.Development[0].ChunkRefs = refs(20)
	return s
}

func TestDegenerateSheets(t *testing.T) {
	if err := soundSheet().degenerate(20); err != nil {
		t.Fatalf("a sound sheet: %v", err)
	}
	if err := copiedSheet().degenerate(20); !errors.Is(err, ErrDegenerateSheet) {
		t.Fatalf("a repeated point: err = %v", err)
	}
	if err := citesEverything().degenerate(20); !errors.Is(err, ErrDegenerateSheet) {
		t.Fatalf("an axis citing the whole source: err = %v", err)
	}
	if err := citesEverything().degenerate(4); err != nil {
		t.Fatalf("a short source may be cited whole: %v", err)
	}
}

func TestADegenerateSheetIsWrittenAgainOnce(t *testing.T) {
	r := &scriptedRunner{sheets: []SynthesisSheet{copiedSheet(), soundSheet()}}
	got, err := NewWithRunner(r, emptyCall).Synthesize(context.Background(), podcast, spacedSegments(3), "fr")
	if err != nil {
		t.Fatal(err)
	}
	if len(r.calls) != 2 || got.Concepts[1].Text != "deux" {
		t.Fatalf("calls = %v, concepts = %+v", r.calls, got.Concepts)
	}
}

func TestALongSourceRewritesOnlyTheMerge(t *testing.T) {
	r := &scriptedRunner{sheets: []SynthesisSheet{copiedSheet(), soundSheet()}}
	e := NewWithRunner(r, emptyCall)
	e.budget = 100
	if _, err := e.Synthesize(context.Background(), podcast, spacedSegments(3), "fr"); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(r.calls, ","); got != "digest_source_part,digest_source_part,digest_source_part,merge_source_digests,merge_source_digests" {
		t.Fatalf("calls = %s", got)
	}
}

func TestASheetStillDegenerateIsRefused(t *testing.T) {
	r := &scriptedRunner{sheets: []SynthesisSheet{copiedSheet()}}
	_, err := NewWithRunner(r, emptyCall).Synthesize(context.Background(), podcast, spacedSegments(3), "fr")
	var perm *PermanentError
	if !errors.Is(err, ErrDegenerateSheet) || errors.As(err, &perm) || len(r.calls) != sheetAttempts {
		t.Fatalf("err = %v, calls = %v", err, r.calls)
	}
}
