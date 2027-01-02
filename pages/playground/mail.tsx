import type { ReactNode } from "react";
import { z } from "zod";

import { defineBlock, type BlockCatalog, type DrawnBlock, type EditorChoice, type PageSpec } from "../src";
import { Text as Slot } from "../src/text";

const line = z.string().max(200);
const long = z.string().max(4000);

export const mailBlocks: BlockCatalog = {
  Heading: defineBlock({
    family: "content",
    label: "Titre",
    description: "A title. First in the mail, it sits in the header.",
    props: z.object({ text: line }),
    previewWidth: 480,
    texts: { text: { placeholder: "Ton titre" } },
    component: ({ props }) => (
      <div className="mail-title">
        <Slot as="span" path={["text"]} value={props.text} />
      </div>
    ),
  }),
  Text: defineBlock({
    family: "content",
    label: "Texte",
    description: "A paragraph.",
    props: z.object({ text: long }),
    previewWidth: 480,
    texts: { text: { placeholder: "Ton texte", multiline: true } },
    component: ({ props }) => (
      <div className="mail-text">
        <Slot path={["text"]} value={props.text} />
      </div>
    ),
  }),
  Button: defineBlock({
    family: "content",
    label: "Bouton",
    description: "One link to follow, as a button.",
    props: z.object({ label: line, url: z.string().max(2000) }),
    previewWidth: 360,
    texts: { label: { placeholder: "Texte du bouton" } },
    component: ({ props }) => (
      <div className="mail-button">
        <Slot as="span" path={["label"]} value={props.label} />
      </div>
    ),
  }),
  Steps: defineBlock({
    family: "content",
    label: "Étapes",
    description: "What to do next, one line per step.",
    props: z.object({ title: line.optional(), items: z.array(z.object({ title: line, text: long.optional() })).max(10) }),
    previewWidth: 480,
    texts: { title: { placeholder: "Titre de la liste, facultatif" }, "items.title": { placeholder: "Une étape" }, "items.text": { placeholder: "Un détail, facultatif", multiline: true } },
    component: ({ props }) => (
      <div className="mail-steps">
        <Slot path={["title"]} value={props.title} />
        <ul>
          {props.items.map((item, i) => (
            <li key={i}>
              <Slot as="b" path={["items", i, "title"]} value={item.title} />
              <Slot path={["items", i, "text"]} value={item.text} />
            </li>
          ))}
        </ul>
      </div>
    ),
  }),
  Divider: defineBlock({
    family: "content",
    label: "Séparateur",
    description: "A thin line between two parts.",
    props: z.object({}),
    previewWidth: 480,
    component: () => <hr className="mail-line" />,
  }),
};

export const mailChoices: EditorChoice[] = [
  { type: "Text", sample: { text: "Bonjour {{prenom}}, ton espace est prêt. Voici par où commencer." }, start: { text: "" } },
  { type: "Heading", sample: { text: "Un titre dans le mail" }, start: { text: "" } },
  { type: "Button", sample: { label: "Ouvrir mon espace", url: "" }, start: { label: "", url: "" } },
  { type: "Steps", sample: { title: "Pour commencer", items: [{ title: "Première étape", text: "Ce qu’il faut faire." }, { title: "Deuxième étape" }] }, start: { items: [{ title: "" }] } },
  { type: "Divider", sample: {}, start: {} },
];

const element = (type: string, props: Record<string, unknown>) => ({ type, props, children: [] });

export const mailSpec: PageSpec = {
  root: "page",
  elements: {
    page: { type: "Page", props: {}, children: ["title", "hello", "pitch", "go", "bye"] },
    title: element("Heading", { text: "Une question simple sur tes outils" }),
    hello: element("Text", { text: "Bonjour {{prenom}}," }),
    pitch: element("Text", { text: "Alliag réunit navigateur, messagerie, agenda et notes." }),
    go: element("Button", { label: "Voir Alliag", url: "https://alliag.fr" }),
    bye: element("Text", { text: "{{expediteur}}" }),
  },
};

export function mailLayout(drawn: DrawnBlock[]) {
  const opens = drawn[0]?.type === "Heading";
  return (
    <div className="mail">
      {opens && (
        <header>
          <strong>alliag</strong>
          {drawn[0].node}
        </header>
      )}
      <div>{drawn.slice(opens ? 1 : 0).map((block) => block.node)}</div>
    </div>
  );
}

export const mailPreview = (preview: ReactNode) => <div className="mail mail-preview">{preview}</div>;
