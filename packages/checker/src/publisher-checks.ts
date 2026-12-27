/**
 * Registry checks 13–20. No network operations: evaluate only evidence already acquired
 * by the orchestrator. Never expose raw HTML, query strings, arbitrary script URLs or
 * publisher IDs.
 */
import { makeResult } from './check-base.ts';
import type { ChecksInput, PageProbe } from './checks.ts';
import { usableHtmlPage } from './page-evidence.ts';
import type { ExtractedHtml } from './parsers/html.ts';
import type { CheckResult, RedirectHop, UnknownReason } from './report.ts';

function hasAdSignals(input: ChecksInput): boolean {
  return input.pages.some(
    (p) =>
      p.extracted !== undefined &&
      (p.extracted.adsense.scriptFound || p.extracted.adNetworks.length > 0),
  );
}

type HtmlPage = PageProbe & {
  extracted: ExtractedHtml & { publisher: NonNullable<ExtractedHtml['publisher']> };
};

function usable(p: PageProbe): p is HtmlPage {
  return usableHtmlPage(p) && !!p.extracted.publisher;
}

function sameSite(url: string, domain: string): boolean {
  try {
    return (
      new URL(url).hostname.replace(/^www\./, '').replace(/\.$/, '') ===
      domain.replace(/^www\./, '')
    );
  } catch {
    return false;
  }
}

function content(p: PageProbe): boolean {
  try {
    return new URL(p.requested).pathname !== '/';
  } catch {
    return false;
  }
}

function nonHome(url: string | undefined, input: ChecksInput): boolean {
  if (!url || !sameSite(url, input.domain)) return false;
  try {
    const page = new URL(url);
    if (page.protocol !== 'https:' && page.protocol !== 'http:') return false;
    const path = page.pathname.replace(/\/+$/, '');
    // When the user checked a specific page URL, that page is the content sample.
    if (input.pageTarget) return !!path;
    const home = input.home.finalUrl;
    return (
      !!path &&
      (!home ||
        !sameSite(home, input.domain) ||
        path !== new URL(home).pathname.replace(/\/+$/, ''))
    );
  } catch {
    return false;
  }
}

type Sample = { rows: HtmlPage[]; incomplete: boolean };

function sample(input: ChecksInput, contentOnly = false): Sample {
  const scope = input.pages.filter((p) => !contentOnly || content(p));
  const rows = scope
    .filter(usable)
    .filter((p) =>
      contentOnly ? nonHome(p.finalUrl, input) : sameSite(p.finalUrl ?? p.requested, input.domain),
    );
  return { rows, incomplete: rows.length === 0 || rows.length !== scope.length };
}

// RFC 6797 section 6: one max-age, no duplicated directives, token/quoted-string values.
function hsts(raw: string | null | undefined): string {
  if (raw === undefined) return 'unmeasured';
  if (raw === null) return 'absent';
  const seen = new Set<string>();
  let age: string | undefined;
  const directive =
    /[ \t]*([!#$%&'*+.^_`|~a-z0-9-]+)(?:[ \t]*=[ \t]*("(?:[\t !#-[\]-~\x80-\xff]|\\[\t !-~\x80-\xff])*"|[!#$%&'*+.^_`|~a-z0-9-]+))?[ \t]*(?:;|$)/iy;
  for (let i = 0; i < raw.length; ) {
    if (raw[i] === ';' || raw[i] === ' ' || raw[i] === '\t') {
      i++;
      continue;
    }
    directive.lastIndex = i;
    const match = directive.exec(raw);
    const key = match?.[1]?.toLowerCase();
    if (!key || seen.has(key)) return 'malformed';
    i = directive.lastIndex;
    seen.add(key);
    const value = match?.[2];
    if (key === 'includesubdomains' && value !== undefined) return 'malformed';
    if (key === 'max-age') age = value?.replace(/^"|"$/g, '').replace(/\\(.)/g, '$1');
  }
  if (!age || !/^\d+$/.test(age)) return 'malformed';
  if (/^0+$/.test(age)) return 'disabled';
  return Number(age) < 86_400 ? 'short (under 1 day; local review threshold)' : 'enabled';
}

function transport(input: ChecksInput, pages: Sample): CheckResult {
  if (input.localMode) {
    return makeResult(13, 'NOT_APPLICABLE', [
      'loopback target: HTTPS & HSTS checks not applicable',
    ]);
  }
  const { home, canonicalization: c } = input;
  if (!home.ok || home.challenge || home.paywall || c.homepageOffSite || home.status !== 200) {
    const reason: UnknownReason =
      home.unknownReason ?? (home.challenge ? 'waf' : home.paywall ? 'paywall' : 'not_observed');
    return makeResult(13, 'UNKNOWN', ['No usable same-site homepage response.'], {
      unknownReason: reason,
    });
  }
  const mixed = pages.rows.reduce((n, p) => n + p.extracted.publisher.mixedScripts, 0);
  const policy = home.https ? hsts(home.hsts) : 'not HTTPS';
  const evidence = `Homepage HSTS: ${policy}; HTTP first hop: ${c.http}; mixed script URL(s): ${mixed} in ${pages.rows.length} complete HTML response(s).`;
  if (!home.https || mixed) return makeResult(13, 'FAIL', [evidence]);
  if (
    c.http === '200-no-redirect' ||
    c.http === 'redirect-elsewhere' ||
    (policy !== 'enabled' && policy !== 'unmeasured')
  )
    return makeResult(13, 'WARN', [evidence]);
  if (policy === 'enabled' && c.http === 'redirect-to-canonical' && !pages.incomplete) {
    return makeResult(13, 'PASS', [evidence]);
  }
  return makeResult(13, 'UNKNOWN', [evidence], {
    unknownReason: c.skipped ? 'budget' : 'not_observed',
  });
}

function stripQueryUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split('?')[0] ?? url;
  }
}

