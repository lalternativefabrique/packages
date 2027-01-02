import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { BlockEditor, BlockView, siteBlocks, type Dataset, type PageSpec } from "./index";

afterEach(cleanup);

const offers: Dataset = {
  label: "Offres",
  columns: [],
  rows: [{ name: { value: "Coupe", text: "Coupe" }, price: { value: 32, text: "32 €" } }],
};
const view = (type: string, props: Record<string, unknown>, datasets = {}) => render(<BlockView blocks={siteBlocks} element={{ type, props }} datasets={datasets} />);

const spec: PageSpec = {
  root: "page",
  elements: {
    page: { type: "Page", props: {}, children: ["o"] },
    o: { type: "Offers", props: { title: "Prestations", source: "offers" }, children: [] },
  },
};

describe("site blocks", () => {
  it("show the offers of their source and refuse a price written in the page", () => {
    view("Offers", { title: "Prestations", source: "offers" }, { offers });
    expect(screen.getByText("32 €")).toBeTruthy();
    expect(siteBlocks.Offers.props.strict().safeParse({ title: "Prestations", source: "offers", price: "30 €" }).success).toBe(false);
  });

  it("leave the offers out of reach of the page's editor", () => {
    render(<BlockEditor spec={spec} onSpec={() => {}} blocks={siteBlocks} choices={[]} selected={null} onSelect={() => {}} datasets={{ offers }} />);
    expect(screen.getByText("32 €")).toBeTruthy();
    expect(screen.getAllByRole("textbox").map((t) => t.getAttribute("aria-label"))).toEqual(["Titre"]);
    expect(screen.getByText(/viennent de « Offres »/)).toBeTruthy();
  });

  it("refuse a button that runs a script", () => {
    const hero = (url: string) => siteBlocks.Hero.props.safeParse({ title: "Salon", action: { label: "Venir", url } }).success;
    expect([hero("#contact"), hero("https://alliag.fr"), hero("javascript:alert(1)"), hero("//ailleurs.fr")]).toEqual([true, true, false, false]);
  });

  it("show what is written and leave out what is still empty", () => {
    view("Faq", { title: "", items: [{ question: "Ouvert le lundi ?", answer: "Non." }, { question: "", answer: "" }] });
    expect(document.querySelectorAll("details")).toHaveLength(1);
    cleanup();
    view("Hero", { title: "" });
    expect(screen.getByText("Ce bloc reste à remplir.")).toBeTruthy();
  });

  it("make the phone and the e-mail usable", () => {
    view("Contact", { title: "Nous trouver", phone: "02 40 00 00 00", email: "bonjour@exemple.fr" });
    expect(screen.getByText("02 40 00 00 00").getAttribute("href")).toBe("tel:0240000000");
    expect(screen.getByText("bonjour@exemple.fr").getAttribute("href")).toBe("mailto:bonjour@exemple.fr");
  });
});

describe("block editing", () => {
  let kept: PageSpec;
  function Host({ type, props, upload }: { type: string; props: Record<string, unknown>; upload?: (file: File) => Promise<string> }) {
    const [page, setPage] = useState<PageSpec>({ root: "page", elements: { page: { type: "Page", props: {}, children: ["b"] }, b: { type, props, children: [] } } });
    kept = page;
    return <BlockEditor spec={page} onSpec={setPage} blocks={siteBlocks} choices={[]} selected="b" onSelect={() => {}} uploadPhoto={upload} />;
  }
  const props = () => kept.elements.b.props;
  const choose = (...names: string[]) => fireEvent.change(screen.getAllByLabelText("Choisir une photo").at(-1)!, { target: { files: names.map((n) => new File(["x"], n, { type: "image/png" })) } });

  it("adds and removes a question, never the last one", () => {
    render(<Host type="Faq" props={{ items: [{ question: "A", answer: "a" }] }} />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Supprimer la question" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Ajouter une question" }));
    expect(props().items).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Supprimer la question" })[0]);
    expect(props().items).toEqual([{ question: "", answer: "" }]);
  });

  it("writes where a button leads once the address is complete", () => {
    render(<Host type="Hero" props={{ title: "Salon", action: { label: "Venir", url: "#contact" } }} />);
    fireEvent.change(screen.getByLabelText("Où mène le bouton"), { target: { value: "web" } });
    fireEvent.change(screen.getByLabelText("Adresse du lien"), { target: { value: "salon" } });
    expect(props().action).toEqual({ label: "Venir", url: "#contact" });
    fireEvent.change(screen.getByLabelText("Adresse du lien"), { target: { value: "javascript:alert(1).fr" } });
    expect(props().action).toEqual({ label: "Venir", url: "#contact" });
    fireEvent.change(screen.getByLabelText("Adresse du lien"), { target: { value: "salon.fr/prix" } });
    expect(props().action).toEqual({ label: "Venir", url: "https://salon.fr/prix" });
  });

  it("sends the chosen pictures to the host and keeps their address, within the block's limit", async () => {
    render(<Host type="Gallery" props={{ photos: ["1", "2", "3", "4"].map((n) => ({ url: `/p/${n}`, alt: n })) }} upload={async (file) => `/p/${file.name}`} />);
    choose("a", "b");
    await waitFor(() => expect((props().photos as unknown[]).length).toBe(5));
    expect((props().photos as unknown[])[4]).toEqual({ url: "/p/a", alt: "" });
    expect(screen.queryByRole("button", { name: "Ajouter des photos" })).toBeNull();
  });

  it("says when a picture could not be sent, and leaves the page as it was", async () => {
    render(<Host type="Hero" props={{ title: "Salon" }} upload={() => Promise.reject(new Error("no"))} />);
    choose("a");
    expect(await screen.findByText(/pas pu être envoyée/)).toBeTruthy();
    expect(props()).toEqual({ title: "Salon" });
  });
});
