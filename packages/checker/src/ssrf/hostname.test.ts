import { describe, expect, it } from 'vitest';
import { validateUrl } from './hostname.ts';

function ok(url: string, allowLocal = false) {
  const r = validateUrl(url, allowLocal ? { allowLocal: true } : {});
  expect(r.ok, `expected ${url} to be allowed, got: ${r.ok ? '' : r.reason}`).toBe(true);
}
function bad(url: string, allowLocal = false) {
  const r = validateUrl(url, allowLocal ? { allowLocal: true } : {});
  expect(r.ok, `expected ${url} to be rejected`).toBe(false);
}

describe('validateUrl (strict default: scheme/port/credentials/hostname rules)', () => {
  it('allows ordinary https/http public hostnames on 80/443', () => {
    ok('https://example.com/');
    ok('http://example.com/robots.txt');
    ok('https://example.com:443/');
    ok('http://sub.example.co.uk:80/path');
  });

  it('rejects non-http(s) schemes', () => {
    bad('ftp://example.com/');
    bad('file:///etc/passwd');
    bad('gopher://example.com/');
    bad('data:text/html,hi');
  });

  it('rejects ports other than 80/443', () => {
    bad('http://example.com:8080/');
    bad('https://example.com:8443/');
    bad('http://example.com:22/');
  });

  it('rejects credentials in the URL', () => {
    bad('http://user:pass@example.com/');
    bad('http://user@example.com/');
  });

  it('rejects IP literals in all forms', () => {
    bad('http://127.0.0.1/');
    bad('http://2130706433/'); // decimal
    bad('http://0x7f000001/'); // hex
    bad('http://017700000001/'); // octal
    bad('http://127.1/'); // short-form IPv4
    bad('http://[::1]/'); // IPv6 literal
    bad('http://[::ffff:127.0.0.1]/');
    bad('http://192.168.0.1/');
    bad('http://8.8.8.8/'); // even public IP literals are rejected in strict mode
  });

  it('rejects localhost, single-label and reserved-suffix names', () => {
    bad('http://localhost/');
    bad('http://localhost./');
    bad('http://intranet/');
    bad('http://printer.local/');
    bad('http://printer.local./');
    bad('http://svc.internal/');
    bad('http://svc.internal./');
    bad('http://box.lan/');
    bad('http://box.lan./');
    bad('http://thing.home.arpa/');
    bad('http://thing.home.arpa./');
    bad('http://foo.localhost/');
    bad('http://foo.localhost./');
    bad('http://foo.localdomain/');
    bad('http://foo.localdomain./');
  });

  it('rejects empty or malformed URLs', () => {
    bad('not a url');
    bad('');
    bad('https:///');
  });

  it('normalizes and returns the parsed URL when allowed', () => {
    const r = validateUrl('https://Example.com/robots.txt');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.url.hostname).toBe('example.com');
      expect(r.url.protocol).toBe('https:');
    }
  });
});

describe('validateUrl with explicit allowLocal (loopback ONLY)', () => {
  it('allows localhost, 127.0.0.1 and [::1] over http/https with ports preserved', () => {
    for (const url of [
      'http://localhost:3000/',
      'http://localhost/',
      'http://127.0.0.1:8080/path',
      'https://127.0.0.1:8443/',
      'http://[::1]:5173/',
      'https://[::1]/',
    ]) {
      const r = validateUrl(url, { allowLocal: true });
      expect(r.ok, url).toBe(true);
      if (r.ok) expect(r.url.port === '' || r.url.port !== undefined).toBe(true);
    }
    const withPort = validateUrl('http://127.0.0.1:4321/x', { allowLocal: true });
    expect(withPort.ok).toBe(true);
    if (withPort.ok) expect(withPort.url.port).toBe('4321');
  });

  it('still blocks metadata, private ranges, 0.0.0.0 and all other IP literals', () => {
    for (const url of [
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/',
      'http://192.168.1.1/',
      'http://172.16.0.1/',
      'http://0.0.0.0/',
      'http://127.0.0.2/',
      'http://8.8.8.8/',
      'http://[::ffff:127.0.0.1]/',
      'http://[fe80::1]/',
    ]) {
      expect(validateUrl(url, { allowLocal: true }).ok, url).toBe(false);
    }
  });

  it('still allows public DNS names under the unchanged strict rules and rejects bad schemes/creds', () => {
    ok('https://example.com/', true);
    bad('ftp://localhost/', true);
    bad('http://user:pass@localhost/', true);
    bad('http://box.local/', true);
    bad('http://foo.localhost/', true);
    bad('http://foo.localdomain/', true);
    bad('http://example.com:8080/', true);
  });
});
