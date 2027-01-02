import { test } from "node:test";
import assert from "node:assert/strict";
import { coreRefusal, createUrbangateAuth } from "./server.ts";
import type { UrbangateAuthConfig } from "./server.ts";
import { resetProvisioningTokenCache } from "../identity-provisioning.ts";
import { signer, unsigned } from "./test-keys.ts";

const identity = {
  id: "8f3a",
  traits: { email: "ana@example", name: "Ana" },
  verifiable_addresses: [{ value: "ana@example", verified: true }],
};
const session = {
  id: "s1",
  active: true,
  expires_at: "2027-01-01T00:00:00Z",
  identity,
};

const hydra = await signer();

function jwt(payload: Record<string, unknown>) {
  return hydra.sign({
    iss: "https://id.urbangate.dev",
    aud: ["https://id.urbangate.dev/oauth2/token", "tornad"],
    ...payload,
  });
}

function parseBody(body: RequestInit["body"]) {
  if (typeof body !== "string") return body;
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

function kratosStub(
  overrides: Record<string, (init: RequestInit) => Response> = {},
) {
  const calls: Array<{ key: string; body: unknown; headers: Headers }> = [];
  const fetchImpl = (async (url: URL | string, init: RequestInit = {}) => {
    const u = new URL(String(url));
    const key = `${init.method ?? "GET"} ${u.pathname}${u.search}`;
    calls.push({
      key,
      body: parseBody(init.body),
      headers: new Headers(init.headers),
    });
    if (overrides[key]) return overrides[key](init);
    if (key === "GET /self-service/login/api")
      return Response.json({ id: "L" });
    if (key === "GET /self-service/registration/api")
      return Response.json({ id: "R" });
    if (key === "GET /self-service/verification/api")
      return Response.json({ id: "V" });
    if (key === "POST /self-service/login?flow=L")
      return Response.json({ session_token: "ory_st", session });
    if (key === "POST /self-service/registration?flow=R") {
      return Response.json({
        session_token: "ory_st",
        session,
        continue_with: [{ action: "show_verification_ui", flow: { id: "V" } }],
      });
    }
    if (key === "POST /self-service/verification?flow=V")
      return Response.json({ id: "V", state: "passed_challenge" });
    if (key === "GET /sessions/whoami") {
      return new Headers(init.headers).get("x-session-token") === "ory_st"
        ? Response.json(session)
        : new Response("", { status: 401 });
    }
    if (key === "DELETE /self-service/logout/api")
      return new Response("", { status: 204 });
    if (key === "GET /.well-known/jwks.json")
      return Response.json({ keys: [hydra.jwk] });
    return new Response("{}", { status: 500 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function auth(fetchImpl: typeof fetch) {
  return createUrbangateAuth({
    product: "tornad",
    productName: "Tornad",
    kratosUrl: "http://kratos:4433",
    urbangate: {
      issuerUrl: "https://id.urbangate.dev",
      provisioner: { clientId: "tornad-provisioner", clientSecret: "p" },
      admin: { clientId: "tornad-admin", clientSecret: "a" },
    },
    fetch: fetchImpl,
  });
}

const post = (path: string, body: unknown, cookie = "") =>
  new Request(`https://tornad.dev/api/auth/${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });

test("sign-in by password sets the session cookie", async () => {
  const { fetchImpl, calls } = kratosStub();
  const res = await auth(fetchImpl).handler(
    post("sign-in/email", { email: "ana@example", password: "pw" }),
  );
  assert.equal(res.status, 200);
  assert.match(
    res.headers.get("set-cookie") ?? "",
    /tornad_session=ory_st; Path=\/; HttpOnly/,
  );
  const submitted = calls.find(
    (c) => c.key === "POST /self-service/login?flow=L",
  );
  assert.deepEqual(submitted?.body, {
    method: "password",
    identifier: "ana@example",
    password: "pw",
    transient_payload: { product: "tornad", product_name: "Tornad" },
  });
  const body = (await res.json()) as { user: { email: string; role: string } };
  assert.equal(body.user.email, "ana@example");
  assert.equal(body.user.role, "user");
});

test("a wrong password answers 401 invalid_credentials", async () => {
  const { fetchImpl } = kratosStub({
    "POST /self-service/login?flow=L": () =>
      Response.json(
        { ui: { messages: [{ id: 4000006, type: "error" }] } },
        { status: 400 },
      ),
  });
  const res = await auth(fetchImpl).handler(
    post("sign-in/email", { email: "ana@example", password: "x" }),
  );
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), {
    error: { code: "invalid_credentials", status: 401 },
  });
});

test("sign-up opens the session, keeps the verification flow, and the code verifies it", async () => {
  const { fetchImpl, calls } = kratosStub();
  const a = auth(fetchImpl);
  const res = await a.handler(
    post("sign-up/email", {
      email: "ana@example",
      password: "pw",
      name: "Ana",
    }),
  );
  assert.equal(res.status, 200);
  const cookies = res.headers.getSetCookie();
  assert.ok(cookies.some((c) => c.startsWith("tornad_session=ory_st")));
  assert.ok(cookies.some((c) => c.startsWith("tornad_flow=verification%3AV")));
  assert.deepEqual(
    calls.find((c) => c.key === "POST /self-service/registration?flow=R")?.body,
    {
      method: "password",
      traits: { email: "ana@example", name: "Ana" },
      password: "pw",
      transient_payload: { product: "tornad", product_name: "Tornad" },
    },
  );
  const verified = await a.handler(
    post(
      "email-otp/verify-email",
      { email: "ana@example", otp: "123456" },
      "tornad_flow=verification%3AV",
    ),
  );
  assert.equal(verified.status, 200);
  assert.deepEqual(
    calls.find((c) => c.key === "POST /self-service/verification?flow=V")?.body,
    {
      method: "code",
      code: "123456",
      transient_payload: { product: "tornad", product_name: "Tornad" },
    },
  );
});

test("get-session reads whoami and the role off the token cookie; sign-out clears everything", async () => {
  const { fetchImpl } = kratosStub();
  const a = auth(fetchImpl);
  const token = await jwt({
    sub: "8f3a",
    roles: ["tornad:admin"],
    exp: Math.floor(Date.now() / 1000) + 900,
  });
  const res = await a.handler(
    new Request("https://tornad.dev/api/auth/get-session", {
      headers: { cookie: `tornad_session=ory_st; tornad_token=${token}` },
    }),
  );
  const body = (await res.json()) as {
    user: { role: string; identityId: string };
  };
  assert.equal(body.user.role, "admin");
  assert.equal(body.user.identityId, "8f3a");
  const none = await a.handler(
    new Request("https://tornad.dev/api/auth/get-session"),
  );
  assert.equal(await none.json(), null);
  const out = await a.handler(post("sign-out", {}, "tornad_session=ory_st"));
  const cleared = out.headers.getSetCookie().filter((c) => c.includes("Max-Age=0"));
  assert.equal(cleared.length, 5);
  assert.ok(cleared.some((c) => c.startsWith("__Secure-better-auth.session_token=;") && c.includes("Secure")));
  assert.ok(cleared.some((c) => c.startsWith("better-auth.session_token=;") && !c.includes("Domain=")));
});

test("a sign-in expires the cookies the Better Auth server used to set", async () => {
  const { fetchImpl } = kratosStub();
  const res = await auth(fetchImpl).handler(
    post("sign-in/email", { email: "ana@example", password: "pw" }),
  );
  const cookies = res.headers.getSetCookie();
  assert.ok(cookies.some((c) => c.startsWith("tornad_session=ory_st")));
  assert.ok(cookies.some((c) => c.startsWith("__Secure-better-auth.session_token=;") && c.includes("Max-Age=0")));
  assert.ok(cookies.some((c) => c.startsWith("better-auth.session_token=;") && c.includes("Max-Age=0")));
});

test("accessToken exchanges when the cookie is missing or stale, and keeps a fresh one", async () => {
  const fresh = await jwt({
    sub: "8f3a",
    roles: [],
    exp: Math.floor(Date.now() / 1000) + 900,
  });
  const { fetchImpl } = kratosStub({
    "POST /oauth2/token": (init) => {
      const form = init.body as URLSearchParams;
      return form.get("grant_type") === "client_credentials"
        ? Response.json({ access_token: "m", expires_in: 3600 })
        : Response.json({ access_token: fresh, expires_in: 900 });
    },
    "POST /api/machine/sessions/exchange": () =>
      Response.json({ assertion: "a.b.c", identity_id: "8f3a", roles: [] }),
  });
  const a = auth(fetchImpl);
  const got = await a.accessToken(
    new Headers({ cookie: "tornad_session=ory_st" }),
  );
  assert.equal(got?.token, fresh);
  assert.match(got?.setCookie ?? "", /^tornad_token=/);
  const kept = await a.accessToken(
    new Headers({ cookie: `tornad_session=ory_st; tornad_token=${fresh}` }),
  );
  assert.deepEqual(kept, { token: fresh });
  assert.equal(await a.accessToken(new Headers()), null);
});

test("helpWidgetToken is null signed out, and a session yields the token for nakoda-support and messag-support", async () => {
  resetProvisioningTokenCache();
  const audiences: Array<string | null> = [];
  const fresh = await jwt({
    sub: "8f3a",
    roles: [],
    exp: Math.floor(Date.now() / 1000) + 900,
  });
  const a = auth(
    kratosStub({
      "POST /oauth2/token": (init) => {
        const form = init.body as URLSearchParams;
        if (form.get("grant_type") === "client_credentials")
          return Response.json({ access_token: "m", expires_in: 3600 });
        audiences.push(form.get("audience"));
        return Response.json({ access_token: fresh, expires_in: 900 });
      },
      "POST /api/machine/sessions/exchange": () =>
        Response.json({ assertion: "a.b.c", identity_id: "8f3a", roles: [] }),
    }).fetchImpl,
  );
  assert.equal(await a.helpWidgetToken(new Headers()), null);
  const before = Date.now();
  const got = await a.helpWidgetToken(
    new Headers({ cookie: "tornad_session=ory_st" }),
  );
  assert.equal(got?.token, fresh);
  assert.ok(got && got.expiresAt >= before + 900_000);
  assert.deepEqual(audiences, ["nakoda-support messag-support"]);
});

test("helpWidgetToken is null when urbangate refuses the session, and throws while it is unavailable", async () => {
  resetProvisioningTokenCache();
  const refused = auth(
    kratosStub({
      "POST /oauth2/token": () =>
        Response.json({ access_token: "m", expires_in: 3600 }),
      "POST /api/machine/sessions/exchange": () =>
        Response.json({ error: "inactive" }, { status: 403 }),
    }).fetchImpl,
  );
  assert.equal(
    await refused.helpWidgetToken(
      new Headers({ cookie: "tornad_session=ory_st" }),
    ),
    null,
  );
  resetProvisioningTokenCache();
  const down = auth(
    kratosStub({ "POST /oauth2/token": () => new Response("", { status: 503 }) })
      .fetchImpl,
  );
  await assert.rejects(
    down.helpWidgetToken(new Headers({ cookie: "tornad_session=ory_st" })),
  );
});

test("an unknown route is 404 and the social sign-in is 501", async () => {
  const a = auth(kratosStub().fetchImpl);
  assert.equal((await a.handler(post("nope", {}))).status, 404);
  assert.equal((await a.handler(post("sign-in/social", {}))).status, 501);
});

test("a code for an unknown address becomes a sign-up by code", async () => {
  const { fetchImpl, calls } = kratosStub({
    "POST /self-service/login?flow=L": () =>
      Response.json(
        {
          id: "L",
          ui: {
            messages: [
              {
                id: 4000035,
                type: "error",
                text: "This account does not exist or has not setup sign in with code.",
              },
            ],
          },
        },
        { status: 400 },
      ),
    "POST /self-service/registration?flow=R": (init) => {
      const b = JSON.parse(init.body as string) as { code?: string };
      if (!b.code) return Response.json({ id: "R", state: "sent_email" });
      return Response.json({ session_token: "ory_st", session });
    },
  });
  const a = auth(fetchImpl);
  const sent = await a.handler(
    post("email-otp/send-verification-otp", {
      email: "ana@example",
      type: "sign-in",
    }),
  );
  assert.equal(sent.status, 200);
  const flow = sent.headers.get("set-cookie") ?? "";
  assert.match(flow, /tornad_flow=registration%3AR/);
  const signedIn = await a.handler(
    post(
      "sign-in/email-otp",
      { email: "ana@example", otp: "123456" },
      flow.split(";")[0],
    ),
  );
  assert.equal(signedIn.status, 200);
  assert.match(
    signedIn.headers.get("set-cookie") ?? "",
    /tornad_session=ory_st/,
  );
  assert.ok(
    calls.some((c) => c.key === "POST /self-service/registration?flow=R"),
  );
});

test("every submit carries the product for urbangate's mail templates", async () => {
  const { fetchImpl, calls } = kratosStub({
    "POST /self-service/login?flow=L": (init) => {
      const b = JSON.parse(init.body as string) as { code?: string };
      return b.code
        ? Response.json({ session_token: "ory_st", session })
        : Response.json({ id: "L", state: "sent_email" });
    },
  });
  const a = auth(fetchImpl);
  const sent = await a.handler(
    post("email-otp/send-verification-otp", {
      email: "ana@example",
      type: "sign-in",
    }),
  );
  const flow = (sent.headers.get("set-cookie") ?? "").split(";")[0];
  await a.handler(
    post("sign-in/email-otp", { email: "ana@example", otp: "123456" }, flow),
  );
  await a.handler(
    post("sign-in/email", { email: "ana@example", password: "pw" }),
  );
  const submits = calls.filter((c) => c.key.startsWith("POST /self-service/"));
  assert.ok(submits.length >= 3);
  for (const c of submits) {
    assert.deepEqual(
      (c.body as { transient_payload?: unknown }).transient_payload,
      { product: "tornad", product_name: "Tornad" },
      c.key,
    );
  }
});

function recoveryStub(settings: (init: RequestInit) => Response) {
  return kratosStub({
    "POST /self-service/recovery?flow=RC": () =>
      Response.json(
        {
          id: "RC",
          continue_with: [
            { action: "set_ory_session_token", ory_session_token: "ory_st" },
            { action: "show_settings_ui", flow: { id: "S" } },
          ],
        },
        { status: 422 },
      ),
    "POST /self-service/settings?flow=S": settings,
  });
}

const aal2Refusal = () =>
  Response.json(
    { error: { id: "session_aal2_required", code: 403 } },
    { status: 403 },
  );

test("a reset refused for a second factor keeps the session and the settings flow", async () => {
  const { fetchImpl } = recoveryStub(aal2Refusal);
  const res = await auth(fetchImpl).handler(
    post(
      "email-otp/reset-password",
      { email: "ana@example", otp: "123456", password: "a-new-password" },
      "tornad_flow=recovery%3ARC",
    ),
  );
  assert.equal(res.status, 403);
  assert.equal(
    ((await res.json()) as { error: { code: string } }).error.code,
    "second_factor_required",
  );
  const cookies = res.headers.getSetCookie();
  assert.ok(cookies.some((c) => c.startsWith("tornad_session=ory_st")));
  assert.ok(cookies.some((c) => c.startsWith("tornad_flow=settings2fa%3AS")));
});

test("the second factor steps the session up, then sets the password", async () => {
  let stepped = false;
  const { fetchImpl, calls } = recoveryStub(() =>
    stepped ? Response.json({ id: "S", state: "success" }) : aal2Refusal(),
  );
  const withLogin = (async (url: URL | string, init: RequestInit = {}) => {
    const u = new URL(String(url));
    if (u.pathname === "/self-service/login/api" && u.searchParams.get("aal"))
      return Response.json({ id: "L2" });
    if (
      u.pathname === "/self-service/login" &&
      u.searchParams.get("flow") === "L2"
    ) {
      const b = JSON.parse(init.body as string) as { totp_code?: string };
      if (b.totp_code !== "123456")
        return Response.json(
          { id: "L2", ui: { messages: [{ id: 4000008, type: "error" }] } },
          { status: 400 },
        );
      stepped = true;
      return Response.json({ session });
    }
    return fetchImpl(url, init);
  }) as typeof fetch;
  const a = auth(withLogin);
  const cookie = "tornad_session=ory_st; tornad_flow=settings2fa%3AS";
  const wrong = await a.handler(
    post("second-factor/verify", { code: "000000", password: "p" }, cookie),
  );
  assert.equal(wrong.status, 400);
  assert.equal(
    ((await wrong.json()) as { error: { code: string } }).error.code,
    "invalid_code",
  );
  const ok = await a.handler(
    post(
      "second-factor/verify",
      { code: "123 456", password: "a-new-password" },
      cookie,
    ),
  );
  assert.equal(ok.status, 200);
  const settings = calls.filter(
    (c) => c.key === "POST /self-service/settings?flow=S",
  );
  assert.equal(settings.at(-1)?.headers.get("x-session-token"), "ory_st");
  assert.equal(
    (settings.at(-1)?.body as { password?: string }).password,
    "a-new-password",
  );
});

test("a backup code goes through lookup_secret", async () => {
  const bodies: Array<unknown> = [];
  const f = (async (url: URL | string, init: RequestInit = {}) => {
    const u = new URL(String(url));
    if (u.pathname === "/self-service/login/api")
      return Response.json({ id: "L2" });
    if (u.pathname === "/self-service/login") {
      bodies.push(JSON.parse(init.body as string));
      return Response.json({ session });
    }
    return Response.json({ id: "S", state: "success" });
  }) as typeof fetch;
  const res = await auth(f).handler(
    post(
      "second-factor/verify",
      { code: "ab12cd34", password: "p" },
      "tornad_session=ory_st; tornad_flow=settings2fa%3AS",
    ),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(bodies[0], {
    method: "lookup_secret",
    lookup_secret: "ab12cd34",
  });
});

test("a second sign-up with a known address answers already_registered", async () => {
  const { fetchImpl } = kratosStub({
    "POST /self-service/registration?flow=R": () =>
      Response.json(
        { id: "R", ui: { messages: [{ id: 4000007, type: "error" }] } },
        { status: 400 },
      ),
  });
  const res = await auth(fetchImpl).handler(
    post("sign-up/email", { email: "ana@example", password: "pw" }),
  );
  assert.equal(res.status, 409);
  assert.equal(
    ((await res.json()) as { error: { code: string } }).error.code,
    "already_registered",
  );
});

function deletionStub(deletions: () => Response) {
  resetProvisioningTokenCache();
  return kratosStub({
    "POST /oauth2/token": () =>
      Response.json({ access_token: "machine", expires_in: 900 }),
    "POST /api/v1/machine/accounts/deletions": deletions,
  });
}

function deletionAuth(
  fetchImpl: typeof fetch,
  steps: { cancelBilling?: () => Promise<void>; deleteData: () => Promise<void> },
) {
  return createUrbangateAuth({
    product: "tornad",
    kratosUrl: "http://kratos:4433",
    urbangate: {
      issuerUrl: "https://id.urbangate.dev",
      provisioner: { clientId: "tornad-provisioner", clientSecret: "p" },
      admin: { clientId: "tornad-admin", clientSecret: "a" },
    },
    fetch: fetchImpl,
    accountDeletion: () => steps,
  });
}

const signedIn = async () =>
  `tornad_session=ory_st; tornad_token=${await jwt({
    sub: "8f3a",
    roles: ["tornad:user"],
    exp: Math.floor(Date.now() / 1000) + 900,
  })}`;

test("delete-account runs billing then data, drops the role, and signs out", async () => {
  const { fetchImpl, calls } = deletionStub(() =>
    Response.json({ event_id: "e1" }, { status: 202 }),
  );
  const order: Array<string> = [];
  const res = await deletionAuth(fetchImpl, {
    cancelBilling: async () => void order.push("billing"),
    deleteData: async () => void order.push("data"),
  }).handler(post("delete-account", {}, await signedIn()));

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    deleted: true,
    steps: [
      { id: "billing", status: "done" },
      { id: "data", status: "done" },
    ],
  });
  assert.deepEqual(order, ["billing", "data"]);
  const drop = calls.find(
    (c) => c.key === "POST /api/v1/machine/accounts/deletions",
  );
  assert.deepEqual(drop?.body, { identity_id: "8f3a" });
  assert.ok(calls.some((c) => c.key === "DELETE /self-service/logout/api"));
  assert.equal(
    res.headers.getSetCookie().filter((c) => c.includes("Max-Age=0")).length,
    5,
  );
});

test("a failed billing step stops before the data and keeps the session", async () => {
  const { fetchImpl, calls } = deletionStub(() =>
    Response.json({ event_id: "e1" }, { status: 202 }),
  );
  let purged = false;
  const res = await deletionAuth(fetchImpl, {
    cancelBilling: async () => {
      throw new Error("lungor down");
    },
    deleteData: async () => {
      purged = true;
    },
  }).handler(post("delete-account", {}, await signedIn()));

  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), {
    deleted: false,
    steps: [
      { id: "billing", status: "failed" },
      { id: "data", status: "pending" },
    ],
  });
  assert.equal(purged, false);
  assert.ok(!calls.some((c) => c.key === "DELETE /self-service/logout/api"));
});

test("urbangate unreachable fails the data step so the person retries", async () => {
  const { fetchImpl } = deletionStub(
    () => new Response("", { status: 503 }),
  );
  const res = await deletionAuth(fetchImpl, {
    deleteData: async () => {},
  }).handler(post("delete-account", {}, await signedIn()));

  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), {
    deleted: false,
    steps: [{ id: "data", status: "failed" }],
  });
});

test("delete-account needs a session, and is 501 when the product wired none", async () => {
  const { fetchImpl } = deletionStub(() => Response.json({}));
  const unsigned = await deletionAuth(fetchImpl, {
    deleteData: async () => {},
  }).handler(post("delete-account", {}));
  assert.equal(unsigned.status, 401);
  const unwired = await auth(fetchImpl).handler(
    post("delete-account", {}, await signedIn()),
  );
  assert.equal(unwired.status, 501);
});

const signedInCookie = "tornad_session=ory_st";

test("update-user submits the profile with the other traits kept", async () => {
  const { fetchImpl, calls } = kratosStub({
    "GET /self-service/settings/api": () => Response.json({ id: "S" }),
    "POST /self-service/settings?flow=S": () => Response.json({ id: "S" }),
  });
  const res = await auth(fetchImpl).handler(
    post("update-user", { name: " Ana B " }, signedInCookie),
  );
  assert.equal(res.status, 200);
  const submitted = calls.find(
    (c) => c.key === "POST /self-service/settings?flow=S",
  );
  assert.deepEqual(submitted?.body, {
    method: "profile",
    traits: { email: "ana@example", name: "Ana B" },
    transient_payload: { product: "tornad", product_name: "Tornad" },
  });
  assert.equal(submitted?.headers.get("x-session-token"), "ory_st");
});

test("update-user needs a session and a name", async () => {
  const { fetchImpl } = kratosStub();
  const a = auth(fetchImpl);
  assert.equal((await a.handler(post("update-user", { name: "Ana" }))).status, 401);
  assert.equal(
    (await a.handler(post("update-user", { name: " " }, signedInCookie))).status,
    400,
  );
});

test("change-password re-proves the current one, sets the new one, and revokes the others", async () => {
  const { fetchImpl, calls } = kratosStub({
    "GET /self-service/login/api?refresh=true": () => Response.json({ id: "L" }),
    "GET /self-service/settings/api": () => Response.json({ id: "S" }),
    "POST /self-service/settings?flow=S": () => Response.json({ id: "S" }),
    "DELETE /sessions": () => Response.json({ count: 2 }),
  });
  const res = await auth(fetchImpl).handler(
    post(
      "change-password",
      { currentPassword: "old", newPassword: "new-pass1", revokeOtherSessions: true },
      signedInCookie,
    ),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: true, othersRevoked: true });
  const keys = calls.map((c) => c.key);
  assert.deepEqual(
    keys.filter((k) => k !== "GET /sessions/whoami"),
    [
      "GET /self-service/login/api?refresh=true",
      "POST /self-service/login?flow=L",
      "GET /self-service/settings/api",
      "POST /self-service/settings?flow=S",
      "DELETE /sessions",
    ],
  );
  const login = calls.find((c) => c.key === "POST /self-service/login?flow=L");
  assert.deepEqual(login?.body, {
    method: "password",
    identifier: "ana@example",
    password: "old",
    transient_payload: { product: "tornad", product_name: "Tornad" },
  });
  const settings = calls.find((c) => c.key === "POST /self-service/settings?flow=S");
  assert.equal((settings?.body as { password: string }).password, "new-pass1");
});

test("a wrong current password is 401 and the password is left alone", async () => {
  const { fetchImpl, calls } = kratosStub({
    "GET /self-service/login/api?refresh=true": () => Response.json({ id: "L" }),
    "POST /self-service/login?flow=L": () =>
      Response.json(
        { ui: { messages: [{ id: 4000006, type: "error" }] } },
        { status: 400 },
      ),
  });
  const res = await auth(fetchImpl).handler(
    post("change-password", { currentPassword: "bad", newPassword: "new-pass1" }, signedInCookie),
  );
  assert.equal(res.status, 401);
  assert.ok(!calls.some((c) => c.key.startsWith("GET /self-service/settings")));
});

test("change-password needs a session and both passwords", async () => {
  const { fetchImpl } = kratosStub();
  const a = auth(fetchImpl);
  assert.equal(
    (await a.handler(post("change-password", { currentPassword: "a", newPassword: "b" }))).status,
    401,
  );
  assert.equal(
    (await a.handler(post("change-password", { currentPassword: "a" }, signedInCookie))).status,
    400,
  );
});

const get = (path: string, cookie = "") =>
  new Request(`https://tornad.dev/api/auth/${path}`, {
    headers: cookie ? { cookie } : {},
  });

const machineToken = {
  "POST /oauth2/token": () =>
    Response.json({ access_token: "machine", expires_in: 3600 }),
};

test("recovery-email reads the address urbangate holds, not Kratos traits", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl, calls } = kratosStub({
    ...machineToken,
    "GET /api/machine/recovery-emails?identity_id=8f3a": () =>
      Response.json({ manageable: true, email: "ana@gmail.example", verified: false }),
  });
  const res = await auth(fetchImpl).handler(get("recovery-email", signedInCookie));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    email: "ana@gmail.example",
    verified: false,
    manageable: true,
  });
  const read = calls.find((c) => c.key.startsWith("GET /api/machine/recovery-emails"));
  assert.equal(read?.headers.get("authorization"), "Bearer machine");
});

test("recovery-email is null for an identity that never set one, and needs a session", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl } = kratosStub({
    ...machineToken,
    "GET /api/machine/recovery-emails?identity_id=8f3a": () =>
      Response.json({ manageable: false, email: null, verified: false }),
  });
  const a = auth(fetchImpl);
  const res = await a.handler(get("recovery-email", signedInCookie));
  assert.deepEqual(await res.json(), { email: null, verified: false, manageable: false });
  assert.equal((await a.handler(get("recovery-email"))).status, 401);
});

