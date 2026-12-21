package domain

import "time"

// The events leave through the outbox in the save's transaction: links ties a
// highlight to its target and its container from Made, Kept, Unkept, Erased.
type Made struct {
	Author    string    `json:"author"`
	Target    string    `json:"target"`
	Quote     Quote     `json:"quote"`
	Place     Place     `json:"place"`
	Color     string    `json:"color"`
	Note      string    `json:"note,omitempty"`
	Tags      []string  `json:"tags,omitempty"`
	Container string    `json:"container,omitempty"`
	Shared    bool      `json:"shared"`
	At        time.Time `json:"at"`
}

func (Made) EventKind() string { return "highlight.made" }

type Annotated struct {
	Color string    `json:"color"`
	Note  string    `json:"note,omitempty"`
	Tags  []string  `json:"tags,omitempty"`
	At    time.Time `json:"at"`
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

func Topic(eventType string) string { return eventType }
