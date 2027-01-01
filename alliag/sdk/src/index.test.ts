import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AlliagError, createAlliag } from './index.ts'

interface Sent {
  url: string
  method?: string
  key: string | null
  body: Record<string, unknown> | null
}

function alliag(...answers: Array<number | 'down'>) {
  const sent: Sent[] = []
  const fake = (async (url: string, init: RequestInit) => {
    sent.push({
      url,
      method: init.method,
      key: new Headers(init.headers).get('authorization'),
      body: init.body ? JSON.parse(init.body as string) : null,
    })
    const status = answers[sent.length - 1] ?? 202
    if (status === 'down') throw new TypeError('fetch failed')
    return Response.json(status === 202 ? { status: 'recorded' } : { error: 'why' }, { status })
  }) as typeof fetch
  return { sent, client: createAlliag({ apiKey: 'k', url: 'https://api.example/', fetch: fake }) }
}

const at = new Date('2027-01-01T10:00:00Z')
const subscription = { personId: 'p1', eventId: 'evt_1', occurredAt: at, subscriptionId: 's1', amountCents: 900, currency: 'EUR', interval: 'month' } as const

test('a sign-up says who the person is, with an id drawn from theirs', async () => {
  const { sent, client } = alliag()
  assert.equal(await client.signedUp({ personId: 'p1', email: 'ada@example.com', name: 'Ada', occurredAt: at }), 'recorded')
  assert.deepEqual(sent, [
    {
      url: 'https://api.example/v1/events/account.signed_up',
      method: 'POST',
      key: 'Bearer k',
      body: { person_id: 'p1', email: 'ada@example.com', name: 'Ada', event_id: 'signed-up-p1', occurred_at: '2027-01-01T10:00:00.000Z' },
    },
  ])
})

test('each moment goes under the name Alliag knows', async () => {
  const { sent, client } = alliag()
  await client.activated({ personId: 'p1', trigger: 'first_project' })
  await client.purchased({ personId: 'p1', purchaseId: 'o1', amountCents: 4900, currency: 'EUR', label: 'Guide' })
  await client.subscribed(subscription)
  await client.renewed(subscription)
  await client.paymentFailed(subscription)
  await client.canceled({ ...subscription, effectiveAt: at, cancelAtPeriodEnd: true })
  assert.deepEqual(
    sent.map(({ url, body }) => [url.split('/').pop(), body?.event_id]),
    [
      ['account.activated', 'activated-p1'],
      ['purchase.completed', 'purchased-o1'],
      ['subscription.activated', 'evt_1'],
      ['subscription.renewed', 'evt_1'],
      ['subscription.past_due', 'evt_1'],
      ['subscription.canceled', 'evt_1'],
    ],
  )
  assert.deepEqual(sent[5].body, {
    person_id: 'p1',
    event_id: 'evt_1',
    occurred_at: '2027-01-01T10:00:00.000Z',
    subscription_id: 's1',
    amount_cents: 900,
    currency: 'EUR',
    interval: 'month',
    effective_at: '2027-01-01T10:00:00.000Z',
    cancel_at_period_end: true,
  })
})

test('a moment keeps the name the app gives it, and may happen twice', async () => {
  const { sent, client } = alliag()
  await client.track({ personId: 'p1', moment: 'Domain added' })
  await client.track({ personId: 'p1', moment: 'Domain added' })
  await client.track({ personId: 'p1', moment: 'First mail sent', eventId: 'first-mail-p1' })
  assert.equal(sent[0].url, 'https://api.example/v1/events/person.tracked')
  assert.equal(sent[0].body?.moment, 'Domain added')
  assert.notEqual(sent[0].body?.event_id, sent[1].body?.event_id)
  assert.equal(sent[2].body?.event_id, 'first-mail-p1')
})

test('what Alliag could not answer is sent again, unchanged', async () => {
  const { sent, client } = alliag('down', 503)
  assert.equal(await client.signedUp({ personId: 'p1' }), 'recorded')
  assert.equal(sent.length, 3)
  assert.deepEqual(sent[2].body, sent[0].body)
})

test('a refusal is not sent again, and says why', async () => {
  const { sent, client } = alliag(422)
  await assert.rejects(client.signedUp({ personId: '' }), (e) => e instanceof AlliagError && e.status === 422 && !e.temporary && e.message.includes('why'))
  assert.equal(sent.length, 1)
})

test('erasing a person names them in the address', async () => {
  const { sent, client } = alliag()
  await client.forget('a/b')
  assert.deepEqual([sent[0].method, sent[0].url, sent[0].body], ['DELETE', 'https://api.example/v1/people/a%2Fb', null])
  await assert.rejects(client.forget(''))
})

test('it refuses to run where the key would be public', () => {
  const g = globalThis as Record<string, unknown>
  Object.assign(g, { window: {}, document: {} })
  try {
    assert.throws(() => createAlliag({ apiKey: 'k' }), /server/)
  } finally {
    delete g.window
    delete g.document
  }
})
