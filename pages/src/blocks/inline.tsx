import type { ReactNode } from "react";

import { AddLine, Photo, RemoveLine } from "../edit";
import { Text, useEditing } from "../text";

export interface TimelineStep {
  period?: string;
  title: string;
  place?: string;
  text?: string;
}

export function TimelineSteps({ items }: { items: TimelineStep[] }) {
  return (
    <>
      <ol className="lp-timeline">
        {items.map((item, i) => (
          <li key={i}>
            <Text as="span" className="lp-when" path={["items", i, "period"]} value={item.period} />
            <div>
              <Text as="h3" path={["items", i, "title"]} value={item.title} />
              <Text className="lp-place" path={["items", i, "place"]} value={item.place} />
              <Text path={["items", i, "text"]} value={item.text} />
            </div>
            <RemoveLine path={["items", i]} count={items.length} label="Supprimer l’étape" />
          </li>
        ))}
      </ol>
      <AddLine path={["items"]} items={items} blank={{ period: "", title: "" }} label="Ajouter une étape" />
    </>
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
      {photo || !empty ? <Photo photo={photo} path={["photo"]} /> : empty}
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
            <li key={i}>
              <Text as="span" path={["points", i]} value={point} />
              <RemoveLine path={["points", i]} count={points.length} label="Supprimer le point" />
            </li>
          ))}
        </ul>
      )}
      <AddLine path={["points"]} items={points} blank="" label="Ajouter un point" />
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
