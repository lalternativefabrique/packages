import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FileDiff } from "./file-diff";
import { ReviewDiff, diffItems, markedPieces } from "./review-diff";

const diff: FileDiff = {
  added: 1,
  removed: 1,
  rows: [
    { kind: "fold", old: 1, new: 1, count: 36 },
    { kind: "same", old: 37, new: 37, text: "const a = 1" },
    { kind: "removed", old: 38, text: 'matches: ["*://*.youtube.com/*"],', marks: [{ from: 11, to: 12 }] },
    { kind: "added", new: 38, text: 'matches: ["https://*.youtube.com/*"],', marks: [{ from: 11, to: 16 }] },
    { kind: "same", old: 39, new: 39, text: "const b = 2" },
  ],
};

afterEach(cleanup);

describe("markedPieces", () => {
  it("cuts syntax runs at mark edges and keeps each run's colour", () => {
    const pieces = markedPieces("let héllo = 😀x", [{ text: "let ", light: "#a" }, { text: "héllo = 😀x" }], [{ from: 4, to: 9 }, { from: 12, to: 14 }]);
    expect(pieces.map((p) => [p.text, p.marked, p.light ?? null])).toEqual([
      ["let ", false, "#a"],
      ["héllo", true, null],
      [" = ", false, null],
      ["😀", true, null],
      ["x", false, null],
    ]);
  });

  it("ignores colours that do not spell the line", () => {
    expect(markedPieces("abc", [{ text: "xyz", light: "#a" }], [])).toEqual([{ text: "abc", marked: false }]);
  });
});

describe("diffItems", () => {
  it("pairs removed and added lines side by side", () => {
    const items = diffItems(diff.rows, "split", null);
    expect(items.map((i) => i.type)).toEqual(["fold", "pair", "pair", "pair"]);
    const change = items[2];
    expect(change.type === "pair" && [change.left?.old, change.right?.new]).toEqual([38, 38]);
  });

  it("shows one whole side for before and after", () => {
    const text = (layout: "before" | "after") =>
      diffItems(diff.rows, layout, null).flatMap((i) => (i.type === "line" ? [i.line.text] : []));
    expect(text("before")).toEqual(["const a = 1", 'matches: ["*://*.youtube.com/*"],', "const b = 2"]);
    expect(text("after")).toEqual(["const a = 1", 'matches: ["https://*.youtube.com/*"],', "const b = 2"]);
  });

  it("places a note after the line it is about", () => {
    const items = diffItems(diff.rows, "inline", null, [{ line: 38, text: "why https" }]);
    const at = items.findIndex((i) => i.type === "note");
    expect(items[at - 1]).toMatchObject({ type: "line", line: { kind: "added", new: 38 } });
  });
});

describe("ReviewDiff", () => {
  it("marks the changed words and asks for the full diff on a fold", () => {
    const onUnfold = vi.fn();
    const { container } = render(<ReviewDiff diff={diff} onUnfold={onUnfold} />);
    expect([...container.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["*", "https"]);
    fireEvent.click(screen.getByText(/36 lignes inchangées/));
    expect(onUnfold).toHaveBeenCalledOnce();
  });

  it("says there is no change", () => {
    render(<ReviewDiff diff={{ added: 0, removed: 0, rows: [] }} />);
    expect(screen.getByText("Aucun changement.")).toBeTruthy();
  });
});
