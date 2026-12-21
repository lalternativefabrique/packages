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

func (s *Service) RegisterRoutes(g *echo.Group) {
	g.POST("/highlights", s.mark)
	g.POST("/highlights/on", s.on)
	g.POST("/highlights/in", s.in)
	g.GET("/highlights/pages", s.pages)
	g.GET("/highlights/tagged/:tag", s.tagged)
	g.PATCH("/highlights/:highlight", s.annotate)
	g.PUT("/highlights/:highlight/container", s.keep)
	g.DELETE("/highlights/:highlight", s.erase)
}

func (s *Service) who(c echo.Context) (string, error) {
	p := s.person(c)
	if p == "" {
		return "", echo.NewHTTPError(http.StatusUnauthorized, "unauthorized")
	}
	return p, nil
}

// mark godoc
// @Summary  Highlight a passage of a text named by its address, kept in a container or nowhere
// @Tags     highlights
// @Accept   json
// @Produce  json
// @Param    body  body      MarkRequest  true  "the passage"
// @Success  201   {object}  HighlightDTO
// @Failure  422   {object}  map[string]string
// @Router   /highlights [post]
// @ID       markHighlight
func (s *Service) mark(c echo.Context) error {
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

// on godoc
// @Summary  What person sees highlighted on some texts: their own and those the containers they read show them
// @Tags     highlights
// @Accept   json
// @Produce  json
// @Param    body  body      TargetsRequest  true  "the texts, by address"
// @Success  200   {object}  HighlightsDTO
// @Router   /highlights/on [post]
// @ID       listHighlightsOn
func (s *Service) on(c echo.Context) error {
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

// in godoc
// @Summary  The passages kept in a container that person sees
// @Tags     highlights
// @Accept   json
// @Produce  json
// @Param    body  body      ContainerRequest  true  "the container, by address"
// @Success  200   {object}  HighlightsDTO
// @Failure  404   {object}  map[string]string
// @Router   /highlights/in [post]
// @ID       listHighlightsIn
func (s *Service) in(c echo.Context) error {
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

// pages godoc
// @Summary  The web pages carrying a highlight person sees, so a browser asks only about those
// @Tags     highlights
// @Produce  json
// @Success  200  {object}  PagesDTO
// @Router   /highlights/pages [get]
// @ID       listHighlightedPages
func (s *Service) pages(c echo.Context) error {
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

// tagged godoc
// @Summary  Person's own highlights carrying one of their tags
// @Tags     highlights
// @Produce  json
// @Param    tag  path      string  true  "tag id"
// @Success  200  {object}  HighlightsDTO
// @Router   /highlights/tagged/{tag} [get]
// @ID       listTaggedHighlights
func (s *Service) tagged(c echo.Context) error {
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

// annotate godoc
// @Summary  Recolor a highlight of one's own, write its note or set its tags
// @Tags     highlights
// @Accept   json
// @Produce  json
// @Param    highlight  path      string           true  "highlight id"
// @Param    body       body      AnnotateRequest  true  "what changes"
// @Success  200        {object}  HighlightDTO
// @Failure  403        {object}  map[string]string
// @Failure  404        {object}  map[string]string
// @Router   /highlights/{highlight} [patch]
// @ID       annotateHighlight
func (s *Service) annotate(c echo.Context) error {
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

// keep godoc
// @Summary  Keep a highlight of one's own in a container, shared with its readers or not; an empty container takes it out
// @Tags     highlights
// @Accept   json
// @Produce  json
// @Param    highlight  path      string       true  "highlight id"
// @Param    body       body      KeepRequest  true  "where"
// @Success  200        {object}  HighlightDTO
// @Failure  403        {object}  map[string]string
// @Failure  404        {object}  map[string]string
// @Router   /highlights/{highlight}/container [put]
// @ID       keepHighlight
func (s *Service) keep(c echo.Context) error {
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

// erase godoc
// @Summary  Erase a highlight of one's own
// @Tags     highlights
// @Param    highlight  path  string  true  "highlight id"
// @Success  204
// @Failure  403  {object}  map[string]string
// @Failure  404  {object}  map[string]string
// @Router   /highlights/{highlight} [delete]
// @ID       eraseHighlight
func (s *Service) erase(c echo.Context) error {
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
		"target": domain.ErrTarget, "container": domain.ErrContainer, "quote": domain.ErrQuote, "color": domain.ErrColor,
		"note": domain.ErrNote, "tags": domain.ErrTags, "place": domain.ErrPlace,
	} {
		if errors.Is(err, e) {
			return echo.NewHTTPError(http.StatusUnprocessableEntity, code)
		}
	}
	return echo.NewHTTPError(http.StatusInternalServerError, "unavailable")
}
