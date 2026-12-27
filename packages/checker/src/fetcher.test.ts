import { createServer } from 'node:http';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ACCEPT_BY_KIND,
  ACCEPT_ENCODING,
  ACCEPT_LANGUAGE,
  buildRequestHeaders,
  createFetcher,
  type FetchKind,
  normalizeTiming,
  type RawResponse,
  type Transport,
} from './fetcher.ts';
import type { Resolver } from './ssrf/guard.ts';

const publicResolver: Resolver = async (hostname) => {
  if (hostname.endsWith('.internal.test')) return [{ address: '10.0.0.5', family: 4 }];
  if (hostname === 'meta.example.com') return [{ address: '169.254.169.254', family: 4 }];
  return [{ address: '93.184.216.34', family: 4 }];
};

function res(partial: Partial<RawResponse> & Pick<RawResponse, 'status'>): RawResponse {
  return {
    status: partial.status,
    headers: partial.headers ?? {},
    body: partial.body ?? Buffer.alloc(0),
    truncated: partial.truncated ?? false,
    ...(partial.ttfbMs === undefined ? {} : { ttfbMs: partial.ttfbMs }),
    ...(partial.timing === undefined ? {} : { timing: partial.timing }),
  };
}

function scriptedTransport(script: (url: string) => RawResponse | Promise<RawResponse>): Transport {
  return async (url) => script(url.toString());
}

function newFetcher(transport: Transport, resolver: Resolver = publicResolver) {
  const sleeps: number[] = [];
  const fetcher = createFetcher({
    resolver,
    transport,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: (() => {
      let t = 0;
      return () => (t += 5);
    })(),
  });
  return { fetcher, sleeps };
}

describe('request headers (patch 1: kind-specific Accept + Accept-Language)', () => {
  it('builds standard Accept headers per kind with Accept-Language and encoding', () => {
    expect(ACCEPT_BY_KIND.html).toBe(
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    );
    expect(ACCEPT_BY_KIND.robots).toBe('text/plain,*/*;q=0.8');
    expect(ACCEPT_BY_KIND.ads).toBe('text/plain,*/*;q=0.8');
    expect(ACCEPT_BY_KIND.llms).toBe('text/plain,*/*;q=0.8');
    expect(ACCEPT_BY_KIND.sitemap).toBe('application/xml,text/xml,*/*;q=0.8');
    expect(ACCEPT_LANGUAGE).toBe('en-US,en;q=0.9');
    expect(ACCEPT_ENCODING).toBe('gzip, br');
    expect(buildRequestHeaders('html', 'CrawlVet-check/1.0')).toEqual({
      'user-agent': 'CrawlVet-check/1.0',
      accept: ACCEPT_BY_KIND.html,
      'accept-language': ACCEPT_LANGUAGE,
      'accept-encoding': ACCEPT_ENCODING,
    });
  });

  it('passes merged headers by kind to the transport', async () => {
    const seen: Record<string, string>[] = [];
    const transport: Transport = async (_url, opts) => {
      seen.push(opts.headers);
      return res({
        status: 200,
        headers: { 'content-type': 'text/plain' },
        body: Buffer.from('ok'),
      });
    };
    const { fetcher } = newFetcher(transport);
    for (const kind of ['html', 'robots', 'ads', 'sitemap', 'llms'] as FetchKind[]) {
      await fetcher.fetch(`https://example.com/${kind}`, { kind });
    }
    expect(seen.map((h) => h.accept)).toEqual([
      ACCEPT_BY_KIND.html,
      ACCEPT_BY_KIND.robots,
      ACCEPT_BY_KIND.ads,
      ACCEPT_BY_KIND.sitemap,
      ACCEPT_BY_KIND.llms,
    ]);
    for (const headers of seen) {
      expect(headers['accept-language']).toBe('en-US,en;q=0.9');
      expect(headers['accept-encoding']).toBe('gzip, br');
      expect(headers['user-agent']).toBe('CrawlVet-check/1.0');
    }
  });
});