test("recovery-email answers unavailable when urbangate cannot be read", async () => {
  for (const answer of [
    () => new Response(null, { status: 404 }),
    () => new Response(null, { status: 503 }),
    () => {
      throw new TypeError("fetch failed");
    },
  ]) {
    resetProvisioningTokenCache();
    const { fetchImpl } = kratosStub({
      ...machineToken,
      "GET /api/machine/recovery-emails?identity_id=8f3a": answer,
    });
    const res = await auth(fetchImpl).handler(get("recovery-email", signedInCookie));
    assert.equal(res.status, 503);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, "unavailable");
  }
});

const sharedRecoveries = {
  ...machineToken,
  "POST /api/machine/recoveries": () =>
    Response.json({ sent: true }, { status: 202 }),
};

const urbangateWrites = {
  ...machineToken,
  "PUT /api/machine/recovery-emails": () =>
    Response.json({ identity_id: "8f3a", sent: true }),
};

test("setting a recovery email re-proves the password and lets urbangate write and mail it", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl, calls } = kratosStub({
    ...urbangateWrites,
    "GET /self-service/login/api?refresh=true": () => Response.json({ id: "L" }),
  });
  const res = await auth(fetchImpl).handler(
    post("recovery-email", { email: " Ana@Gmail.example ", password: "pw" }, signedInCookie),
  );
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie") ?? "", /tornad_flow=recoveryemail%3Asent;/);
  const write = calls.find((c) => c.key === "PUT /api/machine/recovery-emails");
  assert.deepEqual(write?.body, {
    identity_id: "8f3a",
    recovery_email: "ana@gmail.example",
    session_token: "ory_st",
  });
  assert.ok(!calls.some((c) => c.key.includes("/self-service/verification")));
  assert.ok(!calls.some((c) => c.key.includes("/self-service/settings")));
});