function formatRedirectChain(hops: readonly RedirectHop[], finalStatus?: number): string {
  const parts: string[] = [];
  for (const hop of hops) {
    const annotations: string[] = [];
    if (hop.temporary) annotations.push('temporary');
    if (hop.protocolDowngrade) annotations.push('https -> http downgrade');
    const statusText =
      annotations.length > 0 ? `${hop.status} ${annotations.join(', ')}` : String(hop.status);
    parts.push(`${stripQueryUrl(hop.url)} (${statusText})`);
  }
  const lastLocation = hops[hops.length - 1]?.location;
  if (lastLocation) {
    parts.push(
      finalStatus !== undefined
        ? `${stripQueryUrl(lastLocation)} (${finalStatus})`
        : stripQueryUrl(lastLocation),
    );
  } else if (finalStatus !== undefined) {
    parts.push(String(finalStatus));
  }
  return parts.join(' -> ');
}

function redirects(input: ChecksInput): CheckResult {
  const { home, canonicalization: c } = input;
  const localMode = input.localMode === true;
  const errors = [home, ...input.pages].map((p) => p.redirectError);
  if (errors.includes('too-many-redirects'))
    return makeResult(14, 'FAIL', ['A redirect chain exceeded the fetch limit.']);
  const chains = [
    home.redirectChain ?? [],
    ...input.pages.flatMap((p) => (p.ok && p.redirectChain?.length ? [p.redirectChain] : [])),
  ];
  const hops = Math.max(0, ...chains.map((chain) => chain.length - 1));

  const hopGroups: { hops: readonly RedirectHop[]; finalStatus?: number }[] = [];
  if (home.redirectHops?.length) {
    hopGroups.push({ hops: home.redirectHops, finalStatus: home.status });
  }
  for (const page of input.pages) {
    if (page.ok && page.redirectHops?.length) {
      hopGroups.push({ hops: page.redirectHops, finalStatus: page.status });
    }
  }
  const allHops = hopGroups.flatMap((group) => group.hops);
  const chainLines = [
    ...new Set(hopGroups.map((group) => formatRedirectChain(group.hops, group.finalStatus))),
  ].slice(0, 5);

  const downgrade =
    c.alternateDowngrade ||
    allHops.some((hop) => hop.protocolDowngrade === true) ||
    chains.some((chain) =>
      chain.some((url, i) => i > 0 && /^http:/.test(url) && /^https:/.test(chain[i - 1] ?? '')),
    );
  const hasTemporaryRedirect = allHops.some((hop) => hop.temporary);
  const evidence = `Maximum followed depth: ${hops} (review above 2); HTTP: ${c.http}; sibling: ${c.alternate} (first hop only).`;
  const baseEvidence = [evidence, ...chainLines];

  if (downgrade)
    return makeResult(14, 'FAIL', [...baseEvidence, 'Observed HTTPS to HTTP downgrade.']);
  if (errors.includes('redirect-loop'))
    return makeResult(14, 'WARN', [
      'Observed a redirect loop for this cookie-free request; verify in a browser.',
    ]);
  if (!home.ok || home.challenge || home.paywall || !home.redirectChain?.length)
    return makeResult(14, 'UNKNOWN', ['Homepage redirect history unavailable.'], {
      unknownReason: home.unknownReason ?? 'not_observed',
    });
  if (hasTemporaryRedirect) {
    return makeResult(14, 'WARN', [
      ...baseEvidence,
      'Temporary redirect (302/303/307) observed; use permanent 301/308 for canonical redirects.',
    ]);
  }
  const probeWarn =
    !localMode &&
    [c.alternate, c.http].some((o) => o === '200-no-redirect' || o === 'redirect-elsewhere');
  if (c.homepageOffSite || hops > 2 || probeWarn) return makeResult(14, 'WARN', baseEvidence);
  const probesKnown =
    localMode ||
    (c.http === 'redirect-to-canonical' &&
      (c.alternate === 'redirect-to-canonical' || c.alternate === 'no-dns'));
  const known =
    probesKnown && input.pages.every((p) => p.ok && !p.challenge && p.redirectChain?.length);
  return known
    ? makeResult(14, 'PASS', baseEvidence)
    : makeResult(14, 'UNKNOWN', baseEvidence, {
        unknownReason: c.skipped ? 'budget' : 'not_observed',
      });
}

