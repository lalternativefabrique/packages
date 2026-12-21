// Package domain is a passage a person marks in what they read or write, to
// find it again: on a web page, a PDF, a mail, a note or a sheet, found
// again by its words. A highlight follows the container it is kept in and
// adds no permission of its own (ADR 0073).
package domain

import (
	"errors"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/lalternativefabrique/eventkit/pkg/ddd"
)

const Aggregate = "highlight"

var (
	ErrNotFound  = errors.New("highlight not found")
	ErrConflict  = errors.New("the highlight changed meanwhile")
	ErrForbidden = errors.New("only its author changes a highlight")
	ErrTarget    = errors.New("a highlight marks an object named by its address")
	ErrContainer = errors.New("a highlight is kept in a container the person may read")
	ErrNotHeld   = errors.New("a highlight is kept in a container that holds what it marks")
	ErrQuote     = errors.New("a highlight holds 1 to 5000 characters of what it marks")
	ErrColor     = errors.New("unknown highlight color")
	ErrNote      = errors.New("a highlight's note holds at most 2000 characters")
	ErrTags      = errors.New("a highlight carries at most 20 tags")
	ErrPlace     = errors.New("a highlight's place is a page from 1 with its areas, a time span, or a view")
)

// Colors are the marker colors, the first one by default.
var Colors = []string{"yellow", "green", "blue", "pink", "orange"}

// Views a sheet's highlight may sit in: the sheet itself, beside its page.
var SheetViews = []string{"sheet"}

const (
	maxQuote   = 5000
	maxContext = 200
	maxNote    = 2000
	maxTags    = 20
	maxAddress = 2048
	maxRects   = 200
	webPage    = "web:page/"
)

// Quote finds the passage again in its target, the way the W3C text quote
// selector does: the words, with a little of what comes before and after.
type Quote struct {
	Exact  string `json:"exact"`
	Prefix string `json:"prefix,omitempty"`
	Suffix string `json:"suffix,omitempty"`
}

// Rect is an area of a page, in fractions of its width and height.
type Rect struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

// Place narrows where the quote sits: a page of a PDF and its areas, a span
// of a recording, or the sheet rather than its page.
type Place struct {
	Page         *int     `json:"page,omitempty"`
	Rects        []Rect   `json:"rects,omitempty"`
	StartSeconds *float64 `json:"start_seconds,omitempty"`
	EndSeconds   *float64 `json:"end_seconds,omitempty"`
	View         string   `json:"view,omitempty"`
}

type State struct {
	ID        string
	Author    string
	Target    string
	Quote     Quote
	Place     Place
	Color     string
	Note      string
	Tags      []string
	Container string
	Shared    bool
	CreatedAt time.Time
	UpdatedAt time.Time
}

type Highlight struct {
	ddd.BaseAggregateRoot[string]
	s State
}

var _ ddd.AggregateRoot[string] = (*Highlight)(nil)

func Rehydrate(s State, version int) *Highlight {
	h := &Highlight{s: s}
	h.Init(s.ID, Aggregate, ddd.SystemClock{})
	h.RestoreVersion(version)
	return h
}

func (h *Highlight) State() State { return h.s }

// Passage is what a person marks: the target, its words, where they sit.
type Passage struct {
	Target string
	Quote  Quote
	Place  Place
}

// Marking is how the passage is marked and where it is kept; an empty
// container keeps it nowhere.
type Marking struct {
	Color     string
	Note      string
	Tags      []string
	Container string
	Shared    bool
}

// Mark highlights a passage for author.
func Mark(id, author string, p Passage, m Marking, now time.Time) (*Highlight, error) {
	target, err := cleanTarget(p.Target)
	if err != nil {
		return nil, err
	}
	quote, err := cleanQuote(p.Quote)
	if err != nil {
		return nil, err
	}
	if err := checkPlace(p.Place); err != nil {
		return nil, err
	}
	color, err := pick(m.Color)
	if err != nil {
		return nil, err
	}
	note, err := cleanNote(m.Note)
	if err != nil {
		return nil, err
	}
	tags, err := cleanTags(m.Tags)
	if err != nil {
		return nil, err
	}
	container, err := cleanContainer(m.Container)
	if err != nil {
		return nil, err
	}
	h := Rehydrate(State{ID: id, Quote: quote, Place: p.Place, Color: color, Note: note, Tags: tags}, 0)
	return h, h.raise(Made{Author: author, Target: target, Container: container, Shared: m.Shared && container != "", At: now})
}

