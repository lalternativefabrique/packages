# highlight

A passage a person marks in what they read or write, found again everywhere:
a web page, a PDF, a mail, a note, a sheet (Nakr ADR 0073). A highlight
follows the container it is kept in and adds no permission of its own.

## Mounting it

```go
svc, err := highlight.Start(pool, "integration.", containers, currentUserID)
```

- `containers` answers whether a person reads a container, whether it
  shows every highlight kept in it, and which organization it belongs to.
- The host's migrations carry `migrations/`, and its `outbox_events` table has
  a `trace_headers JSONB` column: keeping into or out of a shared container
  of an organization, or erasing from it, carries `Nakr-Audit`,
  `Nakr-Audit-Organization`, `Nakr-Audit-Actor`, `Nakr-Audit-Object` (the
  container) and `Nakr-Audit-Detail` (the highlight's id only). A container
  of no organization is never marked.
- Events (`<prefix>highlight.made|annotated|kept|unkept|erased`) name what a
  highlight marks and where it is kept, never its words.

`RegisterRoutes` mounts the handlers as they are. A host that documents its
API wraps the exported handlers (`MarkHighlight`, `ListHighlightsOn`, …) with
its own swaggo annotations, as Nakr's core does.