test("urbangate's refusals of a recovery email map to stable codes", async () => {
  const cases: Array<[number, unknown, number, string]> = [
    [422, { error: "email" }, 422, "invalid_email"],
    [422, { error: "same_as_account" }, 400, "same_as_account"],
    [403, { error: "role" }, 400, "role"],
    [403, { error: "session" }, 403, "reauth_required"],
    [404, { error: "not_found" }, 503, "unavailable"],
    [503, { error: "unavailable" }, 503, "unavailable"],
  ];
  for (const [status, answer, expected, code] of cases) {
    resetProvisioningTokenCache();
    const { fetchImpl } = kratosStub({
      ...urbangateWrites,
      "GET /self-service/login/api?refresh=true": () => Response.json({ id: "L" }),
      "PUT /api/machine/recovery-emails": () => Response.json(answer, { status }),
    });
    const res = await auth(fetchImpl).handler(
      post("recovery-email", { email: "ana@gmail.example", password: "pw" }, signedInCookie),
    );
    assert.equal(res.status, expected, code);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, code);
  }
});

test("the confirmation of a recovery address goes to urbangate with the signed-in identity", async () => {
  const flow = "tornad_flow=recoveryemail%3Asent";
  const cases: Array<[() => Response, number, string | null]> = [
    [() => Response.json({ verified: true }), 200, null],
    [() => Response.json({ error: "invalid_code" }, { status: 422 }), 400, "invalid_code"],
    [() => Response.json({ error: "expired" }, { status: 410 }), 410, "flow_expired"],
  ];
  for (const [answer, expected, code] of cases) {
    resetProvisioningTokenCache();
    const { fetchImpl, calls } = kratosStub({
      ...machineToken,
      "POST /api/machine/recovery-emails/verify": answer,
    });
    const res = await auth(fetchImpl).handler(
      post("email-otp/verify-email", { email: "ana@gmail.example", otp: "123456" }, `${signedInCookie}; ${flow}`),
    );
    assert.equal(res.status, expected);
    if (code)
      assert.equal(((await res.json()) as { error: { code: string } }).error.code, code);
    const sent = calls.find((c) => c.key === "POST /api/machine/recovery-emails/verify");
    assert.deepEqual(sent?.body, { identity_id: "8f3a", code: "123456" });
    assert.ok(!calls.some((c) => c.key.includes("/self-service/verification")));
  }
});

test("a recovery email urbangate refuses keeps the manage link", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl } = kratosStub({
    ...urbangateWrites,
    "GET /self-service/login/api?refresh=true": () => Response.json({ id: "L" }),
    "PUT /api/machine/recovery-emails": () =>
      Response.json({ error: "role" }, { status: 403 }),
  });
  const res = await auth(fetchImpl).handler(
    post("recovery-email", { email: "ana@gmail.example", password: "pw" }, signedInCookie),
  );
  assert.equal(res.status, 400);
  const { error } = (await res.json()) as { error: { code: string; manageAt: string } };
  assert.equal(error.code, "role");
  assert.match(error.manageAt, /\/settings\?section=recovery$/);
});

test("the recovery email cannot be the account's own address, and a wrong password saves nothing", async () => {
  const { fetchImpl, calls } = kratosStub({
    "GET /self-service/login/api?refresh=true": () => Response.json({ id: "L" }),
    "POST /self-service/login?flow=L": () =>
      Response.json(
        { ui: { messages: [{ id: 4000006, type: "error" }] } },
        { status: 400 },
      ),
  });
  const a = auth(fetchImpl);
  const same = await a.handler(
    post("recovery-email", { email: "ANA@example", password: "pw" }, signedInCookie),
  );
  assert.equal(same.status, 400);
  const wrong = await a.handler(
    post("recovery-email", { email: "ana@gmail.example", password: "bad" }, signedInCookie),
  );
  assert.equal(wrong.status, 401);
  assert.ok(!calls.some((c) => c.key.startsWith("GET /self-service/settings")));
});

test("an old session is asked to sign in again before a settings change", async () => {
  const { fetchImpl } = kratosStub({
    "GET /self-service/settings/api": () => Response.json({ id: "S" }),
    "POST /self-service/settings?flow=S": () =>
      Response.json(
        { error: { id: "session_refresh_required", code: 403 } },
        { status: 403 },
      ),
  });
  const res = await auth(fetchImpl).handler(
    post("update-user", { name: "Ana" }, "tornad_session=ory_st"),
  );
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), {
    error: { code: "session_refresh_required", status: 403 },
  });
});

async function exchangeStub(roles: Array<string>) {
  const fresh = await jwt({
    sub: "8f3a",
    roles,
    exp: Math.floor(Date.now() / 1000) + 900,
  });
  const stub = kratosStub({
    "POST /oauth2/token": (init) => {
      const form = init.body as URLSearchParams;
      return form.get("grant_type") === "client_credentials"
        ? Response.json({ access_token: "m", expires_in: 3600 })
        : Response.json({ access_token: fresh, expires_in: 900 });
    },
    "POST /api/machine/sessions/exchange": () =>
      Response.json({ assertion: "a.b.c", identity_id: "8f3a", roles }),
  });
  return { ...stub, fresh };
}

test("get-session exchanges an expired token so the role is the current one, and keeps the new token", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl } = await exchangeStub(["tornad:admin"]);
  const expired = await jwt({
    sub: "8f3a",
    roles: [],
    exp: Math.floor(Date.now() / 1000) - 60,
  });
  const res = await auth(fetchImpl).handler(
    new Request("https://tornad.dev/api/auth/get-session", {
      headers: { cookie: `tornad_session=ory_st; tornad_token=${expired}` },
    }),
  );
  const body = (await res.json()) as { user: { role: string } };
  assert.equal(body.user.role, "admin");
  assert.match(res.headers.getSetCookie().join(";"), /tornad_token=/);
});

test("get-session reads no role while urbangate cannot be reached", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl } = kratosStub({
    "POST /oauth2/token": () => new Response("", { status: 503 }),
  });
  const s = await auth(fetchImpl).getSession(
    new Headers({ cookie: "tornad_session=ory_st" }),
  );
  assert.equal(s?.user.role, "user");
  assert.equal(s?.user.identityId, "8f3a");
});

async function throughProxy(
  proxy: (request: Request) => Promise<Response>,
  request: Request,
) {
  const seen: Array<Headers> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: URL | string, init: RequestInit = {}) => {
    seen.push(new Headers(init.headers));
    return Response.json({ ok: true });
  }) as typeof fetch;
  try {
    return { res: await proxy(request), seen };
  } finally {
    globalThis.fetch = original;
  }
}

test("coreProxy refuses a request without a session by default", async () => {
  const { fetchImpl } = kratosStub();
  const proxy = auth(fetchImpl).coreProxy({ coreUrl: "http://core:8080" });
  const { res, seen } = await throughProxy(
    proxy,
    new Request("https://tornad.dev/api/v1/me"),
  );
  assert.equal(res.status, 401);
  assert.equal(seen.length, 0);
});

