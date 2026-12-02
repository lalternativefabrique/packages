package textdiff

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
	"unicode/utf16"
)

func marked(text string, marks []Span) []string {
	u := utf16.Encode([]rune(text))
	var out []string
	for _, m := range marks {
		out = append(out, string(utf16.Decode(u[m.From:m.To])))
	}
	return out
}

func numbered(n int, change func(int) string) string {
	var b strings.Builder
	for i := 1; i <= n; i++ {
		if change != nil {
			if s := change(i); s != "" {
				b.WriteString(s + "\n")
				continue
			}
		}
		fmt.Fprintf(&b, "line %d\n", i)
	}
	return b.String()
}

func TestABigFileWithOneChangedLineIsOneLineNotTheWholeFile(t *testing.T) {
	before := numbered(2500, nil)
	after := numbered(2500, func(i int) string {
		if i == 1200 {
			return "line 1200 changed"
		}
		return ""
	})
	d := assertSound(t, before, after, DefaultOptions())
	if d.Added != 1 || d.Removed != 1 {
		t.Fatalf("+%d -%d", d.Added, d.Removed)
	}
	kinds := []Kind{}
	for _, r := range d.Rows {
		kinds = append(kinds, r.Kind)
	}
	want := []Kind{Fold, Same, Same, Same, Removed, Added, Same, Same, Same, Fold}
	if fmt.Sprint(kinds) != fmt.Sprint(want) {
		t.Fatalf("%v", kinds)
	}
	if d.Rows[0].Count != 1196 || d.Rows[9].Count != 1297 {
		t.Fatalf("folds %d %d", d.Rows[0].Count, d.Rows[9].Count)
	}
	if got := marked(d.Rows[5].Text, d.Rows[5].Marks); fmt.Sprint(got) != "[changed]" {
		t.Fatalf("%v", got)
	}
	j, _ := json.Marshal(d)
	if len(j) > 2000 {
		t.Fatalf("%d bytes", len(j))
	}
}

func TestJSONMatchesTheRustRows(t *testing.T) {
	d := Diff("a\nb\n", "a\nc\n", Options{Mode: Code, MaxMarkTokens: 100})
	j, _ := json.Marshal(d)
	want := `{"added":1,"removed":1,"rows":[{"kind":"same","old":1,"new":1,"text":"a"},{"kind":"removed","old":2,"text":"b","marks":[]},{"kind":"added","new":2,"text":"c","marks":[]}]}`
	if string(j) != want {
		t.Fatalf("%s", j)
	}
	f, _ := json.Marshal(Row{Kind: Fold, Old: 4, New: 5, Count: 9})
	if string(f) != `{"kind":"fold","old":4,"new":5,"count":9}` {
		t.Fatalf("%s", f)
	}
}

func TestOneChangedCharacterIsMarkedAlone(t *testing.T) {
	before := "export default defineContentScript({\n  matches: [\"*://*.youtube.com/*\"],\n  runAt: \"document_start\",\n})\n"
	after := strings.Replace(before, `"*://`, `"https://`, 1)
	d := assertSound(t, before, after, DefaultOptions())
	for _, r := range d.Rows {
		switch r.Kind {
		case Removed:
			if fmt.Sprint(marked(r.Text, r.Marks)) != "[*]" {
				t.Fatalf("removed %v", marked(r.Text, r.Marks))
			}
		case Added:
			if fmt.Sprint(marked(r.Text, r.Marks)) != "[https]" {
				t.Fatalf("added %v", marked(r.Text, r.Marks))
			}
		}
	}
}

func TestARewrittenLineHasNoMarks(t *testing.T) {
	d := assertSound(t, "alpha beta gamma\n", "one two three four\n", DefaultOptions())
	for _, r := range d.Rows {
		if len(r.Marks) > 0 {
			t.Fatalf("%v", r)
		}
	}
}

func TestMarksCountUTF16Units(t *testing.T) {
	d := assertSound(t, "é 😀 le vieux texte reste ici\n", "é 😀 le neuf texte reste ici\n", DefaultOptions())
	for _, r := range d.Rows {
		if r.Kind == Added && (len(r.Marks) != 1 || r.Marks[0] != (Span{8, 12})) {
			t.Fatalf("%v", r.Marks)
		}
	}
}

func TestNoContextKeepsEveryLineAndNewOrDeletedFilesAreOneBlock(t *testing.T) {
	d := assertSound(t, numbered(50, nil), numbered(50, func(i int) string {
		if i == 25 {
			return "x"
		}
		return ""
	}), Options{Mode: Code})
	if len(d.Rows) != 51 {
		t.Fatalf("%d rows", len(d.Rows))
	}
	n := assertSound(t, "", "a\nb\n", DefaultOptions())
	if n.Added != 2 || n.Removed != 0 {
		t.Fatalf("%+v", n)
	}
	gone := assertSound(t, "a\nb\n", "", DefaultOptions())
	if gone.Removed != 2 {
		t.Fatalf("%+v", gone)
	}
	same := assertSound(t, "a\nb\n", "a\nb\n", DefaultOptions())
	if same.Added+same.Removed != 0 {
		t.Fatalf("%+v", same)
	}
}

func TestCRLFIsNotPartOfTheText(t *testing.T) {
	d := assertSound(t, "a\r\nb\r\n", "a\r\nc\r\n", DefaultOptions())
	for _, r := range d.Rows {
		if strings.ContainsAny(r.Text, "\r\n") {
			t.Fatalf("%q", r.Text)
		}
	}
}