describe('staged timing (patch 5)', () => {
  it('passes staged dns/tcp/tls/server/total timing through unchanged', async () => {
    const timing = {
      dnsMs: 12,
      tcpMs: 24,
      tlsMs: 36,
      serverTtfbMs: 321,
      totalTtfbMs: 393,
    };
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: Buffer.from('x'),
          timing,
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.timing).toEqual(timing);
      expect(r.ttfbMs).toBe(393);
    }
  });

  it('falls back to ttfbMs when staged fields are not supplied', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: Buffer.from('x'),
          ttfbMs: 850,
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.timing?.serverTtfbMs).toBe(850);
      expect(r.timing?.totalTtfbMs).toBe(850);
      expect(r.ttfbMs).toBe(850);
    }
  });

  it('normalizeTiming derives server TTFB from total minus handshake when only total is staged', () => {
    const t = normalizeTiming({
      timing: { dnsMs: 10, tcpMs: 20, tlsMs: 30, totalTtfbMs: 1000 },
    });
    expect(t).toEqual({
      dnsMs: 10,
      tcpMs: 20,
      tlsMs: 30,
      serverTtfbMs: 940,
      totalTtfbMs: 1000,
    });
    expect(normalizeTiming({})).toBeUndefined();
  });
});

describe('polite fetcher core', () => {
  it('charges DNS against the per-run deadline before making a request', async () => {
    let time = 0;
    let calls = 0;
    const fetcher = createFetcher({
      now: () => time,
      resolver: async () => {
        time += 31_000;
        return [{ address: '93.184.216.34', family: 4 }];
      },
      transport: async () => {
        calls += 1;
        return res({ status: 200, headers: { 'content-type': 'text/html' } });
      },
      sleep: async () => {},
    });
    const result = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(result).toMatchObject({ ok: false, code: 'deadline' });
    expect(calls).toBe(0);
  });

  it('stops at the run deadline while pacing a second request to the same host', async () => {
    let time = 0;
    let calls = 0;
    const fetcher = createFetcher({
      now: () => time,
      resolver: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async () => {
        calls += 1;
        return res({
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: Buffer.from('x'),
        });
      },
      sleep: async (ms) => {
        time += ms;
      },
    });
    time = 29_000;
    expect((await fetcher.fetch('https://example.com/one', { kind: 'html' })).ok).toBe(true);
    const second = await fetcher.fetch('https://example.com/two', { kind: 'html' });
    expect(second).toMatchObject({ ok: false, code: 'deadline' });
    expect(calls).toBe(1);
  });

  it('fetches a simple 200 and returns the body', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: Buffer.from('<html>hi</html>'),
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.status).toBe(200);
      expect(r.text).toContain('hi');
      expect(r.finalUrl).toBe('https://example.com/');
    }
  });

  it('follows manual redirects and records the chain', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport((url) => {
        if (url === 'https://example.com/')
          return res({ status: 301, headers: { location: '/final' } });
        if (url === 'https://example.com/final')
          return res({
            status: 200,
            headers: { 'content-type': 'text/html' },
            body: Buffer.from('ok'),
          });
        return res({ status: 404 });
      }),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.finalUrl).toBe('https://example.com/final');
      expect(r.redirectChain).toEqual(['https://example.com/', 'https://example.com/final']);
      expect(r.redirectHops).toEqual([
        {
          url: 'https://example.com/',
          status: 301,
          location: 'https://example.com/final',
          temporary: false,
        },
      ]);
    }
  });

  it('records query-stripped per-hop redirect metadata including temporary and protocolDowngrade', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport((url) => {
        if (url === 'https://example.com/?token=secret') {
          return res({
            status: 302,
            headers: { location: 'http://www.example.com/landing?utm=1' },
          });
        }
        if (url === 'http://www.example.com/landing?utm=1') {
          return res({ status: 308, headers: { location: 'https://www.example.com/final?ok=1' } });
        }
        return res({
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: Buffer.from('ok'),
        });
      }),
    );
    const r = await fetcher.fetch('https://example.com/?token=secret', { kind: 'html' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.redirectHops).toEqual([
        {
          url: 'https://example.com/',
          status: 302,
          location: 'http://www.example.com/landing',
          temporary: true,
          protocolDowngrade: true,
        },
        {
          url: 'http://www.example.com/landing',
          status: 308,
          location: 'https://www.example.com/final',
          temporary: false,
        },
      ]);
    }
  });

  it('rejects a redirect that points into a blocked address (per-hop revalidation)', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport((url) => {
        if (url === 'https://example.com/')
          return res({ status: 302, headers: { location: 'https://meta.example.com/' } });
        return res({ status: 200 });
      }),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/blocked|ssrf/i);
  });

  it('rejects a non-http(s) redirect target', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport(() => res({ status: 302, headers: { location: 'ftp://example.com/x' } })),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(false);
  });

  it('stops after more than 5 redirects', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport((url) => {
        const m = url.match(/\/r(\d+)$/);
        const n = m ? Number(m[1]) : 0;
        return res({ status: 302, headers: { location: `/r${n + 1}` } });
      }),
    );
    const r = await fetcher.fetch('https://example.com/r0', { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/redirect/i);
  });

  it('detects a redirect loop', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport((url) => {
        if (url === 'https://example.com/a')
          return res({ status: 302, headers: { location: '/b' } });
        return res({ status: 302, headers: { location: '/a' } });
      }),
    );
    const r = await fetcher.fetch('https://example.com/a', { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/redirect/i);
  });

  it('truncates a body over the size cap for its kind', async () => {
    const big = Buffer.alloc(3 * 1024 * 1024, 0x61);
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({ status: 200, headers: { 'content-type': 'text/html' }, body: big, truncated: true }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.truncated).toBe(true);
  });

  it('decompresses a gzipped sitemap', async () => {
    const xml = '<?xml version="1.0"?><urlset><url><loc>https://example.com/p</loc></url></urlset>';
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'application/gzip' },
          body: gzipSync(Buffer.from(xml)),
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/sitemap.xml.gz', {
      kind: 'sitemap',
      gzip: true,
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.text).toContain('<loc>https://example.com/p</loc>');
  });

  it('enforces the per-domain request budget (<=10)', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({ status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('x') }),
      ),
    );
    for (let i = 0; i < 10; i++) {
      const r = await fetcher.fetch(`https://example.com/p${i}`, { kind: 'html' });
      expect(r.ok).toBe(true);
    }
    const over = await fetcher.fetch('https://example.com/p11', { kind: 'html' });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.reason).toMatch(/budget|limit/i);
  });

  it('rate-limits to ~1 request per second per host (sleeps between requests)', async () => {
    const { fetcher, sleeps } = newFetcher(
      scriptedTransport(() =>
        res({ status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('x') }),
      ),
    );
    await fetcher.fetch('https://example.com/a', { kind: 'html' });
    await fetcher.fetch('https://example.com/b', { kind: 'html' });
    expect(sleeps.some((ms) => ms > 0)).toBe(true);
  });

  it('refuses a URL that fails the SSRF pre-check without calling the transport', async () => {
    const transport = vi.fn(scriptedTransport(() => res({ status: 200 })));
    const { fetcher } = newFetcher(transport);
    const r = await fetcher.fetch('http://127.0.0.1/', { kind: 'html' });
    expect(r.ok).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('per-run physical request budget', () => {
  function countingTransport(
    max: number,
    respond: (url: string, count: number) => RawResponse,
  ): { transport: Transport; calls: () => number } {
    let calls = 0;
    const transport: Transport = async (url) => {
      calls += 1;
      if (calls > max) throw new Error(`transport called ${calls} times, over the cap of ${max}`);
      return respond(url.toString(), calls);
    };
    return { transport, calls: () => calls };
  }

  const ok200 = (): RawResponse =>
    res({ status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('x') });

  it('9 used + a direct 200 makes exactly 10 requests (ok)', async () => {
    const { transport } = countingTransport(10, () => ok200());
    const { fetcher } = newFetcher(transport);
    for (let i = 0; i < 9; i++) await fetcher.fetch(`https://example.com/p${i}`, { kind: 'html' });
    const r = await fetcher.fetch('https://example.com/last', { kind: 'html' });
    expect(r.ok).toBe(true);
    expect(fetcher.requestCount()).toBe(10);
    expect(fetcher.remaining()).toBe(0);
  });

  it('9 used + a 301: the first hop is the 10th request, the next hop is refused with code budget', async () => {
    const { transport, calls } = countingTransport(10, (url) =>
      url === 'https://example.com/goes'
        ? res({ status: 301, headers: { location: '/dest' } })
        : ok200(),
    );
    const { fetcher } = newFetcher(transport);
    for (let i = 0; i < 9; i++) await fetcher.fetch(`https://example.com/p${i}`, { kind: 'html' });
    const r = await fetcher.fetch('https://example.com/goes', { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('budget');
      expect(r.reason).toMatch(/budget/i);
      expect(r.status).toBe(301);
    }
    expect(calls()).toBe(10);
    expect(fetcher.requestCount()).toBe(10);
  });

  it('8 used + a redirect hop reaches exactly 10 requests (301 then final = 2 requests)', async () => {
    const { transport } = countingTransport(10, (url) => {
      if (url === 'https://example.com/a') return res({ status: 301, headers: { location: '/b' } });
      return ok200();
    });
    const { fetcher } = newFetcher(transport);
    for (let i = 0; i < 8; i++) await fetcher.fetch(`https://example.com/p${i}`, { kind: 'html' });
    const r = await fetcher.fetch('https://example.com/a', { kind: 'html' });
    expect(r.ok).toBe(true);
    expect(fetcher.requestCount()).toBe(10);
  });

  it('10 used: the next fetch is refused before the transport is called', async () => {
    const { transport, calls } = countingTransport(10, () => ok200());
    const { fetcher } = newFetcher(transport);
    for (let i = 0; i < 10; i++) await fetcher.fetch(`https://example.com/p${i}`, { kind: 'html' });
    const r = await fetcher.fetch('https://example.com/over', { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('budget');
    expect(calls()).toBe(10);
    expect(fetcher.remaining()).toBe(0);
  });

  it('the maximum chain (5 redirects + final) is 6 requests from a fresh budget', async () => {
    const { transport } = countingTransport(10, (url) => {
      const m = url.match(/\/r(\d+)$/);
      if (m) {
        const n = Number(m[1]);
        if (n < 5) return res({ status: 301, headers: { location: `/r${n + 1}` } });
        return ok200();
      }
      return ok200();
    });
    const { fetcher } = newFetcher(transport);
    const r = await fetcher.fetch('https://example.com/r0', { kind: 'html' });
    expect(r.ok).toBe(true);
    expect(fetcher.requestCount()).toBe(6);
  });

  it('a redirect loop counts only the hops actually made', async () => {
    const { transport } = countingTransport(10, (url) => {
      if (url === 'https://example.com/a') return res({ status: 302, headers: { location: '/b' } });
      return res({ status: 302, headers: { location: '/a' } });
    });
    const { fetcher } = newFetcher(transport);
    const r = await fetcher.fetch('https://example.com/a', { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('redirect-loop');
    expect(fetcher.requestCount()).toBe(2);
  });

  it('a redirect across www/non-www counts in the same run budget', async () => {
    const { transport } = countingTransport(10, (url) => {
      if (url === 'https://example.com/')
        return res({ status: 301, headers: { location: 'https://www.example.com/' } });
      return ok200();
    });
    const { fetcher } = newFetcher(transport);
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(true);
    expect(fetcher.requestCount()).toBe(2);
  });

  it('a non-existent name is code dns, a blocked address is code ssrf', async () => {
    const dnsResolver: Resolver = async (hostname) => {
      if (hostname === 'nx.example.com') return [];
      if (hostname === 'blocked.example.com') return [{ address: '10.0.0.5', family: 4 }];
      return [{ address: '93.184.216.34', family: 4 }];
    };
    const { fetcher } = newFetcher(
      scriptedTransport(() => ok200()),
      dnsResolver,
    );
    const nx = await fetcher.fetch('https://nx.example.com/', { kind: 'html' });
    expect(nx.ok).toBe(false);
    if (!nx.ok) expect(nx.code).toBe('dns');
    const blk = await fetcher.fetch('https://blocked.example.com/', { kind: 'html' });
    expect(blk.ok).toBe(false);
    if (!blk.ok) expect(blk.code).toBe('ssrf');
  });

  it('remaining() starts at the budget and decreases per physical request', async () => {
    const { fetcher } = newFetcher(scriptedTransport(() => ok200()));
    expect(fetcher.remaining()).toBe(10);
    await fetcher.fetch('https://example.com/a', { kind: 'html' });
    expect(fetcher.remaining()).toBe(9);
  });

  it('a redirect chain cut by the budget never returns a pretend success', async () => {
    const small = createFetcher({
      resolver: publicResolver,
      transport: scriptedTransport((url) => {
        if (url === 'https://example.com/a')
          return res({ status: 301, headers: { location: '/b' } });
        if (url === 'https://example.com/b')
          return res({ status: 302, headers: { location: '/c' } });
        return ok200();
      }),
      sleep: async () => {},
      now: () => 0,
      maxRequests: 2,
    });
    const r = await small.fetch('https://example.com/a', { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('budget');
      expect(r.reason).toMatch(/after 2 redirect/i);
      expect(r.status).toBe(302);
    }
  });
});

describe('Content-Encoding decoding', () => {
  it('gunzips a content-encoding: gzip HTML body regardless of content type', async () => {
    const inner = '<html><head><link rel="canonical" href="https://example.com/"></head></html>';
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' },
          body: gzipSync(Buffer.from(inner)),
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.text).toContain('rel="canonical"');
  });

  it('inflates a content-encoding: deflate body', async () => {
    const inner = 'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0';
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'text/plain', 'content-encoding': 'deflate' },
          body: deflateSync(Buffer.from(inner)),
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/ads.txt', { kind: 'ads' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.text).toContain('pub-1234567890123456');
  });

  it('brotli-decodes a content-encoding: br body', async () => {
    const inner =
      '<?xml version="1.0"?><urlset><url><loc>https://example.com/p</loc></url></urlset>';
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'application/xml', 'content-encoding': 'br' },
          body: brotliCompressSync(Buffer.from(inner)),
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/sitemap.xml', { kind: 'sitemap' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.text).toContain('<loc>https://example.com/p</loc>');
  });

  it('decodes content-encoding: x-gzip', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'text/plain', 'content-encoding': 'x-gzip' },
          body: gzipSync(Buffer.from('User-agent: *\nSitemap: https://example.com/sitemap.xml')),
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/robots.txt', { kind: 'robots' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.text).toContain('Sitemap: https://example.com/sitemap.xml');
  });

  it('refuses a decompression bomb without crashing (decoded size over the cap)', async () => {
    const bomb = gzipSync(Buffer.alloc(3 * 1024 * 1024, 0x61));
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' },
          body: bomb,
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    if (r.ok) expect(r.truncated).toBe(true);
    else expect(r.reason).toMatch(/decompress|too large|bomb|size/i);
  });

  it('flags an unknown content-encoding as undecodable rather than parsing garbage', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'text/html', 'content-encoding': 'zstd' },
          body: Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x01]),
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/encoding/i);
  });

  it('rejects multiple comma-separated content-encodings with code decode', async () => {
    const { fetcher } = newFetcher(
      scriptedTransport(() =>
        res({
          status: 200,
          headers: { 'content-type': 'text/html', 'content-encoding': 'gzip, gzip' },
          body: gzipSync(gzipSync(Buffer.from('<html>hi</html>'))),
        }),
      ),
    );
    const r = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('decode');
      expect(r.reason).toMatch(/multiple content-encodings/i);
    }
  });
});

