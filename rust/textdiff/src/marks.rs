use imara_diff::{Algorithm, Diff, InternedInput};

use crate::model::Utf16Span;
use crate::rows::bare;
use crate::{Mode, Options};

const LINE_BREAK: &str = "\n";

type LineMarks = Vec<Vec<Utf16Span>>;

struct Token<'a> {
    text: &'a str,
    line: usize,
    from: u32,
    to: u32,
}

impl Token<'_> {
    fn blank(&self) -> bool {
        self.text.trim().is_empty()
    }

    fn weight(&self) -> usize {
        self.text.chars().filter(|c| !c.is_whitespace()).count()
    }
}

pub fn of_change(removed: &[&str], added: &[&str], options: &Options) -> (LineMarks, LineMarks) {
    if removed.is_empty() || added.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let old = tokens(removed, options.mode);
    let new = tokens(added, options.mode);
    if old.len() + new.len() > options.max_mark_tokens {
        return (Vec::new(), Vec::new());
    }

    let mut input: InternedInput<&str> = InternedInput::default();
    input.reserve(old.len() as u32, new.len() as u32);
    input.update_before(old.iter().map(|t| t.text));
    input.update_after(new.iter().map(|t| t.text));
    let mut diff = Diff::compute(Algorithm::Myers, &input);
    diff.postprocess_no_heuristic(&input);

    let changed_old: Vec<bool> = (0..old.len() as u32).map(|i| diff.is_removed(i)).collect();
    let changed_new: Vec<bool> = (0..new.len() as u32).map(|i| diff.is_added(i)).collect();
    if !similar_enough(&old, &changed_old, &new, &changed_new, options.mode) {
        return (Vec::new(), Vec::new());
    }
    (
        spans(&old, &changed_old, removed.len()),
        spans(&new, &changed_new, added.len()),
    )
}

fn similar_enough(
    old: &[Token],
    changed_old: &[bool],
    new: &[Token],
    changed_new: &[bool],
    mode: Mode,
) -> bool {
    let min_shared = match mode {
        Mode::Code => 0.3,
        Mode::Prose => 0.15,
    };
    let weigh = |tokens: &[Token], changed: &[bool], want: bool| -> usize {
        tokens
            .iter()
            .zip(changed)
            .filter(|(_, &c)| c == want)
            .map(|(t, _)| t.weight())
            .sum()
    };
    let shared = weigh(old, changed_old, false);
    let longest =
        (shared + weigh(old, changed_old, true)).max(shared + weigh(new, changed_new, true));
    longest > 0 && shared as f64 / longest as f64 >= min_shared
}

fn spans(tokens: &[Token], changed: &[bool], lines: usize) -> LineMarks {
    let mut marks: LineMarks = vec![Vec::new(); lines];
    let mut run: Option<(usize, u32, u32)> = None;
    fn close(run: &mut Option<(usize, u32, u32)>, marks: &mut LineMarks) {
        if let Some((line, from, to)) = run.take() {
            marks[line].push(Utf16Span { from, to });
        }
    }
    for (token, &is_changed) in tokens.iter().zip(changed) {
        let extends = matches!(run, Some((line, _, _)) if line == token.line);
        if !is_changed || !extends {
            close(&mut run, &mut marks);
        }
        if !is_changed || token.blank() {
            continue;
        }
        run = match run {
            Some((line, from, _)) => Some((line, from, token.to)),
            None => Some((token.line, token.from, token.to)),
        };
    }
    close(&mut run, &mut marks);
    marks
}

fn tokens<'a>(lines: &[&'a str], mode: Mode) -> Vec<Token<'a>> {
    let mut out = Vec::new();
    for (line, raw) in lines.iter().enumerate() {
        if line > 0 {
            out.push(Token {
                text: LINE_BREAK,
                line,
                from: 0,
                to: 0,
            });
        }
        let text = bare(raw);
        let mut utf16 = 0u32;
        let mut chars = text.char_indices().peekable();
        while let Some((i, c)) = chars.next() {
            let class = class_of(c, mode);
            let mut end = i + c.len_utf8();
            if class != Class::Single {
                while let Some(&(j, next)) = chars.peek() {
                    if class_of(next, mode) != class {
                        break;
                    }
                    end = j + next.len_utf8();
                    chars.next();
                }
            }
            let piece = &text[i..end];
            let width = piece.encode_utf16().count() as u32;
            out.push(Token {
                text: piece,
                line,
                from: utf16,
                to: utf16 + width,
            });
            utf16 += width;
        }
    }
    out
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Class {
    Space,
    Word,
    Single,
}

fn class_of(c: char, mode: Mode) -> Class {
    if c.is_whitespace() {
        return Class::Space;
    }
    match mode {
        Mode::Prose => Class::Word,
        Mode::Code if c.is_alphanumeric() || c == '_' || c == '$' => Class::Word,
        Mode::Code => Class::Single,
    }
}
