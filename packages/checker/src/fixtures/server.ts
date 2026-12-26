import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Transport } from '../fetcher.ts';
import type { TimingBreakdown } from '../report.ts';
import type { Resolver } from '../ssrf/guard.ts';

/**
 * Local fixture HTTP server for end-to-end checker tests, reached WITHOUT weakening the SSRF
 * guard. Tests inject:
 *   (a) a resolver that returns a PUBLIC-range address for fixture hostnames (so the guard's
 *       address screening passes exactly as it would for a real public host), and
 *   (b) a transport that maps that validated address to the local server's socket while
 *       preserving the original host and scheme in fixture headers.
 * The real hostname rules, blocklist, connect-time validation, per-hop redirect re-validation
 * and port/scheme/credential rules all still run. No flag disables them.
 */

export type FixtureResponse = {
  status: number;
  headers?: Record<string, string>;
  body?: string;
  /** Override staged timing for this response. */
  timing?: Partial<TimingBreakdown>;
};

type SiteScenario = {
  home?: FixtureResponse;
  robots?: FixtureResponse;
  ads?: FixtureResponse;
  sitemap?: FixtureResponse;
  llms?: FixtureResponse;
  pages?: Record<string, FixtureResponse>;
};

const HTML = { 'content-type': 'text/html; charset=utf-8' };
const TEXT = { 'content-type': 'text/plain' };
const XML = { 'content-type': 'application/xml' };

const LONG_TEXT =
  'This is a normal content page with plenty of visible text so it is not mistaken for a ' +
  'JavaScript app shell. It has several sentences of prose describing the topic in detail.';

const FULL_META =
  '<title>Fixture</title><meta name="description" content="Sample page"><meta property="og:title" content="Fixture"><meta property="og:image" content="https://fixture.example.com/photo.jpg"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article"}</script>';

function page(head: string, bodyText = LONG_TEXT): FixtureResponse {
  return {
    status: 200,
    headers: HTML,
    body: `<!doctype html><html><head>${head}</head><body><article>${bodyText}</article></body></html>`,
  };
}

function canonical(url: string): string {
  return `<link rel="canonical" href="${url}">`;
}

const PUB = 'ca-pub-4827391056283714';
const ADS_LINE = 'google.com, pub-4827391056283714, DIRECT, f08c47fec0942fa0\n';

function sitemapXml(urls: { loc: string; lastmod?: string }[]): string {
  const entries = urls
    .map(
      (u) => `<url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`,
    )
    .join('');
  return `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`;
}

const BIG_TEXT = 'Synthetic content block. '.repeat(24_000); // ~576 KB

