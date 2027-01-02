import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { BlockEditor, blocksOf, defineBlock, insertBlock, moveBlock, removeBlock, setBlock, writeText, type BlockCatalog, type PageSpec } from "./index";
import { Text } from "./text";

const blocks: BlockCatalog = {
  Title: defineBlock({
    family: "content",
    label: "Titre",
    description: "A title.",
    props: z.object({ text: z.string().max(10) }),
    previewWidth: 300,
    texts: { text: { placeholder: "Ton titre" } },
    component: ({ props }) => <Text as="h2" path={["text"]} value={props.text} />,
  }),
  Steps: defineBlock({
    family: "content",
    label: "Étapes",
    description: "Steps.",
    props: z.object({ items: z.array(z.object({ title: z.string().max(50), text: z.string().max(200).optional() })) }),
    previewWidth: 300,
    texts: { "items.title": { placeholder: "Une étape" }, "items.text": { placeholder: "Un détail", multiline: true } },
    component: ({ props }) => (
      <>
        {props.items.map((item, i) => (
          <div key={i}>
            <Text path={["items", i, "title"]} value={item.title} />
            <Text path={["items", i, "text"]} value={item.text} />
          </div>
        ))}
      </>
    ),
  }),
};

const start: PageSpec = {
  root: "page",
  elements: {
    page: { type: "Page", props: {}, children: ["t", "s"] },
    t: { type: "Title", props: { text: "Bonjour" }, children: [] },
    s: { type: "Steps", props: { items: [{ title: "Un", text: "Détail" }] }, children: [] },
  },
};
const order = (spec: PageSpec) => blocksOf(spec).map((b) => b.id);

let kept = start;
function Host({ max, layout }: { max?: number; layout?: boolean }) {
  const [spec, setSpec] = useState(start);
  const [selected, setSelected] = useState<string | null>(null);
  kept = spec;
  return (
    <BlockEditor
      spec={spec}
      onSpec={setSpec}
      blocks={blocks}
      choices={[{ type: "Title", sample: { text: "Exemple" }, start: { text: "" } }]}
      selected={selected}
      onSelect={setSelected}
      max={max}
      layout={layout ? (drawn) => <main data-testid="frame">{drawn.map((b) => b.node)}</main> : undefined}
    />
  );
}

const type = (name: string, text: string) => {
  const field = screen.getByRole("textbox", { name });
  field.innerText = text;
  fireEvent.input(field);
};
const select = (container: HTMLElement, id: string) => fireEvent.click(container.querySelector(`[data-block="${id}"]`)!);

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(cleanup);

describe("page blocks", () => {
  it("are added, moved and removed without leaving an orphan or touching the original", () => {
    const added = insertBlock(start, 1, "b", "Title", { text: "" });
    expect(order(added)).toEqual(["t", "b", "s"]);
    expect(order(moveBlock(added, "b", 1))).toEqual(["t", "s", "b"]);
    expect(moveBlock(added, "t", -1)).toBe(added);
    expect(Object.keys(removeBlock(added, "b").elements)).toEqual(["page", "t", "s"]);
    expect(order(start)).toEqual(["t", "s"]);
    expect(blocksOf(setBlock(start, "t", { text: "Salut" }))[0].props).toEqual({ text: "Salut" });
    expect(() => insertBlock(start, 0, "t", "Title", {})).toThrow(/already holds/);
  });

  it("have a text changed wherever it sits, an optional one going once emptied", () => {
    const props = { title: "A", points: ["x", "y"], items: [{ title: "Un", text: "Détail" }] };
    expect(writeText(props, ["points", 1], "z").points).toEqual(["x", "z"]);
    expect(writeText(props, ["items", 0, "text"], "", true).items).toEqual([{ title: "Un" }]);
    expect(writeText(props, ["title"], "")).toEqual({ ...props, title: "" });
    expect(writeText({}, ["photo", "alt"], "Vue")).toEqual({ photo: { alt: "Vue" } });
  });
});

describe("block editor", () => {
  it("writes in place within what the block allows", () => {
    render(<Host />);
    type("Ton titre", "Une phrase\nbien trop longue");
    expect(kept.elements.t.props).toEqual({ text: "Une phrase" });
    type("Un détail", "Deux\nlignes");
    expect(kept.elements.s.props).toEqual({ items: [{ title: "Un", text: "Deux\nlignes" }] });
    type("Un détail", "");
    expect(kept.elements.s.props).toEqual({ items: [{ title: "Un" }] });
  });

  it("moves and removes the selected block, never the last one", () => {
    const { container } = render(<Host />);
    select(container, "t");
    fireEvent.click(screen.getByRole("button", { name: "Descendre" }));
    expect(order(kept)).toEqual(["s", "t"]);
    fireEvent.click(screen.getByRole("button", { name: "Supprimer le bloc" }));
    expect(order(kept)).toEqual(["s"]);
    select(container, "s");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Supprimer le bloc" }).disabled).toBe(true);
  });

  it("adds a block under the selected one and puts the cursor in it", () => {
    const { container } = render(<Host />);
    select(container, "t");
    fireEvent.click(screen.getByRole("button", { name: "Ajouter un bloc dessous" }));
    fireEvent.click(screen.getByRole("button", { name: "Titre" }));
    expect(blocksOf(kept).map((b) => b.type)).toEqual(["Title", "Title", "Steps"]);
    expect(document.activeElement?.closest("[data-block]")?.getAttribute("data-block")).toBe(order(kept)[1]);
  });

  it("adds no more blocks once the page is full", () => {
    render(<Host max={2} />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Ajouter un bloc" }).disabled).toBe(true);
  });

  it("leaves the frame to the host", () => {
    const { container } = render(<Host layout />);
    expect(screen.getByTestId("frame").querySelectorAll(".lp-edited[data-inline]")).toHaveLength(2);
    expect(container.querySelector(".lp-page")).toBeNull();
  });
});
