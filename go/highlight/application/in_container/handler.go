// Package in_container lists the passages kept in a container that a person sees.
package in_container

import (
	"context"

	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

type Query struct {
	Person    string
	Container string
}

type Result struct{ Highlights []domain.State }

type Handler struct {
	views      domain.Views
	containers domain.Containers
}

var _ cqrs.TypedQueryHandler[Query, Result] = (*Handler)(nil)

func NewHandler(views domain.Views, containers domain.Containers) *Handler {
	return &Handler{views: views, containers: containers}
}

func (h *Handler) Handle(ctx context.Context, q Query) (Result, error) {
	reads, err := h.containers.Reads(ctx, q.Person, q.Container)
	if err != nil {
		return Result{}, err
	}
	if !reads {
		return Result{}, domain.ErrNotFound
	}
	all, err := h.views.List(ctx, domain.Filter{Containers: []string{q.Container}})
	if err != nil {
		return Result{}, err
	}
	visible, err := domain.Seen(ctx, h.containers, all, q.Person)
	if err != nil {
		return Result{}, err
	}
	return Result{Highlights: visible}, nil
}
