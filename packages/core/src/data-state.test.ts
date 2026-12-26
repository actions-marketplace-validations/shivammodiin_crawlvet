import { describe, expect, it } from 'vitest';
import {
  DATA_STATES,
  type DataState,
  FINALITIES,
  isHealthyState,
  MEASURE_KINDS,
  RANGE_STATES,
} from './data-state.ts';

describe('DC-4 DataState', () => {
  it('lists exactly the eight contract states', () => {
    expect([...DATA_STATES]).toEqual([
      'observed',
      'observed_zero',
      'zero_inferred',
      'not_available',
      'suppressed',
      'preliminary',
      'acquisition_failed',
      'not_applicable',
    ]);
  });

  it('treats only fully observed states as safe to read as a real number', () => {
    const healthy: DataState[] = ['observed', 'observed_zero'];
    for (const s of DATA_STATES) {
      expect(isHealthyState(s)).toBe(healthy.includes(s));
    }
  });
});

describe('DC-5 Finality', () => {
  it('lists preliminary → stable → finalized', () => {
    expect([...FINALITIES]).toEqual(['preliminary', 'stable', 'finalized']);
  });
});

describe('DC-9 MeasureKind', () => {
  it('keeps clicks, impressions, sessions, page_views and money distinct', () => {
    expect([...MEASURE_KINDS]).toEqual([
      'clicks',
      'impressions',
      'sessions',
      'page_views',
      'ad_impressions',
      'money',
    ]);
  });
});

describe('DC-7 range states', () => {
  it('exposes ok and insufficient as the two usual-range states', () => {
    expect([...RANGE_STATES]).toEqual(['ok', 'insufficient']);
  });
});
