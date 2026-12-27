/**
 * Pure, zero-I/O declarative expected-state configuration validator, policy resolver,
 * and policy evaluator.
 *
 * Security & etiquette guardrails (SSRF protection, robots.txt respect, local-network
 * lock, and the 10-request ceiling) are hardcoded and cannot be altered by config files.
 */
import { CHECK_COUNT, CHECK_IDS, type CheckId, type CheckStatus } from './check-registry.ts';

export const CONFIG_SCHEMA_VERSION = 1 as const;

export const CANONICAL_ROBOTS_TOKENS = [
  'Googlebot',
  'AdsBot-Google',
  'Mediapartners-Google',
  'OAI-SearchBot',
  'ChatGPT-User',
  'PerplexityBot',
  'Google-Extended',
  'GPTBot',
  'ClaudeBot',
  'CCBot',
] as const;

export const POLICY_PROFILES = ['auto', 'saas', 'publisher', 'docs', 'ci'] as const;
export const POLICY_FAIL_ON_VALUES = ['never', 'warn', 'fail', 'regression'] as const;
export const COVERAGE_LOSS_VALUES = ['warn', 'ignore'] as const;
export const ROBOTS_EXPECTATIONS = ['allow', 'disallow', 'observe'] as const;

/** Target profile controlling monetization gating and CI policy defaults. */
export type PolicyProfile = (typeof POLICY_PROFILES)[number];
/** Config-level failure threshold (`never`, `warn`, `fail`, or `regression`). */
export type PolicyFailOn = (typeof POLICY_FAIL_ON_VALUES)[number];
/** Effective failure threshold including CLI diff `'any-change'` mode. */
export type EffectiveFailOn = PolicyFailOn | 'any-change';
/** Handling policy for `COVERAGE_LOST` transitions (`warn` or `ignore`). */
export type CoverageLossPolicy = (typeof COVERAGE_LOSS_VALUES)[number];
/** Expected `robots.txt` access outcome for a canonical crawler token. */
export type RobotsExpectation = (typeof ROBOTS_EXPECTATIONS)[number];
/** Canonical crawler token name supported in `expect.robots`. */
export type CanonicalRobotsToken = (typeof CANONICAL_ROBOTS_TOKENS)[number];

/** Parsed IAB Tech Lab `ads.txt` seller record line. */
export interface AdsTxtSellerLine {
  readonly domain: string;
  readonly publisherId: string;
  readonly relationship: 'DIRECT' | 'RESELLER';
  readonly certAuthorityId?: string;
}

/** Documented ignore rule for a specific check ID (`1..20`); never mutates raw evidence. */
export interface IgnoreRule {
  readonly checkId: CheckId;
  readonly reason: string;
}

/** Declarative expected-state assertions checked against an observed report or diff. */
export interface CrawlVetConfigExpect {
  readonly canonicalHost?: string;
  readonly indexablePaths?: readonly string[];
  readonly robots?: Readonly<Partial<Record<CanonicalRobotsToken, RobotsExpectation>>>;
  readonly adsTxt?: {
    readonly requiredLines?: readonly string[];
  };
}

/** Policy threshold settings defined inside a CrawlVet v1 config file. */
export interface CrawlVetConfigPolicy {
  readonly failOn?: PolicyFailOn;
  readonly coverageLoss?: CoverageLossPolicy;
}

/** Validated CrawlVet v1 declarative configuration object. */
export interface CrawlVetConfig {
  readonly version: 1;
  readonly profile?: PolicyProfile;
  readonly criticalPaths?: readonly string[];
  readonly expect?: CrawlVetConfigExpect;
  readonly ignore?: readonly IgnoreRule[];
  readonly policy?: CrawlVetConfigPolicy;
}

/**
 * CLI overrides accepted by `resolveEffectivePolicy`.
 *
 * `failOn` additionally accepts `'any-change'` to match `crawlvet diff --fail-on any-change`.
 * In diff evaluation, `'any-change'` fails on regressions, improvements, coverage gains,
 * non-comparable diffs, and (unless `coverageLoss === 'ignore'`) coverage losses.
 * In single-run check-report evaluation, `'any-change'` has no prior baseline to compare, so it
 * behaves like `'never'` for raw check statuses while explicit `expect.*` violations still fail.
 */
export interface CliPolicyFlags {
  readonly profile?: PolicyProfile;
  readonly failOn?: PolicyFailOn | 'any-change';
  readonly coverageLoss?: CoverageLossPolicy;
}

/** Fully resolved runtime policy combining CLI flags, config file, and profile defaults. */
export interface EffectivePolicy {
  readonly profile: PolicyProfile;
  readonly failOn: EffectiveFailOn;
  readonly coverageLoss: CoverageLossPolicy;
  readonly criticalPaths: readonly string[];
  readonly expect: {
    readonly canonicalHost?: string;
    readonly indexablePaths: readonly string[];
    readonly robots: Readonly<Partial<Record<CanonicalRobotsToken, RobotsExpectation>>>;
    readonly adsTxtRequiredLines: readonly AdsTxtSellerLine[];
  };
  readonly ignore: readonly IgnoreRule[];
  readonly sources: {
    readonly profile: 'cli' | 'config' | 'profile';
    readonly failOn: 'cli' | 'config' | 'profile';
    readonly coverageLoss: 'cli' | 'config' | 'profile';
  };
  readonly allowLocalLockedByConfig: false;
  readonly maxRequestsCeiling: 10;
  readonly respectRobotsTxt: true;
  readonly ssrfGuardEnabled: true;
}

/** Machine-readable validation error code emitted by {@link validateConfig}. */
export type ConfigValidationIssueCode =
  | 'INVALID_TYPE'
  | 'MISSING_REQUIRED'
  | 'INVALID_VALUE'
  | 'UNKNOWN_KEY'
  | 'FORBIDDEN_SECURITY_KEY'
  | 'PROTOTYPE_POLLUTION_KEY'
  | 'DUPLICATE_VALUE'
  | 'INVALID_SUBSET'
  | 'INVALID_LENGTH';

/** Single structured config validation failure mapped to CLI exit code `2`. */
export interface ConfigValidationIssue {
  readonly code: ConfigValidationIssueCode;
  readonly path: string;
  readonly message: string;
  readonly exitCode: 2;
}

/** Discriminated result returned by {@link validateConfig}. */
export type ConfigValidationResult =
  | {
      readonly ok: true;
      readonly exitCode: 0;
      readonly config: CrawlVetConfig;
      readonly issues: readonly [];
    }
  | {
      readonly ok: false;
      readonly exitCode: 2;
      readonly config: null;
      readonly issues: readonly ConfigValidationIssue[];
    };

/** Observed mismatch against a declared `expect.*` rule in a CrawlVet config. */
export interface ExpectationViolation {
  readonly kind: 'canonicalHost' | 'indexablePath' | 'robots' | 'adsTxt';
  readonly subject: string;
  readonly expected: string;
  readonly observed: string;
  readonly message: string;
}

/** Finding suppressed from exit failure by a documented `ignore` rule (raw status preserved). */
export interface IgnoredFinding {
  readonly checkId: CheckId;
  readonly originalStatus: CheckStatus;
  readonly reason: string;
  readonly evidence: readonly string[];
}

