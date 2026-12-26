import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { BlockPicker, PageView, addBlock, createCatalog, dataBlocks, editorialBlocks, emptyPage, personBlocks, QuoteFigure, TextSlot, TimelineSteps, type Dataset, type PageDocument } from "./index";

const stages: Dataset = {
  label: "Clients",
  columns: [
    { key: "stage", label: "Étape", kind: "text" },
    { key: "total", label: "Total", kind: "number" },
  ],
  rows: [
    { stage: { value: "new", text: "Nouveau" }, total: { value: 4, text: "4" } },
    { stage: { value: "won", text: "Converti" }, total: { value: 1, text: "1" } },
  ],
};

const bars = { type: "BarChart", props: { title: "Par étape", source: "stages", width: 6, label: "stage", value: "total" } };
const query = { stages: { query: "prospects.count_by_status", params: {} } };
const page = addBlock(emptyPage("Suivi"), "bars", bars, query);

const withBlock = (block: object): PageDocument["spec"] => ({ ...page.spec, elements: { ...page.spec.elements, bars: { ...page.spec.elements.bars, ...block } } });

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(cleanup);

describe("page document", () => {
  it("adds a block after the others and declares its source without touching the original", () => {
    const next = addBlock(page, "again", bars);
    expect(next.spec.elements.page.children).toEqual(["bars", "again"]);
    expect(next.sources).toEqual(query);
    expect(page.spec.elements.page.children).toEqual(["bars"]);
  });

  it("refuses an id the page already holds", () => {
    expect(() => addBlock(page, "bars", bars)).toThrow(/already holds/);
  });

  it("stores no data", () => {
    expect(JSON.stringify(page)).not.toContain("Nouveau");
  });
});

describe("catalog", () => {
  const catalog = createCatalog(dataBlocks);

  it("accepts a page made of known blocks", () => {
    expect(catalog.validate(page.spec).success).toBe(true);
  });

  it.each([
    ["an unknown block", { type: "Script" }],
    ["a missing property", { props: { title: "Par étape" } }],
    ["a width off the grid", { props: { ...bars.props, width: 5 } }],
    ["data written in the page", { props: { ...bars.props, rows: [1, 2] } }],
  ])("refuses %s", (_, block) => {
    expect(catalog.validate(withBlock(block)).success).toBe(false);
  });

  it("tells the model about the blocks and never asks it for sample data", () => {
    const prompt = catalog.prompt();
    expect(prompt).toContain("BarChart");
    expect(prompt).toContain("Never invent a fact");
    expect(prompt).not.toMatch(/realistic|sample data|\$state|\brepeat\b/i);
  });
});

describe("page view", () => {
  it("draws the figures of the source, scaled on the largest", () => {
    const { container } = render(<PageView page={page} blocks={dataBlocks} datasets={{ stages }} />);
    expect(screen.getByText("Nouveau")).toBeTruthy();
    expect(screen.getByText("Clients")).toBeTruthy();
    expect([...container.querySelectorAll<HTMLElement>(".lp-bars i")].map((b) => b.style.width)).toEqual(["100%", "25%"]);
  });

  it("says so when a source returned nothing or a block is unknown", () => {
    const { rerender } = render(<PageView page={page} blocks={dataBlocks} datasets={{}} />);
    expect(screen.getByText(/Aucune donnée/)).toBeTruthy();
    rerender(<PageView page={{ ...page, spec: withBlock({ type: "Gone" }) }} blocks={dataBlocks} datasets={{ stages }} />);
    expect(screen.getByText(/ne peut pas être affiché/)).toBeTruthy();
  });
});

describe("content blocks", () => {
  const blocks = { ...personBlocks, ...editorialBlocks };
  const intro = { type: "PersonIntro", props: { name: "Camille Roux", role: "Développeuse web", links: [{ label: "Site", url: "https://camille.example" }] } };
  const spec = (props: object) => addBlock(emptyPage("Camille"), "intro", { ...intro, props: { ...intro.props, ...props } }).spec;

  it("draws what the person wrote, without naming a source", () => {
    render(<PageView page={addBlock(emptyPage("Camille"), "intro", intro)} blocks={blocks} datasets={{}} />);
    expect(screen.getByRole("heading", { level: 1, name: "Camille Roux" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Site" }).getAttribute("href")).toBe("https://camille.example");
  });

  it.each([
    ["a script link", { links: [{ label: "Site", url: "javascript:alert(1)" }] }],
    ["a picture from another protocol", { photo: { url: "//evil.example/a.png", alt: "" } }],
  ])("refuses %s", (_, props) => {
    expect(createCatalog(blocks).validate(spec({})).success).toBe(true);
    expect(createCatalog(blocks).validate(spec(props)).success).toBe(false);
  });
});

describe("block picker", () => {
  const choice = { id: "own", label: "Accroche", hint: "Une phrase", previewWidth: 600, preview: <p>Rendu réel</p> };

  it("shows a host's own preview and picks its block", () => {
    const onPick = vi.fn();
    render(<BlockPicker choices={[choice]} onPick={onPick} onClose={vi.fn()} />);
    expect(screen.getByText("Rendu réel")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Accroche" }));
    expect(onPick).toHaveBeenCalledWith("own");
  });

  it("explains why a block cannot be added and does not pick it", () => {
    const onPick = vi.fn();
    render(<BlockPicker choices={[{ ...choice, unavailable: "Déjà sur la page" }]} onPick={onPick} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Accroche" }));
    expect(screen.getByText("Déjà sur la page")).toBeTruthy();
    expect(onPick).not.toHaveBeenCalled();
  });

  it("closes from the keyboard", () => {
    const onClose = vi.fn();
    render(<BlockPicker choices={[choice]} onPick={vi.fn()} onClose={onClose} />);
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("blocks inside an editor", () => {
  it("hand every text to the host, empty ones included, with its place in the props", () => {
    const Slot = ({ path, value }: { path: (string | number)[]; value: string }) => <i data-testid="slot">{`${path.join(".")}=${value}`}</i>;
    render(
      <TextSlot.Provider value={Slot}>
        <QuoteFigure text="Bonjour" author="" />
        <TimelineSteps items={[{ title: "Fondation" }]} />
      </TextSlot.Provider>,
    );
    expect(screen.getAllByTestId("slot").map((e) => e.textContent)).toEqual([
      "text=Bonjour", "author=", "role=", "items.0.period=", "items.0.title=Fondation", "items.0.place=", "items.0.text=",
    ]);
  });
  it("leave empty texts out for visitors", () => {
    const { container } = render(<TimelineSteps items={[{ title: "Fondation" }]} />);
    expect(container.querySelectorAll("p, .lp-when")).toHaveLength(0);
  });
});
