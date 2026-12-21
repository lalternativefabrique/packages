package highlight

import (
	"errors"
	"net/http"

	"github.com/labstack/echo/v4"
	"github.com/lalternativefabrique/eventkit/pkg/cqrs"

	"github.com/lalternative/packages/go/highlight/application/annotate"
	"github.com/lalternative/packages/go/highlight/application/erase"
	"github.com/lalternative/packages/go/highlight/application/highlighted_pages"
	"github.com/lalternative/packages/go/highlight/application/in_container"
	"github.com/lalternative/packages/go/highlight/application/keep"
	"github.com/lalternative/packages/go/highlight/application/mark"
	"github.com/lalternative/packages/go/highlight/application/on_targets"
	"github.com/lalternative/packages/go/highlight/application/tagged"
	"github.com/lalternative/packages/go/highlight/domain"
)

// RegisterRoutes mounts the handlers as they are; a host that documents its
// API wraps the exported handlers with its own annotations instead.
func (s *Service) RegisterRoutes(g *echo.Group) {
	g.POST("/highlights", s.MarkHighlight)
	g.POST("/highlights/on", s.ListHighlightsOn)
	g.POST("/highlights/in", s.ListHighlightsIn)
	g.GET("/highlights/pages", s.ListHighlightedPages)
	g.GET("/highlights/tagged/:tag", s.ListTaggedHighlights)
	g.PATCH("/highlights/:highlight", s.AnnotateHighlight)
	g.PUT("/highlights/:highlight/container", s.KeepHighlight)
	g.DELETE("/highlights/:highlight", s.EraseHighlight)
}

func (s *Service) who(c echo.Context) (string, error) {
	p := s.person(c)
	if p == "" {
		return "", echo.NewHTTPError(http.StatusUnauthorized, "unauthorized")
	}
	return p, nil
}

func (s *Service) MarkHighlight(c echo.Context) error {
	who, err := s.who(c)
	if err != nil {
		return err
	}
	var req MarkRequest
	if err := c.Bind(&req); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "body")
	}
	res, err := cqrs.Execute[mark.Command, mark.Result](c.Request().Context(), s.commands, mark.Command{
		Person:  who,
		Passage: domain.Passage{Target: req.Target, Quote: domain.Quote(req.Quote), Place: req.Place.domain()},
		Marking: domain.Marking{Color: req.Color, Note: req.Note, Tags: req.Tags, Container: req.Container, Shared: req.Shared},
	})
	if err != nil {
		return fail(err)
	}
	return c.JSON(http.StatusCreated, highlightDTO(res.Highlight, who))
}

func (s *Service) ListHighlightsOn(c echo.Context) error {
	who, err := s.who(c)
	if err != nil {
		return err
	}
	var req TargetsRequest
	if err := c.Bind(&req); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "body")
	}
	res, err := cqrs.Ask[on_targets.Query, on_targets.Result](c.Request().Context(), s.queries, on_targets.Query{Person: who, Targets: req.Targets})
	if err != nil {
		return fail(err)
	}
	return c.JSON(http.StatusOK, highlightsDTO(res.Highlights, who))
}

func (s *Service) ListHighlightsIn(c echo.Context) error {
	who, err := s.who(c)
	if err != nil {
		return err
	}
	var req ContainerRequest
	if err := c.Bind(&req); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "body")
	}
	res, err := cqrs.Ask[in_container.Query, in_container.Result](c.Request().Context(), s.queries, in_container.Query{Person: who, Container: req.Container})
	if err != nil {
		return fail(err)
	}
	return c.JSON(http.StatusOK, highlightsDTO(res.Highlights, who))
}

func (s *Service) ListHighlightedPages(c echo.Context) error {
	who, err := s.who(c)
	if err != nil {
		return err
	}
	res, err := cqrs.Ask[highlighted_pages.Query, highlighted_pages.Result](c.Request().Context(), s.queries, highlighted_pages.Query{Person: who})
	if err != nil {
		return fail(err)
	}
	return c.JSON(http.StatusOK, PagesDTO{Pages: res.Pages, Colors: domain.Colors})
}

func (s *Service) ListTaggedHighlights(c echo.Context) error {
	who, err := s.who(c)
	if err != nil {
		return err
	}
	res, err := cqrs.Ask[tagged.Query, tagged.Result](c.Request().Context(), s.queries, tagged.Query{Person: who, Tag: c.Param("tag")})
	if err != nil {
		return fail(err)
	}
	return c.JSON(http.StatusOK, highlightsDTO(res.Highlights, who))
}

func (s *Service) AnnotateHighlight(c echo.Context) error {
	who, err := s.who(c)
	if err != nil {
		return err
	}
	var req AnnotateRequest
	if err := c.Bind(&req); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "body")
	}
	res, err := cqrs.Execute[annotate.Command, annotate.Result](c.Request().Context(), s.commands, annotate.Command{
		Person: who, Highlight: c.Param("highlight"), Change: domain.Change{Color: req.Color, Note: req.Note, Tags: req.Tags},
	})
	if err != nil {
		return fail(err)
	}
	return c.JSON(http.StatusOK, highlightDTO(res.Highlight, who))
}

func (s *Service) KeepHighlight(c echo.Context) error {
	who, err := s.who(c)
	if err != nil {
		return err
	}
	var req KeepRequest
	if err := c.Bind(&req); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "body")
	}
	res, err := cqrs.Execute[keep.Command, keep.Result](c.Request().Context(), s.commands, keep.Command{
		Person: who, Highlight: c.Param("highlight"), Container: req.Container, Shared: req.Shared,
	})
	if err != nil {
		return fail(err)
	}
	return c.JSON(http.StatusOK, highlightDTO(res.Highlight, who))
}

func (s *Service) EraseHighlight(c echo.Context) error {
	who, err := s.who(c)
	if err != nil {
		return err
	}
	_, err = cqrs.Execute[erase.Command, erase.Result](c.Request().Context(), s.commands, erase.Command{Person: who, Highlight: c.Param("highlight")})
	if err != nil {
		return fail(err)
	}
	return c.NoContent(http.StatusNoContent)
}

func fail(err error) error {
	switch {
	case errors.Is(err, domain.ErrNotFound):
		return echo.NewHTTPError(http.StatusNotFound, "not_found")
	case errors.Is(err, domain.ErrForbidden):
		return echo.NewHTTPError(http.StatusForbidden, "forbidden")
	case errors.Is(err, domain.ErrConflict):
		return echo.NewHTTPError(http.StatusConflict, "conflict")
	}
	for code, e := range map[string]error{
		"target": domain.ErrTarget, "container": domain.ErrContainer, "held": domain.ErrNotHeld, "quote": domain.ErrQuote, "color": domain.ErrColor,
		"note": domain.ErrNote, "tags": domain.ErrTags, "place": domain.ErrPlace,
	} {
		if errors.Is(err, e) {
			return echo.NewHTTPError(http.StatusUnprocessableEntity, code)
		}
	}
	return echo.NewHTTPError(http.StatusInternalServerError, "unavailable")
}
