import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeHost } from './config.ts';

/**
 * Run log: optional "≤2 runs per domain per rolling 24 hours" guard backed by a JSON Lines
 * file. OFF by default: nothing is read or written unless the caller passes
 * `enforceRunLog: true`. `runLogDir` is configurable and the clock and IO are injectable.
 */

export type RunLogEntry = {
  target: string;
  domain: string;
  /** UTC ISO start time. */
  startedAt: string;
  requestsUsed: number;
  checkerVersion: string;
  rulesVersion: string;
  userAgent: string;
};

export type RunLogIo = {
  read(path: string): string | null;
  append(path: string, line: string): void;
};

const WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_RUNS_PER_WINDOW = 2;

export const fsRunLogIo: RunLogIo = {
  read(path) {
    return existsSync(path) ? readFileSync(path, 'utf8') : null;
  },
  append(path, line) {
    mkdirSync(join(path, '..'), { recursive: true });
    appendFileSync(path, line, 'utf8');
  },
};

export function parseRunLog(text: string | null): RunLogEntry[] {
  if (!text) return [];
  const entries: RunLogEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    try {
      const parsed = JSON.parse(line) as Partial<RunLogEntry>;
      if (typeof parsed.domain === 'string' && typeof parsed.startedAt === 'string') {
        entries.push({
          target: typeof parsed.target === 'string' ? parsed.target : parsed.domain,
          domain: parsed.domain,
          startedAt: parsed.startedAt,
          requestsUsed: typeof parsed.requestsUsed === 'number' ? parsed.requestsUsed : 0,
          checkerVersion: typeof parsed.checkerVersion === 'string' ? parsed.checkerVersion : '',
          rulesVersion: typeof parsed.rulesVersion === 'string' ? parsed.rulesVersion : '',
          userAgent: typeof parsed.userAgent === 'string' ? parsed.userAgent : '',
        });
      }
    } catch {
      // Skip malformed lines; never rewrite the file.
    }
  }
  return entries;
}

/** Count runs for `domain` within the rolling window ending at `nowMs`. */
export function runsInWindow(
  entries: RunLogEntry[],
  domain: string,
  nowMs: number,
  windowMs: number = WINDOW_MS,
): number {
  const host = normalizeHost(domain);
  let count = 0;
  for (const entry of entries) {
    if (normalizeHost(entry.domain) !== host) continue;
    const t = Date.parse(entry.startedAt);
    if (Number.isNaN(t)) continue;
    if (nowMs - t < windowMs) count++;
  }
  return count;
}

export type RunGuard = {
  /** False by default; true only when `enforceRunLog: true` was passed. */
  readonly enabled: boolean;
  /** Throw-free check: may we start a run for this domain now? */
  mayRun(domain: string): { allowed: true } | { allowed: false; reason: string };
  /** Check-and-append used before a run starts (no-op when disabled). */
  reserve(
    domain: string,
    entry: RunLogEntry,
  ): { allowed: true } | { allowed: false; reason: string };
  /** Record a completed run (no-op when disabled). */
  record(entry: RunLogEntry): void;
};

export type RunGuardOptions = {
  /** Directory for `run-log.jsonl`. Required only when `enforceRunLog: true`. */
  runLogDir?: string;
  /** Off by default: no file is read or written unless this is exactly `true`. */
  enforceRunLog?: boolean;
  now?: () => number;
  io?: RunLogIo;
  maxRunsPerWindow?: number;
  windowMs?: number;
};

export function createRunGuard(options: RunGuardOptions = {}): RunGuard {
  if (options.enforceRunLog !== true) {
    return {
      enabled: false,
      mayRun: () => ({ allowed: true }),
      reserve: () => ({ allowed: true }),
      record: () => {},
    };
  }
  const runLogDir = options.runLogDir?.trim() ?? '';
  if (runLogDir === '') {
    throw new TypeError('runLogDir is required when enforceRunLog is true');
  }
  const path = join(runLogDir, 'run-log.jsonl');
  const now = options.now ?? Date.now;
  const io = options.io ?? fsRunLogIo;
  const windowMs = options.windowMs ?? WINDOW_MS;
  const maxRuns = options.maxRunsPerWindow ?? MAX_RUNS_PER_WINDOW;

  const refuse = (domain: string, count: number) =>
    ({
      allowed: false,
      reason: `run refused: ${normalizeHost(domain)} already has ${count} runs in the last 24h (limit ${maxRuns}). Wait until the window clears.`,
    }) as const;

  return {
    enabled: true,
    mayRun(domain) {
      const entries = parseRunLog(io.read(path));
      const count = runsInWindow(entries, domain, now(), windowMs);
      return count >= maxRuns ? refuse(domain, count) : { allowed: true };
    },
    reserve(domain, entry) {
      const entries = parseRunLog(io.read(path));
      const count = runsInWindow(entries, domain, now(), windowMs);
      if (count >= maxRuns) return refuse(domain, count);
      io.append(path, `${JSON.stringify(entry)}\n`);
      return { allowed: true };
    },
    record(entry) {
      io.append(path, `${JSON.stringify(entry)}\n`);
    },
  };
}
