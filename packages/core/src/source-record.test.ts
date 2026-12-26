import { describe, expect, it } from 'vitest';
import {
  type Money,
  money,
  observation,
  observedValue,
  type SourceRecord,
  sameCurrency,
} from './source-record.ts';

const src: SourceRecord = {
  source: 'search_console',
  property: 'sc-domain:example.com',
  report: 'performance_by_date',
  range: { start: '2026-09-01', end: '2026-09-28' },
  timeZone: 'UTC',
  currency: null,
  retrievedAt: '2026-09-29',
  access: 'restricted',
};

describe('DC-1 SourceRecord + observation', () => {
  it('carries every observation with its state and never coerces missing to zero', () => {
    const missing = observation({ value: null, state: 'suppressed', kind: 'clicks', source: src });
    expect(missing.value).toBeNull();
    expect(missing.state).toBe('suppressed');
    expect(observedValue(missing)).toBeNull();
  });

  it('returns the number only for observed / observed_zero states', () => {
    const seen = observation({ value: 1200, state: 'observed', kind: 'clicks', source: src });
    const zero = observation({ value: 0, state: 'observed_zero', kind: 'clicks', source: src });
    expect(observedValue(seen)).toBe(1200);
    expect(observedValue(zero)).toBe(0);
  });
});

describe('DC-10 Money', () => {
  it('keeps the currency attached to every money value', () => {
    const m: Money = money(42.5, 'USD');
    expect(m).toEqual({ amount: 42.5, currency: 'USD' });
  });

  it('only allows arithmetic between the same currency', () => {
    expect(sameCurrency(money(1, 'USD'), money(2, 'USD'))).toBe(true);
    expect(sameCurrency(money(1, 'USD'), money(2, 'EUR'))).toBe(false);
  });
});
