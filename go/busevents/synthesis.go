package busevents

import (
	"encoding/json"
	"fmt"
)

// Published by Synthiz and L'Alter under their own prefix, each consuming the
// other's (Synthiz ADR-063, L'Alter ADR 0035).
const SynthesisCached = "synthesis.cached"

// SynthesisReady is published by Synthiz when a synthesis lands in a person's
// mémoire.
const SynthesisReady = "synthesis.ready"

const (
	Synthiz = "synthiz"
	Lalter  = "lalter"
)

// SynthesisCachedEvent is a comprehension sheet a product paid for, offered
// to the other's cache. It is published only after the product's own engine
// ran on a cache miss, never for a sheet received from the bus, so the two
// products cannot ping-pong. Only public sources are published.
//
// The cache key is SourceType, SourceURL (canonicalized by
// go/synthesis/source) and Language. Segments is the source text as a
// []synthesis.Segment and Content the sheet as a synthesis.Content, both in
// go/synthesis's JSON.
type SynthesisCachedEvent struct {
	Meta
	SourceType    string          `json:"source_type"`
	SourceURL     string          `json:"source_url"`
	Title         string          `json:"title,omitempty"`
	Language      string          `json:"language"`
	EngineVersion string          `json:"engine_version"`
	Segments      json.RawMessage `json:"segments"`
	Content       json.RawMessage `json:"content"`
}

func (e SynthesisCachedEvent) Validate() error {
	if err := e.validate(); err != nil {
		return err
	}
	if e.SourceType == "" || e.SourceURL == "" || e.Language == "" || e.EngineVersion == "" {
		return fmt.Errorf("%w: source_type, source_url, language and engine_version are required", ErrInvalid)
	}
	if len(e.Content) == 0 || len(e.Segments) == 0 {
		return fmt.Errorf("%w: content and segments are required", ErrInvalid)
	}
	return nil
}

// SynthesisReadyEvent says one person has a new synthesis. It carries no
// source, title or content: what a person watches is theirs, and every
// consumer of the bus reads this. An app that serves the person reads the
// synthesis from Synthiz with its own service key.
type SynthesisReadyEvent struct {
	Meta
	// IdentityID is the Ory identity id, the sub of every token in the suite.
	IdentityID  string `json:"identity_id"`
	SynthesisID string `json:"synthesis_id"`
}

func (e SynthesisReadyEvent) Validate() error {
	if err := e.validate(); err != nil {
		return err
	}
	if e.IdentityID == "" || e.SynthesisID == "" {
		return fmt.Errorf("%w: identity_id and synthesis_id are required", ErrInvalid)
	}
	return nil
}
