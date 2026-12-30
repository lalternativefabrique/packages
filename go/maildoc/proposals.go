package maildoc

import (
	"reflect"
	"slices"
	"strconv"
	"strings"
)

type Style string

const (
	StyleSite   Style = "site"
	StyleSober  Style = "sober"
	StyleFramed Style = "framed"
	StyleVivid  Style = "vivid"
	StyleLight  Style = "light"
	StyleLetter Style = "letter"
	StyleCard   Style = "card"
	StylePoster Style = "poster"
	StyleRule   Style = "rule"
)

const (
	lightHeader = "#f5f3ef"
	vividChroma = 45
	maxLogos    = 6
)

// Proposal is a theme a sender may take as it is.
type Proposal struct {
	Style Style `json:"style"`
	Theme Theme `json:"theme"`
}

// Proposals are the themes a brand gives, starting with its own. Two
// that look the same are proposed once.
func Proposals(b Brand, site Theme) []Proposal {
	bare := func(header string) Theme {
		t := site
		t.Header, t.Frame, t.FrameEnd, t.Glows = header, "", "", nil
		return t
	}
	all := []Proposal{{StyleSite, site}, {StyleSober, bare(site.Header)}}
	if c := vividOf(b); c != "" {
		framed := bare(site.Header)
		framed.Frame = c
		if site.Frame == "" {
			all = append(all, Proposal{StyleFramed, framed})
		}
		all = append(all, Proposal{StyleVivid, bare(c)})
	}
	all = append(all, Proposal{StyleLight, bare(lightHeader)})
	for _, l := range []struct {
		style  Style
		layout Layout
	}{{StyleLetter, Letter}, {StyleCard, Card}, {StylePoster, Poster}, {StyleRule, Rule}} {
		t := bare(site.Header)
		t.Layout = l.layout
		all = append(all, Proposal{l.style, t})
	}
	var out []Proposal
	for _, p := range all {
		valid, err := ValidTheme(p.Theme)
		same := func(o Proposal) bool { return reflect.DeepEqual(o.Theme, valid) }
		if err == nil && !slices.ContainsFunc(out, same) {
			out = append(out, Proposal{p.Style, valid})
		}
	}
	return out
}

// Logos are the pictures a mail may show as the sender's logo, best first.
func Logos(b Brand) []string {
	var out []string
	for _, raw := range slices.Concat([]string{b.Logo, b.Icon}, b.Logos) {
		logo := mailImage(raw)
		if logo != "" && secure(logo) == nil && !slices.Contains(out, logo) && len(out) < maxLogos {
			out = append(out, logo)
		}
	}
	return out
}

func vividOf(b Brand) string {
	for _, c := range slices.Concat([]string{b.Color}, b.Field, b.Glows) {
		if c = strings.ToLower(strings.TrimSpace(c)); color.MatchString(c) && chroma(c) >= vividChroma {
			return c
		}
	}
	return ""
}

func chroma(hex string) uint64 {
	n, _ := strconv.ParseUint(hex[1:], 16, 32)
	r, g, b := n>>16, n>>8&255, n&255
	return max(r, g, b) - min(r, g, b)
}