test("coreProxy forwards an anonymous request as it came when asked to", async () => {
  const { fetchImpl } = kratosStub();
  const proxy = auth(fetchImpl).coreProxy({
    coreUrl: "http://core:8080",
    anonymous: "forward",
  });
  const { res, seen } = await throughProxy(
    proxy,
    new Request("https://tornad.dev/api/v1/invitations/claim", {
      headers: { cookie: "other=1" },
    }),
  );
  assert.equal(res.status, 200);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].get("authorization"), null);
  assert.equal(seen[0].get("cookie"), null);
});

test("coreProxy keeps a caller's own credential when forwarding anonymous requests", async () => {
  const { fetchImpl } = kratosStub();
  const proxy = auth(fetchImpl).coreProxy({
    coreUrl: "http://core:8080",
    anonymous: "forward",
  });
  const { seen } = await throughProxy(
    proxy,
    new Request("https://tornad.dev/api/v1/customers", {
      headers: { authorization: "Bearer app-key" },
    }),
  );
  assert.equal(seen[0].get("authorization"), "Bearer app-key");
});

test("coreProxy attaches the person's token when there is a session, in either mode", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl, fresh } = await exchangeStub(["tornad:user"]);
  const proxy = auth(fetchImpl).coreProxy({
    coreUrl: "http://core:8080",
    anonymous: "forward",
  });
  const { res, seen } = await throughProxy(
    proxy,
    new Request("https://tornad.dev/api/v1/me", {
      headers: { cookie: "tornad_session=ory_st" },
    }),
  );
  assert.equal(seen[0].get("authorization"), `Bearer ${fresh}`);
  assert.match(res.headers.getSetCookie().join(";"), /tornad_token=/);
});

test("coreProxy refuses a write another site makes with the person's session, and lets its own through", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl } = await exchangeStub(["tornad:user"]);
  const proxy = auth(fetchImpl).coreProxy({
    coreUrl: "http://core:8080",
    anonymous: "forward",
  });
  const write = (headers: Record<string, string>) =>
    new Request("https://tornad.dev/api/v1/notes", {
      method: "POST",
      body: "{}",
      headers,
    });
  const forged = await throughProxy(
    proxy,
    write({
      cookie: "tornad_session=ory_st",
      "sec-fetch-site": "cross-site",
      origin: "https://evil.example",
    }),
  );
  assert.equal(forged.res.status, 403);
  assert.equal(forged.seen.length, 0);

  const own = await throughProxy(
    proxy,
    write({ cookie: "tornad_session=ory_st", "sec-fetch-site": "same-origin" }),
  );
  assert.equal(own.seen.length, 1);

  const native = await throughProxy(
    proxy,
    write({ cookie: "tornad_session=ory_st" }),
  );
  assert.equal(native.seen.length, 1);

  const visitor = await throughProxy(
    proxy,
    write({ "sec-fetch-site": "cross-site", origin: "https://pay.example" }),
  );
  assert.equal(visitor.seen.length, 1);
});

test("the auth routes refuse a write another site makes", async () => {
  const a = auth(async () => new Response("{}", { status: 500 }));
  const forged = new Request("https://tornad.dev/api/auth/sign-out", {
    method: "POST",
    body: "{}",
    headers: {
      "content-type": "application/json",
      cookie: "tornad_session=ory_st",
      "sec-fetch-site": "same-site",
      origin: "https://files.tornad.dev",
    },
  });
  const res = await a.handler(forged);
  assert.equal(res.status, 403);
  assert.deepEqual(res.headers.getSetCookie(), []);
});

test("coreProxy still turns a signed-in non-admin away from an admin-only core", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl } = await exchangeStub(["tornad:user"]);
  const proxy = auth(fetchImpl).coreProxy({
    coreUrl: "http://core:8080",
    adminOnly: true,
    anonymous: "forward",
  });
  const { res, seen } = await throughProxy(
    proxy,
    new Request("https://tornad.dev/api/v1/me", {
      headers: { cookie: "tornad_session=ory_st" },
    }),
  );
  assert.equal(res.status, 403);
  assert.equal(seen.length, 0);
});

test("coreProxy signs the person out when the core answers account_erased", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl } = await exchangeStub(["tornad:user"]);
  const proxy = auth(fetchImpl).coreProxy({ coreUrl: "http://core:8080" });
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json(
      { error: "account_erased", reopens_at: "2026-10-13T17:11:25Z" },
      { status: 403 },
    )) as typeof fetch;
  let res: Response;
  try {
    res = await proxy(
      new Request("https://tornad.dev/api/v1/me", {
        headers: { cookie: "tornad_session=ory_st" },
      }),
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(res.status, 401);
  const body = (await res.json()) as { error: { code: string; reopens_at?: string } };
  assert.equal(body.error.code, "account_erased");
  assert.equal(body.error.reopens_at, "2026-10-13T17:11:25Z");
  const cleared = res.headers.getSetCookie().filter((c) => c.includes("Max-Age=0"));
  assert.ok(cleared.some((c) => c.startsWith("tornad_session=;")));
  assert.ok(cleared.some((c) => c.startsWith("tornad_token=;")));
});

test("coreProxy relays any other 403 of the core as it came", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl } = await exchangeStub(["tornad:user"]);
  const proxy = auth(fetchImpl).coreProxy({ coreUrl: "http://core:8080" });
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json({ error: "not_authorized" }, { status: 403 })) as typeof fetch;
  let res: Response;
  try {
    res = await proxy(
      new Request("https://tornad.dev/api/v1/me", {
        headers: { cookie: "tornad_session=ory_st" },
      }),
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(res.status, 403);
  assert.equal(res.headers.getSetCookie().filter((c) => c.includes("Max-Age=0")).length, 0);
});

test("coreProxy answers 502 when the core cannot be reached", async () => {
  const { fetchImpl } = kratosStub();
  const proxy = auth(fetchImpl).coreProxy({
    coreUrl: "http://core:8080",
    anonymous: "forward",
  });
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  try {
    const res = await proxy(new Request("https://tornad.dev/api/v1/plans"));
    assert.equal(res.status, 502);
  } finally {
    globalThis.fetch = original;
  }
});

test("a token cookie Hydra did not sign is never read: it is exchanged again", async () => {
  const stranger = await signer();
  const claims = {
    iss: "https://id.urbangate.dev",
    aud: ["https://id.urbangate.dev/oauth2/token", "tornad"],
    sub: "8f3a",
    roles: ["tornad:admin"],
    exp: Math.floor(Date.now() / 1000) + 900,
  };
  const forged = [
    await stranger.sign(claims),
    unsigned("none", claims),
    unsigned("HS256", claims),
    await jwt({ ...claims, aud: ["other-product"] }),
  ];
  for (const token of forged) {
    resetProvisioningTokenCache();
    const { fetchImpl, calls } = await exchangeStub(["tornad:user"]);
    const res = await auth(fetchImpl).handler(
      new Request("https://tornad.dev/api/auth/get-session", {
        headers: { cookie: `tornad_session=ory_st; tornad_token=${token}` },
      }),
    );
    const body = (await res.json()) as { user: { role: string } };
    assert.equal(body.user.role, "user");
    assert.ok(calls.some((c) => c.key === "POST /api/machine/sessions/exchange"));
  }
});

test("a forged admin token cookie reads as user while urbangate cannot be reached", async () => {
  resetProvisioningTokenCache();
  const stranger = await signer();
  const forged = await stranger.sign({
    iss: "https://id.urbangate.dev",
    aud: ["tornad"],
    sub: "8f3a",
    roles: ["tornad:admin"],
    exp: Math.floor(Date.now() / 1000) + 900,
  });
  const { fetchImpl } = kratosStub({
    "POST /oauth2/token": () => new Response("", { status: 503 }),
    "GET /.well-known/jwks.json": () => new Response("", { status: 503 }),
  });
  const s = await auth(fetchImpl).getSession(
    new Headers({ cookie: `tornad_session=ory_st; tornad_token=${forged}` }),
  );
  assert.equal(s?.user.role, "user");
});

test("someone else's valid token cookie beside my session is exchanged, not read", async () => {
  resetProvisioningTokenCache();
  const theirs = await jwt({
    sub: "someone-else",
    roles: ["tornad:admin"],
    exp: Math.floor(Date.now() / 1000) + 900,
  });
  const { fetchImpl, calls } = await exchangeStub(["tornad:user"]);
  const res = await auth(fetchImpl).handler(
    new Request("https://tornad.dev/api/auth/get-session", {
      headers: { cookie: `tornad_session=ory_st; tornad_token=${theirs}` },
    }),
  );
  const body = (await res.json()) as { user: { role: string; identityId: string } };
  assert.equal(body.user.identityId, "8f3a");
  assert.equal(body.user.role, "user");
  assert.ok(calls.some((c) => c.key === "POST /api/machine/sessions/exchange"));
});

function authWith(
  fetchImpl: typeof fetch,
  extra: Partial<UrbangateAuthConfig> = {},
) {
  return createUrbangateAuth({
    product: "tornad",
    kratosUrl: "http://kratos:4433",
    urbangate: {
      issuerUrl: "https://id.urbangate.dev",
      provisioner: { clientId: "tornad-provisioner", clientSecret: "p" },
      admin: { clientId: "tornad-admin", clientSecret: "a" },
    },
    coreUrl: "http://core:4100",
    fetch: fetchImpl,
    ...extra,
  });
}

async function withCore(
  answer: (url: string, init: RequestInit) => Response,
  run: () => Promise<unknown>,
) {
  const seen: Array<{ url: string; headers: Headers }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: URL | string, init: RequestInit = {}) => {
    seen.push({ url: String(url), headers: new Headers(init.headers) });
    return answer(String(url), init);
  }) as typeof fetch;
  try {
    return { result: await run(), seen };
  } finally {
    globalThis.fetch = original;
  }
}

const signedInAs = async (roles: Array<string>) =>
  `tornad_session=ory_st; tornad_token=${await jwt({
    sub: "8f3a",
    roles,
    exp: Math.floor(Date.now() / 1000) + 900,
  })}`;

test("coreProxy strips its prefix and reaches the auth's own coreUrl", async () => {
  const { fetchImpl } = kratosStub();
  const proxy = authWith(fetchImpl).coreProxy({ stripPrefix: "/api/core" });
  const cookie = await signedInAs(["tornad:user"]);
  const { seen } = await withCore(
    () => Response.json({ ok: true }),
    () =>
      proxy(
        new Request("https://tornad.dev/api/core/chat/send?x=1", {
          headers: { cookie },
        }),
      ),
  );
  assert.equal(seen[0].url, "http://core:4100/chat/send?x=1");
});

test("coreProxy forwards only the cookies the core reads itself", async () => {
  const { fetchImpl } = kratosStub();
  const proxy = authWith(fetchImpl).coreProxy({
    forwardCookies: ["txl_trial"],
  });
  const cookie = `${await signedInAs(["tornad:user"])}; txl_trial=trial-xyz; other=1`;
  const { seen } = await withCore(
    () => Response.json({ ok: true }),
    () =>
      proxy(
        new Request("https://tornad.dev/api/v1/me", { headers: { cookie } }),
      ),
  );
  assert.equal(seen[0].headers.get("cookie"), "txl_trial=trial-xyz");
  assert.match(seen[0].headers.get("authorization") ?? "", /^Bearer /);
});

test("coreProxy relays an event stream unbuffered, every Set-Cookie, and no stale encoding", async () => {
  const { fetchImpl } = kratosStub();
  const proxy = authWith(fetchImpl).coreProxy();
  const cookie = await signedInAs(["tornad:user"]);
  const { result } = await withCore(
    () => {
      const h = new Headers({
        "content-type": "text/event-stream",
        "content-encoding": "gzip",
      });
      h.append("set-cookie", "a=1; Path=/");
      h.append("set-cookie", "b=2; Path=/");
      return new Response("data: hi\n\n", { headers: h });
    },
    () =>
      proxy(
        new Request("https://tornad.dev/api/v1/stream", {
          headers: { cookie },
        }),
      ),
  );
  const res = result as Response;
  assert.equal(res.headers.get("x-accel-buffering"), "no");
  assert.equal(res.headers.get("content-encoding"), null);
  assert.deepEqual(res.headers.getSetCookie(), ["a=1; Path=/", "b=2; Path=/"]);
});

