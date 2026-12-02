import { Fragment, useEffect, useMemo, useState } from "react";

import type { CodeNote } from "./code";
import type { DiffRow, FileDiff, Utf16Span } from "./file-diff";
import { Half, InlineLine, SplitRow, Thread, defaultCodeLabels } from "./review-code";
import type { CodeComment, Line, Piece, ReviewCodeLabels } from "./review-code";
import { languageOf, tokenize } from "./syntax";
import type { Tok } from "./syntax";

export type DiffLayout = "inline" | "split" | "before" | "after";

export interface ReviewDiffProps {
  diff: FileDiff;
  /** One column, side by side, or one whole side: the old file or the new one. */
  layout?: DiffLayout;
  notes?: CodeNote[];
  onComment?: (comment: CodeComment) => Promise<void>;
  /** Folded lines are not in `diff`; the caller loads it again without folds. Absent: folds stay closed. */
  onUnfold?: () => void;
  labels?: Partial<ReviewCodeLabels>;
  className?: string;
  path?: string;
  language?: string;
}

type Item =
  | { type: "line"; line: Line }
  | { type: "pair"; key: string; left?: Line; right?: Line }
  | { type: "fold"; key: string; count: number }
  | { type: "note"; key: string; note: CodeNote };

interface SideSyntax {
  old: Map<number, Tok[]>;
  new: Map<number, Tok[]>;
}

function useSideSyntax(rows: DiffRow[], lang: string | null): SideSyntax | null {
  const sides = useMemo(() => {
    const old: [number, string][] = [];
    const neu: [number, string][] = [];
    for (const r of rows) {
      if (r.kind === "same" || r.kind === "removed") old.push([r.old, r.text]);
      if (r.kind === "same" || r.kind === "added") neu.push([r.new, r.text]);
    }
    return { old, neu };
  }, [rows]);
  const [syntax, setSyntax] = useState<{ for: typeof sides; value: SideSyntax } | null>(null);
  useEffect(() => {
    if (!lang) return;
    let alive = true;
    const side = (lines: [number, string][]) =>
      tokenize(lines.map(([, text]) => text).join("\n"), lang).then(
        (toks) => toks && new Map(lines.map(([n], i) => [n, toks[i] ?? []])),
      );
    Promise.all([side(sides.old), side(sides.neu)])
      .then(([old, neu]) => {
        if (alive && old && neu) setSyntax({ for: sides, value: { old, new: neu } });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sides, lang]);
  return syntax?.for === sides ? syntax.value : null;
}

export function markedPieces(text: string, toks: Tok[] | undefined, marks: Utf16Span[]): Piece[] {
  const runs: Tok[] = toks && toks.length > 0 && toks.map((t) => t.text).join("") === text ? toks : [{ text }];
  const out: Piece[] = [];
  let at = 0;
  for (const run of runs) {
    const start = at;
    const end = at + run.text.length;
    at = end;
    const cuts = new Set([start, end]);
    for (const m of marks) {
      if (m.from > start && m.from < end) cuts.add(m.from);
      if (m.to > start && m.to < end) cuts.add(m.to);
    }
    const sorted = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length - 1; i++) {
      const [a, b] = [sorted[i], sorted[i + 1]];
      const piece = run.text.slice(a - start, b - start);
      if (piece) out.push({ ...run, text: piece, marked: marks.some((m) => m.from <= a && b <= m.to) });
    }
  }
  return out;
}

function toLine(row: Exclude<DiffRow, { kind: "fold" }>, changeId: string, syntax: SideSyntax | null): Line {
  switch (row.kind) {
    case "same":
      return {
        key: `s${row.old}-${row.new}`,
        kind: "same",
        old: row.old,
        new: row.new,
        text: row.text,
        pieces: markedPieces(row.text, syntax?.new.get(row.new), []),
        changeId: `l${row.new}`,
      };
    case "removed":
      return {
        key: `r${row.old}`,
        kind: "removed",
        old: row.old,
        text: row.text,
        pieces: markedPieces(row.text, syntax?.old.get(row.old), row.marks),
        changeId,
      };
    case "added":
      return {
        key: `a${row.new}`,
        kind: "added",
        new: row.new,
        text: row.text,
        pieces: markedPieces(row.text, syntax?.new.get(row.new), row.marks),
        changeId,
      };
  }
}

export function diffItems(rows: DiffRow[], layout: DiffLayout, syntax: SideSyntax | null, notes: CodeNote[] = []): Item[] {
  const items: Item[] = [];
  const left = [...notes].sort((a, b) => a.line - b.line);
  const placeNotes = (upTo: number) => {
    while (left.length > 0 && left[0].line <= upTo) {
      const note = left.shift()!;
      items.push({ type: "note", key: `n${note.line}-${items.length}`, note });
    }
  };
  let change = 0;
  let inChange = false;
  let removed: Line[] = [];
  let added: Line[] = [];
  const flushPairs = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      const [l, r] = [removed[i], added[i]];
      items.push({ type: "pair", key: `p${l?.key ?? ""}${r?.key ?? ""}`, left: l, right: r });
    }
    const lastNew = added[added.length - 1]?.new;
    removed = [];
    added = [];
    if (lastNew !== undefined) placeNotes(lastNew);
  };
  for (const row of rows) {
    if (row.kind === "fold") {
      flushPairs();
      inChange = false;
      items.push({ type: "fold", key: `f${row.old}-${row.new}`, count: row.count });
      placeNotes(row.new + row.count - 1);
      continue;
    }
    if (row.kind === "same") {
      flushPairs();
      inChange = false;
      const line = toLine(row, "", syntax);
      items.push(layout === "split" ? { type: "pair", key: `p${line.key}`, left: line, right: line } : { type: "line", line });
      placeNotes(row.new);
      continue;
    }
    if (!inChange) {
      change += 1;
      inChange = true;
    }
    if ((layout === "before" && row.kind === "added") || (layout === "after" && row.kind === "removed")) continue;
    const line = toLine(row, `c${change}`, syntax);
    if (layout === "split") {
      (row.kind === "removed" ? removed : added).push(line);
      continue;
    }
    items.push({ type: "line", line });
    if (row.kind === "added") placeNotes(row.new);
  }
  flushPairs();
  for (const note of left) items.push({ type: "note", key: `n${note.line}-${items.length}`, note });
  return items;
}

