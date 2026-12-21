//go:build integration

package infrastructure_test

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lalternative/packages/go/highlight/domain"
	"github.com/lalternative/packages/go/highlight/infrastructure"
)

const outbox = `CREATE TABLE IF NOT EXISTS outbox_events (
	id BIGSERIAL PRIMARY KEY, topic TEXT NOT NULL, ordering_key TEXT, payload JSONB NOT NULL,
	trace_headers JSONB, status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`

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
	for _, sql := range []string{"DROP TABLE IF EXISTS highlights", string(schema), outbox, "ALTER TABLE outbox_events ADD COLUMN IF NOT EXISTS trace_headers JSONB", "DELETE FROM outbox_events WHERE topic LIKE 'events.test.highlight.%'"} {
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	repo, err := infrastructure.NewPostgres(pool, "events.test.")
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
		domain.Marking{Color: "green", Note: "secret-annotation", Tags: []string{"t-cite"}, Container: "kaiin:note/n1"}, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.Save(ctx, made); err != nil {
		t.Fatal(err)
	}
	web, _ := domain.Mark("h2", "bob", domain.Passage{Target: domain.WebPage("https://example.org/a"), Quote: domain.Quote{Exact: "x"}}, domain.Marking{}, time.Now().UTC())
	if err := repo.Save(ctx, web); err != nil {
		t.Fatal(err)
	}

	loaded, err := repo.Load(ctx, "h1")
	if err != nil {
		t.Fatal(err)
	}
	s := loaded.State()
	if s.Quote.Prefix != "voir " || s.Note != "secret-annotation" || *s.Place.Page != 3 || len(s.Place.Rects) != 1 || s.Tags[0] != "t-cite" || s.Container != "kaiin:note/n1" {
		t.Fatalf("loaded %+v", s)
	}

	color, later := "pink", "later-secret-note"
	if err := loaded.Annotate("alice", domain.Change{Color: &color, Note: &later}, time.Now().UTC()); err != nil {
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

	uses, err := repo.TagUses(ctx, "alice")
	if err != nil || len(uses) != 1 || uses["t-cite"] != 1 {
		t.Fatalf("alice's tag uses %v, %v", uses, err)
	}
	if uses, _ := repo.TagUses(ctx, "bob"); len(uses) != 0 {
		t.Fatalf("bob's tag uses %v", uses)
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
		"a page":                 {domain.Filter{Author: "bob", Target: domain.WebPage("https://example.org/a")}, 1},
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

	found, err := repo.Find(ctx, []string{"h2", "missing", "h1"})
	if err != nil || len(found) != 2 {
		t.Fatalf("find %d, %v", len(found), err)
	}

	shared, _ := repo.Load(ctx, "h1")
	_ = shared.Keep("alice", "kaiin:note/n1", true, time.Now().UTC())
	audited, err := domain.ForAudit(ctx, shared, orgContainers{"kaiin:note/n1": "org-1"}, "alice")
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.Save(audited, shared); err != nil {
		t.Fatal(err)
	}
	var mark string
	if err := pool.QueryRow(ctx, "SELECT coalesce(trace_headers->>'Nakr-Audit', '') || ' ' || coalesce(trace_headers->>'Nakr-Audit-Organization', '') FROM outbox_events WHERE topic = 'events.test.highlight.kept' ORDER BY id DESC LIMIT 1").Scan(&mark); err != nil || mark != "true org-1" {
		t.Fatalf("shared keep audit mark %q, %v", mark, err)
	}
	if err := pool.QueryRow(ctx, "SELECT count(*)::text FROM outbox_events WHERE topic LIKE 'events.test.highlight.%' AND trace_headers IS NOT NULL").Scan(&mark); err != nil || mark != "1" {
		t.Fatalf("audit marks %q, %v", mark, err)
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
	rows, _ := pool.Query(ctx, "SELECT topic, payload::text FROM outbox_events WHERE topic LIKE 'events.test.highlight.%' ORDER BY id")
	for rows.Next() {
		var topic, payload string
		_ = rows.Scan(&topic, &payload)
		topics = append(topics, topic)
		for _, private := range []string{"la clause", "voir ", "secret-annotation", "later-secret-note", "t-cite", "rects", "green", "pink"} {
			if strings.Contains(payload, private) {
				t.Errorf("%s carries %q onto the bus: %s", topic, private, payload)
			}
		}
	}
	want := []string{"events.test.highlight.made", "events.test.highlight.made", "events.test.highlight.annotated", "events.test.highlight.kept", "events.test.highlight.erased"}
	if len(topics) != len(want) {
		t.Fatalf("outbox %v, want %v", topics, want)
	}
	for i := range want {
		if topics[i] != want[i] {
			t.Fatalf("outbox %v, want %v", topics, want)
		}
	}
}

type orgContainers map[string]string

func (orgContainers) Reads(context.Context, string, string) (bool, error) { return true, nil }
func (orgContainers) SharesAll(context.Context, string) (bool, error)     { return true, nil }
func (orgContainers) Of(context.Context, string) ([]string, error)        { return nil, nil }
func (orgContainers) Holds(context.Context, string, string, string) (bool, error) {
	return true, nil
}
func (o orgContainers) OrganizationOf(_ context.Context, c string) (string, error) {
	return o[c], nil
}

func TestAServerKeepsItsHighlightsInATableOfItsOwn(t *testing.T) {
	_, pool := store(t)
	ctx := context.Background()
	schema, err := os.ReadFile("../migrations/001_highlights.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	own := strings.NewReplacer("highlights (", "elsewhere.highlights (", "highlights_", "elsewhere_highlights_").Replace(string(schema))
	for _, sql := range []string{"DROP SCHEMA IF EXISTS elsewhere CASCADE", "CREATE SCHEMA elsewhere", own} {
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DROP SCHEMA IF EXISTS elsewhere CASCADE") })
	repo, err := infrastructure.NewPostgresIn(pool, "elsewhere.highlights", "events.test.")
	if err != nil {
		t.Fatal(err)
	}
	kept, _ := domain.Mark("h-own", "alice", domain.Passage{Target: "kaiin:resource/r1", Quote: domain.Quote{Exact: "piste"}},
		domain.Marking{Tags: []string{"t-own"}, Container: "newsroom:investigation/i1"}, time.Now().UTC())
	if err := repo.Save(ctx, kept); err != nil {
		t.Fatal(err)
	}
	if got, _ := repo.List(ctx, domain.Filter{Containers: []string{"newsroom:investigation/i1"}}); len(got) != 1 {
		t.Fatalf("own table lists %d", len(got))
	}
	if uses, _ := repo.TagUses(ctx, "alice"); uses["t-own"] != 1 {
		t.Fatalf("own table counts %v", uses)
	}
	var shared int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM highlights WHERE id = 'h-own'").Scan(&shared); err != nil || shared != 0 {
		t.Fatalf("shared table holds %d (%v)", shared, err)
	}
	if _, err := infrastructure.NewPostgresIn(pool, "highlights; DROP TABLE x", "events.test."); err == nil {
		t.Fatal("a table name that is not one is accepted")
	}
}