test("coreProxy's adminOnly is a 503, not a 403, while the roles cannot be read", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl } = kratosStub({
    "POST /oauth2/token": () => new Response("", { status: 503 }),
  });
  const res = await authWith(fetchImpl).coreProxy({ adminOnly: true })(
    new Request("https://tornad.dev/api/v1/admin", {
      headers: { cookie: "tornad_session=ory_st" },
    }),
  );
  assert.equal(res.status, 503);
});

test("coreFetch calls the core as the person and tells a refusal from an outage", async () => {
  const { fetchImpl } = kratosStub();
  const a = authWith(fetchImpl);
  const cookie = await signedInAs(["tornad:user"]);
  const { result, seen } = await withCore(
    () => Response.json({ tenantId: "t1" }),
    () => a.coreFetch(new Headers({ cookie }), "/me"),
  );
  const call = result as Awaited<ReturnType<typeof a.coreFetch>>;
  assert.equal(call.status, "ok");
  assert.equal(seen[0].url, "http://core:4100/me");
  assert.match(seen[0].headers.get("authorization") ?? "", /^Bearer /);

  const out = await a.coreFetch(new Headers(), "/me");
  assert.deepEqual(out, { status: "signed_out" });
  assert.equal(coreRefusal(out as never).status, 401);

  const down = await withCore(
    () => {
      throw new Error("refused");
    },
    () => a.coreFetch(new Headers({ cookie }), "/me"),
  );
  assert.deepEqual(down.result, { status: "unavailable", cause: "core" });
  assert.equal(coreRefusal(down.result as never).status, 502);

  resetProvisioningTokenCache();
  const idpDown = kratosStub({
    "POST /oauth2/token": () => new Response("", { status: 503 }),
  });
  const noIdp = await authWith(idpDown.fetchImpl).coreFetch(
    new Headers({ cookie: "tornad_session=ory_st" }),
    "/me",
  );
  assert.deepEqual(noIdp, {
    status: "unavailable",
    cause: "identity_provider",
  });
  assert.equal(coreRefusal(noIdp as never).status, 503);

  resetProvisioningTokenCache();
  const refused = kratosStub({
    "POST /oauth2/token": () =>
      Response.json({ error: "invalid_client" }, { status: 401 }),
  });
  const wrongSecret = await authWith(refused.fetchImpl).coreFetch(
    new Headers({ cookie: "tornad_session=ory_st" }),
    "/me",
  );
  assert.deepEqual(wrongSecret, {
    status: "misconfigured",
    reason: "provisioner_refused",
  });
  const answer = coreRefusal(wrongSecret as never);
  assert.equal(answer.status, 500);
  assert.equal(
    ((await answer.json()) as { error: { code: string } }).error.code,
    "auth_misconfigured",
  );
});

test("requireAdmin: admin passes, user is 403, unknown roles are 503, signed out is 401", async () => {
  const { fetchImpl } = kratosStub();
  const a = authWith(fetchImpl);
  const ok = await a.requireAdmin(
    new Headers({ cookie: await signedInAs(["tornad:admin"]) }),
  );
  assert.ok("session" in ok && ok.session.user.role === "admin");
  const user = await a.requireAdmin(
    new Headers({ cookie: await signedInAs(["tornad:user"]) }),
  );
  assert.equal("response" in user && user.response.status, 403);
  const session = await a.requireSession(
    new Headers({ cookie: await signedInAs(["tornad:user"]) }),
  );
  assert.ok("session" in session);
  const none = await a.requireAdmin(new Headers());
  assert.equal("response" in none && none.response.status, 401);

  resetProvisioningTokenCache();
  const down = kratosStub({
    "POST /oauth2/token": () => new Response("", { status: 503 }),
  });
  const unknown = await authWith(down.fetchImpl).requireAdmin(
    new Headers({ cookie: "tornad_session=ory_st" }),
  );
  assert.equal("response" in unknown && unknown.response.status, 503);

  const kratosDown = kratosStub({
    "GET /sessions/whoami": () => new Response("", { status: 502 }),
  });
  const noKratos = await authWith(kratosDown.fetchImpl).requireSession(
    new Headers({ cookie: "tornad_session=ory_st" }),
  );
  assert.equal("response" in noKratos && noKratos.response.status, 503);
});

test("onAccountOpened waits for the address: not at a password sign-up, at its verification", async () => {
  const { fetchImpl } = kratosStub();
  const opened: Array<{ email: string; verified: boolean; cookie: string | null }> = [];
  const a = authWith(fetchImpl, {
    onAccountOpened: ({ user, headers }) => {
      opened.push({
        email: user.email,
        verified: user.emailVerified,
        cookie: headers.get("cookie"),
      });
      return ["tornad_invite=; Max-Age=0; Path=/"];
    },
  });
  const signUp = await a.handler(
    post("sign-up/email", { email: "ana@example", password: "pw" }),
  );
  assert.equal(signUp.status, 200);
  assert.equal(opened.length, 0);
  const flow = signUp.headers
    .getSetCookie()
    .filter((c) => c.startsWith("tornad_flow=") && !c.includes("Max-Age=0"))
    .at(-1)
    ?.split(";")[0];
  const verified = await a.handler(
    post("email-otp/verify-email", { email: "ana@example", otp: "123456" }, `tornad_session=ory_st; ${flow}`),
  );
  assert.equal(verified.status, 200);
  assert.deepEqual(opened, [
    { email: "ana@example", verified: true, cookie: "tornad_session=ory_st" },
  ]);
  assert.ok(verified.headers.getSetCookie().some((c) => c.startsWith("tornad_invite=")));
});

test("verifying an address later, outside a sign-up, opens no account", async () => {
  let calls = 0;
  const { fetchImpl } = kratosStub();
  await authWith(fetchImpl, { onAccountOpened: () => void calls++ }).handler(
    post("email-otp/verify-email", { email: "ana@example", otp: "123456" }, "tornad_session=ory_st; tornad_flow=verification%3AV"),
  );
  assert.equal(calls, 0);
});

test("a code sent again during a sign-up keeps the sign-up's mark", async () => {
  const { fetchImpl } = kratosStub({
    "POST /self-service/verification?flow=V": () =>
      Response.json({ id: "V", state: "sent_email" }),
  });
  const res = await authWith(fetchImpl).handler(
    post("email-otp/send-verification-otp", { email: "ana@example", type: "email-verification" }, "tornad_flow=verification%3AV0%3Aopened"),
  );
  assert.ok(res.headers.getSetCookie().some((c) => c.startsWith("tornad_flow=verification%3AV%3Aopened")));
});

test("onAccountOpened runs for a code that signs an address up, not for a sign-in", async () => {
  let calls = 0;
  const hook = { onAccountOpened: () => void calls++ };
  const login = kratosStub({
    "POST /self-service/login?flow=L": () =>
      Response.json({ session_token: "ory_st", session }),
  });
  await authWith(login.fetchImpl, hook).handler(
    post(
      "sign-in/email-otp",
      { email: "ana@example", otp: "123456" },
      "tornad_flow=login%3AL",
    ),
  );
  assert.equal(calls, 0);
  const registration = kratosStub({
    "POST /self-service/registration?flow=R": () =>
      Response.json({ session_token: "ory_st", session }),
  });
  await authWith(registration.fetchImpl, hook).handler(
    post(
      "sign-in/email-otp",
      { email: "ana@example", otp: "123456" },
      "tornad_flow=registration%3AR",
    ),
  );
  assert.equal(calls, 1);
});

test("a failing onAccountOpened never fails the sign-up", async () => {
  const { fetchImpl } = kratosStub();
  const warn = console.warn;
  console.warn = () => {};
  try {
    const res = await authWith(fetchImpl, {
      onAccountOpened: () => {
        throw new Error("lungor down");
      },
    }).handler(post("sign-up/email", { email: "ana@example", password: "pw" }));
    assert.equal(res.status, 200);
    assert.ok(
      res.headers
        .getSetCookie()
        .some((c) => c.startsWith("tornad_session=ory_st")),
    );
  } finally {
    console.warn = warn;
  }
});

test("coreProxy never lets the path choose the host", async () => {
  const { fetchImpl } = kratosStub();
  const proxy = authWith(fetchImpl, { coreUrl: "http://lungor-core" }).coreProxy({
    stripPrefix: "/api/core",
  });
  const cookie = await signedInAs(["tornad:user"]);
  for (const path of ["/api/core.evil.example/x", "/api/coreX", "/api/core//evil.example/x"]) {
    const { result, seen } = await withCore(
      () => Response.json({ ok: true }),
      () => proxy(new Request(`https://tornad.dev${path}`, { headers: { cookie } })),
    );
    assert.equal((result as Response).status, 404, path);
    assert.equal(seen.length, 0, path);
  }
  const plain = authWith(fetchImpl, { coreUrl: "http://lungor-core" }).coreProxy();
  const { result, seen } = await withCore(
    () => Response.json({ ok: true }),
    () => plain(new Request("https://tornad.dev//evil.example/x", { headers: { cookie } })),
  );
  assert.equal((result as Response).status, 404);
  assert.equal(seen.length, 0);
});

test("coreFetch refuses a path that would leave the core", async () => {
  const { fetchImpl } = kratosStub();
  const a = authWith(fetchImpl, { coreUrl: "http://lungor-core" });
  await assert.rejects(a.coreFetch(new Headers(), ".evil.example/x"));
  await assert.rejects(a.coreFetch(new Headers(), "//evil.example/x"));
});

test("forwardCookies may not name the auth's own cookies", () => {
  const { fetchImpl } = kratosStub();
  assert.throws(() => authWith(fetchImpl).coreProxy({ forwardCookies: ["tornad_session"] }));
  assert.throws(() => authWith(fetchImpl).coreProxy({ forwardCookies: ["tornad_admin"] }));
});

test("with nakoda, an opened account is reported once as signed up, with where the visit came from", async () => {
  const reported: Array<{ url: string; key: string | null; body: Record<string, string> }> = [];
  const { fetchImpl } = kratosStub({
    "POST /v1/events/account.signed_up": () => new Response("{}", { status: 202 }),
  });
  const spy = (async (url: URL | string, init: RequestInit = {}) => {
    if (String(url).includes("/v1/events/"))
      reported.push({
        url: String(url),
        key: new Headers(init.headers).get("authorization"),
        body: JSON.parse(String(init.body)),
      });
    return fetchImpl(url, init);
  }) as typeof fetch;
  const a = authWith(spy, { nakoda: { key: "nakoda_key_x" } });
  const signUp = await a.handler(post("sign-up/email", { email: "ana@example", password: "pw" }));
  const flow = signUp.headers
    .getSetCookie()
    .filter((c) => c.startsWith("tornad_flow=") && !c.includes("Max-Age=0"))
    .at(-1)
    ?.split(";")[0];
  const source = encodeURIComponent(
    JSON.stringify({ landing: "https://tornad.dev/?utm_source=newsletter", referrer: "https://mail.google.com/" }),
  );
  const verify = post("email-otp/verify-email", { email: "ana@example", otp: "123456" }, `tornad_session=ory_st; ${flow}`);
  verify.headers.set("x-nakoda-source", source);
  const verified = await a.handler(verify);
  assert.equal(verified.status, 200);
  assert.equal(reported.length, 1);
  assert.equal(reported[0].url, "https://clients.kaiin.fr/v1/events/account.signed_up");
  assert.equal(reported[0].key, "Bearer nakoda_key_x");
  assert.equal(reported[0].body.person_id, "8f3a");
  assert.equal(reported[0].body.event_id, "signed-up-8f3a");
  assert.equal(reported[0].body.source, "newsletter");
  assert.ok(reported[0].body.occurred_at);

  await a.handler(post("email-otp/verify-email", { email: "ana@example", otp: "123456" }, "tornad_session=ory_st; tornad_flow=verification%3AV"));
  assert.equal(reported.length, 1, "verifying an address outside a sign-up reports nothing");
});

