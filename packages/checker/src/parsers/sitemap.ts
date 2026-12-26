import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { validateUrl } from '../ssrf/hostname.ts';

/**
 * Sitemap parser (sitemaps.org 0.9). Handles both `<urlset>` and `<sitemapindex>`, filters to
 * the same host (ignoring a leading `www.`), and orders entries newest `lastmod` first (entries
 * without a lastmod sort last, keeping document order among themselves).
 */

export type SitemapUrl = { loc: string; lastmod?: string };
export type SitemapKind = 'urlset' | 'index' | 'unknown';

export type Sitemap = {
  kind: SitemapKind;
  urls: SitemapUrl[];
  children: string[];
  firstChild: string | null;
  validXml: boolean;
  invalidUrls: number;
};

const parser = new XMLParser({
  ignoreAttributes: true,
  trimValues: true,
  isArray: (name) => name === 'url' || name === 'sitemap',
});

function sameHost(loc: string, host: string, allowLocal = false): boolean {
  try {
    const parsed = validateUrl(loc, { allowLocal });
    if (!parsed.ok) return false;
    const h = parsed.url.hostname.toLowerCase().replace(/^www\./, '');
    return h === host.toLowerCase().replace(/^www\./, '');
  } catch {
    return false;
  }
}

function toEntries(nodes: unknown): SitemapUrl[] {
  if (!Array.isArray(nodes)) return [];
  const out: SitemapUrl[] = [];
  for (const node of nodes) {
    if (node && typeof node === 'object' && 'loc' in node) {
      if (typeof node.loc !== 'string') continue;
      const loc = node.loc.trim();
      if (loc === '') continue;
      const lastmodRaw = (node as { lastmod?: unknown }).lastmod;
      const lastmod = lastmodRaw !== undefined ? String(lastmodRaw).trim() : undefined;
      out.push({ loc, lastmod });
    }
  }
  return out;
}

/** Newest lastmod first; entries without a lastmod sort after those with one. */
function byNewest(a: SitemapUrl, b: SitemapUrl): number {
  if (a.lastmod && b.lastmod) return b.lastmod.localeCompare(a.lastmod);
  if (a.lastmod) return -1;
  if (b.lastmod) return 1;
  return 0;
}

export type ParseSitemapOptions = { allowLocal?: boolean };

export function parseSitemap(xml: string, host: string, opts: ParseSitemapOptions = {}): Sitemap {
  const allowLocal = opts.allowLocal === true;
  const unknown = (validXml: boolean): Sitemap => ({
    kind: 'unknown',
    urls: [],
    children: [],
    firstChild: null,
    validXml,
    invalidUrls: 0,
  });
  let doc: Record<string, unknown>;
  try {
    // Parse only self-contained XML. A DTD or custom entity is never needed for a sitemap.
    if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml) !== true)
      return unknown(false);
    doc = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return unknown(false);
  }

  const urlset = doc.urlset as { url?: unknown } | undefined;
  if (urlset !== undefined) {
    const nodes =
      typeof urlset === 'object' && urlset !== null && Array.isArray(urlset.url) ? urlset.url : [];
    if (!nodes.length) return unknown(true);
    const urls = toEntries(nodes)
      .filter((u) => sameHost(u.loc, host, allowLocal))
      .sort(byNewest);
    return {
      kind: 'urlset',
      urls,
      children: [],
      firstChild: null,
      validXml: true,
      invalidUrls: nodes.length - urls.length,
    };
  }

  const index = doc.sitemapindex as { sitemap?: unknown } | undefined;
  if (index !== undefined) {
    const nodes =
      typeof index === 'object' && index !== null && Array.isArray(index.sitemap)
        ? index.sitemap
        : [];
    if (!nodes.length) return unknown(true);
    const entries = toEntries(nodes)
      .filter((u) => sameHost(u.loc, host, allowLocal))
      .sort(byNewest);
    const children = entries.map((e) => e.loc);
    return {
      kind: 'index',
      urls: [],
      children,
      firstChild: children[0] ?? null,
      validXml: true,
      invalidUrls: nodes.length - children.length,
    };
  }

  return unknown(false);
}
