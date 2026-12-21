// Package highlighted_pages lists the web pages a person sees highlights on,
// so a browser asks about a page only when it is one of them.
package highlighted_pages

import (
	"context"
	"slices"

	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

type Query struct{ Person string }

type Result struct{ Pages []string }

type Handler struct {
	views      domain.Views
	containers domain.Containers
}

var _ cqrs.TypedQueryHandler[Query, Result] = (*Handler)(nil)

func NewHandler(views domain.Views, containers domain.Containers) *Handler {
	return &Handler{views: views, containers: containers}
}

func (h *Handler) Handle(ctx context.Context, q Query) (Result, error) {
	read, err := h.containers.Of(ctx, q.Person)
	if err != nil {
		return Result{}, err
	}
	all, err := h.views.List(ctx, domain.Filter{Author: q.Person, Containers: read, WebPages: true})
	if err != nil {
		return Result{}, err
	}
	visible, err := domain.Seen(ctx, h.containers, all, q.Person)
	if err != nil {
		return Result{}, err
	}
	pages := []string{}
	for _, s := range visible {
		if !slices.Contains(pages, s.Target) {
			pages = append(pages, s.Target)
		}
	}
	return Result{Pages: pages}, nil
}