test("nakoda's source falls back to the referrer's site, then to direct", async () => {
  const { signUpSource } = await import("./server.ts");
  assert.equal(signUpSource(encodeURIComponent(JSON.stringify({ landing: "https://tornad.dev/", referrer: "https://www.linkedin.com/feed" }))), "linkedin.com");
  assert.equal(signUpSource(encodeURIComponent(JSON.stringify({ landing: "https://tornad.dev/", referrer: "https://tornad.dev/pricing" }))), "direct");
  assert.equal(signUpSource(null), "direct");
  assert.equal(signUpSource("%%%"), "direct");
});

test("a nakoda that cannot be reached does not stop the sign-up", async () => {
  const { fetchImpl } = kratosStub({
    "POST /v1/events/account.signed_up": () => { throw new Error("down"); },
  });
  const a = authWith(fetchImpl, { nakoda: { key: "k" } });
  const signUp = await a.handler(post("sign-up/email", { email: "ana@example", password: "pw" }));
  const flow = signUp.headers.getSetCookie().filter((c) => c.startsWith("tornad_flow=") && !c.includes("Max-Age=0")).at(-1)?.split(";")[0];
  const verified = await a.handler(post("email-otp/verify-email", { email: "ana@example", otp: "123456" }, `tornad_session=ory_st; ${flow}`));
  assert.equal(verified.status, 200);
});

function ownedStub(
  overrides: Record<string, (init: RequestInit) => Response> = {},
) {
  resetProvisioningTokenCache();
  return kratosStub({
    "GET /api/v1/machine/identifiers/ana": () => new Response(null, { status: 204 }),
    "POST /oauth2/token": () =>
      Response.json({ access_token: "machine", expires_in: 900 }),
    "POST /api/machine/identities": () =>
      Response.json({ identity_id: "8f3a", created: true }),
    "PUT /api/machine/passwords": () =>
      Response.json({ identity_id: "8f3a", created: false }),
    ...overrides,
  });
}

test("a sign-up under an owned domain asks the core, provisions verified, signs in, and opens the account", async () => {
  const { fetchImpl, calls } = ownedStub();
  const opened: Array<{ email: string; verified: boolean }> = [];
  const a = authWith(fetchImpl, {
    ownedDomains: ["Messag.eco"],
    onAccountOpened: ({ user }) => {
      opened.push({ email: user.email, verified: user.emailVerified });
    },
  });
  const res = await a.handler(
    post("sign-up/email", { email: "Ana@messag.eco", password: "pw", name: "ana" }),
  );
  assert.equal(res.status, 200);
  const cookies = res.headers.getSetCookie();
  assert.ok(cookies.some((c) => c.startsWith("tornad_session=ory_st")));
  assert.ok(!cookies.some((c) => c.startsWith("tornad_flow=verification")));
  const keys = calls.map((c) => c.key);
  assert.deepEqual(
    keys.filter((k) => !k.startsWith("GET /.well-known")),
    [
      "GET /api/v1/machine/identifiers/ana",
      "POST /oauth2/token",
      "POST /api/machine/identities",
      "PUT /api/machine/passwords",
      "GET /self-service/login/api",
      "POST /self-service/login?flow=L",
    ],
  );
  assert.deepEqual(
    calls.find((c) => c.key === "POST /api/machine/identities")?.body,
    { email: "ana@messag.eco", email_verified: true, name: "ana", role: "tornad:user", product: "tornad", exclusive: true },
  );
  assert.deepEqual(
    calls.find((c) => c.key === "PUT /api/machine/passwords")?.body,
    { email: "ana@messag.eco", password: "pw" },
  );
  assert.deepEqual(opened, [{ email: "ana@example", verified: true }]);
});

test("a sign-up under an owned domain hands its claim to the core's identifier check", async () => {
  const { fetchImpl, calls } = ownedStub({
    "GET /api/v1/machine/identifiers/ana?claim=t%2B1": () => new Response(null, { status: 204 }),
  });
  const a = authWith(fetchImpl, { ownedDomains: ["messag.eco"] });
  const res = await a.handler(
    post("sign-up/email", { email: "ana@messag.eco", password: "pw", claim: "t+1" }),
  );
  assert.equal(res.status, 200);
  assert.ok(calls.some((c) => c.key === "GET /api/v1/machine/identifiers/ana?claim=t%2B1"));
});

test("the core's identifier check is told who is signing up", async () => {
  for (const [visitorIp, want] of [
    [undefined, "198.51.100.7"],
    [() => "203.0.113.4", "203.0.113.4"],
    [() => undefined, null],
  ] as const) {
    const { fetchImpl } = ownedStub();
    let told: string | null | undefined;
    const res = await authWith(
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes("/machine/identifiers/"))
          told = new Headers(init?.headers).get("x-forwarded-for");
        return fetchImpl(input, init);
      }) as typeof fetch,
      { ownedDomains: ["messag.eco"], ...(visitorIp ? { visitorIp } : {}) },
    ).handler(
      new Request("https://tornad.dev/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "192.0.2.1, 198.51.100.7",
        },
        body: JSON.stringify({ email: "ana@messag.eco", password: "pw" }),
      }),
    );
    assert.equal(res.status, 200);
    assert.equal(told, want);
  }
});

test("the core refuses the identifier before anything is created", async () => {
  for (const [status, body, code] of [
    [409, { error: "taken" }, "already_registered"],
    [400, { error: "reserved" }, "identifier_refused"],
    [429, { error: "rate_limited" }, "rate_limited"],
    [500, {}, "unavailable"],
  ] as const) {
    const { fetchImpl, calls } = ownedStub({
      "GET /api/v1/machine/identifiers/ana": () => Response.json(body, { status }),
    });
    const res = await authWith(fetchImpl, { ownedDomains: ["messag.eco"] }).handler(
      post("sign-up/email", { email: "ana@messag.eco", password: "pw" }),
    );
    assert.equal(res.status, status === 500 ? 503 : status);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, code);
    assert.ok(!calls.some((c) => c.key.includes("/api/machine/identities") || c.key.includes("/self-service/")));
  }
});

test("an owned address already enrolled is refused, and its password is left alone", async () => {
  const { fetchImpl, calls } = ownedStub({
    "POST /api/machine/identities": () =>
      Response.json({ identity_id: "8f3a", created: false }),
  });
  const res = await authWith(fetchImpl, { ownedDomains: ["messag.eco"] }).handler(
    post("sign-up/email", { email: "ana@messag.eco", password: "pw" }),
  );
  assert.equal(res.status, 409);
  assert.ok(!calls.some((c) => c.key === "PUT /api/machine/passwords"));
  assert.ok(!calls.some((c) => c.key.startsWith("POST /self-service/login")));
});

test("urbangate refusing the exclusive provisioning is already_registered, nothing else is called", async () => {
  const { fetchImpl, calls } = ownedStub({
    "POST /api/machine/identities": () =>
      Response.json({ error: "already_registered" }, { status: 409 }),
  });
  const res = await authWith(fetchImpl, { ownedDomains: ["messag.eco"] }).handler(
    post("sign-up/email", { email: "ana@messag.eco", password: "pw" }),
  );
  assert.equal(res.status, 409);
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, "already_registered");
  assert.ok(!calls.some((c) => c.key === "PUT /api/machine/passwords"));
  assert.ok(!calls.some((c) => c.key.startsWith("POST /self-service/login")));
});

test("an unreachable core refuses the owned sign-up with 503", async () => {
  const { fetchImpl } = ownedStub({
    "GET /api/v1/machine/identifiers/ana": () => {
      throw new Error("connection refused");
    },
  });
  const res = await authWith(fetchImpl, { ownedDomains: ["messag.eco"] }).handler(
    post("sign-up/email", { email: "ana@messag.eco", password: "pw" }),
  );
  assert.equal(res.status, 503);
});

test("an external address keeps the registration flow on a product with owned domains", async () => {
  const { fetchImpl, calls } = ownedStub();
  const res = await authWith(fetchImpl, { ownedDomains: ["messag.eco"] }).handler(
    post("sign-up/email", { email: "ana@example", password: "pw" }),
  );
  assert.equal(res.status, 200);
  assert.ok(calls.some((c) => c.key === "POST /self-service/registration?flow=R"));
  assert.ok(!calls.some((c) => c.key.includes("/api/machine/")));
});

test("ownedDomains needs a coreUrl", () => {
  assert.throws(() =>
    createUrbangateAuth({
      product: "tornad",
      kratosUrl: "http://kratos:4433",
      urbangate: {
        issuerUrl: "https://id.urbangate.dev",
        provisioner: { clientId: "p", clientSecret: "p" },
        admin: { clientId: "a", clientSecret: "a" },
      },
      ownedDomains: ["messag.eco"],
    }),
  );
});

const reusedRefusal = () =>
  Response.json(
    { id: "S", ui: { nodes: [{ messages: [{ id: 4000039, type: "error" }] }] } },
    { status: 400 },
  );

test("a reset refused for reusing the password keeps the recovery session and settings flow", async () => {
  const { fetchImpl } = recoveryStub(reusedRefusal);
  const res = await auth(fetchImpl).handler(
    post(
      "email-otp/reset-password",
      { email: "ana@example", otp: "123456", password: "the-old-password" },
      "tornad_flow=recovery%3ARC",
    ),
  );
  assert.equal(res.status, 422);
  assert.equal(
    ((await res.json()) as { error: { code: string } }).error.code,
    "password_reused",
  );
  const cookies = res.headers.getSetCookie();
  assert.ok(cookies.some((c) => c.startsWith("tornad_session=ory_st")));
  assert.ok(cookies.some((c) => c.startsWith("tornad_flow=settings%3AS")));
});

test("a reset retried after a refusal sets the password on the kept settings flow without the spent code", async () => {
  const { fetchImpl, calls } = recoveryStub(() =>
    Response.json({ id: "S", state: "success" }),
  );
  const res = await auth(fetchImpl).handler(
    post(
      "email-otp/reset-password",
      { email: "ana@example", otp: "123456", password: "a-new-password" },
      "tornad_session=ory_st; tornad_flow=settings%3AS",
    ),
  );
  assert.equal(res.status, 200);
  assert.ok(!calls.some((c) => c.key.startsWith("POST /self-service/recovery")));
  const settings = calls.find((c) => c.key === "POST /self-service/settings?flow=S");
  assert.equal(settings?.headers.get("x-session-token"), "ory_st");
  assert.ok(
    res.headers.getSetCookie().some((c) => /^tornad_flow=;.*Max-Age=0/.test(c)),
  );
});

test("a retry on an expired kept settings flow opens a fresh one on the recovery session", async () => {
  const { fetchImpl, calls } = kratosStub({
    "POST /self-service/settings?flow=S": () =>
      Response.json({ error: { code: 410 } }, { status: 410 }),
    "GET /self-service/settings/api": () => Response.json({ id: "S2" }),
    "POST /self-service/settings?flow=S2": () =>
      Response.json({ id: "S2", state: "success" }),
  });
  const res = await auth(fetchImpl).handler(
    post(
      "email-otp/reset-password",
      { email: "ana@example", otp: "", password: "a-new-password" },
      "tornad_session=ory_st; tornad_flow=settings%3AS",
    ),
  );
  assert.equal(res.status, 200);
  assert.ok(calls.some((c) => c.key === "POST /self-service/settings?flow=S2"));
});

test("a resent recovery code replaces a kept settings flow and reads the newest of duplicated flow cookies", async () => {
  const { fetchImpl, calls } = kratosStub({
    ...sharedRecoveries,
    "GET /self-service/recovery/api": () => Response.json({ id: "RC2" }),
    "POST /self-service/recovery?flow=RC2": (init) => {
      const b = JSON.parse(init.body as string) as { code?: string };
      return b.code
        ? Response.json(
            {
              id: "RC2",
              continue_with: [
                { action: "set_ory_session_token", ory_session_token: "ory_st2" },
                { action: "show_settings_ui", flow: { id: "S2" } },
              ],
            },
            { status: 422 },
          )
        : Response.json({ id: "RC2", state: "sent_email" });
    },
    "POST /self-service/settings?flow=S2": () =>
      Response.json({ id: "S2", state: "success" }),
  });
  const a = auth(fetchImpl);
  const sent = await a.handler(
    post(
      "email-otp/send-verification-otp",
      { email: "ana@example", type: "forget-password" },
      "tornad_session=ory_st; tornad_flow=settings%3AS",
    ),
  );
  assert.ok(
    sent.headers.getSetCookie().some((c) => c.startsWith("tornad_flow=recovery%3ARC2")),
  );
  const res = await a.handler(
    post(
      "email-otp/reset-password",
      { email: "ana@example", otp: "654321", password: "a-new-password" },
      "tornad_session=ory_st; tornad_flow=recovery%3ASTALE; tornad_flow=recovery%3ARC2",
    ),
  );
  assert.equal(res.status, 200);
  assert.ok(calls.some((c) => c.key === "POST /self-service/settings?flow=S2"));
});

