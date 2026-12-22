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

func TestSynthesisReadyNamesTheProductThatAsked(t *testing.T) {
	body, _, err := Encode(SynthesisReadyEvent{Meta: Meta{EventID: "ev", OccurredAt: at}, IdentityID: "i", SynthesisID: "s", Product: "kaiin", SourceID: "src-1"})
	if err != nil {
		t.Fatal(err)
	}
	got, err := Decode[SynthesisReadyEvent](body)
	if err != nil || got.Product != "kaiin" || got.SourceID != "src-1" {
		t.Fatalf("Decode = %+v, %v", got, err)
	}
}

func TestSynthesisFailedRoundTrip(t *testing.T) {
	in := SynthesisFailedEvent{
		Meta: Meta{EventID: "ev-f", OccurredAt: at}, Product: "kaiin", SourceID: "src-1",
		SourceType: "webpage", SourceURL: "https://a.b/x", Language: "fr", Reason: FailureFetch,
	}
	body, id, err := Encode(in)
	if err != nil || id != "ev-f" {
		t.Fatalf("Encode = %q, %v", id, err)
	}
	var raw map[string]any
	if err := json.Unmarshal(body, &raw); err != nil {
		t.Fatal(err)
	}
	if raw["final"] != false || raw["reason"] != "fetch_failed" {
		t.Fatalf("final and reason must always be sent: %s", body)
	}
	if _, ok := raw["identity_id"]; ok {
		t.Fatalf("a public source is asked for no one: %s", body)
	}
	out, err := Decode[SynthesisFailedEvent](body)
	if err != nil || out != in {
		t.Fatalf("Decode = %+v, %v", out, err)
	}
	if Subject(Synthiz, SynthesisFailed) != "events.synthiz.synthesis.failed" {
		t.Fatal(Subject(Synthiz, SynthesisFailed))
	}
}

func TestSynthesisFailedOfAPrivateSourceCarriesNoAddress(t *testing.T) {
	body, _, err := Encode(SynthesisFailedEvent{Meta: Meta{EventID: "e", OccurredAt: at}, Product: "kaiin", IdentityID: "i", SourceID: "s", Reason: FailureInternal, Final: true})
	if err != nil {
		t.Fatal(err)
	}
	var raw map[string]any
	if err := json.Unmarshal(body, &raw); err != nil {
		t.Fatal(err)
	}
	if _, ok := raw["source_url"]; ok || raw["identity_id"] != "i" {
		t.Fatalf("payload = %s", body)
	}
}

func TestSynthesisFailedNeedsItsRequestAndAKnownReason(t *testing.T) {
	ok := SynthesisFailedEvent{Meta: Meta{EventID: "e", OccurredAt: at}, Product: "kaiin", IdentityID: "i", SourceID: "s", Reason: FailureRefused}
	for _, mutate := range []func(*SynthesisFailedEvent){
		func(e *SynthesisFailedEvent) { e.Product = "" },
		func(e *SynthesisFailedEvent) { e.SourceID = "" },
		func(e *SynthesisFailedEvent) { e.Reason = "" },
		func(e *SynthesisFailedEvent) { e.Reason = "timeout" },
	} {
		e := ok
		mutate(&e)
		if _, _, err := Encode(e); !errors.Is(err, ErrInvalid) {
			t.Fatalf("Encode(%+v) = %v, want ErrInvalid", e, err)
		}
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
