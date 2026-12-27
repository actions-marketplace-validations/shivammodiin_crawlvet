import type { Dirent } from 'node:fs';
import { open, readdir, realpath, stat } from 'node:fs/promises';
import { sep as pathSep, posix as posixPath, resolve as resolvePath } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { CHECK_SET_VERSION, type CheckId, type CheckStatus } from '@crawlvet/core';
import { BOT_MATRIX, type BotMatrixEntry } from './bots.ts';
import { makeResult } from './check-base.ts';
import {
  type AdsTxtProbe,
  type CanonicalizationProbe,
  type ChecksInput,
  type HomeProbe,
  type PageProbe,
  type RobotsProbe,
  runChecks,
  type SitemapProbe,
} from './checks.ts';
import { DEFAULT_USER_AGENT, isLoopbackHostname, normalizeHost } from './config.ts';
import { classifyLlmsTxt } from './llms.ts';
import { parseAdsTxt } from './parsers/ads-txt.ts';
import { analyzeAdsTxt } from './parsers/ads-txt-analysis.ts';
import { detectRobotsConflicts, extractHtml } from './parsers/html.ts';
import { parseRobotsTxt, type Robots } from './parsers/robots.ts';
import { analyzeRobotsTxt, type RobotsDecisionTrace } from './parsers/robots-txt-analysis.ts';
import { parseSitemap, type SitemapUrl } from './parsers/sitemap.ts';
import {
  CHECKER_VERSION,
  type CheckProfile,
  type CheckReport,
  type CheckResult,
  MAX_REQUESTS_PER_RUN,
  type ReportAdsTxt,
  type ReportCanonicalization,
  type ReportLlmsTxt,
  type ReportPage,
  type ReportRobots,
  RULES_VERSION,
  SCHEMA_VERSION,
} from './report.ts';

/**
 * Offline static build directory auditor (`observationMode: 'local-files'`).
 *
 * Reads HTML, `robots.txt`, `ads.txt`, `sitemap.xml`, and `llms.txt` directly from a built
 * output directory (e.g. `dist/`, `out/`, `_site/`) with zero network requests, strict
 * symlink-escape rejection via `realpath`, and bounded file reads. Network-only checks
 * (#1, #2, #13, #14, #18) are honestly marked `NOT_APPLICABLE`.
 */

const HTML_MAX_BYTES = 2 * 1024 * 1024;
const TEXT_MAX_BYTES = 512 * 1024;
const SITEMAP_MAX_BYTES = 1024 * 1024;
const MAX_DISCOVERY_DEPTH = 5;
const MAX_DISCOVERY_ENTRIES = 500;
const DEFAULT_LOCAL_BUILD_HOST = 'local-build.invalid';
const NETWORK_ONLY_CHECK_IDS: ReadonlySet<CheckId> = new Set<CheckId>([1, 2, 13, 14, 18]);
const NETWORK_ONLY_EVIDENCE =
  'static-directory mode (local-files): live HTTP transport/headers not observed';

/** Options accepted by {@link checkDirectory}. */
export type CheckDirectoryOptions = {
  /** Site profile (`auto` switches to `publisher` when ad signals appear, else `saas`). */
  profile?: CheckProfile;
  /** Optional `http(s):` base URL used to derive domain and resolve canonical/sitemap URLs. */
  baseUrl?: string;
  /** Optional 1–3 declared same-origin paths (starting with `/`) prioritized ahead of sitemap and discovered HTML files. */
  criticalPaths?: readonly string[];
  /** Maximum additional content HTML routes to sample beyond `/` (default `2`, clamped `1..5`). */
  maxPages?: number;
  /** Optional clock function for deterministic timestamps in tests. */
  now?: () => number;
};

type SafeReadResult =
  | { kind: 'ok'; buffer: Buffer; text: string; bytes: number; truncated: boolean }
  | { kind: 'missing' }
  | { kind: 'escaped' };

function isWithinRoot(rootReal: string, candidate: string): boolean {
  if (candidate === rootReal) return true;
  const prefix = rootReal.endsWith(pathSep) ? rootReal : `${rootReal}${pathSep}`;
  return candidate.startsWith(prefix);
}