test("a flow cookie written under a cookie domain expires its host-only twin", async () => {
  const { fetchImpl } = kratosStub({
    ...sharedRecoveries,
    "GET /self-service/recovery/api": () => Response.json({ id: "RC" }),
    "POST /self-service/recovery?flow=RC": () =>
      Response.json({ id: "RC", state: "sent_email" }),
  });
  const res = await authWith(fetchImpl, {
    cookie: { domain: ".tornad.dev" },
  }).handler(
    post("email-otp/send-verification-otp", {
      email: "ana@example",
      type: "forget-password",
    }),
  );
  const flows = res.headers
    .getSetCookie()
    .filter((c) => c.startsWith("tornad_flow="));
  assert.equal(flows.length, 2);
  assert.match(flows[0], /^tornad_flow=;.*Max-Age=0/);
  assert.doesNotMatch(flows[0], /Domain=/);
  assert.match(flows[1], /^tornad_flow=recovery%3ARC;.*Domain=\.tornad\.dev/);
});

test("a sign-in the core refuses on invitation answers 403 and closes the Kratos session", async () => {
  const { fetchImpl, calls } = kratosStub({
    "POST /oauth2/token": () =>
      Response.json({ access_token: "m", expires_in: 3600 }),
    "POST /api/machine/sessions/exchange": () =>
      Response.json({ error: "invitation_required" }, { status: 403 }),
  });
  const res = await auth(fetchImpl).handler(
    post("sign-in/email", { email: "ana@example", password: "pw" }),
  );
  assert.equal(res.status, 403);
  const body = (await res.json()) as { error: { code: string } };
  assert.equal(body.error.code, "invitation_required");
  assert.ok(!(res.headers.get("set-cookie") ?? "").includes("tornad_session=ory_st"));
  const logout = calls.find((c) => c.key === "DELETE /self-service/logout/api");
  assert.deepEqual(logout?.body, { session_token: "ory_st" });
});

test("a sign-in the core admits carries the person's token with the session", async () => {
  const fresh = await jwt({
    sub: "8f3a",
    roles: ["tornad:user"],
    exp: Math.floor(Date.now() / 1000) + 900,
  });
  const { fetchImpl } = kratosStub({
    "POST /oauth2/token": (init) => {
      const form = init.body as URLSearchParams;
      return form.get("grant_type") === "client_credentials"
        ? Response.json({ access_token: "m", expires_in: 3600 })
        : Response.json({ access_token: fresh, expires_in: 900 });
    },
    "POST /api/machine/sessions/exchange": () =>
      Response.json({ assertion: "a.b.c", identity_id: "8f3a", roles: ["tornad:user"] }),
  });
  const res = await auth(fetchImpl).handler(
    post("sign-in/email", { email: "ana@example", password: "pw" }),
  );
  assert.equal(res.status, 200);
  const cookies = res.headers.getSetCookie();
  assert.ok(cookies.some((c) => c.startsWith("tornad_session=ory_st")));
  assert.ok(cookies.some((c) => c.startsWith(`tornad_token=${fresh}`)));
});

test("a sign-in still opens when urbangate cannot answer the exchange", async () => {
  const { fetchImpl } = kratosStub({
    "POST /oauth2/token": () => new Response(null, { status: 503 }),
  });
  const res = await auth(fetchImpl).handler(
    post("sign-in/email", { email: "ana@example", password: "pw" }),
  );
  assert.equal(res.status, 200);
  assert.ok(res.headers.getSetCookie().some((c) => c.startsWith("tornad_session=ory_st")));
});

const aal1 = { ...session, authenticator_assurance_level: "aal1" };
const aal2 = { ...session, authenticator_assurance_level: "aal2" };
const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string } }).error.code;

function twoFactorLogin(enrolled: boolean) {
  return kratosStub({
    "POST /self-service/login?flow=L": () =>
      Response.json({ session_token: "ory_st", session: aal1 }),
    "GET /self-service/login/api?aal=aal2": () =>
      enrolled
        ? Response.json({
            id: "L2",
            ui: { nodes: [{ attributes: { name: "totp_code" } }] },
          })
        : Response.json(
            { error: { message: "no second factor" } },
            { status: 400 },
          ),
    "POST /self-service/login?flow=L2": (init) => {
      const b = JSON.parse(init.body as string) as { totp_code?: string };
      return b.totp_code === "123456"
        ? Response.json({ session: aal2 })
        : Response.json(
            { id: "L2", ui: { messages: [{ id: 4000008, type: "error" }] } },
            { status: 400 },
          );
    },
  });
}

test("a password sign-in without a second factor signs in at once", async () => {
  const { fetchImpl } = twoFactorLogin(false);
  const res = await auth(fetchImpl).handler(
    post("sign-in/email", { email: "ana@example", password: "pw" }),
  );
  assert.equal(res.status, 200);
  assert.ok(
    res.headers.getSetCookie().some((c) => c.startsWith("tornad_session=ory_st")),
  );
});

test("a sign-in holding TOTP asks the code before the session is set", async () => {
  const { fetchImpl, calls } = twoFactorLogin(true);
  const a = auth(fetchImpl);
  const first = await a.handler(
    post("sign-in/email", { email: "ana@example", password: "pw" }),
  );
  assert.equal(first.status, 403);
  assert.equal(await errorOf(first), "second_factor_required");
  const cookies = first.headers.getSetCookie();
  assert.ok(!cookies.some((c) => c.startsWith("tornad_session=")));
  assert.ok(
    cookies.some((c) => c.startsWith("tornad_flow=login2fa%3AL2%3Aory_st")),
  );
  const pending = "tornad_flow=login2fa%3AL2%3Aory_st";

  const wrong = await a.handler(
    post("sign-in/second-factor", { code: "000000" }, pending),
  );
  assert.equal(wrong.status, 400);
  assert.equal(await errorOf(wrong), "invalid_code");

  const ok = await a.handler(
    post("sign-in/second-factor", { code: "123 456" }, pending),
  );
  assert.equal(ok.status, 200);
  assert.equal(
    ((await ok.json()) as { user: { email: string } }).user.email,
    "ana@example",
  );
  const set = ok.headers.getSetCookie();
  assert.ok(set.some((c) => c.startsWith("tornad_session=ory_st")));
  assert.ok(set.some((c) => /^tornad_flow=;/.test(c)));
  const step = calls.find((c) => c.key === "POST /self-service/login?flow=L2");
  assert.equal(step?.headers.get("x-session-token"), "ory_st");
});

test("a code sign-in holding a second factor steps up too", async () => {
  const { fetchImpl } = twoFactorLogin(true);
  const res = await auth(fetchImpl).handler(
    post(
      "sign-in/email-otp",
      { email: "ana@example", otp: "123456" },
      "tornad_flow=login%3AL",
    ),
  );
  assert.equal(res.status, 403);
  assert.equal(await errorOf(res), "second_factor_required");
});

test("the second factor without a pending sign-in is flow_expired", async () => {
  const { fetchImpl } = twoFactorLogin(true);
  const res = await auth(fetchImpl).handler(
    post("sign-in/second-factor", { code: "123456" }),
  );
  assert.equal(res.status, 410);
  assert.equal(await errorOf(res), "flow_expired");
});

test("an expired second-factor flow answers flow_expired", async () => {
  const { fetchImpl } = kratosStub({
    "POST /self-service/login?flow=L2": () =>
      Response.json({ error: { id: "self_service_flow_expired" } }, { status: 410 }),
  });
  const res = await auth(fetchImpl).handler(
    post(
      "sign-in/second-factor",
      { code: "123456" },
      "tornad_flow=login2fa%3AL2%3Aory_st",
    ),
  );
  assert.equal(res.status, 410);
});

function settingsStub(
  nodes: Array<Record<string, unknown>>,
  submit: (body: Record<string, unknown>) => Response = () =>
    Response.json({ id: "S", state: "success" }),
  extra: Record<string, (init: RequestInit) => Response> = {},
) {
  return kratosStub({
    ...extra,
    "GET /self-service/settings/api": () =>
      Response.json({ id: "S", ui: { nodes } }),
    "POST /self-service/settings?flow=S": (init) =>
      submit(JSON.parse(init.body as string)),
  });
}

const totpNodes = [
  { attributes: { id: "totp_qr", src: "data:image/png;base64,QR" } },
  { attributes: { id: "totp_secret_key", text: { text: "JBSWY3DP" } } },
  { attributes: { name: "totp_code" } },
];

test("two-factor reads what the identity holds", async () => {
  const { fetchImpl } = settingsStub([
    { attributes: { name: "totp_unlink" } },
    { attributes: { name: "lookup_secret_regenerate" } },
  ]);
  const res = await auth(fetchImpl).handler(get("two-factor", signedInCookie));
  assert.deepEqual(await res.json(), { totp: true, backupCodes: false });
});

test("TOTP enrolment hands the QR and secret, then confirms the code", async () => {
  const { fetchImpl, calls } = settingsStub(totpNodes);
  const a = auth(fetchImpl);
  const start = await a.handler(post("two-factor/totp/start", {}, signedInCookie));
  assert.equal(start.status, 200);
  assert.deepEqual(await start.json(), {
    qr: "data:image/png;base64,QR",
    secret: "JBSWY3DP",
  });
  assert.ok(
    start.headers.getSetCookie().some((c) => c.startsWith("tornad_flow=totp%3AS")),
  );
  const confirm = await a.handler(
    post(
      "two-factor/totp/confirm",
      { code: "123456" },
      `${signedInCookie}; tornad_flow=totp%3AS`,
    ),
  );
  assert.equal(confirm.status, 200);
  const submitted = calls.find((c) => c.key === "POST /self-service/settings?flow=S");
  assert.equal((submitted?.body as { totp_code: string }).totp_code, "123456");
  assert.equal(submitted?.headers.get("x-session-token"), "ory_st");
});

test("a wrong enrolment code answers invalid_code", async () => {
  const { fetchImpl } = settingsStub(totpNodes, () =>
    Response.json(
      { id: "S", ui: { messages: [{ id: 4000008, type: "error" }] } },
      { status: 400 },
    ),
  );
  const res = await auth(fetchImpl).handler(
    post(
      "two-factor/totp/confirm",
      { code: "000000" },
      `${signedInCookie}; tornad_flow=totp%3AS`,
    ),
  );
  assert.equal(res.status, 400);
  assert.equal(await errorOf(res), "invalid_code");
});

test("disabling TOTP unlinks it, and a stale session answers reauth_required", async () => {
  let fresh = false;
  const { fetchImpl, calls } = settingsStub(
    [{ attributes: { name: "totp_unlink" } }],
    () =>
      fresh
        ? Response.json({ id: "S", state: "success" })
        : Response.json(
            { error: { id: "session_refresh_required" } },
            { status: 403 },
          ),
    {
      "GET /self-service/login/api?refresh=true": () =>
        Response.json({ id: "RF" }),
      "POST /self-service/login?flow=RF": () =>
        Response.json({ session_token: "ory_st", session }),
    },
  );
  const a = auth(fetchImpl);
  const stale = await a.handler(post("two-factor/totp/disable", {}, signedInCookie));
  assert.equal(stale.status, 403);
  assert.equal(await errorOf(stale), "reauth_required");
  fresh = true;
  const ok = await a.handler(
    post("two-factor/totp/disable", { password: "pw" }, signedInCookie),
  );
  assert.equal(ok.status, 200);
  assert.ok(calls.some((c) => c.key === "GET /self-service/login/api?refresh=true"));
  const unlink = calls.filter((c) => c.key === "POST /self-service/settings?flow=S").at(-1);
  assert.equal((unlink?.body as { totp_unlink: boolean }).totp_unlink, true);
});

