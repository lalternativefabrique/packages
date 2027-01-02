import type { ReactNode } from "react";
import { z } from "zod";

import { defineBlock, width, type BlockCatalog } from "../catalog";
import { AddLine, LinkField, Photo, RemoveLine } from "../edit";
import { Text, useEditing } from "../text";
import { PictureFigure, QuoteFigure, SidebarBox, TimelineSteps } from "./inline";
import { line, link, picture } from "./props";

const contentWidth = { width: width.optional() };

const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener">
    {children}
  </a>
);

function LinkedTitle({ index, title, url }: { index: number; title: string; url?: string }) {
  const editing = useEditing();
  if (editing || !url) return <Text as="h3" path={["items", index, "title"]} value={title} />;
  return (
    <h3>
      <Out href={url}>{title}</Out>
    </h3>
  );
}

function PersonLinks({ links = [] }: { links?: { label: string; url: string }[] }) {
  const editing = useEditing();
  return (
    <>
      {links.length > 0 && (
        <ul className="lp-links">
          {links.map((l, i) => (
            <li key={i}>
              {editing ? <Text as="span" path={["links", i, "label"]} value={l.label} /> : <Out href={l.url}>{l.label}</Out>}
              <LinkField path={["links", i, "url"]} url={l.url} />
              <RemoveLine path={["links", i]} count={links.length} label="Supprimer le lien" />
            </li>
          ))}
        </ul>
      )}
      <AddLine path={["links"]} items={links} blank={{ label: "", url: "" }} label="Ajouter un lien" />
    </>
  );
}

function Byline({ author, date }: { author?: string; date?: string }) {
  if (useEditing())
    return (
      <div className="lp-byline">
        <Text path={["author"]} value={author} />
        <Text path={["date"]} value={date} />
      </div>
    );
  if (!author && !date) return null;
  return <p className="lp-byline">{[author && `Par ${author}`, date].filter(Boolean).join(", ")}</p>;
}

const PersonIntro = defineBlock({
  family: "content",
  label: "Présentation",
  description: "Opens a page about a person: name, trade, one sentence, photo and links.",
  props: z.object({
    ...contentWidth,
    name: line(80),
    role: line(120),
    text: line(400).optional(),
    photo: picture.optional(),
    links: z.array(z.object({ label: line(40), url: link })).max(6).optional(),
  }),
  previewWidth: 760,
  texts: {
    role: { placeholder: "Votre métier" },
    name: { placeholder: "Votre nom" },
    text: { placeholder: "Une phrase de présentation", multiline: true },
    "links.label": { placeholder: "Nom du lien" },
  },
  component: ({ props }) => (
    <div className="lp-intro" data-photo={props.photo ? true : undefined}>
      <div>
        <Text className="lp-kicker" path={["role"]} value={props.role} />
        <Text as="h1" path={["name"]} value={props.name} />
        <Text className="lp-lead" path={["text"]} value={props.text} />
        <PersonLinks links={props.links} />
      </div>
      <Photo photo={props.photo} path={["photo"]} />
    </div>
  ),
});

const Timeline = defineBlock({
  family: "content",
  label: "Parcours",
  description: "Steps of a career or a project, most recent first, each with its period.",
  props: z.object({
    ...contentWidth,
    title: line(120),
    items: z.array(z.object({ period: line(40), title: line(120), place: line(120).optional(), text: line(400).optional() })).min(1).max(20),
  }),
  previewWidth: 640,
  texts: {
    title: { placeholder: "Titre" },
    "items.period": { placeholder: "Période" },
    "items.title": { placeholder: "Étape" },
    "items.place": { placeholder: "Lieu" },
    "items.text": { placeholder: "Détail, facultatif", multiline: true },
  },
  component: ({ props }) => (
    <>
      <Text as="h2" path={["title"]} value={props.title} />
      <TimelineSteps items={props.items} />
    </>
  ),
});

const Cards = defineBlock({
  family: "content",
  label: "Cartes",
  description: "Skills, offers or past work, one card each, with optional tags, picture and link.",
  props: z.object({
    ...contentWidth,
    title: line(120),
    items: z
      .array(z.object({ title: line(80), text: line(400).optional(), tags: z.array(line(30)).max(8).optional(), photo: picture.optional(), url: link.optional() }))
      .min(1)
      .max(12),
  }),
  previewWidth: 760,
  texts: {
    title: { placeholder: "Titre" },
    "items.title": { placeholder: "Titre de la carte" },
    "items.text": { placeholder: "Texte de la carte", multiline: true },
  },
  component: ({ props }) => (
    <>
      <Text as="h2" path={["title"]} value={props.title} />
      <ul className="lp-cards">
        {props.items.map((item, i) => (
          <li key={i}>
            <Photo photo={item.photo} path={["items", i, "photo"]} />
            <LinkedTitle index={i} title={item.title} url={item.url} />
            <Text path={["items", i, "text"]} value={item.text} />
            {item.tags && item.tags.length > 0 && <p className="lp-tags">{item.tags.join(" · ")}</p>}
            <RemoveLine path={["items", i]} count={props.items.length} label="Supprimer la carte" />
          </li>
        ))}
      </ul>
      <AddLine path={["items"]} items={props.items} blank={{ title: "", text: "" }} label="Ajouter une carte" />
    </>
  ),
});

