import { describe, expect, it } from 'vitest';
import { type Resolver, screenResolvedAddresses, validateAndResolve } from './guard.ts';

/** Deterministic resolver for tests: maps hostnames to fixed addresses. */
function resolverFor(map: Record<string, string[]>): Resolver {
  return async (hostname) => {
    const addrs = map[hostname];
    if (!addrs || addrs.length === 0) {
      const err = new Error(`no addresses for ${hostname}`) as NodeJS.ErrnoException;
      err.code = 'ENOTFOUND';
      throw err;
    }
    return addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
}

describe('validateAndResolve', () => {
  it('resolves an allowed public host and returns its addresses', async () => {
    const r = await validateAndResolve(
      'https://example.com/',
      resolverFor({ 'example.com': ['93.184.216.34'] }),
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.addresses).toContain('93.184.216.34');
  });

  it('rejects the URL before resolving when the scheme/port/host is invalid', async () => {
    const calls: string[] = [];
    const spy: Resolver = async (h) => {
      calls.push(h);
      return [{ address: '93.184.216.34', family: 4 }];
    };
    expect((await validateAndResolve('ftp://example.com/', spy)).ok).toBe(false);
    expect((await validateAndResolve('http://example.com:8080/', spy)).ok).toBe(false);
    expect((await validateAndResolve('http://127.0.0.1/', spy)).ok).toBe(false);
    expect(calls, 'resolver must not run when the URL is already invalid').toHaveLength(0);
  });

  it('rejects the host when ANY resolved address is in a blocked range', async () => {
    const r = await validateAndResolve(
      'https://rebind.example.com/',
      resolverFor({ 'rebind.example.com': ['93.184.216.34', '10.0.0.5'] }),
    );
    expect(r.ok).toBe(false);
  });

  it('rejects a host that resolves only to a link-local metadata address', async () => {
    const r = await validateAndResolve(
      'https://evil.example.com/',
      resolverFor({ 'evil.example.com': ['169.254.169.254'] }),
    );
    expect(r.ok).toBe(false);
  });

  it('rejects when DNS resolution fails (deny by default)', async () => {
    const r = await validateAndResolve('https://nope.example.com/', resolverFor({}));
    expect(r.ok).toBe(false);
  });

  it('rejects an IPv4-mapped IPv6 address that maps to a blocked range', async () => {
    const r = await validateAndResolve(
      'https://mapped.example.com/',
      resolverFor({ 'mapped.example.com': ['::ffff:127.0.0.1'] }),
    );
    expect(r.ok).toBe(false);
  });
});

describe('allowLocal guard behaviour', () => {
  it('allows loopback-only resolution for exact loopback hosts (prefers 127.0.0.1)', async () => {
    const r = await validateAndResolve(
      'http://localhost:5173/',
      resolverFor({ localhost: ['::1', '127.0.0.1'] }),
      { allowLocal: true },
    );
    expect(r.ok).toBe(true);
    const screened = screenResolvedAddresses(
      'localhost',
      [
        { address: '::1', family: 6 },
        { address: '127.0.0.1', family: 4 },
      ],
      { allowLocal: true },
    );
    expect(screened.ok).toBe(true);
    if (screened.ok) expect(screened.address).toBe('127.0.0.1');
  });

  it('keeps blocking metadata/private/unspecified answers even in local mode', async () => {
    for (const address of ['169.254.169.254', '10.0.0.1', '192.168.1.1', '172.16.0.1', '0.0.0.0']) {
      const result = screenResolvedAddresses('localhost', [{ address, family: 4 }], {
        allowLocal: true,
      });
      expect(result.ok, address).toBe(false);
    }
  });

  it('defaults strict: loopback hostnames stay blocked', async () => {
    expect(screenResolvedAddresses('localhost', [{ address: '127.0.0.1', family: 4 }]).ok).toBe(
      false,
    );
    const r = await validateAndResolve(
      'http://127.0.0.1/',
      resolverFor({ '127.0.0.1': ['127.0.0.1'] }),
    );
    expect(r.ok).toBe(false);
  });
});