describe('allowLocal end-to-end over real loopback sockets', () => {
  let port = 0;
  let server: ReturnType<typeof createServer>;

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/redir-meta') {
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }
      if (req.url === '/redir-local') {
        res.writeHead(302, { location: '/page' });
        res.end();
        return;
      }
      if (req.url === '/drip') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.flushHeaders();
        let sent = 0;
        const interval = setInterval(() => {
          sent += 1;
          res.write('x');
          if (sent >= 12) {
            clearInterval(interval);
            res.end();
          }
        }, 50);
        req.on('close', () => clearInterval(interval));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><h1>local preview</h1></body></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (addr === null || typeof addr === 'string') throw new Error('no port');
    port = addr.port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  it('rejects 127.0.0.1 by default (allowLocal false) without opening a socket', async () => {
    const fetcher = createFetcher({ sleep: async () => {} });
    const r = await fetcher.fetch(`http://127.0.0.1:${port}/page`, { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('ssrf');
    expect(fetcher.requestCount()).toBe(0);
  });

  it('fetches http://127.0.0.1:<port>/... with allowLocal true and records staged timing', async () => {
    const fetcher = createFetcher({ allowLocal: true, sleep: async () => {} });
    const r = await fetcher.fetch(`http://127.0.0.1:${port}/page`, { kind: 'html' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.status).toBe(200);
      expect(r.text).toContain('local preview');
      expect(r.timing).toBeDefined();
      expect(typeof r.timing?.serverTtfbMs).toBe('number');
      expect(typeof r.timing?.totalTtfbMs).toBe('number');
      expect((r.timing?.serverTtfbMs ?? 0) >= 0).toBe(true);
      expect((r.timing?.totalTtfbMs ?? 0) >= (r.timing?.serverTtfbMs ?? 0)).toBe(true);
    }
  });

  it('follows a same-loopback redirect in local mode', async () => {
    const fetcher = createFetcher({ allowLocal: true, sleep: async () => {} });
    const r = await fetcher.fetch(`http://127.0.0.1:${port}/redir-local`, { kind: 'html' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.finalUrl).toBe(`http://127.0.0.1:${port}/page`);
  });

  it('still blocks a redirect to the metadata endpoint even with allowLocal true', async () => {
    const fetcher = createFetcher({ allowLocal: true, sleep: async () => {} });
    const r = await fetcher.fetch(`http://127.0.0.1:${port}/redir-meta`, { kind: 'html' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('ssrf');
  });

  it('fetches http://localhost:<port>/ with autoSelectFamily ({ all: true }) lookup', async () => {
    const fetcher = createFetcher({
      allowLocal: true,
      sleep: async () => {},
      resolver: async () => [
        { address: '::1', family: 6 },
        { address: '127.0.0.1', family: 4 },
      ],
    });
    const r = await fetcher.fetch(`http://localhost:${port}/page`, { kind: 'html' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.status).toBe(200);
      expect(r.text).toContain('local preview');
    }
  });

  it('enforces a wall-clock timeout against a slow-drip response', async () => {
    let first = true;
    const fetcher = createFetcher({
      allowLocal: true,
      sleep: async () => {},
      now: () => {
        if (first) {
          first = false;
          return 0;
        }
        return 29_850;
      },
    });
    const started = performance.now();
    const r = await fetcher.fetch(`http://127.0.0.1:${port}/drip`, { kind: 'html' });
    const elapsed = performance.now() - started;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('timeout');
    expect(elapsed).toBeLessThan(1_000);
  });
});
