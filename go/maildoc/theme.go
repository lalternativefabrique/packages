package maildoc

import (
	"cmp"
	"errors"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

var ErrBadTheme = errors.New("the theme is not valid")

type Titles string

const (
	Sans  Titles = "sans"
	Serif Titles = "serif"
)

type Tone string

const (
	Formal   Tone = "vous"
	Familiar Tone = "tu"
)

// Layout is how the opening of a mail is drawn.
type Layout string

const (
	Band   Layout = "band"
	Letter Layout = "letter"
	Card   Layout = "card"
	Poster Layout = "poster"
	Rule   Layout = "rule"
)

type Corners string

const (
	Soft   Corners = "soft"
	Square Corners = "square"
	Round  Corners = "round"
)

// Signature is what stands for the sender at the top of a mail.
type Signature string

const (
	LogoAndName Signature = "both"
	LogoOnly    Signature = "logo"
	NameOnly    Signature = "name"
)

const (
	maxGlows  = 3
	maxFooter = 300
)

// Brand is what is known of a sender's look; empty where nothing is. Icon,
// Logos, Dark, Field (a gradient), Glows and Titles are as its site shows them.
type Brand struct {
	Name   string
	Domain string
	Logo   string
	Color  string
	Icon   string
	Logos  []string
	Dark   string
	Field  []string
	Glows  []string
	Titles string
}

// Theme is what every mail of a sender shares. Frame surrounds the header, up
// to FrameEnd when it is a gradient; Glows are halos over the header. Each is
// left out when empty, and an empty Layout, Corners or Signature is the first
// of its kind.
type Theme struct {
	Name     string   `json:"name"`
	Site     string   `json:"site"`
	Logo     string   `json:"logo"`
	Button   string   `json:"button"`
	Header   string   `json:"header"`
	Frame    string   `json:"frame"`
	FrameEnd string   `json:"frame_end,omitempty"`
	Glows    []string `json:"glows,omitempty"`
	Titles   Titles   `json:"titles"`
	Tone     Tone     `json:"tone"`

	Layout    Layout    `json:"layout,omitempty"`
	Corners   Corners   `json:"corners,omitempty"`
	Signature Signature `json:"signature,omitempty"`
	Footer    string    `json:"footer,omitempty"`
	// Font is a CSS font list tried before the default sans one.
	Font string `json:"font,omitempty"`
}

const (
	plainButton = "#1b1a22"
	plainHeader = "#131217"
)

// DefaultTheme is a sender's theme until someone sets one: what its brand
// says, and a plain look for the rest. A color too light to
// hold the header's white title only colors the buttons.
func DefaultTheme(b Brand, fallbackName, fallbackSite string) Theme {
	t := Theme{Name: fallbackName, Site: fallbackSite, Button: plainButton, Header: plainHeader, Titles: Sans, Tone: Formal}
	for _, take := range []func(*Theme){
		func(t *Theme) { t.Name = b.Name },
		func(t *Theme) { t.Site = "https://" + strings.TrimPrefix(strings.TrimSpace(b.Domain), "https://") },
		func(t *Theme) { t.Logo = mailImage(b.Icon) },
		func(t *Theme) {
			if logo := mailImage(b.Logo); logo != "" {
				t.Logo = logo
			}
		},
		func(t *Theme) { t.Titles = Titles(b.Titles) },
		func(t *Theme) {
			if len(b.Field) > 0 {
				t.Frame, t.FrameEnd = b.Field[0], b.Field[len(b.Field)-1]
			}
		},
		func(t *Theme) {
			if t.Frame == "" {
				t.Glows = b.Glows
			}
		},
		func(t *Theme) { t.Button = b.Color },
		func(t *Theme) {
			for _, c := range []string{b.Color, b.Dark} {
				if c = strings.ToLower(strings.TrimSpace(c)); color.MatchString(c) && InkOn(c) == "#ffffff" {
					t.Header = c
				}
			}
		},
	} {
		next := t
		take(&next)
		if valid, err := ValidTheme(next); err == nil {
			t = valid
		}
	}
	return t
}

// mailImage drops an SVG or an .ico, which mail readers do not show.
func mailImage(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	if file := strings.ToLower(u.Path); strings.HasSuffix(file, ".svg") || strings.HasSuffix(file, ".ico") {
		return ""
	}
	return u.String()
}

var (
	color    = regexp.MustCompile(`^#[0-9a-f]{6}$`)
	fontList = regexp.MustCompile(`^[a-zA-Z0-9 ,'_-]{1,200}$`)
)

func ValidTheme(t Theme) (Theme, error) {
	t.Name, t.Site, t.Logo = strings.TrimSpace(t.Name), strings.TrimSpace(t.Site), strings.TrimSpace(t.Logo)
	t.Button, t.Header, t.Frame = strings.ToLower(t.Button), strings.ToLower(t.Header), strings.ToLower(t.Frame)
	t.FrameEnd = strings.ToLower(t.FrameEnd)
	if t.Frame == "" || t.FrameEnd == t.Frame {
		t.FrameEnd = ""
	}
	t.Footer = strings.TrimSpace(t.Footer)
	t.Font = strings.Trim(strings.ReplaceAll(t.Font, `"`, `'`), " ,")
	t.Layout, t.Corners, t.Signature = cmp.Or(t.Layout, Band), cmp.Or(t.Corners, Soft), cmp.Or(t.Signature, LogoAndName)
	var glows []string
	for _, g := range t.Glows {
		glows = append(glows, strings.ToLower(g))
	}
	t.Glows = glows
	ok := len(t.Glows) <= maxGlows && !slices.ContainsFunc(t.Glows, func(g string) bool { return !color.MatchString(g) }) &&
		(t.FrameEnd == "" || color.MatchString(t.FrameEnd)) && t.Name != "" && utf8.RuneCountInString(t.Name) <= 80 &&
		color.MatchString(t.Button) && color.MatchString(t.Header) && (t.Frame == "" || color.MatchString(t.Frame)) &&
		(t.Titles == Sans || t.Titles == Serif) && (t.Tone == Formal || t.Tone == Familiar) &&
		slices.Contains([]Layout{Band, Letter, Card, Poster, Rule}, t.Layout) &&
		slices.Contains([]Corners{Soft, Square, Round}, t.Corners) &&
		slices.Contains([]Signature{LogoAndName, LogoOnly, NameOnly}, t.Signature) && utf8.RuneCountInString(t.Footer) <= maxFooter &&
		(t.Font == "" || fontList.MatchString(t.Font)) &&
		(t.Site == "" || secure(t.Site) == nil) && (t.Logo == "" || secure(t.Logo) == nil)
	if !ok {
		return Theme{}, ErrBadTheme
	}
	return t, nil
}

// InkOn is the text color that reads best on a background.
func InkOn(background string) string {
	n, _ := strconv.ParseUint(strings.TrimPrefix(background, "#"), 16, 32)
	luminance := 0.2126*float64(n>>16&255) + 0.7152*float64(n>>8&255) + 0.0722*float64(n&255)
	if luminance > 140 {
		return "#1b1a22"
	}
	return "#ffffff"
}
