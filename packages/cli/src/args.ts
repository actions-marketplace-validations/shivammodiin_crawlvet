/**
 * Deterministic command-line parser for the `crawlvet` CLI.
 * Every syntax problem returns `{ ok: false }` so the caller can exit with code 2.
 */

export const CHECK_PROFILES = ['auto', 'saas', 'publisher', 'docs', 'ci'] as const;
export type ProfileArg = (typeof CHECK_PROFILES)[number];

export const CHECK_FORMATS = ['pretty', 'json', 'markdown', 'sarif', 'github', 'html'] as const;
export type CheckFormat = (typeof CHECK_FORMATS)[number];

export const DIFF_FORMATS = ['pretty', 'json', 'markdown', 'github', 'html'] as const;
export type DiffFormat = (typeof DIFF_FORMATS)[number];

export const SIMPLE_FORMATS = ['pretty', 'json', 'markdown'] as const;
export type SimpleFormat = (typeof SIMPLE_FORMATS)[number];

export const BATCH_FORMATS = ['json', 'csv', 'html', 'markdown'] as const;
export type BatchFormat = (typeof BATCH_FORMATS)[number];

export const BATCH_SORT_OPTIONS = ['attention', 'domain', 'fail', 'unknown', 'checked-at'] as const;
export type BatchSort = (typeof BATCH_SORT_OPTIONS)[number];

export const BATCH_FAIL_ON = ['never', 'warn', 'fail'] as const;
export type BatchFailOn = (typeof BATCH_FAIL_ON)[number];

export const LINT_FAIL_ON = ['never', 'issue'] as const;
export type LintFailOn = (typeof LINT_FAIL_ON)[number];

export const CHECK_FAIL_ON = ['warn', 'fail', 'never'] as const;
export type CheckFailOn = (typeof CHECK_FAIL_ON)[number];

export const DIFF_FAIL_ON = ['regression', 'any-change', 'never'] as const;
export type DiffFailOn = (typeof DIFF_FAIL_ON)[number];

export interface CheckCommand {
  kind: 'check';
  target: string;
  profile: ProfileArg;
  profileExplicit: boolean;
  format: CheckFormat;
  failOn?: CheckFailOn;
  config?: string;
  out?: string;
  contact?: string;
  baseUrl?: string;
  title?: string;
  notes?: string;
  allowLocal: boolean;
  explain: boolean;
  noColor: boolean;
  quiet: boolean;
}

export interface DiffCommand {
  kind: 'diff';
  before: string;
  after: string;
  profile: ProfileArg;
  profileExplicit: boolean;
  format: DiffFormat;
  failOn?: DiffFailOn;
  config?: string;
  label?: string;
  contact?: string;
  baseUrl?: string;
  saveBefore?: string;
  saveAfter?: string;
  title?: string;
  notes?: string;
  allowLocal: boolean;
  allowTargetMapping: boolean;
  explain: boolean;
  out?: string;
  noColor: boolean;
  quiet: boolean;
}

export interface RobotsCommand {
  kind: 'robots';
  source: string;
  sources: string[];
  paths: string[];
  format: SimpleFormat;
  failOn: LintFailOn;
  allowLocal: boolean;
  explain: boolean;
  out?: string;
  noColor: boolean;
  quiet: boolean;
}

export interface AdsCommand {
  kind: 'ads';
  file: string;
  files: string[];
  format: SimpleFormat;
  failOn: LintFailOn;
  out?: string;
  noColor: boolean;
  quiet: boolean;
}

export interface PlaybookCommand {
  kind: 'playbook';
  id: string;
  format: SimpleFormat;
  out?: string;
  noColor: boolean;
  quiet: boolean;
}

export interface BatchCommand {
  kind: 'batch';
  reportsDir: string;
  format: BatchFormat;
  sort?: BatchSort;
  failOn: BatchFailOn;
  title?: string;
  notes?: string;
  out?: string;
  quiet: boolean;
}

export interface RenderCommand {
  kind: 'render';
  file: string;
  format: CheckFormat;
  explain: boolean;
  title?: string;
  notes?: string;
  out?: string;
  noColor: boolean;
  quiet: boolean;
}

