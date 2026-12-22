package audit

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/labstack/echo/v4"
)

// ReaderOf says who reads, from the host's own verified session: the
// organization they manage, or ErrForbidden.
type ReaderOf func(c echo.Context) (Reader, error)

type EntryDTO struct {
	ID       string         `json:"id"`
	Seq      int64          `json:"seq"`
	Actor    string         `json:"actor"`
	Action   string         `json:"action"`
	Object   string         `json:"object"`
	Detail   map[string]any `json:"detail,omitempty"`
	At       time.Time      `json:"at"`
	PrevHash string         `json:"prev_hash"`
	Hash     string         `json:"hash"`
}

type JournalDTO struct {
	Entries []EntryDTO `json:"entries"`
	Next    int64      `json:"next,omitempty"`
}

type VerifyDTO struct {
	Verified bool   `json:"verified"`
	BrokenAt string `json:"broken_at,omitempty"`
}

// ReadJournal lists the organization's journal, newest first.
func (s *Service) ReadJournal(readerOf ReaderOf) echo.HandlerFunc {
	return func(c echo.Context) error {
		reader, err := readerOf(c)
		if err != nil {
			return refusal(err)
		}
		f, err := filterOf(c)
		if err != nil {
			return err
		}
		if f.Before, err = intParam(c, "before"); err != nil {
			return err
		}
		limit, err := intParam(c, "limit")
		if err != nil {
			return err
		}
		f.Limit = int(limit)
		page, err := s.Read(c.Request().Context(), reader, f)
		if err != nil {
			return refusal(err)
		}
		return c.JSON(http.StatusOK, JournalDTO{Entries: dtosOf(page.Entries), Next: page.Next})
	}
}

// VerifyJournal walks the organization's chain.
func (s *Service) VerifyJournal(readerOf ReaderOf) echo.HandlerFunc {
	return func(c echo.Context) error {
		reader, err := readerOf(c)
		if err != nil {
			return refusal(err)
		}
		broken, err := s.Verify(c.Request().Context(), reader)
		if err != nil {
			return refusal(err)
		}
		return c.JSON(http.StatusOK, VerifyDTO{Verified: broken == "", BrokenAt: broken})
	}
}

func filterOf(c echo.Context) (Filter, error) {
	f := Filter{Actor: c.QueryParam("actor"), Object: c.QueryParam("object")}
	if actions := c.QueryParam("action"); actions != "" {
		f.Actions = strings.Split(actions, ",")
	}
	var err error
	if f.From, err = timeParam(c, "from"); err != nil {
		return Filter{}, err
	}
	if f.To, err = timeParam(c, "to"); err != nil {
		return Filter{}, err
	}
	return f, nil
}

func dtosOf(entries []Entry) []EntryDTO {
	out := make([]EntryDTO, 0, len(entries))
	for _, e := range entries {
		out = append(out, EntryDTO{e.ID, e.Seq, e.Actor, e.Action, e.Object, e.Detail, e.At, e.PrevHash, e.Hash})
	}
	return out
}

func refusal(err error) error {
	if errors.Is(err, ErrForbidden) {
		return echo.NewHTTPError(http.StatusForbidden, "only an owner or an admin of the organization reads its journal")
	}
	return err
}

func timeParam(c echo.Context, name string) (time.Time, error) {
	raw := c.QueryParam(name)
	if raw == "" {
		return time.Time{}, nil
	}
	t, err := time.Parse(time.RFC3339, raw)
	if err != nil {
		return time.Time{}, echo.NewHTTPError(http.StatusBadRequest, name+" must be an RFC 3339 time")
	}
	return t, nil
}

func intParam(c echo.Context, name string) (int64, error) {
	raw := c.QueryParam(name)
	if raw == "" {
		return 0, nil
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || n < 0 {
		return 0, echo.NewHTTPError(http.StatusBadRequest, name+" must be a positive number")
	}
	return n, nil
}
