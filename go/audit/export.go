package audit

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
)

const (
	FormatCSV  = "csv"
	FormatJSON = "json"
)

var ErrFormat = errors.New("audit: the format is csv or json")

// NamesOf gives the host's readable name of each actor it knows, by actor.
type NamesOf func(c echo.Context) (map[string]string, error)

// ExportDTO carries the file inside JSON, for clients that read nothing else.
type ExportDTO struct {
	FileName    string `json:"file_name" validate:"required"`
	ContentType string `json:"content_type" validate:"required"`
	Content     string `json:"content" validate:"required"`
	Count       int    `json:"count" validate:"required"`
}

// Export lists every entry the filter keeps, oldest first, and journals the
// export itself.
func (s *Service) Export(ctx context.Context, r Reader, f Filter, format string) ([]Entry, error) {
	if r.Organization == "" || r.Person == "" {
		return nil, ErrForbidden
	}
	if format != FormatCSV && format != FormatJSON {
		return nil, ErrFormat
	}
	f.Organization, f.Limit, f.Before = r.Organization, 0, 0
	entries, err := s.store.List(ctx, f)
	if err != nil {
		return nil, err
	}
	for i, j := 0, len(entries)-1; i < j; i, j = i+1, j-1 {
		entries[i], entries[j] = entries[j], entries[i]
	}
	if _, _, err := s.store.Append(ctx, Entry{
		ID: uuid.NewString(), Organization: r.Organization, Actor: r.Person,
		Action: "audit.exported", Object: "organization/" + r.Organization,
		Detail: map[string]any{"count": float64(len(entries)), "format": format}, At: s.now(),
	}); err != nil {
		return nil, err
	}
	return entries, nil
}

// ExportJournal answers the filtered journal as one CSV or JSON file.
func (s *Service) ExportJournal(readerOf ReaderOf, namesOf NamesOf) echo.HandlerFunc {
	return func(c echo.Context) error {
		reader, err := readerOf(c)
		if err != nil {
			return refusal(err)
		}
		f, err := filterOf(c)
		if err != nil {
			return err
		}
		format := c.QueryParam("format")
		names := map[string]string{}
		if format == FormatCSV {
			if names, err = namesOf(c); err != nil {
				return err
			}
		}
		entries, err := s.Export(c.Request().Context(), reader, f, format)
		if errors.Is(err, ErrFormat) {
			return echo.NewHTTPError(http.StatusBadRequest, "format must be csv or json")
		}
		if err != nil {
			return refusal(err)
		}
		out := ExportDTO{FileName: "journal-" + s.now().UTC().Format(time.DateOnly) + "." + format, Count: len(entries)}
		if format == FormatCSV {
			out.ContentType = "text/csv;charset=utf-8"
			out.Content, err = asCSV(entries, names)
		} else {
			out.ContentType = "application/json"
			out.Content, err = asJSON(entries)
		}
		if err != nil {
			return err
		}
		return c.JSON(http.StatusOK, out)
	}
}

func asJSON(entries []Entry) (string, error) {
	body, err := json.MarshalIndent(dtosOf(entries), "", "  ")
	return string(body), err
}

func asCSV(entries []Entry, names map[string]string) (string, error) {
	var out bytes.Buffer
	w := csv.NewWriter(&out)
	rows := [][]string{{"seq", "at", "actor", "actor_name", "action", "object", "detail", "id", "prev_hash", "hash"}}
	for _, e := range entries {
		detail := ""
		if len(e.Detail) > 0 {
			body, err := json.Marshal(e.Detail)
			if err != nil {
				return "", err
			}
			detail = string(body)
		}
		rows = append(rows, []string{
			strconv.FormatInt(e.Seq, 10), e.At.UTC().Format(time.RFC3339Nano), inert(e.Actor), inert(names[e.Actor]),
			inert(e.Action), inert(e.Object), detail, inert(e.ID), e.PrevHash, e.Hash,
		})
	}
	if err := w.WriteAll(rows); err != nil {
		return "", err
	}
	return out.String(), nil
}

// inert keeps a spreadsheet from running a cell as a formula.
func inert(cell string) string {
	if cell != "" && strings.ContainsRune("=+-@\t\r", rune(cell[0])) {
		return "'" + cell
	}
	return cell
}
