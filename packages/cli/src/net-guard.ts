/**
 * Strict SSRF-pinned guard for `crawlvet robots <url>`.
 *
 * Delegates directly to `@crawlvet/checker`'s `validateAndResolve` and
 * `createFetcher` so CLI URL fetching shares the single canonical security
 * implementation:
 * - Strict mode (default): http/https only, ports 80/443 only, no credentials,
 *   trailing-dot normalization, full private/loopback/link-local/metadata/
 *   IPv4-mapped/IPv4-compatible/NAT64/6to4 blocking.
 * - `--allow-local`: explicit opt-in permitting exact loopback hosts
 *   `localhost`, `127.0.0.1`, `[::1]` with every resolved IP strictly loopback.
 * - Connect-time IP pinning on every hop (closes DNS-rebinding windows).
 * - Streaming 512 KiB byte cap (`kind: 'robots'`), manual redirects (<=5),
 *   per-request timeout (10 s), and total run deadline (30 s).
 */
import {
  createFetcher,
  DEFAULT_USER_AGENT,
  nodeResolver,
  type Resolver,
  validateAndResolve,
} from '@crawlvet/checker';

export type GuardedFetchDeps = {
  resolver?: Resolver;
  userAgent?: string;
};

export async function validatePublicUrl(
  input: string,
  allowLocal: boolean,
  resolver: Resolver = nodeResolver,
): Promise<URL> {
  const result = await validateAndResolve(input, resolver, { allowLocal });
  if (!result.ok) {
    throw new Error(`Blocked URL (${input}): ${result.reason}`);
  }
  return result.url;
}

export async function fetchGuardedText(
  input: string,
  allowLocal: boolean,
  deps: GuardedFetchDeps = {},
): Promise<string> {
  const fetcher = createFetcher({
    allowLocal,
    maxRequests: 6,
    userAgent: deps.userAgent ?? DEFAULT_USER_AGENT,
    resolver: deps.resolver ?? nodeResolver,
  });
  const result = await fetcher.fetch(input, { kind: 'robots' });
  if (!result.ok) {
    throw new Error(`Failed to fetch ${input}: ${result.reason}`);
  }
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`HTTP ${result.status} while fetching ${result.finalUrl}`);
  }
  if (result.truncated) {
    throw new Error('Response exceeds the 512 KiB robots.txt limit');
  }
  return result.text;
}