function hasControlChars(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

function sanitizeDirectiveText(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) continue;
    out += ch;
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, 200);
}

function stripQuery(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split('?')[0] ?? url;
  }
}

async function safeReadFile(
  rootReal: string,
  relPosixPath: string,
  maxBytes: number,
): Promise<SafeReadResult> {
  if (relPosixPath === '' || relPosixPath.includes('\0') || relPosixPath.includes('\\')) {
    return { kind: 'escaped' };
  }
  const normalizedRel = posixPath.normalize(relPosixPath.replace(/^\/+/, ''));
  if (
    normalizedRel === '' ||
    normalizedRel === '.' ||
    normalizedRel === '..' ||
    normalizedRel.startsWith('../')
  ) {
    return { kind: 'escaped' };
  }

  const candidate = resolvePath(rootReal, ...normalizedRel.split('/'));
  if (!isWithinRoot(rootReal, candidate)) {
    return { kind: 'escaped' };
  }

  let candidateReal: string;
  try {
    candidateReal = await realpath(candidate);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'missing' };
    return { kind: 'missing' };
  }

  if (!isWithinRoot(rootReal, candidateReal)) {
    return { kind: 'escaped' };
  }

  let fh: Awaited<ReturnType<typeof open>> | undefined;
  try {
    fh = await open(candidateReal, 'r');
    const st = await fh.stat();
    if (!st.isFile()) return { kind: 'missing' };
    const toRead = Math.min(st.size, maxBytes);
    const buffer = Buffer.alloc(toRead);
    let offset = 0;
    while (offset < toRead) {
      const { bytesRead } = await fh.read(buffer, offset, toRead - offset, offset);
      if (bytesRead <= 0) break;
      offset += bytesRead;
    }
    const slice = offset === buffer.length ? buffer : buffer.subarray(0, offset);
    const truncated = st.size > maxBytes;
    return {
      kind: 'ok',
      buffer: slice,
      text: slice.toString('utf8'),
      bytes: slice.length,
      truncated,
    };
  } catch {
    return { kind: 'missing' };
  } finally {
    if (fh !== undefined) await fh.close();
  }
}

function isReadableRobotsBody(text: string): boolean {
  if (text.includes('\u0000')) return false;
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter((line) => line !== '');
  return lines.some((line) => /^[a-z][a-z0-9-]*\s*:/i.test(line));
}

function isEmptyRobotsBody(text: string): boolean {
  if (text.includes('\u0000')) return false;
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter((line) => line !== '');
  return lines.length === 0;
}

function routeToFileCandidates(pathname: string): string[] {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return [];
  }
  if (!decoded.startsWith('/') || decoded.includes('\\') || decoded.includes('\0')) return [];
  const trimmed = decoded.replace(/^\/+/, '');
  if (trimmed === '') return ['index.html'];
  if (trimmed.endsWith('/')) return [`${trimmed}index.html`];
  if (/\.html?$/i.test(trimmed)) return [trimmed];
  return [`${trimmed}/index.html`, `${trimmed}.html`];
}

async function readRouteHtml(
  rootReal: string,
  pathname: string,
): Promise<SafeReadResult & { matchedFile?: string }> {
  const candidates = routeToFileCandidates(pathname);
  let sawEscape = false;
  for (const candidate of candidates) {
    const res = await safeReadFile(rootReal, candidate, HTML_MAX_BYTES);
    if (res.kind === 'ok') return { ...res, matchedFile: candidate };
    if (res.kind === 'escaped') sawEscape = true;
  }
  return sawEscape ? { kind: 'escaped' } : { kind: 'missing' };
}