export interface InitCommand {
  kind: 'init';
  profile: ProfileArg;
  out: string;
  force: boolean;
  noColor: boolean;
  quiet: boolean;
}

export interface HelpCommand {
  kind: 'help';
  command?: string;
}

export interface VersionCommand {
  kind: 'version';
}

export type ParsedCommand =
  | CheckCommand
  | DiffCommand
  | RobotsCommand
  | AdsCommand
  | PlaybookCommand
  | BatchCommand
  | RenderCommand
  | InitCommand
  | HelpCommand
  | VersionCommand;

export type ParseResult = { ok: true; command: ParsedCommand } | { ok: false; error: string };

const KNOWN_COMMANDS = new Set([
  'check',
  'diff',
  'robots',
  'ads',
  'playbook',
  'batch',
  'render',
  'init',
  'help',
]);

function isOneOf<T extends string>(value: string, allowed: readonly T[]): value is T {
  return (allowed as readonly string[]).includes(value);
}

interface FlagSpec {
  values: readonly string[];
  booleans: readonly string[];
  shortBooleans?: Readonly<Record<string, string>>;
}

interface ParsedRaw {
  values: Map<string, string>;
  booleans: Set<string>;
  positionals: string[];
  help: boolean;
}

function parseRaw(tokens: string[], spec: FlagSpec, commandName: string): ParseResult | ParsedRaw {
  const values = new Map<string, string>();
  const booleans = new Set<string>();
  const positionals: string[] = [];
  let help = false;
  let literal = false;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) {
      continue;
    }
    if (literal) {
      positionals.push(token);
      continue;
    }
    if (token === '--') {
      literal = true;
      continue;
    }
    if (token === '--help' || token === '-h') {
      help = true;
      continue;
    }
    if (token === '-') {
      positionals.push(token);
      continue;
    }
    if (!token.startsWith('-')) {
      positionals.push(token);
      continue;
    }
    if (!token.startsWith('--')) {
      const shortName = spec.shortBooleans?.[token.slice(1)];
      if (shortName !== undefined && spec.booleans.includes(shortName)) {
        booleans.add(shortName);
        continue;
      }
      return { ok: false, error: `Unknown option for '${commandName}': ${token}` };
    }

    const equalsIndex = token.indexOf('=');
    const name = equalsIndex === -1 ? token.slice(2) : token.slice(2, equalsIndex);
    const inlineValue = equalsIndex === -1 ? undefined : token.slice(equalsIndex + 1);

    if (spec.booleans.includes(name)) {
      if (inlineValue !== undefined) {
        return { ok: false, error: `Option --${name} does not take a value` };
      }
      booleans.add(name);
      continue;
    }
    if (spec.values.includes(name)) {
      let value = inlineValue;
      if (value === undefined) {
        const next = tokens[index + 1];
        if (next === undefined) {
          return { ok: false, error: `Option --${name} requires a value` };
        }
        value = next;
        index += 1;
      }
      if (value.trim() === '') {
        return { ok: false, error: `Option --${name} requires a non-empty value` };
      }
      values.set(name, value);
      continue;
    }
    return { ok: false, error: `Unknown option for '${commandName}': --${name}` };
  }

  return { values, booleans, positionals, help };
}

function requireOneOf<T extends string>(
  flag: string,
  value: string | undefined,
  allowed: readonly T[],
  fallback: T,
): { ok: true; value: T } | { ok: false; error: string } {
  if (value === undefined) {
    return { ok: true, value: fallback };
  }
  if (isOneOf(value, allowed)) {
    return { ok: true, value };
  }
  return {
    ok: false,
    error: `Invalid value for --${flag}: '${value}' (expected: ${allowed.join('|')})`,
  };
}

function normalizePathList(raw: string): string[] {
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const normalized: string[] = [];
  for (const part of parts) {
    const path = part.includes('://') || part.startsWith('/') ? part : `/${part}`;
    if (!normalized.includes(path)) {
      normalized.push(path);
    }
  }
  return normalized;
}

const MAX_TITLE_CHARS = 160;
const MAX_NOTES_CHARS = 2000;

