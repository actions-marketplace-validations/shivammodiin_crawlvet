import { describe, expect, it } from 'vitest';
import { parseSitemap } from './sitemap.ts';

describe('parseSitemap', () => {
  it('parses a urlset and returns URLs newest lastmod first', () => {
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      '  <url><loc>https://example.com/old</loc><lastmod>2024-01-01</lastmod></url>',
      '  <url><loc>https://example.com/new</loc><lastmod>2025-06-01</lastmod></url>',
      '  <url><loc>https://example.com/none</loc></url>',
      '</urlset>',
    ].join('\n');
    const r = parseSitemap(xml, 'example.com');
    expect(r.kind).toBe('urlset');
    expect(r.urls.map((u) => u.loc)).toEqual([
      'https://example.com/new',
      'https://example.com/old',
      'https://example.com/none',
    ]);
  });

  it('filters out URLs on a different host', () => {
    const xml = [
      '<urlset>',
      '  <url><loc>https://example.com/keep</loc></url>',
      '  <url><loc>https://evil.com/drop</loc></url>',
      '</urlset>',
    ].join('\n');
    const r = parseSitemap(xml, 'example.com');
    expect(r.urls.map((u) => u.loc)).toEqual(['https://example.com/keep']);
  });

  it('treats a leading www as the same host', () => {
    const xml = ['<urlset>', '  <url><loc>https://www.example.com/p</loc></url>', '</urlset>'].join(
      '\n',
    );
    const r = parseSitemap(xml, 'example.com');
    expect(r.urls).toHaveLength(1);
  });

  it('parses a sitemap index and exposes children newest first', () => {
    const xml = [
      '<sitemapindex>',
      '  <sitemap><loc>https://example.com/sitemap-1.xml</loc><lastmod>2024-01-01</lastmod></sitemap>',
      '  <sitemap><loc>https://example.com/sitemap-2.xml</loc><lastmod>2025-01-01</lastmod></sitemap>',
      '</sitemapindex>',
    ].join('\n');
    const r = parseSitemap(xml, 'example.com');
    expect(r.kind).toBe('index');
    expect(r.children[0]).toBe('https://example.com/sitemap-2.xml');
    expect(r.firstChild).toBe('https://example.com/sitemap-2.xml');
  });

  it('returns empty results for non-sitemap XML', () => {
    const r = parseSitemap('<html><body>not a sitemap</body></html>', 'example.com');
    expect(r.kind).toBe('unknown');
    expect(r.urls).toHaveLength(0);
    expect(r.children).toHaveLength(0);
  });

  it('rejects DTD/entity declarations and malformed XML', () => {
    expect(parseSitemap('<!DOCTYPE urlset><urlset/>', 'example.com').validXml).toBe(false);
    expect(parseSitemap('<urlset><url></urlset>', 'example.com').validXml).toBe(false);
  });

  it('accepts loopback sitemap URLs only when allowLocal is passed', () => {
    const xml = '<urlset><url><loc>http://127.0.0.1:8080/page</loc></url></urlset>';
    expect(parseSitemap(xml, '127.0.0.1').urls).toHaveLength(0);
    expect(parseSitemap(xml, '127.0.0.1', { allowLocal: true }).urls).toHaveLength(1);
  });
});
