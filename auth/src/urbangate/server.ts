import { AsyncLocalStorage } from "node:async_hooks";
import { runAccountDeletion } from "../account-deletion.ts";
import type { AccountDeletionSteps } from "../account-deletion.ts";
export type {
  AccountDeletionReport,
  AccountDeletionSteps,
} from "../account-deletion.ts";
import { forwardHeaders } from "../core-proxy.ts";
import { forgedWrite } from "./forged-write.ts";
export { forwardHeaders } from "../core-proxy.ts";
export { createDevAuth } from "./dev.ts";
export type { DevAuthConfig } from "./dev.ts";
export { completesSignup } from "../completes-signup.ts";
import {
  provisionIdentity,
  requestAccountDeletion,
  updateRecoveryEmail,
  readRecoveryEmail,
  verifyRecoveryEmail,
  requestRecovery,
  verifyRecovery,
  redeemRecovery,
  updateIdentityPassword,
} from "../identity-provisioning.ts";
import { clearCookie, readCookie, readCookies, serializeCookie } from "./cookies.ts";
import { Exchange, decodeToken } from "./exchange.ts";
import type { CredentialRefusal, ExchangeConfig, PersonToken } from "./exchange.ts";
import {
  BOTGUARD_TOKEN_HEADER,
  KratosError,
  KratosFlows,
  VISITOR_IP_HEADER,
  codeWasSent,
  nodeOf,
} from "./kratos.ts";
import type { Visitor } from "./kratos.ts";
import { Jwks } from "./jwks.ts";
import { coreTarget, keptCookies, onCore, relayedHeaders } from "./relay.ts";
import { ConsoleSso, decodePending, encodePending, localPath } from "./sso.ts";
import type { SsoProfile } from "./sso.ts";
import type {
  ContinueWith,
  Fetch,
  KratosFailure,
  KratosFlow,
  KratosSession,
  KratosSessionResult,
} from "./kratos.ts";

export interface UrbangateAuthConfig {
  product: string;
  /** The name a person knows the product by, on the mails urbangate sends. Defaults to `product`. */
  productName?: string;
  /** Kratos' public API as the server reaches it, e.g. http://kratos:4433 or https://id.urbangate.dev. */
  kratosUrl: string;
  urbangate: Omit<ExchangeConfig, "product">;
  cookie?: { name?: string; secure?: boolean; domain?: string };
  fetch?: Fetch;
  /**
   * Mounts `POST delete-account`. The steps reach the product's core with the
   * person's own token; the handler then drops the product's role at
   * urbangate and signs the person out.
   */
  accountDeletion?: (person: AccountDeletionPerson) => AccountDeletionSteps;
  /**
   * Mounts the console sign-in through urbangate's own page (urbangate
   * ADR 0003), on the `admin` client. With it, a person is an admin only
   * through that sign-in, never through a session opened on the product's
   * screens.
   */
  sso?: UrbangateSsoConfig;
  /** The core as this server reaches it, e.g. http://core:4100; used by `coreFetch` and `coreProxy`. */
  coreUrl?: string;
  /**
   * Other origins whose pages may write here with the person's cookies, e.g.
   * a sibling sub-domain of the same product. A browser's write from any
   * other origin than this server's own is refused.
   */
  trustedOrigins?: ReadonlyArray<string>;
  /**
   * Runs once an identity is created through this product: a password
   * sign-up, or a code sent to an unknown address. `headers` carries the new
   * session, for `coreFetch`; the cookies returned are set on the answer.
   * Best effort: a failure is logged, and the sign-up stands.
   */
  onAccountOpened?: (
    opened: AccountOpened,
  ) => Promise<Array<string> | void> | Array<string> | void;
  /**
   * Reports each opened account to nakoda as `account.signed_up`, with where
   * the visit came from (the `x-nakoda-source` header the client sends).
   * `key` is the app's secret nakoda key; best effort, like onAccountOpened.
   */
  nakoda?: { key: string; url?: string };
  /**
   * `GET core-token` also answers `{ token, expires_at }`, for a client that
   * is no browser (a CLI) and needs the bearer itself. Off by default: in a
   * browser it hands the token to any script on the page.
   */
  coreTokenInBody?: boolean;
  /**
   * Mail domains the product itself provides mailboxes on (urbangate ADR
   * 0013). An address under one is the product's own identifier, and there is
   * no mailbox yet to receive a code: the core is asked whether the local
   * part is free before anything is created, the identity is provisioned
   * through urbangate's machine API with the address verified by
   * construction, and an address already enrolled is refused, never joined.
   * Needs `coreUrl`. Other addresses keep the registration flow and its code.
   */
  ownedDomains?: Array<string>;
  /**
   * The visitor's address, for urbangate's bot shield and the core's
   * identifier check. Defaults to the last
   * X-Forwarded-For entry, the one the gateway in front of this server
   * appended.
   */
  visitorIp?: (request: Request) => string | undefined;
}

export interface UrbangateSsoConfig {
  /** The product's public origin, e.g. https://app.partagg.fr. */
  appUrl: string;
  loginPath?: string;
  landingPath?: string;
  /** Where a refused messag sign-in comes back, default /sign-in */
  signInPath?: string;
}

export interface AccountOpened {
  user: UrbangateUser;
  headers: Headers;
  request: Request;
}

export type CoreCall =
  | { status: "ok"; response: Response; setCookies: Array<string> }
  | { status: "signed_out" }
  | { status: "unavailable"; cause: "identity_provider" | "core" }
  | { status: "misconfigured"; reason: CredentialRefusal };

/** urbangate refused this product's own client credential: a deploy fault, not an outage. */
export class AuthMisconfigured extends Error {
  readonly reason: CredentialRefusal;
  constructor(reason: CredentialRefusal) {
    super(reason);
    this.reason = reason;
  }
}

function misconfigured(): Response {
  return failure("auth_misconfigured", 500);
}

export type Guarded =
  | { session: UrbangateSession; setCookies: Array<string> }
  | { response: Response };

export interface AccountDeletionPerson {
  user: UrbangateUser;
  accessToken: string;
}

export interface UrbangateUser {
  id: string;
  identityId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  role: "admin" | "user";
}

export interface UrbangateSession {
  user: UrbangateUser;
  session: { expiresAt: string };
}

export interface AccessToken {
  token: string;
  setCookie?: string;
  /** Every cookie to set; a console sign-in renews its refresh token beside the access token. */
  setCookies?: Array<string>;
}

/** The help widget's token and the moment it ends, in epoch milliseconds. */
export interface HelpWidgetToken {
  token: string;
  expiresAt: number;
}

interface HeldToken extends AccessToken {
  identityId: string;
  roles: Array<string>;
  expiresAt: number;
}

export interface UrbangateCoreProxyOptions {
  /** Defaults to the `coreUrl` the auth was created with. */
  coreUrl?: string;
  /** Removed from the request path before it reaches the core, e.g. "/api/core". */
  stripPrefix?: string;
  /** Browser cookies the core reads itself; every other cookie stays here. */
  forwardCookies?: Array<string>;
  adminOnly?: boolean;
  /**
   * `"forward"` passes a request that carries no session on to the core as it
   * came, for a core whose public routes (invitation claims, app-key calls,
   * provider callbacks) share the proxied path. Defaults to `"refuse"`: 401.
   */
  anonymous?: "refuse" | "forward";
}

export interface UrbangateAuth {
  handler(request: Request): Promise<Response>;
  getSession(headers: Headers): Promise<UrbangateSession | null>;
  accessToken(headers: Headers): Promise<AccessToken | null>;
  /**
   * The token for the help widget's `getHelpToken` (audiences `nakoda-support`
   * and `messag-support`, never this product), exchanged from the person's
   * session.
   * Null when signed out, on a console sign-in (no session), and in the dev
   * stand-in, which has no Hydra to issue it. Never the session's token:
   * serve it from a route of the web, behind the session, and nowhere else.
   */
  helpWidgetToken(headers: Headers): Promise<HelpWidgetToken | null>;
  coreProxy(
    options?: UrbangateCoreProxyOptions,
  ): (request: Request) => Promise<Response>;
  /** Calls the core as the signed-in person. */
  coreFetch(headers: Headers, path: string, init?: RequestInit): Promise<CoreCall>;
  /** A 401 signed out, a 503 while urbangate cannot answer. */
  requireSession(headers: Headers): Promise<Guarded>;
  /** As requireSession, and a 403 for anyone but this product's admin. */
  requireAdmin(headers: Headers): Promise<Guarded>;
}

