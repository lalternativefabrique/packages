// Package annotate recolors a highlight, writes its note or sets its tags.
package annotate

import (
	"context"
	"time"

	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

type Command struct {
	Person    string
	Highlight string
	Change    domain.Change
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
	if err := hl.Annotate(cmd.Person, cmd.Change, time.Now().UTC()); err != nil {
		return Result{}, err
	}
	if err := h.repo.Save(ctx, hl); err != nil {
		return Result{}, err
	}
	return Result{Highlight: hl.State()}, nil
}
