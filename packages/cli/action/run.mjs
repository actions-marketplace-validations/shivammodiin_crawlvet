#!/usr/bin/env node
/**
 * Composite GitHub Action runner for CrawlVet.
 *
 * Resolves the CLI in this order:
 *   1. CRAWLVET_CLI override (optional, for local testing)
 *   2. packages/cli/dist/bin.js inside the action checkout (built local repo)
 *   3. packages/cli/src/bin.ts inside the action checkout (repo with dependencies)
 *   4. npx --yes crawlvet@1 (published package fallback)
 *
 * Runs the network check at most once (JSON output), then renders portable HTML,
 * optional SARIF, Markdown summary and GitHub annotations locally from the saved
 * report — even when --fail-on exits with code 3.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const env = process.env;

function input(name, fallback = '') {
  const value = env[name];
  return typeof value === 'string' ? value.trim() : fallback;
}

function statusFromExitCode(exitCode) {
  if (exitCode === 0) {
    return 'pass';
  }
  if (exitCode === 3) {
    return 'fail';
  }
  if (exitCode === 2) {
    return 'usage-error';
  }
  return 'error';
}

function sanitizeOutputValue(value) {
  return String(value).replace(/[\r\n]+/g, ' ');
}

function writeOutputs(values) {
  const outputPath = env.GITHUB_OUTPUT;
  if (!outputPath) {
    return;
  }
  let text = '';
  for (const [key, value] of Object.entries(values)) {
    text += `${key}=${sanitizeOutputValue(value)}\n`;
  }
  appendFileSync(outputPath, text, 'utf8');
}

function sanitizeSummary(markdown) {
  const normalized = markdown.replace(/\0/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return normalized
    .split('\n')
    .map((line) => line.replace(/^(\s*)::/, '$1\\::'))
    .join('\n');
}

function appendSummary(markdown) {
  const summaryPath = env.GITHUB_STEP_SUMMARY;
  const sanitized = sanitizeSummary(markdown);
  if (!summaryPath || sanitized.trim() === '') {
    return;
  }
  const text = sanitized.endsWith('\n') ? sanitized : `${sanitized}\n`;
  appendFileSync(summaryPath, text, 'utf8');
}

function fail(message, code = 2) {
  process.stderr.write(`crawlvet action: ${message}\n`);
  writeOutputs({
    status: statusFromExitCode(code),
    'fail-count': '0',
    'warn-count': '0',
    'regression-count': '0',
    'report-json-path': '',
    'report-html-path': '',
    'exit-code': String(code),
    'report-path': '',
    'sarif-path': '',
  });
  process.exit(code);
}

function ensureParent(filePath) {
  const parent = path.dirname(filePath);
  if (parent && parent !== '.') {
    mkdirSync(parent, { recursive: true });
  }
}

function toCountString(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? String(value) : '0';
}

function readSummaryCounts(jsonPath, mode) {
  const counts = { failCount: '0', warnCount: '0', regressionCount: '0' };
  if (!existsSync(jsonPath)) {
    return counts;
  }
  try {
    const parsed = JSON.parse(readFileSync(jsonPath, 'utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return counts;
    }
    const summary = parsed.summary;
    if (summary === null || typeof summary !== 'object' || Array.isArray(summary)) {
      return counts;
    }
    if (mode === 'check') {
      counts.failCount = toCountString(summary.fail);
      counts.warnCount = toCountString(summary.warn);
    } else if (mode === 'diff') {
      counts.regressionCount = toCountString(summary.regressions);
    }
  } catch {
    // Keep zero defaults if report JSON cannot be parsed.
  }
  return counts;
}

function resolveCli() {
  const override = input('CRAWLVET_CLI');
  if (override !== '') {
    if (existsSync(override) && /\.(?:[cm]?js|ts)$/i.test(override)) {
      return { command: process.execPath, prefix: [override], source: 'override' };
    }
    const parts = override.split(/\s+/).filter(Boolean);
    return { command: parts[0], prefix: parts.slice(1), source: 'override' };
  }
  const actionPath = input('CV_ACTION_PATH') || input('GITHUB_ACTION_PATH');
  if (actionPath !== '') {
    const dist = path.join(actionPath, 'packages', 'cli', 'dist', 'bin.js');
    if (existsSync(dist)) {
      return { command: process.execPath, prefix: [dist], source: 'local-dist' };
    }
    const src = path.join(actionPath, 'packages', 'cli', 'src', 'bin.ts');
    const installed =
      existsSync(path.join(actionPath, 'node_modules')) ||
      existsSync(path.join(actionPath, 'packages', 'cli', 'node_modules'));
    if (existsSync(src) && installed) {
      return { command: process.execPath, prefix: [src], source: 'local-src' };
    }
  }
  if (process.platform === 'win32') {
    const npxScript = path.join(
      path.dirname(process.execPath),
      'node_modules',
      'npm',
      'bin',
      'npx-cli.js',
    );
    if (existsSync(npxScript)) {
      return {
        command: process.execPath,
        prefix: [npxScript, '--yes', 'crawlvet@1'],
        source: 'npx',
      };
    }
  }
  return {
    command: 'npx',
    prefix: ['--yes', 'crawlvet@1'],
    source: 'npx',
  };
}

function runCli(cli, args) {
  const result = spawnSync(cli.command, [...cli.prefix, ...args], {
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.stderr && result.stderr.trim() !== '') {
    process.stderr.write(result.stderr);
  }
  return { status: result.status === null ? 1 : result.status, stdout: result.stdout ?? '' };
}

function boolInput(name, fallback) {
  const value = input(name, fallback).toLowerCase();
  return value === 'true' || value === '1' || value === 'yes';
}

function renderSideEffects(cli, jsonPath, htmlPath, options) {
  let writtenHtmlPath = '';
  let writtenSarifPath = '';

  ensureParent(htmlPath);
  const htmlResult = runCli(cli, ['render', jsonPath, '--format', 'html', '--out', htmlPath]);
  if (htmlResult.status === 0 && existsSync(htmlPath)) {
    writtenHtmlPath = htmlPath;
  } else {
    process.stderr.write('crawlvet action: HTML report rendering failed\n');
  }

  if (options.annotations) {
    const rendered = runCli(cli, ['render', jsonPath, '--format', 'github', '--no-color']);
    if (rendered.stdout !== '') {
      process.stdout.write(rendered.stdout);
    }
    if (rendered.status !== 0) {
      process.stderr.write('crawlvet action: github annotation rendering failed\n');
    }
  }

  if (options.sarifFile !== '') {
    ensureParent(options.sarifFile);
    const rendered = runCli(cli, [
      'render',
      jsonPath,
      '--format',
      'sarif',
      '--out',
      options.sarifFile,
    ]);
    if (rendered.status === 0 && existsSync(options.sarifFile)) {
      writtenSarifPath = options.sarifFile;
    } else {
      process.stderr.write('crawlvet action: SARIF rendering failed\n');
    }
  }

  if (options.summary) {
    const rendered = runCli(cli, ['render', jsonPath, '--format', 'markdown', '--no-color']);
    if (rendered.status === 0) {
      appendSummary(rendered.stdout);
    } else {
      process.stderr.write('crawlvet action: Markdown summary rendering failed\n');
    }
  }

  return { writtenHtmlPath, writtenSarifPath };
}

function runCheck(cli) {
  const target = input('CV_TARGET');
  if (target === '') {
    fail("Input 'target' is required when mode is 'check'.");
  }
  const profile = input('CV_PROFILE', 'auto') || 'auto';
  const profiles = ['auto', 'saas', 'publisher', 'docs', 'ci'];
  if (!profiles.includes(profile)) {
    fail(`Invalid profile '${profile}'. Expected one of: ${profiles.join(', ')}.`);
  }
  const rawFailOn = (input('CV_FAIL_ON', 'fail') || 'fail').toLowerCase();
  let failOn = 'never';
  if (rawFailOn === 'never' || rawFailOn === 'none') {
    failOn = 'never';
  } else if (rawFailOn === 'warn' || rawFailOn === 'fail') {
    failOn = rawFailOn;
  } else {
    fail(`Invalid fail-on '${rawFailOn}' for mode 'check'. Expected never, warn or fail.`);
  }
  const configPath = input('CV_CONFIG');
  const allowLocal = boolInput('CV_ALLOW_LOCAL', 'false');
  const annotations = boolInput('CV_ANNOTATIONS', 'true');
  const summary = boolInput('CV_SUMMARY', 'true');
  const contact = input('CV_CONTACT');
  const sarifFile = input('CV_SARIF_FILE');
  const jsonFileInput = input('CV_JSON_FILE');
  const htmlFileInput = input('CV_HTML_FILE');

  const workDir = input('RUNNER_TEMP') || tmpdir();
  const reportJsonPath =
    jsonFileInput !== '' ? jsonFileInput : path.join(workDir, 'crawlvet-report.json');
  const reportHtmlPath =
    htmlFileInput !== '' ? htmlFileInput : path.join(workDir, 'crawlvet-report.html');
  ensureParent(reportJsonPath);

  const checkArgs = [
    'check',
    target,
    '--format',
    'json',
    '--out',
    reportJsonPath,
    '--profile',
    profile,
    '--no-color',
  ];
  if (configPath !== '') {
    checkArgs.push('--config', configPath);
  }
  if (failOn !== 'never') {
    checkArgs.push('--fail-on', failOn);
  }
  if (allowLocal) {
    checkArgs.push('--allow-local');
  }
  if (contact !== '') {
    checkArgs.push('--contact', contact);
  }

  const result = runCli(cli, checkArgs);
  const exitCode = result.status;
  let writtenHtmlPath = '';
  let writtenSarifPath = '';
  let counts = { failCount: '0', warnCount: '0', regressionCount: '0' };

  if ((exitCode === 0 || exitCode === 3) && existsSync(reportJsonPath)) {
    counts = readSummaryCounts(reportJsonPath, 'check');
    const rendered = renderSideEffects(cli, reportJsonPath, reportHtmlPath, {
      annotations,
      summary,
      sarifFile,
    });
    writtenHtmlPath = rendered.writtenHtmlPath;
    writtenSarifPath = rendered.writtenSarifPath;
  }

  const finalJsonPath = existsSync(reportJsonPath) ? reportJsonPath : '';
  writeOutputs({
    status: statusFromExitCode(exitCode),
    'fail-count': counts.failCount,
    'warn-count': counts.warnCount,
    'regression-count': counts.regressionCount,
    'report-json-path': finalJsonPath,
    'report-html-path': writtenHtmlPath,
    'exit-code': String(exitCode),
    'report-path': finalJsonPath,
    'sarif-path': writtenSarifPath,
  });
  process.exit(exitCode);
}

function runDiff(cli) {
  const baselinePath = input('CV_BASELINE_PATH') || input('CV_BEFORE');
  const afterPath = input('CV_AFTER');
  if (baselinePath === '' || afterPath === '') {
    fail("Inputs 'baseline-path' (or 'before') and 'after' are required when mode is 'diff'.");
  }
  const rawFailOn = (input('CV_FAIL_ON', 'fail') || 'fail').toLowerCase();
  let failOn = 'never';
  if (rawFailOn === 'regression' || rawFailOn === 'fail') {
    failOn = 'regression';
  } else if (rawFailOn === 'any-change' || rawFailOn === 'warn') {
    failOn = 'any-change';
  } else if (rawFailOn === 'never' || rawFailOn === 'none') {
    failOn = 'never';
  } else {
    fail(
      `Invalid fail-on '${rawFailOn}' for mode 'diff'. Expected never, regression, any-change, fail or warn.`,
    );
  }
  const label = input('CV_LABEL');
  const configPath = input('CV_CONFIG');
  const annotations = boolInput('CV_ANNOTATIONS', 'true');
  const summary = boolInput('CV_SUMMARY', 'true');
  const jsonFileInput = input('CV_JSON_FILE');
  const htmlFileInput = input('CV_HTML_FILE');

  const workDir = input('RUNNER_TEMP') || tmpdir();
  const diffJsonPath =
    jsonFileInput !== '' ? jsonFileInput : path.join(workDir, 'crawlvet-diff.json');
  const diffHtmlPath =
    htmlFileInput !== '' ? htmlFileInput : path.join(workDir, 'crawlvet-diff.html');
  ensureParent(diffJsonPath);

  const diffArgs = [
    'diff',
    baselinePath,
    afterPath,
    '--format',
    'json',
    '--out',
    diffJsonPath,
    '--no-color',
  ];
  if (configPath !== '') {
    diffArgs.push('--config', configPath);
  }
  if (failOn !== 'never') {
    diffArgs.push('--fail-on', failOn);
  }
  if (label !== '') {
    diffArgs.push('--label', label);
  }

  const result = runCli(cli, diffArgs);
  const exitCode = result.status;
  let writtenHtmlPath = '';
  let counts = { failCount: '0', warnCount: '0', regressionCount: '0' };

  if ((exitCode === 0 || exitCode === 3) && existsSync(diffJsonPath)) {
    counts = readSummaryCounts(diffJsonPath, 'diff');
    // Render diff HTML directly from before/after JSON (offline) so full evidence, coverage-lost
    // items, bot matrix, /llms.txt and timings match direct CLI and browser /compare/ output.
    ensureParent(diffHtmlPath);
    const htmlArgs = [
      'diff',
      baselinePath,
      afterPath,
      '--format',
      'html',
      '--out',
      diffHtmlPath,
      '--no-color',
    ];
    if (configPath !== '') {
      htmlArgs.push('--config', configPath);
    }
    if (label !== '') {
      htmlArgs.push('--label', label);
    }
    const htmlRendered = runCli(cli, htmlArgs);
    if ((htmlRendered.status === 0 || htmlRendered.status === 3) && existsSync(diffHtmlPath)) {
      writtenHtmlPath = diffHtmlPath;
    } else {
      process.stderr.write('crawlvet action: HTML diff rendering failed\n');
    }
    if (annotations) {
      const rendered = runCli(cli, ['render', diffJsonPath, '--format', 'github', '--no-color']);
      if (rendered.stdout !== '') {
        process.stdout.write(rendered.stdout);
      }
      if (rendered.status !== 0) {
        process.stderr.write('crawlvet action: github annotation rendering failed\n');
      }
    }
    if (summary) {
      const rendered = runCli(cli, ['render', diffJsonPath, '--format', 'markdown', '--no-color']);
      if (rendered.status === 0) {
        appendSummary(rendered.stdout);
      } else {
        process.stderr.write('crawlvet action: Markdown summary rendering failed\n');
      }
    }
  }

  const finalJsonPath = existsSync(diffJsonPath) ? diffJsonPath : '';
  writeOutputs({
    status: statusFromExitCode(exitCode),
    'fail-count': counts.failCount,
    'warn-count': counts.warnCount,
    'regression-count': counts.regressionCount,
    'report-json-path': finalJsonPath,
    'report-html-path': writtenHtmlPath,
    'exit-code': String(exitCode),
    'report-path': finalJsonPath,
    'sarif-path': '',
  });
  process.exit(exitCode);
}

const cli = resolveCli();
const mode = (input('CV_MODE', 'check') || 'check').toLowerCase();
if (mode === 'check') {
  runCheck(cli);
} else if (mode === 'diff') {
  runDiff(cli);
} else {
  fail(`Invalid mode '${mode}'. Expected 'check' or 'diff'.`);
}
