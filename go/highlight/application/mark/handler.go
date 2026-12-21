// Package mark highlights a passage, kept in a container or nowhere.
package mark

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

type Command struct {
	Person  string
	Passage domain.Passage
	Marking domain.Marking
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
	hl, err := domain.Mark(uuid.NewString(), cmd.Person, cmd.Passage, cmd.Marking, time.Now().UTC())
	if err != nil {
		return Result{}, err
	}
	if err := domain.MayKeepIn(ctx, h.containers, cmd.Person, cmd.Marking.Container, hl.State().Target); err != nil {
		return Result{}, err
	}
	if err := h.repo.Save(ctx, hl); err != nil {
		return Result{}, err
	}
	return Result{Highlight: hl.State()}, nil
}
