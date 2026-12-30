package maildoc

// Guide tells a language model how to write a document this package accepts;
// it changes with Blocks. The caller adds the variables it fills.
const Guide = `A document is {"root":"page","elements":{id:{"type":string,"props":object,"children":[]}}}.
elements["page"] is {"type":"Page","props":{},"children":[block ids in reading order]}: 1 to 30 blocks, each listed once and without children. Blocks and their props, no other key allowed:
- Heading {"text"}: at most 200 characters. As the first block it is the mail's title, shown in its header.
- Text {"text"}: plain text, at most 4000 characters, no HTML nor Markdown; a line feed breaks the line.
- Button {"label","url"}: url is a full https address, or one link variable alone.
- Image {"url","alt"}: only an https image address you were given.
- Steps {"title"?,"items":[{"title","text"?}]}: 1 to 10 items.
- Code {"value"}: a one-time code, shown large.
- Details {"items":[{"label","value"}]}: 1 to 10 facts, an amount or a date.
- Divider {}.
A variable is written {{name}}. A block or a row holding an optional variable nobody filled is left out.`