function canonical(pages: Sample): CheckResult {
  const rows = pages.rows.map((p) => p.extracted.publisher);
  if (!rows.length)
    return makeResult(15, 'UNKNOWN', ['No complete same-site HTML to inspect.'], {
      unknownReason: 'not_observed',
    });
  const broken = rows.filter(
    (r) => r.conflictingCanonical || r.canonicalState === 'invalid',
  ).length;
  const repeated = rows.filter((r) => r.canonicalCount > 1 && !r.conflictingCanonical).length;
  const external = rows.filter((r) => r.canonicalState === 'external').length;
  const other = rows.filter((r) => r.canonicalState === 'other').length;
  const missing = rows.filter((r) => r.canonicalState === 'missing').length;
  const clearMissing = pages.rows.some(
    (p) => p.extracted.publisher.canonicalState === 'missing' && !p.extracted.mayNeedJavaScript,
  );
  const evidence = `Raw HTML on ${rows.length} page(s): ${broken} invalid or conflicting, ${repeated} repeated, ${external} cross-domain, ${other} different same-site target, ${missing} not seen.`;
  if (broken) return makeResult(15, 'FAIL', [evidence]);
  if (repeated || external || other || clearMissing)
    return makeResult(15, 'WARN', [evidence, 'Confirm intentional consolidation before editing.']);
  return makeResult(
    15,
    pages.incomplete || missing ? 'UNKNOWN' : 'PASS',
    [evidence],
    pages.incomplete || missing ? { unknownReason: 'not_observed' } : {},
  );
}

function sellers(input: ChecksInput, active: boolean): CheckResult {
  const ads = input.adsTxt;
  if (ads.challenge) {
    return makeResult(16, 'UNKNOWN', ['ads.txt returned a bot-challenge page.'], {
      unknownReason: 'waf',
    });
  }
  if (ads.paywall) {
    return makeResult(16, 'UNKNOWN', ['ads.txt returned a paywall response.'], {
      unknownReason: 'paywall',
    });
  }
  if (ads.skipped)
    return makeResult(16, 'UNKNOWN', ['ads.txt not fetched: request budget reached.'], {
      unknownReason: 'budget',
    });
  if (ads.failKind)
    return makeResult(16, 'UNKNOWN', ['No complete ads.txt response.'], {
      unknownReason: ads.failKind,
    });
  if (ads.truncated)
    return makeResult(16, 'UNKNOWN', ['No complete ads.txt response.'], {
      unknownReason: 'parse',
    });
  if (!active && !ads.present) {
    return makeResult(16, 'NOT_APPLICABLE', [
      'no ad signals and no ads.txt: seller-line hygiene not applicable',
    ]);
  }
  if (ads.status === 404 || ads.status === 410) {
    return makeResult(16, 'NOT_APPLICABLE', [
      'No ads.txt file to parse; reachability is checked separately.',
    ]);
  }
  if (ads.status !== undefined && ads.status !== 200 && ads.status !== 404 && ads.status !== 410) {
    return makeResult(16, 'UNKNOWN', [`ads.txt returned status ${ads.status}.`], {
      unknownReason:
        ads.status === 403 || ads.status === 429 || ads.status === 503 ? 'waf' : 'network',
    });
  }
  const data = ads.adsTxt;
  if (!ads.fetched || !ads.present || !data?.hygiene)
    return makeResult(16, 'UNKNOWN', ['No parsed seller-line diagnostics.'], {
      unknownReason: 'parse',
    });
  const { malformed, duplicates, valid, missingRelationship } = data.hygiene;
  const evidence = `ads.txt: ${valid} valid seller line(s), ${duplicates} repeated exchange/account pair(s), ${malformed} malformed, ${missingRelationship} missing valid DIRECT/RESELLER.`;
  const declarations = `OWNERDOMAIN: ${data.variables.OWNERDOMAIN ? 'present' : 'not seen'}; MANAGERDOMAIN: ${data.variables.MANAGERDOMAIN ? 'present' : 'not seen'}. Optional declarations; review volume above 1,000 lines.`;
  const status =
    valid === 0 && (malformed || missingRelationship)
      ? 'FAIL'
      : !valid || duplicates || malformed || missingRelationship || data.records.length > 1000
        ? 'WARN'
        : 'PASS';
  return makeResult(16, status, [evidence, declarations]);
}

