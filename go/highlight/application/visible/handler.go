// Package visible tells which highlights a person sees, for the host's
// access service: links, search and agents show a highlight only to them.
package visible

import (
	"context"
	"errors"

	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

type Query struct {
	Person string
	IDs    []string
}

type Result struct{ Visible map[string]bool }

type Handler struct {
	repo       domain.Repository
	containers domain.Containers
}

var _ cqrs.TypedQueryHandler[Query, Result] = (*Handler)(nil)

func NewHandler(repo domain.Repository, containers domain.Containers) *Handler {
	return &Handler{repo: repo, containers: containers}
}

func (h *Handler) Handle(ctx context.Context, q Query) (Result, error) {
	out := make(map[string]bool, len(q.IDs))
	for _, id := range q.IDs {
		_, err := domain.Readable(ctx, h.repo, h.containers, id, q.Person)
		switch {
		case err == nil:
			out[id] = true
		case errors.Is(err, domain.ErrNotFound):
			out[id] = false
		default:
			return Result{}, err
		}
	}
	return Result{Visible: out}, nil
}
