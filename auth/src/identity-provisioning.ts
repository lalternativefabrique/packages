export interface IdentityProvisioningConfig {
  /** urbangate's issuer URL, e.g. https://id.urbangate.dev */
  issuer: string
  /** The product's provisioner client, e.g. "spore-provisioner". */
  clientId: string
  clientSecret: string
  /** The role granted on provisioning, e.g. "spore:user". */
  role: string
  /** The product id carried in the request, e.g. "spore". */
  product: string
}

export type ProvisionOutcome =
  | { status: "provisioned"; identityId: string; created: boolean }
  | { status: "rejected"; reason: string }
  | { status: "unavailable" }

export interface ProvisionRequest {
  email: string
  name?: string
  /**
   * The password the person just typed on the product's own form. Kratos
   * hashes it with the hasher its configuration declares, so an app cannot
   * hand over one it hashed itself; it is relayed for the length of this
   * request and stored nowhere. Omitted, the identity is created without a
   * credential and its owner sets one through recovery.
   */
  password?: string
  /**
   * The address is the product's own (a mailbox it mints, urbangate ADR
   * 0013): an identity that already holds it is refused, `rejected` with
   * reason `already_registered`, never joined.
   */
  exclusive?: boolean
}

interface TokenResponse {
  access_token?: string
  expires_in?: number
}

interface IdentityResponse {
  identity_id?: string
  created?: boolean
}

const REQUEST_TIMEOUT_MS = 5000
const TOKEN_EXPIRY_MARGIN_S = 30

interface CachedToken {
  value: string
  expiresAt: number
}

const tokenCache = new Map<string, CachedToken>()

export function resetProvisioningTokenCache(): void {
  tokenCache.clear()
}