async function discoverHtmlRoutes(rootReal: string): Promise<string[]> {
  const routes: string[] = [];
  const queue: { dirAbs: string; relPosix: string; depth: number }[] = [
    { dirAbs: rootReal, relPosix: '', depth: 0 },
  ];
  const visitedDirs = new Set<string>([rootReal]);
  let visitedEntries = 0;

  while (queue.length > 0 && visitedEntries < MAX_DISCOVERY_ENTRIES) {
    const current = queue.shift();
    if (!current) break;

    let entries: Dirent<string>[];
    try {
      entries = await readdir(current.dirAbs, { withFileTypes: true, encoding: 'utf8' });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (visitedEntries >= MAX_DISCOVERY_ENTRIES) break;
      visitedEntries += 1;

      const name = entry.name;
      if (name.startsWith('.') || name === 'node_modules') continue;

      const entryAbs = resolvePath(current.dirAbs, name);
      if (!isWithinRoot(rootReal, entryAbs)) continue;

      let entryReal: string;
      try {
        entryReal = await realpath(entryAbs);
      } catch {
        continue;
      }
      if (!isWithinRoot(rootReal, entryReal)) continue;

      const relPosix = current.relPosix === '' ? name : `${current.relPosix}/${name}`;
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const st = await stat(entryReal);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }

      if (isDir) {
        if (current.depth < MAX_DISCOVERY_DEPTH && !visitedDirs.has(entryReal)) {
          visitedDirs.add(entryReal);
          queue.push({ dirAbs: entryReal, relPosix, depth: current.depth + 1 });
        }
        continue;
      }

      if (!isFile || !/\.html?$/i.test(name)) continue;
      if (relPosix === 'index.html' || relPosix === '404.html' || relPosix === '500.html') continue;

      if (name.toLowerCase() === 'index.html' || name.toLowerCase() === 'index.htm') {
        const dirRoute = current.relPosix === '' ? '/' : `/${current.relPosix}/`;
        if (dirRoute !== '/') routes.push(dirRoute);
      } else {
        routes.push(`/${relPosix}`);
      }
    }
  }

  return routes;
}

function parseBaseUrl(baseUrl?: string): { origin: string; host: string; domain: string } {
  if (baseUrl === undefined || baseUrl.trim() === '') {
    return {
      origin: `https://${DEFAULT_LOCAL_BUILD_HOST}`,
      host: DEFAULT_LOCAL_BUILD_HOST,
      domain: DEFAULT_LOCAL_BUILD_HOST,
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    throw new Error(`Invalid baseUrl: ${baseUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported baseUrl protocol (expected http: or https:): ${baseUrl}`);
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '') {
    throw new Error(`Invalid baseUrl hostname: ${baseUrl}`);
  }
  return {
    origin: parsed.origin,
    host,
    domain: host.replace(/^www\./, ''),
  };
}

function decodeSitemapFile(
  res: Extract<SafeReadResult, { kind: 'ok' }>,
  relPath: string,
): string | null {
  if (!relPath.toLowerCase().endsWith('.gz')) return res.text;
  try {
    return gunzipSync(res.buffer, { maxOutputLength: SITEMAP_MAX_BYTES }).toString('utf8');
  } catch {
    return null;
  }
}

function resolveLocalSitemapPath(
  robotsText: string | undefined,
  robotsParsed: Robots | undefined,
  origin: string,
  host: string,
): { relPath: string; source: 'robots' | 'default'; url: string } {
  let declared = robotsParsed?.sitemaps?.[0];
  if (!declared && robotsText) {
    for (const rawLine of robotsText.split(/\r\n?|\n/)) {
      const clean = (rawLine.split('#', 1)[0] ?? '').trim();
      const match = /^sitemap\s*:\s*(\S+)$/i.exec(clean);
      if (match?.[1]) {
        declared = match[1];
        break;
      }
    }
  }
  if (declared) {
    if (declared.startsWith('/') && !declared.startsWith('//') && !declared.includes('\\')) {
      const rel = declared.replace(/^\/+/, '');
      if (rel !== '') {
        return { relPath: rel, source: 'robots', url: `${origin}/${rel}` };
      }
    }
    try {
      const parsed = new URL(declared);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        normalizeHost(parsed.hostname) === normalizeHost(host)
      ) {
        const rel = parsed.pathname.replace(/^\/+/, '');
        if (rel !== '') {
          return { relPath: rel, source: 'robots', url: `${origin}/${rel}` };
        }
      }
    } catch {
      /* ignore unparseable sitemap declaration */
    }
  }
  return { relPath: 'sitemap.xml', source: 'default', url: `${origin}/sitemap.xml` };
}

