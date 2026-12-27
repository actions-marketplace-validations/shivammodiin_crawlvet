import { Parser } from 'htmlparser2';
import type { HreflangSummary, RobotsDirectiveConflict } from '../report.ts';
import { type AdNetwork, detectAdNetworks } from './ad-networks.ts';

/**
 * Raw-HTML extraction. Streaming parse via htmlparser2. Extracts only the fields the checks
 * need; never stores the page body. "Not seen in raw HTML" is not "missing": tags may be
 * injected by JavaScript, which is why `mayNeedJavaScript` exists and absence is treated as
 * UNKNOWN, never FAIL.
 */

export type Canonical = { href: string; sameHost: boolean; selfReferencing: boolean };

export type ExtractedHtml = {
  metaRobots?: string;
  metaGooglebot?: string;
  xRobotsTag?: string;
  hasNoindex: boolean;
  canonical: Canonical | null;
  adsense: { scriptFound: boolean; publisherIds: string[]; metaAccount?: string };
  analytics: { ga4Ids: string[]; gtmIds: string[] };
  adNetworks: AdNetwork[];
  jsonLdTypes: string[];
  jsonLdErrors: string[];
  hreflang?: HreflangSummary;
  contentSignal?: string;
  mayNeedJavaScript: boolean;
  textLength: number;
  /** Homepage HTML references `/llms.txt` (href or mention). */
  llmsTxtLinked: boolean;
  publisher?: {
    canonicalCount: number;
    conflictingCanonical: boolean;
    canonicalState: 'missing' | 'invalid' | 'external' | 'other' | 'self';
    mixedScripts: number;
    adTags: number;
    insecureTags: number;
    cmpTags: number;
    tcfMarker: boolean;
    title: boolean;
    description: boolean;
    ogTitle: boolean;
    ogImage: boolean;
    jsonBlocks: number;
    invalidJson: number;
  };
};

const PUB_ID_RE = /ca-pub-\d{10,20}/g;
const GA4_RE = /G-[A-Z0-9]{6,}/g;
const GTM_RE = /GTM-[A-Z0-9]{4,}/g;
const HREFLANG_BCP47_RE = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i;
const MAX_JSON_LD_ERRORS = 5;
const MAX_INVALID_HREFLANG_CODES = 10;
const MAX_DIRECTIVE_LENGTH = 200;

