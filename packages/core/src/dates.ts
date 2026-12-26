/**
 * DC-2 — dates are source-local `YYYY-MM-DD` strings. Calendar arithmetic runs on
 * the strings themselves with no time-zone conversion. `Date.UTC` is used purely
 * as a proleptic-Gregorian day counter from explicit arguments; the current clock
 * is never read.
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface CalendarDate {
  readonly year: number;
  readonly month: number; // 1-12
  readonly day: number; // 1-31
}

/** Strict `YYYY-MM-DD` validation including real calendar days (leap years). */
export function isValidDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  // Round-trip through the day counter to reject e.g. 2026-02-29 / 2026-09-31.
  const t = Date.UTC(year, month - 1, day);
  const d = new Date(t);
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function assertValid(s: string): void {
  if (!isValidDate(s)) throw new RangeError(`invalid source-local date: ${s}`);
}

export function parseDate(s: string): CalendarDate {
  assertValid(s);
  const m = DATE_RE.exec(s) as RegExpExecArray;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

function toDayNumber(s: string): number {
  const { year, month, day } = parseDate(s);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function fromDayNumber(n: number): string {
  const d = new Date(n * 86_400_000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const pad = (x: number, w = 2): string => String(x).padStart(w, '0');
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** Shift a date by whole days on the string calendar (no time zone). */
export function addDays(s: string, days: number): string {
  return fromDayNumber(toDayNumber(s) + Math.trunc(days));
}

/** Whole days from `a` to `b` (b − a); negative when `b` precedes `a`. */
export function daysBetween(a: string, b: string): number {
  return toDayNumber(b) - toDayNumber(a);
}

/** `<0`, `0`, `>0` for chronological order of two source-local dates. */
export function compareDates(a: string, b: string): number {
  return toDayNumber(a) - toDayNumber(b);
}
