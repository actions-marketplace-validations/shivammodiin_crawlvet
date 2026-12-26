import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

/**
 * Resolved-address rules. A host is rejected if ANY of its resolved A/AAAA addresses
 * falls in a blocked range. This module classifies ONE address.
 *
 * We deny by default: anything we cannot parse or positively clear is treated as blocked.
 * All IP parsing and CIDR range matching delegate to `ipaddr.js`, while explicit
 * tunnel/embedding extractors (`::/96`, NAT64 `64:ff9b::/96`, 6to4 `2002::/16`) unwrap
 * embedded IPv4 targets.
 */

const BLOCKED_V4_CIDRS: readonly [ipaddr.IPv4, number][] = [
  ipaddr.parseCIDR('0.0.0.0/8') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('10.0.0.0/8') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('100.64.0.0/10') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('127.0.0.0/8') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('169.254.0.0/16') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('172.16.0.0/12') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('192.0.0.0/24') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('192.0.2.0/24') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('192.168.0.0/16') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('198.18.0.0/15') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('198.51.100.0/24') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('203.0.113.0/24') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('224.0.0.0/4') as [ipaddr.IPv4, number],
  ipaddr.parseCIDR('240.0.0.0/4') as [ipaddr.IPv4, number],
];

const BLOCKED_V6_CIDRS: readonly [ipaddr.IPv6, number][] = [
  ipaddr.parseCIDR('::1/128') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('::/128') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('fc00::/7') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('fe80::/10') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('fec0::/10') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('2001:db8::/32') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('2001:2::/48') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('2001::/32') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('2001:10::/28') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('2001:20::/28') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('64:ff9b:1::/48') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('100::/64') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('100:0:0:1::/64') as [ipaddr.IPv6, number],
  ipaddr.parseCIDR('ff00::/8') as [ipaddr.IPv6, number],
];

function ipv4FromWords(hi: number, lo: number): ipaddr.IPv4 {
  return new ipaddr.IPv4([(hi >>> 8) & 0xff, hi & 0xff, (lo >>> 8) & 0xff, lo & 0xff]);
}

function isBlockedV4(addr: ipaddr.IPv4): boolean {
  if (addr.range() !== 'unicast') return true;
  return BLOCKED_V4_CIDRS.some((cidr) => addr.match(cidr));
}

function embeddedIPv4(addr: ipaddr.IPv6): ipaddr.IPv4 | null {
  if (addr.isIPv4MappedAddress()) {
    return addr.toIPv4Address();
  }
  const parts = addr.parts;
  // IPv4-compatible `::a.b.c.d` (also catches `::` and `::1`, which unwrap into `0/8`).
  if (parts.slice(0, 6).every((part) => part === 0)) {
    return ipv4FromWords(parts[6] ?? 0, parts[7] ?? 0);
  }
  // NAT64 `64:ff9b::/96` — the last 32 bits are the IPv4 destination.
  if (parts[0] === 0x64 && parts[1] === 0xff9b && parts.slice(2, 6).every((part) => part === 0)) {
    return ipv4FromWords(parts[6] ?? 0, parts[7] ?? 0);
  }
  // 6to4 `2002::/16` — bits 16..47 are the embedded IPv4 address.
  if (parts[0] === 0x2002) {
    return ipv4FromWords(parts[1] ?? 0, parts[2] ?? 0);
  }
  return null;
}

/**
 * True when the address must NOT be connected to. Deny-by-default: unparseable → blocked.
 * The address MUST already be a numeric IP literal (post-DNS-resolution or a URL host).
 */
export function isBlockedAddress(address: string): boolean {
  if (isIP(address) === 0) return true;

  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(address);
  } catch {
    return true;
  }

  if (parsed.kind() === 'ipv4') {
    return isBlockedV4(parsed as ipaddr.IPv4);
  }

  const v6 = parsed as ipaddr.IPv6;
  const embedded = embeddedIPv4(v6);
  if (embedded !== null) return isBlockedV4(embedded);

  if (v6.range() !== 'unicast') return true;
  return BLOCKED_V6_CIDRS.some((cidr) => v6.match(cidr));
}

/**
 * Strict loopback predicate used ONLY when the caller explicitly opted into local
 * checking (`allowLocal: true`). True for exactly `127.0.0.1` and `::1` (in any
 * canonical IPv6 spelling). Everything else — including `127.0.0.2`, `0.0.0.0`,
 * link-local/metadata, private ranges, IPv4-mapped IPv6 — is false.
 */
export function isLoopbackAddress(address: string): boolean {
  if (isIP(address) === 0) return false;
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(address);
  } catch {
    return false;
  }
  if (parsed.kind() === 'ipv4') {
    return (parsed as ipaddr.IPv4).toString() === '127.0.0.1';
  }
  const v6 = parsed as ipaddr.IPv6;
  const parts = v6.parts;
  return parts.length === 8 && parts[7] === 1 && parts.slice(0, 7).every((part) => part === 0);
}
