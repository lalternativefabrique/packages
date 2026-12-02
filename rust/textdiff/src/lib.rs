mod marks;
mod model;
mod rows;

pub use model::{FileDiff, Row, Utf16Span};
pub use rows::starts_block;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Mode {
    #[default]
    Code,
    Prose,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Options {
    pub mode: Mode,
    /// Unchanged lines kept around each change; `None` keeps every line.
    pub context: Option<u32>,
    /// Above this many words in a change, its lines are shown without marks.
    pub max_mark_tokens: usize,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            mode: Mode::Code,
            context: Some(3),
            max_mark_tokens: 20_000,
        }
    }
}

pub fn diff(before: &str, after: &str, options: &Options) -> FileDiff {
    rows::build(before, after, options)
}
