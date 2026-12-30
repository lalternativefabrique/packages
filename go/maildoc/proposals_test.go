package maildoc

import (
	"slices"
	"testing"
)

func styles(b Brand) []Style {
	var out []Style
	for _, p := range Proposals(b, DefaultTheme(b, "boutique", "")) {
		out = append(out, p.Style)
	}
	return out
}

func TestProposalsComeFromTheBrandAndNeverTwice(t *testing.T) {
	for name, c := range map[string]struct {
		brand Brand
		want  []Style
	}{
		"no brand":           {Brand{}, []Style{StyleSite, StyleLight, StyleLetter, StyleCard, StylePoster, StyleRule}},
		"a gradient":         {Brand{Color: "#1b1a22", Field: []string{"#dcb877", "#b9853f"}}, []Style{StyleSite, StyleSober, StyleVivid, StyleLight, StyleLetter, StyleCard, StylePoster, StyleRule}},
		"halos":              {Brand{Dark: "#0f0f0e", Glows: []string{"#7dd3fc"}}, []Style{StyleSite, StyleSober, StyleFramed, StyleVivid, StyleLight, StyleLetter, StyleCard, StylePoster, StyleRule}},
		"a vivid dark color": {Brand{Color: "#101a8a"}, []Style{StyleSite, StyleFramed, StyleLight, StyleLetter, StyleCard, StylePoster, StyleRule}},
	} {
		if got := styles(c.brand); !slices.Equal(got, c.want) {
			t.Errorf("%s: %v, want %v", name, got, c.want)
		}
	}
}

func TestOnlyPicturesAMailShowsAreLogos(t *testing.T) {
	b := Brand{Logo: "https://b.test/l.svg", Icon: "https://b.test/touch.png",
		Logos: []string{"https://b.test/logo.png", "https://b.test/touch.png", "https://b.test/favicon.ico", "http://b.test/plain.png"}}
	want := []string{"https://b.test/touch.png", "https://b.test/logo.png"}
	if got := Logos(b); !slices.Equal(got, want) {
		t.Errorf("logos %v, want %v", got, want)
	}
}
