import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Rooted at playground/ and importing straight from ../src: a save in the
// package shows up here at once, with no tsup build and no npm publish.
export default defineConfig({
  root: __dirname,
  plugins: [react()],
  server: { port: 5198, host: "0.0.0.0" },
});