function stripMetadataControlChars(value: string, allowNewlines: boolean): string {
  const normalized = value.replace(/\r\n?/g, '\n');
  let out = '';
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    if (code === 0x0a) {
      out += allowNewlines ? '\n' : ' ';
      continue;
    }
    if (code === 0x09) {
      out += ' ';
      continue;
    }
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      continue;
    }
    out += normalized[i];
  }
  return out.trim();
}

function validateMetaFlag(
  flag: 'title' | 'notes',
  value: string | undefined,
  maxLength: number,
  allowNewlines: boolean,
): { ok: true; value?: string } | { ok: false; error: string } {
  if (value === undefined) {
    return { ok: true };
  }
  const cleaned = stripMetadataControlChars(value, allowNewlines);
  if (cleaned.length < 1 || cleaned.length > maxLength) {
    return {
      ok: false,
      error: `Option --${flag} must be between 1 and ${maxLength} characters after removing control characters`,
    };
  }
  return { ok: true, value: cleaned };
}

function validateBaseUrlFlag(
  value: string | undefined,
): { ok: true; value?: string } | { ok: false; error: string } {
  if (value === undefined) {
    return { ok: true };
  }
  const trimmed = value.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: `Invalid value for --base-url: '${value}' (expected an http:// or https:// URL)`,
    };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: `Invalid value for --base-url: '${value}' (expected http:// or https://)`,
    };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return {
      ok: false,
      error: 'Option --base-url must not contain embedded credentials',
    };
  }
  return { ok: true, value: trimmed };
}

function parseCheck(tokens: string[]): ParseResult {
  const spec: FlagSpec = {
    values: [
      'profile',
      'format',
      'fail-on',
      'config',
      'out',
      'contact',
      'base-url',
      'title',
      'notes',
    ],
    booleans: ['allow-local', 'explain', 'no-color', 'quiet'],
    shortBooleans: { q: 'quiet' },
  };
  const raw = parseRaw(tokens, spec, 'check');
  if ('ok' in raw) {
    return raw;
  }
  if (raw.help) {
    return { ok: true, command: { kind: 'help', command: 'check' } };
  }
  if (raw.positionals.length === 0) {
    return { ok: false, error: "Missing required argument: 'crawlvet check <url-or-domain>'" };
  }
  if (raw.positionals.length > 1) {
    return { ok: false, error: `Unexpected argument for 'check': ${raw.positionals[1] ?? ''}` };
  }
  const target = raw.positionals[0];
  if (target === undefined || target.trim() === '') {
    return { ok: false, error: "Missing required argument: 'crawlvet check <url-or-domain>'" };
  }
  const profileExplicit = raw.values.has('profile');
  const profile = requireOneOf('profile', raw.values.get('profile'), CHECK_PROFILES, 'auto');
  if (!profile.ok) {
    return profile;
  }
  const format = requireOneOf('format', raw.values.get('format'), CHECK_FORMATS, 'pretty');
  if (!format.ok) {
    return format;
  }
  const failOnRaw = raw.values.get('fail-on');
  let failOn: CheckFailOn | undefined;
  if (failOnRaw !== undefined) {
    const parsed = requireOneOf('fail-on', failOnRaw, CHECK_FAIL_ON, 'fail');
    if (!parsed.ok) {
      return parsed;
    }
    failOn = parsed.value;
  }
  const baseUrl = validateBaseUrlFlag(raw.values.get('base-url'));
  if (!baseUrl.ok) {
    return baseUrl;
  }
  const title = validateMetaFlag('title', raw.values.get('title'), MAX_TITLE_CHARS, false);
  if (!title.ok) {
    return title;
  }
  const notes = validateMetaFlag('notes', raw.values.get('notes'), MAX_NOTES_CHARS, true);
  if (!notes.ok) {
    return notes;
  }
  const config = raw.values.get('config');
  return {
    ok: true,
    command: {
      kind: 'check',
      target,
      profile: profile.value,
      profileExplicit,
      format: format.value,
      ...(failOn !== undefined ? { failOn } : {}),
      ...(config !== undefined ? { config } : {}),
      ...(raw.values.has('out') ? { out: raw.values.get('out') } : {}),
      ...(raw.values.has('contact') ? { contact: raw.values.get('contact') } : {}),
      ...(baseUrl.value !== undefined ? { baseUrl: baseUrl.value } : {}),
      ...(title.value !== undefined ? { title: title.value } : {}),
      ...(notes.value !== undefined ? { notes: notes.value } : {}),
      allowLocal: raw.booleans.has('allow-local'),
      explain: raw.booleans.has('explain'),
      noColor: raw.booleans.has('no-color'),
      quiet: raw.booleans.has('quiet'),
    },
  };
}

