// Package textdiff computes a diff ready to display: rows of unchanged,
// removed and added lines (or prose paragraphs), with the changed words of
// each changed line marked in UTF-16 offsets, and long unchanged runs folded.
// It is the Go port of the textdiff Rust crate and emits the same JSON rows.
package textdiff

import (
	"encoding/json"
	"strings"
	"unicode"
)

type Mode int

const (
	Code Mode = iota
	Prose
)

type Options struct {
	Mode Mode
	// Context is the number of unchanged lines kept around each change; nil keeps every line.
	Context *int
	// MaxMarkTokens bounds the words of one change above which its lines carry no marks.
	MaxMarkTokens int
}

// Lines returns a context value for Options.Context.
func Lines(n int) *int { return &n }

func DefaultOptions() Options {
	return Options{Mode: Code, Context: Lines(3), MaxMarkTokens: 20_000}
}

// Span is a changed run of a line, in UTF-16 code units, the unit of JavaScript's String.slice.
type Span struct {
	From int `json:"from"`
	To   int `json:"to"`
}

type Kind string

const (
	Same    Kind = "same"
	Removed Kind = "removed"
	Added   Kind = "added"
	Fold    Kind = "fold"
)

// Row is one line to draw. Old and New are 1-based line numbers; a fold hides Count equal lines.
type Row struct {
	Kind  Kind
	Old   int
	New   int
	Count int
	Text  string
	Marks []Span
}

func (r Row) MarshalJSON() ([]byte, error) {
	marks := r.Marks
	if marks == nil {
		marks = []Span{}
	}
	switch r.Kind {
	case Same:
		return json.Marshal(struct {
			Kind Kind   `json:"kind"`
			Old  int    `json:"old"`
			New  int    `json:"new"`
			Text string `json:"text"`
		}{r.Kind, r.Old, r.New, r.Text})
	case Removed:
		return json.Marshal(struct {
			Kind  Kind   `json:"kind"`
			Old   int    `json:"old"`
			Text  string `json:"text"`
			Marks []Span `json:"marks"`
		}{r.Kind, r.Old, r.Text, marks})
	case Added:
		return json.Marshal(struct {
			Kind  Kind   `json:"kind"`
			New   int    `json:"new"`
			Text  string `json:"text"`
			Marks []Span `json:"marks"`
		}{r.Kind, r.New, r.Text, marks})
	default:
		return json.Marshal(struct {
			Kind  Kind `json:"kind"`
			Old   int  `json:"old"`
			New   int  `json:"new"`
			Count int  `json:"count"`
		}{r.Kind, r.Old, r.New, r.Count})
	}
}

type FileDiff struct {
	Added   int   `json:"added"`
	Removed int   `json:"removed"`
	Rows    []Row `json:"rows"`
}

func Diff(before, after string, options Options) FileDiff {
	oldUnits := Units(before, options.Mode)
	newUnits := Units(after, options.Mode)
	a, b := intern(oldUnits, newUnits)
	removed, added := histogram(a, b)
	compact(a, removed, added, options.Mode == Code, func(i int) string { return oldUnits[i] })
	compact(b, added, removed, options.Mode == Code, func(i int) string { return newUnits[i] })

	out := rowBuilder{old: oldUnits, new: newUnits, context: options.Context}
	d := FileDiff{}
	i, j := 0, 0
	first := true
	for i < len(a) || j < len(b) {
		si, sj := i, j
		for i < len(a) && j < len(b) && !removed[i] && !added[j] {
			i++
			j++
		}
		if i == len(a) && j == len(b) {
			out.unchanged(si, sj, i-si, first, true)
			first = false
			break
		}
		out.unchanged(si, sj, i-si, first, false)
		first = false
		ri, rj := i, j
		for i < len(a) && removed[i] {
			i++
		}
		for j < len(b) && added[j] {
			j++
		}
		out.change(ri, i, rj, j, options)
		d.Removed += i - ri
		d.Added += j - rj
	}
	if first {
		out.unchanged(0, 0, 0, true, true)
	}
	if out.rows == nil {
		out.rows = []Row{}
	}
	d.Rows = out.rows
	return d
}

