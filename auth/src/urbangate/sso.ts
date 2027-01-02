import type { Fetch } from "./kratos";

export interface ConsoleSsoConfig {
  product: string;
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface SsoTokens {
  accessToken: string;
  refreshToken: string;
}

export type SsoOutcome =
  | { status: "ok"; tokens: SsoTokens }
  | { status: "refused" }
  | { status: "unavailable" };

export interface SsoProfile {
  email: string;
  emailVerified: boolean;
  name: string;
}

export interface PendingSignIn {
  state: string;
  verifier: string;
  landing: string;
  /** Signed in with messag: any person, not only the product's admins */
  messag?: boolean;
}

const SCOPE = "openid offline_access email profile";

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function random(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return base64url(new Uint8Array(digest));
}

// A browser drops tabs and newlines from a Location before resolving it: "/\t/host" is "//host".
const CONTROL_OR_SPACE = /[\u0000-\u0020\u007f]/;

export function localPath(raw: string | null, fallback: string): string {
  if (
    !raw ||
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.includes("\\") ||
    CONTROL_OR_SPACE.test(raw)
  )
    return fallback;
  return raw;
}

export function encodePending(p: PendingSignIn): string {
  return base64url(new TextEncoder().encode(JSON.stringify(p)));
}

export function decodePending(raw: string | undefined): PendingSignIn | null {
  if (!raw) return null;
  try {
    const b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const p = JSON.parse(new TextDecoder().decode(bytes)) as PendingSignIn;
    return typeof p.state === "string" &&
      typeof p.verifier === "string" &&
      typeof p.landing === "string"
      ? p
      : null;
  } catch {
    return null;
  }
}

/**
 * The suite team's way into a console (urbangate ADR 0003): Hydra's
 * authorization code with PKCE, on the product's `-admin` client, which
 * authenticates with client_secret_post.
 */
export class ConsoleSso {
  private readonly inFlight = new Map<string, Promise<SsoOutcome>>();
  private sealKey: Promise<CryptoKey> | null = null;

  private readonly config: ConsoleSsoConfig;
  private readonly fetchImpl: Fetch;

  constructor(config: ConsoleSsoConfig, fetchImpl: Fetch = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  // Marks what this server issued with the admin client's secret, so a
  // browser cannot pass its own cookies off as a console sign-in.
  async seal(value: string): Promise<string> {
    this.sealKey ??= crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(this.config.clientSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = await crypto.subtle.sign(
      "HMAC",
      await this.sealKey,
      new TextEncoder().encode(value),
    );
    return base64url(new Uint8Array(mac));
  }

  async sealed(value: string, mac: string | undefined): Promise<boolean> {
    if (!mac) return false;
    const expected = await this.seal(value);
    if (expected.length !== mac.length) return false;
    let diff = 0;
    for (let i = 0; i < mac.length; i++)
      diff |= expected.charCodeAt(i) ^ mac.charCodeAt(i);
    return diff === 0;
  }

  async start(
    landing: string,
    messag = false,
  ): Promise<{ location: string; pending: PendingSignIn }> {
    const pending: PendingSignIn = {
      state: random(16),
      verifier: random(),
      landing,
      ...(messag ? { messag: true } : {}),
    };
    const url = new URL("/oauth2/auth", this.config.issuerUrl);
    url.search = new URLSearchParams({
      client_id: this.config.clientId,
      response_type: "code",
      redirect_uri: this.config.redirectUri,
      scope: SCOPE,
      audience: this.config.product,
      state: pending.state,
      code_challenge: await challengeOf(pending.verifier),
      code_challenge_method: "S256",
      ...(messag ? { brand: "messag", prompt: "login" } : {}),
    }).toString();
    return { location: url.toString(), pending };
  }

  exchangeCode(code: string, verifier: string): Promise<SsoOutcome> {
    return this.token({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: this.config.redirectUri,
    });
  }

  // Hydra rotates the refresh token on every use; two requests of the same
  // browser refreshing at once share one call rather than spend it twice.
  refresh(refreshToken: string): Promise<SsoOutcome> {
    const running = this.inFlight.get(refreshToken);
    if (running) return running;
    const call = this.token({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }).finally(() => this.inFlight.delete(refreshToken));
    this.inFlight.set(refreshToken, call);
    return call;
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.fetchImpl(new URL("/oauth2/revoke", this.config.issuerUrl), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: refreshToken,
        token_type_hint: "refresh_token",
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
      }),
    }).catch(() => undefined);
  }

  /** Null when Hydra refuses the token; throws when it cannot answer. */
  async profile(accessToken: string): Promise<SsoProfile | null> {
    const res = await this.fetchImpl(
      new URL("/userinfo", this.config.issuerUrl),
      { headers: { authorization: `Bearer ${accessToken}` } },
    );
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) throw new Error(`userinfo ${res.status}`);
    const body = (await res.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    return {
      email: body.email ?? "",
      emailVerified: body.email_verified ?? false,
      name: body.name ?? "",
    };
  }

  private async token(grant: Record<string, string>): Promise<SsoOutcome> {
    let res: Response;
    try {
      res = await this.fetchImpl(
        new URL("/oauth2/token", this.config.issuerUrl),
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            ...grant,
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
          }),
        },
      );
    } catch {
      return { status: "unavailable" };
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      console.warn(
        `urbangate console: Hydra refused ${grant.grant_type} for ${this.config.clientId}: ${res.status} ${body.error ?? ""}`,
      );
      return body.error === "invalid_grant"
        ? { status: "refused" }
        : { status: "unavailable" };
    }
    const body = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
    };
    if (!body.access_token || !body.refresh_token)
      return { status: "unavailable" };
    return {
      status: "ok",
      tokens: {
        accessToken: body.access_token,
        refreshToken: body.refresh_token,
      },
    };
  }
}
