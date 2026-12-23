package domain

import (
	"context"
	"encoding/json"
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

// The headers that mark an event for an organization's audit journal (ADR
// 0074 of Nakr): only what moves a highlight into or out of a shared
// container, or erases a shared one, never what stays private, and never
// its words or the page it marks.
const (
	AuditHeader             = "Nakr-Audit"
	AuditOrganizationHeader = "Nakr-Audit-Organization"
	AuditActorHeader        = "Nakr-Audit-Actor"
	AuditObjectHeader       = "Nakr-Audit-Object"
	AuditDetailHeader       = "Nakr-Audit-Detail"
)

// AuditedContainer is the shared container the events h is about to save
// move it into or out of, or erase it from; empty when they stay private.
func (h *Highlight) AuditedContainer() string {
	for _, env := range h.Uncommitted() {
		switch e := env.Payload.(type) {
		case Kept:
			if e.Shared {
				return e.Container
			}
			if e.WasShared {
				return e.From
			}
		case Unkept:
			if e.WasShared {
				return e.Container
			}
		case Erased:
			if e.WasShared {
				return e.Container
			}
		}
	}
	return ""
}

type auditKey struct{}

// ForAudit marks ctx so the save it carries puts the audit headers on its
// events: actor is the person, from their verified token. A container that
// belongs to no organization has no journal, and nothing is marked.
func ForAudit(ctx context.Context, h *Highlight, c Containers, actor string) (context.Context, error) {
	container := h.AuditedContainer()
	if container == "" {
		return ctx, nil
	}
	org, err := c.OrganizationOf(ctx, container)
	if err != nil || org == "" {
		return ctx, err
	}
	detail, err := json.Marshal(map[string]string{"highlight": h.ID()})
	if err != nil {
		return ctx, err
	}
	return context.WithValue(ctx, auditKey{}, map[string]string{
		AuditHeader:             "true",
		AuditOrganizationHeader: org,
		AuditActorHeader:        actor,
		AuditObjectHeader:       container,
		AuditDetailHeader:       string(detail),
	}), nil
}

// Headers are the outbox headers a save under ctx carries.
func Headers(ctx context.Context) map[string]string {
	headers, _ := ctx.Value(auditKey{}).(map[string]string)
	return headers
}
