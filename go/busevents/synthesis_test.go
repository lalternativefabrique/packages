package busevents

import (
	"encoding/json"
	"errors"
	"testing"
)

func TestSynthesisCachedRoundTrip(t *testing.T) {
	in := SynthesisCachedEvent{
		Meta:          Meta{EventID: "ev-s", OccurredAt: at},
		SourceType:    "youtube",
		SourceURL:     "https://www.youtube.com/watch?v=abc",
		Language:      "fr",
		EngineVersion: "1",
		Segments:      json.RawMessage(`[{"text":"t","start_seconds":0,"end_seconds":4}]`),
		Content:       json.RawMessage(`{"title":"T"}`),
	}
	body, _, err := Encode(in)
	if err != nil {
		t.Fatal(err)
	}
	out, err := Decode[SynthesisCachedEvent](body)
	if err != nil || out.SourceURL != in.SourceURL || string(out.Content) != `{"title":"T"}` {
		t.Fatalf("out = %+v, err = %v", out, err)
	}
	if Subject(Synthiz, SynthesisCached) != "events.synthiz.synthesis.cached" {
		t.Fatal(Subject(Synthiz, SynthesisCached))
	}
}

func TestSynthesisCachedNeedsItsKeyAndSheet(t *testing.T) {
	_, _, err := Encode(SynthesisCachedEvent{Meta: Meta{EventID: "ev", OccurredAt: at}, SourceType: "webpage", SourceURL: "https://a.b/", Language: "fr", EngineVersion: "1"})
	if !errors.Is(err, ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
}

func TestSynthesisReadyCarriesOnlyIds(t *testing.T) {
	body, id, err := Encode(SynthesisReadyEvent{Meta: Meta{EventID: "ev-9", OccurredAt: at}, IdentityID: "idt-1", SynthesisID: "syn-1"})
	if err != nil {
		t.Fatal(err)
	}
	if id != "ev-9" {
		t.Fatalf("msg id = %q", id)
	}
	var raw map[string]any
	if err := json.Unmarshal(body, &raw); err != nil {
		t.Fatal(err)
	}
	if len(raw) != 4 || raw["identity_id"] != "idt-1" || raw["synthesis_id"] != "syn-1" {
		t.Fatalf("payload = %s", body)
	}
	got, err := Decode[SynthesisReadyEvent](body)
	if err != nil || got.SynthesisID != "syn-1" {
		t.Fatalf("Decode = %+v, %v", got, err)
	}
}

func TestSynthesisReadyNeedsItsIds(t *testing.T) {
	for _, e := range []SynthesisReadyEvent{
		{Meta: Meta{EventID: "e", OccurredAt: at}, SynthesisID: "s"},
		{Meta: Meta{EventID: "e", OccurredAt: at}, IdentityID: "i"},
	} {
		if _, _, err := Encode(e); !errors.Is(err, ErrInvalid) {
			t.Fatalf("Encode(%+v) = %v, want ErrInvalid", e, err)
		}
	}
}