function parseDiff(tokens: string[]): ParseResult {
  const spec: FlagSpec = {
    values: [
      'profile',
      'format',
      'fail-on',
      'config',
      'label',
      'contact',
      'base-url',
      'save-before',
      'save-after',
      'title',
      'notes',
      'out',
    ],
    booleans: ['allow-local', 'explain', 'no-color', 'quiet', 'allow-target-mapping'],
    shortBooleans: { q: 'quiet' },
  };
  const raw = parseRaw(tokens, spec, 'diff');
  if ('ok' in raw) {
    return raw;
  }
  if (raw.help) {
    return { ok: true, command: { kind: 'help', command: 'diff' } };
  }
  if (raw.positionals.length < 2) {
    return {
      ok: false,
      error: "Missing required arguments: 'crawlvet diff <before> <after>'",
    };
  }
  if (raw.positionals.length > 2) {
    return { ok: false, error: `Unexpected argument for 'diff': ${raw.positionals[2] ?? ''}` };
  }
  const before = raw.positionals[0];
  const after = raw.positionals[1];
  if (before === undefined || after === undefined) {
    return {
      ok: false,
      error: "Missing required arguments: 'crawlvet diff <before> <after>'",
    };
  }
  if (before === '-' && after === '-') {
    return {
      ok: false,
      error: "Cannot read both <before> and <after> from stdin ('-')",
    };
  }
  const profileExplicit = raw.values.has('profile');
  const profile = requireOneOf('profile', raw.values.get('profile'), CHECK_PROFILES, 'auto');
  if (!profile.ok) {
    return profile;
  }
  const format = requireOneOf('format', raw.values.get('format'), DIFF_FORMATS, 'pretty');
  if (!format.ok) {
    return format;
  }
  const failOnRaw = raw.values.get('fail-on');
  let failOn: DiffFailOn | undefined;
  if (failOnRaw !== undefined) {
    const parsed = requireOneOf('fail-on', failOnRaw, DIFF_FAIL_ON, 'regression');
    if (!parsed.ok) {
      return parsed;
    }
    failOn = parsed.value;
  }
  const baseUrl = validateBaseUrlFlag(raw.values.get('base-url'));
  if (!baseUrl.ok) {
    return baseUrl;
  }
  const title = validateMetaFlag('title', raw.values.get('title'), MAX_TITLE_CHARS, false);
  if (!title.ok) {
    return title;
  }
  const notes = validateMetaFlag('notes', raw.values.get('notes'), MAX_NOTES_CHARS, true);
  if (!notes.ok) {
    return notes;
  }
  const config = raw.values.get('config');
  return {
    ok: true,
    command: {
      kind: 'diff',
      before,
      after,
      profile: profile.value,
      profileExplicit,
      format: format.value,
      ...(failOn !== undefined ? { failOn } : {}),
      ...(config !== undefined ? { config } : {}),
      ...(raw.values.has('label') ? { label: raw.values.get('label') } : {}),
      ...(raw.values.has('contact') ? { contact: raw.values.get('contact') } : {}),
      ...(baseUrl.value !== undefined ? { baseUrl: baseUrl.value } : {}),
      ...(raw.values.has('save-before') ? { saveBefore: raw.values.get('save-before') } : {}),
      ...(raw.values.has('save-after') ? { saveAfter: raw.values.get('save-after') } : {}),
      ...(title.value !== undefined ? { title: title.value } : {}),
      ...(notes.value !== undefined ? { notes: notes.value } : {}),
      allowLocal: raw.booleans.has('allow-local'),
      allowTargetMapping: raw.booleans.has('allow-target-mapping'),
      explain: raw.booleans.has('explain'),
      ...(raw.values.has('out') ? { out: raw.values.get('out') } : {}),
      noColor: raw.booleans.has('no-color'),
      quiet: raw.booleans.has('quiet'),
    },
  };
}

