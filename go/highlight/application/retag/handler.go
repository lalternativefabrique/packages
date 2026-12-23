// Package retag follows a person's tag when it is deleted or merged into
// another: their highlights drop it, or carry the one it was merged into.
package retag

import (
	"context"
	"time"

	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/domain"
)

// Command drops Tag from Person's highlights, or replaces it by Into when set.
type Command struct {
	Person string
	Tag    string
	Into   string
}

type Result struct{ Changed int }

type Handler struct {
	repo  domain.Repository
	views domain.Views
}

var _ cqrs.TypedCommandHandler[Command, Result] = (*Handler)(nil)

func NewHandler(repo domain.Repository, views domain.Views) *Handler {
	return &Handler{repo: repo, views: views}
}

func (h *Handler) Handle(ctx context.Context, cmd Command) (Result, error) {
	if cmd.Person == "" || cmd.Tag == "" {
		return Result{}, nil
	}
	tagged, err := h.views.List(ctx, domain.Filter{Author: cmd.Person, Tag: cmd.Tag})
	if err != nil {
		return Result{}, err
	}
	now := time.Now().UTC()
	changed := 0
	for _, s := range tagged {
		if s.Author != cmd.Person {
			continue
		}
		hl, err := h.repo.Load(ctx, s.ID)
		if err != nil {
			return Result{Changed: changed}, err
		}
		if cmd.Into == "" {
			err = hl.Untag(cmd.Tag, now)
		} else {
			err = hl.Retag(cmd.Tag, cmd.Into, now)
		}
		if err != nil {
			return Result{Changed: changed}, err
		}
		if err := h.repo.Save(ctx, hl); err != nil {
			return Result{Changed: changed}, err
		}
		changed++
	}
	return Result{Changed: changed}, nil
}
