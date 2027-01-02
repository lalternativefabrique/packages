import type { CSSProperties } from "react";

import type { BlockCatalog, BlockDefinition } from "./catalog";
import { writeAt, type Dataset, type PageElement, type Path } from "./document";

const isBlank = (value: unknown) => value === undefined || (typeof value === "object" && value !== null && Object.keys(value).length === 0);

/** What is left once the texts not written yet, and the items holding nothing else, are taken out. */
function written(value: unknown): unknown {
  if (typeof value === "string") return value.trim() ? value : undefined;
  if (Array.isArray(value)) return value.map(written).filter((item) => !isBlank(item));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, v]) => {
    const kept = written(v);
    return kept === undefined ? [] : [[key, kept]];
  }));
}

/** The props a visitor sees: an item or an optional part still incomplete is left out rather than hiding the whole block. */
function shown(block: BlockDefinition, props: Record<string, unknown>): Record<string, unknown> | null {
  let kept = written(props) as Record<string, unknown>;
  for (;;) {
    const parsed = block.props.safeParse(kept);
    if (parsed.success) return parsed.data;
    const path = parsed.error.issues[0].path as Path;
    const item = path.map((step) => typeof step).lastIndexOf("number");
    const faulty = path.slice(0, item < 0 ? 1 : item + 1);
    const next = written(writeAt(kept, faulty, undefined)) as Record<string, unknown>;
    if (faulty.length === 0 || JSON.stringify(next) === JSON.stringify(kept)) return null;
    kept = next;
  }
}

export interface BlockViewProps {
  blocks: BlockCatalog;
  element: Pick<PageElement, "type" | "props">;
  datasets: Record<string, Dataset>;
}

export function BlockView({ blocks, element, datasets }: BlockViewProps) {
  const block = blocks[element.type];
  const props = block && shown(block, element.props);
  if (!block || !props) {
    return (
      <section className="lp-block">
        <p className="lp-empty">{block ? "Ce bloc reste à remplir." : "Ce bloc ne peut pas être affiché."}</p>
      </section>
    );
  }
  const { title, source, width } = props as { title?: string; source?: string; width?: number };
  const data = source === undefined ? undefined : datasets[source];
  const Component = block.component;
  const span = { "--lp-width": width } as CSSProperties;
  if (block.family === "content") {
    return (
      <section className="lp-content" style={span}>
        <Component props={props} data={data} />
      </section>
    );
  }
  return (
    <section className="lp-block" style={span}>
      {title && (
        <header>
          <h3>{title}</h3>
          {data && <span className="lp-source">{data.label}</span>}
        </header>
      )}
      <Component props={props} data={data} />
    </section>
  );
}