function parseRobots(tokens: string[]): ParseResult {
  const spec: FlagSpec = {
    values: ['paths', 'format', 'fail-on', 'out'],
    booleans: ['allow-local', 'explain', 'no-color', 'quiet'],
    shortBooleans: { q: 'quiet' },
  };
  const raw = parseRaw(tokens, spec, 'robots');
  if ('ok' in raw) {
    return raw;
  }
  if (raw.help) {
    return { ok: true, command: { kind: 'help', command: 'robots' } };
  }
  if (raw.positionals.length === 0) {
    return {
      ok: false,
      error: "Missing required argument: 'crawlvet robots <file-or-url|-> [...]'",
    };
  }
  if (raw.positionals.some((item) => item.trim() === '')) {
    return { ok: false, error: "Argument for 'robots' cannot be empty" };
  }
  if (raw.positionals.includes('-') && raw.positionals.length > 1) {
    return {
      ok: false,
      error: "Cannot combine stdin ('-') with other file or URL arguments for 'robots'",
    };
  }
  const source = raw.positionals[0];
  if (source === undefined) {
    return {
      ok: false,
      error: "Missing required argument: 'crawlvet robots <file-or-url|-> [...]'",
    };
  }
  const format = requireOneOf('format', raw.values.get('format'), SIMPLE_FORMATS, 'pretty');
  if (!format.ok) {
    return format;
  }
  const failOn = requireOneOf('fail-on', raw.values.get('fail-on'), LINT_FAIL_ON, 'never');
  if (!failOn.ok) {
    return failOn;
  }
  const pathsRaw = raw.values.get('paths');
  const paths = pathsRaw === undefined ? ['/'] : normalizePathList(pathsRaw);
  if (paths.length === 0) {
    return { ok: false, error: 'Option --paths requires at least one comma-separated path' };
  }
  return {
    ok: true,
    command: {
      kind: 'robots',
      source,
      sources: raw.positionals,
      paths,
      format: format.value,
      failOn: failOn.value,
      allowLocal: raw.booleans.has('allow-local'),
      explain: raw.booleans.has('explain'),
      ...(raw.values.has('out') ? { out: raw.values.get('out') } : {}),
      noColor: raw.booleans.has('no-color'),
      quiet: raw.booleans.has('quiet'),
    },
  };
}

function parseAds(tokens: string[]): ParseResult {
  const spec: FlagSpec = {
    values: ['format', 'fail-on', 'out'],
    booleans: ['no-color', 'quiet'],
    shortBooleans: { q: 'quiet' },
  };
  const raw = parseRaw(tokens, spec, 'ads');
  if ('ok' in raw) {
    return raw;
  }
  if (raw.help) {
    return { ok: true, command: { kind: 'help', command: 'ads' } };
  }
  if (raw.positionals.length === 0) {
    return { ok: false, error: "Missing required argument: 'crawlvet ads <file|-> [...]'" };
  }
  if (raw.positionals.some((item) => item.trim() === '')) {
    return { ok: false, error: "Argument for 'ads' cannot be empty" };
  }
  if (raw.positionals.includes('-') && raw.positionals.length > 1) {
    return {
      ok: false,
      error: "Cannot combine stdin ('-') with other file arguments for 'ads'",
    };
  }
  const file = raw.positionals[0];
  if (file === undefined) {
    return { ok: false, error: "Missing required argument: 'crawlvet ads <file|-> [...]'" };
  }
  const format = requireOneOf('format', raw.values.get('format'), SIMPLE_FORMATS, 'pretty');
  if (!format.ok) {
    return format;
  }
  const failOn = requireOneOf('fail-on', raw.values.get('fail-on'), LINT_FAIL_ON, 'never');
  if (!failOn.ok) {
    return failOn;
  }
  return {
    ok: true,
    command: {
      kind: 'ads',
      file,
      files: raw.positionals,
      format: format.value,
      failOn: failOn.value,
      ...(raw.values.has('out') ? { out: raw.values.get('out') } : {}),
      noColor: raw.booleans.has('no-color'),
      quiet: raw.booleans.has('quiet'),
    },
  };
}

