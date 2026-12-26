import type { ReactNode } from "react";

import { Text, useEditing } from "../text";

export interface TimelineStep {
  period?: string;
  title: string;
  place?: string;
  text?: string;
}

export function TimelineSteps({ items }: { items: TimelineStep[] }) {
  return (
    <ol className="lp-timeline">
      {items.map((item, i) => (
        <li key={i}>
          <Text as="span" className="lp-when" path={["items", i, "period"]} value={item.period} />
          <div>
            <Text as="h3" path={["items", i, "title"]} value={item.title} />
            <Text className="lp-place" path={["items", i, "place"]} value={item.place} />
            <Text path={["items", i, "text"]} value={item.text} />
          </div>
        </li>
      ))}
    </ol>
  );
}

export function QuoteFigure({ text, author, role }: { text: string; author: string; role?: string }) {
  return (
    <figure className="lp-quote">
      <blockquote>
        «&nbsp;
        <Text as="span" path={["text"]} value={text} />
        &nbsp;»
      </blockquote>
      <figcaption>
        <Text path={["author"]} value={author} />
        <Text className="lp-role" path={["role"]} value={role} />
      </figcaption>
    </figure>
  );
}

export function PictureFigure({ photo, caption, credit, empty }: { photo?: { url: string; alt: string }; caption?: string; credit?: string; empty?: ReactNode }) {
  const editing = useEditing();
  return (
    <figure className="lp-picture">
      {photo ? <img src={photo.url} alt={photo.alt} loading="lazy" /> : empty}
      {(editing || caption || credit) && (
        <figcaption>
          <Text path={["caption"]} value={caption} />
          {(editing || credit) && (
            <p className="lp-credit">
              ©&nbsp;
              <Text as="span" path={["credit"]} value={credit} />
            </p>
          )}
        </figcaption>
      )}
    </figure>
  );
}

export function SidebarBox({ title, text, points = [] }: { title?: string; text?: string; points?: string[] }) {
  return (
    <aside className="lp-aside">
      <Text as="h2" path={["title"]} value={title} />
      <Text path={["text"]} value={text} />
      {points.length > 0 && (
        <ul>
          {points.map((point, i) => (
            <Text key={i} as="li" path={["points", i]} value={point} />
          ))}
        </ul>
      )}
    </aside>
  );
}

/** Dresses a block's content placed in a host's own section, which keeps its padding and its background. */
export function InlineBlock({ children }: { children: ReactNode }) {
  return (
    <div className="lp-content" data-inline>
      {children}
    </div>
  );
}
