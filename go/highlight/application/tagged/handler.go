// Package tagged lists a person's own highlights carrying one of their tags.
package tagged

import (
	"context"

	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

type Query struct {
	Person string
	Tag    string
}

type Result struct{ Highlights []domain.State }

type Handler struct{ views domain.Views }

var _ cqrs.TypedQueryHandler[Query, Result] = (*Handler)(nil)

func NewHandler(views domain.Views) *Handler { return &Handler{views: views} }

func (h *Handler) Handle(ctx context.Context, q Query) (Result, error) {
	if q.Person == "" || q.Tag == "" {
		return Result{Highlights: []domain.State{}}, nil
	}
	all, err := h.views.List(ctx, domain.Filter{Author: q.Person, Tag: q.Tag})
	if err != nil {
		return Result{}, err
	}
	out := []domain.State{}
	for _, s := range all {
		if s.Author == q.Person {
			out = append(out, s)
		}
	}
	return Result{Highlights: out}, nil
}