function buildScenarios(): Record<string, SiteScenario> {
  const h = (host: string) => `https://${host}`;
  const publisherHome = page(
    `${canonical(`${h('fixture.example.com')}/`)}<script src="//pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${PUB}"></script><script src="https://cdn.cookielaw.org/consent.js"></script><script>gtag('config','G-FIXTURE123')</script>${FULL_META}`,
  );
  return {
    'fixture.example.com': {
      home: publisherHome,
      sitemap: {
        status: 200,
        headers: XML,
        body: sitemapXml([
          { loc: `${h('fixture.example.com')}/ok`, lastmod: '2026-11-30' },
          { loc: `${h('fixture.example.com')}/article`, lastmod: '2026-11-20' },
        ]),
      },
      pages: {
        '/ok': page(`${canonical(`${h('fixture.example.com')}/ok`)}${FULL_META}`),
        '/article': page(`${canonical(`${h('fixture.example.com')}/article`)}${FULL_META}`),
      },
    },
    'saas.example.com': {
      home: page(
        `${canonical(`${h('saas.example.com')}/`)}<script>gtag('config','G-SAAS12345')</script>${FULL_META}`,
      ),
      ads: { status: 404, headers: HTML, body: 'not found' },
      sitemap: {
        status: 200,
        headers: XML,
        body: sitemapXml([{ loc: `${h('saas.example.com')}/features`, lastmod: '2026-11-25' }]),
      },
      pages: {
        '/features': page(`${canonical(`${h('saas.example.com')}/features`)}${FULL_META}`),
      },
    },
    'challenge.example.com': {
      home: {
        status: 403,
        headers: { ...HTML, server: 'cloudflare' },
        body: '<html><head><title>Just a moment...</title></head><body>Checking your browser before accessing /cdn-cgi/challenge-platform</body></html>',
      },
    },
    'cloudfront202.example.com': {
      home: {
        status: 202,
        headers: { ...HTML, server: 'CloudFront', 'x-amz-cf-id': 'abc123' },
        body: '<html><body>Please wait while we verify your request.</body></html>',
      },
    },
    'paywall.example.com': {
      home: {
        status: 402,
        headers: { ...HTML, 'crawler-price': '0.005' },
        body: '<html><body>Payment required to crawl this page.</body></html>',
      },
    },
    'slow.example.com': {
      home: {
        ...page(`${canonical(`${h('slow.example.com')}/`)}${FULL_META}`),
        timing: { dnsMs: 10, tcpMs: 20, tlsMs: 30, serverTtfbMs: 950, totalTtfbMs: 1010 },
      },
    },
    'veryslow.example.com': {
      home: {
        ...page(`${canonical(`${h('veryslow.example.com')}/`)}${FULL_META}`),
        timing: { dnsMs: 10, tcpMs: 20, tlsMs: 30, serverTtfbMs: 1900, totalTtfbMs: 1960 },
      },
    },
    'bigpage.example.com': {
      home: page(`${canonical(`${h('bigpage.example.com')}/`)}${FULL_META}`, BIG_TEXT),
    },
    'robots404.example.com': {
      home: page(`${canonical(`${h('robots404.example.com')}/`)}${FULL_META}`),
      robots: { status: 404, headers: TEXT, body: 'not found' },
    },
    'robotsempty.example.com': {
      home: page(`${canonical(`${h('robotsempty.example.com')}/`)}${FULL_META}`),
      robots: { status: 200, headers: TEXT, body: '' },
    },
    'robotswaf.example.com': {
      home: page(`${canonical(`${h('robotswaf.example.com')}/`)}${FULL_META}`),
      robots: {
        status: 403,
        headers: { ...TEXT, server: 'cloudflare' },
        body: 'Just a moment... /cdn-cgi/challenge-platform',
      },
    },
    'robotsdisallow.example.com': {
      home: page(`${canonical(`${h('robotsdisallow.example.com')}/`)}${FULL_META}`),
      robots: {
        status: 200,
        headers: TEXT,
        body: `User-agent: *\nAllow: /\n\nUser-agent: Googlebot\nDisallow: /page\n\nUser-agent: AdsBot-Google\nDisallow: /page\n\nSitemap: ${h('robotsdisallow.example.com')}/sitemap.xml\n`,
      },
      ads: { status: 404, headers: HTML, body: 'not found' },
      sitemap: {
        status: 200,
        headers: XML,
        body: sitemapXml([
          { loc: `${h('robotsdisallow.example.com')}/page`, lastmod: '2026-11-25' },
        ]),
      },
      pages: {
        '/page': page(`${canonical(`${h('robotsdisallow.example.com')}/page`)}${FULL_META}`),
      },
    },
    'robotsmalformed.example.com': {
      home: page(`${canonical(`${h('robotsmalformed.example.com')}/`)}${FULL_META}`),
      robots: { status: 200, headers: TEXT, body: 'this is not a robots file\u0000' },
    },
    'pagetarget.example.com': {
      home: page(`${canonical(`${h('pagetarget.example.com')}/`)}${FULL_META}`),
      ads: { status: 404, headers: HTML, body: 'not found' },
      sitemap: {
        status: 200,
        headers: XML,
        body: sitemapXml([
          { loc: `${h('pagetarget.example.com')}/blog/my-post`, lastmod: '2026-11-30' },
          { loc: `${h('pagetarget.example.com')}/blog/other`, lastmod: '2026-11-20' },
        ]),
      },
      pages: {
        '/blog/my-post': page(
          `${canonical(`${h('pagetarget.example.com')}/blog/my-post`)}${FULL_META}`,
        ),
        '/blog/other': page(
          `${canonical(`${h('pagetarget.example.com')}/blog/other`)}${FULL_META}`,
        ),
      },
      llms: {
        status: 200,
        headers: TEXT,
        body: '# Page Target\n\n- [Home](https://pagetarget.example.com/)\n',
      },
    },
    'nolastmod.example.com': {
      home: page(`${canonical(`${h('nolastmod.example.com')}/`)}${FULL_META}`),
      ads: { status: 404, headers: HTML, body: 'not found' },
      sitemap: {
        status: 200,
        headers: XML,
        body: sitemapXml([{ loc: `${h('nolastmod.example.com')}/post-1` }]),
      },
      pages: {
        '/post-1': page(`${canonical(`${h('nolastmod.example.com')}/post-1`)}${FULL_META}`),
      },
    },
    'llms.example.com': {
      home: page(
        `${canonical(`${h('llms.example.com')}/`)}<link rel="alternate" type="text/markdown" href="/llms.txt">${FULL_META}`,
      ),
      ads: { status: 404, headers: HTML, body: 'not found' },
      llms: {
        status: 200,
        headers: TEXT,
        body: '# Example Guide\n\n> Summary\n\n- [Docs](https://example.com/docs)\n- [API](https://example.com/api)\n',
      },
    },
    'softllms.example.com': {
      home: page(
        `${canonical(`${h('softllms.example.com')}/`)}<a href="/llms.txt">llms</a>${FULL_META}`,
      ),
      ads: { status: 404, headers: HTML, body: 'not found' },
      llms: {
        status: 200,
        headers: HTML,
        body: '<!doctype html><html><body>Page not found</body></html>',
      },
    },
    'llmswaf.example.com': {
      home: page(
        `${canonical(`${h('llmswaf.example.com')}/`)}<link rel="alternate" href="/llms.txt">${FULL_META}`,
      ),
      ads: { status: 404, headers: HTML, body: 'not found' },
      llms: {
        status: 403,
        headers: { ...TEXT, server: 'cloudflare' },
        body: 'Just a moment... /cdn-cgi/challenge-platform',
      },
    },
    'wwwcanon.example.com': {},
    'www.wwwcanon.example.com': {
      home: page(`${canonical(`${h('www.wwwcanon.example.com')}/`)}${FULL_META}`),
    },
    'split-host.example.com': {
      home: page(`${canonical(`${h('split-host.example.com')}/`)}${FULL_META}`),
      ads: { status: 404, headers: HTML, body: 'not found' },
    },
    'www.split-host.example.com': {
      home: page(`${canonical(`${h('www.split-host.example.com')}/`)}${FULL_META}`),
      ads: { status: 404, headers: HTML, body: 'not found' },
    },
  };
}

