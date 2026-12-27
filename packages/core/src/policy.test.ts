import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CANONICAL_ROBOTS_TOKENS,
  type CrawlVetConfig,
  evaluatePolicy,
  POLICY_PROFILES,
  type PolicyCheckReportInput,
  type PolicyDiffInput,
  parseAdsTxtSellerLine,
  resolveEffectivePolicy,
  validateConfig,
} from './policy.ts';

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = join(here, '../../../schemas/config.v1.schema.json');

function makeReport(overrides: Partial<PolicyCheckReportInput> = {}): PolicyCheckReportInput {
  return {
    results: [
      { id: 1, key: 'homepage-https', status: 'PASS', evidence: ['HTTP 200 over HTTPS'] },
      { id: 2, key: 'host-canonicalization', status: 'PASS', evidence: ['Redirects consistently'] },
      { id: 3, key: 'robots-access', status: 'PASS', evidence: ['robots.txt parsed'] },
      { id: 8, key: 'ads-txt-reachable', status: 'PASS', evidence: ['HTTP 200'] },
    ],
    canonicalization: { canonicalHost: 'example.com' },
    pages: [
      { requested: '/', fetched: true, status: 200, hasNoindex: false },
      { requested: '/pricing', fetched: true, status: 200, hasNoindex: false },
    ],
    robots: {
      fetched: true,
      bots: [
        { bot: 'Googlebot', allowedHome: true },
        { bot: 'AdsBot-Google', allowedHome: true },
        { bot: 'GPTBot', allowedHome: false },
      ],
    },
    adsTxt: { fetched: true, present: true },
    adsTxtLines: [
      '# primary seller',
      'google.com, pub-0000000000000001, DIRECT, f08c47fec0942fa0',
      'example-ssp.com, 12345, RESELLER',
    ],
    ...overrides,
  };
}

