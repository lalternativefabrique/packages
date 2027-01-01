export const DEFAULT_URL = 'https://api.alliag.fr'

export interface AlliagConfig {
  /** The app's secret key, made in Alliag. Never in a browser nor a phone. */
  apiKey: string
  url?: string
  /** How long one attempt may take, 5000 ms by default. */
  timeoutMs?: number
  /** How many times a call Alliag could not answer is sent again, 3 by default. */
  retries?: number
  fetch?: typeof fetch
}

export interface Person {
  /** Your own id for the person, always the same. */
  personId: string
  email?: string
  name?: string
}

interface Happened {
  /** When it happened, now by default. */
  occurredAt?: Date
  /** Sending the same id again counts once. */
  eventId?: string
}

export interface SignedUp extends Person, Happened {
  /** The site or the campaign the person comes from. */
  source?: string
}

export interface Activated extends Person, Happened {
  /** What the person did the first time your app was of use to them. */
  trigger: string
}

export interface Purchased extends Person, Happened {
  /** Your order number. */
  purchaseId: string
  amountCents: number
  currency: string
  label?: string
}

export interface Subscription extends Person, Happened {
  /** The id your payment provider gives this event, so a webhook received twice counts once. */
  eventId: string
  subscriptionId: string
  /** The price of one interval. */
  amountCents: number
  currency: string
  interval: 'month' | 'year'
}

export interface Canceled extends Subscription {
  /** When the access ends; at once without it. */
  effectiveAt?: Date
  cancelAtPeriodEnd?: boolean
}

export interface Tracked extends Person, Happened {
  /** The name you give the moment, shown as is in the person's history; 80 characters at most. */
  moment: string
}

/** `duplicate`: this event id was already received. `forgotten`: the person was erased, nothing is kept. */
export type Status = 'recorded' | 'duplicate' | 'forgotten'

export class AlliagError extends Error {
  /** The HTTP status, 0 when Alliag could not be reached. */
  readonly status: number

  constructor(status: number, reason: string, options?: ErrorOptions) {
    super(`alliag: ${status ? `${status} ` : ''}${reason}`, options)
    this.name = 'AlliagError'
    this.status = status
  }

  /** Whether sending the same thing later may work. */
  get temporary(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500
  }
}

export interface Alliag {
  signedUp(event: SignedUp): Promise<Status>
  activated(event: Activated): Promise<Status>
  purchased(event: Purchased): Promise<Status>
  subscribed(event: Subscription): Promise<Status>
  renewed(event: Subscription): Promise<Status>
  paymentFailed(event: Subscription): Promise<Status>
  canceled(event: Canceled): Promise<Status>
  /** A moment of your own. It shows in the history and changes neither the person's stage nor a figure. */
  track(event: Tracked): Promise<Status>
  /** Erases the person from this app in Alliag, for good. */
  forget(personId: string): Promise<Status>
}

export function createAlliag(config: AlliagConfig): Alliag {
  if (onADevice()) throw new Error('alliag: the key is secret, call Alliag from your server')
  if (!config.apiKey) throw new Error('alliag: no apiKey')
  const base = (config.url ?? DEFAULT_URL).replace(/\/+$/, '')

  async function once(method: string, path: string, body?: string): Promise<Status> {
    let res: Response
    let answer: { status?: Status; error?: string } | null
    try {
      res = await (config.fetch ?? fetch)(base + path, {
        method,
        headers: { authorization: `Bearer ${config.apiKey}`, ...(body && { 'content-type': 'application/json' }) },
        body,
        signal: AbortSignal.timeout(config.timeoutMs ?? 5000),
      })
      answer = await res.json().catch(() => null)
    } catch (cause) {
      throw new AlliagError(0, 'unreachable', { cause })
    }
    if (!res.ok) throw new AlliagError(res.status, answer?.error ?? res.statusText)
    if (!answer?.status) throw new AlliagError(res.status, 'unexpected answer')
    return answer.status
  }

  async function send(method: string, path: string, body?: string): Promise<Status> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await once(method, path, body)
      } catch (error) {
        if (!(error instanceof AlliagError && error.temporary) || attempt >= (config.retries ?? 3)) throw error
        await new Promise((done) => setTimeout(done, 200 * 2 ** attempt))
      }
    }
  }

  const tell = (name: string, eventId: string, { occurredAt, ...fields }: Person & Happened) =>
    send('POST', `/v1/events/${name}`, JSON.stringify({ ...wire(fields), event_id: eventId, occurred_at: occurredAt ?? new Date() }))

  return {
    signedUp: async (e) => tell('account.signed_up', e.eventId ?? `signed-up-${e.personId}`, e),
    activated: async (e) => tell('account.activated', e.eventId ?? `activated-${e.personId}`, e),
    purchased: async (e) => tell('purchase.completed', e.eventId ?? `purchased-${e.purchaseId}`, e),
    subscribed: async (e) => tell('subscription.activated', e.eventId, e),
    renewed: async (e) => tell('subscription.renewed', e.eventId, e),
    paymentFailed: async (e) => tell('subscription.past_due', e.eventId, e),
    canceled: async (e) => tell('subscription.canceled', e.eventId, e),
    track: async (e) => tell('person.tracked', e.eventId ?? crypto.randomUUID(), e),
    forget: async (personId) => {
      if (!personId) throw new Error('alliag: no personId')
      return send('DELETE', `/v1/people/${encodeURIComponent(personId)}`)
    },
  }
}

const wire = (fields: object) =>
  Object.fromEntries(Object.entries(fields).map(([key, value]) => [key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), value]))

function onADevice(): boolean {
  const g = globalThis as { window?: unknown; document?: unknown; navigator?: { product?: string } }
  return (g.window !== undefined && g.document !== undefined) || g.navigator?.product === 'ReactNative'
}
