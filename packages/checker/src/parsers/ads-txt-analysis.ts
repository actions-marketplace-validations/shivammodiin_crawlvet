/**
 * Paste/ftp-free structural lint, not a seller lookup or authorization check.
 * IAB Tech Lab ads.txt 1.1 §3: fields 1–3 required; field 4 optional.
 * Google AdSense Help: pub- followed by the 16-digit account ID.
 */

export const ADS_LIMIT = 128 * 1024;
const ISSUE_LIMIT = 100;

const PLACEHOLDER =
  /^(?:pub-)?(?:x+|0+|1234567890(?:123456)?|example|your[_-]?(?:pub(?:lisher)?[_-]?)?id|replace[_-]?me|\{.+\}|\[.+\]|<.+>)$/i;

export type AdsAnalysis =
  | {
      ok: true;
      direct: number;
      reseller: number;
      directives: number;
      problems: number;
      issues: { line: number; message: string }[];
    }
  | { ok: false; reason: string };

function sellerDomain(s: string): boolean {
  const parts = s.split('.');
  return (
    s.length <= 253 &&
    parts.length >= 2 &&
    !/^\d+$/.test(parts.at(-1) ?? '') &&
    parts.every((part) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(part))
  );
}

export function analyzeAdsTxt(text: string): AdsAnalysis {
  const issues: { line: number; message: string }[] = [];
  let problems = 0;
  let direct = 0;
  let reseller = 0;
  let directives = 0;

  function note(line: number, message: string) {
    problems++;
    if (issues.length < ISSUE_LIMIT) issues.push({ line, message });
  }

  if (text.length > ADS_LIMIT || new TextEncoder().encode(text).length > ADS_LIMIT) {
    return { ok: false, reason: 'Use at most 128 KiB of plain text. No partial check was run.' };
  }
  const lines = text.split(/\r\n?|\n/);
  if (lines.length > 2500 || text.includes('\u0000')) {
    return { ok: false, reason: 'Use plain text with at most 2,500 lines.' };
  }

  const seen = new Map<string, { line: number; relation: string; certificate: string }>();
  for (const [index, raw] of lines.entries()) {
    const value = (raw.split('#', 1)[0] ?? '').trim();
    if (!value) continue;
    const line = index + 1;
    if (value.length > 1024) {
      note(line, 'Line too long. Check for a pasted page or combined records.');
      continue;
    }
    if (/^[a-z][a-z\d_-]*\s*=/i.test(value)) {
      directives++;
      const at = value.indexOf('=');
      const directive = value.slice(0, at).trim().toUpperCase();
      const body = value.slice(at + 1).trim();
      if (!body) note(line, 'Missing directive value.');
      else if (
        ['OWNERDOMAIN', 'SUBDOMAIN', 'INVENTORYPARTNERDOMAIN'].includes(directive) &&
        !sellerDomain(body)
      )
        note(line, 'Check the domain declaration. Use a host, not a full URL.');
      else if (
        ![
          'CONTACT',
          'OWNERDOMAIN',
          'MANAGERDOMAIN',
          'SUBDOMAIN',
          'INVENTORYPARTNERDOMAIN',
        ].includes(directive)
      )
        note(line, 'Unrecognized directive. Confirm it with your provider.');
      continue;
    }
    const parts = value.split(',').map((v) => v.trim());
    const domain = (parts[0] ?? '').toLowerCase();
    const account = parts[1] ?? '';
    const relation = (parts[2] ?? '').toUpperCase();
    const certificate = (parts[3] ?? '').toLowerCase();
    const before = problems;
    if (parts.length < 3 || parts.length > 4)
      note(line, 'Use three fields, plus an optional fourth certification ID.');
    if (!sellerDomain(domain))
      note(line, 'Invalid seller domain. Use a host without a scheme, path or port.');
    if (!account || /\s/.test(account)) note(line, 'Add a seller account ID without spaces.');
    else if (PLACEHOLDER.test(account))
      note(line, 'Possible example or placeholder account ID. Compare with your seller dashboard.');
    else if (domain === 'google.com' && !/^pub-\d{16}$/.test(account))
      note(line, 'Check the Google publisher ID: pub- followed by 16 digits.');
    if (relation !== 'DIRECT' && relation !== 'RESELLER')
      note(line, 'Specify DIRECT or RESELLER to describe who controls the account.');
    if (parts.length === 4 && (!certificate || /\s/.test(certificate)))
      note(line, 'Complete the certification ID or omit the fourth field.');
    if (before !== problems) continue;
    const key = JSON.stringify([domain, account]);
    const prior = seen.get(key);
    if (prior) {
      note(
        line,
        `${prior.relation !== relation ? 'Conflicting relationship' : prior.certificate !== certificate ? 'Different certificate' : 'Duplicate seller record'} compared with line ${prior.line}. Confirm with the advertising system.`,
      );
      continue;
    }
    seen.set(key, { line, relation, certificate });
    if (relation === 'DIRECT') direct++;
    else reseller++;
  }
  if (!seen.size)
    note(
      0,
      'No usable DIRECT or RESELLER entries. Check whether this site is intended to sell ad space.',
    );
  return { ok: true, issues, problems, direct, reseller, directives };
}
