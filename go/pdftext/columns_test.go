package pdftext_test

import (
	"testing"

	"github.com/go-pdf/fpdf"

	"github.com/lalternative/packages/go/pdftext"
)

func twoColumns(p *fpdf.Fpdf, tr func(string) string) {
	p.Text(40, 60, tr("Les élèves de 15 ans en culture mathématique et en compréhension de l'écrit"))
	left := []string{"Avec un score moyen de 456 points en", "compréhension de l'écrit en 2025, les", "résultats de la France se situent dans", "la moyenne de l'OCDE (461)."}
	right := []string{"L'enquête PISA définit la compréhension", "de l'écrit comme le fait de comprendre,", "utiliser, évaluer des textes, réfléchir", "à leur contenu."}
	for i := range left {
		y := 100 + 14*float64(i)
		p.Text(40, y, tr(left[i]))
		p.Text(310, y, tr(right[i]))
	}
	p.Text(40, 180, tr("Lecture : en 2025, le score moyen de la France en compréhension de l'écrit est de 456 points."))
}

func TestReadingTextReadsEachColumnToItsEnd(t *testing.T) {
	doc, err := pdftext.Read(render(t, twoColumns))
	if err != nil {
		t.Fatal(err)
	}
	want := "Les élèves de 15 ans en culture mathématique et en compréhension de l'écrit\n" +
		"Avec un score moyen de 456 points en\ncompréhension de l'écrit en 2025, les\nrésultats de la France se situent dans\nla moyenne de l'OCDE (461).\n" +
		"L'enquête PISA définit la compréhension\nde l'écrit comme le fait de comprendre,\nutiliser, évaluer des textes, réfléchir\nà leur contenu.\n" +
		"Lecture : en 2025, le score moyen de la France en compréhension de l'écrit est de 456 points."
	if got := doc.Pages[0].ReadingText(); got != want {
		t.Errorf("reading text =\n%s\nwant\n%s", got, want)
	}
	if got := doc.Pages[0].Text(); got == want {
		t.Error("Text must keep reading row by row across the page")
	}
}

func TestReadingTextLeavesASingleColumnAlone(t *testing.T) {
	doc, err := pdftext.Read(render(t, func(p *fpdf.Fpdf, _ func(string) string) {
		for i, s := range []string{"One column of prose runs down the page", "with lines of different lengths and", "short ones", "and nothing beside it."} {
			p.Text(40, 100+14*float64(i), s)
		}
	}))
	if err != nil {
		t.Fatal(err)
	}
	if got, want := doc.Pages[0].ReadingText(), doc.Pages[0].Text(); got != want {
		t.Errorf("reading text =\n%s\nwant\n%s", got, want)
	}
}
