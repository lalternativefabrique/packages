import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ReviewCode } from "./review-code";
import { blockColours, languageOf, paint, tokenize } from "./syntax";

describe("languageOf", () => {
  it("reads the language from the extension or the file name", () => {
    expect(languageOf("web/src/skill-model.tsx")).toBe("tsx");
    expect(languageOf("core/billing/costs.go")).toBe("go");
    expect(languageOf("apps/Dockerfile.cortex")).toBe("docker");
    expect(languageOf(".sklp/stack/dev.yaml")).toBe("yaml");
    expect(languageOf("LICENSE")).toBeNull();
    expect(languageOf(undefined)).toBeNull();
  });
});

describe("paint", () => {
  it("cuts the colours at the word marks, so a changed word keeps its colour", () => {
    const out = paint(
      [
        { text: "const ", light: "#d73a49" },
        { text: "choosing", light: "#24292e" },
      ],
      [
        { text: "const ", kind: "same" },
        { text: "choo", kind: "added" },
        { text: "sing", kind: "same" },
      ],
    );
    expect(out?.map((p) => [p.text, p.light, p.mark.kind])).toEqual([
      ["const ", "#d73a49", "same"],
      ["choo", "#24292e", "added"],
      ["sing", "#24292e", "same"],
    ]);
  });

  it("gives up when both do not spell the same text", () => {
    expect(paint([{ text: "ab" }], [{ text: "abc" }])).toBeNull();
  });
});

describe("blockColours", () => {
  it("joins the lines of a block with the newlines the block has", () => {
    const lines = [[{ text: "a" }], [{ text: "b" }], [{ text: "c" }]];
    expect(blockColours(lines, 2, 2, "b\nc\n")?.map((t) => t.text).join("")).toBe("b\nc\n");
    expect(blockColours(lines, 3, 1, "c")?.map((t) => t.text).join("")).toBe("c");
    expect(blockColours(lines, 3, 2, "c\nd\n")).toBeNull();
  });
});

describe("tokenize", () => {
  it("colours Go in both themes", async () => {
    const lines = await tokenize('package main\n\nfunc main() { println("hi") }\n', "go");
    expect(lines?.[0].map((t) => t.text).join("")).toBe("package main");
    expect(lines?.[0][0].light).toMatch(/^#/);
    expect(lines?.[0][0].dark).toMatch(/^#/);
  });

  it("says null for a language it does not know", async () => {
    expect(await tokenize("x", "not-a-language")).toBeNull();
  });
});

describe("ReviewCode with a path", () => {
  afterEach(cleanup);

  it("colours the unchanged and the changed lines once the grammar is loaded", async () => {
    const { container } = render(
      <ReviewCode
        path="main.go"
        before={'package main\n\nfunc a() int { return 1 }\n'}
        after={'package main\n\nfunc a() int { return 2 }\n'}
      />,
    );
    await waitFor(() => expect(container.querySelectorAll(".lalt-review-tok").length).toBeGreaterThan(3), {
      timeout: 5000,
    });
    const changed = container.querySelector("mark.lalt-review-word-added");
    expect(changed?.textContent).toBe("2");
    expect(changed?.classList.contains("lalt-review-tok")).toBe(true);
    expect(container.textContent).toContain("func a() int { return 2 }");
  });
});
