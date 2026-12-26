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
 * Runs the network check exactly once (JSON output), then renders SARIF,
 * Markdown summary and GitHub annotations locally from the saved report.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const env = process.env;

function input(name, fallback = '') {
  const value = env[name];
  return typeof value === 'string' ? value.trim() : fallback;
}

function fail(message, code = 2) {
  process.stderr.write(`crawlvet action: ${message}\n`);
  process.exit(code);
}

function writeOutputs(values) {
  const outputPath = env.GITHUB_OUTPUT;
  if (!outputPath) {
    return;
  }
  let text = '';
  for (const [key, value] of Object.entries(values)) {
    text += `${key}=${value}\n`;
  }
  appendFileSync(outputPath, text, 'utf8');
}

function appendSummary(markdown) {
  const summaryPath = env.GITHUB_STEP_SUMMARY;
  if (!summaryPath || markdown.trim() === '') {
    return;
  }
  const text = markdown.endsWith('\n') ? markdown : `${markdown}\n`;
  appendFileSync(summaryPath, text, 'utf8');
}

function ensureParent(filePath) {
  const parent = path.dirname(filePath);
  if (parent && parent !== '.') {
    mkdirSync(parent, { recursive: true });
  }
}

function resolveCli() {
  const override = input('CRAWLVET_CLI');
  if (override !== '') {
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
  return {
    command: process.platform === 'win32' ? 'npx.cmd' : 'npx',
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
  const failOn = (input('CV_FAIL_ON', 'fail') || 'fail').toLowerCase();
  if (!['none', 'warn', 'fail'].includes(failOn)) {
    fail(`Invalid fail-on '${failOn}' for mode 'check'. Expected none, warn or fail.`);
  }
  const allowLocal = boolInput('CV_ALLOW_LOCAL', 'false');
  const annotations = boolInput('CV_ANNOTATIONS', 'true');
  const summary = boolInput('CV_SUMMARY', 'true');
  const contact = input('CV_CONTACT');
  const sarifFile = input('CV_SARIF_FILE');
  const jsonFileInput = input('CV_JSON_FILE');

  const workDir = input('RUNNER_TEMP') || tmpdir();
  const reportPath =
    jsonFileInput !== '' ? jsonFileInput : path.join(workDir, 'crawlvet-report.json');
  ensureParent(reportPath);

  const checkArgs = [
    'check',
    target,
    '--format',
    'json',
    '--out',
    reportPath,
    '--profile',
    profile,
    '--no-color',
  ];
  if (failOn !== 'none') {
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
  let sarifPath = '';

  if ((exitCode === 0 || exitCode === 3) && existsSync(reportPath)) {
    if (annotations) {
      const rendered = runCli(cli, ['render', reportPath, '--format', 'github', '--no-color']);
      if (rendered.stdout !== '') {
        process.stdout.write(rendered.stdout);
      }
      if (rendered.status !== 0) {
        process.stderr.write('crawlvet action: github annotation rendering failed\n');
      }
    }
    if (sarifFile !== '') {
      ensureParent(sarifFile);
      const rendered = runCli(cli, ['render', reportPath, '--format', 'sarif', '--out', sarifFile]);
      if (rendered.status === 0 && existsSync(sarifFile)) {
        sarifPath = sarifFile;
      } else {
        process.stderr.write('crawlvet action: SARIF rendering failed\n');
      }
    }
    if (summary) {
      const rendered = runCli(cli, ['render', reportPath, '--format', 'markdown', '--no-color']);
      if (rendered.status === 0) {
        appendSummary(rendered.stdout);
      } else {
        process.stderr.write('crawlvet action: Markdown summary rendering failed\n');
      }
    }
  }

  writeOutputs({
    'exit-code': exitCode,
    'report-path': existsSync(reportPath) ? reportPath : '',
    'sarif-path': sarifPath,
  });
  process.exit(exitCode);
}

function runDiff(cli) {
  const before = input('CV_BEFORE');
  const after = input('CV_AFTER');
  if (before === '' || after === '') {
    fail("Inputs 'before' and 'after' are required when mode is 'diff'.");
  }
  const rawFailOn = (input('CV_FAIL_ON', 'fail') || 'fail').toLowerCase();
  let failOn = 'none';
  if (rawFailOn === 'regression' || rawFailOn === 'fail') {
    failOn = 'regression';
  } else if (rawFailOn === 'any-change' || rawFailOn === 'warn') {
    failOn = 'any-change';
  } else if (rawFailOn === 'none') {
    failOn = 'none';
  } else {
    fail(
      `Invalid fail-on '${rawFailOn}' for mode 'diff'. Expected regression, any-change or none.`,
    );
  }
  const label = input('CV_LABEL');
  const annotations = boolInput('CV_ANNOTATIONS', 'true');
  const summary = boolInput('CV_SUMMARY', 'true');
  const jsonFileInput = input('CV_JSON_FILE');

  const workDir = input('RUNNER_TEMP') || tmpdir();
  const diffPath = jsonFileInput !== '' ? jsonFileInput : path.join(workDir, 'crawlvet-diff.json');
  ensureParent(diffPath);

  const diffArgs = ['diff', before, after, '--format', 'json', '--out', diffPath, '--no-color'];
  if (failOn !== 'none') {
    diffArgs.push('--fail-on', failOn);
  }
  if (label !== '') {
    diffArgs.push('--label', label);
  }

  const result = runCli(cli, diffArgs);
  const exitCode = result.status;

  if ((exitCode === 0 || exitCode === 3) && existsSync(diffPath)) {
    if (annotations) {
      const rendered = runCli(cli, ['render', diffPath, '--format', 'github', '--no-color']);
      if (rendered.stdout !== '') {
        process.stdout.write(rendered.stdout);
      }
      if (rendered.status !== 0) {
        process.stderr.write('crawlvet action: github annotation rendering failed\n');
      }
    }
    if (summary) {
      const rendered = runCli(cli, ['render', diffPath, '--format', 'markdown', '--no-color']);
      if (rendered.status === 0) {
        appendSummary(rendered.stdout);
      } else {
        process.stderr.write('crawlvet action: Markdown summary rendering failed\n');
      }
    }
  }

  writeOutputs({
    'exit-code': exitCode,
    'report-path': existsSync(diffPath) ? diffPath : '',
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