test("backup codes are generated, shown without the used ones, then confirmed", async () => {
  const { fetchImpl, calls } = settingsStub([], (b) =>
    b.lookup_secret_regenerate
      ? Response.json({
          id: "S",
          ui: {
            nodes: [
              {
                attributes: {
                  id: "lookup_secret_codes",
                  text: {
                    context: {
                      secrets: [
                        { id: 1050009, text: "ab12cd34" },
                        { id: 1050014, text: "used" },
                        { id: 1050009, text: "ef56gh78" },
                      ],
                    },
                  },
                },
              },
            ],
          },
        })
      : Response.json({ id: "S", state: "success" }),
  );
  const a = auth(fetchImpl);
  const shown = await a.handler(post("two-factor/backup-codes", {}, signedInCookie));
  assert.equal(shown.status, 200);
  assert.deepEqual(await shown.json(), {
    codes: ["ab12cd34", "ef56gh78"],
    confirmed: false,
  });
  assert.ok(
    shown.headers.getSetCookie().some((c) => c.startsWith("tornad_flow=lookup%3AS")),
  );
  const confirmed = await a.handler(
    post(
      "two-factor/backup-codes/confirm",
      {},
      `${signedInCookie}; tornad_flow=lookup%3AS`,
    ),
  );
  assert.equal(confirmed.status, 200);
  assert.equal(
    (calls.at(-1)?.body as { lookup_secret_confirm: boolean }).lookup_secret_confirm,
    true,
  );
});

test("two-factor needs a session", async () => {
  const { fetchImpl } = settingsStub([]);
  const res = await auth(fetchImpl).handler(get("two-factor"));
  assert.equal(res.status, 401);
});

const recoveryByAddress = {
  ...sharedRecoveries,
  "POST /self-service/recovery?flow=RC": () =>
    Response.json(
      { ui: { messages: [{ id: 4060006, type: "error" }] } },
      { status: 400 },
    ),
  "POST /api/machine/recoveries/redeem": () =>
    Response.json({
      recovery_code: "778899",
      recovery_link: "https://kratos.example/self-service/recovery?flow=AF",
    }),
  "POST /self-service/recovery?flow=AF": () =>
    Response.json(
      {
        id: "AF",
        continue_with: [
          { action: "set_ory_session_token", ory_session_token: "ory_st3" },
          { action: "show_settings_ui", flow: { id: "S3" } },
        ],
      },
      { status: 422 },
    ),
  "POST /self-service/settings?flow=S3": () =>
    Response.json({ id: "S3", state: "success" }),
};

const reset = (cookie = "tornad_flow=recovery%3ARC") =>
  post(
    "email-otp/reset-password",
    { email: "ana@gmail.example", otp: "123456", password: "a-new-password" },
    cookie,
  );

test("a forgotten password also asks urbangate to mail the accounts sharing that recovery address", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl, calls } = kratosStub({
    ...sharedRecoveries,
    "GET /self-service/recovery/api": () => Response.json({ id: "RC" }),
    "POST /self-service/recovery?flow=RC": () =>
      Response.json({ id: "RC", state: "sent_email" }),
  });
  const res = await auth(fetchImpl).handler(
    post("email-otp/send-verification-otp", { email: "Ana@Gmail.example", type: "forget-password" }),
  );
  assert.equal(res.status, 200);
  const asked = calls.find((c) => c.key === "POST /api/machine/recoveries");
  assert.deepEqual(asked?.body, { email: "ana@gmail.example" });
});

test("a code Kratos does not know is redeemed through urbangate for the one account of the address", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl, calls } = kratosStub({
    ...recoveryByAddress,
    "POST /api/machine/recoveries/verify": () =>
      Response.json({ ticket: "T1", accounts: [{ identity_id: "8f3a", email: "ana@example" }] }),
  });
  const res = await auth(fetchImpl).handler(reset());
  assert.equal(res.status, 200);
  const verify = calls.find((c) => c.key === "POST /api/machine/recoveries/verify");
  assert.deepEqual(verify?.body, { email: "ana@gmail.example", code: "123456" });
  const redeem = calls.find((c) => c.key === "POST /api/machine/recoveries/redeem");
  assert.deepEqual(redeem?.body, { ticket: "T1", identity_id: "8f3a" });
  const recovered = calls.find((c) => c.key === "POST /self-service/recovery?flow=AF");
  assert.equal((recovered?.body as { code: string }).code, "778899");
  assert.ok(calls.some((c) => c.key === "POST /self-service/settings?flow=S3"));
});

test("an address shared by several accounts asks the person to choose, then resets the chosen one", async () => {
  resetProvisioningTokenCache();
  const accounts = [
    { identity_id: "8f3a", email: "ana@example" },
    { identity_id: "9b4c", email: "bob@example" },
  ];
  const { fetchImpl, calls } = kratosStub({
    ...recoveryByAddress,
    "POST /api/machine/recoveries/verify": () => Response.json({ ticket: "T2", accounts }),
  });
  const a = auth(fetchImpl);
  const res = await a.handler(reset());
  assert.equal(res.status, 409);
  const { error } = (await res.json()) as { error: { code: string; accounts: unknown } };
  assert.equal(error.code, "choose_account");
  assert.deepEqual(error.accounts, accounts);
  assert.ok(res.headers.getSetCookie().some((c) => c.startsWith("tornad_flow=recoveryticket%3AT2")));
  assert.ok(!calls.some((c) => c.key === "POST /api/machine/recoveries/redeem"));

  const chosen = await a.handler(
    post("recovery/choose", { identity_id: "9b4c", password: "a-new-password" }, "tornad_flow=recoveryticket%3AT2"),
  );
  assert.equal(chosen.status, 200);
  const redeem = calls.find((c) => c.key === "POST /api/machine/recoveries/redeem");
  assert.deepEqual(redeem?.body, { ticket: "T2", identity_id: "9b4c" });
  assert.equal((await a.handler(post("recovery/choose", { identity_id: "9b4c", password: "x" }))).status, 410);
});

test("a ticket the product's core obtained sets the password of its account", async () => {
  resetProvisioningTokenCache();
  const { fetchImpl, calls } = kratosStub(recoveryByAddress);
  const res = await auth(fetchImpl).handler(
    post("recovery/choose", { ticket: "T9", identity_id: "9b4c", password: "a-new-password" }),
  );
  assert.equal(res.status, 200);
  const redeem = calls.find((c) => c.key === "POST /api/machine/recoveries/redeem");
  assert.deepEqual(redeem?.body, { ticket: "T9", identity_id: "9b4c" });
  assert.ok(calls.some((c) => c.key === "POST /self-service/settings?flow=S3"));
});

test("urbangate's refusals of a recovery code map to stable codes", async () => {
  const cases: Array<[string, () => Response, number, string]> = [
    ["POST /api/machine/recoveries/verify", () => Response.json({ error: "invalid_code" }, { status: 422 }), 400, "invalid_code"],
    ["POST /api/machine/recoveries/verify", () => Response.json({ error: "expired" }, { status: 410 }), 410, "flow_expired"],
    ["POST /api/machine/recoveries/verify", () => new Response(null, { status: 503 }), 503, "unavailable"],
  ];
  for (const [key, answer, expected, code] of cases) {
    resetProvisioningTokenCache();
    const { fetchImpl } = kratosStub({ ...recoveryByAddress, [key]: answer });
    const res = await auth(fetchImpl).handler(reset());
    assert.equal(res.status, expected, code);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, code);
  }
  for (const [answer, expected, code] of [
    [() => Response.json({ error: "not_in_ticket" }, { status: 422 }), 422, "not_in_ticket"],
    [() => Response.json({ error: "expired" }, { status: 410 }), 410, "flow_expired"],
  ] as Array<[() => Response, number, string]>) {
    resetProvisioningTokenCache();
    const { fetchImpl } = kratosStub({ ...recoveryByAddress, "POST /api/machine/recoveries/redeem": answer });
    const res = await auth(fetchImpl).handler(
      post("recovery/choose", { identity_id: "zz", password: "a-new-password" }, "tornad_flow=recoveryticket%3AT"),
    );
    assert.equal(res.status, expected, code);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, code);
  }
});

const machineTokenStub = {
  "POST /oauth2/token": () =>
    Response.json({ access_token: "machine", expires_in: 3600 }),
};

test("a flow carries the visitor's address and botguard token to urbangate", async () => {
  const { fetchImpl, calls } = kratosStub(machineTokenStub);
  const request = post("sign-in/email", { email: "ana@example", password: "pw" });
  request.headers.set("x-forwarded-for", "6.6.6.6, 81.2.3.4");
  request.headers.set("cookie", "tornad_botguard=tok");
  const res = await auth(fetchImpl).handler(request);
  assert.equal(res.status, 200);
  for (const key of ["GET /self-service/login/api", "POST /self-service/login?flow=L"]) {
    const h = calls.find((c) => c.key === key)!.headers;
    assert.equal(h.get("urbangate-visitor-ip"), "81.2.3.4");
    assert.equal(h.get("authorization"), "Bearer machine");
    assert.equal(h.get("botguard-token"), "tok");
  }
});

test("without a machine token the visitor's address is not claimed", async () => {
  const { fetchImpl, calls } = kratosStub({
    "POST /oauth2/token": () => new Response("{}", { status: 503 }),
  });
  const request = post("sign-in/email", { email: "ana@example", password: "pw" });
  request.headers.set("x-forwarded-for", "81.2.3.4");
  await auth(fetchImpl).handler(request);
  const h = calls.find((c) => c.key === "GET /self-service/login/api")!.headers;
  assert.equal(h.get("urbangate-visitor-ip"), null);
  assert.equal(h.get("authorization"), null);
});

test("urbangate's bot shield answers surface as challenge_required and rate_limited", async () => {
  for (const [status, code] of [[428, "challenge_required"], [429, "rate_limited"]] as const) {
    const { fetchImpl } = kratosStub({
      "GET /self-service/login/api": () =>
        Response.json({ error: code }, { status }),
    });
    const res = await auth(fetchImpl).handler(
      post("sign-in/email", { email: "ana@example", password: "pw" }),
    );
    assert.equal(res.status, status);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, code);
  }
});

test("a solved challenge is relayed and kept in the product's own cookie", async () => {
  const { fetchImpl, calls } = kratosStub({
    ...machineTokenStub,
    "POST /botguard/verify": () =>
      Response.json({ token: "tok", expires_in: 900 }),
  });
  const request = post("botguard/verify", { altcha: "abc" });
  request.headers.set("x-forwarded-for", "81.2.3.4");
  const res = await auth(fetchImpl).handler(request);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie") ?? "", /^tornad_botguard=tok; Path=\/; HttpOnly/);
  const relayed = calls.find((c) => c.key === "POST /botguard/verify")!;
  assert.equal(relayed.body.altcha, "abc");
  assert.equal(relayed.headers.get("urbangate-visitor-ip"), "81.2.3.4");
  assert.equal(relayed.headers.get("authorization"), "Bearer machine");
});

test("the handler reads JSON bodies only", async () => {
  const sent: string[] = [];
  const a = auth(async (input) => {
    sent.push(String(input));
    return Response.json({}, { status: 500 });
  });
  const signIn = (type?: string) => {
    const request = new Request("https://tornad.dev/api/auth/sign-in/email", {
      method: "POST",
      body: JSON.stringify({ email: "a@b.fr", password: "secret" }),
      ...(type ? { headers: { "content-type": type } } : {}),
    });
    if (!type) request.headers.delete("content-type");
    return a.handler(request);
  };
  for (const type of [undefined, "text/plain", "application/x-www-form-urlencoded", "application/jsonp"]) {
    assert.equal((await signIn(type)).status, 400, type);
    assert.equal(sent.length, 0, type);
  }
  await signIn("Application/JSON; charset=utf-8");
  assert.ok(sent.length > 0);
});
