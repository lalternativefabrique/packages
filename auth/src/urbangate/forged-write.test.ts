import assert from "node:assert/strict";
import { test } from "node:test";
import { forgedWrite } from "./forged-write.ts";

const asked = (method: string, headers: Record<string, string> = {}) =>
  new Request("https://app.example/api/core/api/v1/notes", { method, headers });

test("a write from another site or a sibling sub-domain is forged", () => {
  for (const site of ["cross-site", "same-site"]) {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      assert.equal(
        forgedWrite(asked(method, { "sec-fetch-site": site, origin: "https://files.example" })),
        true,
        `${method} ${site}`,
      );
    }
  }
  assert.equal(forgedWrite(asked("POST", { "sec-fetch-site": "cross-site" })), true);
});

test("the page's own writes, a native app and a server pass", () => {
  assert.equal(forgedWrite(asked("POST", { "sec-fetch-site": "same-origin" })), false);
  assert.equal(forgedWrite(asked("POST", { "sec-fetch-site": "none" })), false);
  assert.equal(forgedWrite(asked("POST")), false);
  assert.equal(forgedWrite(asked("DELETE", { origin: "https://app.example" })), false);
});

test("a read is never forged: a sign-in comes back from another site with a GET", () => {
  assert.equal(forgedWrite(asked("GET", { "sec-fetch-site": "cross-site" })), false);
  assert.equal(forgedWrite(asked("HEAD", { "sec-fetch-site": "same-site" })), false);
});

test("a listed origin may write from its own pages", () => {
  const sibling = asked("POST", { "sec-fetch-site": "same-site", origin: "https://mail.example" });
  assert.equal(forgedWrite(sibling, ["https://mail.example"]), false);
  assert.equal(forgedWrite(sibling, ["https://other.example"]), true);
});
