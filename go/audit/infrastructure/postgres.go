package infrastructure

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lalternative/packages/go/audit/domain"
)

type Postgres struct {
	pool *pgxpool.Pool
}

var _ domain.Store = (*Postgres)(nil)

func NewPostgres(pool *pgxpool.Pool) *Postgres { return &Postgres{pool: pool} }

const columns = `id, organization, seq, actor, action, object, detail, at, prev_hash, hash`

func (p *Postgres) Append(ctx context.Context, e domain.Entry) (domain.Entry, bool, error) {
	var out domain.Entry
	written := false
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, e.Organization); err != nil {
			return err
		}
		existing, err := scanOne(tx.QueryRow(ctx, `SELECT `+columns+` FROM audit_entries WHERE id = $1`, e.ID))
		if err == nil {
			out = existing
			return nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		var prev *domain.Entry
		last, err := scanOne(tx.QueryRow(ctx, `SELECT `+columns+` FROM audit_entries WHERE organization = $1 ORDER BY seq DESC LIMIT 1`, e.Organization))
		switch {
		case err == nil:
			prev = &last
		case !errors.Is(err, pgx.ErrNoRows):
			return err
		}
		sealed, err := e.Sealed(prev)
		if err != nil {
			return err
		}
		detail, err := detailJSON(sealed.Detail)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO audit_entries (`+columns+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
			sealed.ID, sealed.Organization, sealed.Seq, sealed.Actor, sealed.Action, sealed.Object, detail, sealed.At, sealed.PrevHash, sealed.Hash); err != nil {
			return err
		}
		out, written = sealed, true
		return nil
	})
	if err != nil {
		return domain.Entry{}, false, fmt.Errorf("append audit entry: %w", err)
	}
	return out, written, nil
}

func (p *Postgres) List(ctx context.Context, f domain.Filter) ([]domain.Entry, error) {
	where := []string{"organization = $1"}
	args := []any{f.Organization}
	add := func(clause string, value any) {
		args = append(args, value)
		where = append(where, fmt.Sprintf(clause, len(args)))
	}
	if f.Actor != "" {
		add("actor = $%d", f.Actor)
	}
	if f.Action != "" {
		args = append(args, f.Action)
		where = append(where, fmt.Sprintf("(action = $%d OR action LIKE $%d || '.%%')", len(args), len(args)))
	}
	if f.Object != "" {
		add("object = $%d", f.Object)
	}
	if !f.From.IsZero() {
		add("at >= $%d", f.From)
	}
	if !f.To.IsZero() {
		add("at < $%d", f.To)
	}
	if f.Before > 0 {
		add("seq < $%d", f.Before)
	}
	sql := `SELECT ` + columns + ` FROM audit_entries WHERE ` + strings.Join(where, " AND ") + ` ORDER BY seq DESC`
	if f.Limit > 0 {
		args = append(args, f.Limit)
		sql += fmt.Sprintf(" LIMIT $%d", len(args))
	}
	return p.query(ctx, sql, args...)
}

func (p *Postgres) Chain(ctx context.Context, organization string) ([]domain.Entry, error) {
	return p.query(ctx, `SELECT `+columns+` FROM audit_entries WHERE organization = $1 ORDER BY seq`, organization)
}

func (p *Postgres) query(ctx context.Context, sql string, args ...any) ([]domain.Entry, error) {
	rows, err := p.pool.Query(ctx, sql, args...)
	if err != nil {
		return nil, fmt.Errorf("read audit entries: %w", err)
	}
	defer rows.Close()
	var out []domain.Entry
	for rows.Next() {
		e, err := scanOne(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func scanOne(row pgx.Row) (domain.Entry, error) {
	var e domain.Entry
	var detail []byte
	if err := row.Scan(&e.ID, &e.Organization, &e.Seq, &e.Actor, &e.Action, &e.Object, &detail, &e.At, &e.PrevHash, &e.Hash); err != nil {
		return domain.Entry{}, err
	}
	if len(detail) > 0 {
		if err := json.Unmarshal(detail, &e.Detail); err != nil {
			return domain.Entry{}, err
		}
	}
	e.At = e.At.UTC()
	return e, nil
}

func detailJSON(detail map[string]any) (any, error) {
	if detail == nil {
		return nil, nil
	}
	body, err := json.Marshal(detail)
	if err != nil {
		return nil, err
	}
	return string(body), nil
}
