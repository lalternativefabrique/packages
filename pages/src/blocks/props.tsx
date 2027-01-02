import { z } from "zod";

export const line = (max: number) => z.string().min(1).max(max);
export const link = z.string().regex(/^https:\/\/\S+$/).max(2000);
export const picture = z.object({
  url: z.string().regex(/^(https:\/\/|\/(?!\/))\S+$/).max(2000),
  alt: z.string().max(250),
});
