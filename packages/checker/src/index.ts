/**
 * `@crawlvet/checker` public surface (Checker v3).
 */

export type { CheckStatus } from '@crawlvet/core';
export {
  type BatchSummary,
  type BatchSummaryRow,
  batchSummaryToCsv,
  summarizeBatch,
} from './batch.ts';
export {
  AI_SEARCH_BOTS,
  AI_TRAINING_BOTS,
  BOT_MATRIX,
  type BotGroup,
  type BotMatrixEntry,
  type BotSemanticRole,
  SEARCH_AD_BOTS,
} from './bots.ts';
export { type CheckDirectoryOptions, checkDirectory } from './check-directory.ts';
export {
  CHECKER_VERSION,
  type CheckDomainOptions,
  type CheckTargetOptions,
  checkDomain,
  checkTarget,
} from './check-domain.ts';
export {
  type AdsTxtProbe,
  type CanonicalizationProbe,
  type ChallengeDetection,
  type ChallengeVendor,
  type ChecksInput,
  detectChallenge,
  type HomeProbe,
  isPaywalled,
  looksLikeChallenge,
  type PageProbe,
  type ProbeOutcome,
  type RobotsProbe,
  runChecks,
  type SitemapProbe,
} from './checks.ts';
export {
  buildUserAgent,
  DEFAULT_USER_AGENT,
  inputHost,
  isLoopbackHostname,
  isValidPublicContactUrl,
  normalizeHost,
  type ParsedTarget,
  parseTarget,
  siblingHost,
} from './config.ts';
export {
  ACCEPT_BY_KIND,
  ACCEPT_ENCODING,
  ACCEPT_LANGUAGE,
  buildRequestHeaders,
  createFetcher,
  type Fetcher,
  type FetcherDeps,
  type FetchFailureCode,
  type FetchKind,
  type FetchOptions,
  type FetchResult,
  normalizeTiming,
  type RawResponse,
  type Transport,
  type TransportOptions,
} from './fetcher.ts';
export {
  classifyLlmsTxt,
  countLlmsLinks,
  extractLlmsTitle,
  type LlmsTxtClassification,
  type LlmsTxtStatus,
} from './llms.ts';
export { AD_NETWORK_MARKERS, type AdNetwork, detectAdNetworks } from './parsers/ad-networks.ts';
export {
  type AdsRecord,
  type AdsRelationship,
  type AdsTxt,
  findGoogleSeller,
  parseAdsTxt,
} from './parsers/ads-txt.ts';
export { type AdsAnalysis, analyzeAdsTxt } from './parsers/ads-txt-analysis.ts';
export {
  type Canonical,
  detectRobotsConflicts,
  type ExtractedHtml,
  extractHtml,
  noindexSource,
} from './parsers/html.ts';
export { DEFAULT_ROBOTS_URL, parseRobotsTxt, type Robots } from './parsers/robots.ts';
export {
  analyzeRobotsTxt,
  normalizeRobotsPath,
  ROBOTS_LIMIT,
  type RobotsAnalysis,
  type RobotsDecisionReason,
  type RobotsDecisionTrace,
  type RobotsGroup,
  type RobotsRule,
} from './parsers/robots-txt-analysis.ts';
export {
  parseSitemap,
  type Sitemap,
  type SitemapKind,
  type SitemapUrl,
} from './parsers/sitemap.ts';
export {
  type CheckProfile,
  type CheckReport,
  type CheckResult,
  type HreflangSummary,
  MAX_REQUESTS_PER_RUN,
  type ObservationMode,
  type RedirectHop,
  type ReportAdsTxt,
  type ReportCanonicalization,
  type ReportLlmsTxt,
  type ReportPage,
  type ReportRobots,
  type RobotsDirectiveConflict,
  type RobotsState,
  RULES_VERSION,
  SCHEMA_VERSION,
  type TimingBreakdown,
  toJson,
  type UnknownReason,
} from './report.ts';
export {
  createRunGuard,
  fsRunLogIo,
  parseRunLog,
  type RunGuard,
  type RunGuardOptions,
  type RunLogEntry,
  type RunLogIo,
  runsInWindow,
} from './run-log.ts';
export { isBlockedAddress, isLoopbackAddress } from './ssrf/blocklist.ts';
export {
  createGuardedLookup,
  type GuardedLookup,
  type GuardOptions,
  guardedConnector,
  nodeResolver,
  type ResolvedAddress,
  type ResolveResult,
  type Resolver,
  type ScreenResult,
  screenResolvedAddresses,
  validateAndResolve,
} from './ssrf/guard.ts';
export { type UrlValidation, validateUrl } from './ssrf/hostname.ts';
