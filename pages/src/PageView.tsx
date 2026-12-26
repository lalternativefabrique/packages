import { BlockView } from "./Block";
import type { BlockCatalog } from "./catalog";
import type { Dataset, PageDocument } from "./document";

export function PageView({ page, blocks, datasets }: { page: PageDocument; blocks: BlockCatalog; datasets: Record<string, Dataset> }) {
  const { root, elements } = page.spec;
  return (
    <div className="lp lp-page">
      <div className="lp-grid">
        {(elements[root]?.children ?? []).flatMap((id) => {
          const element = elements[id];
          return element ? <BlockView key={id} blocks={blocks} element={element} datasets={datasets} /> : [];
        })}
      </div>
    </div>
  );
}
