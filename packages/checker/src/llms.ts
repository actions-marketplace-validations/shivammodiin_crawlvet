/**
 * Non-scored optional `/llms.txt` classification. Pure: takes status, headers and body.
 */

export type LlmsTxtStatus =
  | 'valid_markdown'
  | '404'
  | 'soft_404_html'
  | 'waf'
  | 'paywall'
  | 'error'
  | 'skipped_budget'
  | 'not_checked';

export type LlmsTxtClassification = {
  status: LlmsTxtStatus;
  httpStatus?: number;
  title?: string;
  linkCount?: number;
  challengeVendor?: string;
};

export type LlmsChallengeDetector = (
  status: number,
  headers: Record<string, string>,
  body: string,
) => { challenged: boolean; vendor?: string };

export type LlmsPaywallDetector = (status: number, headers: Record<string, string>) => boolean;

/** Extract the first `# ` heading from Markdown body (trimmed, max 200 chars). */
export function extractLlmsTitle(body: string): string | undefined {
  for (const line of body.split(/\r?\n/)) {
    const match = /^#\s+(.+?)\s*$/.exec(line);
    if (match?.[1]) return match[1].slice(0, 200);
  }
  return undefined;
}

/** Count Markdown links `[text](url)` plus `<https://…>` autolinks. */
export function countLlmsLinks(body: string): number {
  const md = body.match(/\[[^\]\r\n]*\]\(\s*(?:https?:\/\/|\/|#)[^)\s]*/g)?.length ?? 0;
  const auto = body.match(/<https?:\/\/[^>\s]+>/g)?.length ?? 0;
  return md + auto;
}

function looksLikeHtml(body: string, contentType: string): boolean {
  if (/\btext\/html\b/i.test(contentType)) return true;
  const head = body.trimStart().slice(0, 256).toLowerCase();
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    /<(?:head|body)[\s>]/.test(head)
  );
}

/**
 * Classify an `/llms.txt` response. `detectChallenge` and `isPaywall` are injected so the
 * pure checks module owns the challenge/paywall signature tables without a circular import.
 */
export function classifyLlmsTxt(
  status: number,
  headers: Record<string, string>,
  body: string,
  detectors?: { detectChallenge?: LlmsChallengeDetector; isPaywall?: LlmsPaywallDetector },
): LlmsTxtClassification {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) normalized[key.toLowerCase()] = value;

  if (detectors?.detectChallenge) {
    const challenge = detectors.detectChallenge(status, normalized, body);
    if (challenge.challenged) {
      return {
        status: 'waf',
        httpStatus: status,
        ...(challenge.vendor ? { challengeVendor: challenge.vendor } : {}),
      };
    }
  }
  if (detectors?.isPaywall?.(status, normalized)) {
    return { status: 'paywall', httpStatus: status };
  }

  if (status === 404 || status === 410) return { status: '404', httpStatus: status };
  if (status >= 400 || status < 200 || status >= 300)
    return { status: 'error', httpStatus: status };

  const contentType = normalized['content-type'] ?? '';
  const trimmed = body.trim();
  if (trimmed === '') return { status: 'error', httpStatus: status };
  if (looksLikeHtml(body, contentType)) return { status: 'soft_404_html', httpStatus: status };

  const title = extractLlmsTitle(body);
  const looksMarkdown =
    title !== undefined || /^#+\s+\S/m.test(body) || /^\s*[-*]\s+\S/m.test(body);
  if (!looksMarkdown) return { status: 'soft_404_html', httpStatus: status };

  const linkCount = countLlmsLinks(body);
  return {
    status: 'valid_markdown',
    httpStatus: status,
    ...(title !== undefined ? { title } : {}),
    linkCount,
  };
}
