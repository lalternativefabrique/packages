const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Whether a browser says a page of another origin is writing with the
 * person's cookies. A caller that is not a browser (a native app, a server)
 * sends no Sec-Fetch-Site and passes, as does an origin listed in `trusted`.
 */
export function forgedWrite(
  request: Request,
  trusted: ReadonlyArray<string> = [],
): boolean {
  if (READS.has(request.method)) return false;
  const site = request.headers.get("sec-fetch-site");
  if (site === null || site === "same-origin" || site === "none") return false;
  const origin = request.headers.get("origin");
  return origin === null || !trusted.includes(origin);
}
