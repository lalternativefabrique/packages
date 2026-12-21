package domain

import (
	"context"
	"time"
)

// The events leave through the outbox onto the bus, where every consumer of
// the stream and its backups read them: they name what a highlight is about
// and where it is kept, never its words, note, tags or place.
type Made struct {
	Author    string    `json:"author"`
	Target    string    `json:"target"`
	Container string    `json:"container,omitempty"`
	Shared    bool      `json:"shared"`
	At        time.Time `json:"at"`
}

func (Made) EventKind() string { return "highlight.made" }

type Annotated struct {
	At time.Time `json:"at"`
}

func (Annotated) EventKind() string { return "highlight.annotated" }

type Kept struct {
	Target    string    `json:"target"`
	Container string    `json:"container"`
	From      string    `json:"from,omitempty"`
	Author    string    `json:"author"`
	Shared    bool      `json:"shared"`
	WasShared bool      `json:"was_shared"`
	At        time.Time `json:"at"`
}

func (Kept) EventKind() string { return "highlight.kept" }

type Unkept struct {
	Target    string    `json:"target"`
	Container string    `json:"container"`
	Author    string    `json:"author"`
	WasShared bool      `json:"was_shared"`
	At        time.Time `json:"at"`
}

func (Unkept) EventKind() string { return "highlight.unkept" }

type Erased struct {
	Target    string    `json:"target"`
	Container string    `json:"container,omitempty"`
	Author    string    `json:"author"`
	WasShared bool      `json:"was_shared"`
	At        time.Time `json:"at"`
}

func (Erased) EventKind() string { return "highlight.erased" }

// Topic names the subject an event leaves on, under the host's prefix.
func Topic(prefix string) func(eventType string) string {
	return func(eventType string) string { return prefix + eventType }
}

// AuditHeader marks the events an organization's audit journal keeps (ADR
// 0074 of Nakr): only what moves a highlight into or out of a shared
// container, or erases a shared one, never what stays private.
const AuditHeader = "Nakr-Audit"

// Audited tells whether the events h is about to save belong in the audit journal.
func (h *Highlight) Audited() bool {
	for _, env := range h.Uncommitted() {
		switch e := env.Payload.(type) {
		case Kept:
			if e.Shared || e.WasShared {
				return true
			}
		case Unkept:
			if e.WasShared {
				return true
			}
		case Erased:
			if e.WasShared {
				return true
			}
		}
	}
	return false
}

type auditKey struct{}

// ForAudit marks ctx so the save it carries puts AuditHeader on its events.
func ForAudit(ctx context.Context, h *Highlight) context.Context {
	if !h.Audited() {
		return ctx
	}
	return context.WithValue(ctx, auditKey{}, true)
}

// Headers are the outbox headers a save under ctx carries.
func Headers(ctx context.Context) map[string]string {
	if audited, _ := ctx.Value(auditKey{}).(bool); audited {
		return map[string]string{AuditHeader: "true"}
	}
	return nil
}
