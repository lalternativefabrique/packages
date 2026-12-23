package infrastructure

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lalternativefabrique/eventkit/pkg/pgstate"

	"github.com/lalternative/packages/go/highlight/domain"
)

const defaultTable = "highlights"

var tableName = regexp.MustCompile(`^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$`)

var columns = []string{"author", "target", "quote", "place", "color", "note", "tags", "container", "shared", "created_at", "updated_at"}

type Postgres struct {
	pool  *pgxpool.Pool
	table string
	store *pgstate.Store[string, *domain.Highlight]
}

var (
	_ domain.Repository = (*Postgres)(nil)
	_ domain.Views      = (*Postgres)(nil)
)

// NewPostgres keeps highlights in pool; their events leave on subjects
// under topicPrefix, the host's own (e.g. "events.nakr."). The host's
// outbox_events table holds a trace_headers JSONB column for the audit mark.
func NewPostgres(pool *pgxpool.Pool, topicPrefix string) (*Postgres, error) {
	return NewPostgresIn(pool, defaultTable, topicPrefix)
}

// NewPostgresIn keeps highlights in table, such as "newsroom.highlights" for
// a server mounting the package a second time with a store of its own.
func NewPostgresIn(pool *pgxpool.Pool, table, topicPrefix string) (*Postgres, error) {
	if !tableName.MatchString(table) {
		return nil, fmt.Errorf("highlight: %q is not a table name", table)
	}
	store, err := pgstate.New[string, *domain.Highlight](pool, pgstate.Mapping[string, *domain.Highlight]{
		Table:     table,
		Columns:   columns,
		Immutable: []string{"author", "target", "quote", "place", "created_at"},
		Values: func(h *domain.Highlight) []any {
			s := h.State()
			quote, _ := json.Marshal(s.Quote)
			place, _ := json.Marshal(s.Place)
			tags := s.Tags
			if tags == nil {
				tags = []string{}
			}
			return []any{s.Author, s.Target, quote, place, s.Color, s.Note, tags, s.Container, s.Shared, s.CreatedAt, s.UpdatedAt}
		},
		Scan: func(id string, scan func(dest ...any) error) (*domain.Highlight, error) {
			s, err := scanState(scan)
			if err != nil {
				return nil, err
			}
			s.ID = id
			return domain.Rehydrate(s, 0), nil
		},
	}, pgstate.WithTopic(domain.Topic(topicPrefix)), pgstate.WithHeaders(domain.Headers))
	if err != nil {
		return nil, err
	}
	return &Postgres{pool: pool, table: table, store: store}, nil
}

func scanState(scan func(dest ...any) error) (domain.State, error) {
	var s domain.State
	var quote, place []byte
	if err := scan(&s.Author, &s.Target, &quote, &place, &s.Color, &s.Note, &s.Tags, &s.Container, &s.Shared, &s.CreatedAt, &s.UpdatedAt); err != nil {
		return domain.State{}, err
	}
	if err := json.Unmarshal(quote, &s.Quote); err != nil {
		return domain.State{}, err
	}
	if err := json.Unmarshal(place, &s.Place); err != nil {
		return domain.State{}, err
	}
	return s, nil
}

func (r *Postgres) Load(ctx context.Context, id string) (*domain.Highlight, error) {
	h, err := r.store.Load(ctx, id)
	if errors.Is(err, pgstate.ErrNotFound) {
		return nil, domain.ErrNotFound
	}
	return h, err
}

func (r *Postgres) Save(ctx context.Context, h *domain.Highlight) error {
	return conflict(r.store.Save(ctx, h))
}

func (r *Postgres) Delete(ctx context.Context, h *domain.Highlight) error {
	return conflict(r.store.Delete(ctx, h))
}

func conflict(err error) error {
	if errors.Is(err, pgstate.ErrConflict) {
		return domain.ErrConflict
	}
	return err
}

const selectColumns = `SELECT id, author, target, quote, place, color, note, tags, container, shared, created_at, updated_at FROM `

func (r *Postgres) Find(ctx context.Context, ids []string) ([]domain.State, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	return r.query(ctx, selectColumns+r.table+` WHERE id = ANY($1::text[]) ORDER BY created_at`, ids)
}

const listWhere = `
	WHERE (author = $1::text OR container = ANY($2::text[]))
	  AND ($3::text = '' OR target = $3::text)
	  AND (NOT $4::bool OR target LIKE 'web:page/%')
	  AND ($5::text = '' OR $5::text = ANY(tags))
	ORDER BY created_at`

func (r *Postgres) TagUses(ctx context.Context, author string) (map[string]int, error) {
	rows, err := r.pool.Query(ctx, `SELECT tag, count(*)::int FROM `+r.table+`, unnest(tags) AS tag WHERE author = $1 GROUP BY tag`, author)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var tag string
		var n int
		if err := rows.Scan(&tag, &n); err != nil {
			return nil, err
		}
		out[tag] = n
	}
	return out, rows.Err()
}

func (r *Postgres) List(ctx context.Context, f domain.Filter) ([]domain.State, error) {
	containers := f.Containers
	if containers == nil {
		containers = []string{}
	}
	return r.query(ctx, selectColumns+r.table+listWhere, f.Author, containers, f.Target, f.WebPages, f.Tag)
}

func (r *Postgres) query(ctx context.Context, sql string, args ...any) ([]domain.State, error) {
	rows, err := r.pool.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []domain.State
	for rows.Next() {
		var id string
		s, err := scanState(func(dest ...any) error { return rows.Scan(append([]any{&id}, dest...)...) })
		if err != nil {
			return nil, err
		}
		s.ID = id
		out = append(out, s)
	}
	return out, rows.Err()
}
