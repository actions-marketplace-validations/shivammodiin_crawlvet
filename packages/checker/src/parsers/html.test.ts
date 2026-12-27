import { describe, expect, it } from 'vitest';
import { extractHtml } from './html.ts';

describe('extractHtml', () => {
  it('extracts meta robots and googlebot directives', () => {
    const html = `<html><head>
      <meta name="robots" content="noindex, nofollow">
      <meta name="googlebot" content="noindex">
    </head><body>text</body></html>`;
    const r = extractHtml(html, 'https://example.com/p', {});
    expect(r.metaRobots).toBe('noindex, nofollow');
    expect(r.metaGooglebot).toBe('noindex');
    expect(r.hasNoindex).toBe(true);
  });

  it('reads noindex from the X-Robots-Tag header, including googlebot: prefix', () => {
    const r = extractHtml('<html></html>', 'https://example.com/p', {
      'x-robots-tag': 'googlebot: noindex',
    });
    expect(r.xRobotsTag).toBe('googlebot: noindex');
    expect(r.hasNoindex).toBe(true);
  });

  it('extracts a canonical and classifies same-host and self-reference', () => {
    const html = `<head><link rel="canonical" href="https://example.com/p"></head>`;
    const r = extractHtml(html, 'https://example.com/p', {});
    expect(r.canonical?.href).toBe('https://example.com/p');
    expect(r.canonical?.sameHost).toBe(true);
    expect(r.canonical?.selfReferencing).toBe(true);

    const off = extractHtml(
      `<head><link rel="canonical" href="https://other.com/x"></head>`,
      'https://example.com/p',
      {},
    );
    expect(off.canonical?.sameHost).toBe(false);
    expect(off.canonical?.selfReferencing).toBe(false);
  });

  it('detects AdSense script, ca-pub IDs from client= and data-ad-client, and the meta tag', () => {
    const html = `<head>
      <meta name="google-adsense-account" content="ca-pub-1111111111111111">
      <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2222222222222222"></script>
      </head><body>
      <ins class="adsbygoogle" data-ad-client="ca-pub-3333333333333333"></ins>
      </body>`;
    const r = extractHtml(html, 'https://example.com/', {});
    expect(r.adsense.scriptFound).toBe(true);
    expect(r.adsense.publisherIds).toContain('ca-pub-2222222222222222');
    expect(r.adsense.publisherIds).toContain('ca-pub-3333333333333333');
    expect(r.adsense.metaAccount).toBe('ca-pub-1111111111111111');
  });

  it('extracts GA4 G- IDs and GTM- IDs', () => {
    const html = `<head>
      <script src="https://www.googletagmanager.com/gtag/js?id=G-ABCDEFGHIJ"></script>
      <script>gtag('config','G-ABCDEFGHIJ');(function(){})('GTM-ABC1234');</script>
      </head>`;
    const r = extractHtml(html, 'https://example.com/', {});
    expect(r.analytics.ga4Ids).toContain('G-ABCDEFGHIJ');
    expect(r.analytics.gtmIds).toContain('GTM-ABC1234');
  });

  it('detects other ad-network markers', () => {
    const mv = extractHtml(
      '<script src="https://scripts.mediavine.com/tags/example.js"></script>',
      'https://example.com/',
      {},
    );
    expect(mv.adNetworks).toContain('mediavine');
    const rap = extractHtml(
      '<script src="https://ads.adthrive.com/sites/abc/ads.min.js"></script>',
      'https://example.com/',
      {},
    );
    expect(rap.adNetworks).toContain('raptive');
    const ez = extractHtml(
      '<script src="https://www.ezojs.com/ezoic/sa.min.js"></script>',
      'https://example.com/',
      {},
    );
    expect(ez.adNetworks).toContain('ezoic');
  });

  it('extracts JSON-LD @types including @graph and arrays', () => {
    const html = `<head>
      <script type="application/ld+json">{"@type":"Article","headline":"x"}</script>
      <script type="application/ld+json">[{"@type":"BreadcrumbList"},{"@type":"WebPage"}]</script>
      <script type="application/ld+json">{"@graph":[{"@type":"Organization"},{"@type":"WebSite"}]}</script>
      </head>`;
    const r = extractHtml(html, 'https://example.com/', {});
    expect(r.jsonLdTypes).toContain('Article');
    expect(r.jsonLdTypes).toContain('BreadcrumbList');
    expect(r.jsonLdTypes).toContain('WebPage');
    expect(r.jsonLdTypes).toContain('Organization');
    expect(r.jsonLdTypes).toContain('WebSite');
  });

  it('flags "may need JavaScript rendering" for an app shell with little text', () => {
    const shell = `<html><head><title>App</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>`;
    const r = extractHtml(shell, 'https://example.com/', {});
    expect(r.mayNeedJavaScript).toBe(true);

    const rich = `<html><body><article>${'word '.repeat(400)}</article></body></html>`;
    const r2 = extractHtml(rich, 'https://example.com/', {});
    expect(r2.mayNeedJavaScript).toBe(false);
  });

  it('detects app-shell divs linearly without ReDoS on unclosed tags', () => {
    for (const marker of [
      '<div id="root"></div>',
      `<div class="x" id='__next'></div>`,
      '<div id="app"></div>',
      '<div id="__nuxt"></div>',
    ]) {
      expect(
        extractHtml(`<html><body>${marker}</body></html>`, 'https://example.com/', {})
          .mayNeedJavaScript,
      ).toBe(true);
    }
    expect(
      extractHtml(
        '<html><body><div id="root-other"></div></body></html>',
        'https://example.com/',
        {},
      ).mayNeedJavaScript,
    ).toBe(false);

    const started = performance.now();
    const res = extractHtml('<div '.repeat(100_000), 'https://example.com/', {});
    const elapsed = performance.now() - started;
    expect(res.mayNeedJavaScript).toBe(false);
    expect(elapsed).toBeLessThan(2_000);
  });

  it('ignores invalid JSON-LD without throwing', () => {
    const r = extractHtml(
      '<script type="application/ld+json">{not valid json}</script>',
      'https://example.com/',
      {},
    );
    expect(r.jsonLdTypes).toHaveLength(0);
  });

  it('detects llms.txt references in the page HTML', () => {
    const linked = extractHtml(
      '<head><link rel="alternate" type="text/markdown" href="/llms.txt"></head>',
      'https://example.com/',
      {},
    );
    expect(linked.llmsTxtLinked).toBe(true);
    expect(
      extractHtml('<html><body>plain</body></html>', 'https://example.com/', {}).llmsTxtLinked,
    ).toBe(false);
  });
});
