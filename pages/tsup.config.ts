import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", document: "src/document.ts" },
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  external: ["react"],
  async onSuccess() {
    const { copyFile } = await import("node:fs/promises");
    await copyFile("src/pages.css", "dist/pages.css");
  },
});