/** Outcome of {@link evaluatePolicy} with deterministic CLI exit code (`0` or `3`). */
export interface PolicyEvaluation {
  readonly shouldFail: boolean;
  readonly exitCode: 0 | 3;
  readonly reason: string;
  readonly triggeredBy: readonly string[];
  readonly expectationViolations: readonly ExpectationViolation[];
  readonly ignoredFindings: readonly IgnoredFinding[];
  readonly coverageLossWarnings: readonly string[];
  readonly unverifiedExpectations: readonly string[];
}

export interface PolicyCheckResultInput {
  readonly id: number;
  readonly key?: string;
  readonly title?: string;
  readonly status: CheckStatus;
  readonly evidence?: readonly string[];
  readonly unknownReason?: string;
}

export interface PolicyPageInput {
  readonly requested: string;
  readonly finalUrl?: string;
  readonly status?: number;
  readonly fetched?: boolean;
  readonly robotsBlocked?: boolean;
  readonly challenge?: boolean;
  readonly paywall?: boolean;
  readonly hasNoindex?: boolean;
  readonly noindex?: boolean;
}

export interface PolicyBotInput {
  readonly bot: string;
  readonly group?: string;
  readonly allowedHome: boolean | null;
  readonly allowedPaths?: Readonly<Record<string, boolean | null>>;
}

export interface PolicyRobotsInput {
  readonly fetched?: boolean;
  readonly status?: number;
  readonly state?: string;
  readonly bots?: readonly PolicyBotInput[];
}

export interface PolicyAdsTxtInput {
  readonly fetched?: boolean;
  readonly present?: boolean;
  readonly status?: number;
  readonly lines?: readonly string[];
  readonly records?: readonly AdsTxtSellerLine[];
}

export interface PolicyCanonicalizationInput {
  readonly inputHost?: string;
  readonly canonicalHost?: string;
  readonly http?: string;
  readonly alternate?: string;
}

/** Structural CheckReport v3 input accepted by {@link evaluatePolicy}. */
export interface PolicyCheckReportInput {
  readonly results: readonly PolicyCheckResultInput[];
  readonly pages?: readonly PolicyPageInput[];
  readonly robots?: PolicyRobotsInput;
  readonly adsTxt?: PolicyAdsTxtInput;
  readonly adsTxtLines?: readonly (string | AdsTxtSellerLine)[];
  readonly canonicalization?: PolicyCanonicalizationInput;
}

export interface PolicyDiffChangeInput {
  readonly checkId: number;
  readonly key?: string;
  readonly title?: string;
  readonly classification:
    | 'REGRESSION'
    | 'IMPROVEMENT'
    | 'COVERAGE_LOST'
    | 'COVERAGE_GAINED'
    | 'UNCHANGED'
    | 'NOT_COMPARABLE';
  readonly from?: CheckStatus;
  readonly to?: CheckStatus;
  readonly reason?: string;
}

export interface PolicyDiffPageChangeInput {
  readonly url: string;
  readonly field: string;
  readonly classification:
    | 'REGRESSION'
    | 'IMPROVEMENT'
    | 'COVERAGE_LOST'
    | 'COVERAGE_GAINED'
    | 'NOT_COMPARABLE';
  readonly from?: string;
  readonly to?: string;
  readonly reason?: string;
}

export interface PolicyDiffBotChangeInput {
  readonly bot: string;
  readonly from: boolean | null;
  readonly to: boolean | null;
  readonly classification: 'REGRESSION' | 'IMPROVEMENT' | 'COVERAGE_LOST' | 'COVERAGE_GAINED';
}

/** Structural ReportDiff v1 input accepted by {@link evaluatePolicy}. */
export interface PolicyDiffInput {
  readonly comparable: boolean;
  readonly reason?: string;
  readonly changes: readonly PolicyDiffChangeInput[];
  readonly pageChanges?: readonly PolicyDiffPageChangeInput[];
  readonly botChanges?: readonly PolicyDiffBotChangeInput[];
}

/** Union of single-run check report and before/after diff inputs accepted by {@link evaluatePolicy}. */
export type PolicyEvaluationInput = PolicyCheckReportInput | PolicyDiffInput;

const ROOT_ALLOWED_KEYS = new Set([
  '$schema',
  'version',
  'profile',
  'criticalPaths',
  'expect',
  'ignore',
  'policy',
]);
const EXPECT_ALLOWED_KEYS = new Set(['canonicalHost', 'indexablePaths', 'robots', 'adsTxt']);
const ADS_TXT_ALLOWED_KEYS = new Set(['requiredLines']);
const IGNORE_ALLOWED_KEYS = new Set(['checkId', 'reason']);
const POLICY_ALLOWED_KEYS = new Set(['failOn', 'coverageLoss']);
const CANONICAL_ROBOTS_SET = new Set<string>(CANONICAL_ROBOTS_TOKENS);
const PROFILE_SET = new Set<string>(POLICY_PROFILES);
const FAIL_ON_SET = new Set<string>(POLICY_FAIL_ON_VALUES);
const COVERAGE_LOSS_SET = new Set<string>(COVERAGE_LOSS_VALUES);
const ROBOTS_EXPECTATION_SET = new Set<string>(ROBOTS_EXPECTATIONS);
const VALID_CHECK_ID_SET = new Set<number>(CHECK_IDS);

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const FORBIDDEN_SECURITY_KEYS = new Set([
  'allowlocal',
  'allow_local',
  'ssrf',
  'disablessrf',
  'disable_ssrf',
  'bypassrobots',
  'bypass_robots',
  'ignorerobots',
  'ignore_robots',
  'maxrequests',
  'max_requests',
  'headers',
  'cookies',
  'proxy',
  'useragent',
  'user_agent',
  'timeout',
  'followredirects',
  'follow_redirects',
  'insecure',
  'rejectunauthorized',
  'reject_unauthorized',
]);

const PROFILE_DEFAULTS: Readonly<
  Record<
    PolicyProfile,
    { readonly failOn: PolicyFailOn; readonly coverageLoss: CoverageLossPolicy }
  >
> = Object.freeze({
  auto: Object.freeze({ failOn: 'never', coverageLoss: 'warn' }),
  saas: Object.freeze({ failOn: 'never', coverageLoss: 'warn' }),
  publisher: Object.freeze({ failOn: 'never', coverageLoss: 'warn' }),
  docs: Object.freeze({ failOn: 'never', coverageLoss: 'warn' }),
  ci: Object.freeze({ failOn: 'fail', coverageLoss: 'warn' }),
});

