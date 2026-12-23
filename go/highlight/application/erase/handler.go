// Package erase removes a highlight.
package erase

import (
	"context"
	"time"

	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

type Command struct {
	Person    string
	Highlight string
}

type Result struct{}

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
	if err := hl.Erase(cmd.Person, time.Now().UTC()); err != nil {
		return Result{}, err
	}
	audited, err := domain.ForAudit(ctx, hl, h.containers, cmd.Person)
	if err != nil {
		return Result{}, err
	}
	return Result{}, h.repo.Delete(audited, hl)
}