const SCENARIOS = buildScenarios();
const BARE_TO_WWW = new Set(['wwwcanon.example.com']);
const WWW_CANON_HOSTS = new Set(['www.wwwcanon.example.com']);
const SPLIT_HOSTS = new Set(['split-host.example.com', 'www.split-host.example.com']);

export const FIXTURE_HOSTS = {
  content: 'fixture.example.com',
  saas: 'saas.example.com',
  challenge: 'challenge.example.com',
  cloudfront202: 'cloudfront202.example.com',
  paywall: 'paywall.example.com',
  slow: 'slow.example.com',
  veryslow: 'veryslow.example.com',
  bigpage: 'bigpage.example.com',
  robots404: 'robots404.example.com',
  robotsempty: 'robotsempty.example.com',
  robotswaf: 'robotswaf.example.com',
  robotsdisallow: 'robotsdisallow.example.com',
  robotsmalformed: 'robotsmalformed.example.com',
  pagetarget: 'pagetarget.example.com',
  nolastmod: 'nolastmod.example.com',
  llms: 'llms.example.com',
  softllms: 'softllms.example.com',
  llmswaf: 'llmswaf.example.com',
  wwwcanon: 'wwwcanon.example.com',
  splitHost: 'split-host.example.com',
} as const;

type ServerRequestLog = {
  host: string;
  path: string;
  headers: Record<string, string>;
};

