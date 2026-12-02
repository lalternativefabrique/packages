mod support;

use std::time::Instant;

use support::assert_sound;
use textdiff::{Mode, Options, Row};

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }
    fn pick<'a>(&mut self, items: &[&'a str]) -> &'a str {
        items[self.below(items.len())]
    }
}

const CODE: &[&str] = &[
    "fn main() {",
    "    let x = compute(42);",
    "}",
    "",
    "export const total = items.reduce((n, i) => n + i.price, 0)",
    "import { useState } from 'react'",
    "func (s *Server) Handle(w http.ResponseWriter, r *http.Request) {",
    "\treturn nil, fmt.Errorf(\"no %s\", name)",
    "def area(r: float) -> float:",
    "    return math.pi * r ** 2",
    "SELECT id, name FROM users WHERE active = true;",
    "  image: rg.fr-par.scw.cloud/lalter/core:20261202",
    "{\"name\": \"textdiff\", \"version\": \"0.1.0\"}",
    "# Title with émoji 🚀",
    "| col a | col b |",
    "a,b,\"c, d\",é",
    "    // comment with trailing space ",
    "<div className=\"p-4\">{children}</div>",
    "}",
    "}",
    "",
];

const WORDS: &[&str] = &[
    "the",
    "cells",
    "grew",
    "faster",
    "dose",
    "µM",
    "p",
    "<",
    "0.05",
    "résultat",
    "été",
    "e\u{301}",
    "naïve",
    "Straße",
    "数据",
    "分析",
    "مرحبا",
    "שלום",
    "👩‍🔬",
    "🧪",
    "—",
    "«",
    "»",
    "(",
    ")",
    "Fig.",
    "3",
    "et",
    "al.",
    "2026",
    "l'étude",
    "don't",
    "x²",
    "∑",
    "\t",
    "  ",
];

fn code_text(rng: &mut Rng) -> Vec<String> {
    (0..rng.below(60))
        .map(|_| rng.pick(CODE).to_string())
        .collect()
}

fn prose_text(rng: &mut Rng) -> Vec<String> {
    let mut lines = Vec::new();
    for _ in 0..rng.below(12) {
        for _ in 0..1 + rng.below(4) {
            let words: Vec<&str> = (0..1 + rng.below(14)).map(|_| rng.pick(WORDS)).collect();
            lines.push(words.join(" "));
        }
        lines.push(String::new());
    }
    lines
}

fn mutate(rng: &mut Rng, lines: &[String], pool: &[&str]) -> Vec<String> {
    let mut out = lines.to_vec();
    for _ in 0..rng.below(6) {
        let at = rng.below(out.len() + 1);
        match rng.below(5) {
            0 => out.insert(at, rng.pick(pool).to_string()),
            1 if at < out.len() => {
                out.remove(at);
            }
            2 if at < out.len() => {
                let mut words: Vec<String> = out[at].split(' ').map(str::to_string).collect();
                let w = rng.below(words.len());
                words[w] = rng.pick(WORDS).to_string();
                out[at] = words.join(" ");
            }
            3 if at < out.len() => out[at].push_str(rng.pick(WORDS)),
            _ if at < out.len() => {
                let line = out.remove(at);
                let to = rng.below(out.len() + 1);
                out.insert(to, line);
            }
            _ => {}
        }
    }
    out
}

fn join(rng: &mut Rng, lines: &[String]) -> String {
    let crlf = rng.below(5) == 0;
    let mut text = lines.join(if crlf { "\r\n" } else { "\n" });
    if !lines.is_empty() && rng.below(4) != 0 {
        text.push_str(if crlf { "\r\n" } else { "\n" });
    }
    text
}

#[test]
fn every_random_change_rebuilds_both_sides_and_keeps_marks_in_bounds() {
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    let contexts = [None, Some(0), Some(1), Some(3), Some(10)];
    for _ in 0..4000 {
        let mode = if rng.below(2) == 0 {
            Mode::Code
        } else {
            Mode::Prose
        };
        let base = match rng.below(2) {
            0 => code_text(&mut rng),
            _ => prose_text(&mut rng),
        };
        let pool: &[&str] = if rng.below(2) == 0 { CODE } else { WORDS };
        let changed = mutate(&mut rng, &base, pool);
        let before = join(&mut rng, &base);
        let after = join(&mut rng, &changed);
        let options = Options {
            mode,
            context: contexts[rng.below(contexts.len())],
            max_mark_tokens: if rng.below(10) == 0 { 8 } else { 20_000 },
        };
        assert_sound(&before, &after, &options);
        assert_sound(&after, &before, &options);
        assert_sound(&before, &before, &options);
    }
}

