package lifecycle

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Members finds people in the table of go/membership, by their local id.
func Members(pool *pgxpool.Pool) PersonOf {
	return func(ctx context.Context, localID string) (Person, error) {
		var p Person
		err := pool.QueryRow(ctx, `SELECT identity_id, COALESCE(address, '') FROM members WHERE local_id = $1`, localID).Scan(&p.ID, &p.Email)
		if errors.Is(err, pgx.ErrNoRows) {
			return Person{}, ErrNobody
		}
		return p, err
	}
}
