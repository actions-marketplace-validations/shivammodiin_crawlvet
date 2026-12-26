import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Resolver } from '@crawlvet/checker';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchGuardedText, validatePublicUrl } from './net-guard.ts';

const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
});

async function startServer(handler: RequestListener): Promise<{ url: string; port: number }> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${addr.port}`, port: addr.port };
}

describe('CLI net-guard (delegated SSRF-pinned guard)', () => {
  it('blocks IPv4-compatible, NAT64, 6to4 and IPv4-mapped IPv6 literals in strict mode (W3A-01)', async () => {
    const publicResolver: Resolver = async () => [{ address: '93.184.216.34', family: 4 }];
    for (const bad of [
      'http://[::127.0.0.1]/robots.txt',
      'http://[::10.0.0.1]/robots.txt',
      'http://[::169.254.169.254]/robots.txt',
      'http://[::192.168.1.1]/robots.txt',
      'http://[0:0:0:0:0:0:7f00:1]/robots.txt',
      'http://[::ffff:127.0.0.1]/robots.txt',
      'http://[64:ff9b::169.254.169.254]/robots.txt',
      'http://[2002:7f00:0001::]/robots.txt',
    ]) {
      await expect(validatePublicUrl(bad, false, publicResolver), bad).rejects.toThrow();
    }
  });

  it('rejects DNS names that resolve to IPv4-compatible private IPv6 (W3A-01)', async () => {
    const badResolver: Resolver = async () => [{ address: '::127.0.0.1', family: 6 }];
    await expect(
      validatePublicUrl('https://rebind.example.com/robots.txt', false, badResolver),
    ).rejects.toThrow(/blocked/i);
  });

  it('blocks DNS rebinding at connect time (W3A-02)', async () => {
    let calls = 0;
    const rebindResolver: Resolver = async () => {
      calls += 1;
      if (calls === 1) return [{ address: '93.184.216.34', family: 4 }];
      return [{ address: '127.0.0.1', family: 4 }];
    };
    await expect(
      fetchGuardedText('http://rebind.example.com/robots.txt', false, {
        resolver: rebindResolver,
      }),
    ).rejects.toThrow(/blocked|range|failed/i);
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it('restricts --allow-local strictly to localhost, 127.0.0.1 and [::1] (W3A-03)', async () => {
    const loopResolver: Resolver = async () => [{ address: '127.0.0.1', family: 4 }];
    for (const bad of [
      'http://127.0.0.2/robots.txt',
      'http://127.255.255.254/robots.txt',
      'http://127.0.0.2:8080/robots.txt',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/robots.txt',
    ]) {
      await expect(validatePublicUrl(bad, true, loopResolver), bad).rejects.toThrow();
    }
    const ok = await validatePublicUrl('http://127.0.0.1:8080/robots.txt', true, loopResolver);
    expect(ok.hostname).toBe('127.0.0.1');
  });

  it('restricts public targets to ports 80 and 443 in strict mode (W3A-04)', async () => {
    const publicResolver: Resolver = async () => [{ address: '93.184.216.34', family: 4 }];
    await expect(
      validatePublicUrl('http://example.com:6379/robots.txt', false, publicResolver),
    ).rejects.toThrow(/port/i);
    await expect(
      validatePublicUrl('http://example.com:22/robots.txt', false, publicResolver),
    ).rejects.toThrow(/port/i);
  });

  it('rejects trailing-dot localhost and reserved suffixes in strict mode (W3A-06)', async () => {
    const publicResolver: Resolver = async () => [{ address: '93.184.216.34', family: 4 }];
    for (const bad of [
      'http://localhost./robots.txt',
      'http://printer.local./robots.txt',
      'http://svc.internal./robots.txt',
      'http://box.lan./robots.txt',
      'http://thing.home.arpa./robots.txt',
    ]) {
      await expect(validatePublicUrl(bad, false, publicResolver), bad).rejects.toThrow();
    }
  });

  it('fetches robots.txt cleanly over loopback with --allow-local and rejects oversized bodies (W3A-05)', async () => {
    const { url } = await startServer((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('User-agent: *\nAllow: /\n');
        return;
      }
      if (req.url === '/huge.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('a'.repeat(600 * 1024));
        return;
      }
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
    });

    const text = await fetchGuardedText(`${url}/robots.txt`, true);
    expect(text).toContain('User-agent: *');
    await expect(fetchGuardedText(`${url}/huge.txt`, true)).rejects.toThrow(/512 KiB/i);
    await expect(fetchGuardedText(`${url}/redirect`, true)).rejects.toThrow();
  });
});