// Change is what an author may change of a highlight; nil leaves a field as is.
type Change struct {
	Color *string
	Note  *string
	Tags  *[]string
}

func (h *Highlight) Annotate(by string, c Change, now time.Time) error {
	if by != h.s.Author {
		return ErrForbidden
	}
	color, note, tags := h.s.Color, h.s.Note, h.s.Tags
	var err error
	if c.Color != nil {
		if color, err = pick(*c.Color); err != nil {
			return err
		}
	}
	if c.Note != nil {
		if note, err = cleanNote(*c.Note); err != nil {
			return err
		}
	}
	if c.Tags != nil {
		if tags, err = cleanTags(*c.Tags); err != nil {
			return err
		}
	}
	return h.annotated(color, note, tags, now)
}

// Keep puts the highlight in container, shared with its members or not; an
// empty container takes it out of any.
func (h *Highlight) Keep(by, container string, shared bool, now time.Time) error {
	if by != h.s.Author {
		return ErrForbidden
	}
	container, err := cleanContainer(container)
	if err != nil {
		return err
	}
	shared = shared && container != ""
	if container == h.s.Container && shared == h.s.Shared {
		return nil
	}
	if container == "" {
		return h.raise(Unkept{Target: h.s.Target, Container: h.s.Container, Author: h.s.Author, WasShared: h.s.Shared, At: now})
	}
	return h.raise(Kept{Target: h.s.Target, Container: container, From: h.s.Container, Author: h.s.Author, Shared: shared, WasShared: h.s.Shared, At: now})
}

func (h *Highlight) Erase(by string, now time.Time) error {
	if by != h.s.Author {
		return ErrForbidden
	}
	return h.raise(Erased{Target: h.s.Target, Container: h.s.Container, Author: h.s.Author, WasShared: h.s.Shared, At: now})
}

// Untag drops tag from the highlight, as when the person deleted it.
func (h *Highlight) Untag(tag string, now time.Time) error {
	if !slices.Contains(h.s.Tags, tag) {
		return nil
	}
	tags := slices.DeleteFunc(slices.Clone(h.s.Tags), func(t string) bool { return t == tag })
	return h.annotated(h.s.Color, h.s.Note, tags, now)
}

// Retag gives the highlight into in place of from, as when from was merged into it.
func (h *Highlight) Retag(from, into string, now time.Time) error {
	if !slices.Contains(h.s.Tags, from) {
		return nil
	}
	tags := make([]string, 0, len(h.s.Tags))
	for _, t := range h.s.Tags {
		if t == from {
			t = into
		}
		if !slices.Contains(tags, t) {
			tags = append(tags, t)
		}
	}
	return h.annotated(h.s.Color, h.s.Note, tags, now)
}

// IsWebPage tells whether target names a page of the web.
func IsWebPage(target string) bool { return strings.HasPrefix(target, webPage) }

// WebPage is the address of the web page url shows: its PageRef as one
// escaped path segment, as every address path is (ADR 0062 of Nakr).
func WebPage(raw string) string { return webPage + url.PathEscape(PageRef(raw)) }

// PageOf is the PageRef a web page address names.
func PageOf(target string) string {
	ref, _ := url.PathUnescape(strings.TrimPrefix(target, webPage))
	return ref
}

// webPageOf reads the page after "web:page/", sent either as one escaped
// segment or as the URL itself.
func webPageOf(target string) string {
	rest := strings.TrimPrefix(target, webPage)
	if strings.Contains(rest, "://") {
		return rest
	}
	ref, err := url.PathUnescape(rest)
	if err != nil {
		return rest
	}
	return ref
}

// PageRef is the page a web address shows: the same page whatever its
// fragment points at or which share brought the reader there. Studio applies
// the same rule, both checked against testdata/page_refs.json.
func PageRef(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return strings.TrimSpace(raw)
	}
	u.Fragment, u.RawFragment = "", ""
	u.Host = strings.ToLower(u.Host)
	kept := []string{}
	for _, pair := range strings.Split(u.RawQuery, "&") {
		key, _, _ := strings.Cut(pair, "=")
		if pair != "" && !tracker(strings.ToLower(key)) {
			kept = append(kept, pair)
		}
	}
	u.RawQuery = strings.Join(kept, "&")
	u.ForceQuery = false
	return u.String()
}

func tracker(key string) bool {
	return strings.HasPrefix(key, "utm_") || key == "fbclid" || key == "gclid"
}

