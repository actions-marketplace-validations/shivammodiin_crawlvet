/**
 * robots.txt parser (RFC 9309), delegated to `robots-parser` (MIT, zero runtime dependencies).
 *
 * The library owns the escaping rules: a literal `/café` rule matches both `/café` and
 * `/caf%C3%A9`, an unreserved percent-escape decodes per the RFC while a reserved escape
 * stays preserved, and `*` / `$` follow the rep spec. Two decisions remain separate:
 *  1. `isAllowed(path, ourUserAgent)` — may our checker fetch this path?
 *  2. `isAllowedFor(agent, path)` — per-bot matrix evidence (never impersonated for fetches).
 */
import robotsParser from 'robots-parser';

/** Parsed `robots.txt` query interface for live-checker etiquette and per-bot evaluation. */
export type Robots = {
  isAllowed(path: string, userAgentToken: string): boolean;
  isAllowedFor(agent: string, path: string): boolean;
  isAllowedForGooglebot(path: string): boolean;
  sitemaps: string[];
};

/** Safe default for callers that only have the body (unit tests, stored snapshots). */
export const DEFAULT_ROBOTS_URL = 'https://example.invalid/robots.txt';

const SPECIAL_WILDCARD_IGNORING_BOTS = new Set(['adsbot-google', 'mediapartners-google']);

function extractExplicitAgents(text: string): Set<string> {
  const agents = new Set<string>();
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const line = (rawLine.split('#', 1)[0] ?? '').trim();
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    if (field !== 'user-agent') continue;
    const value = line
      .slice(colon + 1)
      .trim()
      .toLowerCase();
    if (value === '' || value === '*') continue;
    agents.add(value);
    const productToken = value.split(/[\s/]/, 1)[0];
    if (productToken) agents.add(productToken);
  }
  return agents;
}

/**
 * Resolve a path or absolute URL onto the robots.txt origin. The rules are about paths, and a
 * robots file served after a www/apex redirect still governs the same paths.
 */
function targetUrl(pathOrUrl: string, robotsUrl: string): string {
  try {
    const parsed = new URL(pathOrUrl, robotsUrl);
    const base = new URL(robotsUrl);
    return `${base.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return robotsUrl;
  }
}

/**
 * Parse a `robots.txt` body using RFC 9309 semantics, honoring special-case Google ad crawlers
 * (`AdsBot-Google` and `Mediapartners-Google`) that ignore `User-agent: *` unless explicitly named.
 *
 * @param text - Raw `robots.txt` text.
 * @param robotsUrl - Canonical URL where `robots.txt` was fetched (used to resolve relative paths).
 * @returns Parsed `Robots` query helper.
 */
export function parseRobotsTxt(text: string, robotsUrl: string = DEFAULT_ROBOTS_URL): Robots {
  const parser = robotsParser(robotsUrl, text);
  const explicitAgents = extractExplicitAgents(text);
  const allowedFor = (agent: string, path: string): boolean => {
    const token = agent.trim().toLowerCase().split(/[\s/]/, 1)[0] ?? '';
    if (SPECIAL_WILDCARD_IGNORING_BOTS.has(token) && !explicitAgents.has(token)) {
      return true;
    }
    return parser.isAllowed(targetUrl(path, robotsUrl), agent) !== false;
  };
  return {
    sitemaps: parser.getSitemaps(),
    isAllowed(path, userAgentToken) {
      return allowedFor(userAgentToken, path);
    },
    isAllowedFor(agent, path) {
      return allowedFor(agent, path);
    },
    isAllowedForGooglebot(path) {
      return allowedFor('Googlebot', path);
    },
  };
}