function modifiedDate(value: string): number | null {
  const match =
    /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.exec(
      value,
    );
  if (!match?.[1]) return null;
  const day = Date.parse(match[1]);
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== match[1]) return null;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) ? stamp : null;
}

function sitemap(input: ChecksInput): CheckResult {
  const map = input.sitemap;
  if (map.challenge) {
    return makeResult(17, 'UNKNOWN', ['Sitemap returned a bot-challenge page.'], {
      unknownReason: 'waf',
    });
  }
  if (map.paywall) {
    return makeResult(17, 'UNKNOWN', ['Sitemap returned a paywall response.'], {
      unknownReason: 'paywall',
    });
  }
  if (map.skipped) {
    return makeResult(
      17,
      'UNKNOWN',
      ['Complete sitemap XML unavailable: request budget reached.'],
      {
        unknownReason: 'budget',
      },
    );
  }
  if (!map.reachable || map.truncated || map.validXml === undefined) {
    return makeResult(17, 'UNKNOWN', ['Complete sitemap XML unavailable.'], {
      unknownReason: map.unknownReason ?? 'not_observed',
    });
  }
  if (!map.validXml)
    return makeResult(17, 'FAIL', ['Expected a self-contained, parseable sitemap XML root.']);
  if (map.kind === 'index')
    return makeResult(17, 'UNKNOWN', ['Index only; no complete URL set from a sampled child.'], {
      unknownReason: 'not_observed',
    });
  if (!map.entries)
    return makeResult(17, 'UNKNOWN', ['No URL inventory available for membership checks.'], {
      unknownReason: 'not_observed',
    });
  const declared = new Set(map.entries.map((e) => e.loc));
  const candidates = input.pages.filter((p) => declared.has(p.requested));
  const sampled = candidates.filter((p) => p.ok && !p.challenge && !p.skipped && !p.robotsBlocked);
  // The final URL is query-stripped by the fetcher adapter. Do not assign the
  // destination's status or noindex to a different or unverified sitemap URL.
  const matched = sampled.filter(
    (p) =>
      !!p.finalUrl &&
      p.finalUrl === p.requested &&
      sameSite(p.finalUrl, input.domain) &&
      (p.redirectChain?.length ?? 1) <= 1,
  );
  const unverified = sampled.length - matched.length;
  const redirected = sampled.filter((p) => (p.redirectChain?.length ?? 0) > 1).length;
  const missing = matched.filter((p) => p.status === 404 || p.status === 410).length;
  const noindex = matched.filter((p) => usable(p) && p.extracted.hasNoindex).length;
  const counts = `${map.indexSample ? 'First child only' : 'Sitemap'}: ${declared.size} distinct eligible URL(s), ${map.invalidUrls ?? 0} invalid or excluded; ${sampled.length} sampled, ${unverified ? `${unverified} unverified destination(s) including ${redirected} observed redirect(s), ` : ''}${noindex} noindex, ${missing} HTTP 404/410.`;
  if (missing || noindex) return makeResult(17, 'FAIL', [counts]);
  if (!declared.size) return makeResult(17, 'WARN', [counts, 'No eligible URL entries.']);

  const asOf = Date.parse(input.checkedAt ?? '');
  let latest: number | undefined;
  let invalid = 0;
  let dated = 0;
  for (const entry of map.entries) {
    if (entry.lastmod === undefined) continue;
    const stamp = modifiedDate(entry.lastmod);
    if (stamp === null || stamp > asOf) invalid += 1;
    else {
      dated += 1;
      latest = Math.max(latest ?? stamp, stamp);
    }
  }
  const age =
    latest === undefined || !Number.isFinite(asOf) ? null : Math.floor((asOf - latest) / 86400000);
  // Optional lastmod is informational: never required for completeness and never a WARN
  // on age alone. Only malformed or future dates are integrity problems.
  const freshness = `${dated} usable lastmod, ${invalid} invalid/future. Newest age: ${age === null ? 'unknown' : `${age} days`}. lastmod is optional and informational.`;
  const warn = invalid > 0 || (map.invalidUrls ?? 0) > 0 || declared.size !== map.entries.length;
  const complete =
    matched.length > 0 && matched.length === candidates.length && matched.every(usable);
  if (warn) return makeResult(17, 'WARN', [counts, freshness]);
  if (complete) return makeResult(17, 'PASS', [counts, freshness]);
  return makeResult(17, 'UNKNOWN', [counts, freshness], {
    unknownReason: 'not_observed',
  });
}

