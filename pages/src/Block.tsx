import type { CSSProperties } from "react";

import type { BlockCatalog } from "./catalog";
import type { Dataset, PageElement } from "./document";

export interface BlockViewProps {
  blocks: BlockCatalog;
  element: Pick<PageElement, "type" | "props">;
  datasets: Record<string, Dataset>;
}

export function BlockView({ blocks, element, datasets }: BlockViewProps) {
  const block = blocks[element.type];
  const parsed = block?.props.safeParse(element.props);
  if (!block || !parsed?.success) {
    return (
      <section className="lp-block">
        <p className="lp-empty">Ce bloc ne peut pas être affiché.</p>
      </section>
    );
  }
  const { title, source, width } = parsed.data as { title?: string; source?: string; width?: number };
  const data = source === undefined ? undefined : datasets[source];
  const Component = block.component;
  const span = { "--lp-width": width } as CSSProperties;
  if (block.family === "content") {
    return (
      <section className="lp-content" style={span}>
        <Component props={parsed.data} />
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
      <Component props={parsed.data} data={data} />
    </section>
  );
}
