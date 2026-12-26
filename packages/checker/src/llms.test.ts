import { describe, expect, it } from 'vitest';
import { detectChallenge, isPaywalled } from './checks.ts';
import { classifyLlmsTxt, countLlmsLinks, extractLlmsTitle } from './llms.ts';

const detectors = { detectChallenge, isPaywall: isPaywalled };

describe('classifyLlmsTxt', () => {
  it('classifies markdown with a heading and links as valid_markdown', () => {
    const r = classifyLlmsTxt(
      200,
      { 'content-type': 'text/plain' },
      '# Example Guide\n\n> Summary\n\n- [Docs](https://example.com/docs)\n- [API](https://example.com/api)\n',
      detectors,
    );
    expect(r.status).toBe('valid_markdown');
    expect(r.httpStatus).toBe(200);
    expect(r.title).toBe('Example Guide');
    expect(r.linkCount).toBe(2);
  });

  it('counts markdown links and autolinks; extracts the first H1 only', () => {
    expect(countLlmsLinks('[a](/x) [b](https://e.com/y) <https://e.com/z>')).toBe(3);
    expect(extractLlmsTitle('intro\n# First Title\n# Second\n')).toBe('First Title');
    expect(extractLlmsTitle('no heading')).toBeUndefined();
  });

  it('classifies 404/410 as 404', () => {
    expect(classifyLlmsTxt(404, {}, 'not found', detectors).status).toBe('404');
    expect(classifyLlmsTxt(410, {}, '', detectors).status).toBe('404');
  });

  it('classifies an HTML body or text/html content type as soft_404_html', () => {
    expect(
      classifyLlmsTxt(
        200,
        { 'content-type': 'text/html' },
        '<!doctype html><html></html>',
        detectors,
      ).status,
    ).toBe('soft_404_html');
    expect(
      classifyLlmsTxt(
        200,
        { 'content-type': 'text/plain' },
        '<html><body>Page not found</body></html>',
        detectors,
      ).status,
    ).toBe('soft_404_html');
    expect(
      classifyLlmsTxt(200, {}, 'Just a plain sentence with no markdown structure.', detectors)
        .status,
    ).toBe('soft_404_html');
  });

  it('classifies WAF challenges and paywalls', () => {
    const waf = classifyLlmsTxt(
      403,
      { server: 'cloudflare' },
      'Just a moment... /cdn-cgi/challenge-platform',
      detectors,
    );
    expect(waf.status).toBe('waf');
    expect(waf.challengeVendor).toBe('cloudflare');
    expect(classifyLlmsTxt(402, {}, '', detectors).status).toBe('paywall');
    expect(classifyLlmsTxt(200, { 'crawler-price': '0.01' }, '# x', detectors).status).toBe(
      'paywall',
    );
  });

  it('classifies other non-2xx and empty 200 bodies as error', () => {
    expect(classifyLlmsTxt(500, {}, '# x', detectors).status).toBe('error');
    expect(classifyLlmsTxt(200, { 'content-type': 'text/plain' }, '   \n', detectors).status).toBe(
      'error',
    );
  });
});