// cleanTarget accepts any address "<product>:<kind>/<path>"; a web page is
// kept as its PageRef, which must be an http(s) address.
func cleanTarget(target string) (string, error) {
	target = strings.TrimSpace(target)
	if IsWebPage(target) {
		ref := PageRef(webPageOf(target))
		u, err := url.Parse(ref)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
			return "", ErrTarget
		}
		target = WebPage(ref)
	}
	if !address(target) {
		return "", ErrTarget
	}
	return target, nil
}

func cleanContainer(container string) (string, error) {
	container = strings.TrimSpace(container)
	if container == "" {
		return "", nil
	}
	if IsWebPage(container) || !address(container) {
		return "", ErrContainer
	}
	return container, nil
}

func address(a string) bool {
	head, rest, ok := strings.Cut(a, "/")
	product, kind, colon := strings.Cut(head, ":")
	return ok && colon && product != "" && kind != "" && rest != "" && len(a) <= maxAddress && !strings.ContainsAny(head, " \t\n")
}

func cleanQuote(q Quote) (Quote, error) {
	q.Exact = strings.TrimSpace(q.Exact)
	n := utf8.RuneCountInString(q.Exact)
	if n == 0 || n > maxQuote {
		return Quote{}, ErrQuote
	}
	q.Prefix = lastRunes(q.Prefix, maxContext)
	q.Suffix = firstRunes(q.Suffix, maxContext)
	return q, nil
}

func checkPlace(p Place) error {
	if p.Page != nil && *p.Page < 1 {
		return ErrPlace
	}
	if len(p.Rects) > 0 && p.Page == nil || len(p.Rects) > maxRects {
		return ErrPlace
	}
	for _, r := range p.Rects {
		if r.X < 0 || r.Y < 0 || r.W <= 0 || r.H <= 0 || r.X+r.W > 1.0001 || r.Y+r.H > 1.0001 {
			return ErrPlace
		}
	}
	if p.StartSeconds != nil && *p.StartSeconds < 0 {
		return ErrPlace
	}
	if p.StartSeconds != nil && p.EndSeconds != nil && *p.EndSeconds < *p.StartSeconds {
		return ErrPlace
	}
	if p.View != "" && !slices.Contains(SheetViews, p.View) {
		return ErrPlace
	}
	return nil
}

func pick(color string) (string, error) {
	if color == "" {
		return Colors[0], nil
	}
	if !slices.Contains(Colors, color) {
		return "", ErrColor
	}
	return color, nil
}

func cleanNote(note string) (string, error) {
	note = strings.TrimSpace(note)
	if utf8.RuneCountInString(note) > maxNote {
		return "", ErrNote
	}
	return note, nil
}

func cleanTags(tags []string) ([]string, error) {
	out := []string{}
	for _, t := range tags {
		t = strings.TrimSpace(t)
		if t != "" && !slices.Contains(out, t) {
			out = append(out, t)
		}
	}
	if len(out) > maxTags {
		return nil, ErrTags
	}
	return out, nil
}

func firstRunes(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		r = r[:n]
	}
	return string(r)
}

func lastRunes(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		r = r[len(r)-n:]
	}
	return string(r)
}

// annotated changes what stays inside the context; its event says only when.
func (h *Highlight) annotated(color, note string, tags []string, now time.Time) error {
	if color == h.s.Color && note == h.s.Note && slices.Equal(tags, h.s.Tags) {
		return nil
	}
	h.s.Color, h.s.Note, h.s.Tags = color, note, tags
	return h.raise(Annotated{At: now})
}

func (h *Highlight) raise(e ddd.EventPayload) error {
	return ddd.Raise[string, *Highlight](h, &h.BaseAggregateRoot, e, h.Apply)
}

func (h *Highlight) Apply(env ddd.EventEnvelope[string]) error {
	switch e := env.Payload.(type) {
	case Made:
		h.s.ID, h.s.Author, h.s.Target, h.s.Container, h.s.Shared = h.ID(), e.Author, e.Target, e.Container, e.Shared
		h.s.CreatedAt, h.s.UpdatedAt = e.At, e.At
	case Annotated:
		h.s.UpdatedAt = e.At
	case Kept:
		h.s.Container, h.s.Shared, h.s.UpdatedAt = e.Container, e.Shared, e.At
	case Unkept:
		h.s.Container, h.s.Shared, h.s.UpdatedAt = "", false, e.At
	case Erased:
		h.s.UpdatedAt = e.At
	}
	return nil
}

// Normalize names target the way a highlight keeps it, so a page asked for
// by any of its URLs finds its highlights.
func Normalize(target string) string {
	target = strings.TrimSpace(target)
	if IsWebPage(target) {
		return WebPage(webPageOf(target))
	}
	return target
}
