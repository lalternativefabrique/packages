package textdiff

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

// TestCorpus replays real history: TEXTDIFF_CORPUS lists repositories
// (colon-separated), TEXTDIFF_COMMITS how many commits of each.
func TestCorpus(t *testing.T) {
	repos := os.Getenv("TEXTDIFF_CORPUS")
	if repos == "" {
		t.Skip("TEXTDIFF_CORPUS not set")
	}
	commits, _ := strconv.Atoi(os.Getenv("TEXTDIFF_COMMITS"))
	commits = max(commits, 50)
	git := func(repo string, args ...string) ([]byte, bool) {
		out, err := exec.Command("git", append([]string{"-C", repo}, args...)...).Output()
		return out, err == nil
	}
	type tally struct {
		files, mismatch int
		slowest         time.Duration
	}
	byExt := map[string]*tally{}
	broken := 0
	for _, repo := range strings.Split(repos, ":") {
		log, ok := git(repo, "log", "--no-merges", "--format=%H", "-n", strconv.Itoa(commits))
		if !ok {
			continue
		}
		for _, commit := range strings.Fields(string(log)) {
			stat, ok := git(repo, "diff", "--histogram", "--numstat", "--no-renames", commit+"^", commit)
			if !ok {
				continue
			}
			for _, line := range strings.Split(strings.TrimSpace(string(stat)), "\n") {
				f := strings.SplitN(line, "\t", 3)
				if len(f) != 3 {
					continue
				}
				ga, e1 := strconv.Atoi(f[0])
				gd, e2 := strconv.Atoi(f[1])
				if e1 != nil || e2 != nil {
					continue
				}
				read := func(rev string) (string, bool) {
					b, _ := git(repo, "show", rev+":"+f[2])
					return string(b), len(b) <= 2<<20 && utf8.Valid(b) && !bytes.Contains(b, []byte{0})
				}
				before, ok1 := read(commit + "^")
				after, ok2 := read(commit)
				if !ok1 || !ok2 {
					continue
				}
				ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(f[2]), "."))
				modes := []Mode{Code}
				if strings.Contains(" md mdx txt tex rst adoc org html ", " "+ext+" ") {
					modes = append(modes, Prose)
				}
				for _, mode := range modes {
					for _, ctx := range []*int{nil, Lines(3)} {
						o := Options{Mode: mode, Context: ctx, MaxMarkTokens: 20_000}
						started := time.Now()
						d := Diff(before, after, o)
						took := time.Since(started)
						key := ext
						if mode == Prose {
							key += " (prose)"
						}
						if byExt[key] == nil {
							byExt[key] = &tally{}
						}
						tl := byExt[key]
						if ctx == nil {
							tl.files++
							tl.slowest = max(tl.slowest, took)
							if mode == Code && (d.Added != ga || d.Removed != gd) {
								tl.mismatch++
							}
						}
						if v := violations(before, after, o, d); len(v) > 0 {
							broken++
							t.Errorf("%s %.10s %s %v: %v", repo, commit, f[2], mode, v)
						}
					}
				}
			}
		}
	}
	keys := make([]string, 0, len(byExt))
	files, mismatch := 0, 0
	var slowest time.Duration
	for k, v := range byExt {
		keys = append(keys, k)
		files += v.files
		mismatch += v.mismatch
		slowest = max(slowest, v.slowest)
	}
	sort.Strings(keys)
	for _, k := range keys {
		v := byExt[k]
		if v.files >= 50 {
			t.Logf("%-14s %6d files  ≠git %4d  worst %v", k, v.files, v.mismatch, v.slowest)
		}
	}
	t.Logf("%d file diffs, %d broken, %d count differences with git --histogram, worst %v", files, broken, mismatch, slowest)
}
