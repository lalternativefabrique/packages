use std::borrow::Cow;
use std::ops::Range;

use imara_diff::{sources, Algorithm, Diff, InternedInput};

use crate::marks;
use crate::model::{FileDiff, Row, Utf16Span};
use crate::{Mode, Options};

pub fn build(before: &str, after: &str, options: &Options) -> FileDiff {
    let old_units = units(before, options.mode);
    let new_units = units(after, options.mode);
    let old_lines: Vec<&str> = old_units.iter().map(AsRef::as_ref).collect();
    let new_lines: Vec<&str> = new_units.iter().map(AsRef::as_ref).collect();

    let mut input: InternedInput<&str> = InternedInput::default();
    input.reserve(old_lines.len() as u32, new_lines.len() as u32);
    input.update_before(old_lines.iter().copied());
    input.update_after(new_lines.iter().copied());
    let mut diff = Diff::compute(Algorithm::Histogram, &input);
    match options.mode {
        Mode::Code => diff.postprocess_lines(&input),
        Mode::Prose => diff.postprocess_no_heuristic(&input),
    }

    let mut out = Rows {
        rows: Vec::new(),
        old: &old_lines,
        new: &new_lines,
        context: options.context,
    };
    let (mut old_at, mut new_at) = (0u32, 0u32);
    let mut first = true;
    for hunk in diff.hunks() {
        out.unchanged(old_at, new_at, hunk.before.start - old_at, first, false);
        first = false;
        out.change(hunk.before.clone(), hunk.after.clone(), options);
        old_at = hunk.before.end;
        new_at = hunk.after.end;
    }
    out.unchanged(old_at, new_at, old_lines.len() as u32 - old_at, first, true);

    FileDiff {
        added: diff.count_additions(),
        removed: diff.count_removals(),
        rows: out.rows,
    }
}

struct Rows<'a> {
    rows: Vec<Row>,
    old: &'a [&'a str],
    new: &'a [&'a str],
    context: Option<u32>,
}

impl Rows<'_> {
    fn unchanged(&mut self, old_at: u32, new_at: u32, count: u32, leading: bool, trailing: bool) {
        let (head, tail) = match self.context {
            None => (count, 0),
            Some(c) => (if leading { 0 } else { c }, if trailing { 0 } else { c }),
        };
        if count <= head.saturating_add(tail).saturating_add(1) {
            self.same(old_at, new_at, 0..count);
            return;
        }
        self.same(old_at, new_at, 0..head);
        self.rows.push(Row::Fold {
            old: old_at + head + 1,
            new: new_at + head + 1,
            count: count - head - tail,
        });
        self.same(old_at, new_at, count - tail..count);
    }

    fn same(&mut self, old_at: u32, new_at: u32, offsets: Range<u32>) {
        for i in offsets {
            self.rows.push(Row::Same {
                old: old_at + i + 1,
                new: new_at + i + 1,
                text: bare(self.old[(old_at + i) as usize]).to_string(),
            });
        }
    }

    fn change(&mut self, before: Range<u32>, after: Range<u32>, options: &Options) {
        let removed = &self.old[before.start as usize..before.end as usize];
        let added = &self.new[after.start as usize..after.end as usize];
        let (removed_marks, added_marks) = marks::of_change(removed, added, options);
        for (i, line) in removed.iter().enumerate() {
            self.rows.push(Row::Removed {
                old: before.start + i as u32 + 1,
                text: bare(line).to_string(),
                marks: spans_at(&removed_marks, i),
            });
        }
        for (i, line) in added.iter().enumerate() {
            self.rows.push(Row::Added {
                new: after.start + i as u32 + 1,
                text: bare(line).to_string(),
                marks: spans_at(&added_marks, i),
            });
        }
    }
}

fn spans_at(marks: &[Vec<Utf16Span>], line: usize) -> Vec<Utf16Span> {
    marks.get(line).cloned().unwrap_or_default()
}

/// In prose a unit is a paragraph: hard wraps inside it, as text extracted
/// from a PDF carries, are not changes. A blank line ends it, and a markdown
/// list item, heading, quote or table row starts a new one.
fn units(text: &str, mode: Mode) -> Vec<Cow<'_, str>> {
    match mode {
        Mode::Code => sources::lines(text).map(Cow::Borrowed).collect(),
        Mode::Prose => {
            let mut out = Vec::new();
            let mut words: Vec<&str> = Vec::new();
            for line in text.split('\n') {
                if line.trim().is_empty() || starts_block(line) {
                    if !words.is_empty() {
                        out.push(Cow::Owned(words.join(" ")));
                        words.clear();
                    }
                    if line.trim().is_empty() {
                        continue;
                    }
                }
                words.extend(line.split_whitespace());
            }
            if !words.is_empty() {
                out.push(Cow::Owned(words.join(" ")));
            }
            out
        }
    }
}

/// Whether a prose line starts a new unit: a markdown list item, heading, quote or table row.
pub fn starts_block(line: &str) -> bool {
    let l = line.trim_start();
    if l.starts_with('|') || l.starts_with("> ") {
        return true;
    }
    let mut chars = l.chars();
    if let (Some(c), Some(next)) = (chars.next(), chars.next()) {
        if "-*+".contains(c) && next.is_whitespace() {
            return true;
        }
    }
    let hashes = l.len() - l.trim_start_matches('#').len();
    if (1..=6).contains(&hashes) && l[hashes..].starts_with(' ') {
        return true;
    }
    let digits = l.len() - l.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    (1..=3).contains(&digits) && (l[digits..].starts_with(". ") || l[digits..].starts_with(") "))
}

pub(crate) fn bare(line: &str) -> &str {
    let line = line.strip_suffix('\n').unwrap_or(line);
    line.strip_suffix('\r').unwrap_or(line)
}
