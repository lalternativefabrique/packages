interface Challenge {
  parameters: {
    algorithm: string;
    nonce: string;
    salt: string;
    cost: number;
    keyLength: number;
    keyPrefix: string;
  };
  signature: string;
}

const ALGORITHM = 'PBKDF2/SHA-256';
const BATCH = 32;
const SOLVE_TIMEOUT_MS = 60_000;
const TOKEN_MARGIN_MS = 5_000;

export const BOTGUARD_TOKEN_HEADER = 'Botguard-Token';

function bytesOf(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Finds the counter whose derived key starts with the challenge's prefix, as the base64 payload `verify` takes. */
export async function solveChallenge(challenge: Challenge, now: () => number = Date.now): Promise<string> {
  const p = challenge.parameters;
  if (p.algorithm !== ALGORITHM) throw new Error(`unsupported challenge ${p.algorithm}`);
  const nonce = bytesOf(p.nonce);
  const salt = bytesOf(p.salt);
  const derive = async (counter: number): Promise<string> => {
    const password = new Uint8Array(nonce.length + 4);
    password.set(nonce);
    new DataView(password.buffer).setUint32(nonce.length, counter);
    const key = await crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: p.cost },
      key,
      p.keyLength * 8,
    );
    return hexOf(new Uint8Array(bits));
  };
  const deadline = now() + SOLVE_TIMEOUT_MS;
  for (let from = 0; now() < deadline; from += BATCH) {
    const keys = await Promise.all(Array.from({ length: BATCH }, (_, i) => derive(from + i)));
    const found = keys.findIndex((k) => k.startsWith(p.keyPrefix));
    if (found >= 0) return btoa(JSON.stringify({ challenge, solution: { counter: from + found, derivedKey: keys[found] } }));
  }
  throw new Error('challenge not solved in time');
}

const held = new Map<string, { token: string; expiresAt: number }>();
const solving = new Map<string, Promise<string>>();

export function heldToken(base: string): string | null {
  const h = held.get(base);
  return h && h.expiresAt - Date.now() > TOKEN_MARGIN_MS ? h.token : null;
}

/** Solves the guard's challenge served under `base` and keeps the token until it ends; `refused` is never handed back. */
export async function earnToken(base: string, refused: string | null, doFetch: typeof fetch): Promise<string> {
  const other = heldToken(base);
  if (other && other !== refused) return other;
  let run = solving.get(base);
  if (!run) {
    run = solve(base, doFetch).finally(() => solving.delete(base));
    solving.set(base, run);
  }
  return run;
}

async function solve(base: string, doFetch: typeof fetch): Promise<string> {
  held.delete(base);
  const asked = await doFetch(`${base}/challenge`, { credentials: 'omit' });
  if (!asked.ok) throw new Error(`challenge HTTP ${asked.status}`);
  const altcha = await solveChallenge((await asked.json()) as Challenge);
  const res = await doFetch(`${base}/verify`, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ altcha }),
  });
  if (!res.ok) throw new Error(`verify HTTP ${res.status}`);
  const { token, expires_in } = (await res.json()) as { token?: unknown; expires_in?: unknown };
  if (typeof token !== 'string' || typeof expires_in !== 'number') throw new Error('verify answered no token');
  held.set(base, { token, expiresAt: Date.now() + expires_in * 1000 });
  return token;
}
