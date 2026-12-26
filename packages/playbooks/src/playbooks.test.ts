import { CHECK_REGISTRY, checkDomainLabel } from '@crawlvet/core';
import { describe, expect, it } from 'vitest';
import {
  type FixPlaybook,
  formatPlaybookMarkdown,
  getAllPlaybooks,
  getPlaybook,
  getPlaybooksForIds,
  PLAYBOOK_CHECK_IDS,
} from './playbooks.ts';

const EXPECTED_IDS = Array.from({ length: 20 }, (_, index) => index + 1);
const VALID_PLATFORMS = new Set(['wordpress', 'cloudflare', 'generic']);
const VALID_VERIFICATION_DAYS = new Set([3, 7, 14]);

// Build sensitive phrases from fragments so the test source itself carries no legacy copy.
const DOLLAR = String.fromCharCode(36);
const BANNED_COPY = [
  ['you', 'lost', `${DOLLAR}X`].join(' '),
  ['root', 'cause'].join(' '),
  ['guar', 'anteed'].join(''),
  ['ban', 'risk'].join(' '),
  ['prevent', 'bans'].join(' '),
  ['caused', 'by'].join(' '),
];
const LEGACY_BRAND = ['earn', 'canary'].join('');
const LEGACY_TERMS = [
  ['pad', 'dle'].join(''),
  ['str', 'ipe'].join(''),
  ['post', 'gres'].join(''),
  ['driz', 'zle'].join(''),
  ['oa', 'uth'].join(''),
];
const WINDOWS_USER_PATH = ['C:', 'Users'].join('\\');
const WINDOWS_PROJECTS_PATH = ['D:', 'aProjects'].join('\\');

function playbookText(playbook: FixPlaybook): string {
  return JSON.stringify(playbook).toLowerCase();
}

describe('playbook registry coverage', () => {
  it('exports all 20 check IDs in registry order', () => {
    expect(PLAYBOOK_CHECK_IDS).toEqual(EXPECTED_IDS);
    expect(PLAYBOOK_CHECK_IDS).toEqual(CHECK_REGISTRY.map((check) => check.id));
    const playbooks = getAllPlaybooks();
    expect(playbooks).toHaveLength(20);
    expect(playbooks.map((playbook) => playbook.checkId)).toEqual(EXPECTED_IDS);
  });

  it('derives key, title and domain from the core registry', () => {
    for (const check of CHECK_REGISTRY) {
      const playbook = getPlaybook(check.id);
      expect(playbook).toBeDefined();
      expect(playbook?.key).toBe(check.key);
      expect(playbook?.title).toBe(check.title);
      expect(playbook?.domain).toBe(checkDomainLabel(check.id));
    }
  });

  it('has no empty fields in any playbook', () => {
    for (const playbook of getAllPlaybooks()) {
      const strings = [
        playbook.key,
        playbook.title,
        playbook.domain,
        playbook.why,
        playbook.expectedSignal,
        playbook.rollback,
      ];
      for (const value of strings) {
        expect(value.trim().length).toBeGreaterThan(0);
      }
      expect(playbook.steps.length).toBeGreaterThanOrEqual(2);
      for (const step of playbook.steps) {
        expect(VALID_PLATFORMS.has(step.platform)).toBe(true);
        expect(step.text.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('provides at least two platforms, a rollback and a valid window per playbook', () => {
    for (const playbook of getAllPlaybooks()) {
      const platforms = new Set(playbook.steps.map((step) => step.platform));
      expect(platforms.size).toBeGreaterThanOrEqual(2);
      expect(playbook.rollback.trim().length).toBeGreaterThan(0);
      expect(VALID_VERIFICATION_DAYS.has(playbook.verificationDays)).toBe(true);
    }
  });

  it('keeps copy free of banned phrases and legacy brand mentions', () => {
    for (const playbook of getAllPlaybooks()) {
      const text = playbookText(playbook);
      for (const phrase of BANNED_COPY) {
        expect(text.includes(phrase)).toBe(false);
      }
      expect(text.includes(LEGACY_BRAND)).toBe(false);
      expect(text.includes(WINDOWS_USER_PATH.toLowerCase())).toBe(false);
      expect(text.includes(WINDOWS_PROJECTS_PATH.toLowerCase())).toBe(false);
      for (const term of LEGACY_TERMS) {
        expect(text.includes(term)).toBe(false);
      }
    }
  });
});

describe('playbook lookups', () => {
  it('returns undefined for an unknown check ID', () => {
    expect(getPlaybook(999)).toBeUndefined();
    expect(getPlaybook(0)).toBeUndefined();
  });

  it('deduplicates IDs and preserves input order', () => {
    const playbooks = getPlaybooksForIds([5, 1, 5, 999, 3, 1]);
    expect(playbooks.map((playbook) => playbook.checkId)).toEqual([5, 1, 3]);
  });

  it('returns an empty list for no IDs', () => {
    expect(getPlaybooksForIds([])).toEqual([]);
  });
});

describe('formatPlaybookMarkdown', () => {
  it('renders the title, every step, signal and rollback', () => {
    const playbook = getPlaybook(3);
    expect(playbook).toBeDefined();
    if (playbook === undefined) return;
    const markdown = formatPlaybookMarkdown(playbook);
    expect(markdown).toContain(`## ${playbook.title}`);
    expect(markdown).toContain(`Check:** ${playbook.checkId}`);
    expect(markdown).toContain(`\`${playbook.key}\``);
    expect(markdown).toContain(playbook.domain);
    expect(markdown).toContain(playbook.why);
    expect(markdown).toContain(playbook.expectedSignal);
    expect(markdown).toContain(playbook.rollback);
    expect(markdown).toContain(`T+${playbook.verificationDays}`);
    for (const step of playbook.steps) {
      expect(markdown).toContain(step.text);
    }
  });
});