const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DNS_TLD_RE = /^[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const NON_WHITESPACE_TOKEN_RE = /^\S+$/;
const MAX_PATH_LENGTH = 512;
const MAX_ADS_TXT_LINE_LENGTH = 512;
const MIN_IGNORE_REASON_LENGTH = 8;
const MAX_IGNORE_REASON_LENGTH = 240;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function makeIssue(
  code: ConfigValidationIssueCode,
  path: string,
  message: string,
): ConfigValidationIssue {
  return { code, path, message, exitCode: 2 };
}

function childPath(base: string, key: string): string {
  return base === '$' ? `$.${key}` : `${base}.${key}`;
}

function isValidDnsDomain(domain: string): boolean {
  if (domain.length < 1 || domain.length > 253) return false;
  if (domain.endsWith('.')) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (let i = 0; i < labels.length; i += 1) {
    const label = labels[i];
    if (label === undefined) return false;
    if (i === labels.length - 1) {
      if (!DNS_TLD_RE.test(label)) return false;
    } else if (!DNS_LABEL_RE.test(label)) {
      return false;
    }
  }
  return true;
}

function isValidCanonicalHost(value: string): boolean {
  if (value.length < 1 || value.length > 253) return false;
  if (hasControlChar(value) || value !== value.trim()) return false;
  if (/\s/.test(value)) return false;
  if (value !== value.toLowerCase()) return false;
  if (/[:/?#@[\]\\]/.test(value)) return false;
  return isValidDnsDomain(value);
}

function isValidSameOriginPath(value: string): boolean {
  if (value.length < 1 || value.length > MAX_PATH_LENGTH) return false;
  if (hasControlChar(value)) return false;
  if (/\s/.test(value)) return false;
  if (value.includes('\\')) return false;
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  return true;
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  basePath: string,
  allowedKeys: ReadonlySet<string>,
  issues: ConfigValidationIssue[],
): void {
  for (const key of Object.getOwnPropertyNames(obj)) {
    const path = childPath(basePath, key);
    if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
      issues.push(
        makeIssue(
          'PROTOTYPE_POLLUTION_KEY',
          path,
          `Forbidden key '${key}' is not allowed in CrawlVet config (exit code 2).`,
        ),
      );
      continue;
    }
    if (allowedKeys.has(key)) continue;
    const lowered = key.toLowerCase();
    if (FORBIDDEN_SECURITY_KEYS.has(lowered)) {
      issues.push(
        makeIssue(
          'FORBIDDEN_SECURITY_KEY',
          path,
          `Config key '${key}' is forbidden (exit code 2): config files cannot weaken SSRF guards, local-network access, robots.txt etiquette, request budgets, headers, cookies, or proxy settings.`,
        ),
      );
      continue;
    }
    issues.push(makeIssue('UNKNOWN_KEY', path, `Unknown config key '${key}' (exit code 2).`));
  }
}

function adsTxtExactKey(line: AdsTxtSellerLine): string {
  return JSON.stringify([
    line.domain.toLowerCase(),
    line.publisherId.toLowerCase(),
    line.relationship,
    line.certAuthorityId?.toLowerCase() ?? '',
  ]);
}

function formatAdsTxtSellerLine(line: AdsTxtSellerLine): string {
  if (line.certAuthorityId !== undefined) {
    return `${line.domain}, ${line.publisherId}, ${line.relationship}, ${line.certAuthorityId}`;
  }
  return `${line.domain}, ${line.publisherId}, ${line.relationship}`;
}

/**
 * Parse a single IAB Tech Lab ads.txt seller record line:
 * `domain, publisherId, DIRECT|RESELLER[, certAuthorityId]`.
 *
 * Rejects comments (`#`), variables (`=`), control characters, whitespace inside tokens,
 * extra/missing fields, malformed domains, and invalid relationship values.
 */
export function parseAdsTxtSellerLine(raw: string): AdsTxtSellerLine | null {
  if (typeof raw !== 'string') return null;
  if (hasControlChar(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ADS_TXT_LINE_LENGTH) return null;
  if (trimmed.includes('#') || trimmed.includes('=')) return null;

  const parts = trimmed.split(',');
  if (parts.length !== 3 && parts.length !== 4) return null;

  const rawDomain = parts[0]?.trim().toLowerCase() ?? '';
  const publisherId = parts[1]?.trim() ?? '';
  const relRaw = parts[2]?.trim().toUpperCase() ?? '';
  if (!isValidDnsDomain(rawDomain)) return null;
  if (publisherId.length === 0 || !NON_WHITESPACE_TOKEN_RE.test(publisherId)) return null;
  if (relRaw !== 'DIRECT' && relRaw !== 'RESELLER') return null;

  if (parts.length === 4) {
    const certAuthorityId = parts[3]?.trim() ?? '';
    if (certAuthorityId.length === 0 || !NON_WHITESPACE_TOKEN_RE.test(certAuthorityId)) {
      return null;
    }
    return {
      domain: rawDomain,
      publisherId,
      relationship: relRaw,
      certAuthorityId,
    };
  }

  return {
    domain: rawDomain,
    publisherId,
    relationship: relRaw,
  };
}

function validatePathArray(
  value: unknown,
  path: string,
  minItems: number,
  maxItems: number,
  issues: ConfigValidationIssue[],
): string[] | undefined {
  if (!Array.isArray(value)) {
    issues.push(
      makeIssue('INVALID_TYPE', path, `Expected an array of same-origin paths at ${path}.`),
    );
    return undefined;
  }
  if (value.length < minItems || value.length > maxItems) {
    issues.push(
      makeIssue(
        'INVALID_LENGTH',
        path,
        `Expected ${minItems}..${maxItems} paths at ${path}, received ${value.length}.`,
      ),
    );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const item = value[i];
    const itemPath = `${path}[${i}]`;
    if (typeof item !== 'string') {
      issues.push(makeIssue('INVALID_TYPE', itemPath, `Expected a string path at ${itemPath}.`));
      continue;
    }
    if (!isValidSameOriginPath(item)) {
      issues.push(
        makeIssue(
          'INVALID_VALUE',
          itemPath,
          `Path '${item}' must be a same-origin path starting with '/' (no '//' prefix, scheme, whitespace, backslash, or control characters).`,
        ),
      );
      continue;
    }
    if (seen.has(item)) {
      issues.push(
        makeIssue('DUPLICATE_VALUE', itemPath, `Duplicate path '${item}' at ${itemPath}.`),
      );
      continue;
    }
    seen.add(item);
    out.push(item);
  }
  return out;
}

/**
 * Validate an untrusted parsed config object against the CrawlVet config v1 contract.
 * Returns a clean normalized copy on success or structured exit-code-2 issues on failure.
 */
export function validateConfig(input: unknown): ConfigValidationResult {
  const issues: ConfigValidationIssue[] = [];

  if (!isPlainObject(input)) {
    return {
      ok: false,
      exitCode: 2,
      config: null,
      issues: [
        makeIssue('INVALID_TYPE', '$', 'CrawlVet config must be a JSON object (exit code 2).'),
      ],
    };
  }

  checkAllowedKeys(input, '$', ROOT_ALLOWED_KEYS, issues);

  // Optional editor/validator "$schema" pointer: validate shape and ignore in normalized output.
  if (Object.hasOwn(input, '$schema') && input.$schema !== undefined) {
    if (typeof input.$schema !== 'string') {
      issues.push(
        makeIssue('INVALID_TYPE', '$.$schema', 'Expected "$schema" to be a string (exit code 2).'),
      );
    } else if (input.$schema.length < 1 || input.$schema.length > MAX_PATH_LENGTH) {
      issues.push(
        makeIssue(
          'INVALID_LENGTH',
          '$.$schema',
          `Expected "$schema" to be 1..${MAX_PATH_LENGTH} characters (exit code 2).`,
        ),
      );
    } else if (input.$schema.trim().length === 0 || hasControlChar(input.$schema)) {
      issues.push(
        makeIssue(
          'INVALID_VALUE',
          '$.$schema',
          'Invalid "$schema": must be a non-empty string without control characters (exit code 2).',
        ),
      );
    }
  }

  if (!Object.hasOwn(input, 'version')) {
    issues.push(
      makeIssue(
        'MISSING_REQUIRED',
        '$.version',
        'Missing required field "version": 1 (exit code 2).',
      ),
    );
  } else if (input.version !== CONFIG_SCHEMA_VERSION) {
    issues.push(
      makeIssue(
        'INVALID_VALUE',
        '$.version',
        `Unsupported config version; expected ${CONFIG_SCHEMA_VERSION} (exit code 2).`,
      ),
    );
  }

  let profile: PolicyProfile | undefined;
  if (Object.hasOwn(input, 'profile') && input.profile !== undefined) {
    if (typeof input.profile !== 'string' || !PROFILE_SET.has(input.profile)) {
      issues.push(
        makeIssue(
          'INVALID_VALUE',
          '$.profile',
          `Invalid profile; expected one of ${POLICY_PROFILES.join(', ')} (exit code 2).`,
        ),
      );
    } else {
      profile = input.profile as PolicyProfile;
    }
  }

  let criticalPaths: string[] | undefined;
  if (Object.hasOwn(input, 'criticalPaths') && input.criticalPaths !== undefined) {
    criticalPaths = validatePathArray(input.criticalPaths, '$.criticalPaths', 1, 3, issues);
  }

  let expectConfig: CrawlVetConfigExpect | undefined;
  if (Object.hasOwn(input, 'expect') && input.expect !== undefined) {
    if (!isPlainObject(input.expect)) {
      issues.push(
        makeIssue('INVALID_TYPE', '$.expect', 'Expected "expect" to be an object (exit code 2).'),
      );
    } else {
      checkAllowedKeys(input.expect, '$.expect', EXPECT_ALLOWED_KEYS, issues);

      let canonicalHost: string | undefined;
      if (
        Object.hasOwn(input.expect, 'canonicalHost') &&
        input.expect.canonicalHost !== undefined
      ) {
        const rawHost = input.expect.canonicalHost;
        if (typeof rawHost !== 'string') {
          issues.push(
            makeIssue(
              'INVALID_TYPE',
              '$.expect.canonicalHost',
              'Expected "canonicalHost" to be a string.',
            ),
          );
        } else if (!isValidCanonicalHost(rawHost)) {
          issues.push(
            makeIssue(
              'INVALID_VALUE',
              '$.expect.canonicalHost',
              `Invalid canonicalHost '${rawHost}': expected a lowercase ASCII DNS hostname with no scheme, port, path, slash, IP literal, query, or fragment.`,
            ),
          );
        } else {
          canonicalHost = rawHost;
        }
      }

      let indexablePaths: string[] | undefined;
      if (
        Object.hasOwn(input.expect, 'indexablePaths') &&
        input.expect.indexablePaths !== undefined
      ) {
        indexablePaths = validatePathArray(
          input.expect.indexablePaths,
          '$.expect.indexablePaths',
          0,
          3,
          issues,
        );
        if (indexablePaths !== undefined && indexablePaths.length > 0) {
          const allowedSet = new Set(criticalPaths ?? []);
          for (let i = 0; i < indexablePaths.length; i += 1) {
            const p = indexablePaths[i];
            if (p !== undefined && !allowedSet.has(p)) {
              issues.push(
                makeIssue(
                  'INVALID_SUBSET',
                  `$.expect.indexablePaths[${i}]`,
                  `indexablePaths entry '${p}' must also appear in criticalPaths (exit code 2).`,
                ),
              );
            }
          }
        }
      }

      let robots: Partial<Record<CanonicalRobotsToken, RobotsExpectation>> | undefined;
      if (Object.hasOwn(input.expect, 'robots') && input.expect.robots !== undefined) {
        if (!isPlainObject(input.expect.robots)) {
          issues.push(
            makeIssue(
              'INVALID_TYPE',
              '$.expect.robots',
              'Expected "expect.robots" to be an object.',
            ),
          );
        } else {
          checkAllowedKeys(input.expect.robots, '$.expect.robots', CANONICAL_ROBOTS_SET, issues);
          const validatedRobots: Partial<Record<CanonicalRobotsToken, RobotsExpectation>> = {};
          for (const key of Object.getOwnPropertyNames(input.expect.robots)) {
            if (!CANONICAL_ROBOTS_SET.has(key)) continue;
            const rawValue = input.expect.robots[key];
            if (typeof rawValue !== 'string' || !ROBOTS_EXPECTATION_SET.has(rawValue)) {
              issues.push(
                makeIssue(
                  'INVALID_VALUE',
                  `$.expect.robots.${key}`,
                  `Invalid robots expectation for '${key}'; expected one of ${ROBOTS_EXPECTATIONS.join(', ')}.`,
                ),
              );
              continue;
            }
            validatedRobots[key as CanonicalRobotsToken] = rawValue as RobotsExpectation;
          }
          robots = validatedRobots;
        }
      }

      let adsTxt: { readonly requiredLines?: readonly string[] } | undefined;
      if (Object.hasOwn(input.expect, 'adsTxt') && input.expect.adsTxt !== undefined) {
        if (!isPlainObject(input.expect.adsTxt)) {
          issues.push(
            makeIssue(
              'INVALID_TYPE',
              '$.expect.adsTxt',
              'Expected "expect.adsTxt" to be an object.',
            ),
          );
        } else {
          checkAllowedKeys(input.expect.adsTxt, '$.expect.adsTxt', ADS_TXT_ALLOWED_KEYS, issues);
          if (
            Object.hasOwn(input.expect.adsTxt, 'requiredLines') &&
            input.expect.adsTxt.requiredLines !== undefined
          ) {
            const rawLines = input.expect.adsTxt.requiredLines;
            if (!Array.isArray(rawLines)) {
              issues.push(
                makeIssue(
                  'INVALID_TYPE',
                  '$.expect.adsTxt.requiredLines',
                  'Expected "requiredLines" to be an array of ads.txt seller record lines.',
                ),
              );
            } else {
              const seen = new Set<string>();
              const validLines: string[] = [];
              for (let i = 0; i < rawLines.length; i += 1) {
                const rawLine = rawLines[i];
                const itemPath = `$.expect.adsTxt.requiredLines[${i}]`;
                if (typeof rawLine !== 'string') {
                  issues.push(
                    makeIssue('INVALID_TYPE', itemPath, `Expected a string at ${itemPath}.`),
                  );
                  continue;
                }
                if (rawLine !== rawLine.trim()) {
                  issues.push(
                    makeIssue(
                      'INVALID_VALUE',
                      itemPath,
                      `ads.txt seller line at ${itemPath} must not have leading or trailing whitespace.`,
                    ),
                  );
                  continue;
                }
                const parsed = parseAdsTxtSellerLine(rawLine);
                if (parsed === null) {
                  issues.push(
                    makeIssue(
                      'INVALID_VALUE',
                      itemPath,
                      `Invalid ads.txt seller line '${rawLine}': expected 'domain, publisherId, DIRECT|RESELLER[, certAuthorityId]'.`,
                    ),
                  );
                  continue;
                }
                const key = adsTxtExactKey(parsed);
                if (seen.has(key)) {
                  issues.push(
                    makeIssue(
                      'DUPLICATE_VALUE',
                      itemPath,
                      `Duplicate ads.txt seller line '${rawLine}' at ${itemPath}.`,
                    ),
                  );
                  continue;
                }
                seen.add(key);
                validLines.push(rawLine);
              }
              adsTxt = { requiredLines: validLines };
            }
          } else {
            adsTxt = {};
          }
        }
      }

      expectConfig = {
        ...(canonicalHost !== undefined ? { canonicalHost } : {}),
        ...(indexablePaths !== undefined ? { indexablePaths } : {}),
        ...(robots !== undefined ? { robots } : {}),
        ...(adsTxt !== undefined ? { adsTxt } : {}),
      };
    }
  }

  let ignore: IgnoreRule[] | undefined;
  if (Object.hasOwn(input, 'ignore') && input.ignore !== undefined) {
    if (!Array.isArray(input.ignore)) {
      issues.push(makeIssue('INVALID_TYPE', '$.ignore', 'Expected "ignore" to be an array.'));
    } else {
      if (input.ignore.length > CHECK_COUNT) {
        issues.push(
          makeIssue(
            'INVALID_LENGTH',
            '$.ignore',
            `Expected at most ${CHECK_COUNT} ignore entries, received ${input.ignore.length}.`,
          ),
        );
      }
      const seenIds = new Set<number>();
      const validRules: IgnoreRule[] = [];
      for (let i = 0; i < input.ignore.length; i += 1) {
        const entry = input.ignore[i];
        const entryPath = `$.ignore[${i}]`;
        if (!isPlainObject(entry)) {
          issues.push(makeIssue('INVALID_TYPE', entryPath, `Expected an object at ${entryPath}.`));
          continue;
        }
        checkAllowedKeys(entry, entryPath, IGNORE_ALLOWED_KEYS, issues);

        let checkId: CheckId | undefined;
        if (!Object.hasOwn(entry, 'checkId')) {
          issues.push(
            makeIssue(
              'MISSING_REQUIRED',
              `${entryPath}.checkId`,
              `Missing required "checkId" at ${entryPath}.`,
            ),
          );
        } else if (
          typeof entry.checkId !== 'number' ||
          !Number.isInteger(entry.checkId) ||
          !VALID_CHECK_ID_SET.has(entry.checkId)
        ) {
          issues.push(
            makeIssue(
              'INVALID_VALUE',
              `${entryPath}.checkId`,
              `Invalid checkId at ${entryPath}.checkId; expected an integer 1..${CHECK_COUNT}.`,
            ),
          );
        } else if (seenIds.has(entry.checkId)) {
          issues.push(
            makeIssue(
              'DUPLICATE_VALUE',
              `${entryPath}.checkId`,
              `Duplicate ignore entry for checkId ${entry.checkId}.`,
            ),
          );
        } else {
          seenIds.add(entry.checkId);
          checkId = entry.checkId as CheckId;
        }

        let reason: string | undefined;
        if (!Object.hasOwn(entry, 'reason')) {
          issues.push(
            makeIssue(
              'MISSING_REQUIRED',
              `${entryPath}.reason`,
              `Missing required "reason" at ${entryPath}.`,
            ),
          );
        } else if (typeof entry.reason !== 'string') {
          issues.push(
            makeIssue(
              'INVALID_TYPE',
              `${entryPath}.reason`,
              `Expected a string reason at ${entryPath}.reason.`,
            ),
          );
        } else if (hasControlChar(entry.reason)) {
          issues.push(
            makeIssue(
              'INVALID_VALUE',
              `${entryPath}.reason`,
              `Ignore reason at ${entryPath}.reason must not contain control characters.`,
            ),
          );
        } else {
          const trimmed = entry.reason.trim();
          if (
            trimmed.length < MIN_IGNORE_REASON_LENGTH ||
            trimmed.length > MAX_IGNORE_REASON_LENGTH
          ) {
            issues.push(
              makeIssue(
                'INVALID_LENGTH',
                `${entryPath}.reason`,
                `Ignore reason at ${entryPath}.reason must have trimmed length ${MIN_IGNORE_REASON_LENGTH}..${MAX_IGNORE_REASON_LENGTH} chars.`,
              ),
            );
          } else if (entry.reason.length > MAX_IGNORE_REASON_LENGTH) {
            issues.push(
              makeIssue(
                'INVALID_LENGTH',
                `${entryPath}.reason`,
                `Ignore reason at ${entryPath}.reason must not exceed ${MAX_IGNORE_REASON_LENGTH} chars.`,
              ),
            );
          } else {
            reason = trimmed;
          }
        }

        if (checkId !== undefined && reason !== undefined) {
          validRules.push({ checkId, reason });
        }
      }
      ignore = validRules;
    }
  }

  let policyConfig: CrawlVetConfigPolicy | undefined;
  if (Object.hasOwn(input, 'policy') && input.policy !== undefined) {
    if (!isPlainObject(input.policy)) {
      issues.push(makeIssue('INVALID_TYPE', '$.policy', 'Expected "policy" to be an object.'));
    } else {
      checkAllowedKeys(input.policy, '$.policy', POLICY_ALLOWED_KEYS, issues);
      let failOn: PolicyFailOn | undefined;
      if (Object.hasOwn(input.policy, 'failOn') && input.policy.failOn !== undefined) {
        if (typeof input.policy.failOn !== 'string' || !FAIL_ON_SET.has(input.policy.failOn)) {
          issues.push(
            makeIssue(
              'INVALID_VALUE',
              '$.policy.failOn',
              `Invalid policy.failOn; expected one of ${POLICY_FAIL_ON_VALUES.join(', ')}.`,
            ),
          );
        } else {
          failOn = input.policy.failOn as PolicyFailOn;
        }
      }
      let coverageLoss: CoverageLossPolicy | undefined;
      if (Object.hasOwn(input.policy, 'coverageLoss') && input.policy.coverageLoss !== undefined) {
        if (
          typeof input.policy.coverageLoss !== 'string' ||
          !COVERAGE_LOSS_SET.has(input.policy.coverageLoss)
        ) {
          issues.push(
            makeIssue(
              'INVALID_VALUE',
              '$.policy.coverageLoss',
              `Invalid policy.coverageLoss; expected one of ${COVERAGE_LOSS_VALUES.join(', ')}.`,
            ),
          );
        } else {
          coverageLoss = input.policy.coverageLoss as CoverageLossPolicy;
        }
      }
      policyConfig = {
        ...(failOn !== undefined ? { failOn } : {}),
        ...(coverageLoss !== undefined ? { coverageLoss } : {}),
      };
    }
  }

  if (issues.length > 0) {
    return {
      ok: false,
      exitCode: 2,
      config: null,
      issues,
    };
  }

  const normalized: CrawlVetConfig = {
    version: CONFIG_SCHEMA_VERSION,
    ...(profile !== undefined ? { profile } : {}),
    ...(criticalPaths !== undefined ? { criticalPaths } : {}),
    ...(expectConfig !== undefined ? { expect: expectConfig } : {}),
    ...(ignore !== undefined ? { ignore } : {}),
    ...(policyConfig !== undefined ? { policy: policyConfig } : {}),
  };

  return {
    ok: true,
    exitCode: 0,
    config: normalized,
    issues: [],
  };
}

/**
 * Resolve the effective policy using strict precedence: `CLI > config > profile`.
 *
 * Profile defaults:
 * - `ci`: `failOn: 'fail'`, `coverageLoss: 'warn'`
 * - `auto`, `saas`, `publisher`, `docs`: `failOn: 'never'`, `coverageLoss: 'warn'`
 */
export function resolveEffectivePolicy(
  cliFlags: CliPolicyFlags = {},
  config?: CrawlVetConfig,
  fallbackProfile: PolicyProfile = 'auto',
): EffectivePolicy {
  const profileSource: 'cli' | 'config' | 'profile' =
    cliFlags.profile !== undefined ? 'cli' : config?.profile !== undefined ? 'config' : 'profile';
  const profile: PolicyProfile = cliFlags.profile ?? config?.profile ?? fallbackProfile;

  const defaults = PROFILE_DEFAULTS[profile];

  const failOnSource: 'cli' | 'config' | 'profile' =
    cliFlags.failOn !== undefined
      ? 'cli'
      : config?.policy?.failOn !== undefined
        ? 'config'
        : 'profile';
  const failOn: EffectiveFailOn = cliFlags.failOn ?? config?.policy?.failOn ?? defaults.failOn;

  const coverageLossSource: 'cli' | 'config' | 'profile' =
    cliFlags.coverageLoss !== undefined
      ? 'cli'
      : config?.policy?.coverageLoss !== undefined
        ? 'config'
        : 'profile';
  const coverageLoss: CoverageLossPolicy =
    cliFlags.coverageLoss ?? config?.policy?.coverageLoss ?? defaults.coverageLoss;

  const adsTxtRequiredLines: AdsTxtSellerLine[] = [];
  for (const rawLine of config?.expect?.adsTxt?.requiredLines ?? []) {
    const parsed = parseAdsTxtSellerLine(rawLine);
    if (parsed !== null) {
      adsTxtRequiredLines.push(Object.freeze(parsed));
    }
  }

  const robots: Partial<Record<CanonicalRobotsToken, RobotsExpectation>> = {};
  if (config?.expect?.robots !== undefined) {
    for (const token of CANONICAL_ROBOTS_TOKENS) {
      const expectation = config.expect.robots[token];
      if (expectation !== undefined) {
        robots[token] = expectation;
      }
    }
  }

  const ignore: IgnoreRule[] = (config?.ignore ?? []).map((rule) =>
    Object.freeze({ checkId: rule.checkId, reason: rule.reason.trim() }),
  );

  return Object.freeze({
    profile,
    failOn,
    coverageLoss,
    criticalPaths: Object.freeze([...(config?.criticalPaths ?? [])]),
    expect: Object.freeze({
      ...(config?.expect?.canonicalHost !== undefined
        ? { canonicalHost: config.expect.canonicalHost }
        : {}),
      indexablePaths: Object.freeze([...(config?.expect?.indexablePaths ?? [])]),
      robots: Object.freeze(robots),
      adsTxtRequiredLines: Object.freeze(adsTxtRequiredLines),
    }),
    ignore: Object.freeze(ignore),
    sources: Object.freeze({
      profile: profileSource,
      failOn: failOnSource,
      coverageLoss: coverageLossSource,
    }),
    allowLocalLockedByConfig: false,
    maxRequestsCeiling: 10,
    respectRobotsTxt: true,
    ssrfGuardEnabled: true,
  });
}

function normalizeHostForComparison(host: string): string {
  let normalized = host.trim().toLowerCase();
  while (normalized.endsWith('.')) normalized = normalized.slice(0, -1);
  return normalized;
}

function normalizePathForComparison(raw: string): string {
  const trimmed = raw.trim();
  let path = trimmed;
  try {
    const parsed = new URL(trimmed);
    path = parsed.pathname;
  } catch {
    path = trimmed.split(/[?#]/)[0] ?? trimmed;
  }
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/\/{2,}/g, '/');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return path === '' ? '/' : path;
}

function stripAdsTxtComment(raw: string): string {
  const hashIndex = raw.indexOf('#');
  return (hashIndex === -1 ? raw : raw.slice(0, hashIndex)).trim();
}

function adsTxtRecordMatches(required: AdsTxtSellerLine, observed: AdsTxtSellerLine): boolean {
  if (required.domain.toLowerCase() !== observed.domain.toLowerCase()) return false;
  if (required.publisherId.toLowerCase() !== observed.publisherId.toLowerCase()) return false;
  if (required.relationship !== observed.relationship) return false;
  if (required.certAuthorityId !== undefined) {
    return (
      observed.certAuthorityId !== undefined &&
      required.certAuthorityId.toLowerCase() === observed.certAuthorityId.toLowerCase()
    );
  }
  return true;
}

function collectObservedAdsTxtRecords(input: PolicyCheckReportInput):
  | { readonly available: false; readonly reason: string }
  | {
      readonly available: true;
      readonly records: readonly AdsTxtSellerLine[];
    } {
  const check8 = input.results.find((result) => result.id === 8);
  if (check8 !== undefined && (check8.status === 'UNKNOWN' || check8.status === 'NOT_APPLICABLE')) {
    return {
      available: false,
      reason: `coverageGap: Check 8 (ads.txt reachable) is ${check8.status}; required seller lines could not be verified.`,
    };
  }
  if (input.adsTxt?.fetched === false) {
    return {
      available: false,
      reason:
        'coverageGap: ads.txt was not fetched or was unreachable; required seller lines could not be verified.',
    };
  }

  const rawSource = input.adsTxtLines ?? input.adsTxt?.records ?? input.adsTxt?.lines;
  if (rawSource === undefined) {
    return {
      available: false,
      reason:
        'coverageGap: ads.txt seller lines were not supplied; required seller lines could not be verified.',
    };
  }

  const records: AdsTxtSellerLine[] = [];
  for (const item of rawSource) {
    if (typeof item === 'string') {
      const cleaned = stripAdsTxtComment(item);
      if (cleaned === '' || cleaned.includes('=')) continue;
      const parsed = parseAdsTxtSellerLine(cleaned);
      if (parsed !== null) records.push(parsed);
      continue;
    }
    if (
      typeof item.domain === 'string' &&
      typeof item.publisherId === 'string' &&
      (item.relationship === 'DIRECT' || item.relationship === 'RESELLER')
    ) {
      records.push({
        domain: item.domain.trim().toLowerCase(),
        publisherId: item.publisherId.trim(),
        relationship: item.relationship,
        ...(item.certAuthorityId !== undefined
          ? { certAuthorityId: item.certAuthorityId.trim() }
          : {}),
      });
    }
  }
  return { available: true, records };
}

function isDiffInput(input: PolicyEvaluationInput): input is PolicyDiffInput {
  return 'comparable' in input && 'changes' in input;
}

function findMatchingPage(
  pages: readonly PolicyPageInput[],
  expectedPath: string,
): PolicyPageInput | undefined {
  const target = normalizePathForComparison(expectedPath);
  for (const page of pages) {
    if (normalizePathForComparison(page.requested) === target) return page;
  }
  for (const page of pages) {
    if (page.finalUrl !== undefined && normalizePathForComparison(page.finalUrl) === target) {
      return page;
    }
  }
  return undefined;
}

function lookupRobotsExpectation(
  policy: EffectivePolicy,
  botName: string,
): RobotsExpectation | undefined {
  const lowered = botName.trim().toLowerCase();
  for (const token of CANONICAL_ROBOTS_TOKENS) {
    if (token.toLowerCase() === lowered) {
      return policy.expect.robots[token];
    }
  }
  return undefined;
}

function evaluateCheckReport(
  input: PolicyCheckReportInput,
  policy: EffectivePolicy,
): PolicyEvaluation {
  const ignoreByCheckId = new Map<number, IgnoreRule>();
  for (const rule of policy.ignore) {
    ignoreByCheckId.set(rule.checkId, rule);
  }

  const triggeredBy: string[] = [];
  const expectationViolations: ExpectationViolation[] = [];
  const ignoredFindings: IgnoredFinding[] = [];
  const coverageLossWarnings: string[] = [];
  const unverifiedExpectations: string[] = [];

  let unknownCheckCount = 0;

  // Never mutate input statuses; record ignored findings separately with raw status & evidence.
  for (const result of input.results) {
    if (result.status === 'UNKNOWN') unknownCheckCount += 1;
    const ignoreRule = ignoreByCheckId.get(result.id);
    if (ignoreRule !== undefined && (result.status === 'WARN' || result.status === 'FAIL')) {
      ignoredFindings.push({
        checkId: result.id as CheckId,
        originalStatus: result.status,
        reason: ignoreRule.reason,
        evidence: [...(result.evidence ?? [])],
      });
      continue;
    }
    if (
      result.status === 'PASS' ||
      result.status === 'UNKNOWN' ||
      result.status === 'NOT_APPLICABLE'
    ) {
      continue;
    }
    if (policy.failOn === 'fail' && result.status === 'FAIL') {
      triggeredBy.push(`check:${result.id}:FAIL`);
    } else if (policy.failOn === 'warn' && (result.status === 'FAIL' || result.status === 'WARN')) {
      triggeredBy.push(`check:${result.id}:${result.status}`);
    }
  }

  // Evaluate expect.canonicalHost.
  if (policy.expect.canonicalHost !== undefined) {
    const expected = normalizeHostForComparison(policy.expect.canonicalHost);
    const rawObserved = input.canonicalization?.canonicalHost;
    if (typeof rawObserved !== 'string' || rawObserved.trim() === '') {
      unverifiedExpectations.push(
        `canonicalHost '${expected}' could not be verified (canonicalization.canonicalHost was not observed).`,
      );
    } else {
      const observed = normalizeHostForComparison(rawObserved);
      if (observed !== expected) {
        expectationViolations.push({
          kind: 'canonicalHost',
          subject: 'canonicalHost',
          expected,
          observed,
          message: `Expected canonicalHost '${expected}', observed '${observed}'.`,
        });
      }
    }
  }

  // Evaluate expect.indexablePaths.
  if (policy.expect.indexablePaths.length > 0) {
    const pages = input.pages ?? [];
    for (const expectedPath of policy.expect.indexablePaths) {
      const page = findMatchingPage(pages, expectedPath);
      if (page === undefined) {
        unverifiedExpectations.push(
          `indexablePath '${expectedPath}' could not be verified (page was not sampled).`,
        );
        continue;
      }
      if (
        page.fetched === false ||
        page.robotsBlocked === true ||
        page.challenge === true ||
        page.paywall === true
      ) {
        unverifiedExpectations.push(
          `indexablePath '${expectedPath}' could not be verified (page was not fetched or was blocked).`,
        );
        continue;
      }
      const hasNoindex = page.hasNoindex ?? page.noindex;
      const status = page.status;
      if (typeof status === 'number' && status !== 200) {
        expectationViolations.push({
          kind: 'indexablePath',
          subject: expectedPath,
          expected: 'HTTP 200 and indexable',
          observed: `HTTP ${status}`,
          message: `Expected '${expectedPath}' to return HTTP 200 and remain indexable, observed HTTP ${status}.`,
        });
        continue;
      }
      if (hasNoindex === true) {
        expectationViolations.push({
          kind: 'indexablePath',
          subject: expectedPath,
          expected: 'indexable (no noindex)',
          observed: 'noindex=true',
          message: `Expected '${expectedPath}' to be indexable, observed noindex=true.`,
        });
        continue;
      }
      if (status === undefined || hasNoindex === undefined) {
        unverifiedExpectations.push(
          `indexablePath '${expectedPath}' could not be verified (status or indexability flag was not observed).`,
        );
      }
    }
  }

  // Evaluate expect.robots (observe never fails; intentional allow/disallow is verified).
  for (const token of CANONICAL_ROBOTS_TOKENS) {
    const expectation = policy.expect.robots[token];
    if (expectation === undefined || expectation === 'observe') continue;
    const bots = input.robots?.bots ?? [];
    const entry = bots.find((bot) => bot.bot.trim().toLowerCase() === token.toLowerCase());
    if (
      input.robots?.fetched === false ||
      entry === undefined ||
      entry.allowedHome === null ||
      entry.allowedHome === undefined
    ) {
      unverifiedExpectations.push(
        `robots expectation '${token}=${expectation}' could not be verified (robots.txt unavailable or bot status unknown).`,
      );
      continue;
    }
    const expectedAllowed = expectation === 'allow';
    if (entry.allowedHome !== expectedAllowed) {
      expectationViolations.push({
        kind: 'robots',
        subject: token,
        expected: expectation,
        observed: entry.allowedHome ? 'allow' : 'disallow',
        message: `Expected robots.txt to ${expectation} '${token}' on '/', observed ${entry.allowedHome ? 'allow' : 'disallow'}.`,
      });
    }
  }

  // Evaluate expect.adsTxt.requiredLines.
  if (policy.expect.adsTxtRequiredLines.length > 0) {
    const observedAdsTxt = collectObservedAdsTxtRecords(input);
    if (!observedAdsTxt.available) {
      unverifiedExpectations.push(observedAdsTxt.reason);
    } else {
      for (const required of policy.expect.adsTxtRequiredLines) {
        const matched = observedAdsTxt.records.some((record) =>
          adsTxtRecordMatches(required, record),
        );
        if (!matched) {
          const formatted = formatAdsTxtSellerLine(required);
          expectationViolations.push({
            kind: 'adsTxt',
            subject: formatted,
            expected: formatted,
            observed: 'missing',
            message: `Required ads.txt seller record not found: ${formatted}.`,
          });
        }
      }
    }
  }

  const failSuppressedByCli = policy.sources.failOn === 'cli' && policy.failOn === 'never';
  if (!failSuppressedByCli) {
    for (const violation of expectationViolations) {
      triggeredBy.push(`expect:${violation.kind}:${violation.subject}`);
    }
  }

  const shouldFail = !failSuppressedByCli && triggeredBy.length > 0;
  let reason: string;
  if (shouldFail) {
    reason = `Policy failed on ${triggeredBy.length} trigger(s): ${triggeredBy.join(', ')}.`;
  } else if (failSuppressedByCli && expectationViolations.length > 0) {
    reason = `Exit suppressed by CLI --fail-on never (${expectationViolations.length} expectation violation(s) recorded).`;
  } else if (unverifiedExpectations.length > 0) {
    reason = `Policy did not fail, but ${unverifiedExpectations.length} expectation(s) could not be verified.`;
  } else if (unknownCheckCount > 0) {
    reason = `Policy did not fail; ${unknownCheckCount} check(s) were UNKNOWN and not treated as PASS.`;
  } else if (ignoredFindings.length > 0) {
    reason = `Policy did not fail (${ignoredFindings.length} finding(s) ignored with documented reason).`;
  } else {
    reason = 'No policy triggers fired.';
  }

  return {
    shouldFail,
    exitCode: shouldFail ? 3 : 0,
    reason,
    triggeredBy,
    expectationViolations,
    ignoredFindings,
    coverageLossWarnings,
    unverifiedExpectations,
  };
}

function evaluateDiff(input: PolicyDiffInput, policy: EffectivePolicy): PolicyEvaluation {
  const ignoreByCheckId = new Map<number, IgnoreRule>();
  for (const rule of policy.ignore) {
    ignoreByCheckId.set(rule.checkId, rule);
  }

  const triggeredBy: string[] = [];
  const expectationViolations: ExpectationViolation[] = [];
  const ignoredFindings: IgnoredFinding[] = [];
  const coverageLossWarnings: string[] = [];
  const unverifiedExpectations: string[] = [];

  if (!input.comparable) {
    const label = input.reason ?? 'UNKNOWN';
    if (policy.coverageLoss === 'warn') {
      coverageLossWarnings.push(
        `Diff is not comparable (${label}); changes could not be evaluated.`,
      );
    }
    if (policy.failOn === 'any-change') {
      triggeredBy.push(`diff:not-comparable:${label}`);
    }
    const shouldFail = triggeredBy.length > 0;
    return {
      shouldFail,
      exitCode: shouldFail ? 3 : 0,
      reason: shouldFail
        ? `Policy failed because diff is not comparable (${label}).`
        : `Diff is not comparable (${label}); no recovery or pass status is claimed.`,
      triggeredBy,
      expectationViolations,
      ignoredFindings,
      coverageLossWarnings,
      unverifiedExpectations,
    };
  }

  for (const change of input.changes) {
    const ignoreRule = ignoreByCheckId.get(change.checkId);
    if (ignoreRule !== undefined) {
      if (change.classification !== 'UNCHANGED') {
        ignoredFindings.push({
          checkId: change.checkId as CheckId,
          originalStatus: change.to ?? 'UNKNOWN',
          reason: ignoreRule.reason,
          evidence: [
            change.reason ??
              `${change.classification}: ${change.from ?? 'UNKNOWN'} -> ${change.to ?? 'UNKNOWN'}`,
          ],
        });
      }
      continue;
    }

    switch (change.classification) {
      case 'REGRESSION':
        if (
          policy.failOn === 'regression' ||
          policy.failOn === 'any-change' ||
          policy.failOn === 'warn' ||
          (policy.failOn === 'fail' && change.to === 'FAIL')
        ) {
          triggeredBy.push(`diff:check:${change.checkId}:REGRESSION`);
        }
        break;
      case 'COVERAGE_LOST':
        if (policy.coverageLoss === 'warn') {
          coverageLossWarnings.push(
            `Coverage lost on check ${change.checkId}: ${change.from ?? 'UNKNOWN'} -> ${change.to ?? 'UNKNOWN'}.`,
          );
          if (policy.failOn === 'regression' || policy.failOn === 'any-change') {
            triggeredBy.push(`diff:check:${change.checkId}:COVERAGE_LOST`);
          }
        }
        break;
      case 'IMPROVEMENT':
      case 'COVERAGE_GAINED':
      case 'NOT_COMPARABLE':
        if (policy.failOn === 'any-change') {
          triggeredBy.push(`diff:check:${change.checkId}:${change.classification}`);
        }
        break;
      case 'UNCHANGED':
        break;
    }
  }

  for (const pageChange of input.pageChanges ?? []) {
    switch (pageChange.classification) {
      case 'REGRESSION':
        if (policy.failOn === 'regression' || policy.failOn === 'any-change') {
          triggeredBy.push(`diff:page:${pageChange.url}:${pageChange.field}:REGRESSION`);
        }
        break;
      case 'COVERAGE_LOST':
        if (policy.coverageLoss === 'warn') {
          coverageLossWarnings.push(
            `Coverage lost on page ${pageChange.url} (${pageChange.field}): ${pageChange.from ?? 'unknown'} -> ${pageChange.to ?? 'unknown'}.`,
          );
          if (policy.failOn === 'regression' || policy.failOn === 'any-change') {
            triggeredBy.push(`diff:page:${pageChange.url}:${pageChange.field}:COVERAGE_LOST`);
          }
        }
        break;
      case 'IMPROVEMENT':
      case 'COVERAGE_GAINED':
      case 'NOT_COMPARABLE':
        if (policy.failOn === 'any-change') {
          triggeredBy.push(
            `diff:page:${pageChange.url}:${pageChange.field}:${pageChange.classification}`,
          );
        }
        break;
    }
  }

  const failSuppressedByCli = policy.sources.failOn === 'cli' && policy.failOn === 'never';

  for (const botChange of input.botChanges ?? []) {
    const expectation = lookupRobotsExpectation(policy, botChange.bot);
    if (expectation === 'disallow' && botChange.to === false) {
      continue;
    }
    if (expectation === 'disallow' && botChange.to === true) {
      expectationViolations.push({
        kind: 'robots',
        subject: botChange.bot,
        expected: 'disallow',
        observed: 'allow',
        message: `Expected robots.txt to disallow '${botChange.bot}' on '/', observed allow.`,
      });
      if (!failSuppressedByCli) {
        triggeredBy.push(`expect:robots:${botChange.bot}`);
      }
      continue;
    }
    if (expectation === 'allow' && botChange.to === false) {
      expectationViolations.push({
        kind: 'robots',
        subject: botChange.bot,
        expected: 'allow',
        observed: 'disallow',
        message: `Expected robots.txt to allow '${botChange.bot}' on '/', observed disallow.`,
      });
      if (!failSuppressedByCli) {
        triggeredBy.push(`expect:robots:${botChange.bot}`);
      }
      continue;
    }
    if (expectation === 'observe') {
      continue;
    }

    switch (botChange.classification) {
      case 'REGRESSION':
        if (policy.failOn === 'regression' || policy.failOn === 'any-change') {
          triggeredBy.push(`diff:bot:${botChange.bot}:REGRESSION`);
        }
        break;
      case 'COVERAGE_LOST':
        if (policy.coverageLoss === 'warn') {
          coverageLossWarnings.push(
            `Coverage lost on bot ${botChange.bot}: ${String(botChange.from)} -> ${String(botChange.to)}.`,
          );
          if (policy.failOn === 'regression' || policy.failOn === 'any-change') {
            triggeredBy.push(`diff:bot:${botChange.bot}:COVERAGE_LOST`);
          }
        }
        break;
      case 'IMPROVEMENT':
      case 'COVERAGE_GAINED':
        if (policy.failOn === 'any-change') {
          triggeredBy.push(`diff:bot:${botChange.bot}:${botChange.classification}`);
        }
        break;
    }
  }

  const shouldFail = !failSuppressedByCli && triggeredBy.length > 0;
  let reason: string;
  if (shouldFail) {
    reason = `Diff policy failed on ${triggeredBy.length} trigger(s): ${triggeredBy.join(', ')}.`;
  } else if (failSuppressedByCli && expectationViolations.length > 0) {
    reason = `Exit suppressed by CLI --fail-on never (${expectationViolations.length} expectation violation(s) recorded).`;
  } else if (coverageLossWarnings.length > 0) {
    reason = `Diff policy did not fail, but ${coverageLossWarnings.length} coverage-loss warning(s) were recorded.`;
  } else if (ignoredFindings.length > 0) {
    reason = `Diff policy did not fail (${ignoredFindings.length} change(s) ignored with documented reason).`;
  } else {
    reason = 'No diff policy triggers fired.';
  }

  return {
    shouldFail,
    exitCode: shouldFail ? 3 : 0,
    reason,
    triggeredBy,
    expectationViolations,
    ignoredFindings,
    coverageLossWarnings,
    unverifiedExpectations,
  };
}

/**
 * Evaluate a resolved {@link EffectivePolicy} against either a check report or a report diff.
 * Preserves raw evidence without mutating inputs and never treats `UNKNOWN` or `NOT_APPLICABLE`
 * as `PASS` or verified coverage.
 *
 * @param input - Check report or before/after diff object to evaluate.
 * @param policy - Resolved policy produced by {@link resolveEffectivePolicy}.
 * @returns Policy evaluation result with `shouldFail`, `exitCode` (`0 | 3`), and diagnostics.
 */
export function evaluatePolicy(
  input: PolicyEvaluationInput,
  policy: EffectivePolicy,
): PolicyEvaluation {
  if (isDiffInput(input)) {
    return evaluateDiff(input, policy);
  }
  return evaluateCheckReport(input, policy);
}