function buildBotMatrix(
  robots: Robots | undefined,
  allowAll: boolean,
  homeUrl: string,
  paths: string[],
): BotMatrixEntry[] {
  return BOT_MATRIX.map(({ bot, group }) => {
    const entry: BotMatrixEntry = {
      bot,
      group,
      allowedHome: robots ? robots.isAllowedFor(bot, homeUrl) : allowAll ? true : null,
    };
    if (paths.length > 0) {
      const allowedPaths: Record<string, boolean | null> = {};
      for (const path of paths) {
        allowedPaths[path] = robots ? robots.isAllowedFor(bot, path) : allowAll ? true : null;
      }
      entry.allowedPaths = allowedPaths;
    }
    return entry;
  });
}

function toReportPage(p: PageProbe, robotsParsed?: Robots): ReportPage {
  const e = p.extracted;
  const pubIds = e?.adsense.publisherIds.map((id) => `…${id.slice(-4)}`);
  const page: ReportPage = {
    requested: stripQuery(p.requested),
    fetched: p.ok,
  };
  if (p.finalUrl !== undefined) page.finalUrl = p.finalUrl;
  if (p.status !== undefined) page.status = p.status;
  if (p.robotsBlocked) page.robotsBlocked = true;
  if (e) {
    page.hasNoindex = e.hasNoindex;
    if (e.metaRobots !== undefined) {
      const cleanMeta = sanitizeDirectiveText(e.metaRobots);
      if (cleanMeta !== '') page.metaRobots = cleanMeta;
    }
    const googlebotBlocked = robotsParsed
      ? !robotsParsed.isAllowedForGooglebot(p.requested)
      : false;
    const conflicts = detectRobotsConflicts(e, Boolean(p.robotsBlocked || googlebotBlocked));
    if (conflicts.length > 0) page.robotsConflicts = conflicts;
    page.canonical = e.canonical;
    page.adsenseScript = e.adsense.scriptFound;
    page.publisherIdsLast4 = pubIds;
    page.ga4Ids = e.analytics.ga4Ids;
    page.gtmIds = e.analytics.gtmIds;
    page.adNetworks = e.adNetworks;
    page.jsonLdTypes = e.jsonLdTypes;
    if (e.jsonLdErrors.length > 0) page.jsonLdErrors = e.jsonLdErrors;
    if (e.hreflang !== undefined) page.hreflang = e.hreflang;
    page.mayNeedJavaScript = e.mayNeedJavaScript;
  }
  if (p.htmlBytes !== undefined) page.bytes = p.htmlBytes;
  return page;
}

function summarize(results: CheckResult[]): CheckReport['summary'] {
  const counts: Record<CheckStatus, number> = {
    PASS: 0,
    WARN: 0,
    FAIL: 0,
    UNKNOWN: 0,
    NOT_APPLICABLE: 0,
  };
  for (const result of results) counts[result.status] += 1;
  return {
    total: 20,
    observed: counts.PASS + counts.WARN + counts.FAIL,
    pass: counts.PASS,
    warn: counts.WARN,
    fail: counts.FAIL,
    unknown: counts.UNKNOWN,
    notApplicable: counts.NOT_APPLICABLE,
    attention: counts.WARN + counts.FAIL,
  };
}

/**
 * Audit a local static site build directory completely offline (`requestsUsed: 0`,
 * `observationMode: 'local-files'`).
 *
 * Strictly confines all file reads to `realpath(dirPath)` (rejecting symlink escapes),
 * enforces byte caps (`2 MiB` HTML, `512 KiB` robots/ads/llms, `1 MiB` sitemap), evaluates
 * all static-HTML/robots/ads/sitemap checks, and marks network-only checks (#1, #2, #13,
 * #14, #18) honestly as `NOT_APPLICABLE`.
 *
 * @param dirPath - Path to an existing static build output directory.
 * @param options - Optional profile, `baseUrl`, `criticalPaths`, `maxPages`, and `now` clock.
 * @returns Completed Checker v3 {@link CheckReport} with `observationMode: 'local-files'`.
 * @throws {Error} When `dirPath` does not exist, is not a directory, or `baseUrl` is invalid.
 */
