import { describe, expect, it } from 'vitest';
import { isBlockedAddress, isLoopbackAddress } from './blocklist.ts';

describe('isBlockedAddress (resolved-address rules)', () => {
  it('blocks IPv4 loopback', () => {
    expect(isBlockedAddress('127.0.0.1')).toBe(true);
    expect(isBlockedAddress('127.1.2.3')).toBe(true);
  });

  it('blocks IPv4 private ranges', () => {
    expect(isBlockedAddress('10.0.0.5')).toBe(true);
    expect(isBlockedAddress('172.16.0.1')).toBe(true);
    expect(isBlockedAddress('172.31.255.255')).toBe(true);
    expect(isBlockedAddress('192.168.1.1')).toBe(true);
  });

  it('blocks link-local and CGNAT', () => {
    expect(isBlockedAddress('169.254.169.254')).toBe(true); // cloud metadata
    expect(isBlockedAddress('100.64.0.1')).toBe(true);
    expect(isBlockedAddress('100.127.255.255')).toBe(true);
  });

  it('blocks unspecified, broadcast, multicast, reserved, documentation', () => {
    expect(isBlockedAddress('0.0.0.0')).toBe(true);
    expect(isBlockedAddress('0.1.2.3')).toBe(true); // 0/8
    expect(isBlockedAddress('255.255.255.255')).toBe(true); // broadcast
    expect(isBlockedAddress('224.0.0.1')).toBe(true); // multicast 224/4
    expect(isBlockedAddress('240.0.0.1')).toBe(true); // reserved 240/4
    expect(isBlockedAddress('192.0.2.5')).toBe(true); // TEST-NET-1 doc
    expect(isBlockedAddress('198.51.100.5')).toBe(true); // TEST-NET-2 doc
    expect(isBlockedAddress('203.0.113.5')).toBe(true); // TEST-NET-3 doc
    expect(isBlockedAddress('198.18.0.1')).toBe(true); // benchmarking 198.18/15
    expect(isBlockedAddress('192.0.0.1')).toBe(true); // IETF protocol 192.0.0/24
  });

  it('blocks IPv6 loopback, ULA, link-local, unspecified, doc, multicast', () => {
    expect(isBlockedAddress('::1')).toBe(true);
    expect(isBlockedAddress('::')).toBe(true);
    expect(isBlockedAddress('fc00::1')).toBe(true);
    expect(isBlockedAddress('fd12:3456::1')).toBe(true);
    expect(isBlockedAddress('fe80::1')).toBe(true);
    expect(isBlockedAddress('2001:db8::1')).toBe(true);
    expect(isBlockedAddress('2002:0102:0304::')).toBe(true);
    expect(isBlockedAddress('2002:0808:0808::')).toBe(true);
    expect(isBlockedAddress('100:0:0:1::')).toBe(true);
    expect(isBlockedAddress('100:0:0:1::1')).toBe(true);
    expect(isBlockedAddress('ff02::1')).toBe(true);
  });

  it('blocks IPv4-mapped and IPv4-compatible IPv6 forms of blocked ranges', () => {
    expect(isBlockedAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedAddress('::ffff:10.0.0.5')).toBe(true);
    expect(isBlockedAddress('::ffff:169.254.169.254')).toBe(true);
    expect(isBlockedAddress('::7f00:1')).toBe(true);
  });

  it('allows ordinary public addresses', () => {
    expect(isBlockedAddress('93.184.216.34')).toBe(false);
    expect(isBlockedAddress('8.8.8.8')).toBe(false);
    expect(isBlockedAddress('1.1.1.1')).toBe(false);
    expect(isBlockedAddress('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });

  it('blocks unparseable input defensively', () => {
    expect(isBlockedAddress('not-an-ip')).toBe(true);
    expect(isBlockedAddress('')).toBe(true);
  });
});

describe('isLoopbackAddress (strict local-mode predicate)', () => {
  it('accepts exactly 127.0.0.1 and ::1', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('::1')).toBe(true);
    expect(isLoopbackAddress('0:0:0:0:0:0:0:1')).toBe(true);
  });

  it('rejects other loopback-range, unspecified, private, mapped and metadata addresses', () => {
    for (const address of [
      '127.0.0.2',
      '127.1.2.3',
      '0.0.0.0',
      '::',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
      '169.254.169.254',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.1',
      '8.8.8.8',
      'not-an-ip',
    ]) {
      expect(isLoopbackAddress(address), address).toBe(false);
    }
  });
});