export type FixtureServer = {
  server: Server;
  port: number;
  hosts: string[];
  resolver: Resolver;
  transport: Transport;
  requests: ServerRequestLog[];
  close(): Promise<void>;
};

const RESOLVED_PUBLIC = '8.8.8.8';

function defaultTiming(override?: Partial<TimingBreakdown>): TimingBreakdown {
  const dnsMs = override?.dnsMs ?? 5;
  const tcpMs = override?.tcpMs ?? 10;
  const tlsMs = override?.tlsMs ?? 15;
  const serverTtfbMs = override?.serverTtfbMs ?? 60;
  return {
    dnsMs,
    tcpMs,
    tlsMs,
    serverTtfbMs,
    totalTtfbMs: override?.totalTtfbMs ?? dnsMs + tcpMs + tlsMs + serverTtfbMs,
  };
}

function redirect(location: string): FixtureResponse {
  return { status: 301, headers: { location }, body: '' };
}

function resolveRoute(
  host: string,
  path: string,
  scheme: string,
): { response: FixtureResponse; timing?: Partial<TimingBreakdown> } {
  // Canonicalization behaviour for root path (unless the host opts out).
  if (path === '/' && !SPLIT_HOSTS.has(host)) {
    if (scheme === 'http') {
      return { response: redirect(`https://${host}/`) };
    }
    if (BARE_TO_WWW.has(host)) {
      return { response: redirect(`https://www.${host}/`) };
    }
    if (host.startsWith('www.') && !WWW_CANON_HOSTS.has(host)) {
      return { response: redirect(`https://${host.slice(4)}/`) };
    }
  }

  const scenario = SCENARIOS[host];
  if (scenario) {
    if (path === '/') {
      if (scenario.home) return { response: scenario.home, timing: scenario.home.timing };
      return {
        response: { status: 404, headers: HTML, body: '<html><body>not found</body></html>' },
      };
    }
    if (path === '/robots.txt') {
      if (scenario.robots) return { response: scenario.robots, timing: scenario.robots.timing };
      return {
        response: {
          status: 200,
          headers: TEXT,
          body: `User-agent: *\nAllow: /\nSitemap: https://${host}/sitemap.xml\n`,
        },
      };
    }
    if (path === '/ads.txt') {
      if (scenario.ads) return { response: scenario.ads, timing: scenario.ads.timing };
      return { response: { status: 200, headers: TEXT, body: ADS_LINE } };
    }
    if (path === '/sitemap.xml') {
      if (scenario.sitemap) return { response: scenario.sitemap, timing: scenario.sitemap.timing };
      return {
        response: {
          status: 200,
          headers: XML,
          body: sitemapXml([]),
        },
      };
    }
    if (path === '/llms.txt') {
      if (scenario.llms) return { response: scenario.llms, timing: scenario.llms.timing };
      return { response: { status: 404, headers: TEXT, body: 'not found' } };
    }
    const custom = scenario.pages?.[path];
    if (custom) return { response: custom, timing: custom.timing };
    return {
      response: { status: 404, headers: HTML, body: '<html><body>not found</body></html>' },
    };
  }

  // Unknown host (www sibling / redirect target): serve minimal per-path defaults.
  if (path === '/robots.txt') {
    return {
      response: {
        status: 200,
        headers: TEXT,
        body: `User-agent: *\nAllow: /\nSitemap: https://${host}/sitemap.xml\n`,
      },
    };
  }
  if (path === '/ads.txt') return { response: { status: 200, headers: TEXT, body: ADS_LINE } };
  if (path === '/sitemap.xml')
    return { response: { status: 200, headers: XML, body: sitemapXml([]) } };
  if (path === '/llms.txt') return { response: { status: 404, headers: TEXT, body: 'not found' } };
  return { response: { status: 404, headers: HTML, body: '<html><body>not found</body></html>' } };
}