// A core refuses an identity whose account it erased (membership's
// tombstone) with this body. The session is still good at urbangate, so
// the person would keep hitting it on every call: signing them out of the
// product is the one answer that ends it.
async function accountErased(
  upstream: Response,
): Promise<{ reopensAt?: string } | null> {
  if (upstream.status !== 403) return null;
  const body = (await upstream
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown; reopens_at?: unknown } | null;
  if (body?.error !== "account_erased") return null;
  return typeof body.reopens_at === "string"
    ? { reopensAt: body.reopens_at }
    : {};
}

/** The answer a route gives when a core call did not happen. */
export function coreRefusal(
  call: Exclude<CoreCall, { status: "ok" }>,
): Response {
  if (call.status === "signed_out") return failure("sign_in_required", 401);
  if (call.status === "misconfigured") return misconfigured();
  return call.cause === "core"
    ? failure("core_unavailable", 502)
    : failure("identity_provider_unavailable", 503);
}

const SESSION_MAX_AGE = 30 * 24 * 60 * 60;
const FLOW_MAX_AGE = 600;
const TOKEN_MAX_AGE = 15 * 60;
const OPENED = "opened";
const ADMIN_MAX_AGE = 30 * 24 * 60 * 60;
const LOOKUP_SECRET_USED = 1050014;

const RECOVERY_EMAIL_FLOW = "recoveryemail";
const TICKET_FLOW = "recoveryticket";

type OtpType = "email-verification" | "forget-password" | "sign-in";

const FLOW_OF_TYPE: Record<OtpType, "verification" | "recovery" | "login"> = {
  "email-verification": "verification",
  "forget-password": "recovery",
  "sign-in": "login",
};

const FAILURE_STATUS: Record<KratosFailure["status"], number> = {
  invalid_credentials: 401,
  invalid_code: 400,
  email_not_verified: 403,
  second_factor_required: 403,
  session_refresh_required: 403,
  account_disabled: 403,
  already_registered: 409,
  account_not_found: 404,
  password_refused: 422,
  password_reused: 422,
  invalid_input: 400,
  flow_expired: 410,
  challenge_required: 428,
  rate_limited: 429,
  unavailable: 503,
};

const BOTGUARD_ROUTES: Record<string, string> = {
  "GET botguard/challenge": "challenge",
  "POST botguard/verify": "verify",
  "GET botguard/widget.js": "widget.js",
};

function sendsJson(request: Request): boolean {
  const type = request.headers.get("content-type") ?? "";
  return type.split(";")[0]?.trim().toLowerCase() === "application/json";
}

export function lastForwardedFor(request: Request): string | undefined {
  const hops = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  return hops.at(-1) ?? request.headers.get("x-real-ip") ?? undefined;
}

