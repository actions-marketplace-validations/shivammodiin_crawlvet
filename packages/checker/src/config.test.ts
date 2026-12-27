import { describe, expect, it } from 'vitest';
import {
  buildUserAgent,
  DEFAULT_USER_AGENT,
  inputHost,
  isLoopbackHostname,
  isValidPublicContactUrl,
  normalizeHost,
  parseTarget,
  siblingHost,
} from './config.ts';

describe('normalizeHost / inputHost / siblingHost', () => {
  it('normalizeHost drops scheme, www and trailing slash, lowercases', () => {
    expect(normalizeHost('HTTPS://WWW.Example.com/')).toBe('example.com');
    expect(normalizeHost('example.com')).toBe('example.com');
    expect(normalizeHost('http://example.com/some/path')).toBe('example.com');
    expect(normalizeHost('www.example.com')).toBe('example.com');
  });

  it('inputHost keeps www and strips trailing dot', () => {
    expect(inputHost('HTTPS://WWW.Example.com./')).toBe('www.example.com');
    expect(inputHost('example.com')).toBe('example.com');
  });

  it('siblingHost flips www', () => {
    expect(siblingHost('example.com')).toBe('www.example.com');
    expect(siblingHost('www.example.com')).toBe('example.com');
  });
});

describe('user agent', () => {
  it('defaults to CrawlVet-check/1.0', () => {
    expect(DEFAULT_USER_AGENT).toBe('CrawlVet-check/1.0');
    expect(buildUserAgent()).toBe('CrawlVet-check/1.0');
  });

  it('appends (+url) only for a valid public https contact URL', () => {
    expect(buildUserAgent('https://crawlvet.example/bot')).toBe(
      'CrawlVet-check/1.0 (+https://crawlvet.example/bot)',
    );
    expect(buildUserAgent('https://crawlvet.example/')).toBe(
      'CrawlVet-check/1.0 (+https://crawlvet.example)',
    );
    expect(buildUserAgent('http://crawlvet.example/bot')).toBe('CrawlVet-check/1.0');
    expect(buildUserAgent('https://localhost/bot')).toBe('CrawlVet-check/1.0');
    expect(buildUserAgent('https://127.0.0.1/bot')).toBe('CrawlVet-check/1.0');
    expect(buildUserAgent('https://crawlvet.example/bot?x=1')).toBe('CrawlVet-check/1.0');
    expect(buildUserAgent('mailto:someone@example.com')).toBe('CrawlVet-check/1.0');
    expect(buildUserAgent('https://crawlvet.example/bot\r\nX-Injected: 1')).toBe(
      'CrawlVet-check/1.0',
    );
    expect(buildUserAgent('https://crawlvet.example/bot\n')).toBe('CrawlVet-check/1.0');
    expect(buildUserAgent('https://crawlvet.example/a)b')).toBe('CrawlVet-check/1.0');
  });

  it('validates public contact URLs strictly (no creds, query, hash, local, IP, CRLF, parens, or non-443 ports)', () => {
    expect(isValidPublicContactUrl('https://crawlvet.example/bot')).toBe(true);
    expect(isValidPublicContactUrl('https://sub.crawlvet.example')).toBe(true);
    expect(isValidPublicContactUrl('https://crawlvet.example:443/bot')).toBe(true);
    for (const bad of [
      'not a url',
      'http://crawlvet.example/bot',
      'https://user:pw@crawlvet.example/bot',
      'https://crawlvet.example/?q=1',
      'https://crawlvet.example/#x',
      'https://localhost/bot',
      'https://box.local/bot',
      'https://intranet/bot',
      'https://192.0.2.1/bot',
      'https://crawlvet.example/\r\n',
      'https://crawlvet.example/\n',
      'https://crawlvet.example/\t',
      'https://crawlvet.example/%0d%0a',
      'https://crawlvet.example/%0A',
      'https://crawlvet.example/a)b',
      'https://crawlvet.example/(a)',
      'https://crawlvet.example:8443/bot',
      ' https://crawlvet.example/bot',
    ]) {
      expect(isValidPublicContactUrl(bad), bad).toBe(false);
    }
  });
});

describe('parseTarget', () => {
  it('parses a domain root', () => {
    const t = parseTarget('example.com');
    expect(t).not.toBeNull();
    expect(t?.domain).toBe('example.com');
    expect(t?.targetPath).toBe('/');
    expect(t?.isRoot).toBe(true);
    expect(t?.origin).toBe('https://example.com');
  });

  it('parses a specific page URL with path', () => {
    const t = parseTarget('https://Site.com/blog/my-post?ref=x#frag');
    expect(t?.domain).toBe('site.com');
    expect(t?.host).toBe('site.com');
    expect(t?.targetPath).toBe('/blog/my-post');
    expect(t?.isRoot).toBe(false);
    expect(t?.url.hash).toBe('');
  });

  it('keeps www in host but strips it in the identity domain', () => {
    const t = parseTarget('https://www.example.com/');
    expect(t?.host).toBe('www.example.com');
    expect(t?.domain).toBe('example.com');
    expect(t?.isRoot).toBe(true);
  });

  it('handles loopback targets only in allowLocal mode', () => {
    expect(parseTarget('http://127.0.0.1:8080/blog')?.loopback).toBe(true);
    expect(parseTarget('http://127.0.0.1:8080/blog')?.origin).toBe('http://127.0.0.1:8080');
    const bare = parseTarget('localhost:3000', true);
    expect(bare?.origin).toBe('http://localhost:3000');
    expect(bare?.loopback).toBe(true);
    const bareStrict = parseTarget('localhost:3000', false);
    expect(bareStrict?.origin).toBe('https://localhost:3000');
  });

  it('returns null for empty or non-http(s) targets', () => {
    expect(parseTarget('')).toBeNull();
    expect(parseTarget('ftp://example.com/')).toBeNull();
  });

  it('isLoopbackHostname matches exact loopback names only', () => {
    expect(isLoopbackHostname('localhost')).toBe(true);
    expect(isLoopbackHostname('127.0.0.1')).toBe(true);
    expect(isLoopbackHostname('[::1]')).toBe(true);
    expect(isLoopbackHostname('::1')).toBe(true);
    expect(isLoopbackHostname('127.0.0.2')).toBe(false);
    expect(isLoopbackHostname('localhost.example.com')).toBe(false);
    expect(isLoopbackHostname('example.com')).toBe(false);
  });
});
