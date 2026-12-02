package textdiff

import "strings"

// compact slides each run of changed units of one side to where it reads
// best, as git's xdl_change_compact does: runs that can merge are merged, a
// run lines up with a change of the other side when it can, and otherwise in
// code it is placed where its edges fall on blank lines or on a drop in
// indentation; in prose it is pushed as far down as it goes.
func compact(units []int, changed, other []bool, heuristic bool, text func(int) string) {
	n := len(units)
	g := group{}
	g.end = runEnd(changed, 0)
	o := group{}
	o.end = runEnd(other, 0)
	for {
		if g.end > g.start {
			var earliestEnd, matchOther int
			for {
				size := g.end - g.start
				matchOther = -1
				for slideUp(units, changed, &g) {
					previous(other, &o)
				}
				earliestEnd = g.end
				if o.end > o.start {
					matchOther = g.end
				}
				for slideDown(units, changed, &g, n) {
					next(other, &o)
					if o.end > o.start {
						matchOther = g.end
					}
				}
				if size == g.end-g.start {
					break
				}
			}
			switch {
			case g.end == earliestEnd:
			case matchOther != -1:
				for g.end > matchOther && slideUp(units, changed, &g) {
					previous(other, &o)
				}
			case heuristic:
				best, bestScore := g.end, 1<<30
				size := g.end - g.start
				for end := g.end; end >= earliestEnd; end-- {
					if s := cutScore(end-size, n, text) + cutScore(end, n, text); s < bestScore {
						best, bestScore = end, s
					}
				}
				for g.end > best && slideUp(units, changed, &g) {
					previous(other, &o)
				}
			}
		}
		if g.end >= n {
			return
		}
		next(changed, &g)
		next(other, &o)
	}
}

type group struct{ start, end int }

func runEnd(flags []bool, from int) int {
	for from < len(flags) && flags[from] {
		from++
	}
	return from
}

func next(flags []bool, g *group) {
	g.start = g.end + 1
	g.end = runEnd(flags, g.start)
}

func previous(flags []bool, g *group) {
	g.end = g.start - 1
	g.start = g.end
	for g.start > 0 && flags[g.start-1] {
		g.start--
	}
}

func slideDown(units []int, changed []bool, g *group, n int) bool {
	if g.end >= n || units[g.start] != units[g.end] {
		return false
	}
	changed[g.start] = false
	changed[g.end] = true
	g.start++
	g.end = runEnd(changed, g.end+1)
	return true
}

func slideUp(units []int, changed []bool, g *group) bool {
	if g.start == 0 || units[g.start-1] != units[g.end-1] {
		return false
	}
	g.start--
	g.end--
	changed[g.start] = true
	changed[g.end] = false
	for g.start > 0 && changed[g.start-1] {
		g.start--
	}
	return true
}

// cutScore is how bad a cut just before unit k is: free at the file's edges or
// after a blank line, cheap before a blank line, and costly inside a block,
// the more so when the line after the cut is indented deeper than the one before.
func cutScore(k, n int, text func(int) string) int {
	if k <= 0 || k >= n {
		return 0
	}
	above, below := text(k-1), text(k)
	switch {
	case blank(above):
		return 0
	case blank(below):
		return 1
	case indent(below) > indent(above):
		return 4
	case indent(below) == indent(above):
		return 3
	default:
		return 2
	}
}

func blank(s string) bool { return strings.TrimSpace(s) == "" }

func indent(s string) int {
	w := 0
	for _, c := range s {
		switch c {
		case ' ':
			w++
		case '\t':
			w += 4
		default:
			return w
		}
	}
	return w
}
