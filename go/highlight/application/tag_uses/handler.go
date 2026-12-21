// Package tag_uses counts, for each of a person's tags, their highlights
// that carry it.
package tag_uses

import (
	"context"

	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

type Query struct{ Person string }

type Result struct{ Uses map[string]int }

type Handler struct{ views domain.Views }

var _ cqrs.TypedQueryHandler[Query, Result] = (*Handler)(nil)

func NewHandler(views domain.Views) *Handler { return &Handler{views: views} }

func (h *Handler) Handle(ctx context.Context, q Query) (Result, error) {
	if q.Person == "" {
		return Result{Uses: map[string]int{}}, nil
	}
	uses, err := h.views.TagUses(ctx, q.Person)
	return Result{Uses: uses}, err
}