// Units splits text the way Diff compares it: lines with their line break in
// code mode, and in prose paragraphs with every run of whitespace inside them
// made one space, since hard wraps such as a PDF extract carries are not
// changes. A paragraph ends at a blank line, and a markdown list item, heading,
// quote or table row starts a new one.
func Units(text string, mode Mode) []string {
	if mode == Code {
		var out []string
		for len(text) > 0 {
			k := strings.IndexByte(text, '\n')
			if k < 0 {
				out = append(out, text)
				break
			}
			out = append(out, text[:k+1])
			text = text[k+1:]
		}
		return out
	}
	var out []string
	var words []string
	flush := func() {
		if len(words) > 0 {
			out = append(out, strings.Join(words, " "))
			words = nil
		}
	}
	for _, line := range strings.Split(text, "\n") {
		if strings.TrimFunc(line, unicode.IsSpace) == "" {
			flush()
			continue
		}
		if startsBlock(line) {
			flush()
		}
		words = append(words, strings.Fields(line)...)
	}
	flush()
	return out
}

func startsBlock(line string) bool {
	l := strings.TrimLeftFunc(line, unicode.IsSpace)
	switch {
	case strings.HasPrefix(l, "|"), strings.HasPrefix(l, "> "):
		return true
	case len(l) >= 2 && strings.ContainsRune("-*+", rune(l[0])) && unicode.IsSpace(rune(l[1])):
		return true
	}
	if h := strings.TrimLeft(l, "#"); len(h) < len(l) && len(l)-len(h) <= 6 && strings.HasPrefix(h, " ") {
		return true
	}
	digits := strings.TrimLeft(l, "0123456789")
	return len(digits) < len(l) && len(l)-len(digits) <= 3 && (strings.HasPrefix(digits, ". ") || strings.HasPrefix(digits, ") "))
}

func bare(line string) string {
	line = strings.TrimSuffix(line, "\n")
	return strings.TrimSuffix(line, "\r")
}

func intern(a, b []string) ([]int, []int) {
	ids := map[string]int{}
	conv := func(units []string) []int {
		out := make([]int, len(units))
		for i, u := range units {
			id, ok := ids[u]
			if !ok {
				id = len(ids)
				ids[u] = id
			}
			out[i] = id
		}
		return out
	}
	return conv(a), conv(b)
}

type rowBuilder struct {
	rows    []Row
	old     []string
	new     []string
	context *int
}

func (r *rowBuilder) unchanged(oldAt, newAt, count int, leading, trailing bool) {
	head, tail := count, 0
	if r.context != nil {
		c := max(*r.context, 0)
		head, tail = c, c
		if leading {
			head = 0
		}
		if trailing {
			tail = 0
		}
	}
	if count <= head+tail+1 {
		r.same(oldAt, newAt, 0, count)
		return
	}
	r.same(oldAt, newAt, 0, head)
	r.rows = append(r.rows, Row{Kind: Fold, Old: oldAt + head + 1, New: newAt + head + 1, Count: count - head - tail})
	r.same(oldAt, newAt, count-tail, count)
}

func (r *rowBuilder) same(oldAt, newAt, from, to int) {
	for k := from; k < to; k++ {
		r.rows = append(r.rows, Row{Kind: Same, Old: oldAt + k + 1, New: newAt + k + 1, Text: bare(r.old[oldAt+k])})
	}
}

func (r *rowBuilder) change(oldFrom, oldTo, newFrom, newTo int, options Options) {
	removed := r.old[oldFrom:oldTo]
	added := r.new[newFrom:newTo]
	oldMarks, newMarks := marksOf(removed, added, options)
	for k, line := range removed {
		r.rows = append(r.rows, Row{Kind: Removed, Old: oldFrom + k + 1, Text: bare(line), Marks: at(oldMarks, k)})
	}
	for k, line := range added {
		r.rows = append(r.rows, Row{Kind: Added, New: newFrom + k + 1, Text: bare(line), Marks: at(newMarks, k)})
	}
}

func at(marks [][]Span, k int) []Span {
	if k < len(marks) && marks[k] != nil {
		return marks[k]
	}
	return []Span{}
}
