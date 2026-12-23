// Package domain is the organization's journal of who did what (ADR 0074 of
// Nakr): entries written once, chained per organization so that an edit made
// behind the application's back shows.
package domain

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"
)

const System = "system"

type Entry struct {
	ID           string
	Organization string
	Seq          int64
	Actor        string
	Action       string
	Object       string
	Detail       map[string]any
	At           time.Time
	PrevHash     string
	Hash         string
}

var ErrInvalid = errors.New("audit: invalid entry")

func (e Entry) valid() bool {
	return e.ID != "" && e.Organization != "" && e.Actor != "" && e.Action != "" && e.Object != "" && !e.At.IsZero()
}

// Sealed is e as the store writes it after prev: its place in the chain and
// the hash that seals it.
func (e Entry) Sealed(prev *Entry) (Entry, error) {
	if !e.valid() {
		return Entry{}, ErrInvalid
	}
	e.At = e.At.UTC().Truncate(time.Microsecond)
	e.Seq, e.PrevHash = 1, ""
	if prev != nil {
		e.Seq, e.PrevHash = prev.Seq+1, prev.Hash
	}
	hash, err := e.hash()
	if err != nil {
		return Entry{}, err
	}
	e.Hash = hash
	return e, nil
}

func (e Entry) hash() (string, error) {
	canonical, err := json.Marshal(struct {
		ID           string         `json:"id"`
		Organization string         `json:"organization"`
		Seq          int64          `json:"seq"`
		Actor        string         `json:"actor"`
		Action       string         `json:"action"`
		Object       string         `json:"object"`
		Detail       map[string]any `json:"detail"`
		At           string         `json:"at"`
		PrevHash     string         `json:"prev_hash"`
	}{e.ID, e.Organization, e.Seq, e.Actor, e.Action, e.Object, e.Detail, e.At.UTC().Format(time.RFC3339Nano), e.PrevHash})
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(canonical)
	return hex.EncodeToString(sum[:]), nil
}

// Broken is the first entry of chain, read in order, whose hash or link no
// longer holds; "" when the whole chain verifies.
func Broken(chain []Entry) string {
	var prev *Entry
	for i := range chain {
		e := chain[i]
		wantSeq, wantPrev := int64(1), ""
		if prev != nil {
			wantSeq, wantPrev = prev.Seq+1, prev.Hash
		}
		hash, err := e.hash()
		if err != nil || e.Seq != wantSeq || e.PrevHash != wantPrev || hash != e.Hash {
			return e.ID
		}
		prev = &chain[i]
	}
	return ""
}

type Filter struct {
	Organization string
	Actor        string
	// Actions keeps any of these: an action, or a module and all its actions.
	Actions  []string
	Object   string
	From, To time.Time
	Before   int64
	Limit    int
}

type Store interface {
	// Append seals e after the organization's last entry. An id already
	// written leaves the journal as it is and reports false.
	Append(ctx context.Context, e Entry) (Entry, bool, error)
	// List reads newest first.
	List(ctx context.Context, f Filter) ([]Entry, error)
	// Chain reads every entry of an organization, oldest first.
	Chain(ctx context.Context, organization string) ([]Entry, error)
}
