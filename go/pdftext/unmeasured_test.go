package pdftext

import "testing"

func TestAStringWhoseGlyphsDriftAboutItsOriginReadsInDrawingOrder(t *testing.T) {
	var glyphs []glyph
	glyphs = append(glyphs, glyph{text: "5,1", x: 250, y: 362, w: 15, size: 12}, glyph{text: " ", x: 265, y: 362, w: 3, size: 12})
	drift := []float64{268.85, 268.85, 268.89, 268.89, 268.92, 268.92, 268.92, 268.86, 268.86, 268.86, 268.15, 268.15, 268.15, 268.07, 268.07, 268.07, 268.07}
	for i, r := range "milliards d'euros" {
		glyphs = append(glyphs, glyph{text: string(r), x: drift[i], y: 362, size: 12})
	}
	glyphs = append(glyphs, glyph{text: "-", x: 374.71, y: 362, w: 4, size: 12})
	lines := assemble(1, advanceUnmeasured(glyphs))
	if len(lines) != 1 || lines[0].Text() != "5,1 milliards d'euros -" {
		t.Fatalf("lines = %+v", lines)
	}
}

func TestAnUnmappedGlyphThatTakesNoRoomIsNotText(t *testing.T) {
	if !invisible("\ufffd", 0) {
		t.Error("a zero-width unmapped glyph must be dropped")
	}
	if invisible("\ufffd", 4.2) || invisible("e", 0) {
		t.Error("a glyph with a width, or a mapped one, is text")
	}
}
