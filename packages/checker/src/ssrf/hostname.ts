import { isIP } from 'node:net';
import { isLoopbackHostname } from '../config.ts';

/**
 * Hostname / URL rules, applied to a URL string BEFORE DNS resolution. Deny-by-default.
 *
 * Strict mode (default):
 * - http/https only, ports 80/443 only, no credentials.
 * - The host must be a public DNS name: reject IP literals in every form (dotted, decimal,
 *   octal, hex, short-form, IPv6), `localhost`, single-label names, and the reserved suffixes
 *   `.local`, `.internal`, `.lan`, `.home.arpa`, `.localhost`, `.localdomain`.
 *
 * Explicit local mode (`{ allowLocal: true }`, opt-in only):
 * - ONLY the exact loopback hosts `localhost`, `127.0.0.1`, and `[::1]` are permitted, over
 *   `http:` or `https:` with any port preserved. Every other rule stays strict: metadata,
 *   private ranges, `0.0.0.0`, other IP literals and other hostnames are still rejected here
 *   (and the resolved address must still be loopback-only in the guard).
 */

export type UrlValidation = { ok: true; url: URL } | { ok: false; reason: string };

export type ValidateUrlOptions = {
  /** Explicit opt-in for loopback-only local checking. Defaults to false. */
  allowLocal?: boolean;
};

const ALLOWED_PROTOCOLS = ['http:', 'https:'] as const;
const ALLOWED_PORTS = ['', '80', '443'] as const;
const RESERVED_SUFFIXES = [
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  '.localhost',
  '.localdomain',
] as const;

/** Looks like any numeric IP literal (what a resolver or the OS could treat as an address). */
function looksLikeIpLiteral(host: string): boolean {
  if (isIP(host) !== 0) return true;
  // Bracketed IPv6 is handled by the URL parser (hostname keeps no brackets in some runtimes);
  // check anyway.
  if (host.includes(':')) return true;
  // All-numeric (decimal integer form, e.g. 2130706433).
  if (/^\d+$/.test(host)) return true;
  // Hex form, e.g. 0x7f000001.
  if (/^0x[0-9a-f]+$/i.test(host)) return true;
  // Octal / short-form dotted (e.g. 017700000001, 127.1, 10.0.0).
  if (/^[0-9.]+$/.test(host)) return true;
  // Dotted with leading-zero octets (octal per inet_aton), e.g. 0177.0.0.1
  if (/^0[0-7]+(\.[0-9]+)*$/.test(host)) return true;
  return false;
}

export function validateUrl(input: string, opts: ValidateUrlOptions = {}): UrlValidation {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return { ok: false, reason: 'not a valid URL' };
  }

  if (!ALLOWED_PROTOCOLS.includes(url.protocol as (typeof ALLOWED_PROTOCOLS)[number])) {
    return { ok: false, reason: `scheme not allowed: ${url.protocol}` };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, reason: 'credentials in URL are not allowed' };
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '') return { ok: false, reason: 'empty host' };

  if (opts.allowLocal && isLoopbackHostname(host)) {
    // Loopback-only local mode: http/https, any port preserved, no credentials (checked above).
    return { ok: true, url };
  }

  if (!ALLOWED_PORTS.includes(url.port as (typeof ALLOWED_PORTS)[number])) {
    return { ok: false, reason: `port not allowed: ${url.port}` };
  }
  if (looksLikeIpLiteral(host)) {
    return { ok: false, reason: 'IP literals are not allowed; use a public DNS name' };
  }
  if (host === 'localhost') {
    return { ok: false, reason: 'localhost is not allowed' };
  }
  if (!host.includes('.')) {
    return { ok: false, reason: 'single-label hostnames are not allowed' };
  }
  for (const suffix of RESERVED_SUFFIXES) {
    if (host === suffix.slice(1) || host.endsWith(suffix)) {
      return { ok: false, reason: `reserved hostname suffix not allowed: ${suffix}` };
    }
  }

  return { ok: true, url };
}
