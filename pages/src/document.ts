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

type Props = Record<string, unknown>;
type TypeIn<S extends PageSpec> = S["elements"][string]["type"];

export interface PlacedBlock<T extends string = string> {
  id: string;
  type: T;
  props: Props;
}

const orderOf = ({ root, elements }: PageSpec) => elements[root]?.children ?? [];

const spliced = (order: string[], at: number, gone: number, ...added: string[]) => [...order.slice(0, at), ...added, ...order.slice(at + gone)];

const inOrder = <S extends PageSpec>(spec: S, children: string[]): S => ({
  ...spec,
  elements: { ...spec.elements, [spec.root]: { ...spec.elements[spec.root], children } },
});

/** The blocks of a page, in reading order. */
export const blocksOf = <S extends PageSpec>(spec: S): PlacedBlock<TypeIn<S>>[] =>
  orderOf(spec).flatMap((id) => {
    const element = spec.elements[id];
    return element ? [{ id, type: element.type, props: element.props }] : [];
  });

export function insertBlock<S extends PageSpec>(spec: S, at: number, id: string, type: TypeIn<S>, props: Props): S {
  if (spec.elements[id]) throw new Error(`page already holds a block "${id}"`);
  const next = inOrder(spec, spliced(orderOf(spec), at, 0, id));
  return { ...next, elements: { ...next.elements, [id]: { type, props, children: [] } } };
}

export function removeBlock<S extends PageSpec>(spec: S, id: string): S {
  const { [id]: _, ...elements } = spec.elements;
  return inOrder({ ...spec, elements }, orderOf(spec).filter((c) => c !== id));
}

export function moveBlock<S extends PageSpec>(spec: S, id: string, by: -1 | 1): S {
  const order = orderOf(spec);
  const from = order.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= order.length) return spec;
  return inOrder(spec, spliced(spliced(order, from, 1), to, 0, id));
}

export const setBlock = <S extends PageSpec>(spec: S, id: string, props: Props): S => ({
  ...spec,
  elements: { ...spec.elements, [id]: { ...spec.elements[id], props } },
});

export type Path = (string | number)[];

/** The props with the value at path changed; undefined takes out the field, or the item of a list. */
export const writeAt = (props: Props, path: Path, value: unknown): Props => within(props, path, value) as Props;

/** The props with the text at path changed; an optional text left empty is taken out. */
export const writeText = (props: Props, path: Path, text: string, optional = false): Props => writeAt(props, path, text || !optional ? text : undefined);

function within(holder: unknown, [key, ...rest]: Path, value: unknown): unknown {
  if (Array.isArray(holder)) {
    const next = rest.length > 0 ? within(holder[Number(key)], rest, value) : value;
    return holder.flatMap((item, i) => (i !== key ? [item] : next === undefined ? [] : [next]));
  }
  const { [key]: old, ...others } = (holder ?? {}) as Props;
  const next = rest.length > 0 ? within(old, rest, value) : value;
  return next === undefined ? others : { ...(holder as Props), [key]: next };
}