func TestAnInsertedFunctionStartsAtItsSignature(t *testing.T) {
	before := "func a() {\n\treturn 1\n}\n\nfunc c() {\n\treturn 3\n}\n"
	after := "func a() {\n\treturn 1\n}\n\nfunc b() {\n\treturn 2\n}\n\nfunc c() {\n\treturn 3\n}\n"
	d := assertSound(t, before, after, Options{Mode: Code, MaxMarkTokens: 100})
	var added []string
	for _, r := range d.Rows {
		if r.Kind == Added {
			added = append(added, r.Text)
		}
	}
	if added[0] != "func b() {" {
		t.Fatalf("%q", added)
	}
}

func TestProseIgnoresHardWrapsAndMarksWholeWords(t *testing.T) {
	before := "Cells were measured every\nhour for three days.\n\nThe response was linear.\n"
	after := "Cells were measured every hour\nfor three days.\n\nThe growth was linear.\n"
	d := assertSound(t, before, after, Options{Mode: Prose, Context: Lines(3), MaxMarkTokens: 20_000})
	if d.Added != 1 || d.Removed != 1 {
		t.Fatalf("+%d -%d", d.Added, d.Removed)
	}
	for _, r := range d.Rows {
		if r.Kind == Added && fmt.Sprint(marked(r.Text, r.Marks)) != "[growth]" {
			t.Fatalf("%v", marked(r.Text, r.Marks))
		}
	}
}

func TestARewrittenParagraphLeavesKeptWordsUnmarked(t *testing.T) {
	before := "Search everything you saved without leaving the page you are on. Save any YouTube video in one click. Synthiz writes the summary for you.\n"
	after := "Save any YouTube video, article or podcast in one click and search it from any tab. Synthiz writes the summary for you, in your language.\n"
	d := assertSound(t, before, after, Options{Mode: Prose, MaxMarkTokens: 20_000})
	for _, r := range d.Rows {
		for _, m := range marked(r.Text, r.Marks) {
			if strings.Contains(m, "YouTube video") || strings.Contains(m, "Synthiz writes the summary") {
				t.Fatalf("kept words marked: %q", m)
			}
		}
	}
}

func TestALongChangeIsShownWithoutMarks(t *testing.T) {
	d := assertSound(t, "a b c d e\n", "a b x d e\n", Options{Mode: Code, MaxMarkTokens: 8})
	for _, r := range d.Rows {
		if len(r.Marks) > 0 {
			t.Fatalf("%v", r)
		}
	}
}

func TestAHundredThousandLinesStayFast(t *testing.T) {
	before := numbered(100_000, nil)
	after := numbered(100_000, func(i int) string {
		if i%997 == 0 {
			return fmt.Sprintf("other %d", i)
		}
		return ""
	})
	started := time.Now()
	d := assertSound(t, before, after, DefaultOptions())
	if time.Since(started) > 5*time.Second {
		t.Fatal(time.Since(started))
	}
	if d.Added != 100 {
		t.Fatalf("+%d", d.Added)
	}
}

func TestRewritingEveryLineAndALongLineStayFast(t *testing.T) {
	var b1, b2 strings.Builder
	for i := range 3000 {
		fmt.Fprintf(&b1, "alpha %d\n", i)
		fmt.Fprintf(&b2, "omega %d\n", i*7)
	}
	started := time.Now()
	assertSound(t, b1.String(), b2.String(), DefaultOptions())
	long := strings.Repeat("word ", 50_000)
	d := assertSound(t, long, strings.Replace(long, "word word", "word other", 1), DefaultOptions())
	if time.Since(started) > 5*time.Second {
		t.Fatal(time.Since(started))
	}
	if d.Added != 1 || d.Removed != 1 {
		t.Fatalf("+%d -%d", d.Added, d.Removed)
	}
}

func TestTheCheckerCatchesAWrongDiff(t *testing.T) {
	o := Options{Mode: Code, MaxMarkTokens: 100}
	good := Diff("a\nb\nc\n", "a\nx\nc\n", o)
	if v := violations("a\nb\nc\n", "a\nx\nc\n", o, good); len(v) > 0 {
		t.Fatal(v)
	}
	for _, spoil := range []func(*FileDiff){
		func(d *FileDiff) { d.Rows[2].Text += "!" },
		func(d *FileDiff) { d.Rows[3].Old++ },
		func(d *FileDiff) { d.Rows[2].Marks = []Span{{0, 9}} },
	} {
		bad := Diff("a\nb\nc\n", "a\nx\nc\n", o)
		spoil(&bad)
		if len(violations("a\nb\nc\n", "a\nx\nc\n", o, bad)) == 0 {
			t.Fatal("a wrong diff passed")
		}
	}
}

func TestProseKeepsMarkdownListsHeadingsAndTablesApart(t *testing.T) {
	before := "# Rules\n- Keep its words\n  and its tone.\n- Invent no fact.\n1. First\n| a | b |\n"
	after := "# Rules\n- Keep its words\n  and its tone.\n- Invent no fact or figure.\n1. First\n| a | c |\n"
	units := Units(before, Prose)
	want := []string{"# Rules", "- Keep its words and its tone.", "- Invent no fact.", "1. First", "| a | b |"}
	if fmt.Sprint(units) != fmt.Sprint(want) {
		t.Fatalf("%q", units)
	}
	d := assertSound(t, before, after, Options{Mode: Prose, MaxMarkTokens: 20_000})
	if d.Added != 2 || d.Removed != 2 {
		t.Fatalf("+%d -%d", d.Added, d.Removed)
	}
}