function stripControlChars(value: string, maxLen: number): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) continue;
    out += ch;
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function getHeaderCaseInsensitive(
  headers: Record<string, string>,
  name: string,
): string | undefined {
  const direct = headers[name];
  if (direct !== undefined) return direct;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

function collectTypes(node: unknown, out: Set<string>): void {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectTypes(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  const type = obj['@type'];
  if (typeof type === 'string' && type.trim() !== '') out.add(type.trim());
  else if (Array.isArray(type)) {
    for (const t of type) {
      if (typeof t === 'string' && t.trim() !== '') out.add(t.trim());
    }
  }
  if ('@graph' in obj) collectTypes(obj['@graph'], out);
}

function hasNoindexIn(value: string | undefined): boolean {
  return value !== undefined && /\b(?:noindex|none)\b/i.test(value);
}

/** Name only a source which actually contains the observed directive. */
export function noindexSource(
  fields: Pick<ExtractedHtml, 'metaRobots' | 'metaGooglebot' | 'xRobotsTag'>,
): string | undefined {
  if (hasNoindexIn(fields.xRobotsTag)) return 'X-Robots-Tag';
  if (hasNoindexIn(fields.metaRobots)) return 'meta robots';
  if (hasNoindexIn(fields.metaGooglebot)) return 'meta googlebot';
  return undefined;
}

type DirectiveSignals = {
  hasIndex: boolean;
  hasNoindex: boolean;
  hasFollow: boolean;
  hasNofollow: boolean;
};

function parseDirectiveSignals(value: string | undefined): DirectiveSignals {
  if (!value) {
    return { hasIndex: false, hasNoindex: false, hasFollow: false, hasNofollow: false };
  }
  return {
    hasIndex: /\b(?:index|all)\b/i.test(value),
    hasNoindex: /\b(?:noindex|none)\b/i.test(value),
    hasFollow: /\b(?:follow|all)\b/i.test(value),
    hasNofollow: /\b(?:nofollow|none)\b/i.test(value),
  };
}

/**
 * Detect indexing/following conflicts between `X-Robots-Tag`, `<meta name="robots">` /
 * `<meta name="googlebot">`, and `robots.txt` disallows (crawling trap).
 *
 * @param extracted - Extracted robots directives and noindex state from a page.
 * @param robotsBlocked - True when `robots.txt` disallows crawling this page.
 * @returns List of observed directive conflicts (empty when directives are consistent).
 */
export function detectRobotsConflicts(
  extracted: Pick<ExtractedHtml, 'xRobotsTag' | 'metaRobots' | 'metaGooglebot' | 'hasNoindex'>,
  robotsBlocked = false,
): RobotsDirectiveConflict[] {
  const conflicts: RobotsDirectiveConflict[] = [];
  const rawHeader = extracted.xRobotsTag;
  const rawMetaParts = [extracted.metaRobots, extracted.metaGooglebot].filter(
    (part): part is string => typeof part === 'string' && part.trim() !== '',
  );
  const rawMeta = rawMetaParts.length > 0 ? rawMetaParts.join(', ') : undefined;

  const headerValue = rawHeader ? stripControlChars(rawHeader, MAX_DIRECTIVE_LENGTH) : undefined;
  const metaValue = rawMeta ? stripControlChars(rawMeta, MAX_DIRECTIVE_LENGTH) : undefined;

  if (headerValue && metaValue) {
    const hdr = parseDirectiveSignals(headerValue);
    const meta = parseDirectiveSignals(metaValue);

    const noindexDisagrees =
      (hdr.hasNoindex && meta.hasIndex && !meta.hasNoindex) ||
      (meta.hasNoindex && hdr.hasIndex && !hdr.hasNoindex);
    if (noindexDisagrees) {
      conflicts.push({
        kind: 'header_vs_meta_noindex',
        headerValue,
        metaValue,
        effectiveDirective: 'noindex',
        detail:
          'X-Robots-Tag and meta robots disagree on indexing; the more restrictive noindex directive wins.',
      });
    }

    const nofollowDisagrees =
      (hdr.hasNofollow && meta.hasFollow && !meta.hasNofollow) ||
      (meta.hasNofollow && hdr.hasFollow && !hdr.hasNofollow);
    if (nofollowDisagrees) {
      conflicts.push({
        kind: 'header_vs_meta_nofollow',
        headerValue,
        metaValue,
        effectiveDirective: 'nofollow',
        detail:
          'X-Robots-Tag and meta robots disagree on link following; the more restrictive nofollow directive wins.',
      });
    }
  }

  if (robotsBlocked && extracted.hasNoindex) {
    conflicts.push({
      kind: 'robots_txt_blocks_noindex',
      ...(headerValue ? { headerValue } : {}),
      ...(metaValue ? { metaValue } : {}),
      effectiveDirective: 'robots.txt disallow prevents seeing noindex',
      detail:
        'Page is disallowed by robots.txt while emitting noindex; search crawlers cannot fetch the page to observe the noindex directive.',
    });
  }

  return conflicts;
}

function isWebUrl(url: URL): boolean {
  return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
}

function isValidHreflangCode(rawCode: string): boolean {
  const code = rawCode.trim();
  if (code === '') return false;
  if (code.toLowerCase() === 'x-default') return true;
  return HREFLANG_BCP47_RE.test(code);
}

export function extractHtml(
  html: string,
  finalUrl: string,
  headers: Record<string, string>,
): ExtractedHtml {
  const robotsValues: string[] = [];
  const googlebotValues: string[] = [];
  let metaAdsenseAccount: string | undefined;
  const canonicalHrefs: (string | undefined)[] = [];
  const hreflangLinks: { hreflang: string; href: string | undefined }[] = [];
  const scriptSrcs: string[] = [];
  const publisherIds = new Set<string>();
  const ga4Ids = new Set<string>();
  const gtmIds = new Set<string>();
  const jsonLdTypes = new Set<string>();
  const jsonLdErrors: string[] = [];
  let scriptCount = 0;
  let hasAppShellDiv = false;
  let inTitle = false;
  let baseHref: string | undefined;
  const signals: NonNullable<ExtractedHtml['publisher']> = {
    canonicalCount: 0,
    conflictingCanonical: false,
    canonicalState: 'missing',
    mixedScripts: 0,
    adTags: 0,
    insecureTags: 0,
    cmpTags: 0,
    tcfMarker: false,
    title: false,
    description: false,
    ogTitle: false,
    ogImage: false,
    jsonBlocks: 0,
    invalidJson: 0,
  };
  let textLength = 0;

  let inJsonLd = false;
  let jsonLdBuffer = '';
  let inScript = false;
  let scriptBuffer = '';

  const pushJsonLdError = (message: string): void => {
    if (jsonLdErrors.length < MAX_JSON_LD_ERRORS) {
      jsonLdErrors.push(message);
    }
  };

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (name === 'div' && /^(?:root|app|__next|__nuxt)$/i.test(attribs.id ?? '')) {
          hasAppShellDiv = true;
        }
        if (name === 'title') inTitle = true;
        if (name === 'base' && attribs.href && baseHref === undefined) baseHref = attribs.href;
        if (name === 'meta') {
          const property = (attribs.property ?? attribs.name ?? '').trim().toLowerCase();
          if (attribs.content?.trim()) {
            if (property === 'description') signals.description = true;
            if (property === 'og:title') signals.ogTitle = true;
            if (property === 'og:image') {
              try {
                const url = new URL(attribs.content);
                if (isWebUrl(url)) signals.ogImage = true;
              } catch {
                /* incomplete metadata */
              }
            }
          }
          const metaName = (attribs.name ?? '').toLowerCase();
          if (metaName === 'robots' && attribs.content) robotsValues.push(attribs.content);
          else if (metaName === 'googlebot' && attribs.content)
            googlebotValues.push(attribs.content);
          else if (metaName === 'google-adsense-account') metaAdsenseAccount = attribs.content;
        } else if (name === 'link') {
          const relTokens = (attribs.rel ?? '').toLowerCase().split(/\s+/);
          if (relTokens.includes('canonical')) {
            canonicalHrefs.push(attribs.href);
            signals.canonicalCount++;
          }
          if (relTokens.includes('alternate') && attribs.hreflang !== undefined) {
            hreflangLinks.push({ hreflang: attribs.hreflang, href: attribs.href });
          }
        } else if (name === 'ins' && attribs['data-ad-client']) {
          for (const m of attribs['data-ad-client'].matchAll(PUB_ID_RE)) publisherIds.add(m[0]);
        } else if (name === 'script') {
          scriptCount++;
          const type = (attribs.type ?? '').split(';', 1)[0]?.trim().toLowerCase();
          if (type === 'application/ld+json') {
            inJsonLd = true;
            jsonLdBuffer = '';
          } else {
            inScript = true;
            scriptBuffer = '';
          }
          if (attribs.src) {
            scriptSrcs.push(attribs.src);
            for (const m of attribs.src.matchAll(PUB_ID_RE)) publisherIds.add(m[0]);
            for (const m of attribs.src.matchAll(GA4_RE)) ga4Ids.add(m[0]);
          }
        }
      },
      ontext(text) {
        if (inTitle && text.trim()) signals.title = true;
        if (inJsonLd) jsonLdBuffer += text;
        else if (inScript) scriptBuffer += text;
        else textLength += text.trim().length;
      },
      onclosetag(name) {
        if (name === 'title') inTitle = false;
        if (name === 'script') {
          if (inJsonLd) {
            signals.jsonBlocks++;
            const blockNum = signals.jsonBlocks;
            if (jsonLdBuffer.trim() === '') {
              signals.invalidJson++;
              pushJsonLdError(`block #${blockNum}: empty JSON-LD block`);
            } else {
              try {
                const parsed: unknown = JSON.parse(jsonLdBuffer);
                if (
                  !parsed ||
                  typeof parsed !== 'object' ||
                  (Array.isArray(parsed) && parsed.length === 0)
                ) {
                  signals.invalidJson++;
                  pushJsonLdError(`block #${blockNum}: expected JSON object or non-empty array`);
                } else {
                  const blockTypes = new Set<string>();
                  collectTypes(parsed, blockTypes);
                  if (blockTypes.size === 0) {
                    pushJsonLdError(`block #${blockNum}: missing @type`);
                  } else {
                    for (const t of blockTypes) jsonLdTypes.add(t);
                  }
                }
              } catch {
                signals.invalidJson++;
                pushJsonLdError(`block #${blockNum}: invalid JSON syntax`);
              }
            }
            inJsonLd = false;
          } else if (inScript) {
            if (/\b__tcfapi\b/.test(scriptBuffer)) signals.tcfMarker = true;
            for (const m of scriptBuffer.matchAll(GA4_RE)) ga4Ids.add(m[0]);
            for (const m of scriptBuffer.matchAll(GTM_RE)) gtmIds.add(m[0]);
            for (const m of scriptBuffer.matchAll(PUB_ID_RE)) publisherIds.add(m[0]);
            inScript = false;
          }
        }
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.write(html);
  parser.end();

  // Resolve only; never follow base, script, canonical or Open Graph destinations.
  let base = finalUrl;
  if (baseHref) {
    try {
      base = new URL(baseHref, finalUrl).href;
    } catch {
      /* invalid base is ignored */
    }
  }
  let finalParsed: URL | null = null;
  try {
    finalParsed = new URL(finalUrl);
  } catch {
    /* ignore unparseable finalUrl */
  }

  let canonical: Canonical | null = null;
  let previous: string | null | undefined;
  for (const canonicalHref of canonicalHrefs) {
    canonical = null;
    let resolved: string | null = null;
    signals.canonicalState = 'invalid';
    if (canonicalHref?.trim()) {
      try {
        const url = new URL(canonicalHref, base);
        const final = finalParsed ?? new URL(finalUrl);
        if (isWebUrl(url) && !url.hash) {
          const sameHost =
            url.hostname.replace(/^www\./, '') === final.hostname.replace(/^www\./, '');
          resolved = url.href;
          const selfReferencing = url.href === final.href;
          // Compare before redaction. Only origin and path may leave the parser.
          canonical = { href: url.origin + url.pathname, sameHost, selfReferencing };
          signals.canonicalState = selfReferencing ? 'self' : sameHost ? 'other' : 'external';
        }
      } catch {
        /* invalid href */
      }
    }
    if (previous !== undefined && previous !== resolved) signals.conflictingCanonical = true;
    previous = resolved;
  }

  let hreflang: HreflangSummary | undefined;
  if (hreflangLinks.length > 0) {
    let hasSelfRef = false;
    let hasXDefault = false;
    let invalidHrefs = 0;
    const invalidCodesSet = new Set<string>();
    for (const entry of hreflangLinks) {
      const code = entry.hreflang.trim();
      if (code.toLowerCase() === 'x-default') {
        hasXDefault = true;
      } else if (!isValidHreflangCode(code)) {
        const safeCode = stripControlChars(code, 40) || '(empty)';
        if (invalidCodesSet.size < MAX_INVALID_HREFLANG_CODES) {
          invalidCodesSet.add(safeCode);
        }
      }

      const rawHref = (entry.href ?? '').trim();
      if (!/^https?:\/\//i.test(rawHref)) {
        invalidHrefs += 1;
      } else {
        try {
          const parsedHref = new URL(rawHref);
          if (!isWebUrl(parsedHref)) {
            invalidHrefs += 1;
          } else if (
            finalParsed !== null &&
            parsedHref.origin === finalParsed.origin &&
            parsedHref.pathname === finalParsed.pathname &&
            parsedHref.search === finalParsed.search
          ) {
            hasSelfRef = true;
          }
        } catch {
          invalidHrefs += 1;
        }
      }
    }
    hreflang = {
      count: hreflangLinks.length,
      hasSelfRef,
      hasXDefault,
      invalidCodes: [...invalidCodesSet],
      invalidHrefs,
    };
  }

  for (const src of scriptSrcs) {
    try {
      const url = new URL(src, base);
      if (!isWebUrl(url)) continue;
      const ad =
        /^(?:pagead2\.googlesyndication\.com|securepubads\.g\.doubleclick\.net|www\.googletagservices\.com|scripts\.mediavine\.com|ads\.adthrive\.com|(?:[a-z0-9-]+\.)*ezojs\.com)$/.test(
          url.hostname,
        );
      const cmp =
        /^(?:[a-z0-9-]+\.)*(?:cookielaw\.org|onetrust\.com|cookiebot\.com|consentmanager\.net|quantcast\.mgr\.consensu\.org|fundingchoicesmessages\.google\.com|gatekeeperconsent\.com|privacy-mgmt\.com)$/.test(
          url.hostname,
        );
      if (ad) signals.adTags++;
      if (cmp) signals.cmpTags++;
      if (url.protocol === 'http:' && finalUrl.startsWith('https:')) {
        signals.mixedScripts++;
        if (ad || cmp) signals.insecureTags++;
      }
    } catch {
      /* not a readable script URL */
    }
  }
  const lowerHtml = html.toLowerCase();
  for (const m of lowerHtml.matchAll(/gtm-[a-z0-9]{4,}/g)) gtmIds.add(m[0].toUpperCase());

  const adsenseScript =
    scriptSrcs.some((s) => s.toLowerCase().includes('adsbygoogle.js')) ||
    lowerHtml.includes('adsbygoogle');

  // Multiple tags apply together; a later nofollow cannot erase an earlier noindex.
  const metaRobots = robotsValues.length ? robotsValues.join(', ') : undefined;
  const metaGooglebot = googlebotValues.length ? googlebotValues.join(', ') : undefined;
  const xRobotsTag = getHeaderCaseInsensitive(headers, 'x-robots-tag');
  const rawContentSignal = getHeaderCaseInsensitive(headers, 'content-signal');
  const sanitizedContentSignal =
    rawContentSignal !== undefined ? stripControlChars(rawContentSignal, 200) : '';
  const contentSignal = sanitizedContentSignal !== '' ? sanitizedContentSignal : undefined;
  const hasNoindex = noindexSource({ metaRobots, metaGooglebot, xRobotsTag }) !== undefined;

  // "May need JavaScript": little visible text + app-shell markers.
  const appShell = hasAppShellDiv || (scriptCount >= 1 && textLength < 200);
  const mayNeedJavaScript = textLength < 200 && appShell;

  return {
    metaRobots,
    metaGooglebot,
    xRobotsTag,
    hasNoindex,
    canonical,
    adsense: {
      scriptFound: adsenseScript,
      publisherIds: [...publisherIds],
      metaAccount: metaAdsenseAccount,
    },
    analytics: { ga4Ids: [...ga4Ids], gtmIds: [...gtmIds] },
    adNetworks: detectAdNetworks(scriptSrcs, lowerHtml),
    jsonLdTypes: [...jsonLdTypes],
    jsonLdErrors,
    ...(hreflang !== undefined ? { hreflang } : {}),
    ...(contentSignal !== undefined ? { contentSignal } : {}),
    mayNeedJavaScript,
    textLength,
    llmsTxtLinked: lowerHtml.includes('llms.txt'),
    publisher: signals,
  };
}
