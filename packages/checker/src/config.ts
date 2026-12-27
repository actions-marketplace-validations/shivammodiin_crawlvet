/**
 * Checker identity and target parsing. Pure over strings; no environment reads.
 */

export const DEFAULT_USER_AGENT = 'CrawlVet-check/1.0';

const LOCAL_TLDS = ['.local', '.internal', '.lan', '.home.arpa'];

function hasUnsafeContactUrlChars(value: string): boolean {
  if (/%0[ad]/i.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
    const ch = value[i] ?? '';
    if (ch === '(' || ch === ')' || /\s/.test(ch)) return true;
  }
  return false;
}

/**
 * A valid public contact URL is an absolute `https:` URL with a dotted, non-local
 * hostname, no credentials, no query or fragment, no control/whitespace/parenthesis
 * characters or percent-encoded CR/LF, and default/443 port only. Used to append
 * ` (+url)` to the user agent when a caller supplies a contact URL.
 */
export function isValidPublicContactUrl(value: string): boolean {
  if (typeof value !== 'string' || value === '') return false;
  if (hasUnsafeContactUrlChars(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.port !== '' && url.port !== '443') return false;
  if (url.username !== '' || url.password !== '') return false;
  if (url.search !== '' || url.hash !== '') return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '') return false;
  // Reject IP literals (v4/v6) and bracketed hosts.
  if (host.includes(':') || /^[0-9.]+$/.test(host)) return false;
  // Must be a dotted, multi-label public name.
  if (!host.includes('.')) return false;
  if (host === 'localhost' || LOCAL_TLDS.some((tld) => host.endsWith(tld))) return false;
  return true;
}

/** `CrawlVet-check/1.0`, optionally suffixed with ` (+<contactUrl>)` when valid. */
export function buildUserAgent(contactUrl?: string): string {
  if (contactUrl !== undefined && isValidPublicContactUrl(contactUrl)) {
    const url = new URL(contactUrl);
    return `${DEFAULT_USER_AGENT} (+${url.href.replace(/\/$/, '')})`;
  }
  return DEFAULT_USER_AGENT;
}

/** Normalize a domain or URL to a bare lowercase host, dropping scheme, `www.`, path and slash. */
export function normalizeHost(input: string): string {
  let value = input.trim().toLowerCase();
  if (value === '') return '';
  if (!value.includes('://')) value = `https://${value}`;
  try {
    return new URL(value).hostname.replace(/^www\./, '');
  } catch {
    return input
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/\/.*$/, '');
  }
}

/**
 * The host we actually fetch: lower-cased, trailing dot removed, but `www.` kept so
 * canonicalization stays neutral about which form is canonical.
 */
export function inputHost(input: string): string {
  let value = input.trim().toLowerCase().replace(/\.$/, '');
  if (value === '') return '';
  if (!value.includes('://')) value = `https://${value}`;
  try {
    return new URL(value).hostname.replace(/\.$/, '');
  } catch {
    return input
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/\.$/, '');
  }
}

/** The opposite www/non-www form of a host (`www.example.com` ↔ `example.com`). */
export function siblingHost(host: string): string {
  return host.startsWith('www.') ? host.slice(4) : `www.${host}`;
}

/** True when the hostname is strictly one of the loopback names (bracketed IPv6 kept). */
export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

export type ParsedTarget = {
  /** The requested URL (normalized, hash removed). */
  url: URL;
  /** Site origin (`scheme://host[:port]`) used for robots/ads/sitemap/llms. */
  origin: string;
  /** Identity domain: lowercase host without `www.`, `[]` kept for IPv6. */
  domain: string;
  /** The host we fetch (www preserved). */
  host: string;
  /** Pathname of the target; `/` for a domain root. */
  targetPath: string;
  /** True when the target is the site root (`/`). */
  isRoot: boolean;
  loopback: boolean;
};

/**
 * Parse a domain or URL target. A bare host gets `https://`; with `allowLocal`, a bare
 * loopback host (with optional port) gets `http://`.
 */
export function parseTarget(input: string, allowLocal = false): ParsedTarget | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;
  let candidate = trimmed;
  if (!trimmed.includes('://')) {
    if (allowLocal && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(trimmed)) {
      candidate = `http://${trimmed}`;
    } else {
      candidate = `https://${trimmed}`;
    }
  }
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.hash = '';
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '') return null;
  const targetPath = url.pathname === '' ? '/' : url.pathname;
  const isRoot = targetPath === '/' && url.search === '';
  return {
    url,
    origin: url.origin,
    domain: host.replace(/^www\./, ''),
    host,
    targetPath,
    isRoot,
    loopback: isLoopbackHostname(host),
  };
}
