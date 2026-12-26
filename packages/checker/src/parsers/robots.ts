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

export type Robots = {
  isAllowed(path: string, userAgentToken: string): boolean;
  isAllowedFor(agent: string, path: string): boolean;
  isAllowedForGooglebot(path: string): boolean;
  sitemaps: string[];
};

/** Safe default for callers that only have the body (unit tests, stored snapshots). */
export const DEFAULT_ROBOTS_URL = 'https://example.invalid/robots.txt';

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

export function parseRobotsTxt(text: string, robotsUrl: string = DEFAULT_ROBOTS_URL): Robots {
  const parser = robotsParser(robotsUrl, text);
  const allowedFor = (agent: string, path: string): boolean =>
    parser.isAllowed(targetUrl(path, robotsUrl), agent) !== false;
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
