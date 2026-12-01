import type { HighlighterCore } from "shiki/core";

/** One run of code with its colour in the light and the dark theme. */
export interface Tok {
  text: string;
  light?: string;
  dark?: string;
}

const BY_EXTENSION: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  go: "go",
  rs: "rust",
  py: "python",
  rb: "ruby",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  hpp: "cpp",
  cs: "csharp",
  php: "php",
  json: "json",
  jsonc: "jsonc",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  css: "css",
  scss: "scss",
  html: "html",
  vue: "vue",
  svelte: "svelte",
  md: "markdown",
  mdx: "mdx",
  sql: "sql",
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  proto: "proto",
  graphql: "graphql",
  xml: "xml",
  svg: "xml",
  lua: "lua",
  zig: "zig",
};

const BY_NAME: Record<string, string> = {
  dockerfile: "docker",
  makefile: "make",
  "go.mod": "go",
};

/** The Shiki language a file is written in, from its path; null when unknown. */
export function languageOf(path: string | undefined): string | null {
  if (!path) return null;
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  if (BY_NAME[name]) return BY_NAME[name];
  if (name.startsWith("dockerfile")) return "docker";
  const dot = name.lastIndexOf(".");
  return dot < 0 ? null : (BY_EXTENSION[name.slice(dot + 1)] ?? null);
}

const LIGHT = "github-light";
const DARK = "github-dark";

let highlighter: Promise<HighlighterCore> | null = null;
const loaded = new Map<string, Promise<boolean>>();

function core(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, { bundledThemes }] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
      import("shiki/themes"),
    ]);
    return createHighlighterCore({
      themes: [bundledThemes[LIGHT](), bundledThemes[DARK]()],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  })();
  return highlighter;
}

async function ensure(h: HighlighterCore, lang: string): Promise<boolean> {
  let ready = loaded.get(lang);
  if (!ready) {
    ready = (async () => {
      const { bundledLanguages } = await import("shiki/langs");
      const grammar = bundledLanguages[lang as keyof typeof bundledLanguages];
      if (!grammar) return false;
      await h.loadLanguage(grammar);
      return true;
    })().catch(() => false);
    loaded.set(lang, ready);
  }
  return ready;
}

/** The code's lines as coloured runs; null when the language cannot be loaded. */
export async function tokenize(code: string, lang: string): Promise<Tok[][] | null> {
  const h = await core();
  if (!(await ensure(h, lang))) return null;
  const lines = h.codeToTokensWithThemes(code, { lang, themes: { light: LIGHT, dark: DARK } });
  return lines.map((line) =>
    line.map((t) => ({ text: t.content, light: t.variants.light?.color, dark: t.variants.dark?.color })),
  );
}

/**
 * Lays the word marks of a change over its colours, so a changed word keeps
 * its syntax colour. Null when both do not spell the same text.
 */
export function paint<M extends { text: string }>(colours: Tok[], marks: M[]): (Tok & { mark: M })[] | null {
  if (colours.map((c) => c.text).join("") !== marks.map((m) => m.text).join("")) return null;
  const out: (Tok & { mark: M })[] = [];
  let ci = 0;
  let cOff = 0;
  for (const mark of marks) {
    let left = mark.text.length;
    let mOff = 0;
    while (left > 0) {
      const c = colours[ci];
      const take = Math.min(left, c.text.length - cOff);
      out.push({ text: mark.text.slice(mOff, mOff + take), light: c.light, dark: c.dark, mark });
      left -= take;
      mOff += take;
      cOff += take;
      if (cOff === c.text.length) {
        ci++;
        cOff = 0;
      }
    }
  }
  return out;
}

/** The coloured runs of lines from..from+count-1 (1-based), joined as the block text joins them. */
export function blockColours(lines: Tok[][] | null, from: number, count: number, block: string): Tok[] | null {
  if (!lines || count === 0) return null;
  const out: Tok[] = [];
  for (let i = 0; i < count; i++) {
    const line = lines[from - 1 + i];
    if (!line) return null;
    out.push(...line);
    if (i < count - 1 || block.endsWith("\n")) out.push({ text: "\n" });
  }
  return out;
}