describe('schemas/config.v1.schema.json', () => {
  it('uses Draft 2020-12 and sets additionalProperties: false at root and nested objects', () => {
    const raw = JSON.parse(readFileSync(schemaPath, 'utf8')) as Record<string, unknown>;
    expect(raw.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(raw.$id).toBe('https://crawlvet.dev/schemas/config.v1.schema.json');
    expect(raw.additionalProperties).toBe(false);

    const props = raw.properties as Record<string, Record<string, unknown>>;
    expect(props.$schema).toEqual({ type: 'string', minLength: 1, maxLength: 512 });
    const expectSchema = props.expect;
    expect(expectSchema?.additionalProperties).toBe(false);
    const expectProps = expectSchema?.properties as Record<string, Record<string, unknown>>;
    expect(expectProps.robots?.additionalProperties).toBe(false);
    expect(expectProps.adsTxt?.additionalProperties).toBe(false);
    expect(Object.keys((expectProps.robots?.properties as Record<string, unknown>) ?? {})).toEqual([
      ...CANONICAL_ROBOTS_TOKENS,
    ]);
    expect((props.ignore?.items as Record<string, unknown>)?.additionalProperties).toBe(false);
    expect(props.policy?.additionalProperties).toBe(false);
  });

  it('compiles schema regex patterns that match valid and reject invalid config values', () => {
    const raw = JSON.parse(readFileSync(schemaPath, 'utf8')) as {
      properties: {
        expect: { properties: { canonicalHost: { pattern: string } } };
        ignore: { items: { properties: { reason: { pattern: string } } } };
      };
      $defs: {
        sameOriginPath: { pattern: string };
        adsTxtSellerLine: { pattern: string };
      };
    };

    const hostRe = new RegExp(raw.properties.expect.properties.canonicalHost.pattern);
    expect(hostRe.test('www.example.com')).toBe(true);
    expect(hostRe.test('sub.example.co.uk')).toBe(true);
    expect(hostRe.test('EXAMPLE.COM')).toBe(false);
    expect(hostRe.test('https://example.com')).toBe(false);
    expect(hostRe.test('example.com:443')).toBe(false);
    expect(hostRe.test('example.com/path')).toBe(false);
    expect(hostRe.test('127.0.0.1')).toBe(false);
    expect(hostRe.test('localhost')).toBe(false);

    const pathRe = new RegExp(raw.$defs.sameOriginPath.pattern);
    expect(pathRe.test('/')).toBe(true);
    expect(pathRe.test('/pricing')).toBe(true);
    expect(pathRe.test('/blog/post-1')).toBe(true);
    expect(pathRe.test('//evil.example/a')).toBe(false);
    expect(pathRe.test('http://example.com/a')).toBe(false);
    expect(pathRe.test('/has space')).toBe(false);
    expect(pathRe.test('/back\\slash')).toBe(false);
    expect(pathRe.test('/bad\npath')).toBe(false);

    const adsRe = new RegExp(raw.$defs.adsTxtSellerLine.pattern);
    expect(adsRe.test('google.com, pub-123, DIRECT, f08c47fec0942fa0')).toBe(true);
    expect(adsRe.test('example-ssp.com, 12345, reseller')).toBe(true);
    expect(adsRe.test('# comment')).toBe(false);
    expect(adsRe.test('CONTACT=ops@example.com')).toBe(false);
    expect(adsRe.test('google.com, pub-123, DIRECT,')).toBe(false);
    expect(adsRe.test('google.com, pub-123, UNKNOWN')).toBe(false);

    const reasonRe = new RegExp(raw.properties.ignore.items.properties.reason.pattern);
    expect(reasonRe.test('12345678')).toBe(true);
    expect(reasonRe.test('   12345678   ')).toBe(true);
    expect(reasonRe.test('   ab   ')).toBe(false);
    expect(reasonRe.test('line1\nline2long')).toBe(false);
  });
});

describe('parseAdsTxtSellerLine', () => {
  it('parses valid 3-field and 4-field IAB seller record lines case-insensitively', () => {
    expect(parseAdsTxtSellerLine('google.com, pub-123, direct')).toEqual({
      domain: 'google.com',
      publisherId: 'pub-123',
      relationship: 'DIRECT',
    });
    expect(parseAdsTxtSellerLine('EXCHANGE.EXAMPLE, 42-abc, reseller, f08c47fec0942fa0')).toEqual({
      domain: 'exchange.example',
      publisherId: '42-abc',
      relationship: 'RESELLER',
      certAuthorityId: 'f08c47fec0942fa0',
    });
  });

  it('rejects comments, variables, extra/missing commas, invalid domains, whitespace, and control chars', () => {
    const invalidLines = [
      '',
      '   ',
      '# google.com, pub-123, DIRECT',
      'google.com, pub-123, DIRECT # inline comment',
      'CONTACT=ops@example.com',
      'google.com, pub-123',
      'google.com, pub-123, DIRECT,',
      'google.com, pub-123, DIRECT, cert1, extra',
      'google.com, pub-123, UNKNOWN',
      'localhost, pub-123, DIRECT',
      '127.0.0.1, pub-123, DIRECT',
      '-bad.example.com, pub-123, DIRECT',
      'google.com, pub 123, DIRECT',
      'google.com, pub-123, DIRECT, bad cert',
      'google.com, pub-123, DIRECT\n',
      'google.com, pub-123, DIRECT\u0000',
    ];
    for (const line of invalidLines) {
      expect(parseAdsTxtSellerLine(line), line).toBeNull();
    }
  });
});

describe('validateConfig', () => {
  it('accepts a minimal valid config', () => {
    const res = validateConfig({ version: 1 });
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    if (res.ok) {
      expect(res.config).toEqual({ version: 1 });
    }
  });

  it('accepts and ignores valid optional $schema while rejecting invalid $schema and unknown keys', () => {
    const valid = validateConfig({
      $schema: './node_modules/crawlvet/schemas/config.v1.schema.json',
      version: 1,
    });
    expect(valid.ok).toBe(true);
    expect(valid.exitCode).toBe(0);
    if (valid.ok) {
      expect(valid.config).toEqual({ version: 1 });
      expect('$schema' in valid.config).toBe(false);
    }

    for (const badSchema of ['', '   ', 123, 'a'.repeat(513), 'bad\nschema']) {
      const res = validateConfig({ $schema: badSchema, version: 1 });
      expect(res.ok, String(badSchema)).toBe(false);
      expect(res.exitCode, String(badSchema)).toBe(2);
      expect(res.issues[0]?.path).toBe('$.$schema');
    }

    const unknown = validateConfig({ version: 1, unknownKey: true });
    expect(unknown.ok).toBe(false);
    expect(unknown.exitCode).toBe(2);
    expect(unknown.issues[0]?.code).toBe('UNKNOWN_KEY');
  });

  it('accepts a full valid config with all supported sections', () => {
    const input: CrawlVetConfig = {
      version: 1,
      profile: 'publisher',
      criticalPaths: ['/', '/pricing', '/blog/post-1'],
      expect: {
        canonicalHost: 'www.example.com',
        indexablePaths: ['/', '/pricing'],
        robots: {
          Googlebot: 'allow',
          'AdsBot-Google': 'allow',
          GPTBot: 'disallow',
          ClaudeBot: 'observe',
        },
        adsTxt: {
          requiredLines: [
            'google.com, pub-0000000000000001, DIRECT, f08c47fec0942fa0',
            'example-ssp.com, 12345, RESELLER',
          ],
        },
      },
      ignore: [
        { checkId: 12, reason: 'Structured data is intentionally omitted on landing page.' },
      ],
      policy: {
        failOn: 'regression',
        coverageLoss: 'warn',
      },
    };
    const res = validateConfig(input);
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    if (res.ok) {
      expect(res.config).toEqual(input);
    }
  });

  it('rejects non-object configs and missing/wrong version', () => {
    for (const bad of [null, 'config', [], 42, {}, { version: 2 }, { version: '1' }]) {
      const res = validateConfig(bad);
      expect(res.ok).toBe(false);
      expect(res.exitCode).toBe(2);
      expect(res.issues.every((issue) => issue.exitCode === 2)).toBe(true);
    }
  });

  it('rejects unknown root and nested keys', () => {
    const rootUnknown = validateConfig({ version: 1, extra: true });
    expect(rootUnknown.ok).toBe(false);
    expect(rootUnknown.issues[0]?.code).toBe('UNKNOWN_KEY');

    const nestedUnknown = validateConfig({
      version: 1,
      expect: { unknownExpect: true, adsTxt: { badKey: [] } },
      policy: { badPolicy: true },
      ignore: [{ checkId: 1, reason: 'Valid long ignore reason here.', extraField: 1 }],
    });
    expect(nestedUnknown.ok).toBe(false);
    expect(nestedUnknown.exitCode).toBe(2);
    expect(nestedUnknown.issues.map((i) => i.path)).toEqual(
      expect.arrayContaining([
        '$.expect.unknownExpect',
        '$.expect.adsTxt.badKey',
        '$.policy.badPolicy',
        '$.ignore[0].extraField',
      ]),
    );
  });

  it('rejects forbidden security-weakening keys with exitCode 2', () => {
    const forbidden = [
      'allowLocal',
      'allow_local',
      'ssrf',
      'disableSsrf',
      'bypassRobots',
      'maxRequests',
      'headers',
      'cookies',
      'proxy',
    ];
    for (const key of forbidden) {
      const res = validateConfig({ version: 1, [key]: true });
      expect(res.ok, key).toBe(false);
      expect(res.exitCode, key).toBe(2);
      expect(res.issues[0]?.code, key).toBe('FORBIDDEN_SECURITY_KEY');
      expect(res.issues[0]?.exitCode, key).toBe(2);
    }
  });

  it('rejects prototype pollution keys at root and nested objects', () => {
    const parsedRoot = JSON.parse('{"version":1,"__proto__":{"polluted":true}}') as unknown;
    const rootRes = validateConfig(parsedRoot);
    expect(rootRes.ok).toBe(false);
    expect(rootRes.exitCode).toBe(2);
    expect(rootRes.issues.some((i) => i.code === 'PROTOTYPE_POLLUTION_KEY')).toBe(true);

    const constructorRes = validateConfig({
      version: 1,
      expect: { constructor: { prototype: {} }, robots: JSON.parse('{"prototype":"allow"}') },
    });
    expect(constructorRes.ok).toBe(false);
    expect(constructorRes.exitCode).toBe(2);
    expect(
      constructorRes.issues.filter((i) => i.code === 'PROTOTYPE_POLLUTION_KEY').length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('validates profile, criticalPaths count/uniqueness/same-origin rules', () => {
    expect(validateConfig({ version: 1, profile: 'enterprise' }).ok).toBe(false);
    expect(validateConfig({ version: 1, criticalPaths: [] }).ok).toBe(false);
    expect(validateConfig({ version: 1, criticalPaths: ['/', '/a', '/b', '/c'] }).ok).toBe(false);
    expect(validateConfig({ version: 1, criticalPaths: ['/a', '/a'] }).ok).toBe(false);

    const badPaths = [
      'pricing',
      '//evil.example/a',
      'https://example.com/a',
      'http://example.com/a',
      '/has space',
      '/back\\slash',
      '/ctrl\nchar',
    ];
    for (const p of badPaths) {
      const res = validateConfig({ version: 1, criticalPaths: [p] });
      expect(res.ok, p).toBe(false);
      expect(res.exitCode).toBe(2);
    }
  });

  it('validates canonicalHost rejects scheme, port, path, slash, uppercase, and IP literals', () => {
    const badHosts = [
      'EXAMPLE.COM',
      'https://example.com',
      'example.com:443',
      'example.com/',
      'example.com/path',
      'example.com?a=1',
      'example.com#frag',
      '127.0.0.1',
      '192.168.1.1',
      '[::1]',
      'localhost',
      'example.com.',
    ];
    for (const host of badHosts) {
      const res = validateConfig({ version: 1, expect: { canonicalHost: host } });
      expect(res.ok, host).toBe(false);
      expect(res.exitCode).toBe(2);
    }
  });

  it('requires indexablePaths to be a subset of criticalPaths', () => {
    const missingCritical = validateConfig({
      version: 1,
      expect: { indexablePaths: ['/pricing'] },
    });
    expect(missingCritical.ok).toBe(false);
    expect(missingCritical.issues[0]?.code).toBe('INVALID_SUBSET');

    const notSubset = validateConfig({
      version: 1,
      criticalPaths: ['/'],
      expect: { indexablePaths: ['/', '/pricing'] },
    });
    expect(notSubset.ok).toBe(false);
    expect(notSubset.issues[0]?.code).toBe('INVALID_SUBSET');
  });

  it('rejects unknown robot tokens and invalid robot expectations', () => {
    const unknownBot = validateConfig({
      version: 1,
      expect: { robots: { RandomBot: 'allow' } },
    });
    expect(unknownBot.ok).toBe(false);
    expect(unknownBot.issues[0]?.code).toBe('UNKNOWN_KEY');

    const badExp = validateConfig({
      version: 1,
      expect: { robots: { Googlebot: 'block' } },
    });
    expect(badExp.ok).toBe(false);
    expect(badExp.issues[0]?.code).toBe('INVALID_VALUE');
  });

  it('rejects malformed, whitespace-padded, or duplicate ads.txt seller lines', () => {
    const invalid = validateConfig({
      version: 1,
      expect: { adsTxt: { requiredLines: ['not a valid line'] } },
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.issues[0]?.code).toBe('INVALID_VALUE');

    const padded = validateConfig({
      version: 1,
      expect: { adsTxt: { requiredLines: [' google.com, pub-1, DIRECT '] } },
    });
    expect(padded.ok).toBe(false);
    expect(padded.issues[0]?.code).toBe('INVALID_VALUE');

    const dup = validateConfig({
      version: 1,
      expect: {
        adsTxt: {
          requiredLines: ['google.com, pub-1, DIRECT', 'GOOGLE.COM, pub-1, direct'],
        },
      },
    });
    expect(dup.ok).toBe(false);
    expect(dup.issues[0]?.code).toBe('DUPLICATE_VALUE');
  });

  it('validates ignore checkId bounds, duplicates, and trimmed reason length 8..240', () => {
    expect(
      validateConfig({ version: 1, ignore: [{ checkId: 0, reason: 'Valid reason.' }] }).ok,
    ).toBe(false);
    expect(
      validateConfig({ version: 1, ignore: [{ checkId: 21, reason: 'Valid reason.' }] }).ok,
    ).toBe(false);
    expect(validateConfig({ version: 1, ignore: [{ checkId: 5, reason: '   short   ' }] }).ok).toBe(
      false,
    );
    expect(
      validateConfig({ version: 1, ignore: [{ checkId: 5, reason: 'x'.repeat(241) }] }).ok,
    ).toBe(false);
    expect(
      validateConfig({ version: 1, ignore: [{ checkId: 5, reason: 'line1\nline2long' }] }).ok,
    ).toBe(false);
    const dup = validateConfig({
      version: 1,
      ignore: [
        { checkId: 5, reason: 'First valid reason text.' },
        { checkId: 5, reason: 'Second valid reason text.' },
      ],
    });
    expect(dup.ok).toBe(false);
    expect(dup.issues.some((i) => i.code === 'DUPLICATE_VALUE')).toBe(true);
  });

  it('rejects invalid policy values', () => {
    expect(validateConfig({ version: 1, policy: { failOn: 'any-change' } }).ok).toBe(false);
    expect(validateConfig({ version: 1, policy: { coverageLoss: 'fail' } }).ok).toBe(false);
  });
});

describe('resolveEffectivePolicy', () => {
  it('enforces CLI > config > profile precedence and exposes hard security locks', () => {
    const config: CrawlVetConfig = {
      version: 1,
      profile: 'ci',
      policy: { failOn: 'warn', coverageLoss: 'ignore' },
    };

    const fromProfile = resolveEffectivePolicy({}, undefined, 'ci');
    expect(fromProfile.profile).toBe('ci');
    expect(fromProfile.failOn).toBe('fail');
    expect(fromProfile.coverageLoss).toBe('warn');
    expect(fromProfile.sources).toEqual({
      profile: 'profile',
      failOn: 'profile',
      coverageLoss: 'profile',
    });

    const fromConfig = resolveEffectivePolicy({}, config, 'saas');
    expect(fromConfig.profile).toBe('ci');
    expect(fromConfig.failOn).toBe('warn');
    expect(fromConfig.coverageLoss).toBe('ignore');
    expect(fromConfig.sources).toEqual({
      profile: 'config',
      failOn: 'config',
      coverageLoss: 'config',
    });

    const fromCli = resolveEffectivePolicy(
      { profile: 'docs', failOn: 'any-change', coverageLoss: 'warn' },
      config,
      'saas',
    );
    expect(fromCli.profile).toBe('docs');
    expect(fromCli.failOn).toBe('any-change');
    expect(fromCli.coverageLoss).toBe('warn');
    expect(fromCli.sources).toEqual({
      profile: 'cli',
      failOn: 'cli',
      coverageLoss: 'cli',
    });
    expect(fromCli.allowLocalLockedByConfig).toBe(false);
    expect(fromCli.maxRequestsCeiling).toBe(10);
    expect(fromCli.respectRobotsTxt).toBe(true);
    expect(fromCli.ssrfGuardEnabled).toBe(true);
  });

  it('uses safe failOn: never default for non-ci profiles', () => {
    for (const profile of POLICY_PROFILES) {
      const resolved = resolveEffectivePolicy({}, undefined, profile);
      expect(resolved.coverageLoss).toBe('warn');
      expect(resolved.failOn).toBe(profile === 'ci' ? 'fail' : 'never');
    }
  });
});

describe('evaluatePolicy (check reports)', () => {
  it('passes when intentional AI-bot disallow matches expect.robots and observe never fails', () => {
    const config: CrawlVetConfig = {
      version: 1,
      expect: {
        robots: {
          Googlebot: 'allow',
          GPTBot: 'disallow',
          ClaudeBot: 'observe',
        },
      },
    };
    const policy = resolveEffectivePolicy({}, config);
    const evaluation = evaluatePolicy(makeReport(), policy);
    expect(evaluation.shouldFail).toBe(false);
    expect(evaluation.exitCode).toBe(0);
    expect(evaluation.expectationViolations).toEqual([]);
  });

  it('fails expectation when robots allow/disallow does not match observed value', () => {
    const config: CrawlVetConfig = {
      version: 1,
      expect: {
        robots: {
          GPTBot: 'allow',
        },
      },
    };
    const policy = resolveEffectivePolicy({}, config);
    const evaluation = evaluatePolicy(makeReport(), policy);
    expect(evaluation.shouldFail).toBe(true);
    expect(evaluation.exitCode).toBe(3);
    expect(evaluation.expectationViolations).toEqual([
      expect.objectContaining({
        kind: 'robots',
        subject: 'GPTBot',
        expected: 'allow',
        observed: 'disallow',
      }),
    ]);
  });

  it('checks required ads.txt seller lines when present, missing, or unverified (coverageGap)', () => {
    const config: CrawlVetConfig = {
      version: 1,
      expect: {
        adsTxt: {
          requiredLines: [
            'google.com, pub-0000000000000001, DIRECT, f08c47fec0942fa0',
            'example-ssp.com, 12345, RESELLER',
          ],
        },
      },
    };
    const policy = resolveEffectivePolicy({}, config);

    const present = evaluatePolicy(makeReport(), policy);
    expect(present.shouldFail).toBe(false);
    expect(present.expectationViolations).toEqual([]);
    expect(present.unverifiedExpectations).toEqual([]);

    const missing = evaluatePolicy(
      makeReport({
        adsTxtLines: ['google.com, pub-0000000000000001, DIRECT, f08c47fec0942fa0'],
      }),
      policy,
    );
    expect(missing.shouldFail).toBe(true);
    expect(missing.exitCode).toBe(3);
    expect(missing.expectationViolations).toHaveLength(1);
    expect(missing.expectationViolations[0]?.kind).toBe('adsTxt');

    const unavailable = evaluatePolicy(
      makeReport({
        adsTxt: { fetched: false, present: false },
        adsTxtLines: undefined,
      }),
      policy,
    );
    expect(unavailable.shouldFail).toBe(false);
    expect(unavailable.exitCode).toBe(0);
    expect(unavailable.expectationViolations).toEqual([]);
    expect(unavailable.unverifiedExpectations.some((m) => m.includes('coverageGap'))).toBe(true);

    const unknownCheck8 = evaluatePolicy(
      makeReport({
        results: [{ id: 8, key: 'ads-txt-reachable', status: 'UNKNOWN', evidence: ['WAF'] }],
      }),
      policy,
    );
    expect(unknownCheck8.shouldFail).toBe(false);
    expect(unknownCheck8.expectationViolations).toEqual([]);
    expect(unknownCheck8.unverifiedExpectations.some((m) => m.includes('coverageGap'))).toBe(true);
  });

  it('matches optional certAuthorityId loosely when omitted and strictly when required', () => {
    const loosePolicy = resolveEffectivePolicy(
      {},
      {
        version: 1,
        expect: { adsTxt: { requiredLines: ['google.com, pub-0000000000000001, DIRECT'] } },
      },
    );
    expect(evaluatePolicy(makeReport(), loosePolicy).expectationViolations).toEqual([]);

    const strictPolicy = resolveEffectivePolicy(
      {},
      {
        version: 1,
        expect: {
          adsTxt: {
            requiredLines: ['google.com, pub-0000000000000001, DIRECT, f08c47fec0942fa0'],
          },
        },
      },
    );
    const missingCert = evaluatePolicy(
      makeReport({ adsTxtLines: ['google.com, pub-0000000000000001, DIRECT'] }),
      strictPolicy,
    );
    expect(missingCert.shouldFail).toBe(true);
    expect(missingCert.exitCode).toBe(3);
    expect(missingCert.expectationViolations).toHaveLength(1);
  });

  it('ignores FAIL/WARN without mutating raw status or dropping evidence', () => {
    const report = makeReport({
      results: [
        { id: 10, key: 'ad-script', status: 'FAIL', evidence: ['Ad script missing on /'] },
        { id: 11, key: 'analytics-tag', status: 'WARN', evidence: ['No GA4 tag seen'] },
      ],
    });
    const config: CrawlVetConfig = {
      version: 1,
      policy: { failOn: 'warn' },
      ignore: [
        { checkId: 10, reason: 'No ads run on the docs subdomain by design.' },
        { checkId: 11, reason: 'Analytics script loads only after consent.' },
      ],
    };
    const policy = resolveEffectivePolicy({}, config);
    const evaluation = evaluatePolicy(report, policy);

    expect(evaluation.shouldFail).toBe(false);
    expect(evaluation.exitCode).toBe(0);
    expect(evaluation.ignoredFindings).toEqual([
      {
        checkId: 10,
        originalStatus: 'FAIL',
        reason: 'No ads run on the docs subdomain by design.',
        evidence: ['Ad script missing on /'],
      },
      {
        checkId: 11,
        originalStatus: 'WARN',
        reason: 'Analytics script loads only after consent.',
        evidence: ['No GA4 tag seen'],
      },
    ]);
    // Raw input statuses remain completely untouched.
    expect(report.results[0]?.status).toBe('FAIL');
    expect(report.results[1]?.status).toBe('WARN');
  });

  it('evaluates canonicalHost and indexablePaths pass, fail, and unverified cases', () => {
    const config: CrawlVetConfig = {
      version: 1,
      criticalPaths: ['/', '/pricing'],
      expect: {
        canonicalHost: 'www.example.com',
        indexablePaths: ['/', '/pricing'],
      },
    };
    const policy = resolveEffectivePolicy({}, config);

    const failEval = evaluatePolicy(
      makeReport({
        canonicalization: { canonicalHost: 'example.com' },
        pages: [
          { requested: '/', fetched: true, status: 200, hasNoindex: true },
          { requested: '/pricing', fetched: true, status: 404, hasNoindex: false },
        ],
      }),
      policy,
    );
    expect(failEval.shouldFail).toBe(true);
    expect(failEval.exitCode).toBe(3);
    expect(failEval.expectationViolations.map((v) => v.kind)).toEqual([
      'canonicalHost',
      'indexablePath',
      'indexablePath',
    ]);

    const unverifiedEval = evaluatePolicy(
      makeReport({
        canonicalization: {},
        pages: [{ requested: '/', fetched: false, robotsBlocked: true }],
      }),
      policy,
    );
    expect(unverifiedEval.shouldFail).toBe(false);
    expect(unverifiedEval.unverifiedExpectations).toHaveLength(3);
    expect(unverifiedEval.reason).toContain('could not be verified');
  });

  it('never fails or falsely claims PASS for UNKNOWN and NOT_APPLICABLE checks', () => {
    const report = makeReport({
      results: [
        { id: 1, status: 'UNKNOWN', evidence: ['timeout'] },
        { id: 8, status: 'NOT_APPLICABLE', evidence: ['saas profile'] },
      ],
    });
    for (const failOn of ['fail', 'warn'] as const) {
      const policy = resolveEffectivePolicy({ failOn });
      const evaluation = evaluatePolicy(report, policy);
      expect(evaluation.shouldFail).toBe(false);
      expect(evaluation.exitCode).toBe(0);
      expect(evaluation.triggeredBy).toEqual([]);
      expect(evaluation.reason).toContain('UNKNOWN');
    }
  });

  it('respects explicit CLI --fail-on never while still reporting expectation violations', () => {
    const config: CrawlVetConfig = {
      version: 1,
      expect: { canonicalHost: 'www.example.com' },
    };
    const policy = resolveEffectivePolicy({ failOn: 'never' }, config);
    const evaluation = evaluatePolicy(makeReport(), policy);
    expect(evaluation.shouldFail).toBe(false);
    expect(evaluation.exitCode).toBe(0);
    expect(evaluation.expectationViolations).toHaveLength(1);
    expect(evaluation.reason).toContain('--fail-on never');
  });
});

describe('evaluatePolicy (diffs)', () => {
  it('fails on regressions and coverageLoss=warn, and suppresses coverageLoss when ignored', () => {
    const diff: PolicyDiffInput = {
      comparable: true,
      changes: [
        {
          checkId: 5,
          classification: 'COVERAGE_LOST',
          from: 'PASS',
          to: 'UNKNOWN',
          reason: 'WAF blocked run',
        },
      ],
    };

    const warnPolicy = resolveEffectivePolicy({ failOn: 'regression', coverageLoss: 'warn' });
    const warnEval = evaluatePolicy(diff, warnPolicy);
    expect(warnEval.shouldFail).toBe(true);
    expect(warnEval.exitCode).toBe(3);
    expect(warnEval.coverageLossWarnings).toHaveLength(1);

    const ignorePolicy = resolveEffectivePolicy({ failOn: 'regression', coverageLoss: 'ignore' });
    const ignoreEval = evaluatePolicy(diff, ignorePolicy);
    expect(ignoreEval.shouldFail).toBe(false);
    expect(ignoreEval.exitCode).toBe(0);
    expect(ignoreEval.coverageLossWarnings).toEqual([]);
  });

  it('triggers any-change on improvements and non-comparable diffs, while honoring intentional robot disallow', () => {
    const improvementDiff: PolicyDiffInput = {
      comparable: true,
      changes: [{ checkId: 13, classification: 'IMPROVEMENT', from: 'WARN', to: 'PASS' }],
      botChanges: [{ bot: 'GPTBot', from: true, to: false, classification: 'REGRESSION' }],
    };

    const config: CrawlVetConfig = {
      version: 1,
      expect: { robots: { GPTBot: 'disallow' } },
      policy: { failOn: 'regression' },
    };

    const regressionEval = evaluatePolicy(improvementDiff, resolveEffectivePolicy({}, config));
    expect(regressionEval.shouldFail).toBe(false);
    expect(regressionEval.exitCode).toBe(0);

    const anyChangeEval = evaluatePolicy(
      improvementDiff,
      resolveEffectivePolicy({ failOn: 'any-change' }, config),
    );
    expect(anyChangeEval.shouldFail).toBe(true);
    expect(anyChangeEval.exitCode).toBe(3);
    expect(anyChangeEval.triggeredBy).toEqual(['diff:check:13:IMPROVEMENT']);

    const notComparableDiff: PolicyDiffInput = {
      comparable: false,
      reason: 'DOMAIN_MISMATCH',
      changes: [],
    };
    const ncRegression = evaluatePolicy(
      notComparableDiff,
      resolveEffectivePolicy({ failOn: 'regression' }),
    );
    expect(ncRegression.shouldFail).toBe(false);
    expect(ncRegression.coverageLossWarnings).toHaveLength(1);

    const ncAnyChange = evaluatePolicy(
      notComparableDiff,
      resolveEffectivePolicy({ failOn: 'any-change' }),
    );
    expect(ncAnyChange.shouldFail).toBe(true);
    expect(ncAnyChange.exitCode).toBe(3);
  });

  it('preserves ignored diff regressions in ignoredFindings without exiting 3', () => {
    const diff: PolicyDiffInput = {
      comparable: true,
      changes: [
        {
          checkId: 10,
          classification: 'REGRESSION',
          from: 'PASS',
          to: 'FAIL',
          reason: 'Ad script removed intentionally.',
        },
      ],
    };
    const policy = resolveEffectivePolicy(
      {},
      {
        version: 1,
        policy: { failOn: 'regression' },
        ignore: [{ checkId: 10, reason: 'Ads disabled on this campaign landing path.' }],
      },
    );
    const evaluation = evaluatePolicy(diff, policy);
    expect(evaluation.shouldFail).toBe(false);
    expect(evaluation.exitCode).toBe(0);
    expect(evaluation.ignoredFindings).toEqual([
      {
        checkId: 10,
        originalStatus: 'FAIL',
        reason: 'Ads disabled on this campaign landing path.',
        evidence: ['Ad script removed intentionally.'],
      },
    ]);
  });
});
