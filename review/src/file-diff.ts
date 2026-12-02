/** Offsets in UTF-16 code units, the unit of `String.prototype.slice`. */
export interface Utf16Span {
  from: number;
  to: number;
}

/** A row of `textdiff`'s output: the diff is computed ahead, this package only shows it. */
export type DiffRow =
  | { kind: "same"; old: number; new: number; text: string }
  | { kind: "removed"; old: number; text: string; marks: Utf16Span[] }
  | { kind: "added"; new: number; text: string; marks: Utf16Span[] }
  | { kind: "fold"; old: number; new: number; count: number };

export interface FileDiff {
  added: number;
  removed: number;
  rows: DiffRow[];
}
