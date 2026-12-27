/**
 * Stable identities, never array offsets. Append new checks and issue a new set version;
 * never reuse an ID. This leaf has no runtime dependencies or environmental inputs.
 */
/** Active check set identifier (`v3`). */
export const CHECK_SET_VERSION = 'v3' as const;
/** Previous check set identifier retained for diff mismatch detection. */
export const LEGACY_CHECK_SET_VERSION = 'v2' as const;
/** Number of checks in the legacy check set. */
export const LEGACY_CHECK_COUNT = 20 as const;
/** Human-readable domain labels grouping the 20 registered checks. */
export const CHECK_DOMAINS = Object.freeze({
  A: 'Monetization & Ad Stack',
  B: 'Crawl & Indexing',
  C: 'Security & Transport',
  D: 'Performance & Metadata',
} as const);

/** Possible evaluation status for any registered check (`UNKNOWN` never becomes `PASS`). */
export type CheckStatus = 'PASS' | 'WARN' | 'FAIL' | 'UNKNOWN' | 'NOT_APPLICABLE';

/** Frozen canonical registry of all 20 CrawlVet v3 checks with stable IDs `1..20`. */
export const CHECK_REGISTRY = Object.freeze([
  {
    id: 1,
    key: 'homepage-https',
    domain: 'C',
    title: 'Homepage over HTTPS (200, \u22642 redirects)',
  },
  {
    id: 2,
    key: 'host-canonicalization',
    domain: 'B',
    title: 'www/non-www and http\u2192https consistent',
  },
  {
    id: 3,
    key: 'robots-access',
    domain: 'B',
    title: 'robots.txt reachable; search & ad bots allowed',
  },
  { id: 4, key: 'sitemap-reachable', domain: 'B', title: 'Sitemap found and reachable' },
  { id: 5, key: 'sample-status', domain: 'B', title: 'Sampled pages return 200' },
  {
    id: 6,
    key: 'sample-indexability',
    domain: 'B',
    title: 'No unexpected noindex (meta tag or X-Robots-Tag)',
  },
  {
    id: 7,
    key: 'canonical-host',
    domain: 'B',
    title: 'Canonicals point to the same host / sensible URL',
  },
  { id: 8, key: 'ads-txt-reachable', domain: 'A', title: 'ads.txt reachable' },
  {
    id: 9,
    key: 'ads-txt-publisher',
    domain: 'A',
    title: 'ads.txt has the Google line for the pub ID on the pages',
  },
  { id: 10, key: 'ad-script', domain: 'A', title: 'Ad script seen on sampled pages' },
  {
    id: 11,
    key: 'analytics-tag',
    domain: 'A',
    title: 'Analytics tag (GA4/GTM) seen on sampled pages',
  },
  {
    id: 12,
    key: 'structured-data-types',
    domain: 'D',
    title: 'Structured-data types found (info only)',
  },
  { id: 13, key: 'https-hsts', domain: 'C', title: 'HTTPS & HSTS' },
  { id: 14, key: 'redirect-chain', domain: 'B', title: 'Redirect chain' },
  { id: 15, key: 'canonical-integrity', domain: 'B', title: 'Canonical tag' },
  { id: 16, key: 'ads-txt-hygiene', domain: 'A', title: 'ads.txt hygiene' },
  { id: 17, key: 'sitemap-health', domain: 'B', title: 'Sitemap health' },
  { id: 18, key: 'latency-payload', domain: 'D', title: 'Server TTFB & payload' },
  { id: 19, key: 'consent-ad-signals', domain: 'A', title: 'Consent & ad tag signals' },
  { id: 20, key: 'structured-open-graph', domain: 'D', title: 'Structured data & Open Graph' },
] as const satisfies readonly {
  id: number;
  key: string;
  domain: keyof typeof CHECK_DOMAINS;
  title: string;
}[]);

/** Single immutable entry in {@link CHECK_REGISTRY}. */
export type CheckDefinition = (typeof CHECK_REGISTRY)[number];
/** Union of valid registered check IDs (`1` through `20`). */
export type CheckId = CheckDefinition['id'];
/** Total number of registered checks (`20`). */
export const CHECK_COUNT = CHECK_REGISTRY.length;
/** Frozen ordered list of all registered check IDs (`1..20`). */
export const CHECK_IDS = Object.freeze(CHECK_REGISTRY.map((check) => Object.freeze(check).id));

/**
 * Look up a registered check definition by numeric ID (`1..20`).
 *
 * @param id - Check ID to look up.
 * @returns Matching {@link CheckDefinition}, or `undefined` if unrecognized.
 */
export function checkDefinition(id: number): CheckDefinition | undefined {
  return CHECK_REGISTRY.find((check) => check.id === id);
}

/**
 * Return the human-readable domain label for a registered check ID.
 *
 * @param id - Check ID to look up.
 * @returns Domain label (e.g. `'Crawl & Indexing'`), or `'Unrecognized'` if invalid.
 */
export function checkDomainLabel(id: number): string {
  const definition = checkDefinition(id);
  return definition ? CHECK_DOMAINS[definition.domain] : 'Unrecognized';
}
