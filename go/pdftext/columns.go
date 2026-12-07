package pdftext

import (
	"math"
	"strings"
)

const (
	gutterGap   = 0.4
	gutterWidth = 0.8
	gutterLines = 3
	proseWords  = 4
)

// ReadingText is the page's text in reading order: where prose runs in
// columns, each column is read to its end before the next, instead of
// Text's row by row across the page. A table reads column by column too, so
// a caller that wants a table's rows keeps Text.
func (p Page) ReadingText() string {
	lines := p.ReadingLines()
	out := make([]string, len(lines))
	for i, l := range lines {
		out[i] = l.Text()
	}
	return strings.Join(out, "\n")
}

// ReadingLines splits the page at its gutters, the vertical strips most of
// an em wide that at least gutterLines lines leave blank, and returns every run of lines that
// no word crosses a gutter in one column after the other. A line written
// across a gutter, a title or a caption, stays whole where it is.
func (p Page) ReadingLines() []Line {
	gutters := p.gutters()
	if len(gutters) == 0 {
		return p.Lines
	}
	out := make([]Line, 0, len(p.Lines))
	var band []Line
	flush := func() {
		if len(band) < gutterLines || !prose(band, gutters, p.span()) {
			out = append(out, band...)
			band = nil
			return
		}
		for col := 0; col <= len(gutters); col++ {
			for _, l := range band {
				part := Line{Page: l.Page, Y: l.Y}
				for _, w := range l.Words {
					if column(w, gutters) == col {
						part.Words = append(part.Words, w)
					}
				}
				if len(part.Words) > 0 {
					out = append(out, part)
				}
			}
		}
		band = nil
	}
	for _, l := range p.Lines {
		if crosses(l, gutters) {
			flush()
			out = append(out, l)
			continue
		}
		band = append(band, l)
	}
	flush()
	return out
}

func (p Page) gutters() []float64 {
	if len(p.Lines) < gutterLines {
		return nil
	}
	minX, maxX := math.Inf(1), math.Inf(-1)
	var size float64
	var words int
	for _, l := range p.Lines {
		minX = math.Min(minX, l.Words[0].X0)
		maxX = math.Max(maxX, l.Words[len(l.Words)-1].X1)
		for _, w := range l.Words {
			size += w.Size
			words++
		}
	}
	size /= float64(words)
	origin := math.Floor(minX)
	bins := int(math.Ceil(maxX)-origin) + 1
	gaps := make([]int, bins)
	cover := make([]int, bins)
	bin := func(x float64) int { return int(math.Floor(x - origin)) }
	for _, l := range p.Lines {
		for i, w := range l.Words {
			for b := bin(w.X0); b <= bin(w.X1) && b < bins; b++ {
				cover[b]++
			}
			if i == 0 {
				continue
			}
			prev := l.Words[i-1]
			if w.X0-prev.X1 > gutterGap*math.Max(prev.Size, w.Size) {
				for b := bin(prev.X1) + 1; b < bin(w.X0); b++ {
					gaps[b]++
				}
			}
		}
	}
	var gutters []float64
	start := -1
	for b := 0; b <= bins; b++ {
		blank := b < bins && gaps[b] >= gutterLines && gaps[b] >= 2*cover[b]
		switch {
		case blank && start < 0:
			start = b
		case !blank && start >= 0:
			if float64(b-start) >= gutterWidth*size {
				gutters = append(gutters, origin+float64(start+b)/2)
			}
			start = -1
		}
	}
	return gutters
}

func crosses(l Line, gutters []float64) bool {
	for i, w := range l.Words {
		for _, g := range gutters {
			if w.X0 < g && w.X1 > g {
				return true
			}
			if i > 0 {
				prev := l.Words[i-1]
				if prev.X1 <= g && w.X0 >= g && w.X0-prev.X1 < gutterWidth*math.Max(prev.Size, w.Size) {
					return true
				}
			}
		}
	}
	return false
}

func column(w Word, gutters []float64) int {
	n := 0
	for _, g := range gutters {
		if w.X0 > g {
			n++
		}
	}
	return n
}

func (p Page) span() float64 {
	minX, maxX := math.Inf(1), math.Inf(-1)
	for _, l := range p.Lines {
		minX = math.Min(minX, l.Words[0].X0)
		maxX = math.Max(maxX, l.Words[len(l.Words)-1].X1)
	}
	return maxX - minX
}

// prose tells a page set in columns from a table: one of its columns at
// least reads as running text, lines of proseWords words or more spanning a
// fifth of the page's text, where a table's cells hold a few words each.
func prose(band []Line, gutters []float64, span float64) bool {
	for col := 0; col <= len(gutters); col++ {
		var width float64
		var lines, words int
		for _, l := range band {
			x0, x1 := math.Inf(1), math.Inf(-1)
			n := 0
			for _, w := range l.Words {
				if column(w, gutters) == col {
					x0, x1 = math.Min(x0, w.X0), math.Max(x1, w.X1)
					n++
				}
			}
			if n > 0 {
				width += x1 - x0
				words += n
				lines++
			}
		}
		if lines > 0 && width/float64(lines) >= span/5 && words >= proseWords*lines {
			return true
		}
	}
	return false
}
