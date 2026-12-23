// Package highlight is a passage a person marks in what they read or write,
// to find it again everywhere (ADR 0073 of Nakr). A host server mounts it:
// it says who calls and what it knows of the containers highlights are kept
// in; the package adds no permission of its own.
package highlight

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/labstack/echo/v4"
	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/application/annotate"
	"github.com/lalternative/packages/go/highlight/application/erase"
	"github.com/lalternative/packages/go/highlight/application/highlighted_pages"
	"github.com/lalternative/packages/go/highlight/application/in_container"
	"github.com/lalternative/packages/go/highlight/application/keep"
	"github.com/lalternative/packages/go/highlight/application/mark"
	"github.com/lalternative/packages/go/highlight/application/on_targets"
	"github.com/lalternative/packages/go/highlight/application/retag"
	"github.com/lalternative/packages/go/highlight/application/tag_uses"
	"github.com/lalternative/packages/go/highlight/application/tagged"
	"github.com/lalternative/packages/go/highlight/application/visible"
	"github.com/lalternative/packages/go/highlight/domain"
	"github.com/lalternative/packages/go/highlight/infrastructure"
)

type (
	Containers = domain.Containers
	State      = domain.State
	Passage    = domain.Passage
	Marking    = domain.Marking
	Quote      = domain.Quote
	Place      = domain.Place
	Rect       = domain.Rect
	Made       = domain.Made
	Kept       = domain.Kept
	Unkept     = domain.Unkept
	Erased     = domain.Erased
)

// PersonOf names who calls, as the host's own middleware verified them; ""
// when no one is signed in.
type PersonOf func(c echo.Context) string

type Service struct {
	commands *cqrs.CommandRouter
	queries  *cqrs.QueryRouter
	views    domain.Views
	person   PersonOf
}

// WebPage is the address of the web page url shows; PageOf reads it back.
func WebPage(url string) string { return domain.WebPage(url) }

func PageOf(target string) string { return domain.PageOf(target) }

// Start keeps highlights in the host's Postgres database, whose migrations
// carry migrations/ of this package, beside an eventkit outbox table. Events
// leave on subjects under topicPrefix, which the host chooses.
func Start(pool *pgxpool.Pool, topicPrefix string, containers Containers, person PersonOf) (*Service, error) {
	repo, err := infrastructure.NewPostgres(pool, topicPrefix)
	if err != nil {
		return nil, err
	}
	return New(repo, repo, containers, person), nil
}

// StartIn is Start with the highlights kept in table of the host's database,
// for a server that keeps its own apart, as a newsroom keeps its
// investigations' highlights in its own schema.
func StartIn(pool *pgxpool.Pool, table, topicPrefix string, containers Containers, person PersonOf) (*Service, error) {
	repo, err := infrastructure.NewPostgresIn(pool, table, topicPrefix)
	if err != nil {
		return nil, err
	}
	return New(repo, repo, containers, person), nil
}

func New(repo domain.Repository, views domain.Views, containers Containers, person PersonOf) *Service {
	commands, queries := cqrs.NewCommandRouter(), cqrs.NewQueryRouter()
	cqrs.RegisterCommandHandler[mark.Command, mark.Result](commands, mark.NewHandler(repo, containers))
	cqrs.RegisterCommandHandler[annotate.Command, annotate.Result](commands, annotate.NewHandler(repo, containers))
	cqrs.RegisterCommandHandler[keep.Command, keep.Result](commands, keep.NewHandler(repo, containers))
	cqrs.RegisterCommandHandler[erase.Command, erase.Result](commands, erase.NewHandler(repo, containers))
	cqrs.RegisterCommandHandler[retag.Command, retag.Result](commands, retag.NewHandler(repo, views))
	cqrs.RegisterQueryHandler[on_targets.Query, on_targets.Result](queries, on_targets.NewHandler(views, containers))
	cqrs.RegisterQueryHandler[in_container.Query, in_container.Result](queries, in_container.NewHandler(views, containers))
	cqrs.RegisterQueryHandler[highlighted_pages.Query, highlighted_pages.Result](queries, highlighted_pages.NewHandler(views, containers))
	cqrs.RegisterQueryHandler[tagged.Query, tagged.Result](queries, tagged.NewHandler(views))
	cqrs.RegisterQueryHandler[tag_uses.Query, tag_uses.Result](queries, tag_uses.NewHandler(views))
	cqrs.RegisterQueryHandler[visible.Query, visible.Result](queries, visible.NewHandler(repo, containers))
	return &Service{commands: commands, queries: queries, views: views, person: person}
}

// TagUses is how many of the person's highlights carry each of their tags,
// by tag id.
func (s *Service) TagUses(ctx context.Context, person string) (map[string]int, error) {
	res, err := cqrs.Ask[tag_uses.Query, tag_uses.Result](ctx, s.queries, tag_uses.Query{Person: person})
	return res.Uses, err
}

// TagDeleted drops a person's deleted tag from their highlights.
func (s *Service) TagDeleted(ctx context.Context, person, tag string) error {
	_, err := cqrs.Execute[retag.Command, retag.Result](ctx, s.commands, retag.Command{Person: person, Tag: tag})
	return err
}

// TagMerged gives a person's highlights tag into in place of tag from.
func (s *Service) TagMerged(ctx context.Context, person, from, into string) error {
	_, err := cqrs.Execute[retag.Command, retag.Result](ctx, s.commands, retag.Command{Person: person, Tag: from, Into: into})
	return err
}

// On is what person sees highlighted on targets, for a host composing views
// such as the passages of linked texts.
func (s *Service) On(ctx context.Context, person string, targets []string) ([]State, error) {
	res, err := cqrs.Ask[on_targets.Query, on_targets.Result](ctx, s.queries, on_targets.Query{Person: person, Targets: targets})
	return res.Highlights, err
}

// FindForAccess is the highlights among ids whoever may see them, for the
// host's access service and its graph, which decide who reads them. It is
// never served over HTTP; a person's reads go through Visible.
func (s *Service) FindForAccess(ctx context.Context, ids []string) ([]State, error) {
	return s.views.Find(ctx, ids)
}

// Visible tells which of the highlights ids person sees, for the host's
// access service and the links it shows; an unknown id is not seen.
func (s *Service) Visible(ctx context.Context, person string, ids []string) (map[string]bool, error) {
	res, err := cqrs.Ask[visible.Query, visible.Result](ctx, s.queries, visible.Query{Person: person, IDs: ids})
	return res.Visible, err
}
