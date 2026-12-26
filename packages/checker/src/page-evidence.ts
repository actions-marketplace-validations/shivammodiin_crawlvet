import type { PageProbe } from './checks.ts';
import type { ExtractedHtml } from './parsers/html.ts';

/**
 * One concrete, usable page sample: a fully fetched 200 HTML response that was not a
 * bot-challenge, paywall, robots-disallowed, budget-skipped, truncated or non-HTML sample.
 * The registry checks share this predicate so absence of usable evidence can never be
 * reported as PASS or NOT_APPLICABLE.
 */
export type UsableHtmlPage = PageProbe & { extracted: ExtractedHtml };

export function usableHtmlPage(p: PageProbe): p is UsableHtmlPage {
  return !!(
    p.ok &&
    p.status === 200 &&
    !p.challenge &&
    !p.paywall &&
    !p.truncated &&
    !p.nonHtml &&
    !p.robotsBlocked &&
    !p.skipped &&
    p.extracted
  );
}
