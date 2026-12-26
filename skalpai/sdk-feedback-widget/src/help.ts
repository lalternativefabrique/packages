import { BOTGUARD_TOKEN_HEADER, earnToken, heldToken } from './botguard.js';

export const DEFAULT_HELP_ENDPOINT = 'https://clients.kaiin.fr';
export const DEFAULT_CHAT_ENDPOINT = 'https://chat.messag.eco';

export type HelpErrorKind = 'rate_limited' | 'unavailable' | 'unauthorized' | 'server' | 'network';

export class HelpError extends Error {
  constructor(
    readonly kind: HelpErrorKind,
    readonly status?: number,
  ) {
    super(status ? `help ${kind} (HTTP ${status})` : `help ${kind}`);
    this.name = 'HelpError';
  }
}

export interface HelpConfig {
  endpoint: string;
  app: string;
  fetch?: typeof fetch;
}

export interface HelpTurnRequest {
  conversation_id?: string;
  visitor_id: string;
  message: string;
}

export interface HelpTurnResponse {
  conversation_id: string;
  reply: string;
}

export interface HelpEscalateRequest {
  conversation_id: string;
  visitor_id: string;
  reason: string;
}

export interface HelpEscalateResponse {
  room: string;
  uri: string;
}

export interface HelpMessage {
  role: 'user' | 'assistant' | 'support';
  text: string;
  who?: string;
}

export function helpUrl(cfg: HelpConfig, action: 'turns' | 'escalate' | 'botguard'): string {
  const base = (cfg.endpoint || DEFAULT_HELP_ENDPOINT).replace(/\/+$/, '');
  return `${base}/v1/help/${encodeURIComponent(cfg.app)}/${action}`;
}

export function errorKindForStatus(status: number): HelpErrorKind {
  if (status === 429 || status === 428) return 'rate_limited';
  if (status === 409) return 'unavailable';
  if (status === 401 || status === 403) return 'unauthorized';
  return 'server';
}

async function postJson<T>(
  cfg: HelpConfig,
  action: 'turns' | 'escalate',
  body: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const doFetch = cfg.fetch ?? fetch;
  const guard = helpUrl(cfg, 'botguard');
  const send = async (token: string | null): Promise<Response> => {
    try {
      return await doFetch(helpUrl(cfg, action), {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json', ...headers, ...(token ? { [BOTGUARD_TOKEN_HEADER]: token } : {}) },
        body: JSON.stringify(body),
      });
    } catch {
      throw new HelpError('network');
    }
  };
  const token = heldToken(guard);
  let res = await send(token);
  if (res.status === 428) {
    const earned = await earnToken(guard, token, doFetch).catch(() => null);
    if (earned) res = await send(earned);
  }
  if (!res.ok) throw new HelpError(errorKindForStatus(res.status), res.status);
  try {
    return (await res.json()) as T;
  } catch {
    throw new HelpError('server', res.status);
  }
}

export async function sendHelpTurn(cfg: HelpConfig, req: HelpTurnRequest): Promise<HelpTurnResponse> {
  const res = await postJson<HelpTurnResponse>(cfg, 'turns', req);
  if (typeof res?.conversation_id !== 'string' || typeof res.reply !== 'string') throw new HelpError('server');
  return res;
}

export async function escalateHelp(
  cfg: HelpConfig,
  token: string,
  req: HelpEscalateRequest,
): Promise<HelpEscalateResponse> {
  const res = await postJson<HelpEscalateResponse>(cfg, 'escalate', req, {
    Authorization: `Bearer ${token}`,
  });
  if (typeof res?.room !== 'string' || typeof res.uri !== 'string') throw new HelpError('server');
  return res;
}

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const memoryStore = new Map<string, string>();

function storageRead(store: () => KeyValueStore, key: string): string | null {
  try {
    const v = store().getItem(key);
    if (v !== null) return v;
  } catch {
    // storage blocked (private mode, sandboxed iframe): use the in-memory copy
  }
  return memoryStore.get(key) ?? null;
}

function storageWrite(store: () => KeyValueStore, key: string, value: string | null): void {
  if (value === null) memoryStore.delete(key);
  else memoryStore.set(key, value);
  try {
    if (value === null) store().removeItem(key);
    else store().setItem(key, value);
  } catch {
    // storage blocked: the in-memory copy lasts for this page
  }
}

const local = (): KeyValueStore => localStorage;
const session = (): KeyValueStore => sessionStorage;

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function visitorId(app: string, store: () => KeyValueStore = local): string {
  const key = `skalpai-help:visitor:${app}`;
  const existing = storageRead(store, key);
  if (existing) return existing;
  const id = randomId();
  storageWrite(store, key, id);
  return id;
}

export interface HelpThread {
  conversationId: string | null;
  messages: HelpMessage[];
  room?: string;
  lastSeq?: number;
}

export function loadThread(app: string, store: () => KeyValueStore = session): HelpThread {
  const raw = storageRead(store, `skalpai-help:thread:${app}`);
  if (!raw) return { conversationId: null, messages: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<HelpThread>;
    const messages = Array.isArray(parsed.messages)
      ? parsed.messages.filter(
          (m): m is HelpMessage =>
            !!m && (m.role === 'user' || m.role === 'assistant' || m.role === 'support') && typeof m.text === 'string',
        )
      : [];
    return {
      conversationId: typeof parsed.conversationId === 'string' ? parsed.conversationId : null,
      messages,
      ...(typeof parsed.room === 'string' ? { room: parsed.room, lastSeq: typeof parsed.lastSeq === 'number' ? parsed.lastSeq : 0 } : {}),
    };
  } catch {
    return { conversationId: null, messages: [] };
  }
}

