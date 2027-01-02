import { randomUUID } from "node:crypto";
import { defineConfig } from "vite";

const photos = new Map<string, { type: string; body: Buffer }>();

export default defineConfig({
  server: { port: 5196, strictPort: true, host: "127.0.0.1" },
  plugins: [
    {
      name: "trial-photos",
      configureServer(server) {
        server.middlewares.use("/photos", (req, res) => {
          if (req.method === "POST") {
            const chunks: Buffer[] = [];
            req.on("data", (chunk: Buffer) => chunks.push(chunk));
            req.on("end", () => {
              const id = randomUUID();
              photos.set(id, { type: req.headers["content-type"] ?? "", body: Buffer.concat(chunks) });
              res.end(`/photos/${id}`);
            });
            return;
          }
          const photo = photos.get((req.url ?? "").slice(1));
          res.statusCode = photo ? 200 : 404;
          if (photo) res.setHeader("content-type", photo.type);
          res.end(photo?.body);
        });
      },
    },
  ],
});
