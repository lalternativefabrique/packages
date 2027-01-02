import { describe, expect, it } from 'vitest';
import { HelpError, sendHelpTurn } from './help.js';

const nonce = '00112233445566778899aabbccddeeff';
const salt = 'ffeeddccbbaa99887766554433221100';
const answer = 77;
const answerKey = '16fd6ae91ce769540f3fa51285986eb15938ce42c80a34cada89d5ec82cfdc40';
const challenge = {
  parameters: { algorithm: 'PBKDF2/SHA-256', nonce, salt, cost: 10, keyLength: 32, keyPrefix: answerKey.slice(0, 32), expiresAt: 1 },
  signature: 'signed',
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function server(opts: { guarded: boolean; verify?: number }) {
  const calls: Array<{ path: string; token: string | null }> = [];
  let valid = '';
  let issued = 0;
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    const token = new Headers(init.headers).get('Botguard-Token');
    calls.push({ path, token });
    if (path.endsWith('/botguard/challenge')) return reply(200, challenge);
    if (path.endsWith('/botguard/verify')) {
      if (opts.verify) return reply(opts.verify, { error: 'invalid_solution' });
      const sent = JSON.parse(atob(JSON.parse(init.body as string).altcha));
      expect(sent).toEqual({ challenge, solution: { counter: answer, derivedKey: answerKey } });
      valid = `t${++issued}`;
      return reply(200, { token: valid, expires_in: 900 });
    }
    if (opts.guarded && token !== valid) return reply(428, { error: 'challenge_required', challenge_url: 'https://elsewhere.test/' });
    return reply(200, { conversation_id: 'c1', reply: 'hi' });
  }) as typeof fetch;
  return { calls, fetchImpl, revoke: () => (valid = 'none') };
}

const turn = (app: string, s: ReturnType<typeof server>) =>
  sendHelpTurn({ endpoint: 'https://h.test', app, fetch: s.fetchImpl }, { visitor_id: 'v', message: 'hello' });

describe('the bot guard', () => {
  it('stays out of the way of a server that asks for nothing', async () => {
    const s = server({ guarded: false });
    await turn('plain', s);
    expect(s.calls).toEqual([{ path: '/v1/help/plain/turns', token: null }]);
  });

  it('solves the challenge, sends the message again and keeps the token', async () => {
    const s = server({ guarded: true });
    expect((await turn('kept', s)).reply).toBe('hi');
    await turn('kept', s);
    expect(s.calls.map((c) => `${c.path.replace('/v1/help/kept/', '')} ${c.token}`)).toEqual([
      'turns null',
      'botguard/challenge null',
      'botguard/verify null',
      'turns t1',
      'turns t1',
    ]);
  });

  it('earns another token when the held one is refused', async () => {
    const s = server({ guarded: true });
    await turn('renewed', s);
    s.revoke();
    await turn('renewed', s);
    expect(s.calls.at(-1)?.token).toBe('t2');
  });

  it('solves one challenge for calls made together', async () => {
    const s = server({ guarded: true });
    await Promise.all([turn('together', s), turn('together', s)]);
    expect(s.calls.filter((c) => c.path.endsWith('/challenge'))).toHaveLength(1);
  });

  it('gives up after one try when the solution is refused', async () => {
    const s = server({ guarded: true, verify: 422 });
    const err = await turn('refused', s).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HelpError);
    expect((err as HelpError).kind).toBe('rate_limited');
    expect(s.calls.filter((c) => c.path.endsWith('/turns'))).toHaveLength(1);
  });
});