function json(
  status: number,
  body: unknown,
  cookies: Array<string> = [],
): Response {
  const headers = new Headers({ "content-type": "application/json" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(JSON.stringify(body), { status, headers });
}

function failure(code: string, status: number, message?: string): Response {
  return json(status, {
    error: { code, status, ...(message ? { message } : {}) },
  });
}

function failed(error: unknown): Response {
  if (error instanceof KratosError) {
    const f = error.failure;
    return failure(
      f.status,
      FAILURE_STATUS[f.status],
      "message" in f ? f.message : undefined,
    );
  }
  return failure("unavailable", 503);
}

function userOf(
  session: KratosSession,
  roles: Array<string>,
  product: string,
  adminHere = true,
): UrbangateUser | null {
  const identity = session.identity;
  if (!identity) return null;
  const email = identity.traits?.email ?? "";
  const address = identity.verifiable_addresses?.find((a) => a.value === email);
  return {
    id: identity.id,
    identityId: identity.id,
    email,
    emailVerified: address?.verified ?? false,
    name: identity.traits?.name ?? "",
    role: adminHere && roles.includes(`${product}:admin`) ? "admin" : "user",
  };
}

function continueWith<A extends ContinueWith["action"]>(
  list: Array<ContinueWith> | undefined,
  action: A,
): Extract<ContinueWith, { action: A }> | undefined {
  return list?.find(
    (c): c is Extract<ContinueWith, { action: A }> => c.action === action,
  );
}

export function createUrbangateAuth(
  config: UrbangateAuthConfig,
): UrbangateAuth {
  const product = config.product;
  const brand = {
    transient_payload: { product, product_name: config.productName ?? product },
  };
  const exchange = new Exchange({ ...config.urbangate, product }, config.fetch);
  const visitors = new AsyncLocalStorage<Visitor>();
  const kratos = new KratosFlows(config.kratosUrl, config.fetch, {
    visitor: () => visitors.getStore(),
    machineToken: () => exchange.provisionerToken(),
  });
  const names = {
    botguard: `${product}_botguard`,
    session: config.cookie?.name ?? `${product}_session`,
    token: `${product}_token`,
    flow: `${product}_flow`,
    admin: `${product}_admin`,
    sso: `${product}_sso`,
    profile: `${product}_profile`,
    seal: `${product}_seal`,
  };
  const sso = config.sso
    ? new ConsoleSso(
        {
          product,
          issuerUrl: config.urbangate.issuerUrl,
          clientId: config.urbangate.admin.clientId,
          clientSecret: config.urbangate.admin.clientSecret,
          redirectUri: `${config.sso.appUrl.replace(/\/$/, "")}/api/auth/callback/urbangate`,
        },
        config.fetch,
      )
    : null;
  const jwks = new Jwks(config.urbangate.issuerUrl, product, config.fetch);
  const outage = () => new KratosError({ status: "unavailable" });
  const loginPath = config.sso?.loginPath ?? "/admin/login";
  const landingPath = config.sso?.landingPath ?? "/admin";
  const secure =
    config.cookie?.secure ?? config.urbangate.issuerUrl.startsWith("https://");
  const domain = config.cookie?.domain;
  const ownedDomains = (config.ownedDomains ?? []).map((d) => d.toLowerCase());
  if (ownedDomains.length && !config.coreUrl)
    throw new Error("ownedDomains needs the auth's coreUrl");
  const provisioner = {
    issuer: config.urbangate.issuerUrl,
    clientId: config.urbangate.provisioner.clientId,
    clientSecret: config.urbangate.provisioner.clientSecret,
    role: `${product}:user`,
    product,
  };

  const cookie = (name: string, value: string, maxAge: number) =>
    serializeCookie(name, value, { maxAge, secure, domain });

  const clear = (name: string) => clearCookie(name, secure, domain);

  // A host-only and a Domain flow cookie can coexist under one name, and the
  // browser sends both; each write expires the other so only one survives.
  const otherFlowVariant = () =>
    domain ? [clearCookie(names.flow, secure)] : [];
  const writeFlow = (value: string) => [
    ...otherFlowVariant(),
    cookie(names.flow, value, FLOW_MAX_AGE),
  ];
  const clearFlow = () => [...otherFlowVariant(), clear(names.flow)];

  // The cookies the product's Better Auth server used to set, expired on
  // every sign-in and sign-out until no browser carries them any more.
  const staleCookies = () => [
    clearCookie("__Secure-better-auth.session_token", true),
    clearCookie("better-auth.session_token", false),
  ];

  const signedIn = (result: KratosSessionResult): Array<string> => {
    const token = result.session_token;
    if (!token) return [];
    return [
      cookie(names.session, token, SESSION_MAX_AGE),
      ...clearFlow(),
      ...staleCookies(),
    ];
  };

  // The cookie is the browser's to write: a token Hydra did not sign for this
  // product, or one that cannot be checked right now, counts as absent and is
  // replaced rather than read.
  const readToken = async (headers: Headers): Promise<PersonToken | null> => {
    const raw = readCookie(headers, names.token);
    if (!raw) return null;
    const verified = await jwks.verify(raw).catch(() => null);
    return verified ? { accessToken: raw, ...verified } : null;
  };

  async function accessToken(headers: Headers): Promise<AccessToken | null> {
    const t = await tokenFor(headers);
    if (!t) return null;
    return {
      token: t.token,
      ...(t.setCookie
        ? { setCookie: t.setCookie, setCookies: t.setCookies }
        : {}),
    };
  }

  async function helpWidgetToken(
    headers: Headers,
  ): Promise<HelpWidgetToken | null> {
    const sessionToken = readCookie(headers, names.session);
    if (!sessionToken) return null;
    const outcome = await exchange.helpWidgetToken(sessionToken);
    if (outcome.status === "session_gone" || outcome.status === "refused")
      return null;
    if (outcome.status === "misconfigured") {
      console.error(
        `[auth] urbangate refused ${product}'s client credential (${outcome.reason}): the secret in this app's store no longer matches Hydra`,
      );
      throw new AuthMisconfigured(outcome.reason);
    }
    if (outcome.status === "unavailable") {
      console.warn(`[auth] help widget token unavailable: ${outcome.reason}`);
      throw outage();
    }
    return {
      token: outcome.token.accessToken,
      expiresAt: outcome.token.expiresAt,
    };
  }

  // `owner` binds the held token to the session's identity: a token cookie
  // copied from someone else is replaced, never read.
  async function tokenFor(
    headers: Headers,
    owner?: string,
  ): Promise<HeldToken | null> {
    const sessionToken = readCookie(headers, names.session);
    const refreshToken = sso ? readCookie(headers, names.admin) : undefined;
    if (!sessionToken && !refreshToken) return null;
    const held = await readToken(headers);
    const viaConsole = !sessionToken;
    if (
      held &&
      !exchange.needsRefresh(held) &&
      (owner === undefined || held.identityId === owner) &&
      (!viaConsole ||
        (await sso!.sealed(held.accessToken, readCookie(headers, names.seal))))
    )
      return {
        token: held.accessToken,
        identityId: held.identityId,
        roles: held.roles,
        expiresAt: held.expiresAt,
      };
    let fresh: string;
    const renewed: Array<string> = [];
    if (sessionToken) {
      const outcome = await exchange.exchange(sessionToken);
      if (outcome.status === "session_gone" || outcome.status === "refused")
        return null;
      if (outcome.status === "misconfigured") {
        console.error(
          `[auth] urbangate refused ${product}'s client credential (${outcome.reason}): the secret in this app's store no longer matches Hydra`,
        );
        throw new AuthMisconfigured(outcome.reason);
      }
      if (outcome.status === "unavailable") {
        console.warn(`[auth] session exchange unavailable: ${outcome.reason}`);
        throw outage();
      }
      fresh = outcome.token.accessToken;
    } else {
      const outcome = await sso!.refresh(refreshToken!);
      if (outcome.status === "refused") return null;
      if (outcome.status === "unavailable") throw outage();
      fresh = outcome.tokens.accessToken;
      renewed.push(
        cookie(names.admin, outcome.tokens.refreshToken, ADMIN_MAX_AGE),
        cookie(names.seal, await sso!.seal(fresh), TOKEN_MAX_AGE),
      );
    }
    const set = cookie(names.token, fresh, TOKEN_MAX_AGE);
    const decoded = decodeToken(fresh);
    return {
      token: fresh,
      setCookie: set,
      setCookies: [set, ...renewed],
      identityId: decoded?.identityId ?? "",
      roles: decoded?.roles ?? [],
      expiresAt: decoded?.expiresAt ?? 0,
    };
  }

  // `rolesUnknown`: urbangate could not say which roles the person holds,
  // so `user` there means "unknown", not "not an admin".
  async function resolveSession(headers: Headers): Promise<{
    session: UrbangateSession;
    setCookies: Array<string>;
    rolesUnknown?: boolean;
  } | null> {
    const sessionToken = readCookie(headers, names.session);
    if (!sessionToken) return resolveConsoleSession(headers);
    const session = await kratos.whoami(sessionToken);
    if (!session?.active) return null;
    const { roles, setCookies, unknown } = await currentRoles(
      headers,
      session.identity?.id ?? "",
    );
    const user = userOf(session, roles, product, !sso);
    if (!user) return null;
    return {
      session: { user, session: { expiresAt: session.expires_at ?? "" } },
      setCookies,
      ...(unknown && !sso ? { rolesUnknown: true } : {}),
    };
  }

  // The profile is read from Hydra when the token is issued or renewed, and
  // kept beside it in between.
  async function resolveConsoleSession(
    headers: Headers,
  ): Promise<{ session: UrbangateSession; setCookies: Array<string> } | null> {
    if (!sso || !readCookie(headers, names.admin)) return null;
    const token = await tokenFor(headers);
    if (!token?.identityId) return null;
    const setCookies = [...(token.setCookies ?? [])];
    let profile = setCookies.length
      ? null
      : await readProfile(headers, token.token);
    if (!profile) {
      profile = await sso.profile(token.token).catch(() => {
        throw outage();
      });
      if (!profile) return null;
      setCookies.push(
        cookie(
          names.profile,
          JSON.stringify({
            ...profile,
            mac: await sso.seal(profileSealed(token.token, profile)),
          }),
          ADMIN_MAX_AGE,
        ),
      );
    }
    return {
      session: {
        user: {
          id: token.identityId,
          identityId: token.identityId,
          ...profile,
          role: token.roles.includes(`${product}:admin`) ? "admin" : "user",
        },
        session: { expiresAt: new Date(token.expiresAt).toISOString() },
      },
      setCookies,
    };
  }

  async function readProfile(
    headers: Headers,
    accessToken: string,
  ): Promise<SsoProfile | null> {
    let p: { mac?: string } & Partial<SsoProfile>;
    try {
      p = JSON.parse(readCookie(headers, names.profile) ?? "");
    } catch {
      return null;
    }
    const profile = {
      email: p.email ?? "",
      emailVerified: p.emailVerified ?? false,
      name: p.name ?? "",
    };
    return (await sso!.sealed(profileSealed(accessToken, profile), p.mac))
      ? profile
      : null;
  }

  // The roles ride on the access token, whose cookie outlives it by nothing:
  // read off an expired one, an admin would come back as a plain user. An
  // outage at urbangate yields no role rather than one it can no longer vouch for.
  async function currentRoles(
    headers: Headers,
    owner: string,
  ): Promise<{
    roles: Array<string>;
    setCookies: Array<string>;
    unknown?: boolean;
  }> {
    try {
      const t = await tokenFor(headers, owner);
      return { roles: t?.roles ?? [], setCookies: t?.setCookies ?? [] };
    } catch (error) {
      if (error instanceof AuthMisconfigured) throw error;
      return { roles: [], setCookies: [], unknown: true };
    }
  }

  async function guard(headers: Headers, admin: boolean): Promise<Guarded> {
    let resolved;
    try {
      resolved = await resolveSession(headers);
    } catch (error) {
      if (error instanceof AuthMisconfigured) return { response: misconfigured() };
      return { response: failure("identity_provider_unavailable", 503) };
    }
    if (!resolved) return { response: failure("sign_in_required", 401) };
    if (admin && resolved.session.user.role !== "admin")
      return {
        response: resolved.rolesUnknown
          ? failure("identity_provider_unavailable", 503)
          : failure("forbidden", 403),
      };
    return { session: resolved.session, setCookies: resolved.setCookies };
  }

  async function coreFetch(
    headers: Headers,
    path: string,
    init: RequestInit = {},
  ): Promise<CoreCall> {
    if (!config.coreUrl) throw new Error("coreFetch needs the auth's coreUrl");
    const coreUrl = config.coreUrl.replace(/\/$/, "");
    const target = onCore(coreUrl, path);
    if (!target) throw new Error(`coreFetch path leaves the core: ${path}`);
    let token: AccessToken | null;
    try {
      token = await accessToken(headers);
    } catch (error) {
      if (error instanceof AuthMisconfigured)
        return { status: "misconfigured", reason: error.reason };
      return { status: "unavailable", cause: "identity_provider" };
    }
    if (!token) return { status: "signed_out" };
    const h = new Headers(init.headers);
    h.set("authorization", `Bearer ${token.token}`);
    try {
      const response = await fetch(target, {
        ...init,
        headers: h,
        signal: init.signal ?? AbortSignal.timeout(10_000),
      });
      return { status: "ok", response, setCookies: token.setCookies ?? [] };
    } catch {
      return { status: "unavailable", cause: "core" };
    }
  }

  async function reportSignUp(
    nakoda: NonNullable<UrbangateAuthConfig["nakoda"]>,
    user: UrbangateUser,
    request: Request,
  ): Promise<void> {
    const url = `${(nakoda.url ?? "https://clients.kaiin.fr").replace(/\/$/, "")}/v1/events/account.signed_up`;
    try {
      const res = await (config.fetch ?? fetch)(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${nakoda.key}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          event_id: `signed-up-${user.identityId}`,
          occurred_at: new Date().toISOString(),
          person_id: user.identityId,
          source: signUpSource(request.headers.get("x-nakoda-source")),
        }),
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) console.warn(`[auth] nakoda refused the sign-up: ${res.status}`);
    } catch (error) {
      console.warn("[auth] nakoda unreachable:", error instanceof Error ? error.message : error);
    }
  }

  // Fired once the address is proven, never before: the hook may grant what
  // was addressed to that mailbox, an invitation for one.
  async function accountOpened(
    user: UrbangateUser | null,
    sessionToken: string | undefined,
    request: Request,
  ): Promise<Array<string>> {
    if (!sessionToken || !user) return [];
    if (config.nakoda) await reportSignUp(config.nakoda, user, request);
    if (!config.onAccountOpened) return [];
    try {
      const cookies = await config.onAccountOpened({
        user: { ...user, emailVerified: true },
        headers: new Headers({
          cookie: `${names.session}=${encodeURIComponent(sessionToken)}`,
        }),
        request,
      });
      return cookies ?? [];
    } catch (error) {
      console.warn(
        "[auth] onAccountOpened failed:",
        error instanceof Error ? error.message : error,
      );
      return [];
    }
  }


  async function getSession(
    headers: Headers,
  ): Promise<UrbangateSession | null> {
    return (await resolveSession(headers))?.session ?? null;
  }

  async function body(request: Request): Promise<Record<string, unknown>> {
    if (!sendsJson(request)) return {};
    const raw = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    return raw ?? {};
  }

  const str = (b: Record<string, unknown>, key: string) =>
    typeof b[key] === "string" ? (b[key] as string).trim() : "";

  // The product's core decides whether the person enters (urbangate ADR
  // 0017). Asked here, at sign-in, so a refusal is a screen rather than a
  // session that every later call rejects. An outage leaves the exchange to
  // the first core call, as before.
  async function admitted(
    result: KratosSessionResult,
  ): Promise<{ refused: Response } | { cookies: Array<string> }> {
    const token = result.session_token;
    if (!token) return { cookies: [] };
    const outcome = await exchange.exchange(token);
    if (outcome.status === "refused") {
      await kratos.logout(token);
      return { refused: failure(outcome.reason, 403) };
    }
    if (outcome.status !== "ok") return { cookies: [] };
    return {
      cookies: [cookie(names.token, outcome.token.accessToken, TOKEN_MAX_AGE)],
    };
  }

  async function signInEmail(request: Request): Promise<Response> {
    const b = await body(request);
    const email = str(b, "email");
    const password = typeof b.password === "string" ? b.password : "";
    if (!email || !password)
      return failure("invalid_input", 400, "email and password are required");
    const flow = await kratos.start("login");
    const result = await kratos.submit<KratosSessionResult>("login", flow.id, {
      method: "password",
      identifier: email,
      password,
      ...brand,
    });
    return (await stepUp(result)) ?? finishSignIn(result);
  }

  async function finishSignIn(
    result: KratosSessionResult,
    extra: Array<string> = [],
  ): Promise<Response> {
    const entry = await admitted(result);
    if ("refused" in entry) return entry.refused;
    return json(
      200,
      { user: result.session ? userOf(result.session, [], product) : null },
      [...signedIn(result), ...entry.cookies, ...extra],
    );
  }

  // An aal1 session whose identity holds a second factor is kept out of the
  // browser: its token waits in the flow cookie until the factor is proved.
  async function stepUp(result: KratosSessionResult): Promise<Response | null> {
    const token = result.session_token;
    if (!token || result.session?.authenticator_assurance_level !== "aal1")
      return null;
    let flow: KratosFlow;
    try {
      flow = await kratos.start("login", token, { aal: "aal2" });
    } catch (error) {
      if (error instanceof KratosError && error.failure.status !== "unavailable")
        return null;
      throw error;
    }
    if (!nodeOf(flow, "totp_code") && !nodeOf(flow, "lookup_secret")) return null;
    return json(
      403,
      { error: { code: "second_factor_required", status: 403 } },
      writeFlow(`login2fa:${flow.id}:${token}`),
    );
  }

  const factorBody = (code: string) =>
    /^\d{6}$/.test(code)
      ? { method: "totp", totp_code: code, ...brand }
      : { method: "lookup_secret", lookup_secret: code };

  async function signInSecondFactor(request: Request): Promise<Response> {
    const b = await body(request);
    const code = str(b, "code").replace(/\s+/g, "");
    const [kind, flowId, token] = currentFlow(request.headers).split(":");
    if (kind !== "login2fa" || !flowId || !token)
      return failure("flow_expired", 410);
    if (!code) return failure("invalid_input", 400, "code is required");
    const stepped = await kratos.submit<KratosSessionResult>(
      "login",
      flowId,
      factorBody(code),
      token,
    );
    const sessionToken = stepped.session_token ?? token;
    const session = stepped.session ?? (await kratos.whoami(sessionToken));
    if (!session?.active) return failure("flow_expired", 410);
    return finishSignIn({ session_token: sessionToken, session });
  }

  function ownedLocalPart(email: string): string | null {
    const at = email.lastIndexOf("@");
    if (at < 0) return null;
    const domain = email.slice(at + 1).toLowerCase();
    return ownedDomains.includes(domain) ? email.slice(0, at).toLowerCase() : null;
  }

  // The core owns the identifier under a domain the product provides: it
  // holds the members and the reserved names, and answers before Kratos so
  // no identity is created for an address the product would then refuse.
  async function identifierFree(
    request: Request,
    local: string,
    claim: string,
  ): Promise<Response | null> {
    const query = claim ? `?claim=${encodeURIComponent(claim)}` : "";
    const url = `${config.coreUrl!.replace(/\/$/, "")}/api/v1/machine/identifiers/${encodeURIComponent(local)}${query}`;
    let res: Response;
    try {
      const ip = (config.visitorIp ?? lastForwardedFor)(request);
      res = await (config.fetch ?? fetch)(url, {
        headers: ip ? { "x-forwarded-for": ip } : {},
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      return failure("unavailable", 503);
    }
    if (res.status === 204 || res.status === 200) return null;
    const reason = ((await res.json().catch(() => ({}))) as { error?: string }).error;
    if (res.status === 409) return failure("already_registered", 409);
    if (res.status === 429) return failure("rate_limited", 429);
    if (res.status === 400) return failure("identifier_refused", 400, reason);
    return failure("unavailable", 503);
  }

  // A sign-up under an owned domain: the address is the product's, verified
  // by construction, and never joined to an identity that already exists —
  // joining would let anyone set the password of an address they do not own.
  async function signUpOwned(
    request: Request,
    email: string,
    local: string,
    password: string,
    name: string,
    claim: string,
  ): Promise<Response> {
    const refused = await identifierFree(request, local, claim);
    if (refused) return refused;
    const created = await provisionIdentity(
      provisioner,
      { email, exclusive: true, ...(name ? { name } : {}) },
      config.fetch,
    );
    if (created.status === "unavailable") return failure("unavailable", 503);
    if (created.status === "rejected")
      return created.reason === "already_registered"
        ? failure("already_registered", 409)
        : failure("provisioning_refused", 422, created.reason);
    if (!created.created) return failure("already_registered", 409);
    const secured = await updateIdentityPassword(
      provisioner,
      { email, password },
      config.fetch,
    );
    if (secured.status === "unavailable") return failure("unavailable", 503);
    if (secured.status === "rejected")
      return failure("password_refused", 422, secured.reason);
    const flow = await kratos.start("login");
    const result = await kratos.submit<KratosSessionResult>("login", flow.id, {
      method: "password",
      identifier: email,
      password,
      ...brand,
    });
    const user = result.session ? userOf(result.session, [], product) : null;
    const opened = await accountOpened(user, result.session_token, request);
    return json(200, { user }, [...signedIn(result), ...opened]);
  }

  async function signUpEmail(request: Request): Promise<Response> {
    const b = await body(request);
    const email = str(b, "email");
    const password = typeof b.password === "string" ? b.password : "";
    if (!email || !password)
      return failure("invalid_input", 400, "email and password are required");
    const local = ownedLocalPart(email);
    if (local !== null)
      return signUpOwned(request, email.toLowerCase(), local, password, str(b, "name"), str(b, "claim"));
    const flow = await kratos.start("registration");
    const result = await kratos.submit<KratosSessionResult>(
      "registration",
      flow.id,
      {
        method: "password",
        traits: { email, ...(str(b, "name") ? { name: str(b, "name") } : {}) },
        password,
        ...brand,
      },
    );
    const verification = continueWith(
      result.continue_with,
      "show_verification_ui",
    );
    const cookies = signedIn(result);
    if (verification)
      cookies.push(
        ...writeFlow(`verification:${verification.flow.id}:${OPENED}`),
      );
    return json(
      200,
      {
        user: result.session ? userOf(result.session, [], product) : null,
        ...(verification
          ? { verification: { flowId: verification.flow.id } }
          : {}),
      },
      cookies,
    );
  }

  async function sendOtp(request: Request): Promise<Response> {
    const b = await body(request);
    const email = str(b, "email");
    const type = str(b, "type") as OtpType;
    const kind = FLOW_OF_TYPE[type];
    if (!email || !kind)
      return failure("invalid_input", 400, "email and type are required");
    const sent = await sendCode(kind, email);
    if (kind === "recovery") {
      const shared = await requestRecovery(provisioner, { email }, config.fetch);
      if (shared.status === "unavailable") return failure("unavailable", 503);
    }
    const stillOpening =
      sent.kind === "verification" && flowOpensAccount(request.headers);
    return json(200, { sent: true }, [
      ...writeFlow(
        `${sent.kind}:${sent.flowId}${stillOpening ? `:${OPENED}` : ""}`,
      ),
    ]);
  }

  // A code asked for an address Kratos does not know is a sign-up, not a
  // refusal: the person typed their address on the product's screen and
  // expects a code either way, and a registration by code opens the session
  // exactly as a login does.
  async function sendCode(
    kind: "verification" | "recovery" | "login",
    email: string,
  ): Promise<{ kind: string; flowId: string }> {
    try {
      return await sendCodeOn(kind, email);
    } catch (error) {
      if (
        kind !== "login" ||
        !(error instanceof KratosError) ||
        error.failure.status !== "account_not_found"
      ) {
        throw error;
      }
      return sendCodeOn("registration", email);
    }
  }

  async function sendCodeOn(
    kind: "verification" | "recovery" | "login" | "registration",
    email: string,
  ): Promise<{ kind: string; flowId: string }> {
    const flow = await kratos.start(kind);
    const submitted = await kratos.submit(kind, flow.id, {
      method: "code",
      ...(kind === "login"
        ? { identifier: email }
        : kind === "registration"
          ? { traits: { email } }
          : { email }),
      ...brand,
    });
    if (!codeWasSent(submitted) && submitted.state !== "sent_email") {
      throw new KratosError({
        status: "invalid_input",
        message: "the code could not be sent",
      });
    }
    return { kind, flowId: flow.id };
  }

  // Cookies of one name and path come oldest first, so the last is the newest.
  function currentFlow(headers: Headers): string {
    return readCookies(headers, names.flow).at(-1) ?? "";
  }

  function pendingFlow(headers: Headers, kind: string): string | null {
    const raw = currentFlow(headers);
    const [k, id] = raw.split(":");
    return k === kind && id ? id : null;
  }

  function flowOpensAccount(headers: Headers): boolean {
    const [k, , mark] = currentFlow(headers).split(":");
    return k === "verification" && mark === OPENED;
  }

  async function signInOtp(request: Request): Promise<Response> {
    const b = await body(request);
    const email = str(b, "email");
    const code = str(b, "otp");
    const login = pendingFlow(request.headers, "login");
    const registration = pendingFlow(request.headers, "registration");
    const flowId = login ?? registration;
    if (!flowId) return failure("flow_expired", 410);
    if (!email || !code)
      return failure("invalid_input", 400, "email and otp are required");
    const result = login
      ? await kratos.submit<KratosSessionResult>("login", flowId, {
          method: "code",
          identifier: email,
          code,
          ...brand,
        })
      : await kratos.submit<KratosSessionResult>("registration", flowId, {
          method: "code",
          traits: { email },
          code,
          ...brand,
        });
    if (login) {
      const step = await stepUp(result);
      if (step) return step;
    }
    const entry = await admitted(result);
    if ("refused" in entry) return entry.refused;
    const opened =
      registration && !login
        ? await accountOpened(
            result.session ? userOf(result.session, [], product) : null,
            result.session_token,
            request,
          )
        : [];
    return json(
      200,
      { user: result.session ? userOf(result.session, [], product) : null },
      [...signedIn(result), ...entry.cookies, ...opened],
    );
  }

  async function verifyEmail(request: Request): Promise<Response> {
    const b = await body(request);
    const code = str(b, "otp");
    if (pendingFlow(request.headers, RECOVERY_EMAIL_FLOW))
      return verifyRecoveryAddress(request, code);
    const flowId = pendingFlow(request.headers, "verification");
    if (!flowId) return failure("flow_expired", 410);
    if (!code) return failure("invalid_input", 400, "otp is required");
    const flow = await kratos.submit("verification", flowId, {
      method: "code",
      code,
      ...brand,
    });
    if (flow.state !== "passed_challenge") return failure("invalid_code", 400);
    const cookies = clearFlow();
    const sessionToken = readCookie(request.headers, names.session);
    if ((config.onAccountOpened || config.nakoda) && sessionToken && flowOpensAccount(request.headers)) {
      const session = await kratos.whoami(sessionToken).catch(() => null);
      const user = session?.active ? userOf(session, [], product) : null;
      cookies.push(...(await accountOpened(user, sessionToken, request)));
    }
    return json(200, { verified: true }, cookies);
  }

  async function verifyRecoveryAddress(
    request: Request,
    code: string,
  ): Promise<Response> {
    if (!code) return failure("invalid_input", 400, "otp is required");
    const signed = await signedInIdentity(request);
    if (!signed) return failure("sign_in_required", 401);
    const verified = await verifyRecoveryEmail(
      provisioner,
      { identityId: signed.identity.id, code },
      config.fetch,
    );
    if (verified.status === "verified")
      return json(200, { verified: true }, clearFlow());
    if (verified.status === "invalid_code") return failure("invalid_code", 400);
    if (verified.status === "flow_expired") return failure("flow_expired", 410);
    return failure("unavailable", 503);
  }

  // A code that is not Kratos' own may be the one urbangate mailed to a
  // recovery address, which can be shared by several accounts.
  async function recoverByAddress(
    email: string,
    code: string,
    password: string,
  ): Promise<Response> {
    const verified = await verifyRecovery(provisioner, { email, code }, config.fetch);
    if (verified.status === "invalid_code") return failure("invalid_code", 400);
    if (verified.status === "flow_expired") return failure("flow_expired", 410);
    if (verified.status === "unavailable") return failure("unavailable", 503);
    const [only, ...others] = verified.accounts;
    if (!only) return failure("invalid_code", 400);
    if (others.length === 0) return redeem(verified.ticket, only.identityId, password);
    return json(
      409,
      {
        error: {
          code: "choose_account",
          status: 409,
          accounts: verified.accounts.map((a) => ({
            identity_id: a.identityId,
            email: a.email,
          })),
        },
      },
      writeFlow(`${TICKET_FLOW}:${verified.ticket}`),
    );
  }

  async function chooseRecoveredAccount(request: Request): Promise<Response> {
    const b = await body(request);
    const identityId = str(b, "identity_id");
    const password = typeof b.password === "string" ? b.password : "";
    const ticket = str(b, "ticket") || pendingFlow(request.headers, TICKET_FLOW);
    if (!ticket) return failure("flow_expired", 410);
    if (!identityId || !password)
      return failure("invalid_input", 400, "identity_id and password are required");
    return redeem(ticket, identityId, password);
  }

  async function redeem(
    ticket: string,
    identityId: string,
    password: string,
  ): Promise<Response> {
    const redeemed = await redeemRecovery(
      provisioner,
      { ticket, identityId },
      config.fetch,
    );
    if (redeemed.status === "flow_expired") return failure("flow_expired", 410);
    if (redeemed.status === "not_in_ticket") return failure("not_in_ticket", 422);
    if (redeemed.status === "unavailable") return failure("unavailable", 503);
    const flowId = new URL(redeemed.recoveryLink).searchParams.get("flow");
    if (!flowId) return failure("unavailable", 503);
    return (
      (await completeRecovery(flowId, redeemed.recoveryCode, password)) ??
      failure("flow_expired", 410)
    );
  }

  async function completeRecovery(
    flowId: string,
    code: string,
    password: string,
  ): Promise<Response | null> {
    const recovered = await kratos.submit<KratosSessionResult>(
      "recovery",
      flowId,
      { method: "code", code, ...brand },
    );
    const token = continueWith(
      recovered.continue_with,
      "set_ory_session_token",
    )?.ory_session_token;
    const settings = continueWith(recovered.continue_with, "show_settings_ui");
    if (!token || !settings) return null;
    return finishReset(settings.flow.id, password, token, false);
  }

  async function resetPassword(request: Request): Promise<Response> {
    const b = await body(request);
    const code = str(b, "otp");
    const password = typeof b.password === "string" ? b.password : "";
    const held = readCookie(request.headers, names.session);
    const refusedFlow = pendingFlow(request.headers, "settings");
    if (refusedFlow && held) {
      if (!password)
        return failure("invalid_input", 400, "password is required");
      return finishReset(refusedFlow, password, held, true);
    }
    const flowId = pendingFlow(request.headers, "recovery");
    if (!flowId) return failure("flow_expired", 410);
    if (!code || !password)
      return failure("invalid_input", 400, "otp and password are required");
    const email = str(b, "email");
    try {
      const reset = await completeRecovery(flowId, code, password);
      if (reset) return reset;
    } catch (error) {
      if (
        !(error instanceof KratosError) ||
        error.failure.status !== "invalid_code"
      )
        throw error;
    }
    if (!email) return failure("invalid_code", 400);
    return recoverByAddress(email, code, password);
  }

  // The recovery code is spent once it verified, so whatever stops the password
  // here keeps the recovery session and its settings flow for the next attempt.
  async function finishReset(
    settingsFlowId: string,
    password: string,
    token: string,
    retrying: boolean,
  ): Promise<Response> {
    const held = (pending: string) => [
      cookie(names.session, token, SESSION_MAX_AGE),
      ...writeFlow(pending),
    ];
    let flowId = settingsFlowId;
    try {
      try {
        await setPassword(flowId, password, token);
      } catch (error) {
        if (
          !retrying ||
          !(error instanceof KratosError) ||
          error.failure.status !== "flow_expired"
        ) {
          throw error;
        }
        flowId = (await kratos.start("settings", token)).id;
        await setPassword(flowId, password, token);
      }
    } catch (error) {
      if (!(error instanceof KratosError)) throw error;
      const f = error.failure;
      if (f.status === "second_factor_required") {
        return json(
          403,
          { error: { code: "second_factor_required", status: 403 } },
          held(`settings2fa:${flowId}`),
        );
      }
      if (f.status === "password_refused" || f.status === "password_reused") {
        return json(
          422,
          {
            error: {
              code: f.status,
              status: 422,
              ...("message" in f && f.message ? { message: f.message } : {}),
            },
          },
          held(`settings:${flowId}`),
        );
      }
      throw error;
    }
    return json(200, { reset: true }, [
      cookie(names.session, token, SESSION_MAX_AGE),
      ...clearFlow(),
    ]);
  }

  async function setPassword(
    settingsFlowId: string,
    password: string,
    token: string,
  ): Promise<void> {
    await kratos.submit(
      "settings",
      settingsFlowId,
      { method: "password", password, ...brand },
      token,
    );
  }

  async function verifySecondFactor(request: Request): Promise<Response> {
    const b = await body(request);
    const code = str(b, "code").replace(/\s+/g, "");
    const password = typeof b.password === "string" ? b.password : "";
    const token = readCookie(request.headers, names.session);
    const settingsFlowId = pendingFlow(request.headers, "settings2fa");
    if (!token || !settingsFlowId) return failure("flow_expired", 410);
    if (!code || !password)
      return failure("invalid_input", 400, "code and password are required");
    const login = await kratos.start("login", token, { aal: "aal2" });
    const stepped = await kratos.submit<KratosSessionResult>(
      "login",
      login.id,
      factorBody(code),
      token,
    );
    const session = stepped.session_token ?? token;
    try {
      await setPassword(settingsFlowId, password, session);
    } catch (error) {
      if (
        !(error instanceof KratosError) ||
        error.failure.status !== "flow_expired"
      ) {
        throw error;
      }
      const fresh = await kratos.start("settings", session);
      await setPassword(fresh.id, password, session);
    }
    return json(200, { reset: true }, [
      cookie(names.session, session, SESSION_MAX_AGE),
      ...clearFlow(),
    ]);
  }

  async function signedInIdentity(request: Request) {
    const token = readCookie(request.headers, names.session);
    const current = token ? await kratos.whoami(token) : null;
    if (!token || !current?.active || !current.identity) return null;
    return { token, identity: current.identity };
  }

  async function updateUser(request: Request): Promise<Response> {
    const b = await body(request);
    const name = str(b, "name");
    if (!name) return failure("invalid_input", 400, "name is required");
    const signed = await signedInIdentity(request);
    if (!signed) return failure("sign_in_required", 401);
    const flow = await kratos.start("settings", signed.token);
    await kratos.submit(
      "settings",
      flow.id,
      {
        method: "profile",
        traits: { ...signed.identity.traits, name },
        ...brand,
      },
      signed.token,
    );
    return json(200, { status: true });
  }

  // Kratos asks for a privileged session to change a password or an address:
  // the current one is re-proved by a refresh login on the same session first.
  async function reprove(
    signed: { token: string; identity: NonNullable<KratosSession["identity"]> },
    password: string,
  ): Promise<void> {
    const login = await kratos.start("login", signed.token, { refresh: "true" });
    await kratos.submit(
      "login",
      login.id,
      {
        method: "password",
        identifier: signed.identity.traits?.email ?? "",
        password,
        ...brand,
      },
      signed.token,
    );
  }

  async function recoveryEmail(request: Request): Promise<Response> {
    const signed = await signedInIdentity(request);
    if (!signed) return failure("sign_in_required", 401);
    const state = await readRecoveryEmail(
      provisioner,
      { identityId: signed.identity.id },
      config.fetch,
    );
    if (state.status === "unavailable") return failure("unavailable", 503);
    const { email, verified, manageable } = state;
    return json(200, { email, verified, manageable });
  }

  async function setRecoveryEmail(request: Request): Promise<Response> {
    const b = await body(request);
    const email = str(b, "email").trim().toLowerCase();
    const password = typeof b.password === "string" ? b.password : "";
    if (!email || !password)
      return failure("invalid_input", 400, "email and password are required");
    const signed = await signedInIdentity(request);
    if (!signed) return failure("sign_in_required", 401);
    if (email === signed.identity.traits?.email?.toLowerCase())
      return failure("same_as_account", 400);
    await reprove(signed, password);
    const saved = await updateRecoveryEmail(
      provisioner,
      { identityId: signed.identity.id, email, sessionToken: signed.token },
      config.fetch,
    );
    if (saved.status === "unavailable") return failure("unavailable", 503);
    if (saved.status === "rejected" && saved.reason === "session")
      return failure("reauth_required", 403);
    if (saved.status === "rejected" && saved.reason === "role")
      return json(400, {
        error: {
          code: "role",
          status: 400,
          manageAt: `${config.urbangate.issuerUrl.replace(/\/$/, "")}/settings?section=recovery`,
        },
      });
    if (saved.status === "rejected" && saved.reason === "invalid_email")
      return failure("invalid_email", 422);
    if (saved.status === "rejected") return failure(saved.reason, 400);
    return json(200, { sent: true }, writeFlow(`${RECOVERY_EMAIL_FLOW}:sent`));
  }

  type Signed = NonNullable<Awaited<ReturnType<typeof signedInIdentity>>>;

  // A settings change Kratos holds for a privileged session: a password in the
  // body re-proves it first, and without one the refusal tells the screen to
  // ask for it.
  async function privileged(
    request: Request,
    run: (signed: Signed, b: Record<string, unknown>) => Promise<Response>,
  ): Promise<Response> {
    const b = await body(request);
    const signed = await signedInIdentity(request);
    if (!signed) return failure("sign_in_required", 401);
    const password = typeof b.password === "string" ? b.password : "";
    try {
      if (password) await reprove(signed, password);
      return await run(signed, b);
    } catch (error) {
      if (
        error instanceof KratosError &&
        error.failure.status === "session_refresh_required"
      )
        return failure("reauth_required", 403);
      throw error;
    }
  }

  async function twoFactorStatus(request: Request): Promise<Response> {
    const signed = await signedInIdentity(request);
    if (!signed) return failure("sign_in_required", 401);
    const flow = await kratos.start("settings", signed.token);
    return json(200, {
      totp: Boolean(nodeOf(flow, "totp_unlink")),
      backupCodes: Boolean(nodeOf(flow, "lookup_secret_reveal")),
    });
  }

  const startTotp = (request: Request) =>
    privileged(request, async (signed) => {
      const flow = await kratos.start("settings", signed.token);
      if (nodeOf(flow, "totp_unlink")) return failure("totp_already_enabled", 409);
      const qr = nodeOf(flow, "totp_qr")?.attributes?.src ?? "";
      const secret = nodeOf(flow, "totp_secret_key")?.attributes?.text?.text ?? "";
      if (!qr && !secret) return failure("unavailable", 503);
      return json(200, { qr, secret }, writeFlow(`totp:${flow.id}`));
    });

  const confirmTotp = (request: Request) =>
    privileged(request, async (signed, b) => {
      const code = str(b, "code").replace(/\s+/g, "");
      const flowId = pendingFlow(request.headers, "totp");
      if (!flowId) return failure("flow_expired", 410);
      if (!code) return failure("invalid_input", 400, "code is required");
      await kratos.submit(
        "settings",
        flowId,
        { method: "totp", totp_code: code, ...brand },
        signed.token,
      );
      return json(200, { totp: true }, clearFlow());
    });

  const disableTotp = (request: Request) =>
    privileged(request, async (signed) => {
      const flow = await kratos.start("settings", signed.token);
      if (!nodeOf(flow, "totp_unlink")) return json(200, { totp: false });
      await kratos.submit(
        "settings",
        flow.id,
        { method: "totp", totp_unlink: true, ...brand },
        signed.token,
      );
      return json(200, { totp: false });
    });

  const codesOf = (flow: KratosFlow) =>
    (nodeOf(flow, "lookup_secret_codes")?.attributes?.text?.context?.secrets ?? [])
      .filter((s) => s.id !== LOOKUP_SECRET_USED)
      .map((s) => s.text ?? "")
      .filter(Boolean);

  // Regenerated codes count only once confirmed; revealed ones already do.
  const backupCodes = (request: Request) =>
    privileged(request, async (signed, b) => {
      const flow = await kratos.start("settings", signed.token);
      const reveal = b.reveal === true;
      const shown = await kratos.submit(
        "settings",
        flow.id,
        {
          method: "lookup_secret",
          ...(reveal
            ? { lookup_secret_reveal: true }
            : { lookup_secret_regenerate: true }),
          ...brand,
        },
        signed.token,
      );
      const codes = codesOf(shown);
      if (!codes.length && !reveal) return failure("unavailable", 503);
      return json(
        200,
        { codes, confirmed: reveal },
        reveal ? [] : writeFlow(`lookup:${shown.id || flow.id}`),
      );
    });

  const confirmBackupCodes = (request: Request) =>
    privileged(request, async (signed) => {
      const flowId = pendingFlow(request.headers, "lookup");
      if (!flowId) return failure("flow_expired", 410);
      await kratos.submit(
        "settings",
        flowId,
        { method: "lookup_secret", lookup_secret_confirm: true, ...brand },
        signed.token,
      );
      return json(200, { confirmed: true }, clearFlow());
    });

  async function changePassword(request: Request): Promise<Response> {
    const b = await body(request);
    const current =
      typeof b.currentPassword === "string" ? b.currentPassword : "";
    const next = typeof b.newPassword === "string" ? b.newPassword : "";
    if (!current || !next)
      return failure(
        "invalid_input",
        400,
        "currentPassword and newPassword are required",
      );
    const signed = await signedInIdentity(request);
    if (!signed) return failure("sign_in_required", 401);
    await reprove(signed, current);
    const settings = await kratos.start("settings", signed.token);
    await setPassword(settings.id, next, signed.token);
    const othersRevoked =
      b.revokeOtherSessions === true
        ? await kratos.revokeOtherSessions(signed.token)
        : false;
    return json(200, { status: true, othersRevoked });
  }

  const signedOut = () => [
    clear(names.session),
    clear(names.token),
    ...clearFlow(),
    ...staleCookies(),
    ...(sso
      ? [
          clear(names.admin),
          clear(names.profile),
          clear(names.seal),
        ]
      : []),
  ];

  async function signOut(request: Request): Promise<Response> {
    const token = readCookie(request.headers, names.session);
    if (token) await kratos.logout(token);
    const refreshToken = readCookie(request.headers, names.admin);
    if (sso && refreshToken) await sso.revoke(refreshToken);
    return json(200, { signedOut: true }, signedOut());
  }

  function redirect(location: string, cookies: Array<string>): Response {
    const headers = new Headers({ location });
    for (const c of cookies) headers.append("set-cookie", c);
    return new Response(null, { status: 302, headers });
  }

  async function startConsoleSignIn(request: Request): Promise<Response> {
    const landing = localPath(
      new URL(request.url).searchParams.get("callbackURL"),
      landingPath,
    );
    const { location, pending } = await sso!.start(landing);
    return redirect(location, [
      cookie(names.sso, encodePending(pending), FLOW_MAX_AGE),
    ]);
  }

  async function startMessagSignIn(request: Request): Promise<Response> {
    const landing = localPath(
      new URL(request.url).searchParams.get("callbackURL"),
      "/",
    );
    const { location, pending } = await sso!.start(landing, true);
    return redirect(location, [
      cookie(names.sso, encodePending(pending), FLOW_MAX_AGE),
    ]);
  }

  async function finishConsoleSignIn(request: Request): Promise<Response> {
    const params = new URL(request.url).searchParams;
    const pending = decodePending(readCookie(request.headers, names.sso));
    const back = pending?.messag
      ? (config.sso?.signInPath ?? "/sign-in")
      : loginPath;
    const refused = (code: string, extra: Array<string> = []) =>
      redirect(`${back}?error=${code}`, [
        clear(names.sso),
        ...extra,
      ]);
    if (!pending || !params.get("state") || params.get("state") !== pending.state)
      return refused("sso_state");
    const code = params.get("code");
    if (!code) {
      // urbangate's consent carries its reason in error_description
      // (ADR 0017); anything else is a plain refusal.
        const reason = params.get("error_description");
      return refused(
        params.get("error") === "access_denied" &&
          (reason === "invitation_required" ||
            reason === "email_not_verified" ||
            reason === "inactive")
          ? reason
          : "sso_refused",
      );
    }
    const outcome = await sso!.exchangeCode(code, pending.verifier);
    if (outcome.status === "refused") return refused("sso_refused");
    if (outcome.status === "unavailable") return refused("unavailable");
    const roles = decodeToken(outcome.tokens.accessToken)?.roles ?? [];
    if (!pending.messag && !roles.includes(`${product}:admin`)) {
      await sso!.revoke(outcome.tokens.refreshToken);
      return refused("not_admin");
    }
    const productSession = readCookie(request.headers, names.session);
    if (productSession) await kratos.logout(productSession);
    return redirect(pending.landing, [
      clear(names.sso),
      clear(names.session),
      ...clearFlow(),
      clear(names.profile),
      cookie(names.token, outcome.tokens.accessToken, TOKEN_MAX_AGE),
      cookie(names.admin, outcome.tokens.refreshToken, ADMIN_MAX_AGE),
      cookie(
        names.seal,
        await sso!.seal(outcome.tokens.accessToken),
        TOKEN_MAX_AGE,
      ),
    ]);
  }

  async function deleteAccount(request: Request): Promise<Response> {
    if (!config.accountDeletion) return failure("not_supported", 501);
    const token = await accessToken(request.headers);
    const s = token
      ? await getSession(
          new Headers({ ...cookieHeader(request.headers, names, token) }),
        )
      : null;
    if (!token || !s) return failure("sign_in_required", 401);

    const steps = config.accountDeletion({
      user: s.user,
      accessToken: token.token,
    });
    const report = await runAccountDeletion({
      ...steps,
      deleteData: async () => {
        await steps.deleteData();
        const outcome = await requestAccountDeletion(
          {
            issuer: config.urbangate.issuerUrl,
            clientId: config.urbangate.provisioner.clientId,
            clientSecret: config.urbangate.provisioner.clientSecret,
            role: `${product}:user`,
            product,
          },
          { identityId: s.user.identityId },
          config.fetch,
        );
        if (outcome.status === "unavailable")
          throw new Error("urbangate unavailable");
        if (outcome.status === "rejected") throw new Error(outcome.reason);
      },
    });
    if (!report.deleted) {
      const cookies = token.setCookies ?? [];
      return json(502, report, cookies);
    }

    const sessionToken = readCookie(request.headers, names.session);
    if (sessionToken) await kratos.logout(sessionToken);
    return json(200, report, signedOut());
  }

  async function session(request: Request): Promise<Response> {
    const resolved = await resolveSession(request.headers);
    return json(200, resolved?.session ?? null, resolved?.setCookies ?? []);
  }

  async function coreToken(request: Request): Promise<Response> {
    const token = await tokenFor(request.headers);
    if (!token) return failure("sign_in_required", 401);
    const body = config.coreTokenInBody
      ? {
          token: token.token,
          expires_at: new Date(token.expiresAt).toISOString(),
        }
      : { refreshed: true };
    return json(200, body, token.setCookies ?? []);
  }

  async function profile(request: Request): Promise<Response> {
    const resolved = await resolveSession(request.headers);
    if (!resolved) return failure("sign_in_required", 401);
    const u = resolved.session.user;
    return json(
      200,
      {
        user_id: u.identityId,
        email: u.email,
        name: u.name,
        avatar_url: "",
        roles: [u.role],
      },
      resolved.setCookies,
    );
  }

  const routes: Record<string, (request: Request) => Promise<Response>> = {
    "POST sign-in/email": signInEmail,
    "POST sign-in/email-otp": signInOtp,
    "POST sign-up/email": signUpEmail,
    "POST email-otp/send-verification-otp": sendOtp,
    "POST email-otp/verify-email": verifyEmail,
    "POST email-otp/reset-password": resetPassword,
    "POST recovery/choose": chooseRecoveredAccount,
    "POST second-factor/verify": verifySecondFactor,
    "POST sign-in/second-factor": signInSecondFactor,
    "GET two-factor": twoFactorStatus,
    "POST two-factor/totp/start": startTotp,
    "POST two-factor/totp/confirm": confirmTotp,
    "POST two-factor/totp/disable": disableTotp,
    "POST two-factor/backup-codes": backupCodes,
    "POST two-factor/backup-codes/confirm": confirmBackupCodes,
    "POST sign-out": signOut,
    "POST delete-account": deleteAccount,
    "POST update-user": updateUser,
    "POST change-password": changePassword,
    "GET recovery-email": recoveryEmail,
    "POST recovery-email": setRecoveryEmail,
    "GET get-session": session,
    "GET core-token": coreToken,
    "GET profile": profile,
    ...(sso
      ? {
          "GET sign-in/urbangate": startConsoleSignIn,
          "GET sign-in/messag": startMessagSignIn,
          "GET callback/urbangate": finishConsoleSignIn,
        }
      : {}),
  };

  function visitorOf(request: Request): Visitor {
    return {
      ip: (config.visitorIp ?? lastForwardedFor)(request),
      botguardToken:
        request.headers.get(BOTGUARD_TOKEN_HEADER) ??
        readCookie(request.headers, names.botguard),
    };
  }

  async function botguard(request: Request, path: string): Promise<Response> {
    const visitor = visitorOf(request);
    const headers = new Headers({ accept: "application/json" });
    const type = request.headers.get("content-type");
    if (type) headers.set("content-type", type);
    const machine = visitor.ip ? await exchange.provisionerToken() : null;
    if (machine && visitor.ip) {
      headers.set("authorization", `Bearer ${machine}`);
      headers.set(VISITOR_IP_HEADER, visitor.ip);
    }
    let res: Response;
    try {
      res = await (config.fetch ?? fetch)(
        new URL(`/botguard/${path}`, config.urbangate.issuerUrl),
        {
          method: request.method,
          headers,
          body: request.method === "POST" ? await request.text() : undefined,
        },
      );
    } catch {
      return failure("unavailable", 503);
    }
    const out = new Headers({ "cache-control": "no-store" });
    const resType = res.headers.get("content-type");
    if (resType) out.set("content-type", resType);
    if (path !== "verify" || !res.ok) {
      return new Response(res.body, { status: res.status, headers: out });
    }
    const solved = (await res.json()) as { token: string; expires_in: number };
    out.append("set-cookie", cookie(names.botguard, solved.token, solved.expires_in));
    return new Response(JSON.stringify(solved), { status: 200, headers: out });
  }

  async function handler(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname.replace(/\/$/, "");
    const suffix = path.slice(path.indexOf("/api/auth/") + "/api/auth/".length);
    if (suffix === "sign-in/social") return failure("not_supported", 501);
    if (forgedWrite(request, config.trustedOrigins))
      return failure("cross_site_write", 403);
    const relayed = BOTGUARD_ROUTES[`${request.method} ${suffix}`];
    if (relayed) return botguard(request, relayed);
    const route = routes[`${request.method} ${suffix}`];
    if (!route) return failure("not_found", 404);
    try {
      return await visitors.run(visitorOf(request), () => route(request));
    } catch (error) {
      return failed(error);
    }
  }

  function coreProxy(options: UrbangateCoreProxyOptions = {}) {
    const base = options.coreUrl ?? config.coreUrl;
    if (!base) throw new Error("coreProxy needs a coreUrl");
    const coreUrl = base.replace(/\/$/, "");
    const own = new Set(Object.values(names));
    const leaked = options.forwardCookies?.filter((n) => own.has(n)) ?? [];
    if (leaked.length)
      throw new Error(`forwardCookies may not name the auth's own cookies: ${leaked.join(", ")}`);
    const forwardAnonymous = options.anonymous === "forward";
    return async (request: Request): Promise<Response> => {
      const url = new URL(request.url);
      const target = coreTarget(coreUrl, url, options.stripPrefix);
      if (!target) return failure("not_found", 404);
      const headers = forwardHeaders(request.headers);
      const cookies = keptCookies(request.headers, options.forwardCookies);
      if (cookies) headers.set("cookie", cookies);
      const ownCredential = request.headers.get("authorization");
      let token: AccessToken | null = null;
      if (forwardAnonymous && ownCredential) {
        headers.set("authorization", ownCredential);
      } else {
        let resolved: Awaited<ReturnType<typeof resolveSession>>;
        try {
          token = await accessToken(request.headers);
          resolved = token
            ? await resolveSession(
                new Headers({ ...cookieHeader(request.headers, names, token) }),
              )
            : null;
        } catch (error) {
          if (error instanceof AuthMisconfigured) return misconfigured();
          return failure("identity_provider_unavailable", 503);
        }
        if (!token || !resolved) {
          if (!forwardAnonymous) return failure("sign_in_required", 401);
          token = null;
        } else if (
          options.adminOnly &&
          resolved.session.user.role !== "admin"
        ) {
          return resolved.rolesUnknown
            ? failure("identity_provider_unavailable", 503)
            : failure("forbidden", 403);
        } else if (forgedWrite(request, config.trustedOrigins)) {
          return failure("cross_site_write", 403);
        } else {
          headers.set("authorization", `Bearer ${token.token}`);
        }
      }
      let upstream: Response;
      try {
        upstream = await fetch(target, {
          method: request.method,
          headers,
          body:
            request.method === "GET" || request.method === "HEAD"
              ? undefined
              : request.body,
          duplex: "half",
          redirect: "manual",
        } as RequestInit);
      } catch {
        return failure("core_unavailable", 502);
      }
      const erased = token ? await accountErased(upstream) : null;
      if (erased) {
        return json(
          401,
          {
            error: {
              code: "account_erased",
              status: 401,
              ...(erased.reopensAt ? { reopens_at: erased.reopensAt } : {}),
            },
          },
          signedOut(),
        );
      }
      const out = relayedHeaders(upstream.headers);
      for (const c of token?.setCookies ?? []) out.append("set-cookie", c);
      return new Response(upstream.body, {
        status: upstream.status,
        headers: out,
      });
    };
  }

  return {
    handler,
    getSession,
    accessToken,
    helpWidgetToken,
    coreProxy,
    coreFetch,
    requireSession: (headers: Headers) => guard(headers, false),
    requireAdmin: (headers: Headers) => guard(headers, true),
  };
}

// A token just exchanged is not in the request's cookie yet; the session
// lookup reads the roles off it as if it were.
// The cookies a request carries once the token it resolved has renewed some:
// resolving the session again must see the rotated refresh token and the new
// seal, or it refreshes a second time with a refresh token Hydra already
// spent, and Hydra answers invalid_grant.
function cookieHeader(
  headers: Headers,
  names: { session: string; token: string; admin: string; seal: string; profile: string },
  token: AccessToken,
) {
  const values = new Map<string, string>();
  for (const name of [names.session, names.admin, names.seal, names.profile]) {
    const value = readCookie(headers, name);
    if (value) values.set(name, encodeURIComponent(value));
  }
  for (const set of token.setCookies ?? []) {
    const pair = set.split(";", 1)[0];
    const at = pair.indexOf("=");
    if (at <= 0) continue;
    const name = pair.slice(0, at);
    const value = pair.slice(at + 1);
    if (value) values.set(name, value);
    else values.delete(name);
  }
  values.set(names.token, encodeURIComponent(token.token));
  return {
    cookie: [...values].map(([name, value]) => `${name}=${value}`).join("; "),
  };
}

function profileSealed(accessToken: string, p: SsoProfile): string {
  return JSON.stringify([accessToken, p.email, p.emailVerified, p.name]);
}

/**
 * The sign-up's source in nakoda's words (ADR 0001): the campaign's
 * utm_source, else the site the visit came from, else "direct".
 */
export function signUpSource(header: string | null): string {
  if (!header) return "direct";
  try {
    const { landing, referrer } = JSON.parse(decodeURIComponent(header)) as {
      landing?: string;
      referrer?: string;
    };
    const page = landing ? new URL(landing) : null;
    const utm = page?.searchParams.get("utm_source")?.trim().toLowerCase();
    if (utm) return utm;
    const from = referrer ? new URL(referrer).hostname.replace(/^www\./, "") : "";
    const self = page?.hostname.replace(/^www\./, "") ?? "";
    return from && from !== self ? from : "direct";
  } catch {
    return "direct";
  }
}
