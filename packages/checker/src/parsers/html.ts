import { Parser } from 'htmlparser2';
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

function collectTypes(node: unknown, out: Set<string>): void {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectTypes(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  const type = obj['@type'];
  if (typeof type === 'string') out.add(type);
  else if (Array.isArray(type)) for (const t of type) if (typeof t === 'string') out.add(t);
  if ('@graph' in obj) collectTypes(obj['@graph'], out);
}

function hasNoindexIn(value: string | undefined): boolean {
  return value !== undefined && /\bnoindex\b/i.test(value);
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

function isWebUrl(url: URL): boolean {
  return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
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
  const scriptSrcs: string[] = [];
  const publisherIds = new Set<string>();
  const ga4Ids = new Set<string>();
  const gtmIds = new Set<string>();
  const jsonLdTypes = new Set<string>();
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
        } else if (
          name === 'link' &&
          (attribs.rel ?? '').toLowerCase().split(/\s+/).includes('canonical')
        ) {
          canonicalHrefs.push(attribs.href);
          signals.canonicalCount++;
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
            try {
              const parsed: unknown = JSON.parse(jsonLdBuffer);
              if (
                !parsed ||
                typeof parsed !== 'object' ||
                (Array.isArray(parsed) && parsed.length === 0)
              )
                signals.invalidJson++;
              else collectTypes(parsed, jsonLdTypes);
            } catch {
              signals.invalidJson++;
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
  let canonical: Canonical | null = null;
  let previous: string | null | undefined;
  for (const canonicalHref of canonicalHrefs) {
    canonical = null;
    let resolved: string | null = null;
    signals.canonicalState = 'invalid';
    if (canonicalHref?.trim()) {
      try {
        const url = new URL(canonicalHref, base);
        const final = new URL(finalUrl);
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
  const xRobotsTag = headers['x-robots-tag'];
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
    mayNeedJavaScript,
    textLength,
    llmsTxtLinked: lowerHtml.includes('llms.txt'),
    publisher: signals,
  };
}
