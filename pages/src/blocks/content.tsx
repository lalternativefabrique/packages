import type { ReactNode } from "react";
import { z } from "zod";

import { defineBlock, width, type BlockCatalog } from "../catalog";
import { PictureFigure, QuoteFigure, SidebarBox, TimelineSteps } from "./inline";

const line = (max: number) => z.string().min(1).max(max);
const link = z.string().regex(/^https:\/\/\S+$/).max(2000);
const picture = z.object({
  url: z.string().regex(/^(https:\/\/|\/(?!\/))\S+$/).max(2000),
  alt: z.string().max(250),
});
const contentWidth = { width: width.optional() };

type Picture = z.infer<typeof picture>;

const Photo = ({ photo }: { photo: Picture }) => <img src={photo.url} alt={photo.alt} loading="lazy" />;

const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener">
    {children}
  </a>
);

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
  component: ({ props }) => (
    <div className="lp-intro" data-photo={props.photo ? true : undefined}>
      <div>
        <p className="lp-kicker">{props.role}</p>
        <h1>{props.name}</h1>
        {props.text && <p className="lp-lead">{props.text}</p>}
        {props.links && props.links.length > 0 && (
          <ul className="lp-links">
            {props.links.map((l) => (
              <li key={l.url}>
                <Out href={l.url}>{l.label}</Out>
              </li>
            ))}
          </ul>
        )}
      </div>
      {props.photo && <Photo photo={props.photo} />}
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
  component: ({ props }) => (
    <>
      <h2>{props.title}</h2>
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
  component: ({ props }) => (
    <>
      <h2>{props.title}</h2>
      <ul className="lp-cards">
        {props.items.map((item, i) => (
          <li key={i}>
            {item.photo && <Photo photo={item.photo} />}
            <h3>{item.url ? <Out href={item.url}>{item.title}</Out> : item.title}</h3>
            {item.text && <p>{item.text}</p>}
            {item.tags && item.tags.length > 0 && <p className="lp-tags">{item.tags.join(" · ")}</p>}
          </li>
        ))}
      </ul>
    </>
  ),
});

const KeyFigures = defineBlock({
  family: "content",
  label: "Chiffres clés",
  description: "Up to six figures the person gave about themselves or their subject.",
  props: z.object({ ...contentWidth, items: z.array(z.object({ value: line(24), label: line(60) })).min(1).max(6) }),
  previewWidth: 600,
  component: ({ props }) => (
    <dl className="lp-figures">
      {props.items.map((item, i) => (
        <div key={i}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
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
  component: ({ props }) => (
    <header className="lp-article">
      {props.kicker && <p className="lp-kicker">{props.kicker}</p>}
      <h1>{props.title}</h1>
      {props.standfirst && <p className="lp-lead">{props.standfirst}</p>}
      {(props.author || props.date) && <p className="lp-byline">{[props.author && `Par ${props.author}`, props.date].filter(Boolean).join(", ")}</p>}
      {props.photo && <Photo photo={props.photo} />}
    </header>
  ),
});

const Prose = defineBlock({
  family: "content",
  label: "Texte",
  description: "Running text in paragraphs, under an optional heading.",
  props: z.object({ ...contentWidth, title: line(120).optional(), paragraphs: z.array(line(3000)).min(1).max(40) }),
  previewWidth: 600,
  component: ({ props }) => (
    <div className="lp-prose">
      {props.title && <h2>{props.title}</h2>}
      {props.paragraphs.map((p, i) => (
        <p key={i}>{p}</p>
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
  component: ({ props }) => <QuoteFigure {...props} />,
});

const PictureBlock = defineBlock({
  family: "content",
  label: "Image",
  description: "A picture with its caption and credit.",
  props: z.object({ ...contentWidth, photo: picture, caption: line(300).optional(), credit: line(80).optional() }),
  previewWidth: 600,
  component: ({ props }) => <PictureFigure {...props} />,
});

const Sidebar = defineBlock({
  family: "content",
  label: "Encadré",
  description: "A boxed aside: a definition, a method or key points next to the text.",
  props: z.object({ ...contentWidth, title: line(120), text: line(1500).optional(), points: z.array(line(300)).max(10).optional() }),
  previewWidth: 560,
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
  component: ({ props }) => (
    <>
      <h2>{props.title}</h2>
      <ul className="lp-articles">
        {props.items.map((item) => (
          <li key={item.url}>
            <h3>
              <Out href={item.url}>{item.title}</Out>
            </h3>
            {item.date && <span className="lp-when">{item.date}</span>}
            {item.text && <p>{item.text}</p>}
          </li>
        ))}
      </ul>
    </>
  ),
});

export const personBlocks: BlockCatalog = { PersonIntro, KeyFigures, Timeline, Cards };
export const editorialBlocks: BlockCatalog = { ArticleHeader, Prose, Quote, Picture: PictureBlock, Sidebar, ArticleList };