/** Shows a diff computed ahead by `textdiff`: nothing is compared here. */
export function ReviewDiff({
  diff,
  layout = "inline",
  notes,
  onComment,
  onUnfold,
  labels: overrides,
  className,
  path,
  language,
}: ReviewDiffProps) {
  const labels = { ...defaultCodeLabels, ...overrides };
  const syntax = useSideSyntax(diff.rows, language ?? languageOf(path));
  const items = useMemo(() => diffItems(diff.rows, layout, syntax, notes), [diff.rows, layout, syntax, notes]);
  const [asking, setAsking] = useState<string | null>(null);
  const [sent, setSent] = useState<Record<string, string[]>>({});

  if (diff.added === 0 && diff.removed === 0 && layout !== "before" && layout !== "after") {
    return <p className={["lalt-review-code", "lalt-review-hint", className].filter(Boolean).join(" ")}>{labels.noChange}</p>;
  }

  const ask = onComment ? (line: Line) => () => setAsking((current) => (current === line.key ? null : line.key)) : undefined;
  const thread = (lines: (Line | undefined)[]) =>
    lines
      .filter((l): l is Line => !!l && (asking === l.key || !!sent[l.key]?.length))
      .map((l) => (
        <Thread
          key={`t${l.key}`}
          line={l}
          labels={labels}
          asking={asking === l.key}
          sent={sent[l.key] ?? []}
          onCancel={() => setAsking(null)}
          onSend={async (text) => {
            await onComment?.({
              changeId: l.changeId,
              before: l.kind === "added" ? "" : l.text,
              after: l.kind === "removed" ? "" : l.text,
              line: l.new ?? l.old ?? 0,
              text,
            });
            setSent((all) => ({ ...all, [l.key]: [...(all[l.key] ?? []), text] }));
            setAsking(null);
          }}
        />
      ));
  const single = layout === "before" || layout === "after";
  const side = layout === "before" ? "old" : "new";

  return (
    <div
      className={["lalt-review", "lalt-review-code", layout === "split" ? "lalt-review-code-split" : "", className]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="lalt-review-code-lines">
        {items.map((item) => {
          switch (item.type) {
            case "fold":
              return (
                <button
                  key={item.key}
                  type="button"
                  className="lalt-review-code-fold"
                  disabled={!onUnfold}
                  onClick={onUnfold}
                >
                  ⋯ {labels.unchanged(item.count)}
                </button>
              );
            case "note":
              return (
                <div key={item.key} className="lalt-review-code-note">
                  {item.note.author ? <strong>{item.note.author} : </strong> : null}
                  {item.note.text}
                </div>
              );
            case "pair":
              return (
                <Fragment key={item.key}>
                  <SplitRow left={item.left} right={item.right} labels={labels} ask={ask} />
                  {thread(item.left === item.right ? [item.left] : [item.left, item.right])}
                </Fragment>
              );
            case "line":
              return (
                <Fragment key={item.line.key}>
                  {single ? (
                    <div className="lalt-review-code-row lalt-review-code-single">
                      <Half line={item.line} side={side} labels={labels} ask={ask} />
                    </div>
                  ) : (
                    <InlineLine line={item.line} labels={labels} ask={ask} />
                  )}
                  {thread([item.line])}
                </Fragment>
              );
          }
        })}
      </div>
    </div>
  );
}
