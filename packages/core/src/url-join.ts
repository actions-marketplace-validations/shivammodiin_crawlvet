/**
 * DC-8 — URL normalization and a join that keeps and counts unmatched rows.
 * Normalization: lowercase host, force https, drop the default port, drop query
 * strings except an allowed list (sorted for stability), and drop a trailing
 * slash except on the site root. Uses the pure WHATWG `URL` parser (no network,
 * no DNS). An unparseable URL yields `null` and is never force-matched.
 */

export interface NormalizeOptions {
  /** Query parameters to keep (all others are dropped). Default: keep none. */
  readonly keepParams?: readonly string[];
}

export function normalizeUrl(input: string, opts: NormalizeOptions = {}): string | null {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    return null;
  }

  const host = u.hostname.toLowerCase();
  const keep = new Set(opts.keepParams ?? []);
  const params = [...u.searchParams.entries()]
    .filter(([k]) => keep.has(k))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  let path = u.pathname;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);

  const query = params.length ? `?${new URLSearchParams(params).toString()}` : '';
  return `https://${host}${path}${query}`;
}

export interface Matched<L, R> {
  readonly key: string;
  readonly left: L;
  readonly right: R;
}

export interface JoinResult<L, R> {
  readonly matched: readonly Matched<L, R>[];
  readonly unmatchedLeft: number;
  readonly unmatchedRight: number;
}

/**
 * Inner-join row sets on unique normalized URLs. Invalid URLs, missing counterparts,
 * and keys duplicated on either side remain unmatched.
 */
export function joinByUrl<L, R>(
  left: readonly L[],
  right: readonly R[],
  urlOf: (row: L | R) => string,
  opts: NormalizeOptions = {},
): JoinResult<L, R> {
  const leftRows = left.map((row) => ({ row, key: normalizeUrl(urlOf(row), opts) }));
  const rightRows = right.map((row) => ({ row, key: normalizeUrl(urlOf(row), opts) }));
  const leftCounts = new Map<string, number>();
  const rightCounts = new Map<string, number>();
  for (const { key } of leftRows) {
    if (key !== null) leftCounts.set(key, (leftCounts.get(key) ?? 0) + 1);
  }
  for (const { key } of rightRows) {
    if (key !== null) rightCounts.set(key, (rightCounts.get(key) ?? 0) + 1);
  }
  const rightByKey = new Map<string, R>();
  for (const { row, key } of rightRows) {
    if (key !== null) rightByKey.set(key, row);
  }

  const matched: Matched<L, R>[] = [];
  const usedRight = new Set<string>();
  let unmatchedLeft = 0;
  for (const { row, key } of leftRows) {
    if (key === null || leftCounts.get(key) !== 1 || rightCounts.get(key) !== 1) {
      unmatchedLeft += 1;
      continue;
    }
    matched.push({ key, left: row, right: rightByKey.get(key) as R });
    usedRight.add(key);
  }
  const unmatchedRight = rightRows.filter(({ key }) => key === null || !usedRight.has(key)).length;
  return { matched, unmatchedLeft, unmatchedRight };
}