function parsePlaybook(tokens: string[]): ParseResult {
  const spec: FlagSpec = {
    values: ['format', 'out'],
    booleans: ['no-color', 'quiet'],
    shortBooleans: { q: 'quiet' },
  };
  const raw = parseRaw(tokens, spec, 'playbook');
  if ('ok' in raw) {
    return raw;
  }
  if (raw.help) {
    return { ok: true, command: { kind: 'help', command: 'playbook' } };
  }
  if (raw.positionals.length > 1) {
    return { ok: false, error: `Unexpected argument for 'playbook': ${raw.positionals[1] ?? ''}` };
  }
  const format = requireOneOf('format', raw.values.get('format'), SIMPLE_FORMATS, 'pretty');
  if (!format.ok) {
    return format;
  }
  return {
    ok: true,
    command: {
      kind: 'playbook',
      id: raw.positionals[0] ?? 'all',
      format: format.value,
      ...(raw.values.has('out') ? { out: raw.values.get('out') } : {}),
      noColor: raw.booleans.has('no-color'),
      quiet: raw.booleans.has('quiet'),
    },
  };
}

function parseBatch(tokens: string[]): ParseResult {
  const spec: FlagSpec = {
    values: ['reports', 'format', 'sort', 'fail-on', 'title', 'notes', 'out'],
    booleans: ['quiet'],
    shortBooleans: { q: 'quiet' },
  };
  const raw = parseRaw(tokens, spec, 'batch');
  if ('ok' in raw) {
    return raw;
  }
  if (raw.help) {
    return { ok: true, command: { kind: 'help', command: 'batch' } };
  }
  if (raw.positionals.length > 0) {
    return { ok: false, error: `Unexpected argument for 'batch': ${raw.positionals[0] ?? ''}` };
  }
  const reportsDir = raw.values.get('reports');
  if (reportsDir === undefined) {
    return { ok: false, error: "Missing required option: 'crawlvet batch --reports <dir>'" };
  }
  const format = requireOneOf('format', raw.values.get('format'), BATCH_FORMATS, 'json');
  if (!format.ok) {
    return format;
  }
  const sortRaw = raw.values.get('sort');
  let sort: BatchSort | undefined;
  if (sortRaw !== undefined) {
    const parsedSort = requireOneOf('sort', sortRaw, BATCH_SORT_OPTIONS, 'attention');
    if (!parsedSort.ok) {
      return parsedSort;
    }
    sort = parsedSort.value;
  }
  const failOn = requireOneOf('fail-on', raw.values.get('fail-on'), BATCH_FAIL_ON, 'never');
  if (!failOn.ok) {
    return failOn;
  }
  const title = validateMetaFlag('title', raw.values.get('title'), MAX_TITLE_CHARS, false);
  if (!title.ok) {
    return title;
  }
  const notes = validateMetaFlag('notes', raw.values.get('notes'), MAX_NOTES_CHARS, true);
  if (!notes.ok) {
    return notes;
  }
  return {
    ok: true,
    command: {
      kind: 'batch',
      reportsDir,
      format: format.value,
      ...(sort !== undefined ? { sort } : {}),
      failOn: failOn.value,
      ...(title.value !== undefined ? { title: title.value } : {}),
      ...(notes.value !== undefined ? { notes: notes.value } : {}),
      ...(raw.values.has('out') ? { out: raw.values.get('out') } : {}),
      quiet: raw.booleans.has('quiet'),
    },
  };
}

