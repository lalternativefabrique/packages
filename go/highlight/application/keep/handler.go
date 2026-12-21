// Package keep puts a highlight in a container, shared or not, or takes it out.
package keep

import (
	"context"
	"time"

	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

type Command struct {
	Person    string
	Highlight string
	Container string
	Shared    bool
}

type Result struct{ Highlight domain.State }

type Handler struct {
	repo       domain.Repository
	containers domain.Containers
}

var _ cqrs.TypedCommandHandler[Command, Result] = (*Handler)(nil)

func NewHandler(repo domain.Repository, containers domain.Containers) *Handler {
	return &Handler{repo: repo, containers: containers}
}

func (h *Handler) Handle(ctx context.Context, cmd Command) (Result, error) {
	hl, err := domain.Readable(ctx, h.repo, h.containers, cmd.Highlight, cmd.Person)
	if err != nil {
		return Result{}, err
	}
	if err := domain.MayKeepIn(ctx, h.containers, cmd.Person, cmd.Container); err != nil {
		return Result{}, err
	}
	if err := hl.Keep(cmd.Person, cmd.Container, cmd.Shared, time.Now().UTC()); err != nil {
		return Result{}, err
	}
	if err := h.repo.Save(domain.ForAudit(ctx, hl), hl); err != nil {
		return Result{}, err
	}
	return Result{Highlight: hl.State()}, nil
}
