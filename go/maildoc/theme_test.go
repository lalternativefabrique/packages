package maildoc

import (
	"reflect"
	"testing"
)

func TestTheDefaultThemeKeepsOnlyWhatABrandSaysWell(t *testing.T) {
	plain := Theme{Name: "boutique", Site: "https://boutique.fr", Button: plainButton, Header: plainHeader, Titles: Sans, Tone: Formal, Layout: Band, Corners: Soft, Signature: LogoAndName}
	with := func(change func(*Theme)) Theme {
		out := plain
		change(&out)
		return out
	}
	for name, c := range map[string]struct {
		brand Brand
		want  Theme
	}{
		"no brand":       {Brand{}, plain},
		"a dark color":   {Brand{Color: "#101A3A"}, with(func(t *Theme) { t.Button, t.Header = "#101a3a", "#101a3a" })},
		"a light color":  {Brand{Color: "#e8b04a"}, with(func(t *Theme) { t.Button = "#e8b04a" })},
		"not a color":    {Brand{Color: "bleu"}, plain},
		"a logo":         {Brand{Logo: "https://boutique.fr/logo.png"}, with(func(t *Theme) { t.Logo = "https://boutique.fr/logo.png" })},
		"an SVG logo":    {Brand{Logo: "https://boutique.fr/logo.SVG?v=2"}, plain},
		"an unsafe logo": {Brand{Logo: "javascript:alert(1)"}, plain},
		"a look read on its site": {Brand{Color: "#2a73d5", Icon: "https://boutique.fr/touch.png", Logo: "https://boutique.fr/l.svg", Dark: "#131217", Field: []string{"#dcb877", "#b9853f"}, Glows: []string{"#7dd3fc"}, Titles: "serif"},
			with(func(t *Theme) {
				t.Button, t.Header, t.Titles, t.Logo = "#2a73d5", "#131217", Serif, "https://boutique.fr/touch.png"
				t.Frame, t.FrameEnd = "#dcb877", "#b9853f"
			})},
		"halos on its site":         {Brand{Dark: "#0f0f0e", Glows: []string{"#7dd3fc", "#fda4af"}}, with(func(t *Theme) { t.Header, t.Glows = "#0f0f0e", []string{"#7dd3fc", "#fda4af"} })},
		"halos that are not colors": {Brand{Glows: []string{"red;x:url(y)"}}, plain},
		"its name and site":         {Brand{Name: "La Boutique", Domain: "https://boutique.eu"}, with(func(t *Theme) { t.Name, t.Site = "La Boutique", "https://boutique.eu" })},
	} {
		if got := DefaultTheme(c.brand, "boutique", "https://boutique.fr"); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: %+v, want %+v", name, got, c.want)
		}
	}
}
