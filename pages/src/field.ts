import type { z } from "zod";

import type { Path } from "./document";

interface Def {
  type: string;
  innerType?: z.ZodType;
  element?: z.ZodType;
  shape?: Record<string, z.ZodType>;
  checks?: { _zod: { def: { check: string; minimum?: number; maximum?: number } } }[];
}

export interface Field {
  optional: boolean;
  list: boolean;
  min: number;
  max: number;
}

const DEFAULT_MAX = 4000;

const defOf = (schema?: z.ZodType) => schema?.def as unknown as Def | undefined;

const opened = (schema?: z.ZodType): z.ZodType | undefined => {
  const def = defOf(schema);
  return def?.type === "optional" ? opened(def.innerType) : schema;
};

/** What the block's own schema allows at a place in its props. */
export function fieldAt(props: z.ZodType, path: Path): Field {
  const found = path.reduce<z.ZodType | undefined>((at, step) => {
    const def = defOf(opened(at));
    return typeof step === "number" ? def?.element : def?.shape?.[step];
  }, props);
  const inner = opened(found);
  const limits = (defOf(inner)?.checks ?? []).map((check) => check._zod.def);
  const minimum = limits.find((l) => l.check === "min_length")?.minimum ?? 0;
  const maximum = limits.find((l) => l.check === "max_length")?.maximum ?? DEFAULT_MAX;
  return { optional: defOf(found)?.type === "optional", list: defOf(inner)?.type === "array", min: minimum, max: maximum };
}
