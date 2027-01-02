# packages

Standalone SDKs and shared packages for the Skalpai platform.

## skalpai/

| Package | Description |
| --- | --- |
| `sdk-go` | Go SDK — `go get github.com/lalternative/packages/skalpai/sdk-go` |
| `sdk-browser` | Browser SDK (`@digstack/skalpai-sdk-browser`) |
| `sdk-node` | Node SDK (`@digstack/skalpai-sdk-node`) |
| `sdk-feedback-widget` | Vanilla feedback widget (`@digstack/skalpai-feedback-widget`) |
| `sdk-react` | React wrapper for the feedback widget (`@digstack/skalpai-sdk-react`) |
| `sdk-feedback-native` | Feedback widget for React Native / Expo, iOS and Android (`@lalternative/skalpai-feedback-native`) |

JS packages form a single pnpm workspace (`pnpm-workspace.yaml`). `sdk-react`
depends on `sdk-feedback-widget` via `workspace:*`.

## alliag/

Tell Alliag what happens in a person's life with an app, from its server: sign-up, purchase, subscription, erasure. Both speak to `api.alliag.fr` with the app's secret key.

| Package | Description |
| --- | --- |
| `sdk` | Node, Bun and Deno (`@lalternative/alliag-sdk`) |
| `sdk-go` | `go get github.com/lalternative/packages/alliag/sdk-go` |
| `lifecycle` | Go apps with a JetStream: sign-ups, Lungor subscriptions and erasures, queued until Alliag answers |

## pages

`@lalternative/pages`: pages composed of blocks and saved as JSON in the json-render format. The block catalog, the data blocks (figure, bars, evolution, table, lanes, list), the person blocks (introduction, key figures, timeline, cards), the editorial blocks (article opening, text, quote, picture, sidebar, article list), the site blocks (opening, gallery, offers, hours, questions, contact), the picker that shows each block as it will render, the editor that writes a page in place block by block, and the page view. A data block names a query and never holds data; the other blocks hold what the person wrote. `pnpm --filter @lalternative/pages playground` shows it.

## go/

Brand-agnostic Go libraries. Independent Go modules (not part of the pnpm
workspace), each versioned with a path-prefixed tag (e.g. `go/fileguard/v0.5.0`).

| Package | Description |
| --- | --- |
| `release` | Publish build artifacts to a public S3 bucket the way the Skalpai CLIs ship: `<prefix>/<version>/` and `latest/`, one `SHA256SUMS`, public-read. Library plus `cmd/release`. `go run github.com/lalternative/packages/go/release/cmd/release@go/release/v0.1.0` |
| `busevents` | The shared bus contract — subjects each product publishes under `events.<product>.>` and their payloads, for producers and consumers alike. `go get github.com/lalternative/packages/go/busevents@go/busevents/v0.1.0` |
| `meet` | Server side of a LiveKit video call — role-scoped tokens, stage pinned in room metadata, webhooks, screen-share limits. UI in `meet/` (`@lalternative/meet`). `go get github.com/lalternative/packages/go/meet@go/meet/v0.1.0` |
| `pdftext` | Text layer of a PDF in pure Go, word by word with its position on the page, so columns stay apart. Malformed files are an error, never a panic; a scan is `ErrNoText`. `go get github.com/lalternative/packages/go/pdftext@go/pdftext/v0.1.0` |
| `docfacts` | Finds the amounts (to the cent, French formats), IBANs (mod-97) and dates a document prints, and checks the facts an extraction claims against them: what is missing, what nobody read, which column a figure sits in. `go get github.com/lalternative/packages/go/docfacts@go/docfacts/v0.1.0` |
| `organization` | Client of the suite's organization held by urbangate (urbangate ADR 0022): membership and role with a short cache, AuthZEN decisions on `urbangate:organization`, team and invitations. `go get github.com/lalternative/packages/go/organization@go/organization/v0.1.0` |
| `maildoc` | Mails written from blocks: the document a person or a model edits, the theme its sender shares, the variables filled per recipient, and the HTML and text sent. `go get github.com/lalternative/packages/go/maildoc@main` |
| `botguard` | Bot protection with no third party: a rate limit, an invisible proof-of-work past it, a signed token. `NewManaged` reads its policy from Skalpai and reports its counters there. `go get github.com/lalternative/packages/go/botguard@go/botguard/v0.3.0` |
| `transcribe` | Speech-to-text pipeline — ffmpeg chunking, parallel transcription with retry and Retry-After, duration and size gates, OpenAI/Groq/whisper.cpp providers. Needs ffmpeg and ffprobe on the host. `go get github.com/lalternative/packages/go/transcribe@go/transcribe/v0.1.0` |

The event-driven toolkit moved to [eventkit](https://github.com/lalternativefabrique/eventkit); search, fileguard, retrieval and language moved to [searchkit](https://github.com/lalternativefabrique/searchkit).

## spore/

The Spore SDKs moved to [spore-sdk](https://github.com/lalternativefabrique/spore-sdk).
