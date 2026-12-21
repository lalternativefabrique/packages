// Package on_targets lists what a person sees highlighted on some texts:
// their own highlights and those the containers they read show them.
package on_targets

import (
	"context"

	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

const maxTargets = 100

type Query struct {
	Person  string
	Targets []string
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
	if len(q.Targets) > maxTargets {
		q.Targets = q.Targets[:maxTargets]
	}
	read, err := h.containers.Of(ctx, q.Person)
	if err != nil {
		return Result{}, err
	}
	seen := map[string]bool{}
	out := []domain.State{}
	for _, t := range q.Targets {
		t = domain.Normalize(t)
		if t == "" || seen[t] {
			continue
		}
		seen[t] = true
		all, err := h.views.List(ctx, domain.Filter{Author: q.Person, Containers: read, Target: t})
		if err != nil {
			return Result{}, err
		}
		visible, err := domain.Seen(ctx, h.containers, all, q.Person)
		if err != nil {
			return Result{}, err
		}
		out = append(out, visible...)
	}
	return Result{Highlights: out}, nil
}
