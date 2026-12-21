package highlight

import (
	"time"

	"github.com/lalternative/packages/go/highlight/domain"
)

type QuoteDTO struct {
	Exact  string `json:"exact" validate:"required"`
	Prefix string `json:"prefix,omitempty"`
	Suffix string `json:"suffix,omitempty"`
}

type RectDTO struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

type PlaceDTO struct {
	Page         *int      `json:"page,omitempty"`
	Rects        []RectDTO `json:"rects,omitempty"`
	StartSeconds *float64  `json:"start_seconds,omitempty"`
	EndSeconds   *float64  `json:"end_seconds,omitempty"`
	View         string    `json:"view,omitempty" enums:"sheet"`
}

type HighlightDTO struct {
	ID        string    `json:"id" validate:"required"`
	Author    string    `json:"author" validate:"required"`
	Mine      bool      `json:"mine" validate:"required"`
	Target    string    `json:"target" validate:"required"`
	Quote     QuoteDTO  `json:"quote" validate:"required"`
	Place     PlaceDTO  `json:"place" validate:"required"`
	Color     string    `json:"color" validate:"required"`
	Note      string    `json:"note" validate:"required"`
	Tags      []string  `json:"tags" validate:"required"`
	Container string    `json:"container" validate:"required"`
	Shared    bool      `json:"shared" validate:"required"`
	CreatedAt time.Time `json:"created_at" validate:"required"`
	UpdatedAt time.Time `json:"updated_at" validate:"required"`
}

type HighlightsDTO struct {
	Highlights []HighlightDTO `json:"highlights" validate:"required"`
	Colors     []string       `json:"colors" validate:"required"`
}

type PagesDTO struct {
	Pages  []string `json:"pages" validate:"required"`
	Colors []string `json:"colors" validate:"required"`
}

type MarkRequest struct {
	Target    string   `json:"target" validate:"required"`
	Quote     QuoteDTO `json:"quote" validate:"required"`
	Place     PlaceDTO `json:"place"`
	Color     string   `json:"color"`
	Note      string   `json:"note"`
	Tags      []string `json:"tags"`
	Container string   `json:"container"`
	Shared    bool     `json:"shared"`
}

type AnnotateRequest struct {
	Color *string   `json:"color,omitempty"`
	Note  *string   `json:"note,omitempty"`
	Tags  *[]string `json:"tags,omitempty"`
}

type KeepRequest struct {
	Container string `json:"container"`
	Shared    bool   `json:"shared"`
}

// TargetsRequest names the texts asked about; a web page's address travels
// in the body, never in a logged query string.
type TargetsRequest struct {
	Targets []string `json:"targets" validate:"required"`
}

type ContainerRequest struct {
	Container string `json:"container" validate:"required"`
}

func highlightDTO(s domain.State, person string) HighlightDTO {
	rects := make([]RectDTO, 0, len(s.Place.Rects))
	for _, r := range s.Place.Rects {
		rects = append(rects, RectDTO(r))
	}
	tags := s.Tags
	if tags == nil {
		tags = []string{}
	}
	return HighlightDTO{
		ID: s.ID, Author: s.Author, Mine: s.Author == person, Target: s.Target,
		Quote: QuoteDTO(s.Quote),
		Place: PlaceDTO{Page: s.Place.Page, Rects: rects, StartSeconds: s.Place.StartSeconds, EndSeconds: s.Place.EndSeconds, View: s.Place.View},
		Color: s.Color, Note: s.Note, Tags: tags, Container: s.Container, Shared: s.Shared,
		CreatedAt: s.CreatedAt, UpdatedAt: s.UpdatedAt,
	}
}

func highlightsDTO(all []domain.State, person string) HighlightsDTO {
	out := HighlightsDTO{Highlights: make([]HighlightDTO, 0, len(all)), Colors: domain.Colors}
	for _, s := range all {
		out.Highlights = append(out.Highlights, highlightDTO(s, person))
	}
	return out
}

func (p PlaceDTO) domain() domain.Place {
	var rects []domain.Rect
	for _, r := range p.Rects {
		rects = append(rects, domain.Rect(r))
	}
	return domain.Place{Page: p.Page, Rects: rects, StartSeconds: p.StartSeconds, EndSeconds: p.EndSeconds, View: p.View}
}
