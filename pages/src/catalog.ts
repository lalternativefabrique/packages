import { defineCatalog, defineSchema, type PromptContext } from "@json-render/core";
import type { ComponentType } from "react";
import { z } from "zod";

import { BLOCK_WIDTHS, type Dataset } from "./document";

const RULES = [
  "Answer with one JSON object: { root, elements }. No text around it.",
  'The root element has type "Page" and empty props. Its children are the keys of the blocks, in reading order.',
  "An element has exactly three fields: type, props and children. A block has no children: [].",
  "Use only the blocks and the props listed here.",
  "A block that has a source never holds a figure, a name or a row of data: the server fills it in.",
  "Fill the other blocks only with what the person wrote or gave you. Never invent a fact, a figure, a quote, a date, a link or a picture: leave the block out.",
];

function pagePrompt({ catalog, options, formatZodType }: PromptContext): string {
  const { components } = catalog as { components: Record<string, { props: z.ZodType; description: string }> };
  return [
    options.system ?? "You compose a page out of blocks.",
    "BLOCKS",
    ...Object.entries(components).map(([type, c]) => `- ${type}: ${c.description} Props: ${formatZodType(c.props)}`),
    "RULES",
    ...[...RULES, ...(options.customRules ?? [])].map((rule) => `- ${rule}`),
  ].join("\n");
}

const pageSchema = defineSchema(
  (s) => ({
    spec: s.object({
      root: s.string(),
      elements: s.record(
        s.object({
          type: s.ref("catalog.components"),
          props: s.propsOf("catalog.components"),
          children: s.array(s.string()),
        }),
      ),
    }),
    catalog: s.object({
      components: s.map({ props: s.zod(), slots: s.array(s.string()), description: s.string() }),
    }),
  }),
  { promptTemplate: pagePrompt },
);

export interface BlockProps<P = Record<string, unknown>> {
  props: P;
  data?: Dataset;
}

export interface BlockText {
  placeholder: string;
  multiline?: boolean;
}

export interface BlockDefinition<S extends z.ZodObject = z.ZodObject> {
  family: "data" | "content";
  label: string;
  description: string;
  props: S;
  previewWidth: number;
  /** What an editor says of each text, by its place in the props without the indexes, such as "items.title". */
  texts?: Record<string, BlockText>;
  component: ComponentType<BlockProps<z.infer<S>>>;
}

export type BlockCatalog = Record<string, BlockDefinition>;

export function defineBlock<S extends z.ZodObject>(block: BlockDefinition<S>): BlockDefinition {
  return block as unknown as BlockDefinition;
}

export const width = z.union(BLOCK_WIDTHS.map((w) => z.literal(w))).describe("Columns out of 12");

export const dataBlockProps = {
  title: z.string().min(1).max(120),
  source: z.string().min(1),
  width,
};

export function createCatalog(blocks: BlockCatalog) {
  const components = Object.fromEntries(
    Object.entries(blocks).map(([type, block]) => [type, { props: block.props.strict(), slots: [], description: block.description }]),
  );
  return defineCatalog(pageSchema, {
    components: { ...components, Page: { props: z.object({}).strict(), slots: ["default"], description: "The page. Holds every block." } },
  });
}
