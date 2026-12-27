import type { LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { DEFAULT_USER_AGENT, isLoopbackHostname } from './config.ts';
import type { RedirectHop, TimingBreakdown } from './report.ts';
import {
  createGuardedLookup,
  type GuardOptions,
  nodeResolver,
  type Resolver,
  validateAndResolve,
} from './ssrf/guard.ts';
import { validateUrl } from './ssrf/hostname.ts';

/**
 * Polite, SSRF-guarded fetcher. Owns: per-host rate limiting, per-request and per-run
 * timeouts, size caps, transport-agnostic Content-Encoding decoding (gzip/x-gzip/deflate/br)
 * plus the separate `.gz`-file sitemap handling, the <=10-physical-requests-per-run budget
 * (every redirect hop and every host counts), manual redirects (<=5, every hop re-validated),
 * kind-specific Accept headers, and staged connection timing (dns/tcp/tls/server TTFB/total).
 * Transport and clock are injectable.
 */

/** Sent on every request so servers may compress; the fetcher decodes the response. */
export const ACCEPT_ENCODING = 'gzip, br';
export const ACCEPT_LANGUAGE = 'en-US,en;q=0.9';

export type FetchKind = 'html' | 'robots' | 'ads' | 'sitemap' | 'llms';

export const ACCEPT_BY_KIND: Readonly<Record<FetchKind, string>> = Object.freeze({
  html: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  robots: 'text/plain,*/*;q=0.8',
  ads: 'text/plain,*/*;q=0.8',
  llms: 'text/plain,*/*;q=0.8',
  sitemap: 'application/xml,text/xml,*/*;q=0.8',
});

const SIZE_CAPS: Record<FetchKind, number> = {
  html: 2 * 1024 * 1024,
  robots: 512 * 1024,
  ads: 512 * 1024,
  llms: 512 * 1024,
  sitemap: 1024 * 1024,
};

const MAX_REDIRECTS = 5;
const DEFAULT_MAX_REQUESTS = 10;
const PER_REQUEST_TIMEOUT_MS = 10_000;
const PER_RUN_TIMEOUT_MS = 30_000;
const MIN_HOST_INTERVAL_MS = 1000;
const LOOPBACK_HOST_INTERVAL_MS = 25;

/** Build the request headers for a fetch kind (all lowercase keys). */
export function buildRequestHeaders(
  kind: FetchKind,
  userAgent: string = DEFAULT_USER_AGENT,
): Record<string, string> {
  return {
    'user-agent': userAgent,
    accept: ACCEPT_BY_KIND[kind],
    'accept-language': ACCEPT_LANGUAGE,
    'accept-encoding': ACCEPT_ENCODING,
  };
}

/** A single wire response, already length-capped by the transport. */
export type RawResponse = {
  /** Request dispatch to first response headers (legacy single number). */
  ttfbMs?: number;
  /** Staged timing, when the transport can measure it. */
  timing?: TimingBreakdown;
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  /** The transport hit the byte cap and stopped reading. */
  truncated: boolean;
};

export type TransportOptions = {
  userAgent: string;
  maxBytes: number;
  timeoutMs: number;
  /** Full request headers (user-agent, accept, accept-language, accept-encoding). */
  headers: Record<string, string>;
};

export type Transport = (url: URL, opts: TransportOptions) => Promise<RawResponse>;

export type FetchOptions = {
  kind: FetchKind;
  /** Decompress a `.gz` body (sitemaps). */
  gzip?: boolean;
  /**
   * Return the FIRST response without following redirects (http/www probes). A 3xx surfaces as
   * `status` + `redirectLocation`; a 2xx surfaces normally. Still SSRF-validated before the request.
   */
  firstHopOnly?: boolean;
};

export type FetchFailureCode =
  | 'budget'
  | 'ssrf'
  | 'dns'
  | 'timeout'
  | 'redirect-loop'
  | 'too-many-redirects'
  | 'bad-redirect'
  | 'transport'
  | 'content-type'
  | 'decode'
  | 'deadline';

export type FetchResult =
  | {
      ok: true;
      status: number;
      finalUrl: string;
      redirectChain: string[];
      redirectHops?: RedirectHop[];
      headers: Record<string, string>;
      text: string;
      bytes: number;
      ttfbMs?: number;
      timing?: TimingBreakdown;
      truncated: boolean;
      /** For firstHopOnly: the raw Location header of a first-hop 3xx (else undefined). */
      redirectLocation?: string;
    }
  | { ok: false; code: FetchFailureCode; reason: string; status?: number };

export type FetcherDeps = {
  resolver?: Resolver;
  transport?: Transport;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  userAgent?: string;
  /** Per-run physical request budget (default 10). Counts every redirect hop and every host. */
  maxRequests?: number;
  /** Explicit opt-in for loopback-only local checking. Defaults to false. */
  allowLocal?: boolean;
};

const ALLOWED_CONTENT_TYPES = [
  'text/html',
  'application/xhtml',
  'text/plain',
  'text/xml',
  'application/xml',
  'application/rss',
  'application/atom',
  'application/gzip',
  'application/x-gzip',
  'text/',
];

function contentTypeAllowed(ct: string | undefined): boolean {
  if (!ct) return true; // be lenient; many servers omit it for text
  const lower = ct.toLowerCase();
  return ALLOWED_CONTENT_TYPES.some((t) => lower.includes(t));
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

type DecodeResult =
  | { ok: true; body: Buffer; truncated: boolean }
  | { ok: false; code: FetchFailureCode; reason: string };

/**
 * Transport-agnostic body decoding. Honours the `content-encoding` header
 * (gzip/x-gzip/deflate/br) and the separate `.gz`-file convention for sitemaps (`opts.gzip` or a
 * `.gz` path). Size caps apply to the DECODED bytes via zlib's `maxOutputLength`, so a
 * decompression bomb is refused with a clear reason instead of crashing or exhausting memory.
 */
function decodeBody(
  raw: RawResponse,
  pathname: string,
  maxBytes: number,
  gzipHint: boolean,
): DecodeResult {
  const encRaw = (raw.headers['content-encoding'] ?? '').toLowerCase().trim();
  const encodings = encRaw
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  if (encodings.length > 1) {
    return {
      ok: false,
      code: 'decode',
      reason: `multiple content-encodings not supported: ${encRaw}`,
    };
  }
  const enc = encodings[0] ?? '';
  const isGzFile = gzipHint || pathname.endsWith('.gz');

  const tooLarge = (err: unknown): boolean =>
    err instanceof RangeError || (err as { code?: string })?.code === 'ERR_BUFFER_TOO_LARGE';

  if (enc === '' && isGzFile && raw.body.length > 0) {
    try {
      const body = gunzipSync(raw.body, { maxOutputLength: maxBytes });
      return { ok: true, body, truncated: raw.truncated };
    } catch (err) {
      if (tooLarge(err))
        return { ok: false, code: 'decode', reason: 'gzip body too large (decompression cap)' };
      return { ok: true, body: raw.body, truncated: raw.truncated };
    }
  }

  if (enc === '' || enc === 'identity') {
    return { ok: true, body: raw.body, truncated: raw.truncated };
  }

  try {
    let body: Buffer;
    if (enc === 'gzip' || enc === 'x-gzip') {
      body = gunzipSync(raw.body, { maxOutputLength: maxBytes });
    } else if (enc === 'deflate') {
      body = inflateSync(raw.body, { maxOutputLength: maxBytes });
    } else if (enc === 'br') {
      body = brotliDecompressSync(raw.body, { maxOutputLength: maxBytes });
    } else {
      return { ok: false, code: 'decode', reason: `unsupported content-encoding: ${enc}` };
    }
    return { ok: true, body, truncated: raw.truncated };
  } catch (err) {
    if (tooLarge(err)) {
      return {
        ok: false,
        code: 'decode',
        reason: `${enc} body too large (decompression cap ${maxBytes} bytes)`,
      };
    }
    return { ok: false, code: 'decode', reason: `could not decode content-encoding ${enc}` };
  }
}

function ms(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value);
}

/**
 * Normalize transport timing. When staged fields are not supplied, `ttfbMs` is used as the
 * server TTFB fallback. Returns undefined when no timing is available at all.
 */
export function normalizeTiming(
  raw: Pick<RawResponse, 'ttfbMs' | 'timing'>,
): TimingBreakdown | undefined {
  const t = raw.timing ?? {};
  const dnsMs = ms(t.dnsMs);
  const tcpMs = ms(t.tcpMs);
  const tlsMs = ms(t.tlsMs);
  const explicitServer = ms(t.serverTtfbMs);
  const explicitTotal = ms(t.totalTtfbMs);
  const legacy = ms(raw.ttfbMs);

  let serverTtfbMs = explicitServer;
  if (serverTtfbMs === undefined) {
    if (legacy !== undefined) serverTtfbMs = legacy;
    else if (explicitTotal !== undefined) {
      serverTtfbMs = Math.max(0, explicitTotal - (dnsMs ?? 0) - (tcpMs ?? 0) - (tlsMs ?? 0));
    }
  }
  const totalTtfbMs =
    explicitTotal ??
    (serverTtfbMs !== undefined
      ? serverTtfbMs + (dnsMs ?? 0) + (tcpMs ?? 0) + (tlsMs ?? 0)
      : undefined);

  if (
    dnsMs === undefined &&
    tcpMs === undefined &&
    tlsMs === undefined &&
    serverTtfbMs === undefined &&
    totalTtfbMs === undefined
  ) {
    return undefined;
  }
  const timing: TimingBreakdown = {};
  if (dnsMs !== undefined) timing.dnsMs = dnsMs;
  if (tcpMs !== undefined) timing.tcpMs = tcpMs;
  if (tlsMs !== undefined) timing.tlsMs = tlsMs;
  if (serverTtfbMs !== undefined) timing.serverTtfbMs = serverTtfbMs;
  if (totalTtfbMs !== undefined) timing.totalTtfbMs = totalTtfbMs;
  return timing;
}

export type Fetcher = {
  /** Fetch a URL, following manual redirects. Every physical request counts against the run budget. */
  fetch(url: string, opts: FetchOptions): Promise<FetchResult>;
  /** Total physical wire requests made this run. */
  requestCount(): number;
  /** Physical requests still allowed this run (budget − requestCount, never below 0). */
  remaining(): number;
  close(): Promise<void>;
};

export function createFetcher(deps: FetcherDeps = {}): Fetcher {
  const resolver = deps.resolver ?? nodeResolver;
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const userAgent = deps.userAgent ?? DEFAULT_USER_AGENT;
  const maxRequests = deps.maxRequests ?? DEFAULT_MAX_REQUESTS;
  const guardOpts: GuardOptions = { allowLocal: deps.allowLocal === true };

  const transport: Transport = deps.transport ?? makeNodeTransport(resolver, guardOpts);

  const lastHostFetch = new Map<string, number>();
  let totalRequests = 0;
  const runDeadline = now() + PER_RUN_TIMEOUT_MS;

  const remaining = (): number => Math.max(0, maxRequests - totalRequests);
  const remainingRunMs = (): number => Math.max(0, runDeadline - now());

  function hostKey(url: URL): string {
    return `${url.hostname}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`;
  }

  async function politeWait(url: URL): Promise<boolean> {
    const key = hostKey(url);
    const interval = isLoopbackHostname(url.hostname)
      ? LOOPBACK_HOST_INTERVAL_MS
      : MIN_HOST_INTERVAL_MS;
    const last = lastHostFetch.get(key);
    if (last !== undefined) {
      const elapsed = now() - last;
      if (elapsed < interval) {
        const waitMs = interval - elapsed;
        if (waitMs >= remainingRunMs()) return false;
        await sleep(waitMs);
      }
    }
    lastHostFetch.set(key, now());
    return true;
  }

  /** Race a resolver/other promise against the remaining run budget. */
  async function withRunDeadline<T>(promise: Promise<T>): Promise<T | 'deadline'> {
    const timeLeft = remainingRunMs();
    if (timeLeft <= 0) return 'deadline';
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'deadline'>((resolve) => {
      timer = setTimeout(() => resolve('deadline'), timeLeft);
    });
    try {
      return await Promise.race([promise, timeout]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  function classifySsrf(reason: string): FetchFailureCode {
    if (/did not resolve to any address|not found|enotfound|enodata|getaddrinfo/i.test(reason)) {
      return 'dns';
    }
    if (/DNS resolution failed/i.test(reason)) return 'dns';
    return 'ssrf';
  }

  async function fetch(input: string, opts: FetchOptions): Promise<FetchResult> {
    const first = validateUrl(input, { allowLocal: guardOpts.allowLocal });
    if (!first.ok)
      return { ok: false, code: classifySsrf(first.reason), reason: `SSRF: ${first.reason}` };

    const initialIsLoopback = isLoopbackHostname(first.url.hostname);
    const initialOrigin = first.url.origin;
    const hopGuardOpts: GuardOptions = {
      ...guardOpts,
      allowLocal: guardOpts.allowLocal && initialIsLoopback,
    };

    const maxBytes = SIZE_CAPS[opts.kind];
    const headers = buildRequestHeaders(opts.kind, userAgent);
    const seen = new Set<string>();
    let current = first.url;
    const redirectChain: string[] = [current.toString()];
    const redirectHops: RedirectHop[] = [];
    let redirectsMade = 0;
    let lastRedirectStatus: number | undefined;

    const stripUrl = (u: URL): string => `${u.origin}${u.pathname}`;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (remainingRunMs() <= 0) {
        return { ok: false, code: 'deadline', reason: 'per-run time budget exceeded' };
      }
      const key = current.toString();
      if (seen.has(key))
        return { ok: false, code: 'redirect-loop', reason: 'redirect loop detected' };
      seen.add(key);

      // Re-validate and resolve every hop (connect-time pinning also guards, belt and braces).
      const resolved = await withRunDeadline(
        validateAndResolve(current.toString(), resolver, hopGuardOpts),
      );
      if (resolved === 'deadline') {
        return { ok: false, code: 'deadline', reason: 'per-run time budget exceeded during DNS' };
      }
      if (!resolved.ok)
        return {
          ok: false,
          code: classifySsrf(resolved.reason),
          reason: `SSRF: ${resolved.reason}`,
        };

      // Budget check IMMEDIATELY before the transport call: request maxRequests+1 is impossible.
      if (totalRequests >= maxRequests) {
        if (redirectsMade > 0) {
          return {
            ok: false,
            code: 'budget',
            reason: `request budget reached after ${redirectsMade} redirect(s)`,
            status: lastRedirectStatus,
          };
        }
        return {
          ok: false,
          code: 'budget',
          reason: `per-run request budget reached (limit ${maxRequests})`,
        };
      }

      if (!(await politeWait(current))) {
        return { ok: false, code: 'deadline', reason: 'per-run time budget exceeded while pacing' };
      }
      const requestTimeoutMs = Math.min(PER_REQUEST_TIMEOUT_MS, remainingRunMs());
      if (requestTimeoutMs <= 0) {
        return { ok: false, code: 'deadline', reason: 'per-run time budget exceeded' };
      }
      totalRequests++;

      let raw: RawResponse;
      try {
        raw = await transport(current, {
          userAgent,
          maxBytes,
          timeoutMs: requestTimeoutMs,
          headers,
        });
      } catch (err) {
        const message = (err as Error).message;
        const code: FetchFailureCode = /abort|timeout/i.test(message) ? 'timeout' : 'transport';
        return { ok: false, code, reason: `request failed: ${message}` };
      }

      const timing = normalizeTiming(raw);

      if (raw.status >= 300 && raw.status < 400 && raw.headers.location) {
        if (opts.firstHopOnly) {
          let resolvedLocation: string | undefined;
          let protocolDowngrade = false;
          try {
            const nextPreview = new URL(raw.headers.location, current);
            resolvedLocation = stripUrl(nextPreview);
            protocolDowngrade = current.protocol === 'https:' && nextPreview.protocol === 'http:';
          } catch {
            /* keep resolvedLocation undefined for malformed Location */
          }
          const firstHop: RedirectHop = {
            url: stripUrl(current),
            status: raw.status,
            ...(resolvedLocation !== undefined ? { location: resolvedLocation } : {}),
            temporary: raw.status !== 301 && raw.status !== 308,
            ...(protocolDowngrade ? { protocolDowngrade: true } : {}),
          };
          return {
            ok: true,
            status: raw.status,
            finalUrl: current.toString(),
            redirectChain,
            redirectHops: [firstHop],
            headers: raw.headers,
            text: '',
            bytes: 0,
            truncated: false,
            redirectLocation: raw.headers.location,
            ...(timing === undefined ? {} : { timing }),
            ...(timing?.totalTtfbMs === undefined ? {} : { ttfbMs: timing.totalTtfbMs }),
          };
        }
        if (hop === MAX_REDIRECTS)
          return {
            ok: false,
            code: 'too-many-redirects',
            reason: `too many redirects (> ${MAX_REDIRECTS})`,
            status: raw.status,
          };
        let next: URL;
        try {
          next = new URL(raw.headers.location, current);
        } catch {
          return { ok: false, code: 'bad-redirect', reason: 'invalid redirect Location' };
        }
        const nextValid = validateUrl(next.toString(), { allowLocal: hopGuardOpts.allowLocal });
        if (!nextValid.ok)
          return {
            ok: false,
            code: classifySsrf(nextValid.reason),
            reason: `SSRF: redirect target rejected: ${nextValid.reason}`,
          };
        if (guardOpts.allowLocal && initialIsLoopback && nextValid.url.origin !== initialOrigin) {
          return {
            ok: false,
            code: 'ssrf',
            reason: 'SSRF: cross-origin redirect out of local scope rejected',
          };
        }
        const protocolDowngrade =
          current.protocol === 'https:' && nextValid.url.protocol === 'http:';
        redirectHops.push({
          url: stripUrl(current),
          status: raw.status,
          location: stripUrl(nextValid.url),
          temporary: raw.status !== 301 && raw.status !== 308,
          ...(protocolDowngrade ? { protocolDowngrade: true } : {}),
        });
        current = nextValid.url;
        redirectChain.push(current.toString());
        redirectsMade++;
        lastRedirectStatus = raw.status;
        continue;
      }

      const ct = raw.headers['content-type'];
      if (!opts.gzip && !contentTypeAllowed(ct)) {
        return {
          ok: false,
          code: 'content-type',
          reason: `unexpected content type: ${ct ?? '(none)'}`,
          status: raw.status,
        };
      }

      const decoded = decodeBody(raw, current.pathname, maxBytes, opts.gzip ?? false);
      if (!decoded.ok) {
        return { ok: false, code: decoded.code, reason: decoded.reason, status: raw.status };
      }
      const bodyBuf = decoded.body;
      const truncated = raw.truncated || decoded.truncated || bodyBuf.length >= maxBytes;

      return {
        ok: true,
        status: raw.status,
        finalUrl: current.toString(),
        redirectChain,
        ...(redirectHops.length > 0 ? { redirectHops } : {}),
        headers: raw.headers,
        text: bodyBuf.toString('utf8'),
        bytes: bodyBuf.length,
        truncated,
        ...(timing === undefined ? {} : { timing }),
        ...(timing?.totalTtfbMs === undefined
          ? timing?.serverTtfbMs === undefined
            ? {}
            : { ttfbMs: timing.serverTtfbMs }
          : { ttfbMs: timing.totalTtfbMs }),
      };
    }
    return {
      ok: false,
      code: 'too-many-redirects',
      reason: `too many redirects (> ${MAX_REDIRECTS})`,
      status: lastRedirectStatus,
    };
  }

  async function close(): Promise<void> {
    // Node's one-shot agents close their sockets after each response; nothing to drain.
  }

  return { fetch, requestCount: () => totalRequests, remaining, close };
}

function headersFromIncoming(res: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(res.headers)) {
    if (v === undefined) continue;
    headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return headers;
}

/**
 * Production transport over node:http/https with a guarded lookup (connect-time pinning) and
 * staged socket timing: DNS (`lookup`), TCP (`connect`), TLS (`secureConnect`), server TTFB
 * (response headers after handshake) and total TTFB (dispatch to response headers).
 */
function makeNodeTransport(resolver: Resolver, guardOpts: GuardOptions): Transport {
  return (url, opts) =>
    new Promise<RawResponse>((resolve, reject) => {
      const started = performance.now();
      const isHttps = url.protocol === 'https:';
      let dnsDoneAt: number | null = null;
      let connectDoneAt: number | null = null;
      let tlsDoneAt: number | null = null;
      let settled = false;
      let resRef: IncomingMessage | null = null;
      let deadlineTimer: NodeJS.Timeout | undefined;

      const clearDeadline = (): void => {
        if (deadlineTimer !== undefined) {
          clearTimeout(deadlineTimer);
          deadlineTimer = undefined;
        }
      };

      const fail = (err: Error): void => {
        if (settled) return;
        settled = true;
        clearDeadline();
        reject(err);
      };

      const guardedLookup = createGuardedLookup(resolver, guardOpts);
      const lookup = ((
        hostname: string,
        options: { all?: boolean } | number | undefined,
        callback: (err: Error | null, address: string | LookupAddress[], family?: number) => void,
      ) => {
        const wantsAll = typeof options === 'object' && options !== null && options.all === true;
        guardedLookup(hostname, options, (err, address, family) => {
          if (!err) dnsDoneAt = performance.now();
          if (wantsAll) {
            callback(err, Array.isArray(address) ? address : []);
            return;
          }
          callback(err, typeof address === 'string' ? address : '', family ?? 0);
        });
      }) as unknown as LookupFunction;

      const onResponse = (res: IncomingMessage): void => {
        resRef = res;
        const responseAt = performance.now();
        const dnsMs = dnsDoneAt === null ? 0 : Math.max(0, Math.round(dnsDoneAt - started));
        const tcpMs =
          connectDoneAt === null
            ? 0
            : Math.max(0, Math.round(connectDoneAt - (dnsDoneAt ?? started)));
        const tlsMs =
          isHttps && tlsDoneAt !== null
            ? Math.max(0, Math.round(tlsDoneAt - (connectDoneAt ?? dnsDoneAt ?? started)))
            : 0;
        const totalTtfbMs = Math.max(0, Math.round(responseAt - started));
        const serverTtfbMs = Math.max(0, totalTtfbMs - dnsMs - tcpMs - tlsMs);
        const timing: TimingBreakdown = {
          dnsMs,
          tcpMs,
          tlsMs,
          serverTtfbMs,
          totalTtfbMs,
        };
        const headers = headersFromIncoming(res);
        const status = res.statusCode ?? 0;
        const chunks: Buffer[] = [];
        let total = 0;
        let truncated = false;

        const finish = (): void => {
          if (settled) return;
          settled = true;
          clearDeadline();
          resolve({
            status,
            headers,
            body: Buffer.concat(chunks),
            truncated,
            ttfbMs: totalTtfbMs,
            timing,
          });
        };

        res.on('data', (chunk: Buffer) => {
          if (settled) return;
          if (total + chunk.length > opts.maxBytes) {
            chunks.push(chunk.subarray(0, opts.maxBytes - total));
            total = opts.maxBytes;
            truncated = true;
            res.destroy();
            finish();
            return;
          }
          chunks.push(chunk);
          total += chunk.length;
        });
        res.on('end', finish);
        res.on('error', fail);
      };

      const requestOptions = {
        method: 'GET' as const,
        headers: opts.headers,
        lookup,
        agent: false,
      };
      const req = isHttps
        ? httpsRequest(url, requestOptions, onResponse)
        : httpRequest(url, requestOptions, onResponse);

      req.on('socket', (socket) => {
        if (!socket.connecting) return;
        socket.once('connect', () => {
          connectDoneAt = performance.now();
        });
        if (isHttps) {
          socket.once('secureConnect', () => {
            tlsDoneAt = performance.now();
          });
        }
      });

      const onTimeout = (): void => {
        const err = new Error('request timeout');
        fail(err);
        req.destroy(err);
        resRef?.destroy(err);
      };

      deadlineTimer = setTimeout(onTimeout, opts.timeoutMs);
      req.setTimeout(opts.timeoutMs, onTimeout);
      req.on('error', fail);
      req.end();
    });
}
