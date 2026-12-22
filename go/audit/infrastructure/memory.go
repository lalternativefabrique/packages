package infrastructure

import (
	"context"
	"slices"
	"sort"
	"strings"
	"sync"

	"github.com/lalternative/packages/go/audit/domain"
)

type Memory struct {
	mu      sync.Mutex
	entries map[string][]domain.Entry
	ids     map[string]domain.Entry
}

var _ domain.Store = (*Memory)(nil)

func NewMemory() *Memory {
	return &Memory{entries: map[string][]domain.Entry{}, ids: map[string]domain.Entry{}}
}

func (m *Memory) Append(_ context.Context, e domain.Entry) (domain.Entry, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if existing, ok := m.ids[e.ID]; ok {
		return existing, false, nil
	}
	var prev *domain.Entry
	if chain := m.entries[e.Organization]; len(chain) > 0 {
		prev = &chain[len(chain)-1]
	}
	sealed, err := e.Sealed(prev)
	if err != nil {
		return domain.Entry{}, false, err
	}
	m.entries[e.Organization] = append(m.entries[e.Organization], sealed)
	m.ids[e.ID] = sealed
	return sealed, true, nil
}

func (m *Memory) List(_ context.Context, f domain.Filter) ([]domain.Entry, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []domain.Entry
	for _, e := range m.entries[f.Organization] {
		if matches(e, f) {
			out = append(out, e)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Seq > out[j].Seq })
	if f.Limit > 0 && len(out) > f.Limit {
		out = out[:f.Limit]
	}
	return out, nil
}

func (m *Memory) Chain(_ context.Context, organization string) ([]domain.Entry, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]domain.Entry(nil), m.entries[organization]...), nil
}

// Tamper changes an entry behind the store's back, as a direct database edit
// would.
func (m *Memory) Tamper(organization string, seq int64, edit func(*domain.Entry)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.entries[organization] {
		if m.entries[organization][i].Seq == seq {
			edit(&m.entries[organization][i])
		}
	}
}

func matches(e domain.Entry, f domain.Filter) bool {
	return (f.Actor == "" || e.Actor == f.Actor) &&
		(len(f.Actions) == 0 || slices.ContainsFunc(f.Actions, func(a string) bool { return e.Action == a || strings.HasPrefix(e.Action, a+".") })) &&
		(f.Object == "" || e.Object == f.Object) &&
		(f.From.IsZero() || !e.At.Before(f.From)) &&
		(f.To.IsZero() || e.At.Before(f.To)) &&
		(f.Before == 0 || e.Seq < f.Before)
}
