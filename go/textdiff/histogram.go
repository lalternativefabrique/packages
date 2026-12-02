package textdiff

const maxChain = 64

// histogram marks the removed units of a and the added units of b the way
// git's histogram diff does: it anchors on the longest common run built
// around the rarest shared unit, recurses on both sides of it, and falls back
// to Myers where every shared unit is too frequent to anchor on.
func histogram(a, b []int) (removed, added []bool) {
	removed = make([]bool, len(a))
	added = make([]bool, len(b))
	h := histo{a: a, b: b, removed: removed, added: added}
	h.run(0, len(a), 0, len(b))
	return removed, added
}

type histo struct {
	a, b           []int
	removed, added []bool
}

type region struct {
	aStart, bStart, length, rarity int
}

func (h *histo) run(aLo, aHi, bLo, bHi int) {
	for {
		for aLo < aHi && bLo < bHi && h.a[aLo] == h.b[bLo] {
			aLo++
			bLo++
		}
		for aLo < aHi && bLo < bHi && h.a[aHi-1] == h.b[bHi-1] {
			aHi--
			bHi--
		}
		if aLo == aHi || bLo == bHi {
			mark(h.removed, aLo, aHi)
			mark(h.added, bLo, bHi)
			return
		}
		best, tooCommon := h.lcs(aLo, aHi, bLo, bHi)
		if best.length == 0 {
			if tooCommon {
				myers(h.a[aLo:aHi], h.b[bLo:bHi], h.removed[aLo:aHi], h.added[bLo:bHi])
			} else {
				mark(h.removed, aLo, aHi)
				mark(h.added, bLo, bHi)
			}
			return
		}
		h.run(aLo, best.aStart, bLo, best.bStart)
		aLo = best.aStart + best.length
		bLo = best.bStart + best.length
	}
}

func (h *histo) lcs(aLo, aHi, bLo, bHi int) (region, bool) {
	where := map[int][]int{}
	for i := aLo; i < aHi; i++ {
		where[h.a[i]] = append(where[h.a[i]], i)
	}
	best := region{rarity: maxChain + 1}
	tooCommon := false
	for bi := bLo; bi < bHi; {
		occ := where[h.b[bi]]
		if len(occ) == 0 {
			bi++
			continue
		}
		if len(occ) > maxChain {
			tooCommon = true
			bi++
			continue
		}
		next := bi + 1
		for _, ai := range occ {
			if len(occ) > best.rarity {
				break
			}
			as, bs := ai, bi
			rarity := len(occ)
			for as > aLo && bs > bLo && h.a[as-1] == h.b[bs-1] {
				as--
				bs--
				rarity = min(rarity, len(where[h.a[as]]))
			}
			ae, be := ai+1, bi+1
			for ae < aHi && be < bHi && h.a[ae] == h.b[be] {
				rarity = min(rarity, len(where[h.a[ae]]))
				ae++
				be++
			}
			next = max(next, be)
			length := ae - as
			if rarity < best.rarity || (rarity == best.rarity && length > best.length) {
				best = region{aStart: as, bStart: bs, length: length, rarity: rarity}
			}
		}
		bi = next
	}
	return best, tooCommon
}

func mark(flags []bool, from, to int) {
	for i := from; i < to; i++ {
		flags[i] = true
	}
}
