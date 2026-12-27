import type { LookupAddress } from 'node:dns';
import { lookup as dnsLookup } from 'node:dns';
import { promisify } from 'node:util';
import { buildConnector } from 'undici';
import { isLoopbackHostname } from '../config.ts';
import { isBlockedAddress, isLoopbackAddress } from './blocklist.ts';
import { validateUrl } from './hostname.ts';

/**
 * Composed SSRF guard. Order: validate the URL string, resolve the host
 * (injectable), reject if ANY resolved address is blocked, then connect ONLY to a
 * validated address (connect-time pinning closes the DNS-rebinding window).
 *
 * `allowLocal: true` is an explicit opt-in that ONLY permits the exact loopback hosts
 * `localhost`, `127.0.0.1`, `[::1]` and requires EVERY resolved address to be loopback
 * (`127.0.0.1` / `::1`). Metadata (`169.254.169.254`), private, link-local, unspecified
 * and all other ranges stay blocked even in local mode.
 */

export type ResolvedAddress = { address: string; family: 4 | 6 };
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export type GuardOptions = {
  /** Explicit opt-in for loopback-only local checking. Defaults to false. */
  allowLocal?: boolean;
};

export type ResolveResult =
  | { ok: true; url: URL; addresses: string[] }
  | { ok: false; reason: string };

export type ScreenResult =
  | { ok: true; address: string; family: 4 | 6; addresses: string[] }
  | { ok: false; reason: string };

const defaultDnsLookup = promisify(dnsLookup);

/** Default resolver: Node DNS, all A/AAAA records. */
export const nodeResolver: Resolver = async (hostname) => {
  const results = (await defaultDnsLookup(hostname, {
    all: true,
    verbatim: true,
  })) as LookupAddress[];
  return results.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
};

function bareHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '');
}

/**
 * Screen resolved addresses for a hostname. This is the single rule set shared by
 * pre-flight validation, the connect-time lookup hook and the undici connector.
 */
export function screenResolvedAddresses(
  hostname: string,
  addresses: readonly ResolvedAddress[],
  opts: GuardOptions = {},
): ScreenResult {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const localMode = opts.allowLocal === true && isLoopbackHostname(host);

  if (addresses.length === 0) {
    return { ok: false, reason: 'host did not resolve to any address' };
  }

  if (localMode) {
    for (const { address } of addresses) {
      if (!isLoopbackAddress(address)) {
        return {
          ok: false,
          reason: `local host ${bareHost(host)} resolved to a non-loopback address: ${address}`,
        };
      }
    }
    // Prefer IPv4 loopback when both are available (more commonly bound by local servers).
    const preferred =
      addresses.find((entry) => entry.family === 4 && isLoopbackAddress(entry.address)) ??
      addresses[0];
    if (!preferred) return { ok: false, reason: 'host did not resolve to any address' };
    return {
      ok: true,
      address: preferred.address,
      family: preferred.family,
      addresses: addresses.map((entry) => entry.address),
    };
  }

  for (const { address } of addresses) {
    if (isBlockedAddress(address)) {
      return { ok: false, reason: `resolved address is in a blocked range: ${address}` };
    }
  }
  const first = addresses[0];
  if (!first) return { ok: false, reason: 'host did not resolve to any address' };
  return {
    ok: true,
    address: first.address,
    family: first.family,
    addresses: addresses.map((entry) => entry.address),
  };
}

/** Validate a URL string and resolve+screen its addresses. */
export async function validateAndResolve(
  input: string,
  resolver: Resolver,
  opts: GuardOptions = {},
): Promise<ResolveResult> {
  const v = validateUrl(input, { allowLocal: opts.allowLocal });
  if (!v.ok) return { ok: false, reason: v.reason };

  let resolved: ResolvedAddress[];
  try {
    resolved = await resolver(bareHost(v.url.hostname));
  } catch (err) {
    return { ok: false, reason: `DNS resolution failed: ${(err as Error).message}` };
  }
  const screened = screenResolvedAddresses(v.url.hostname, resolved, opts);
  if (!screened.ok) return { ok: false, reason: screened.reason };
  return { ok: true, url: v.url, addresses: screened.addresses };
}

/**
 * A node-compatible DNS lookup function that re-validates at connect time and pins
 * the socket to a screened IP. Used by both the node HTTP(S) transport and the
 * undici connector below.
 */
export type GuardedLookupOptions = {
  all?: boolean;
  family?: number;
  hints?: number;
  verbatim?: boolean;
};

export type GuardedLookup = {
  (
    hostname: string,
    options: GuardedLookupOptions & { all: true },
    callback: (err: Error | null, addresses: LookupAddress[]) => void,
  ): void;
  (
    hostname: string,
    options: (GuardedLookupOptions & { all?: false }) | number | undefined,
    callback: (err: Error | null, address: string, family?: number) => void,
  ): void;
  (
    hostname: string,
    options: GuardedLookupOptions | number | undefined,
    callback: (err: Error | null, address: string | LookupAddress[], family?: number) => void,
  ): void;
};

export function createGuardedLookup(
  resolver: Resolver = nodeResolver,
  opts: GuardOptions = {},
): GuardedLookup {
  const lookup = (
    hostname: string,
    options: GuardedLookupOptions | number | undefined,
    callback: (err: Error | null, address: string | LookupAddress[], family?: number) => void,
  ): void => {
    const wantsAll = typeof options === 'object' && options !== null && options.all === true;
    resolver(bareHost(hostname))
      .then((addrs) => {
        const screened = screenResolvedAddresses(hostname, addrs, opts);
        if (!screened.ok) {
          const err = new Error(screened.reason);
          if (wantsAll) callback(err, []);
          else callback(err, '', 0);
          return;
        }
        if (wantsAll) {
          callback(null, [{ address: screened.address, family: screened.family }]);
          return;
        }
        callback(null, screened.address, screened.family);
      })
      .catch((err: unknown) => {
        if (wantsAll) callback(err as Error, []);
        else callback(err as Error, '', 0);
      });
  };
  return lookup as GuardedLookup;
}

/**
 * Build an undici connector whose `lookup` hook re-validates at connect time and pins
 * the socket to a validated IP.
 */
export function guardedConnector(
  resolver: Resolver = nodeResolver,
  opts: GuardOptions = {},
): buildConnector.connector {
  const connect = buildConnector({
    timeout: 10_000,
    lookup(hostname, _options, callback) {
      resolver(bareHost(hostname))
        .then((addrs) => {
          const screened = screenResolvedAddresses(hostname, addrs, opts);
          if (!screened.ok) {
            callback(new Error(screened.reason), []);
            return;
          }
          callback(null, [{ address: screened.address, family: screened.family }]);
        })
        .catch((err: unknown) => callback(err as Error, []));
    },
  });
  return connect;
}
