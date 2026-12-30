package maildoc

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
)

type block struct {
	kind  string
	props any
}

func doc(t *testing.T, blocks ...block) Document {
	t.Helper()
	d := Document{Root: "page", Elements: map[string]Element{}}
	var ids []string
	for i, b := range blocks {
		raw, err := json.Marshal(b.props)
		if err != nil {
			t.Fatal(err)
		}
		id := string(rune('a' + i))
		ids = append(ids, id)
		d.Elements[id] = Element{Type: b.kind, Props: raw}
	}
	d.Elements["page"] = Element{Type: "Page", Props: json.RawMessage(`{}`), Children: ids}
	return d
}

var plainTheme = DefaultTheme(Brand{Color: "#17324d"}, "Fournil", "https://fournil.test")

var vars = []Variable{
	{Name: "code"}, {Name: "amount"},
	{Name: "name", Kind: Greeting, Optional: true},
	{Name: "url", Kind: Link, Optional: true},
	{Name: "date", Optional: true}, {Name: "delay", Optional: true},
	{Name: "body", Kind: Markup},
}

func TestRenderFillsAndLeavesOutWhatNobodyGave(t *testing.T) {
	d := doc(t,
		block{"Heading", Heading{"Bonjour"}},
		block{"Text", Text{"Bonjour {{name}}, voici ton code."}},
		block{"Code", Code{"{{code}}"}},
		block{"Text", Text{"Il expire dans {{delay}}."}},
		block{"Details", Details{[]Detail{{"Montant", "{{amount}}"}, {"Date", "{{date}}"}}}},
		block{"Button", Button{"Ouvrir", "{{url}}"}},
	)
	out, err := Render(plainTheme, Mail{Subject: "{{code}}", Document: d, Variables: vars, Values: map[string]string{"code": "<482>", "amount": "12 €"}})
	if err != nil {
		t.Fatal(err)
	}
	if want := "Bonjour\n\nBonjour, voici ton code.\n\n<482>\n\nMontant: 12 €\n"; out.Text != want || out.Missing != nil {
		t.Errorf("text %q, missing %v", out.Text, out.Missing)
	}
	if strings.Contains(out.HTML, "<482>") || !strings.Contains(out.HTML, "&lt;482&gt;") {
		t.Error("a value is not escaped")
	}
	full, err := Render(plainTheme, Mail{Subject: "s", Document: d, Variables: vars, Values: map[string]string{"code": "1", "amount": "1", "name": "Ana", "delay": "5 min", "date": "lundi", "url": "https://fournil.test/a?b=1&c=2"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Bonjour Ana, voici", "Il expire dans 5 min.", "Date: lundi", "Ouvrir: https://fournil.test/a?b=1&c=2"} {
		if !strings.Contains(full.Text, want) {
			t.Errorf("%q is not in %q", want, full.Text)
		}
	}
}

func TestRenderNamesTheRequiredVariablesNobodyGave(t *testing.T) {
	out, err := Render(plainTheme, Mail{Subject: "{{code}}", Document: doc(t, block{"Text", Text{"{{amount}} {{code}}"}}), Variables: vars})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(out.Missing, []string{"code", "amount"}) {
		t.Errorf("missing %v", out.Missing)
	}
}

func TestALinkThatIsNotAWebAddressDropsItsButton(t *testing.T) {
	d := doc(t, block{"Text", Text{"a"}}, block{"Button", Button{"Ouvrir", "{{url}}"}})
	for _, url := range []string{"javascript:alert(1)", "data:text/html,x", "/relative", "https://"} {
		out, err := Render(plainTheme, Mail{Subject: "s", Document: d, Variables: vars, Values: map[string]string{"url": url}})
		if err != nil || strings.Contains(out.HTML+out.Text, "Ouvrir") {
			t.Errorf("%s: %v %q", url, err, out.Text)
		}
	}
}

func TestVariablesStandOnlyWhereTheyCan(t *testing.T) {
	for name, c := range map[string]struct {
		subject string
		block   block
		want    error
	}{
		"unknown in the subject":  {"{{nope}}", block{"Text", Text{"a"}}, ErrVariable},
		"unknown in a detail":     {"s", block{"Details", Details{[]Detail{{"a", "{{nope}}"}}}}, ErrVariable},
		"unknown link":            {"s", block{"Button", Button{"a", "{{nope}}"}}, ErrVariable},
		"plain value as a link":   {"s", block{"Button", Button{"a", "{{code}}"}}, ErrMisplacedVar},
		"part of a link":          {"s", block{"Button", Button{"a", "https://a.test/{{code}}"}}, ErrMisplacedVar},
		"an image's address":      {"s", block{"Image", Image{"https://a.test/{{code}}", "a"}}, ErrMisplacedVar},
		"markup in the subject":   {"{{body}}", block{"Text", Text{"a"}}, ErrMisplacedVar},
		"markup within a text":    {"s", block{"Text", Text{"a {{body}}"}}, ErrMisplacedVar},
		"markup in a heading":     {"s", block{"Heading", Heading{"{{body}}"}}, ErrMisplacedVar},
		"markup alone in a text":  {"s", block{"Text", Text{"{{body}}"}}, nil},
		"a link alone as address": {"s", block{"Button", Button{"a", "{{url}}"}}, nil},
	} {
		if err := CheckVariables(c.subject, doc(t, c.block), vars); !errors.Is(err, c.want) {
			t.Errorf("%s: %v, want %v", name, err, c.want)
		}
	}
}

func TestMarkupIsKeptAndReadsAsText(t *testing.T) {
	out, err := Render(plainTheme, Mail{Subject: "s", Document: doc(t, block{"Text", Text{"{{body}}"}}), Variables: vars, Values: map[string]string{"body": "<p>Un <strong>mot</strong></p><p>a &amp; b</p>"}})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.HTML, "<strong>mot</strong>") || out.Text != "Un mot\na & b\n" {
		t.Errorf("text %q", out.Text)
	}
}

func TestEveryProposalRendersAndReads(t *testing.T) {
	brand := Brand{Color: "#f2b134", Dark: "#17324d", Logo: "https://fournil.test/l.png", Glows: []string{"#7dd3fc"}}
	d := doc(t, block{"Heading", Heading{"Votre vitrine est ouverte"}}, block{"Text", Text{"a"}}, block{"Button", Button{"Ouvrir", "https://fournil.test"}})
	proposals := Proposals(brand, DefaultTheme(brand, "Fournil", "https://fournil.test"))
	seen := map[string]Style{}
	for _, p := range proposals {
		out, err := Render(p.Theme, Mail{Subject: "s", Document: d, Handwritten: true})
		if err != nil {
			t.Fatalf("%s: %v", p.Style, err)
		}
		if other, twice := seen[out.HTML]; twice {
			t.Errorf("%s looks like %s", p.Style, other)
		}
		seen[out.HTML] = p.Style
		if !strings.Contains(out.HTML, "Votre vitrine est ouverte</h1>") || strings.Contains(out.HTML, "%!") {
			t.Errorf("%s: %s", p.Style, out.HTML)
		}
	}
	if len(proposals) != 9 {
		t.Errorf("%d proposals", len(proposals))
	}
}

func TestAThemeRefusesWhatWouldBreakAMail(t *testing.T) {
	for name, change := range map[string]func(*Theme){
		"a color":     func(t *Theme) { t.Button = "red;x:url(y)" },
		"a layout":    func(t *Theme) { t.Layout = "collage" },
		"corners":     func(t *Theme) { t.Corners = "9px" },
		"a signature": func(t *Theme) { t.Signature = "stamp" },
		"a site":      func(t *Theme) { t.Site = "http://fournil.test" },
		"a font":      func(t *Theme) { t.Font = "a;}</style>" },
		"a footer":    func(t *Theme) { t.Footer = strings.Repeat("a", 301) },
	} {
		theme := plainTheme
		change(&theme)
		if _, err := ValidTheme(theme); !errors.Is(err, ErrBadTheme) {
			t.Errorf("%s was accepted", name)
		}
	}
}