function resolveAllHosts(): string[] {
  const hosts = new Set<string>();
  for (const host of Object.keys(SCENARIOS)) {
    hosts.add(host);
    hosts.add(host.startsWith('www.') ? host.slice(4) : `www.${host}`);
  }
  hosts.add('www.wwwcanon.example.com');
  return [...hosts];
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const requests: ServerRequestLog[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://placeholder');
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      headers[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value ?? '');
    }
    const intendedHost =
      headers['x-fixture-host'] ?? (headers.host ?? '').split(':')[0] ?? 'fixture.example.com';
    const scheme = headers['x-fixture-scheme'] ?? 'https';
    requests.push({ host: intendedHost, path: url.pathname, headers });

    const { response, timing } = resolveRoute(intendedHost, url.pathname, scheme);
    const body = response.body ?? '';
    const responseHeaders: Record<string, string> = {
      ...(response.headers ?? {}),
      'x-fixture-timing': JSON.stringify(defaultTiming(timing)),
    };
    if (scheme === 'https' && responseHeaders['strict-transport-security'] === undefined) {
      responseHeaders['strict-transport-security'] = 'max-age=31536000; includeSubDomains';
    }
    res.writeHead(response.status, responseHeaders);
    res.end(body);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('fixture server did not bind a port');
  }
  const port = address.port;
  const hosts = resolveAllHosts();

  const resolver: Resolver = async (hostname) => {
    if (hostname === 'www.altblocked.example.com') return [{ address: '10.0.0.5', family: 4 }];
    if (hostname === 'dns-to-private.example.com') return [{ address: '10.0.0.5', family: 4 }];
    if (hostname === 'www.nodnsalt.example.com') {
      const err = new Error('getaddrinfo ENOTFOUND www.nodnsalt.example.com') as Error & {
        code?: string;
      };
      err.code = 'ENOTFOUND';
      throw err;
    }
    if (hosts.includes(hostname)) return [{ address: RESOLVED_PUBLIC, family: 4 }];
    return [{ address: RESOLVED_PUBLIC, family: 4 }];
  };

  const transport: Transport = async (targetUrl, opts) => {
    const local = new URL(targetUrl.toString());
    const originalHost = local.hostname;
    const originalScheme = local.protocol.replace(':', '');
    local.hostname = '127.0.0.1';
    local.port = String(port);
    local.protocol = 'http:';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    try {
      const response = await fetch(local.toString(), {
        headers: {
          'user-agent': opts.headers['user-agent'] ?? opts.userAgent,
          accept: opts.headers.accept ?? '*/*',
          'accept-language': opts.headers['accept-language'] ?? 'en',
          host: originalHost,
          'x-fixture-host': originalHost,
          'x-fixture-scheme': originalScheme,
        },
        redirect: 'manual',
        signal: controller.signal,
      });
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((v, k) => {
        responseHeaders[k.toLowerCase()] = v;
      });
      const timingHeader = responseHeaders['x-fixture-timing'];
      delete responseHeaders['x-fixture-timing'];
      let timing: TimingBreakdown | undefined;
      if (timingHeader) {
        try {
          timing = JSON.parse(timingHeader) as TimingBreakdown;
        } catch {
          timing = undefined;
        }
      }
      const buf = Buffer.from(await response.arrayBuffer());
      const capped = buf.length > opts.maxBytes ? buf.subarray(0, opts.maxBytes) : buf;
      return {
        status: response.status,
        headers: responseHeaders,
        body: capped,
        truncated: buf.length > opts.maxBytes,
        ...(timing ? { timing, ttfbMs: timing.totalTtfbMs } : {}),
      };
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    server,
    port,
    hosts,
    resolver,
    transport,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}

export const FIXTURE_PUBLIC_ADDR = RESOLVED_PUBLIC;
