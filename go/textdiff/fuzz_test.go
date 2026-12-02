package textdiff

import (
	"strings"
	"testing"
)

type rng uint64

func (r *rng) next() uint64 {
	*r ^= *r << 13
	*r ^= *r >> 7
	*r ^= *r << 17
	return uint64(*r)
}

func (r *rng) below(n int) int { return int(r.next() % uint64(max(n, 1))) }

func (r *rng) pick(items []string) string { return items[r.below(len(items))] }

var codePool = []string{
	"fn main() {", "    let x = compute(42);", "}", "", "export const total = items.reduce((n, i) => n + i.price, 0)",
	"import { useState } from 'react'", "func (s *Server) Handle(w http.ResponseWriter, r *http.Request) {",
	"\treturn nil, fmt.Errorf(\"no %s\", name)", "def area(r: float) -> float:", "    return math.pi * r ** 2",
	"SELECT id, name FROM users WHERE active = true;", "  image: rg.fr-par.scw.cloud/lalter/core:20261202",
	"{\"name\": \"textdiff\", \"version\": \"0.1.0\"}", "# Title with émoji 🚀", "| col a | col b |", "a,b,\"c, d\",é",
	"    // comment with trailing space ", "<div className=\"p-4\">{children}</div>", "}", "}", "",
}

var wordPool = []string{
	"the", "cells", "grew", "faster", "dose", "µM", "p", "<", "0.05", "résultat", "été", "é", "naïve", "Straße",
	"数据", "分析", "مرحبا", "שלום", "👩‍🔬", "🧪", "—", "«", "»", "(", ")", "Fig.", "3", "et", "al.", "2026", "l'étude",
	"don't", "x²", "∑", "\t", "  ",
}

func randomLines(r *rng, prose bool) []string {
	var lines []string
	if !prose {
		for range r.below(60) {
			lines = append(lines, r.pick(codePool))
		}
		return lines
	}
	for range r.below(12) {
		for range 1 + r.below(4) {
			words := make([]string, 1+r.below(14))
			for i := range words {
				words[i] = r.pick(wordPool)
			}
			lines = append(lines, strings.Join(words, " "))
		}
		lines = append(lines, "")
	}
	return lines
}

func mutate(r *rng, lines []string, pool []string) []string {
	out := append([]string(nil), lines...)
	for range r.below(6) {
		at := r.below(len(out) + 1)
		switch r.below(5) {
		case 0:
			out = append(out[:at], append([]string{r.pick(pool)}, out[at:]...)...)
		case 1:
			if at < len(out) {
				out = append(out[:at], out[at+1:]...)
			}
		case 2:
			if at < len(out) {
				words := strings.Split(out[at], " ")
				words[r.below(len(words))] = r.pick(wordPool)
				out[at] = strings.Join(words, " ")
			}
		case 3:
			if at < len(out) {
				out[at] += r.pick(wordPool)
			}
		default:
			if at < len(out) {
				line := out[at]
				out = append(out[:at], out[at+1:]...)
				to := r.below(len(out) + 1)
				out = append(out[:to], append([]string{line}, out[to:]...)...)
			}
		}
	}
	return out
}

func join(r *rng, lines []string) string {
	sep := "\n"
	if r.below(5) == 0 {
		sep = "\r\n"
	}
	text := strings.Join(lines, sep)
	if len(lines) > 0 && r.below(4) != 0 {
		text += sep
	}
	return text
}

func TestEveryRandomChangeRebuildsBothSidesAndKeepsMarksInBounds(t *testing.T) {
	r := rng(0x9e3779b97f4a7c15)
	contexts := []*int{nil, Lines(0), Lines(1), Lines(3), Lines(10)}
	for range 4000 {
		mode := Code
		if r.below(2) == 0 {
			mode = Prose
		}
		base := randomLines(&r, r.below(2) == 0)
		pool := codePool
		if r.below(2) == 0 {
			pool = wordPool
		}
		changed := mutate(&r, base, pool)
		before, after := join(&r, base), join(&r, changed)
		limit := 20_000
		if r.below(10) == 0 {
			limit = 8
		}
		o := Options{Mode: mode, Context: contexts[r.below(len(contexts))], MaxMarkTokens: limit}
		assertSound(t, before, after, o)
		assertSound(t, after, before, o)
		assertSound(t, before, before, o)
	}
}

func TestEdgeInputsAreSound(t *testing.T) {
	cases := [][2]string{
		{"", ""}, {"", "\n"}, {"\n", ""}, {"a", "a\n"}, {"a\r\n", "a\n"}, {"\n\n\n", "\n\n"}, {"   \n\t\n", "\n"},
		{"x", "y"}, {"é", "é"}, {"👩‍🔬 a", "👩‍🔬 b"}, {"a\rb\n", "a\rc\n"}, {"\uFEFFtitle\n", "title\n"},
		{"\xff\xfe broken utf8\n", "\xff broken utf8 too\n"},
	}
	for _, mode := range []Mode{Code, Prose} {
		for _, c := range []*int{nil, Lines(0), Lines(3)} {
			o := Options{Mode: mode, Context: c, MaxMarkTokens: 20_000}
			for _, p := range cases {
				assertSound(t, p[0], p[1], o)
				assertSound(t, p[1], p[0], o)
			}
		}
	}
}

func FuzzDiff(f *testing.F) {
	f.Add("a\nb\nc\n", "a\nx\nc\n", false)
	f.Add("The cells grew.\n\nFig. 3", "The cells grew faster.\n\nFig. 4", true)
	f.Fuzz(func(t *testing.T, before, after string, prose bool) {
		mode := Code
		if prose {
			mode = Prose
		}
		assertSound(t, before, after, Options{Mode: mode, Context: Lines(2), MaxMarkTokens: 2000})
	})
}
