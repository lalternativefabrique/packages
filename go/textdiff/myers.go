package textdiff

// myers marks the removed units of a and the added units of b with a
// minimal edit script, in linear space (Myers 1986, middle snake).
func myers(a, b []int, removed, added []bool) {
	n, m := len(a), len(b)
	size := 2*(n+m) + 2
	vf := make([]int, size)
	vb := make([]int, size)
	var solve func(aLo, aHi, bLo, bHi int)
	solve = func(aLo, aHi, bLo, bHi int) {
		for aLo < aHi && bLo < bHi && a[aLo] == b[bLo] {
			aLo++
			bLo++
		}
		for aLo < aHi && bLo < bHi && a[aHi-1] == b[bHi-1] {
			aHi--
			bHi--
		}
		if aLo == aHi || bLo == bHi {
			mark(removed, aLo, aHi)
			mark(added, bLo, bHi)
			return
		}
		xs, ys, xe, ye := middleSnake(a, b, aLo, aHi, bLo, bHi, vf, vb)
		solve(aLo, xs, bLo, ys)
		solve(xe, aHi, ye, bHi)
	}
	solve(0, n, 0, m)
}

// middleSnake returns the start and end of the middle snake of an optimal
// path: both boxes around it need strictly fewer edits than the whole one.
func middleSnake(a, b []int, aLo, aHi, bLo, bHi int, vf, vb []int) (int, int, int, int) {
	n, m := aHi-aLo, bHi-bLo
	delta := n - m
	odd := delta&1 != 0
	offset := n + m + 1
	vf[offset+1] = 0
	vb[offset+1] = 0
	for d := 0; d <= (n+m+1)/2; d++ {
		for k := -d; k <= d; k += 2 {
			var x int
			if k == -d || (k != d && vf[offset+k-1] < vf[offset+k+1]) {
				x = vf[offset+k+1]
			} else {
				x = vf[offset+k-1] + 1
			}
			x0 := x
			y := x - k
			for x < n && y < m && a[aLo+x] == b[bLo+y] {
				x++
				y++
			}
			vf[offset+k] = x
			if odd {
				if c := delta - k; c >= -(d-1) && c <= d-1 && x+vb[offset+c] >= n {
					return aLo + x0, bLo + x0 - k, aLo + x, bLo + y
				}
			}
		}
		for k := -d; k <= d; k += 2 {
			var x int
			if k == -d || (k != d && vb[offset+k-1] < vb[offset+k+1]) {
				x = vb[offset+k+1]
			} else {
				x = vb[offset+k-1] + 1
			}
			x0 := x
			y := x - k
			for x < n && y < m && a[aHi-1-x] == b[bHi-1-y] {
				x++
				y++
			}
			vb[offset+k] = x
			if !odd {
				if c := delta - k; c >= -d && c <= d && x+vf[offset+c] >= n {
					return aHi - x, bHi - y, aHi - x0, bHi - x0 + k
				}
			}
		}
	}
	panic("textdiff: no middle snake")
}
