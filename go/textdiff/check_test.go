package textdiff

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"unicode/utf16"
)

// violations lists every property a renderer relies on that d breaks.
func violations(before, after string, options Options, d FileDiff) []string {
	var out []string
	oldUnits := bareAll(Units(before, options.Mode))
	newUnits := bareAll(Units(after, options.Mode))
	var oldSeen, newSeen []string
	nextOld, nextNew, added, removed := 1, 1, 0, 0
	for i, r := range d.Rows {
		switch r.Kind {
		case Same:
			if r.Old != nextOld || r.New != nextNew {
				out = append(out, fmt.Sprintf("row %d: same %d/%d, want %d/%d", i, r.Old, r.New, nextOld, nextNew))
			}
			oldSeen = append(oldSeen, r.Text)
			newSeen = append(newSeen, r.Text)
			nextOld, nextNew = r.Old+1, r.New+1
		case Removed:
			if r.Old != nextOld {
				out = append(out, fmt.Sprintf("row %d: removed %d, want %d", i, r.Old, nextOld))
			}
			out = append(out, checkMarks(i, r.Text, r.Marks)...)
			oldSeen = append(oldSeen, r.Text)
			nextOld = r.Old + 1
			removed++
		case Added:
			if r.New != nextNew {
				out = append(out, fmt.Sprintf("row %d: added %d, want %d", i, r.New, nextNew))
			}
			out = append(out, checkMarks(i, r.Text, r.Marks)...)
			newSeen = append(newSeen, r.Text)
			nextNew = r.New + 1
			added++
		case Fold:
			if r.Old != nextOld || r.New != nextNew || r.Count == 0 {
				out = append(out, fmt.Sprintf("row %d: fold %d/%d×%d, want %d/%d", i, r.Old, r.New, r.Count, nextOld, nextNew))
			}
			for k := range r.Count {
				oi, ni := r.Old+k-1, r.New+k-1
				if oi >= len(oldUnits) || ni >= len(newUnits) || oldUnits[oi] != newUnits[ni] {
					out = append(out, fmt.Sprintf("row %d: fold hides a line that differs (%d)", i, r.Old+k))
					break
				}
				oldSeen = append(oldSeen, oldUnits[oi])
				newSeen = append(newSeen, newUnits[ni])
			}
			nextOld, nextNew = r.Old+r.Count, r.New+r.Count
		}
	}
	if !slices.Equal(oldSeen, oldUnits) {
		out = append(out, fmt.Sprintf("before not rebuilt: %d units seen, %d expected", len(oldSeen), len(oldUnits)))
	}
	if !slices.Equal(newSeen, newUnits) {
		out = append(out, fmt.Sprintf("after not rebuilt: %d units seen, %d expected", len(newSeen), len(newUnits)))
	}
	if d.Added != added || d.Removed != removed {
		out = append(out, fmt.Sprintf("counts +%d -%d but rows +%d -%d", d.Added, d.Removed, added, removed))
	}
	if before == after && added+removed != 0 {
		out = append(out, "identical texts show changes")
	}
	return out
}

func bareAll(units []string) []string {
	out := make([]string, len(units))
	for i, u := range units {
		out[i] = bare(u)
	}
	return out
}

func checkMarks(row int, text string, marks []Span) []string {
	units := utf16.Encode([]rune(text))
	last := 0
	for _, m := range marks {
		if m.From >= m.To || m.To > len(units) || m.From < last {
			return []string{fmt.Sprintf("row %d: mark %d..%d out of order or bounds (%d units)", row, m.From, m.To, len(units))}
		}
		piece := units[m.From:m.To]
		if utf16.IsSurrogate(rune(piece[0])) && piece[0] >= 0xDC00 || utf16.IsSurrogate(rune(piece[len(piece)-1])) && piece[len(piece)-1] < 0xDC00 {
			return []string{fmt.Sprintf("row %d: mark %d..%d splits a character", row, m.From, m.To)}
		}
		s := string(utf16.Decode(piece))
		if strings.TrimSpace(s) == "" {
			return []string{fmt.Sprintf("row %d: blank mark %d..%d", row, m.From, m.To)}
		}
		if s != strings.TrimSpace(s) {
			return []string{fmt.Sprintf("row %d: mark %q starts or ends with a space", row, s)}
		}
		last = m.To
	}
	return nil
}

func assertSound(t testing.TB, before, after string, options Options) FileDiff {
	t.Helper()
	d := Diff(before, after, options)
	if broken := violations(before, after, options, d); len(broken) > 0 {
		t.Fatalf("%q\nbefore: %q\nafter: %q\nmode %v context %v", broken, before, after, options.Mode, options.Context)
	}
	return d
}
