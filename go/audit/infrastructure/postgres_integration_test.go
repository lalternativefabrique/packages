//go:build integration

package infrastructure_test

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lalternative/packages/go/audit/domain"
	"github.com/lalternative/packages/go/audit/infrastructure"
)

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
	schema, err := os.ReadFile("../migrations/001_audit_entries.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{"DROP TABLE IF EXISTS audit_entries", string(schema)} {
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	return infrastructure.NewPostgres(pool), pool
}

func entry(id, org string) domain.Entry {
	return domain.Entry{ID: id, Organization: org, Actor: "ana", Action: "organization.member_invited",
		Object: "person/" + id, Detail: map[string]any{"role": "admin"}, At: time.Now()}
}

func TestAppendChainsAndDeduplicates(t *testing.T) {
	s, _ := store(t)
	ctx := context.Background()
	for _, id := range []string{"a", "b", "a"} {
		if _, _, err := s.Append(ctx, entry(id, "acme")); err != nil {
			t.Fatal(err)
		}
	}
	chain, err := s.Chain(ctx, "acme")
	if err != nil {
		t.Fatal(err)
	}
	if len(chain) != 2 || chain[1].PrevHash != chain[0].Hash || chain[1].Detail["role"] != "admin" {
		t.Fatalf("chain: %+v", chain)
	}
	if broken := domain.Broken(chain); broken != "" {
		t.Fatalf("chain read back from Postgres breaks at %s", broken)
	}
}

func TestConcurrentAppendsKeepOneChain(t *testing.T) {
	s, _ := store(t)
	ctx := context.Background()
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, _, err := s.Append(ctx, entry(string(rune('a'+i)), "acme")); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	chain, _ := s.Chain(ctx, "acme")
	if len(chain) != 20 || domain.Broken(chain) != "" {
		t.Fatalf("%d entries, broken at %q", len(chain), domain.Broken(chain))
	}
}

func TestEntriesCannotBeChangedOrDeleted(t *testing.T) {
	s, pool := store(t)
	ctx := context.Background()
	if _, _, err := s.Append(ctx, entry("a", "acme")); err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{
		"UPDATE audit_entries SET actor = 'mallory'",
		"DELETE FROM audit_entries",
		"TRUNCATE audit_entries",
	} {
		if _, err := pool.Exec(ctx, sql); err == nil {
			t.Errorf("%s was allowed", sql)
		}
	}
	chain, _ := s.Chain(ctx, "acme")
	if len(chain) != 1 || chain[0].Actor != "ana" {
		t.Fatalf("entry changed: %+v", chain)
	}
}

func TestListFilters(t *testing.T) {
	s, _ := store(t)
	ctx := context.Background()
	for _, id := range []string{"a", "b", "c"} {
		if _, _, err := s.Append(ctx, entry(id, "acme")); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err := s.Append(ctx, entry("z", "globex")); err != nil {
		t.Fatal(err)
	}
	got, err := s.List(ctx, domain.Filter{Organization: "acme", Actions: []string{"organization"}, Before: 3, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].Seq != 2 || got[1].Seq != 1 {
		t.Fatalf("list: %+v", got)
	}
	for want, actions := range map[int][]string{
		3: {"newsroom", "organization.member_invited"},
		0: {"organization.member", "newsroom"},
	} {
		if got, err := s.List(ctx, domain.Filter{Organization: "acme", Actions: actions}); err != nil || len(got) != want {
			t.Fatalf("%v lists %d entries, %v; want %d", actions, len(got), err, want)
		}
	}
	if got, _ := s.List(ctx, domain.Filter{Organization: "acme", Object: "person/z"}); len(got) != 0 {
		t.Fatalf("another organization's entry leaked: %+v", got)
	}
}
