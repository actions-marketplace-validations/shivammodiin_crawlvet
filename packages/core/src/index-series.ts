/**
 * Index a series to a base (default 100) for public samples, so real figures
 * are never published (DC-11 indexed-figures rule). The base is the first
 * *observed* value (missing leading periods are skipped). A zero or entirely
 * missing base has no valid ratio, so the whole indexed series is `null` —
 * never `Infinity` or `NaN`.
 */

export interface IndexedSeries {
  readonly base: number | null;
  readonly indexed: readonly (number | null)[];
}

export function indexSeries(values: readonly (number | null)[], base = 100): IndexedSeries {
  const first = values.find((v) => v !== null && v !== undefined) ?? null;

  // A zero or missing base cannot anchor a ratio.
  if (first === null || first === 0) {
    return { base: null, indexed: values.map(() => null) };
  }

  const indexed = values.map((v) => (v === null ? null : (v / first) * base));
  return { base: first, indexed };
}