export function saveThread(app: string, thread: HelpThread, store: () => KeyValueStore = session): void {
  storageWrite(store, `skalpai-help:thread:${app}`, JSON.stringify(thread));
}

export interface ChatConfig {
  endpoint: string;
  fetch?: typeof fetch;
}

export interface RoomPost {
  seq: number;
  sender_sub: string;
  sender_handle: string;
  body: string;
  author: string;
  imported: boolean;
  status: string;
}

function roomPostsUrl(cfg: ChatConfig, room: string): string {
  const base = (cfg.endpoint || DEFAULT_CHAT_ENDPOINT).replace(/\/+$/, '');
  return `${base}/v1/rooms/${encodeURIComponent(room)}/posts`;
}

async function chatCall(cfg: ChatConfig, url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const doFetch = cfg.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, {
      ...init,
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new HelpError('network');
  }
  if (!res.ok) throw new HelpError(errorKindForStatus(res.status), res.status);
  return res;
}

export async function listRoomPosts(cfg: ChatConfig, token: string, room: string): Promise<RoomPost[]> {
  const res = await chatCall(cfg, `${roomPostsUrl(cfg, room)}?limit=100`, token);
  let rows: unknown;
  try {
    rows = await res.json();
  } catch {
    throw new HelpError('server', res.status);
  }
  if (!Array.isArray(rows)) throw new HelpError('server', res.status);
  return (rows as RoomPost[]).filter((p) => typeof p?.seq === 'number').sort((a, b) => a.seq - b.seq);
}

export async function postToRoom(cfg: ChatConfig, token: string, room: string, body: string): Promise<void> {
  await chatCall(cfg, roomPostsUrl(cfg, room), token, { method: 'POST', body: JSON.stringify({ body }) });
}

function claimsOf(token: string): { sub?: unknown; exp?: unknown } {
  try {
    const part = token.split('.')[1] ?? '';
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(json) as { sub?: unknown; exp?: unknown };
  } catch {
    return {};
  }
}

export function subjectOf(token: string): string {
  const sub = claimsOf(token).sub;
  return typeof sub === 'string' ? sub : '';
}

/** The token's end in epoch milliseconds, 0 when it carries no `exp`. */
export function expiryOf(token: string): number {
  const exp = claimsOf(token).exp;
  return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : 0;
}

const TOKEN_REFRESH_MARGIN_MS = 60_000;

/**
 * Keeps the host's help token between calls: the widget polls a room every
 * few seconds, and a host's `getHelpToken` may cost a token exchange. The
 * host is asked again when there is no token, when it ends within a minute,
 * or after nakoda or messag refused it (once per call, never in a loop). A
 * token without a readable `exp` is not kept.
 */
export class HelpTokenSource {
  private held: { token: string; expiresAt: number } | null = null;
  private asking: Promise<string | null> | null = null;
  private readonly ask: () => Promise<string | null>;
  private readonly now: () => number;

  constructor(ask: () => Promise<string | null>, now: () => number = Date.now) {
    this.ask = ask;
    this.now = now;
  }

  async token(): Promise<string | null> {
    if (this.held && this.held.expiresAt - this.now() > TOKEN_REFRESH_MARGIN_MS) return this.held.token;
    this.asking ??= this.fetchToken().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }

  /** Runs `run` with the token; an `unauthorized` answer asks the host for a new one and runs it once more. */
  async call<T>(run: (token: string) => Promise<T>): Promise<T> {
    const token = await this.token();
    if (!token) throw new HelpError('unauthorized');
    try {
      return await run(token);
    } catch (err) {
      if (!(err instanceof HelpError) || err.kind !== 'unauthorized') throw err;
      this.held = null;
      const fresh = await this.token();
      if (!fresh) throw err;
      return run(fresh);
    }
  }

  private async fetchToken(): Promise<string | null> {
    this.held = null;
    let token: string | null;
    try {
      token = await this.ask();
    } catch {
      return null;
    }
    if (!token) return null;
    const expiresAt = expiryOf(token);
    if (expiresAt) this.held = { token, expiresAt };
    return token;
  }
}

export function supportReplies(posts: RoomPost[], mySub: string, afterSeq: number): { messages: HelpMessage[]; lastSeq: number } {
  let lastSeq = afterSeq;
  const messages: HelpMessage[] = [];
  for (const p of posts) {
    if (p.seq <= afterSeq) continue;
    lastSeq = Math.max(lastSeq, p.seq);
    if (p.imported || p.status !== 'published' || (mySub && p.sender_sub === mySub)) continue;
    messages.push({ role: 'support', text: p.body, who: p.sender_handle });
  }
  return { messages, lastSeq };
}

export type TextSegment = { text: string } | { text: string; href: string };

const URL_RE = /https?:\/\/[^\s<>"']+/g;
const TRAILING_PUNCT_RE = /[.,;:!?)\]}]+$/;

export function linkify(text: string): TextSegment[] {
  const out: TextSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    const url = m[0].replace(TRAILING_PUNCT_RE, '');
    if (start > last) out.push({ text: text.slice(last, start) });
    let safe = false;
    try {
      const proto = new URL(url).protocol;
      safe = proto === 'http:' || proto === 'https:';
    } catch {
      safe = false;
    }
    out.push(safe ? { text: url, href: url } : { text: url });
    last = start + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
