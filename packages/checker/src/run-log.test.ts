import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createRunGuard,
  parseRunLog,
  type RunLogEntry,
  type RunLogIo,
  runsInWindow,
} from './run-log.ts';

function memoryIo(seed = ''): RunLogIo & { dump(): string } {
  let store = seed;
  return {
    read: () => (store === '' ? null : store),
    append: (_path, line) => {
      store += line;
    },
    dump: () => store,
  };
}

const H = 60 * 60 * 1000;

function entry(domain: string, startedAt: string): RunLogEntry {
  return {
    target: `https://${domain}/`,
    domain,
    startedAt,
    requestsUsed: 4,
    checkerVersion: '3.0.0',
    rulesVersion: '3',
    userAgent: 'CrawlVet-check/1.0',
  };
}

describe('parseRunLog / runsInWindow', () => {
  it('parses JSONL and skips malformed lines', () => {
    const text = `{"domain":"a.com","startedAt":"2026-09-29T00:00:00Z","requestsUsed":7,"userAgent":"ua","target":"https://a.com/","checkerVersion":"3.0.0","rulesVersion":"3"}\nnot json\n`;
    const entries = parseRunLog(text);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.requestsUsed).toBe(7);
    expect(entries[0]?.target).toBe('https://a.com/');
    expect(parseRunLog(null)).toEqual([]);
  });

  it('counts only same-host entries inside the rolling 24h window', () => {
    const now = Date.parse('2026-09-29T12:00:00Z');
    const entries = parseRunLog(
      `{"domain":"https://www.a.com/","startedAt":"2026-09-29T11:00:00Z"}\n` +
        `{"domain":"a.com","startedAt":"2026-09-28T00:00:00Z"}\n` +
        `{"domain":"b.com","startedAt":"2026-09-29T11:30:00Z"}\n`,
    );
    expect(runsInWindow(entries, 'a.com', now)).toBe(1);
    expect(runsInWindow(entries, 'b.com', now)).toBe(1);
  });
});

describe('createRunGuard — off by default', () => {
  it('never reads or writes a file unless enforceRunLog is exactly true', () => {
    const dir = mkdtempSync(join(tmpdir(), 'crawlvet-runlog-off-'));
    const guard = createRunGuard({ runLogDir: dir });
    expect(guard.enabled).toBe(false);
    expect(guard.mayRun('a.com')).toEqual({ allowed: true });
    expect(guard.reserve('a.com', entry('a.com', '2026-09-29T00:00:00Z'))).toEqual({
      allowed: true,
    });
    guard.record(entry('a.com', '2026-09-29T00:00:00Z'));
    expect(existsSync(join(dir, 'run-log.jsonl'))).toBe(false);
  });

  it('does nothing even with no runLogDir configured when disabled', () => {
    const guard = createRunGuard({});
    expect(guard.enabled).toBe(false);
    expect(guard.reserve('a.com', entry('a.com', '2026-09-29T00:00:00Z')).allowed).toBe(true);
    guard.record(entry('a.com', '2026-09-29T00:00:00Z'));
  });

  it('requires runLogDir when enabled', () => {
    expect(() => createRunGuard({ enforceRunLog: true })).toThrow(/runLogDir/);
  });
});

describe('createRunGuard — enforced', () => {
  it('allows up to 2 runs per 24h and refuses the 3rd', () => {
    let nowMs = Date.parse('2026-09-29T12:00:00Z');
    const io = memoryIo();
    const guard = createRunGuard({
      enforceRunLog: true,
      runLogDir: 'logs',
      io,
      now: () => nowMs,
    });
    expect(guard.enabled).toBe(true);
    expect(guard.mayRun('a.com').allowed).toBe(true);
    guard.record(entry('a.com', new Date(nowMs).toISOString()));
    nowMs += H;
    expect(guard.mayRun('a.com').allowed).toBe(true);
    guard.record(entry('a.com', new Date(nowMs).toISOString()));
    nowMs += H;
    const third = guard.mayRun('a.com');
    expect(third.allowed).toBe(false);
    if (!third.allowed) expect(third.reason).toContain('limit 2');
    expect(parseRunLog(io.dump())).toHaveLength(2);
  });

  it('reserve appends only when allowed and lets the window clear after 24h', () => {
    let nowMs = Date.parse('2026-09-29T00:00:00Z');
    const io = memoryIo();
    const guard = createRunGuard({
      enforceRunLog: true,
      runLogDir: 'logs',
      io,
      now: () => nowMs,
    });
    expect(guard.reserve('a.com', entry('a.com', new Date(nowMs).toISOString())).allowed).toBe(
      true,
    );
    expect(guard.reserve('a.com', entry('a.com', new Date(nowMs).toISOString())).allowed).toBe(
      true,
    );
    expect(guard.reserve('a.com', entry('a.com', new Date(nowMs).toISOString())).allowed).toBe(
      false,
    );
    expect(parseRunLog(io.dump())).toHaveLength(2);
    nowMs += 25 * H;
    expect(guard.reserve('a.com', entry('a.com', new Date(nowMs).toISOString())).allowed).toBe(
      true,
    );
  });

  it('writes the JSONL file under runLogDir with real fs IO when enforced', () => {
    const dir = mkdtempSync(join(tmpdir(), 'crawlvet-runlog-on-'));
    const guard = createRunGuard({
      enforceRunLog: true,
      runLogDir: dir,
      now: () => Date.parse('2026-09-29T12:00:00Z'),
    });
    expect(guard.reserve('a.com', entry('a.com', '2026-09-29T12:00:00.000Z')).allowed).toBe(true);
    expect(guard.mayRun('a.com').allowed).toBe(true);
    expect(guard.reserve('a.com', entry('a.com', '2026-09-29T13:00:00.000Z')).allowed).toBe(true);
    expect(guard.mayRun('a.com').allowed).toBe(false);
    expect(guard.reserve('a.com', entry('a.com', '2026-09-29T14:00:00.000Z')).allowed).toBe(false);
    const file = join(dir, 'run-log.jsonl');
    expect(existsSync(file)).toBe(true);
    expect(parseRunLog(readFileSync(file, 'utf8'))).toHaveLength(2);
    guard.record(entry('a.com', '2026-09-29T14:30:00.000Z'));
    expect(parseRunLog(readFileSync(file, 'utf8'))).toHaveLength(3);
  });
});
