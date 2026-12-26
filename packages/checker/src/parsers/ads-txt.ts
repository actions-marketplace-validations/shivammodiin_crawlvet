/**
 * ads.txt parser (IAB Tech Lab ads.txt 1.1). Parses data records and variables, ignoring
 * comments. Domains are case-insensitive. A DIRECT/RESELLER relationship is preserved but
 * the caller decides severity; this parser only reports facts.
 */

export type AdsRelationship = 'DIRECT' | 'RESELLER' | 'UNKNOWN';

export type AdsRecord = {
  domain: string;
  publisherId: string;
  relationship: AdsRelationship;
  certificationAuthorityId?: string;
};

export type AdsTxt = {
  records: AdsRecord[];
  variables: Record<string, string>;
  /** Counts only: no raw seller IDs or lines escape the parser. */
  hygiene?: { malformed: number; missingRelationship: number; duplicates: number; valid: number };
};

function stripComment(line: string): string {
  const idx = line.indexOf('#');
  return (idx === -1 ? line : line.slice(0, idx)).trim();
}

function toRelationship(value: string | undefined): AdsRelationship {
  const v = value?.trim().toUpperCase();
  if (v === 'DIRECT') return 'DIRECT';
  if (v === 'RESELLER') return 'RESELLER';
  return 'UNKNOWN';
}

const VARIABLE_KEYS = [
  'CONTACT',
  'SUBDOMAIN',
  'OWNERDOMAIN',
  'MANAGERDOMAIN',
  'INVENTORYPARTNERDOMAIN',
];

export function parseAdsTxt(text: string): AdsTxt {
  const records: AdsRecord[] = [];
  const seen = new Set<string>();
  const hygiene = { malformed: 0, missingRelationship: 0, duplicates: 0, valid: 0 };
  const variables: Record<string, string> = {};

  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripComment(rawLine);
    if (line === '') continue;

    // IAB ads.txt 1.1 permits an optional country code on MANAGERDOMAIN.
    const eq = line.indexOf('=');
    if (eq !== -1) {
      const key = line.slice(0, eq).trim().toUpperCase();
      const value = line.slice(eq + 1).trim();
      const regional = key === 'MANAGERDOMAIN' && /^[^,\s]+\s*,\s*[a-z]{2}$/i.test(value);
      if (VARIABLE_KEYS.includes(key) && (regional || !line.includes(','))) {
        variables[key] = value;
        continue;
      }
    }

    const fields = line.split(',').map((f) => f.trim());
    if (fields.length < 2) {
      hygiene.malformed++;
      continue;
    }
    const domain = (fields[0] ?? '').toLowerCase();
    const publisherId = fields[1] ?? '';
    const relationship = toRelationship(fields[2]);
    if (relationship === 'UNKNOWN') hygiene.missingRelationship++;
    const labels = domain.split('.');
    const badDomain =
      domain.length > 253 ||
      labels.length < 2 ||
      labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
    if (
      badDomain ||
      !publisherId ||
      /\s/.test(publisherId) ||
      fields.length > 4 ||
      (fields.length === 4 && !fields[3])
    )
      hygiene.malformed++;
    else if (relationship !== 'UNKNOWN') hygiene.valid++;
    if (domain === '' || publisherId === '') continue;
    const key = JSON.stringify([domain, publisherId]);
    if (seen.has(key)) hygiene.duplicates++;
    seen.add(key);
    records.push({
      domain,
      publisherId,
      relationship,
      certificationAuthorityId: fields[3] && fields[3] !== '' ? fields[3] : undefined,
    });
  }

  return { records, variables, hygiene };
}

/** Find the google.com seller record for a given `ca-pub-…`/`pub-…` id (case-insensitive). */
export function findGoogleSeller(ads: AdsTxt, publisherId: string): AdsRecord | null {
  const normalized = publisherId.toLowerCase().replace(/^ca-/, '');
  for (const record of ads.records) {
    if (record.domain !== 'google.com') continue;
    if (record.publisherId.toLowerCase().replace(/^ca-/, '') === normalized) return record;
  }
  return null;
}