#[test]
fn edge_inputs_are_sound() {
    let cases: &[(&str, &str)] = &[
        ("", ""),
        ("", "\n"),
        ("\n", ""),
        ("a", "a\n"),
        ("a\r\n", "a\n"),
        ("\n\n\n", "\n\n"),
        ("   \n\t\n", "\n"),
        ("x", "y"),
        ("é", "e\u{301}"),
        ("👩‍🔬 a", "👩‍🔬 b"),
        ("a\rb\n", "a\rc\n"),
        ("\u{feff}title\n", "title\n"),
    ];
    for mode in [Mode::Code, Mode::Prose] {
        for context in [None, Some(0), Some(3)] {
            let options = Options {
                mode,
                context,
                ..Options::default()
            };
            for (before, after) in cases {
                assert_sound(before, after, &options);
                assert_sound(after, before, &options);
            }
        }
    }
}

#[test]
fn a_very_long_line_is_marked_without_slowing_down() {
    let before = "word ".repeat(50_000);
    let after = before.replacen("word word", "word other", 1);
    let started = Instant::now();
    let d = assert_sound(&before, &after, &Options::default());
    assert!(started.elapsed().as_secs() < 5, "{:?}", started.elapsed());
    assert_eq!((d.added, d.removed), (1, 1));
}

#[test]
fn a_hundred_thousand_lines_with_scattered_changes_stay_fast() {
    let before: String = (0..100_000)
        .map(|i| format!("line {i} = value({i});\n"))
        .collect();
    let after: String = (0..100_000)
        .map(|i| {
            if i % 997 == 0 {
                format!("line {i} = other({i});\n")
            } else {
                format!("line {i} = value({i});\n")
            }
        })
        .collect();
    let started = Instant::now();
    let d = assert_sound(&before, &after, &Options::default());
    assert!(started.elapsed().as_secs() < 5, "{:?}", started.elapsed());
    assert_eq!(d.added, 101);
    assert!(
        d.rows
            .iter()
            .filter(|r| matches!(r, Row::Fold { .. }))
            .count()
            > 90
    );
}

#[test]
fn rewriting_every_line_stays_sound_and_fast() {
    let before: String = (0..3000).map(|i| format!("alpha {i}\n")).collect();
    let after: String = (0..3000).map(|i| format!("omega {}\n", i * 7)).collect();
    let started = Instant::now();
    assert_sound(&before, &after, &Options::default());
    assert!(started.elapsed().as_secs() < 5, "{:?}", started.elapsed());
}

#[test]
fn the_checker_catches_a_wrong_diff() {
    use support::violations;
    let options = Options {
        context: None,
        ..Options::default()
    };
    let good = textdiff::diff("a\nb\nc\n", "a\nx\nc\n", &options);
    assert!(violations("a\nb\nc\n", "a\nx\nc\n", &options, &good).is_empty());

    let mut wrong_text = good.clone();
    if let Row::Added { text, .. } = &mut wrong_text.rows[2] {
        text.push('!');
    }
    assert!(!violations("a\nb\nc\n", "a\nx\nc\n", &options, &wrong_text).is_empty());

    let mut wrong_number = good.clone();
    if let Row::Same { old, .. } = &mut wrong_number.rows[3] {
        *old += 1;
    }
    assert!(!violations("a\nb\nc\n", "a\nx\nc\n", &options, &wrong_number).is_empty());

    let mut wrong_mark = good;
    if let Row::Added { marks, .. } = &mut wrong_mark.rows[2] {
        marks.push(textdiff::Utf16Span { from: 0, to: 9 });
    }
    assert!(!violations("a\nb\nc\n", "a\nx\nc\n", &options, &wrong_mark).is_empty());
}