function nonNeg(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function serverTtfbMs(p: PageProbe): number | null {
  const staged = nonNeg(p.timing?.serverTtfbMs);
  if (staged !== null) return staged;
  return nonNeg(p.ttfbMs);
}

function totalTtfbMs(p: PageProbe): number | null {
  const staged = nonNeg(p.timing?.totalTtfbMs);
  if (staged !== null) return staged;
  return serverTtfbMs(p);
}

function maxOf(values: readonly (number | null | undefined)[]): number | null {
  const present = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return present.length > 0 ? Math.max(...present) : null;
}

function performanceSample(pages: Sample): CheckResult {
  const serverTimes = pages.rows.map((p) => serverTtfbMs(p)).filter((v): v is number => v !== null);
  const totalTimes = pages.rows.map((p) => totalTtfbMs(p)).filter((v): v is number => v !== null);
  const sizes = pages.rows.flatMap((p) =>
    p.htmlBytes !== undefined && Number.isSafeInteger(p.htmlBytes) && p.htmlBytes >= 0
      ? [p.htmlBytes]
      : [],
  );
  const serverMax = maxOf(serverTimes);
  const totalMax = maxOf(totalTimes);
  const bytes = maxOf(sizes);
  const dnsMax = maxOf(pages.rows.map((p) => nonNeg(p.timing?.dnsMs)));
  const tcpMax = maxOf(pages.rows.map((p) => nonNeg(p.timing?.tcpMs)));
  const tlsMax = maxOf(pages.rows.map((p) => nonNeg(p.timing?.tlsMs)));

  const evidence = `Post-TLS TTFB / response wait (after handshake) max: ${serverMax ?? 'unmeasured'} ms (${serverTimes.length} response(s)); total TTFB (DNS+TCP+TLS+post-TLS wait) max: ${totalMax ?? 'unmeasured'} ms; handshake max: DNS ${dnsMax ?? 'n/a'} ms, TCP ${tcpMax ?? 'n/a'} ms, TLS ${tlsMax ?? 'n/a'} ms.`;
  const payload = `Decoded HTML max: ${bytes ?? 'unmeasured'} bytes (${sizes.length} response(s)) — advisory only; payload size does not change this check.`;
  const note =
    'Local review thresholds: WARN above 800 ms post-TLS TTFB, FAIL above 1,800 ms. Measures post-TLS response wait (not isolated server CPU time), field performance, or ad viewability.';

  const fail = serverMax !== null && serverMax > 1800;
  const warn = serverMax !== null && serverMax > 800;
  const complete =
    !pages.incomplete && serverTimes.length === pages.rows.length && pages.rows.length > 0;
  if (fail) return makeResult(18, 'FAIL', [evidence, payload, note]);
  if (warn) return makeResult(18, 'WARN', [evidence, payload, note]);
  if (complete) return makeResult(18, 'PASS', [evidence, payload, note]);
  return makeResult(18, 'UNKNOWN', [evidence, payload, note], {
    unknownReason: 'not_observed',
  });
}

function consent(pages: Sample): CheckResult {
  const signals = pages.rows.map((p) => p.extracted.publisher);
  const ads = signals.filter((s) => s.adTags > 0);
  const paired = ads.filter((s) => s.cmpTags > 0 || s.tcfMarker).length;
  const insecure = signals.some((s) => s.insecureTags > 0);
  const evidence = `Raw HTML on ${signals.length} page(s): ${ads.length} with recognized ad script hosts, ${signals.filter((s) => s.cmpTags || s.tcfMarker).length} with CMP/TCF signals; ${paired} paired. HTTP ad/CMP references on HTTPS: ${insecure ? 'seen' : 'not seen'}.`;
  const note =
    'Static markers may vary by region. No script fetched or run; loading, consent behavior and compliance unverified.';
  if (insecure) return makeResult(19, 'FAIL', [evidence, note]);
  if (!ads.length) return makeResult(19, 'UNKNOWN', [evidence, note], { unknownReason: 'js' });
  if (paired < ads.length) return makeResult(19, 'WARN', [evidence, note]);
  if (pages.incomplete)
    return makeResult(19, 'UNKNOWN', [evidence, note], { unknownReason: 'not_observed' });
  return makeResult(19, 'PASS', [evidence, note]);
}

function metadata(pages: Sample): CheckResult {
  if (!pages.rows.length)
    return makeResult(
      20,
      'UNKNOWN',
      ['No complete sampled same-site content HTML beyond the homepage.'],
      { unknownReason: 'not_observed' },
    );
  const rows = pages.rows.map((p) => p.extracted.publisher);
  const broken = rows.filter((r) => r.invalidJson > 0).length;
  const absent = rows.filter((r) => !r.jsonBlocks).length;
  const keys = ['title', 'description', 'ogTitle', 'ogImage'] as const;
  const missing = keys.map((k) => rows.filter((r) => !r[k]).length);
  const evidence = `Content pages: ${rows.length}; malformed JSON-LD on ${broken}, none seen on ${absent}. Missing or invalid title/description/og:title/og:image: ${missing.join('/')}.`;

  const diagnostics: string[] = [];
  let hasJsonLdWarn = false;
  let hasHreflangWarn = false;

  for (const page of pages.rows) {
    const label = stripQueryUrl(page.requested);
    if (page.extracted.jsonLdErrors.length > 0) {
      hasJsonLdWarn = true;
      diagnostics.push(`JSON-LD (${label}): ${page.extracted.jsonLdErrors.join('; ')}`);
    }
    const hl = page.extracted.hreflang;
    if (hl) {
      const issues: string[] = [];
      if (hl.invalidCodes.length > 0) {
        issues.push(`invalid hreflang code(s): ${hl.invalidCodes.join(', ')}`);
      }
      if (hl.invalidHrefs > 0) {
        issues.push(`${hl.invalidHrefs} relative or invalid hreflang href(s)`);
      }
      if (!hl.hasSelfRef) {
        issues.push('missing self-referencing hreflang');
      }
      if (issues.length > 0) {
        hasHreflangWarn = true;
        diagnostics.push(`hreflang (${label}): ${issues.join('; ')}`);
      }
    }
  }

  const evidenceList = [evidence, ...diagnostics.slice(0, 6)];
  const incomplete = pages.rows.some(
    (p) => !p.extracted.mayNeedJavaScript && keys.some((k) => !p.extracted.publisher[k]),
  );
  const uncertain = pages.incomplete || absent > 0 || missing.some((n) => n > 0);
  if (broken) return makeResult(20, 'FAIL', evidenceList);
  if (incomplete || hasJsonLdWarn || hasHreflangWarn) return makeResult(20, 'WARN', evidenceList);
  if (uncertain) return makeResult(20, 'UNKNOWN', evidenceList, { unknownReason: 'not_observed' });
  return makeResult(20, 'PASS', [
    ...evidenceList,
    'Raw HTML only; JSON syntax and field presence, not rich-result eligibility.',
  ]);
}

export function publisherChecks(input: ChecksInput, monetizationActive?: boolean): CheckResult[] {
  const active =
    monetizationActive ?? (hasAdSignals(input) || input.effectiveProfile === 'publisher');
  const pages = sample(input);
  return [
    transport(input, pages),
    redirects(input),
    canonical(pages),
    sellers(input, active),
    sitemap(input),
    performanceSample(pages),
    consent(pages),
    metadata(sample(input, true)),
  ];
}
