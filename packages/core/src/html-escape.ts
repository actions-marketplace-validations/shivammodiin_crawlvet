/**
 * Strict, pure HTML escaping and URL validation helpers for portable reports.
 * Zero runtime dependencies, zero DOM assumptions, browser- and Node-safe.
 */

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

const HTML_ESCAPE_RE = /[&<>"'`]/g;
const WHITESPACE_RE = /\s/u;
const HTTP_SCHEME_RE = /^https?:\/\//i;
const IPV6_HOST_RE = /^\[[0-9a-fA-F:]+\](?::(\d{1,5}))?$/;
const DOMAIN_OR_IPV4_HOST_RE = /^[a-zA-Z0-9.-]+(?::(\d{1,5}))?$/;

function isControlCode(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (isControlCode(text.charCodeAt(i))) return true;
  }
  return false;
}

function stripControlChars(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (!isControlCode(code)) out += text[i] ?? '';
  }
  return out;
}

function toSafeString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return String(value);
  } catch {
    return '';
  }
}

/**
 * Escapes any value for safe placement inside HTML text content.
 * Coerces non-strings safely and escapes &, <, >, ", ', and `.
 */
export function escapeHtml(value: unknown): string {
  const text = toSafeString(value);
  return text.replace(HTML_ESCAPE_RE, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Escapes any value for safe placement inside a double-quoted HTML attribute.
 * Strips ASCII/C1 control characters (including CR, LF, NUL, and tabs) before escaping.
 */
export function escapeAttr(value: unknown): string {
  return escapeHtml(stripControlChars(toSafeString(value)));
}

function isValidPort(rawPort: string | undefined): boolean {
  if (rawPort === undefined) return true;
  const port = Number(rawPort);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function isValidAuthority(authority: string): boolean {
  if (authority === '' || authority.includes('@')) return false;
  const ipv6 = IPV6_HOST_RE.exec(authority);
  if (ipv6 !== null) {
    return isValidPort(ipv6[1]);
  }
  const hostMatch = DOMAIN_OR_IPV4_HOST_RE.exec(authority);
  if (hostMatch === null) return false;
  const hostname = authority.split(':', 1)[0] ?? '';
  if (hostname === '' || hostname.startsWith('.') || hostname.includes('..')) {
    return false;
  }
  return isValidPort(hostMatch[1]);
}

/**
 * Validates a URL for use in an `<a href="...">` attribute.
 * Allows only `http://`, `https://`, or safe same-site relative paths starting with a single `/`.
 * Strictly rejects `javascript:`, `data:`, `vbscript:`, `file:`, protocol-relative `//`,
 * backslashes, control characters, whitespace tricks, and malformed authorities.
 */
export function safeHref(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw === '') return null;
  if (hasControlChar(raw)) return null;
  if (WHITESPACE_RE.test(raw)) return null;
  if (raw.includes('\\')) return null;

  if (raw.startsWith('/')) {
    if (raw.startsWith('//')) return null;
    return raw;
  }

  if (!HTTP_SCHEME_RE.test(raw)) return null;
  const afterScheme = raw.replace(HTTP_SCHEME_RE, '');
  const authority = afterScheme.split(/[/?#]/, 1)[0] ?? '';
  if (!isValidAuthority(authority)) return null;
  return raw;
}
