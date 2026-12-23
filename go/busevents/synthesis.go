package busevents

import (
	"encoding/json"
	"fmt"
)

// Published by Synthiz and L'Alter under their own prefix, each consuming the
// other's (Synthiz ADR-063, L'Alter ADR 0035).
const SynthesisCached = "synthesis.cached"

// SynthesisReady is published by Synthiz when a synthesis lands in a person's
// mémoire, or when the sheet of a private page a product submitted for a
// person is written.
const SynthesisReady = "synthesis.ready"

// SynthesisFailed is published by Synthiz when a source a product submitted
// will not give its sheet.
const SynthesisFailed = "synthesis.failed"

// Why a requested sheet will not come.
const (
	// FailureFetch is the source unreadable for now: the network, the host or
	// its rate limit.
	FailureFetch = "fetch_failed"
	// FailureNotFound is a source that does not exist or no longer does.
	FailureNotFound = "not_found"
	// FailureRefused is a source that refuses an anonymous read: a sign-in, a
	// paywall, a 403. Submitting the text already read may still work.
	FailureRefused = "refused"
	// FailureUnsupported is a source of a kind or a size Synthiz does not take.
	FailureUnsupported = "unsupported"
	// FailureQuota is the payer's allowance spent.
	FailureQuota = "quota"
	// FailureCanceled is the person stopping it.
	FailureCanceled = "canceled"
	// FailureInternal is Synthiz failing on its side.
	FailureInternal = "internal"
)

var failureReasons = map[string]bool{
	FailureFetch: true, FailureNotFound: true, FailureRefused: true, FailureUnsupported: true,
	FailureQuota: true, FailureCanceled: true, FailureInternal: true,
}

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
	// Product and SourceID are set when a product submitted the source for
	// the person: SourceID is the id Synthiz answered the submission with.
	Product  string `json:"product,omitempty"`
	SourceID string `json:"source_id,omitempty"`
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

// SynthesisFailedEvent says the sheet Product asked for will not come from
// this attempt. Final is false when the cause is passing: the same source
// asked again later may give its sheet, and a later synthesis.cached for its
// address, or synthesis.ready for SourceID, supersedes this event.
//
// SourceType, SourceURL (canonicalized by go/synthesis/source) and Language
// are set for a public source only, which is asked for no one in particular.
// IdentityID is set for a page read behind a person's sign-in only: its
// address never crosses the bus, and Product matches it on SourceID.
type SynthesisFailedEvent struct {
	Meta
	Product    string `json:"product"`
	IdentityID string `json:"identity_id,omitempty"`
	SourceID   string `json:"source_id"`
	SourceType string `json:"source_type,omitempty"`
	SourceURL  string `json:"source_url,omitempty"`
	Language   string `json:"language,omitempty"`
	Reason     string `json:"reason"`
	Final      bool   `json:"final"`
}

func (e SynthesisFailedEvent) Validate() error {
	if err := e.validate(); err != nil {
		return err
	}
	if e.Product == "" || e.SourceID == "" {
		return fmt.Errorf("%w: product and source_id are required", ErrInvalid)
	}
	if !failureReasons[e.Reason] {
		return fmt.Errorf("%w: reason %q", ErrInvalid, e.Reason)
	}
	return nil
}