export async function checkDirectory(
  dirPath: string,
  options: CheckDirectoryOptions = {},
): Promise<CheckReport> {
  if (typeof dirPath !== 'string' || dirPath.trim() === '') {
    throw new Error('Directory path must be a non-empty string.');
  }

  let dirStat: Awaited<ReturnType<typeof stat>>;
  try {
    dirStat = await stat(dirPath);
  } catch {
    throw new Error(`Directory does not exist or cannot be accessed: ${dirPath}`);
  }
  if (!dirStat.isDirectory()) {
    throw new Error(`Target path is not a directory: ${dirPath}`);
  }

  const rootReal = await realpath(dirPath);
  const { origin, host, domain } = parseBaseUrl(options.baseUrl);
  const allowLocalSitemap = isLoopbackHostname(host);
  const now = options.now ?? Date.now;
  const checkedAt = new Date(now()).toISOString();
  const profile: CheckProfile = options.profile ?? 'auto';
  const maxPages = Math.max(1, Math.min(Math.trunc(options.maxPages ?? 2), 5));

  // 1. robots.txt
  const robotsFile = await safeReadFile(rootReal, 'robots.txt', TEXT_MAX_BYTES);
  const robotsProbe: RobotsProbe = { fetched: false };
  let robotsParsed: Robots | undefined;
  let robotsText: string | undefined;
  let robotsAnalysis: { traces: RobotsDecisionTrace[]; warnings: string[] } | undefined;

  if (robotsFile.kind === 'escaped') {
    robotsProbe.state = 'error';
    robotsProbe.unknownReason = 'ssrf';
  } else if (robotsFile.kind === 'missing') {
    robotsProbe.fetched = true;
    robotsProbe.status = 404;
    robotsProbe.state = 'allow_all_404';
  } else {
    robotsText = robotsFile.text;
    robotsProbe.fetched = true;
    robotsProbe.status = 200;
    robotsProbe.url = `${origin}/robots.txt`;
    if (isEmptyRobotsBody(robotsFile.text)) {
      robotsProbe.state = 'empty_200';
    } else if (!isReadableRobotsBody(robotsFile.text)) {
      robotsProbe.state = 'malformed';
    } else {
      try {
        robotsParsed = parseRobotsTxt(robotsFile.text, `${origin}/robots.txt`);
        robotsProbe.state = 'parsed';
        robotsProbe.robots = robotsParsed;
        robotsProbe.readable = true;
        const analyzed = analyzeRobotsTxt(robotsFile.text, ['/']);
        if (analyzed.ok) {
          robotsAnalysis = { traces: analyzed.traces, warnings: analyzed.warnings };
        }
      } catch {
        robotsProbe.state = 'malformed';
      }
    }
  }

  // 2. ads.txt
  const adsFile = await safeReadFile(rootReal, 'ads.txt', TEXT_MAX_BYTES);
  let adsProbe: AdsTxtProbe;
  if (adsFile.kind === 'escaped') {
    adsProbe = { fetched: false, present: false, failKind: 'ssrf' };
  } else if (adsFile.kind === 'missing') {
    adsProbe = { fetched: false, present: false, status: 404 };
  } else {
    const adsTxt = parseAdsTxt(adsFile.text);
    const analysis = analyzeAdsTxt(adsFile.text);
    adsProbe = {
      fetched: true,
      present: true,
      status: 200,
      adsTxt,
      truncated: adsFile.truncated,
      url: `${origin}/ads.txt`,
      issueCount: analysis.ok ? analysis.problems : undefined,
      empty: adsTxt.records.length === 0,
    };
  }

  // 3. sitemap.xml (or same-origin / relative sitemap path declared in robots.txt)
  const sitemapSpec = resolveLocalSitemapPath(robotsText, robotsParsed, origin, host);
  const sitemapFile = await safeReadFile(rootReal, sitemapSpec.relPath, SITEMAP_MAX_BYTES);
  let sitemapProbe: SitemapProbe;
  let sitemapEntries: SitemapUrl[] = [];

  if (sitemapFile.kind === 'escaped') {
    sitemapProbe = {
      found: sitemapSpec.source === 'robots',
      reachable: false,
      url: sitemapSpec.url,
      source: sitemapSpec.source,
      unknownReason: 'ssrf',
    };
  } else if (sitemapFile.kind === 'missing') {
    sitemapProbe = {
      found: sitemapSpec.source === 'robots',
      reachable: false,
      url: sitemapSpec.url,
      source: sitemapSpec.source,
    };
  } else {
    const decoded = decodeSitemapFile(sitemapFile, sitemapSpec.relPath);
    if (decoded === null) {
      sitemapProbe = {
        found: true,
        reachable: true,
        url: sitemapSpec.url,
        source: sitemapSpec.source,
        kind: 'unknown',
        validXml: false,
        truncated: sitemapFile.truncated,
      };
    } else {
      let parsedXml = parseSitemap(decoded, host, { allowLocal: allowLocalSitemap });
      let sitemapUrl = sitemapSpec.url;
      let truncated = sitemapFile.truncated;
      let invalidUrls = parsedXml.invalidUrls;
      const indexSample = parsedXml.kind === 'index';

      if (!truncated && parsedXml.kind === 'index' && parsedXml.firstChild) {
        try {
          const child = new URL(parsedXml.firstChild);
          if (normalizeHost(child.hostname) === normalizeHost(host)) {
            const childRel = child.pathname.replace(/^\/+/, '');
            const childFile = await safeReadFile(rootReal, childRel, SITEMAP_MAX_BYTES);
            if (childFile.kind === 'ok') {
              const childXml = decodeSitemapFile(childFile, childRel);
              if (childXml !== null) {
                truncated = childFile.truncated;
                parsedXml = parseSitemap(childXml, host, { allowLocal: allowLocalSitemap });
                invalidUrls += parsedXml.invalidUrls;
                sitemapUrl = stripQuery(parsedXml.kind ? child.href : sitemapUrl);
              }
            }
          }
        } catch {
          /* keep index sitemap summary */
        }
      }

      sitemapEntries = truncated ? [] : parsedXml.urls;
      sitemapProbe = {
        found: true,
        reachable: true,
        url: sitemapUrl,
        source: sitemapSpec.source,
        kind: parsedXml.kind,
        urlCount: parsedXml.urls.length,
        validXml: parsedXml.validXml,
        truncated,
        invalidUrls,
        entries: parsedXml.urls,
        indexSample,
      };
    }
  }

  // 4. Primary index.html (/)
  const homeUrl = `${origin}/`;
  const homeFile = await safeReadFile(rootReal, 'index.html', HTML_MAX_BYTES);
  let primaryPage: PageProbe | undefined;
  let homeProbe: HomeProbe;

  if (homeFile.kind === 'ok') {
    primaryPage = {
      url: homeUrl,
      requested: homeUrl,
      ok: true,
      status: 200,
      finalUrl: homeUrl,
      redirectChain: [homeUrl],
      extracted: extractHtml(homeFile.text, homeUrl, {}),
      htmlBytes: homeFile.bytes,
      truncated: homeFile.truncated,
    };
    homeProbe = {
      ok: true,
      status: 200,
      finalUrl: homeUrl,
      redirectChain: [homeUrl],
      https: origin.startsWith('https:'),
    };
  } else if (homeFile.kind === 'escaped') {
    primaryPage = {
      url: homeUrl,
      requested: homeUrl,
      ok: false,
      failReason: 'rejected symlink outside target directory',
      failReasonKind: 'ssrf',
    };
    homeProbe = {
      ok: false,
      https: origin.startsWith('https:'),
      failReason: 'rejected symlink outside target directory',
      unknownReason: 'ssrf',
    };
  } else {
    homeProbe = {
      ok: false,
      https: origin.startsWith('https:'),
      failReason: 'index.html not found in target directory',
      unknownReason: 'not_observed',
    };
  }

  // 5. Additional sampled content HTML routes: criticalPaths -> sitemap -> discovered HTML files
  type CandidateRoute = { url: string; pathname: string };
  const candidates: CandidateRoute[] = [];
  const seenPathnames = new Set<string>(['/']);
  const criticalCountLimit = 3;
  let criticalAdded = 0;

  for (const rawPath of options.criticalPaths ?? []) {
    if (criticalAdded >= criticalCountLimit) break;
    if (typeof rawPath !== 'string' || hasControlChars(rawPath)) continue;
    const trimmed = rawPath.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) continue;
    let resolved: URL;
    try {
      resolved = new URL(trimmed, origin);
    } catch {
      continue;
    }
    if (resolved.origin !== origin) continue;
    const pathname = resolved.pathname || '/';
    if (seenPathnames.has(pathname)) continue;
    seenPathnames.add(pathname);
    candidates.push({ url: stripQuery(resolved.href), pathname });
    criticalAdded += 1;
  }

  for (const entry of sitemapEntries) {
    try {
      const parsedEntry = new URL(entry.loc);
      if (normalizeHost(parsedEntry.hostname) !== normalizeHost(host)) continue;
      const pathname = parsedEntry.pathname || '/';
      if (seenPathnames.has(pathname)) continue;
      seenPathnames.add(pathname);
      candidates.push({ url: stripQuery(parsedEntry.href), pathname });
    } catch {
      /* ignore unparseable sitemap URL */
    }
  }

  const discoveredRoutes = await discoverHtmlRoutes(rootReal);
  for (const routePath of discoveredRoutes) {
    if (seenPathnames.has(routePath)) continue;
    seenPathnames.add(routePath);
    candidates.push({ url: `${origin}${routePath}`, pathname: routePath });
  }

  const effectiveMaxPages = Math.max(maxPages, criticalAdded);
  const sampled: PageProbe[] = [];

  for (const candidate of candidates) {
    if (sampled.length >= effectiveMaxPages) break;
    const fileRes = await readRouteHtml(rootReal, candidate.pathname);
    if (fileRes.kind === 'missing') continue;
    if (fileRes.kind === 'escaped') {
      sampled.push({
        url: candidate.url,
        requested: candidate.url,
        ok: false,
        failReason: 'rejected symlink outside target directory',
        failReasonKind: 'ssrf',
      });
      continue;
    }
    sampled.push({
      url: candidate.url,
      requested: candidate.url,
      ok: true,
      status: 200,
      finalUrl: candidate.url,
      redirectChain: [candidate.url],
      extracted: extractHtml(fileRes.text, candidate.url, {}),
      htmlBytes: fileRes.bytes,
      truncated: fileRes.truncated,
    });
  }

  const pages: PageProbe[] = primaryPage ? [primaryPage, ...sampled] : [...sampled];

  // 6. /llms.txt
  const linkedFromHome = primaryPage?.extracted?.llmsTxtLinked;
  const llmsFile = await safeReadFile(rootReal, 'llms.txt', TEXT_MAX_BYTES);
  let llmsTxt: ReportLlmsTxt;
  if (llmsFile.kind === 'escaped') {
    llmsTxt = {
      checked: true,
      status: 'error',
      ...(linkedFromHome !== undefined ? { linkedFromHome } : {}),
    };
  } else if (llmsFile.kind === 'missing') {
    llmsTxt = {
      checked: true,
      status: '404',
      httpStatus: 404,
      url: `${origin}/llms.txt`,
      ...(linkedFromHome !== undefined ? { linkedFromHome } : {}),
    };
  } else {
    const cls = classifyLlmsTxt(200, { 'content-type': 'text/plain' }, llmsFile.text);
    llmsTxt = {
      checked: true,
      status: cls.status,
      httpStatus: 200,
      url: `${origin}/llms.txt`,
      bytes: llmsFile.bytes,
      ...(cls.title !== undefined ? { title: cls.title } : {}),
      ...(cls.linkCount !== undefined ? { linkCount: cls.linkCount } : {}),
      ...(linkedFromHome !== undefined ? { linkedFromHome } : {}),
    };
  }

  // 7. Profile & check execution
  const hasAdSignals = pages.some(
    (p) =>
      p.extracted !== undefined &&
      (p.extracted.adsense.scriptFound || p.extracted.adNetworks.length > 0),
  );
  const effectiveProfile: Exclude<CheckProfile, 'auto'> =
    profile === 'auto' ? (hasAdSignals ? 'publisher' : 'saas') : profile;

  const canonicalization: CanonicalizationProbe = {
    inputHost: host,
    http: 'not-run',
    alternate: 'not-run',
    localMode: true,
    evidence: [NETWORK_ONLY_EVIDENCE],
  };

  const checksInput: ChecksInput = {
    domain,
    checkedAt,
    profile,
    effectiveProfile,
    localMode: true,
    pageTarget: false,
    home: homeProbe,
    canonicalization,
    robots: robotsProbe,
    sitemap: sitemapProbe,
    pages,
    adsTxt: adsProbe,
  };

  const results = runChecks(checksInput).map((result) =>
    NETWORK_ONLY_CHECK_IDS.has(result.id)
      ? makeResult(result.id, 'NOT_APPLICABLE', [NETWORK_ONLY_EVIDENCE])
      : result,
  );

  // 8. Honest coverage & summary
  const usableCount = pages.filter((p) => p.ok && p.extracted !== undefined).length;
  let coverage: CheckReport['coverage'];
  if (!primaryPage?.ok && usableCount === 0) coverage = 'unreachable';
  else if (!primaryPage?.ok || results.some((r) => r.status === 'UNKNOWN')) coverage = 'partial';
  else coverage = 'complete';

  const allowAll = robotsProbe.state === 'allow_all_404' || robotsProbe.state === 'empty_200';
  const robotPaths: string[] = [];
  for (const p of pages) {
    try {
      const path = new URL(p.requested).pathname || '/';
      if (!robotPaths.includes(path)) robotPaths.push(path);
    } catch {
      /* ignore */
    }
  }
  const reportRobots: ReportRobots = {
    fetched: robotsProbe.fetched,
    bots: buildBotMatrix(robotsParsed, allowAll, homeUrl, robotPaths),
    ...(robotsProbe.status !== undefined ? { status: robotsProbe.status } : {}),
    ...(robotsProbe.state !== undefined ? { state: robotsProbe.state } : {}),
    ...(robotsParsed
      ? {
          ourFetchAllowedHome: robotsParsed.isAllowed(homeUrl, 'CrawlVet-check'),
          googlebotAllowedHome: robotsParsed.isAllowedFor('Googlebot', homeUrl),
          sitemaps: robotsParsed.sitemaps,
        }
      : allowAll
        ? {
            ourFetchAllowedHome: true,
            googlebotAllowedHome: true,
            sitemaps: [],
          }
        : {}),
    ...(robotsAnalysis
      ? {
          traces: robotsAnalysis.traces,
          ...(robotsAnalysis.warnings.length > 0 ? { warnings: robotsAnalysis.warnings } : {}),
        }
      : {}),
  };

  return {
    schemaVersion: SCHEMA_VERSION,
    checkSetVersion: CHECK_SET_VERSION,
    checkerVersion: CHECKER_VERSION,
    rulesVersion: RULES_VERSION,
    checkedAt,
    target: homeUrl,
    domain,
    targetPath: '/',
    profile,
    effectiveProfile,
    observationMode: 'local-files',
    userAgent: DEFAULT_USER_AGENT,
    requestsUsed: 0,
    maxRequests: MAX_REQUESTS_PER_RUN,
    coverage,
    summary: summarize(results),
    results,
    pages: pages.map((page) => toReportPage(page, robotsParsed)),
    robots: reportRobots,
    adsTxt: {
      fetched: adsProbe.fetched,
      present: adsProbe.present,
      ...(adsProbe.status !== undefined ? { status: adsProbe.status } : {}),
      ...(adsProbe.adsTxt ? { recordCount: adsProbe.adsTxt.records.length } : {}),
      ...(adsProbe.issueCount !== undefined ? { issueCount: adsProbe.issueCount } : {}),
    } satisfies ReportAdsTxt,
    llmsTxt,
    canonicalization: {
      inputHost: host,
      http: 'not-run',
      alternate: 'not-run',
    } satisfies ReportCanonicalization,
  };
}
