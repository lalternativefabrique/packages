import { Fragment, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";

import { codeRows } from "./code";
import type { CodeNote, CodeRow } from "./code";
import { wordParts } from "./diff";
import type { Part } from "./diff";
import { blockColours, languageOf, paint, tokenize } from "./syntax";
import type { Tok } from "./syntax";

export interface ReviewCodeLabels {
  comment: string;
  commentLine: (line: number) => string;
  send: string;
  cancel: string;
  sent: string;
  commentPlaceholder: string;
  unchanged: (n: number) => string;
  noChange: string;
}

export const defaultCodeLabels: ReviewCodeLabels = {
  comment: "Commenter",
  commentLine: (line) => `Commenter la ligne ${line}`,
  send: "Envoyer",
  cancel: "Annuler",
  sent: "Envoyé",
  commentPlaceholder: "Ce qui doit changer ici…",
  unchanged: (n) => `${n} ligne${n > 1 ? "s" : ""} inchangée${n > 1 ? "s" : ""}`,
  noChange: "Aucun changement.",
};

export interface CodeComment {
  /** The change the line belongs to, or `l<line>` for an unchanged line. */
  changeId: string;
  /** The line as it was; empty for an added line. */
  before: string;
  /** The line as it is; empty for a removed line. */
  after: string;
  /** The line in the new version, or in the old one for a removed line. */
  line: number;
  text: string;
}

export interface ReviewCodeProps {
  before: string;
  after: string;
  /** Unchanged lines kept around each change; longer runs fold. */
  context?: number;
  notes?: CodeNote[];
  /** Sends a comment on one line. Absent: no comment button. */
  onComment?: (comment: CodeComment) => Promise<void>;
  labels?: Partial<ReviewCodeLabels>;
  className?: string;
  /** The file's path: its extension picks the syntax colours. */
  path?: string;
  /** A Shiki language id, over the one the path gives. */
  language?: string;
  /** One column, or the old code on the left and the new on the right. */
  layout?: "inline" | "split";
}

interface Syntax {
  before: Tok[][];
  after: Tok[][];
}

function useSyntax(before: string, after: string, lang: string | null): Syntax | null {
  const [syntax, setSyntax] = useState<{ key: string; value: Syntax } | null>(null);
  const key = `${lang}\u0000${before}\u0000${after}`;
  useEffect(() => {
    if (!lang) return;
    let alive = true;
    Promise.all([tokenize(before, lang), tokenize(after, lang)])
      .then(([b, a]) => {
        if (alive && b && a) setSyntax({ key, value: { before: b, after: a } });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [before, after, lang, key]);
  return syntax?.key === key ? syntax.value : null;
}

export interface Piece extends Tok {
  marked: boolean;
}

/** One line of the file as shown: where it sits on each side and its coloured, marked runs. */
export interface Line {
  key: string;
  kind: "same" | "removed" | "added";
  old?: number;
  new?: number;
  text: string;
  pieces: Piece[];
  changeId: string;
}

function tokenStyle(t: Tok): CSSProperties | undefined {
  if (!t.light && !t.dark) return undefined;
  return { "--lalt-review-tok-light": t.light, "--lalt-review-tok-dark": t.dark } as CSSProperties;
}

function byLine(pieces: Piece[]): Piece[][] {
  const lines: Piece[][] = [[]];
  for (const p of pieces) {
    const cut = p.text.split("\n");
    cut.forEach((text, i) => {
      if (i > 0) lines.push([]);
      if (text) lines[lines.length - 1].push({ ...p, text });
    });
  }
  if (lines.length > 1 && lines[lines.length - 1].length === 0) lines.pop();
  return lines;
}

function sameLine(row: Extract<CodeRow, { kind: "same" }>, syntax: Syntax | null): Line {
  const tokens = syntax?.after[row.new - 1];
  return {
    key: `s${row.old}-${row.new}`,
    kind: "same",
    old: row.old,
    new: row.new,
    text: row.text,
    pieces: tokens ? tokens.map((t) => ({ ...t, marked: false })) : [{ text: row.text, marked: false }],
    changeId: `l${row.new}`,
  };
}

function changeLines(c: Extract<CodeRow, { kind: "change" }>, syntax: Syntax | null): { removed: Line[]; added: Line[] } {
  const parts = wordParts(c.before, c.after, "code");
  const worth = similarEnough(parts);
  const side = (hide: Part["kind"], kind: "removed" | "added", from: number, count: number, text: string, lines: Tok[][] | null) => {
    const kept = parts.filter((p) => p.kind !== hide);
    const mark = (p: Part) => worth && p.kind === kind && p.text.trim() !== "";
    const colours = blockColours(lines, from, count, text);
    const painted = colours ? paint(colours, kept) : null;
    const pieces: Piece[] = painted
      ? painted.map((p) => ({ text: p.text, light: p.light, dark: p.dark, marked: mark(p.mark) }))
      : kept.map((p) => ({ text: p.text, marked: mark(p) }));
    const texts = text.split("\n");
    return byLine(pieces)
      .slice(0, count)
      .map((linePieces, i): Line => ({
        key: `${kind}${c.id}-${i}`,
        kind,
        ...(kind === "removed" ? { old: from + i } : { new: from + i }),
        text: texts[i] ?? "",
        pieces: linePieces,
        changeId: c.id,
      }));
  };
  return {
    removed: c.oldCount > 0 ? side("added", "removed", c.oldFrom, c.oldCount, c.before, syntax?.before ?? null) : [],
    added: c.newCount > 0 ? side("removed", "added", c.newFrom, c.newCount, c.after, syntax?.after ?? null) : [],
  };
}

/** A file's change read as code: line numbers, folded context, notes, a comment on any line. */
export function ReviewCode({
  before,
  after,
  context = 3,
  notes,
  onComment,
  labels: overrides,
  className,
  path,
  language,
  layout = "inline",
}: ReviewCodeProps) {
  const labels = { ...defaultCodeLabels, ...overrides };
  const rows = useMemo(() => codeRows(before, after, context, notes), [before, after, context, notes]);
  const syntax = useSyntax(before, after, language ?? languageOf(path));
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [asking, setAsking] = useState<string | null>(null);
  const [sent, setSent] = useState<Record<string, string[]>>({});

  if (before === after) {
    return <p className={["lalt-review-code", "lalt-review-hint", className].filter(Boolean).join(" ")}>{labels.noChange}</p>;
  }

  const split = layout === "split";
  const ask = onComment
    ? (line: Line) => () => setAsking((current) => (current === line.key ? null : line.key))
    : undefined;
  const thread = (lines: Line[]) =>
    lines
      .filter((l) => asking === l.key || sent[l.key]?.length)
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
  const sames = (same: Extract<CodeRow, { kind: "same" }>[]) =>
    same.map((s) => {
      const line = sameLine(s, syntax);
      return (
        <Fragment key={line.key}>
          {split ? (
            <SplitRow left={line} right={line} labels={labels} ask={ask} />
          ) : (
            <InlineLine line={line} labels={labels} ask={ask} />
          )}
          {thread([line])}
        </Fragment>
      );
    });

  return (
    <div className={["lalt-review", "lalt-review-code", split ? "lalt-review-code-split" : "", className].filter(Boolean).join(" ")}>
      <div className="lalt-review-code-lines">
        {rows.map((r) => {
          switch (r.kind) {
            case "same":
              return sames([r]);
            case "fold":
              return open[r.key] ? (
                sames(r.rows)
              ) : (
                <button
                  key={r.key}
                  type="button"
                  className="lalt-review-code-fold"
                  onClick={() => setOpen((all) => ({ ...all, [r.key]: true }))}
                >
                  ⋯ {labels.unchanged(r.rows.length)}
                </button>
              );
            case "note":
              return (
                <div key={r.key} className="lalt-review-code-note">
                  {r.note.author ? <strong>{r.note.author} : </strong> : null}
                  {r.note.text}
                </div>
              );
            case "change": {
              const { removed, added } = changeLines(r, syntax);
              if (!split) {
                return (
                  <Fragment key={r.key}>
                    {[...removed, ...added].map((l) => (
                      <Fragment key={l.key}>
                        <InlineLine line={l} labels={labels} ask={ask} />
                        {thread([l])}
                      </Fragment>
                    ))}
                  </Fragment>
                );
              }
              const pairs = Math.max(removed.length, added.length);
              return (
                <Fragment key={r.key}>
                  {Array.from({ length: pairs }, (_, i) => (
                    <Fragment key={`${r.key}-${i}`}>
                      <SplitRow left={removed[i]} right={added[i]} labels={labels} ask={ask} />
                      {thread([removed[i], added[i]].filter((l): l is Line => !!l))}
                    </Fragment>
                  ))}
                </Fragment>
              );
            }
          }
        })}
      </div>
    </div>
  );
}

const SIGN = { same: "", removed: "−", added: "+" } as const;

function Pieces({ line }: { line: Line }) {
  return (
    <>
      {line.pieces.map((p, i) =>
        p.marked ? (
          <mark key={i} className={`lalt-review-word-${line.kind} lalt-review-tok`} style={tokenStyle(p)}>
            {p.text}
          </mark>
        ) : (
          <span key={i} className="lalt-review-tok" style={tokenStyle(p)}>
            {p.text}
          </span>
        ),
      )}
    </>
  );
}

function AddComment({ line, labels, ask }: { line: Line; labels: ReviewCodeLabels; ask?: (line: Line) => () => void }) {
  if (!ask) return null;
  return (
    <button
      type="button"
      className="lalt-review-code-add"
      aria-label={labels.commentLine(line.new ?? line.old ?? 0)}
      title={labels.comment}
      onClick={ask(line)}
    >
      +
    </button>
  );
}

export function InlineLine({ line, labels, ask }: { line: Line; labels: ReviewCodeLabels; ask?: (line: Line) => () => void }) {
  return (
    <div className={`lalt-review-code-line${line.kind === "same" ? "" : ` lalt-review-code-${line.kind}`}`}>
      <span className="lalt-review-code-num">{line.old ?? ""}</span>
      <span className="lalt-review-code-num">{line.new ?? ""}</span>
      <span className="lalt-review-code-sign">
        <AddComment line={line} labels={labels} ask={ask} />
        {SIGN[line.kind]}
      </span>
      <span className="lalt-review-code-text">
        <Pieces line={line} />
      </span>
    </div>
  );
}

export function Half({
  line,
  side,
  labels,
  ask,
}: {
  line?: Line;
  side: "old" | "new";
  labels: ReviewCodeLabels;
  ask?: (line: Line) => () => void;
}) {
  if (!line) return <div className="lalt-review-code-half lalt-review-code-empty" />;
  return (
    <div className={`lalt-review-code-half${line.kind === "same" ? "" : ` lalt-review-code-${line.kind}`}`}>
      <span className="lalt-review-code-num">{side === "old" ? line.old : line.new}</span>
      <span className="lalt-review-code-sign">
        {side === "new" || line.kind === "removed" ? <AddComment line={line} labels={labels} ask={ask} /> : null}
        {SIGN[line.kind]}
      </span>
      <span className="lalt-review-code-text">
        <Pieces line={line} />
      </span>
    </div>
  );
}

export function SplitRow({
  left,
  right,
  labels,
  ask,
}: {
  left?: Line;
  right?: Line;
  labels: ReviewCodeLabels;
  ask?: (line: Line) => () => void;
}) {
  return (
    <div className="lalt-review-code-row">
      <Half line={left} side="old" labels={labels} ask={ask} />
      <Half line={right} side="new" labels={labels} ask={ask} />
    </div>
  );
}

export function Thread({
  line,
  labels,
  asking,
  sent,
  onCancel,
  onSend,
}: {
  line: Line;
  labels: ReviewCodeLabels;
  asking: boolean;
  sent: string[];
  onCancel: () => void;
  onSend: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    const said = text.trim();
    if (!said) return;
    setSending(true);
    setError(null);
    try {
      await onSend(said);
      setText("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="lalt-review-code-thread">
      {sent.map((s, i) => (
        <div key={i} className="lalt-review-code-note lalt-review-code-sent">
          <strong>{labels.sent} : </strong>
          {s}
        </div>
      ))}
      {asking ? (
        <div className="lalt-review-code-ask">
          <textarea
            autoFocus
            rows={1}
            value={text}
            aria-label={labels.commentLine(line.new ?? line.old ?? 0)}
            placeholder={labels.commentPlaceholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
              if (e.key === "Escape") onCancel();
            }}
          />
          <button type="button" className="lalt-review-btn" onClick={onCancel}>
            {labels.cancel}
          </button>
          <button
            type="button"
            className="lalt-review-btn lalt-review-btn-primary"
            disabled={sending || !text.trim()}
            onClick={() => void send()}
          >
            {labels.send}
          </button>
          {error ? <div className="lalt-review-error">{error}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

// Words are marked only when the old and new lines still share some of their
// text: in a block rewritten from scratch every word would light up, which
// says nothing the line colour does not already say.
export function similarEnough(parts: Part[]): boolean {
  const size = (kind: Part["kind"]) =>
    parts.filter((p) => p.kind === kind).reduce((n, p) => n + p.text.replace(/\s+/g, "").length, 0);
  const same = size("same");
  const longest = Math.max(same + size("removed"), same + size("added"));
  return longest > 0 && same / longest >= 0.3;
}
