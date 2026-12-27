import { describe, expect, it } from 'vitest';
import {
  createGuardedLookup,
  type Resolver,
  screenResolvedAddresses,
  validateAndResolve,
} from './guard.ts';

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

describe('createGuardedLookup (Node 24 autoSelectFamily compatibility)', () => {
  it('returns a single-element LookupAddress[] when options.all is true', async () => {
    const lookup = createGuardedLookup(
      resolverFor({ 'example.com': ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'] }),
    );
    const result = await new Promise<{ err: Error | null; addresses: unknown }>((resolve) => {
      lookup('example.com', { all: true, hints: 0 }, (err, addresses) => {
        resolve({ err, addresses });
      });
    });
    expect(result.err).toBeNull();
    expect(result.addresses).toEqual([{ address: '93.184.216.34', family: 4 }]);
  });

  it('returns (null, address, family) when options.all is false or undefined', async () => {
    const lookup = createGuardedLookup(resolverFor({ 'example.com': ['93.184.216.34'] }));
    const resFalse = await new Promise<{
      err: Error | null;
      address: string;
      family: number | undefined;
    }>((resolve) => {
      lookup('example.com', { all: false }, (err, address, family) => {
        resolve({ err, address, family });
      });
    });
    expect(resFalse).toEqual({ err: null, address: '93.184.216.34', family: 4 });

    const resUndef = await new Promise<{
      err: Error | null;
      address: string;
      family: number | undefined;
    }>((resolve) => {
      lookup('example.com', undefined, (err, address, family) => {
        resolve({ err, address, family });
      });
    });
    expect(resUndef).toEqual({ err: null, address: '93.184.216.34', family: 4 });
  });

  it('returns empty array for all:true and empty string + family 0 for all:false on error', async () => {
    const lookup = createGuardedLookup(resolverFor({ 'blocked.example': ['10.0.0.5'] }));
    const allErr = await new Promise<{ err: Error | null; addresses: unknown }>((resolve) => {
      lookup('blocked.example', { all: true }, (err, addresses) => {
        resolve({ err, addresses });
      });
    });
    expect(allErr.err).toBeInstanceOf(Error);
    expect(allErr.addresses).toEqual([]);

    const oneErr = await new Promise<{
      err: Error | null;
      address: string;
      family: number | undefined;
    }>((resolve) => {
      lookup('blocked.example', { all: false }, (err, address, family) => {
        resolve({ err, address, family });
      });
    });
    expect(oneErr.err).toBeInstanceOf(Error);
    expect(oneErr.address).toBe('');
    expect(oneErr.family).toBe(0);
  });
});
