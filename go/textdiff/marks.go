package textdiff

import (
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

type token struct {
	text     string
	line     int
	from, to int
}

func (t token) weight() int {
	w := 0
	for _, c := range t.text {
		if !unicode.IsSpace(c) {
			w++
		}
	}
	return w
}

// marksOf finds the changed words of a change: words and punctuation are
// aligned with Myers, spaces left out so that a kept word never shows as
// changed, and runs of changed words on one line separated only by spaces
// form one mark. A change rewritten from scratch gets no marks: every word
// would light up and say nothing the line colour does not.
func marksOf(removed, added []string, options Options) ([][]Span, [][]Span) {
	if len(removed) == 0 || len(added) == 0 {
		return nil, nil
	}
	old := tokens(removed, options.Mode)
	neu := tokens(added, options.Mode)
	limit := options.MaxMarkTokens
	if limit == 0 {
		limit = DefaultOptions().MaxMarkTokens
	}
	if len(old)+len(neu) > limit {
		return nil, nil
	}
	a, b := internTokens(old, neu)
	changedOld := make([]bool, len(a))
	changedNew := make([]bool, len(b))
	myers(a, b, changedOld, changedNew)
	compact(a, changedOld, changedNew, false, nil)
	compact(b, changedNew, changedOld, false, nil)
	if !similarEnough(old, changedOld, neu, changedNew, options.Mode) {
		return nil, nil
	}
	return spans(old, changedOld, len(removed)), spans(neu, changedNew, len(added))
}

func internTokens(a, b []token) ([]int, []int) {
	ids := map[string]int{}
	conv := func(ts []token) []int {
		out := make([]int, len(ts))
		for i, t := range ts {
			id, ok := ids[t.text]
			if !ok {
				id = len(ids)
				ids[t.text] = id
			}
			out[i] = id
		}
		return out
	}
	return conv(a), conv(b)
}

func similarEnough(old []token, changedOld []bool, neu []token, changedNew []bool, mode Mode) bool {
	minShared := 0.3
	if mode == Prose {
		minShared = 0.15
	}
	weigh := func(ts []token, changed []bool, want bool) int {
		w := 0
		for i, t := range ts {
			if changed[i] == want {
				w += t.weight()
			}
		}
		return w
	}
	shared := weigh(old, changedOld, false)
	longest := max(shared+weigh(old, changedOld, true), shared+weigh(neu, changedNew, true))
	return longest > 0 && float64(shared)/float64(longest) >= minShared
}

func spans(ts []token, changed []bool, lines int) [][]Span {
	marks := make([][]Span, lines)
	open := false
	var line, from, to int
	closeRun := func() {
		if open {
			marks[line] = append(marks[line], Span{From: from, To: to})
			open = false
		}
	}
	for i, t := range ts {
		if !open || t.line != line || !changed[i] {
			closeRun()
		}
		if !changed[i] {
			continue
		}
		if open {
			to = t.to
			continue
		}
		open, line, from, to = true, t.line, t.from, t.to
	}
	closeRun()
	return marks
}

type class int

const (
	space class = iota
	word
	single
)

func classOf(c rune, mode Mode) class {
	if unicode.IsSpace(c) {
		return space
	}
	isWord := unicode.IsLetter(c) || unicode.IsNumber(c) || unicode.IsMark(c)
	if mode == Code {
		isWord = isWord || c == '_' || c == '$'
	} else {
		isWord = isWord || c == '\'' || c == '’' || c == '-'
	}
	if isWord {
		return word
	}
	return single
}

func tokens(lines []string, mode Mode) []token {
	var out []token
	for li, raw := range lines {
		text := bare(raw)
		u16 := 0
		for i := 0; i < len(text); {
			c, size := utf8.DecodeRuneInString(text[i:])
			cls := classOf(c, mode)
			end := i + size
			if cls != single {
				for end < len(text) {
					n, nsize := utf8.DecodeRuneInString(text[end:])
					if classOf(n, mode) != cls {
						break
					}
					end += nsize
				}
			}
			width := utf16Len(text[i:end])
			if cls != space {
				out = append(out, token{text: text[i:end], line: li, from: u16, to: u16 + width})
			}
			u16 += width
			i = end
		}
	}
	return out
}

func utf16Len(s string) int {
	n := 0
	for _, c := range s {
		n += utf16.RuneLen(c)
	}
	return n
}
