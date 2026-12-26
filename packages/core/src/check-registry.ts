/**
 * Stable identities, never array offsets. Append new checks and issue a new set version;
 * never reuse an ID. This leaf has no runtime dependencies or environmental inputs.
 */
export const CHECK_SET_VERSION = 'v3' as const;
export const LEGACY_CHECK_SET_VERSION = 'v2' as const;
export const LEGACY_CHECK_COUNT = 20 as const;
export const CHECK_DOMAINS = Object.freeze({
  A: 'Monetization & Ad Stack',
  B: 'Crawl & Indexing',
  C: 'Security & Transport',
  D: 'Performance & Metadata',
} as const);

export type CheckStatus = 'PASS' | 'WARN' | 'FAIL' | 'UNKNOWN' | 'NOT_APPLICABLE';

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

export type CheckDefinition = (typeof CHECK_REGISTRY)[number];
export type CheckId = CheckDefinition['id'];
export const CHECK_COUNT = CHECK_REGISTRY.length;
export const CHECK_IDS = Object.freeze(CHECK_REGISTRY.map((check) => Object.freeze(check).id));

export function checkDefinition(id: number): CheckDefinition | undefined {
  return CHECK_REGISTRY.find((check) => check.id === id);
}

export function checkDomainLabel(id: number): string {
  const definition = checkDefinition(id);
  return definition ? CHECK_DOMAINS[definition.domain] : 'Unrecognized';
}
