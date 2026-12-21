package infrastructure

import (
	"context"
	"slices"
	"strings"
	"sync"

	"github.com/lalternative/packages/go/highlight/domain"
)

// Memory keeps highlights in memory with the version check the database
// makes, and records the events a save would put in the outbox.
type Memory struct {
	mu     sync.Mutex
	kept   map[string]kept
	ids    []string
	events []any
	marks  []map[string]string
}

type kept struct {
	state   domain.State
	version int
}

var (
	_ domain.Repository = (*Memory)(nil)
	_ domain.Views      = (*Memory)(nil)
)

func NewMemory() *Memory { return &Memory{kept: map[string]kept{}} }

func (m *Memory) Load(_ context.Context, id string) (*domain.Highlight, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	k, ok := m.kept[id]
	if !ok {
		return nil, domain.ErrNotFound
	}
	return domain.Rehydrate(k.state, k.version), nil
}

func (m *Memory) Save(ctx context.Context, h *domain.Highlight) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	pending := h.Uncommitted()
	k, ok := m.kept[h.ID()]
	loaded := h.Version() - len(pending)
	if ok && k.version != loaded || !ok && loaded != 0 {
		return domain.ErrConflict
	}
	if !ok {
		m.ids = append(m.ids, h.ID())
	}
	m.kept[h.ID()] = kept{state: h.State(), version: h.Version()}
	for _, e := range pending {
		m.events = append(m.events, e.Payload)
		m.marks = append(m.marks, domain.Headers(ctx))
	}
	h.MarkCommitted()
	return nil
}

func (m *Memory) Delete(ctx context.Context, h *domain.Highlight) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	pending := h.Uncommitted()
	k, ok := m.kept[h.ID()]
	if !ok || k.version != h.Version()-len(pending) {
		return domain.ErrConflict
	}
	delete(m.kept, h.ID())
	m.ids = slices.DeleteFunc(m.ids, func(id string) bool { return id == h.ID() })
	for _, e := range pending {
		m.events = append(m.events, e.Payload)
		m.marks = append(m.marks, domain.Headers(ctx))
	}
	h.MarkCommitted()
	return nil
}

// Headers are the outbox headers of each event saved, in Events order.
func (m *Memory) Headers() []map[string]string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.marks)
}

// Events are the events saved so far, oldest first.
func (m *Memory) Events() []any {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.events)
}

func (m *Memory) Find(_ context.Context, ids []string) ([]domain.State, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []domain.State
	for _, id := range ids {
		if k, ok := m.kept[id]; ok {
			out = append(out, k.state)
		}
	}
	return out, nil
}

func (m *Memory) TagUses(_ context.Context, author string) (map[string]int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := map[string]int{}
	for _, id := range m.ids {
		if s := m.kept[id].state; s.Author == author {
			for _, tag := range s.Tags {
				out[tag]++
			}
		}
	}
	return out, nil
}

func (m *Memory) List(_ context.Context, f domain.Filter) ([]domain.State, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []domain.State
	for _, id := range m.ids {
		s := m.kept[id].state
		scoped := f.Author != "" && s.Author == f.Author || s.Container != "" && slices.Contains(f.Containers, s.Container)
		if !scoped || f.Target != "" && s.Target != f.Target || f.WebPages && !strings.HasPrefix(s.Target, "web:page/") ||
			f.Tag != "" && !slices.Contains(s.Tags, f.Tag) {
			continue
		}
		out = append(out, s)
	}
	return out, nil
}
