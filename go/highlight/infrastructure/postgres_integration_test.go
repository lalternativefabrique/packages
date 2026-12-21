//go:build integration

package infrastructure_test

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lalternative/packages/go/highlight/domain"
	"github.com/lalternative/packages/go/highlight/infrastructure"
)

const outbox = `CREATE TABLE IF NOT EXISTS outbox_events (
	id BIGSERIAL PRIMARY KEY, topic TEXT NOT NULL, ordering_key TEXT, payload JSONB NOT NULL,
	status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`

func store(t *testing.T) (*infrastructure.Postgres, *pgxpool.Pool) {
	t.Helper()
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		t.Skip("DATABASE_URL is unset")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	schema, err := os.ReadFile("../migrations/001_highlights.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{"DROP TABLE IF EXISTS highlights", string(schema), outbox, "DELETE FROM outbox_events WHERE topic LIKE 'highlight.%'"} {
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	repo, err := infrastructure.NewPostgres(pool)
	if err != nil {
		t.Fatal(err)
	}
	return repo, pool
}

func TestAHighlightIsSavedWithItsEventsAndListedByScope(t *testing.T) {
	repo, pool := store(t)
	ctx := context.Background()
	page := 3
	made, err := domain.Mark("h1", "alice", domain.Passage{Target: "kaiin:resource/r1", Quote: domain.Quote{Exact: "la clause", Prefix: "voir ", Suffix: " trois"},
		Place: domain.Place{Page: &page, Rects: []domain.Rect{{X: 0.1, Y: 0.1, W: 0.3, H: 0.02}}}},
		domain.Marking{Color: "green", Tags: []string{"t-cite"}, Container: "kaiin:note/n1"}, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.Save(ctx, made); err != nil {
		t.Fatal(err)
	}
	web, _ := domain.Mark("h2", "bob", domain.Passage{Target: "web:page/https://example.org/a", Quote: domain.Quote{Exact: "x"}}, domain.Marking{}, time.Now().UTC())
	if err := repo.Save(ctx, web); err != nil {
		t.Fatal(err)
	}

	loaded, err := repo.Load(ctx, "h1")
	if err != nil {
		t.Fatal(err)
	}
	s := loaded.State()
	if s.Quote.Prefix != "voir " || *s.Place.Page != 3 || len(s.Place.Rects) != 1 || s.Tags[0] != "t-cite" || s.Container != "kaiin:note/n1" {
		t.Fatalf("loaded %+v", s)
	}

	color := "pink"
	if err := loaded.Annotate("alice", domain.Change{Color: &color}, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if err := repo.Save(ctx, loaded); err != nil {
		t.Fatal(err)
	}
	stale, _ := repo.Load(ctx, "h1")
	stale = domain.Rehydrate(stale.State(), stale.Version()-1)
	_ = stale.Annotate("alice", domain.Change{Color: &color}, time.Now().UTC())
	note := "x"
	_ = stale.Annotate("alice", domain.Change{Note: &note}, time.Now().UTC())
	if err := repo.Save(ctx, stale); err != domain.ErrConflict {
		t.Fatalf("stale save: %v", err)
	}

	for name, c := range map[string]struct {
		f    domain.Filter
		want int
	}{
		"unscoped lists nothing": {domain.Filter{}, 0},
		"by author":              {domain.Filter{Author: "alice"}, 1},
		"by container":           {domain.Filter{Containers: []string{"kaiin:note/n1"}}, 1},
		"by tag":                 {domain.Filter{Author: "alice", Tag: "t-cite"}, 1},
		"web pages only":         {domain.Filter{Author: "alice", WebPages: true}, 0},
		"a page":                 {domain.Filter{Author: "bob", Target: "web:page/https://example.org/a"}, 1},
		"either scope":           {domain.Filter{Author: "bob", Containers: []string{"kaiin:note/n1"}}, 2},
	} {
		got, err := repo.List(ctx, c.f)
		if err != nil {
			t.Fatal(err)
		}
		if len(got) != c.want {
			t.Errorf("%s: %d, want %d", name, len(got), c.want)
		}
	}

	if err := made.Erase("alice", time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	gone, _ := repo.Load(ctx, "h1")
	_ = gone.Erase("alice", time.Now().UTC())
	if err := repo.Delete(ctx, gone); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Load(ctx, "h1"); err != domain.ErrNotFound {
		t.Fatalf("after erase: %v", err)
	}

	var topics []string
	rows, _ := pool.Query(ctx, "SELECT topic FROM outbox_events WHERE topic LIKE 'highlight.%' ORDER BY id")
	for rows.Next() {
		var topic string
		_ = rows.Scan(&topic)
		topics = append(topics, topic)
	}
	want := []string{"highlight.made", "highlight.made", "highlight.annotated", "highlight.erased"}
	if len(topics) != len(want) {
		t.Fatalf("outbox %v, want %v", topics, want)
	}
	for i := range want {
		if topics[i] != want[i] {
			t.Fatalf("outbox %v, want %v", topics, want)
		}
	}
}