const KeyFigures = defineBlock({
  family: "content",
  label: "Chiffres clés",
  description: "Up to six figures the person gave about themselves or their subject.",
  props: z.object({ ...contentWidth, items: z.array(z.object({ value: line(24), label: line(60) })).min(1).max(6) }),
  previewWidth: 600,
  texts: {
    "items.value": { placeholder: "Chiffre" },
    "items.label": { placeholder: "Ce qu’il mesure" },
  },
  component: ({ props }) => (
    <>
      <dl className="lp-figures">
        {props.items.map((item, i) => (
          <div key={i}>
            <Text as="dt" path={["items", i, "label"]} value={item.label} />
            <Text as="dd" path={["items", i, "value"]} value={item.value} />
            <RemoveLine path={["items", i]} count={props.items.length} label="Supprimer le chiffre" />
          </div>
        ))}
      </dl>
      <AddLine path={["items"]} items={props.items} blank={{ value: "", label: "" }} label="Ajouter un chiffre" />
    </>
  ),
});

const ArticleHeader = defineBlock({
  family: "content",
  label: "Ouverture d’article",
  description: "Opens an article: heading above the title, title, standfirst, author, date and lead picture.",
  props: z.object({
    ...contentWidth,
    kicker: line(60).optional(),
    title: line(160),
    standfirst: line(500).optional(),
    author: line(80).optional(),
    date: line(40).optional(),
    photo: picture.optional(),
  }),
  previewWidth: 760,
  texts: {
    kicker: { placeholder: "Rubrique" },
    title: { placeholder: "Titre de l’article" },
    standfirst: { placeholder: "Chapô", multiline: true },
    author: { placeholder: "Auteur" },
    date: { placeholder: "Date" },
  },
  component: ({ props }) => (
    <header className="lp-article">
      <Text className="lp-kicker" path={["kicker"]} value={props.kicker} />
      <Text as="h1" path={["title"]} value={props.title} />
      <Text className="lp-lead" path={["standfirst"]} value={props.standfirst} />
      <Byline author={props.author} date={props.date} />
      <Photo photo={props.photo} path={["photo"]} />
    </header>
  ),
});

const Prose = defineBlock({
  family: "content",
  label: "Texte",
  description: "Running text in paragraphs, under an optional heading.",
  props: z.object({ ...contentWidth, title: line(120).optional(), paragraphs: z.array(line(3000)).min(1).max(40) }),
  previewWidth: 600,
  texts: {
    title: { placeholder: "Intertitre, facultatif" },
    paragraphs: { placeholder: "Votre texte", multiline: true },
  },
  component: ({ props }) => (
    <div className="lp-prose">
      <Text as="h2" path={["title"]} value={props.title} />
      {props.paragraphs.map((p, i) => (
        <Text key={i} path={["paragraphs", i]} value={p} />
      ))}
    </div>
  ),
});

const Quote = defineBlock({
  family: "content",
  label: "Citation",
  description: "One sentence set large, word for word, with who said it.",
  props: z.object({ ...contentWidth, text: line(400), author: line(80), role: line(120).optional() }),
  previewWidth: 640,
  texts: {
    text: { placeholder: "La citation" },
    author: { placeholder: "Qui le dit" },
    role: { placeholder: "Son rôle, facultatif" },
  },
  component: ({ props }) => <QuoteFigure {...props} />,
});

const PictureBlock = defineBlock({
  family: "content",
  label: "Image",
  description: "A picture with its caption and credit.",
  props: z.object({ ...contentWidth, photo: picture, caption: line(300).optional(), credit: line(80).optional() }),
  previewWidth: 600,
  texts: {
    caption: { placeholder: "Légende, facultative" },
    credit: { placeholder: "Crédit" },
  },
  component: ({ props }) => <PictureFigure {...props} />,
});

const Sidebar = defineBlock({
  family: "content",
  label: "Encadré",
  description: "A boxed aside: a definition, a method or key points next to the text.",
  props: z.object({ ...contentWidth, title: line(120), text: line(1500).optional(), points: z.array(line(300)).max(10).optional() }),
  previewWidth: 560,
  texts: {
    title: { placeholder: "Titre" },
    text: { placeholder: "Texte, facultatif", multiline: true },
    points: { placeholder: "Un point" },
  },
  component: ({ props }) => <SidebarBox {...props} />,
});

const ArticleList = defineBlock({
  family: "content",
  label: "Liste d’articles",
  description: "Articles to read next, each with its date and link.",
  props: z.object({
    ...contentWidth,
    title: line(120),
    items: z.array(z.object({ title: line(160), text: line(300).optional(), date: line(40).optional(), url: link })).min(1).max(20),
  }),
  previewWidth: 640,
  texts: {
    title: { placeholder: "Titre" },
    "items.title": { placeholder: "Titre de l’article" },
    "items.date": { placeholder: "Date" },
    "items.text": { placeholder: "Résumé, facultatif", multiline: true },
  },
  component: ({ props }) => (
    <>
      <Text as="h2" path={["title"]} value={props.title} />
      <ul className="lp-articles">
        {props.items.map((item, i) => (
          <li key={i}>
            <LinkedTitle index={i} title={item.title} url={item.url} />
            <Text as="span" className="lp-when" path={["items", i, "date"]} value={item.date} />
            <Text path={["items", i, "text"]} value={item.text} />
            <LinkField path={["items", i, "url"]} url={item.url} />
            <RemoveLine path={["items", i]} count={props.items.length} label="Supprimer l’article" />
          </li>
        ))}
      </ul>
      <AddLine path={["items"]} items={props.items} blank={{ title: "", url: "" }} label="Ajouter un article" />
    </>
  ),
});

export const personBlocks: BlockCatalog = { PersonIntro, KeyFigures, Timeline, Cards };
export const editorialBlocks: BlockCatalog = { ArticleHeader, Prose, Quote, Picture: PictureBlock, Sidebar, ArticleList };
