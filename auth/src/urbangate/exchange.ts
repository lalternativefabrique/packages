import type { Fetch } from "./kratos";

export interface ExchangeConfig {
  product: string;
  issuerUrl: string;
  provisioner: { clientId: string; clientSecret: string };
  admin: { clientId: string; clientSecret: string };
}

export interface PersonToken {
  accessToken: string;
  expiresAt: number;
  identityId: string;
  roles: Array<string>;
}

export type ExchangeRefusal =
  | "invitation_required"
  | "email_not_verified"
  | "inactive";

export type ExchangeOutcome =
  | { status: "ok"; token: PersonToken }
  | { status: "session_gone" }
  | { status: "refused"; reason: ExchangeRefusal }
  | { status: "unavailable"; reason: string }
  | { status: "misconfigured"; reason: CredentialRefusal };

export type CredentialRefusal = "provisioner_refused" | "admin_refused";

export function exchangeRefusalOf(error: unknown): ExchangeRefusal {
  return error === "invitation_required" || error === "email_not_verified"
    ? error
    : "inactive";
}

const JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const EXCHANGE_SCOPE = "urbangate:sessions:exchange";
const REFRESH_MARGIN_MS = 60_000;
// What the help widget's token is for: nakoda's support routes and the
// support room on messag's chat, which takes messag-support for nothing else
// (messag ADR 0030). Never the host product: that token would be its
// session's.
const HELP_WIDGET_AUDIENCE = "nakoda-support messag-support";

// Hydra answers a wrong client id or secret with invalid_client, as a 401
// or, for client_secret_post, sometimes a 400.
async function refusesClient(res: Response): Promise<boolean> {
  if (res.status !== 400 && res.status !== 401) return false;
  const body = (await res
    .clone()
    .json()
    .catch(() => ({}))) as { error?: unknown };
  return body.error === "invalid_client";
}

function basic(id: string, secret: string) {
  return "Basic " + btoa(`${id}:${secret}`);
}

/**
 * Turns a Kratos session token into the person's Hydra access token, in the
 * three calls ADR 0009 of urbangate describes: a machine token for the
 * provisioner, the assertion from urbangate, the token from Hydra with the
 * product's own admin client. Hydra issues no refresh token on this grant,
 * so the caller exchanges again when the token nears its end.
 */
export class Exchange {
  private machine: { token: string; expiresAt: number } | null = null;

  private readonly config: ExchangeConfig;
  private readonly fetchImpl: Fetch;

  constructor(config: ExchangeConfig, fetchImpl: Fetch = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  needsRefresh(token: PersonToken | null, now = Date.now()): boolean {
    return !token || token.expiresAt - now < REFRESH_MARGIN_MS;
  }

  /**
   * The token the help widget sends to nakoda and messag (its
   * `getHelpToken`): the same exchange as the session's, asked for the
   * audiences `nakoda-support` and `messag-support` and not the host product. It
   * reaches neither the product's core nor its admin routes; serve it to the
   * page apart from the session token, which the page never holds.
   */
  helpWidgetToken(sessionToken: string): Promise<ExchangeOutcome> {
    return this.exchange(sessionToken, HELP_WIDGET_AUDIENCE);
  }

  async exchange(
    sessionToken: string,
    audience: string = this.config.product,
  ): Promise<ExchangeOutcome> {
    const machine = await this.machineToken();
    if (machine === "refused")
      return { status: "misconfigured", reason: "provisioner_refused" };
    if (!machine) return { status: "unavailable", reason: "machine_token" };
    const url = new URL(
      "/api/machine/sessions/exchange",
      this.config.issuerUrl,
    );
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${machine}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ session_token: sessionToken }),
      });
    } catch {
      return { status: "unavailable", reason: "exchange" };
    }
    if (res.status === 401) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      // Our own credential was refused: fetch a fresh one next time.
      if (body.error === "invalid_token") this.machine = null;
      return body.error === "session"
        ? { status: "session_gone" }
        : { status: "unavailable", reason: "exchange_401" };
    }
    if (res.status === 403) {
      const body = (await res.json().catch(() => ({}))) as { error?: unknown };
      return { status: "refused", reason: exchangeRefusalOf(body.error) };
    }
    if (!res.ok)
      return { status: "unavailable", reason: `exchange_${res.status}` };
    const answer = (await res.json()) as {
      assertion: string;
      identity_id: string;
      roles: Array<string>;
    };
    return this.hydraToken(answer, audience);
  }

  private async hydraToken(
    answer: {
      assertion: string;
      identity_id: string;
      roles: Array<string>;
    },
    audience: string,
  ): Promise<ExchangeOutcome> {
    // An -admin client authenticates with client_secret_post, unlike the
    // provisioner: Hydra refuses its credentials in a Basic header.
    const form = new URLSearchParams({
      grant_type: JWT_BEARER,
      assertion: answer.assertion,
      audience,
      client_id: this.config.admin.clientId,
      client_secret: this.config.admin.clientSecret,
    });
    let res: Response;
    try {
      res = await this.fetchImpl(
        new URL("/oauth2/token", this.config.issuerUrl),
        {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: form,
        },
      );
    } catch {
      return { status: "unavailable", reason: "hydra" };
    }
    if (await refusesClient(res))
      return { status: "misconfigured", reason: "admin_refused" };
    if (!res.ok)
      return { status: "unavailable", reason: `hydra_${res.status}` };
    const body = (await res.json()) as {
      access_token: string;
      expires_in: number;
    };
    return {
      status: "ok",
      token: {
        accessToken: body.access_token,
        expiresAt: Date.now() + body.expires_in * 1000,
        identityId: answer.identity_id,
        roles: answer.roles,
      },
    };
  }

  /** The provisioner's own token, or null when Hydra is down or refuses it. */
  async provisionerToken(): Promise<string | null> {
    const token = await this.machineToken();
    return token === "refused" ? null : token;
  }

  private async machineToken(): Promise<string | "refused" | null> {
    if (
      this.machine &&
      this.machine.expiresAt - Date.now() > REFRESH_MARGIN_MS
    ) {
      return this.machine.token;
    }
    let res: Response;
    try {
      res = await this.fetchImpl(
        new URL("/oauth2/token", this.config.issuerUrl),
        {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            authorization: basic(
              this.config.provisioner.clientId,
              this.config.provisioner.clientSecret,
            ),
          },
          body: new URLSearchParams({
            grant_type: "client_credentials",
            scope: EXCHANGE_SCOPE,
            audience: "urbangate",
          }),
        },
      );
    } catch {
      return null;
    }
    if (await refusesClient(res)) return "refused";
    if (!res.ok) return null;
    const body = (await res.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.machine = {
      token: body.access_token,
      expiresAt: Date.now() + body.expires_in * 1000,
    };
    return this.machine.token;
  }
}

export function decodeToken(
  raw: string,
): { identityId: string; roles: Array<string>; expiresAt: number } | null {
  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(decodeURIComponent(escape(atob(b64)))) as {
      sub?: string;
      roles?: unknown;
      exp?: number;
    };
    if (!payload.sub || !payload.exp) return null;
    return {
      identityId: payload.sub,
      roles: Array.isArray(payload.roles)
        ? payload.roles.filter((r): r is string => typeof r === "string")
        : [],
      expiresAt: payload.exp * 1000,
    };
  } catch {
    return null;
  }
}