function parseRender(tokens: string[]): ParseResult {
  const spec: FlagSpec = {
    values: ['format', 'out', 'title', 'notes'],
    booleans: ['no-color', 'explain', 'quiet'],
    shortBooleans: { q: 'quiet' },
  };
  const raw = parseRaw(tokens, spec, 'render');
  if ('ok' in raw) {
    return raw;
  }
  if (raw.help) {
    return { ok: true, command: { kind: 'help', command: 'render' } };
  }
  if (raw.positionals.length === 0) {
    return { ok: false, error: "Missing required argument: 'crawlvet render <report.json>'" };
  }
  if (raw.positionals.length > 1) {
    return { ok: false, error: `Unexpected argument for 'render': ${raw.positionals[1] ?? ''}` };
  }
  const file = raw.positionals[0];
  if (file === undefined) {
    return { ok: false, error: "Missing required argument: 'crawlvet render <report.json>'" };
  }
  const format = requireOneOf('format', raw.values.get('format'), CHECK_FORMATS, 'pretty');
  if (!format.ok) {
    return format;
  }
  const title = validateMetaFlag('title', raw.values.get('title'), MAX_TITLE_CHARS, false);
  if (!title.ok) {
    return title;
  }
  const notes = validateMetaFlag('notes', raw.values.get('notes'), MAX_NOTES_CHARS, true);
  if (!notes.ok) {
    return notes;
  }
  return {
    ok: true,
    command: {
      kind: 'render',
      file,
      format: format.value,
      explain: raw.booleans.has('explain'),
      ...(title.value !== undefined ? { title: title.value } : {}),
      ...(notes.value !== undefined ? { notes: notes.value } : {}),
      ...(raw.values.has('out') ? { out: raw.values.get('out') } : {}),
      noColor: raw.booleans.has('no-color'),
      quiet: raw.booleans.has('quiet'),
    },
  };
}

function parseInit(tokens: string[]): ParseResult {
  const spec: FlagSpec = {
    values: ['profile', 'out'],
    booleans: ['force', 'no-color', 'quiet'],
    shortBooleans: { q: 'quiet' },
  };
  const raw = parseRaw(tokens, spec, 'init');
  if ('ok' in raw) {
    return raw;
  }
  if (raw.help) {
    return { ok: true, command: { kind: 'help', command: 'init' } };
  }
  if (raw.positionals.length > 0) {
    return { ok: false, error: `Unexpected argument for 'init': ${raw.positionals[0] ?? ''}` };
  }
  const profile = requireOneOf('profile', raw.values.get('profile'), CHECK_PROFILES, 'auto');
  if (!profile.ok) {
    return profile;
  }
  const out = raw.values.get('out') ?? 'crawlvet.config.json';
  return {
    ok: true,
    command: {
      kind: 'init',
      profile: profile.value,
      out,
      force: raw.booleans.has('force'),
      noColor: raw.booleans.has('no-color'),
      quiet: raw.booleans.has('quiet'),
    },
  };
}

export function parseArgs(argv: readonly string[]): ParseResult {
  const first = argv[0];
  if (first === undefined) {
    return { ok: true, command: { kind: 'help' } };
  }
  if (first === '--help' || first === '-h') {
    const subject = argv[1];
    if (subject !== undefined && KNOWN_COMMANDS.has(subject)) {
      return { ok: true, command: { kind: 'help', command: subject } };
    }
    return { ok: true, command: { kind: 'help' } };
  }
  if (first === '--version' || first === '-v') {
    if (argv.length > 1) {
      return { ok: false, error: `Unexpected argument after ${first}: ${argv[1] ?? ''}` };
    }
    return { ok: true, command: { kind: 'version' } };
  }
  if (first.startsWith('-')) {
    return { ok: false, error: `Unknown option: ${first}` };
  }
  const rest = argv.slice(1);
  switch (first) {
    case 'help': {
      const subject = rest[0];
      if (rest.length > 1) {
        return { ok: false, error: `Unexpected argument for 'help': ${rest[1] ?? ''}` };
      }
      if (subject !== undefined && !KNOWN_COMMANDS.has(subject)) {
        return { ok: false, error: `Unknown subcommand: ${subject}` };
      }
      return {
        ok: true,
        command: { kind: 'help', ...(subject !== undefined ? { command: subject } : {}) },
      };
    }
    case 'check':
      return parseCheck(rest);
    case 'diff':
      return parseDiff(rest);
    case 'robots':
      return parseRobots(rest);
    case 'ads':
      return parseAds(rest);
    case 'playbook':
      return parsePlaybook(rest);
    case 'batch':
      return parseBatch(rest);
    case 'render':
      return parseRender(rest);
    case 'init':
      return parseInit(rest);
    default:
      return { ok: false, error: `Unknown subcommand: ${first}` };
  }
}
