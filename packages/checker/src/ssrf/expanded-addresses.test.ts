import { describe, expect, it } from 'vitest';
import { isBlockedAddress, isLoopbackAddress } from './blocklist.ts';
import { type Resolver, validateAndResolve } from './guard.ts';

const blockedEmbedded = [
  '0:0:0:0:0:ffff:7f00:1',
  '0:0:0:0:0:ffff:10.0.0.1',
  '0:0:0:0:0:0:7f00:1',
  '0000:0000:0000:0000:0000:FFFF:A9FE:A9FE',
  '::ffff:0.0.0.0',
  '0:0:0:0:0:ffff:0:0',
] as const;

describe('expanded embedded IPv4 address screening', () => {
  it.each(blockedEmbedded)('blocks %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(blockedEmbedded)('rejects resolver-provided %s before connection', async (address) => {
    const result = await validateAndResolve('https://mapped.example.com/', async () => [
      { address, family: 6 },
    ]);
    expect(result.ok).toBe(false);
  });

  it('rejects a mixed public/private resolver result', async () => {
    const result = await validateAndResolve('https://mapped.example.com/', async () => [
      { address: '8.8.8.8', family: 4 },
      { address: '0:0:0:0:0:ffff:7f00:1', family: 6 },
    ]);
    expect(result.ok).toBe(false);
  });

  it.each(['0:0:0:0:0:ffff:808:808', '0:0:0:0:0:0:808:808'])(
    'preserves public embedded address %s',
    (address) => {
      expect(isBlockedAddress(address)).toBe(false);
    },
  );

  it.each([
    '64:ff9b::7f00:1',
    '64:ff9b::a00:1',
    '2002:7f00:1::',
    '2002:a00:1::',
    '2001::1',
    'fec0::1',
    '100::1',
    '2001:2::1',
  ])('blocks the tunnelled/embedded private address %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it('preserves a public NAT64 mapping', () => {
    expect(isBlockedAddress('64:ff9b::808:808')).toBe(false);
  });
});

describe('allowLocal: loopback-only resolution screening', () => {
  const resolverOf =
    (addresses: { address: string; family: 4 | 6 }[]): Resolver =>
    async () =>
      addresses;

  it('allows localhost resolved to 127.0.0.1 or ::1', async () => {
    for (const address of ['127.0.0.1', '::1']) {
      const r = await validateAndResolve(
        'http://localhost:3000/',
        resolverOf([{ address, family: address.includes(':') ? 6 : 4 }]),
        { allowLocal: true },
      );
      expect(r.ok, address).toBe(true);
    }
  });

  it('allows 127.0.0.1 and [::1] literals resolving to loopback', async () => {
    const v4 = await validateAndResolve(
      'http://127.0.0.1:8080/',
      resolverOf([{ address: '127.0.0.1', family: 4 }]),
      { allowLocal: true },
    );
    expect(v4.ok).toBe(true);
    const v6 = await validateAndResolve(
      'http://[::1]:8080/',
      resolverOf([{ address: '::1', family: 6 }]),
      { allowLocal: true },
    );
    expect(v6.ok).toBe(true);
  });

  it('rejects localhost resolving to metadata, private, unspecified or public addresses', async () => {
    for (const address of [
      '169.254.169.254',
      '10.0.0.1',
      '192.168.1.1',
      '172.16.0.1',
      '0.0.0.0',
      '8.8.8.8',
    ]) {
      const r = await validateAndResolve(
        'http://localhost/',
        resolverOf([{ address, family: 4 }]),
        { allowLocal: true },
      );
      expect(r.ok, address).toBe(false);
    }
  });

  it('rejects a mixed loopback/private answer for localhost', async () => {
    const r = await validateAndResolve(
      'http://localhost/',
      resolverOf([
        { address: '127.0.0.1', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ]),
      { allowLocal: true },
    );
    expect(r.ok).toBe(false);
  });

  it('rejects a public host resolving to loopback even with allowLocal', async () => {
    const r = await validateAndResolve(
      'https://evil.example.com/',
      resolverOf([{ address: '127.0.0.1', family: 4 }]),
      { allowLocal: true },
    );
    expect(r.ok).toBe(false);
  });

  it('still rejects localhost, 127.0.0.1 and ::1 in strict default mode', async () => {
    for (const url of ['http://localhost/', 'http://127.0.0.1/', 'http://[::1]/']) {
      const r = await validateAndResolve(url, resolverOf([{ address: '127.0.0.1', family: 4 }]));
      expect(r.ok, url).toBe(false);
    }
  });

  it('isLoopbackAddress matches only the two loopback addresses', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('::1')).toBe(true);
    expect(isLoopbackAddress('169.254.169.254')).toBe(false);
  });
});