async function accessToken(
  config: IdentityProvisioningConfig,
  fetchImpl: typeof fetch,
): Promise<string | undefined> {
  const key = `${config.issuer}|${config.clientId}`
  const cached = tokenCache.get(key)
  const now = Date.now() / 1000
  if (cached && cached.expiresAt > now) return cached.value

  const base = config.issuer.replace(/\/$/, "")
  const credentials = btoa(`${config.clientId}:${config.clientSecret}`)
  try {
    const response = await fetchImpl(`${base}/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${credentials}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        audience: "urbangate",
        scope: "urbangate:identities:provision",
      }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) return undefined
    const body = (await response.json()) as TokenResponse
    if (!body.access_token) return undefined
    tokenCache.set(key, {
      value: body.access_token,
      expiresAt: now + (body.expires_in ?? 900) - TOKEN_EXPIRY_MARGIN_S,
    })
    return body.access_token
  } catch {
    return undefined
  }
}

/**
 * Creates or joins the person's identity at urbangate, returning the id the
 * local user row stores.
 *
 * The endpoint is idempotent on the address: a person who already has an
 * identity through another product of the suite gets that same one, with this
 * product's role added. The products therefore never own the identity, only
 * their role on it — a product deleting its local account must drop its role,
 * never deactivate the identity, or it would sign the person out of every
 * other product of the suite.
 */
export async function provisionIdentity(
  config: IdentityProvisioningConfig,
  request: ProvisionRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<ProvisionOutcome> {
  const token = await accessToken(config, fetchImpl)
  if (!token) return { status: "unavailable" }

  const base = config.issuer.replace(/\/$/, "")
  try {
    const response = await fetchImpl(`${base}/api/machine/identities`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: request.email.trim().toLowerCase(),
        email_verified: true,
        name: request.name ?? "",
        role: config.role,
        product: config.product,
        ...(request.password ? { password: request.password } : {}),
        ...(request.exclusive ? { exclusive: true } : {}),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    if (response.ok) {
      const body = (await response.json()) as IdentityResponse
      if (!body.identity_id) return { status: "unavailable" }
      return {
        status: "provisioned",
        identityId: body.identity_id,
        created: body.created === true,
      }
    }

    // 503 is the endpoint's retryable answer, including the inconclusive
    // lookup that refuses to risk a duplicate identity.
    if (response.status === 503 || response.status >= 500) {
      return { status: "unavailable" }
    }
    if (response.status === 401) {
      tokenCache.delete(`${config.issuer}|${config.clientId}`)
      return { status: "unavailable" }
    }
    const body = (await response.json().catch(() => ({}))) as {
      error?: string
      message?: string
    }
    return {
      status: "rejected",
      reason: body.error ?? body.message ?? `http_${response.status}`,
    }
  } catch {
    return { status: "unavailable" }
  }
}

/**
 * Sets the password of an identity the product already enrols, for a reset or
 * a change made on the product's own form.
 *
 * `rejected` with reason `not_found` is the person having no identity yet —
 * a local account that predates the move, or one whose provisioning is still
 * to be repaired — and is worth provisioning rather than retrying.
 */
export async function updateIdentityPassword(
  config: IdentityProvisioningConfig,
  request: { email: string; password: string },
  fetchImpl: typeof fetch = fetch,
): Promise<ProvisionOutcome> {
  const token = await accessToken(config, fetchImpl)
  if (!token) return { status: "unavailable" }

  const base = config.issuer.replace(/\/$/, "")
  try {
    const response = await fetchImpl(`${base}/api/machine/passwords`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: request.email.trim().toLowerCase(),
        password: request.password,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    if (response.ok) {
      const body = (await response.json()) as IdentityResponse
      if (!body.identity_id) return { status: "unavailable" }
      return {
        status: "provisioned",
        identityId: body.identity_id,
        created: false,
      }
    }

    if (response.status === 503 || response.status >= 500) {
      return { status: "unavailable" }
    }
    if (response.status === 401) {
      tokenCache.delete(`${config.issuer}|${config.clientId}`)
      return { status: "unavailable" }
    }
    if (response.status === 404) {
      return { status: "rejected", reason: "not_found" }
    }
    const body = (await response.json().catch(() => ({}))) as {
      error?: string
      message?: string
    }
    return {
      status: "rejected",
      reason: body.error ?? body.message ?? `http_${response.status}`,
    }
  } catch {
    return { status: "unavailable" }
  }
}

type MachineAnswer =
  | { status: number; body: Record<string, unknown> }
  | { status: "unavailable" }

async function machineCall(
  config: IdentityProvisioningConfig,
  method: "GET" | "PUT" | "POST",
  path: string,
  payload: unknown,
  fetchImpl: typeof fetch,
): Promise<MachineAnswer> {
  const token = await accessToken(config, fetchImpl)
  if (!token) return { status: "unavailable" }
  const base = config.issuer.replace(/\/$/, "")
  try {
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(payload === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (response.status === 401) {
      tokenCache.delete(`${config.issuer}|${config.clientId}`)
      return { status: "unavailable" }
    }
    if (response.status >= 500) return { status: "unavailable" }
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
    return { status: response.status, body }
  } catch {
    return { status: "unavailable" }
  }
}

function errorOf(answer: { body: Record<string, unknown> }): string {
  return typeof answer.body.error === "string" ? answer.body.error : ""
}

export type RecoveryEmailState =
  | { status: "read"; manageable: boolean; email: string | null; verified: boolean }
  | { status: "unavailable" }

/** The identity's recovery address as urbangate holds it, outside Kratos. */
export async function readRecoveryEmail(
  config: IdentityProvisioningConfig,
  request: { identityId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<RecoveryEmailState> {
  const answer = await machineCall(
    config,
    "GET",
    `/api/machine/recovery-emails?identity_id=${encodeURIComponent(request.identityId)}`,
    undefined,
    fetchImpl,
  )
  if (answer.status === "unavailable" || answer.status !== 200)
    return { status: "unavailable" }
  const { manageable, email, verified } = answer.body
  return {
    status: "read",
    manageable: manageable !== false,
    email: typeof email === "string" && email ? email : null,
    verified: verified === true,
  }
}

export type RecoveryEmailOutcome =
  | { status: "sent" }
  | { status: "rejected"; reason: "invalid_email" | "same_as_account" | "role" | "session" }
  | { status: "unavailable" }

/**
 * Writes the recovery address of an identity the product enrols, on the
 * person's own session; urbangate mails the verification code itself.
 */
export async function updateRecoveryEmail(
  config: IdentityProvisioningConfig,
  request: { identityId: string; email: string; sessionToken: string },
  fetchImpl: typeof fetch = fetch,
): Promise<RecoveryEmailOutcome> {
  const answer = await machineCall(
    config,
    "PUT",
    "/api/machine/recovery-emails",
    {
      identity_id: request.identityId,
      recovery_email: request.email.trim().toLowerCase(),
      session_token: request.sessionToken,
    },
    fetchImpl,
  )
  if (answer.status === "unavailable") return answer
  if (answer.status === 200) return { status: "sent" }
  const error = errorOf(answer)
  if (answer.status === 422 && error === "email")
    return { status: "rejected", reason: "invalid_email" }
  if (answer.status === 422 && error === "same_as_account")
    return { status: "rejected", reason: "same_as_account" }
  if (answer.status === 403)
    return { status: "rejected", reason: error === "session" ? "session" : "role" }
  return { status: "unavailable" }
}

export type CodeOutcome<T = object> =
  | ({ status: "verified" } & T)
  | { status: "invalid_code" }
  | { status: "flow_expired" }
  | { status: "unavailable" }

function codeRefusal(answer: { status: number; body: Record<string, unknown> }) {
  if (answer.status === 422 && errorOf(answer) === "invalid_code")
    return { status: "invalid_code" as const }
  if (answer.status === 410) return { status: "flow_expired" as const }
  return { status: "unavailable" as const }
}

export async function verifyRecoveryEmail(
  config: IdentityProvisioningConfig,
  request: { identityId: string; code: string },
  fetchImpl: typeof fetch = fetch,
): Promise<CodeOutcome> {
  const answer = await machineCall(
    config,
    "POST",
    "/api/machine/recovery-emails/verify",
    { identity_id: request.identityId, code: request.code },
    fetchImpl,
  )
  if (answer.status === "unavailable") return answer
  if (answer.status === 200 && answer.body.verified === true)
    return { status: "verified" }
  return codeRefusal(answer)
}

/** Mails a code to every account that holds this address as its recovery address. */
export async function requestRecovery(
  config: IdentityProvisioningConfig,
  request: { email: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: "sent" } | { status: "unavailable" }> {
  const answer = await machineCall(
    config,
    "POST",
    "/api/machine/recoveries",
    { email: request.email.trim().toLowerCase() },
    fetchImpl,
  )
  if (answer.status === "unavailable") return answer
  return answer.status === 202 || answer.status === 200
    ? { status: "sent" }
    : { status: "unavailable" }
}

export interface RecoveryAccount {
  identityId: string
  email: string
}

export async function verifyRecovery(
  config: IdentityProvisioningConfig,
  request: { email: string; code: string },
  fetchImpl: typeof fetch = fetch,
): Promise<CodeOutcome<{ ticket: string; accounts: Array<RecoveryAccount> }>> {
  const answer = await machineCall(
    config,
    "POST",
    "/api/machine/recoveries/verify",
    { email: request.email.trim().toLowerCase(), code: request.code },
    fetchImpl,
  )
  if (answer.status === "unavailable") return answer
  if (answer.status !== 200) return codeRefusal(answer)
  const { ticket, accounts } = answer.body
  if (typeof ticket !== "string" || !Array.isArray(accounts))
    return { status: "unavailable" }
  return {
    status: "verified",
    ticket,
    accounts: (accounts as Array<{ identity_id?: unknown; email?: unknown }>)
      .filter((a) => typeof a.identity_id === "string")
      .map((a) => ({
        identityId: a.identity_id as string,
        email: typeof a.email === "string" ? a.email : "",
      })),
  }
}

export type RedeemOutcome =
  | { status: "redeemed"; recoveryCode: string; recoveryLink: string }
  | { status: "flow_expired" }
  | { status: "not_in_ticket" }
  | { status: "unavailable" }

/** Trades a verified ticket for a Kratos recovery code on one of its accounts. */
export async function redeemRecovery(
  config: IdentityProvisioningConfig,
  request: { ticket: string; identityId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<RedeemOutcome> {
  const answer = await machineCall(
    config,
    "POST",
    "/api/machine/recoveries/redeem",
    { ticket: request.ticket, identity_id: request.identityId },
    fetchImpl,
  )
  if (answer.status === "unavailable") return answer
  const { recovery_code: code, recovery_link: link } = answer.body
  if (answer.status === 200 && typeof code === "string" && typeof link === "string")
    return { status: "redeemed", recoveryCode: code, recoveryLink: link }
  if (answer.status === 410) return { status: "flow_expired" }
  if (answer.status === 422 && errorOf(answer) === "not_in_ticket")
    return { status: "not_in_ticket" }
  return { status: "unavailable" }
}

export type DeletionOutcome =
  | { status: "requested"; eventId: string }
  | { status: "rejected"; reason: string }
  | { status: "unavailable" }

/**
 * Asks urbangate to drop this product's role on the identity, so the person
 * stops being one of its users.
 *
 * It drops the role and nothing else. The identity belongs to the person, not
 * to the product that enrolled them: deactivating it would take away every
 * other product of the suite, without either product knowing why. urbangate
 * deletes the identity itself only once no role is left on it.
 *
 * `identityId` is the `identityId` the local user row stores, written there by
 * `provisionIdentity`. A local account that predates the move has none, and is
 * deleted locally without a call here.
 */
export async function requestAccountDeletion(
  config: IdentityProvisioningConfig,
  request: { identityId: string; userId?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<DeletionOutcome> {
  const token = await accessToken(config, fetchImpl)
  if (!token) return { status: "unavailable" }

  const base = config.issuer.replace(/\/$/, "")
  try {
    const response = await fetchImpl(`${base}/api/v1/machine/accounts/deletions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      // No product field: urbangate reads it from the token's client_id, so a
      // token cannot ask for an account it does not own.
      body: JSON.stringify({
        identity_id: request.identityId,
        ...(request.userId ? { user_id: request.userId } : {}),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    if (response.ok) {
      const body = (await response.json()) as { event_id?: string }
      return { status: "requested", eventId: body.event_id ?? "" }
    }

    if (response.status >= 500) return { status: "unavailable" }
    if (response.status === 401) {
      tokenCache.delete(`${config.issuer}|${config.clientId}`)
      return { status: "unavailable" }
    }
    // The identity is already gone: an earlier attempt got through, or an
    // administrator removed it. Either way this product has no role left on
    // it, which is what the call was for.
    if (response.status === 404) return { status: "requested", eventId: "" }

    const body = (await response.json().catch(() => ({}))) as {
      error?: string
      message?: string
    }
    return {
      status: "rejected",
      reason: body.error ?? body.message ?? `http_${response.status}`,
    }
  } catch {
    return { status: "unavailable" }
  }
}
