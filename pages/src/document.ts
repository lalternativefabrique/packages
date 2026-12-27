export const PAGE_VERSION = 1;
export const GRID_COLUMNS = 12;
export const BLOCK_WIDTHS = [4, 6, 8, 12] as const;

export type BlockWidth = (typeof BLOCK_WIDTHS)[number];

export interface SourceQuery {
  query: string;
  params: Record<string, string | number | boolean>;
}

export interface PageElement {
  type: string;
  props: Record<string, unknown>;
  children: string[];
}

export interface PageSpec {
  root: string;
  elements: Record<string, PageElement>;
}

export interface PageDocument {
  version: typeof PAGE_VERSION;
  title: string;
  sources: Record<string, SourceQuery>;
  spec: PageSpec;
}

export interface Cell {
  value: string | number | null;
  text: string;
  tone?: "late";
}

export interface Column {
  key: string;
  label: string;
  kind: "text" | "number" | "date" | "status";
}

export interface Dataset {
  label: string;
  columns: Column[];
  rows: Record<string, Cell>[];
}

export function emptyPage(title: string): PageDocument {
  return {
    version: PAGE_VERSION,
    title,
    sources: {},
    spec: { root: "page", elements: { page: { type: "Page", props: {}, children: [] } } },
  };
}

export function addBlock(page: PageDocument, id: string, block: Omit<PageElement, "children">, sources: Record<string, SourceQuery> = {}): PageDocument {
  const { root, elements } = page.spec;
  const container = elements[root];
  if (!container) throw new Error(`page has no root element "${root}"`);
  if (elements[id]) throw new Error(`page already holds a block "${id}"`);
  return {
    ...page,
    sources: { ...page.sources, ...sources },
    spec: {
      root,
      elements: {
        ...elements,
        [root]: { ...container, children: [...container.children, id] },
        [id]: { ...block, children: [] },
      },
    },
  };
}
