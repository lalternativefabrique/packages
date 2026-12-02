use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub added: u32,
    pub removed: u32,
    pub rows: Vec<Row>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Row {
    Same {
        old: u32,
        new: u32,
        text: String,
    },
    Removed {
        old: u32,
        text: String,
        marks: Vec<Utf16Span>,
    },
    Added {
        new: u32,
        text: String,
        marks: Vec<Utf16Span>,
    },
    Fold {
        old: u32,
        new: u32,
        count: u32,
    },
}

/// Offsets count UTF-16 code units, the unit of `String.prototype.slice` in
/// JavaScript, which renders these rows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Utf16Span {
    pub from: u32,
    pub to: u32,
}
