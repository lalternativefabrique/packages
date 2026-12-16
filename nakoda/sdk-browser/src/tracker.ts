export interface NakodaOptions {
  /** nakoda's origin; https://clients.kaiin.fr by default. */
  endpoint?: string;
  /** @deprecated nakoda knows the app by the page's domain; ignored. */
  site?: string;
}

/** Where the visit started, kept for the visit so a sign-up can say it. */
export interface VisitSource {
  landing: string;
  referrer: string;
}

export interface TrackerEnv {
  href: () => string;
  hostname: () => string;
  referrer: string;
  send: (url: string, body: string) => void;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  device?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

const DEFAULT_ENDPOINT = 'https://clients.kaiin.fr';
const SOURCE_KEY = 'nakoda.source';
const IGNORE_KEY = 'nakoda.ignore';
const IGNORE_PARAM = 'nakoda';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

export function isLocal(hostname: string): boolean {
  return LOCAL_HOSTS.includes(hostname) || hostname.endsWith('.localhost');
}

/**
 * Whether this browser asked not to be counted. Opening a page with
 * ?nakoda=ignore records the choice on the device, ?nakoda=count undoes it.
 */
export function isIgnored(href: string, device: TrackerEnv['device']): boolean {
  try {
    const asked = new URL(href).searchParams.get(IGNORE_PARAM);
    if (asked === 'ignore') device?.setItem(IGNORE_KEY, '1');
    if (asked === 'count') device?.removeItem(IGNORE_KEY);
    if (asked === 'ignore') return true;
    return device?.getItem(IGNORE_KEY) === '1';
  } catch {
    return false;
  }
}

export function readSource(storage: TrackerEnv['storage']): VisitSource | null {
  try {
    const raw = storage?.getItem(SOURCE_KEY);
    return raw ? (JSON.parse(raw) as VisitSource) : null;
  } catch {
    return null;
  }
}

/**
 * A tracker sends one page view per distinct URL. The first carries the
 * page's referrer; the next ones, the previous URL of the same site, which
 * nakoda reads as the same visit going on.
 */
export function createTracker(options: NakodaOptions = {}, env: TrackerEnv) {
  const endpoint = (options.endpoint ?? DEFAULT_ENDPOINT).replace(/\/$/, '') + '/v1/hit';
  let previous: string | null = null;

  if (!readSource(env.storage)) {
    try {
      env.storage?.setItem(SOURCE_KEY, JSON.stringify({ landing: env.href(), referrer: env.referrer }));
    } catch {
      // A browser that refuses storage still counts its page views.
    }
  }

  return {
    pageview(): void {
      const href = env.href();
      if (href === previous || isLocal(env.hostname()) || isIgnored(href, env.device)) return;
      const referrer = previous ?? env.referrer;
      previous = href;
      env.send(endpoint, JSON.stringify({ u: href, r: referrer }));
    },
  };
}
