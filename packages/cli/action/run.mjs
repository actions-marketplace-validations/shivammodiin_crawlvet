/**
 * Self-contained Node 24 GitHub Action runner for CrawlVet.
 *
 * Bundled into packages/cli/action/dist/run.mjs with zero runtime npm deps
 * required at execution time. Invokes the CrawlVet CLI in-process via runCli().
 *
 * Runs the network check at most once (JSON output), then renders portable HTML,
 * optional SARIF, Markdown summary and GitHub annotations locally from the saved
 * report — even when --fail-on exits with code 3.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCli } from '../src/cli.ts';

const env = process.env;

function actionInput(actionName, cvEnvName, fallback = '') {
  const exactKey = `INPUT_${actionName.replace(/ /g, '_').toUpperCase()}`;
  const underscoreKey = `INPUT_${actionName.replace(/[- ]/g, '_').toUpperCase()}`;
  for (const key of [exactKey, underscoreKey, cvEnvName]) {
    if (!key) {
      continue;
    }
    const value = env[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return fallback;
}

function envValue(name, fallback = '') {
  const value = env[name];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

function boolInput(actionName, cvEnvName, fallback) {
  const value = actionInput(actionName, cvEnvName, fallback).toLowerCase();
  return value === 'true' || value === '1' || value === 'yes';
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

function emitFailure(message, code = 2) {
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
  return code;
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

async function invokeCli(args) {
  let stdout = '';
  const status = await runCli(args, {
    io: {
      env: { ...env, NO_COLOR: '1' },
      isTty: false,
      stdout(text) {
        stdout += text;
      },
      stderr(text) {
        process.stderr.write(text);
      },
    },
  });
  return { status, stdout };
}

async function renderSideEffects(jsonPath, htmlPath, options) {
  let writtenHtmlPath = '';
  let writtenSarifPath = '';

  ensureParent(htmlPath);
  const htmlResult = await invokeCli([
    'render',
    jsonPath,
    '--format',
    'html',
    '--out',
    htmlPath,
    '--no-color',
  ]);
  if (htmlResult.status === 0 && existsSync(htmlPath)) {
    writtenHtmlPath = htmlPath;
  } else {
    process.stderr.write('crawlvet action: HTML report rendering failed\n');
  }

  if (options.annotations) {
    const rendered = await invokeCli(['render', jsonPath, '--format', 'github', '--no-color']);
    if (rendered.stdout !== '') {
      process.stdout.write(rendered.stdout);
    }
    if (rendered.status !== 0) {
      process.stderr.write('crawlvet action: github annotation rendering failed\n');
    }
  }

  if (options.sarifFile !== '') {
    ensureParent(options.sarifFile);
    const rendered = await invokeCli([
      'render',
      jsonPath,
      '--format',
      'sarif',
      '--out',
      options.sarifFile,
      '--no-color',
    ]);
    if (rendered.status === 0 && existsSync(options.sarifFile)) {
      writtenSarifPath = options.sarifFile;
    } else {
      process.stderr.write('crawlvet action: SARIF rendering failed\n');
    }
  }

  if (options.summary) {
    const rendered = await invokeCli(['render', jsonPath, '--format', 'markdown', '--no-color']);
    if (rendered.status === 0) {
      appendSummary(rendered.stdout);
    } else {
      process.stderr.write('crawlvet action: Markdown summary rendering failed\n');
    }
  }

  return { writtenHtmlPath, writtenSarifPath };
}

async function runCheck() {
  const target = actionInput('target', 'CV_TARGET');
  if (target === '') {
    return emitFailure("Input 'target' is required when mode is 'check'.");
  }
  const profile = actionInput('profile', 'CV_PROFILE', 'auto');
  const profiles = ['auto', 'saas', 'publisher', 'docs', 'ci'];
  if (!profiles.includes(profile)) {
    return emitFailure(`Invalid profile '${profile}'. Expected one of: ${profiles.join(', ')}.`);
  }
  const rawFailOn = actionInput('fail-on', 'CV_FAIL_ON', 'fail').toLowerCase();
  let failOn = 'never';
  if (rawFailOn === 'never' || rawFailOn === 'none') {
    failOn = 'never';
  } else if (rawFailOn === 'warn' || rawFailOn === 'fail') {
    failOn = rawFailOn;
  } else {
    return emitFailure(
      `Invalid fail-on '${rawFailOn}' for mode 'check'. Expected never, warn or fail.`,
    );
  }
  const configPath = actionInput('config', 'CV_CONFIG');
  const allowLocal = boolInput('allow-local', 'CV_ALLOW_LOCAL', 'false');
  const annotations = boolInput('annotations', 'CV_ANNOTATIONS', 'true');
  const summary = boolInput('summary', 'CV_SUMMARY', 'true');
  const contact = actionInput('contact', 'CV_CONTACT');
  const sarifFile = actionInput('sarif-file', 'CV_SARIF_FILE');
  const jsonFileInput = actionInput('json-file', 'CV_JSON_FILE');
  const htmlFileInput = actionInput('html-file', 'CV_HTML_FILE');

  const workDir = envValue('RUNNER_TEMP', tmpdir());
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
    '--fail-on',
    failOn,
    '--no-color',
  ];
  if (configPath !== '') {
    checkArgs.push('--config', configPath);
  }
  if (allowLocal) {
    checkArgs.push('--allow-local');
  }
  if (contact !== '') {
    checkArgs.push('--contact', contact);
  }

  const result = await invokeCli(checkArgs);
  const exitCode = result.status;
  let writtenHtmlPath = '';
  let writtenSarifPath = '';
  let counts = { failCount: '0', warnCount: '0', regressionCount: '0' };

  if ((exitCode === 0 || exitCode === 3) && existsSync(reportJsonPath)) {
    counts = readSummaryCounts(reportJsonPath, 'check');
    const rendered = await renderSideEffects(reportJsonPath, reportHtmlPath, {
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
  return exitCode;
}

async function runDiff() {
  const baselinePath =
    actionInput('baseline-path', 'CV_BASELINE_PATH') || actionInput('before', 'CV_BEFORE');
  const afterPath = actionInput('after', 'CV_AFTER');
  if (baselinePath === '' || afterPath === '') {
    return emitFailure(
      "Inputs 'baseline-path' (or 'before') and 'after' are required when mode is 'diff'.",
    );
  }
  const rawFailOn = actionInput('fail-on', 'CV_FAIL_ON', 'fail').toLowerCase();
  let failOn = 'never';
  if (rawFailOn === 'regression' || rawFailOn === 'fail') {
    failOn = 'regression';
  } else if (rawFailOn === 'any-change' || rawFailOn === 'warn') {
    failOn = 'any-change';
  } else if (rawFailOn === 'never' || rawFailOn === 'none') {
    failOn = 'never';
  } else {
    return emitFailure(
      `Invalid fail-on '${rawFailOn}' for mode 'diff'. Expected never, regression, any-change, fail or warn.`,
    );
  }
  const label = actionInput('label', 'CV_LABEL');
  const configPath = actionInput('config', 'CV_CONFIG');
  const annotations = boolInput('annotations', 'CV_ANNOTATIONS', 'true');
  const summary = boolInput('summary', 'CV_SUMMARY', 'true');
  const jsonFileInput = actionInput('json-file', 'CV_JSON_FILE');
  const htmlFileInput = actionInput('html-file', 'CV_HTML_FILE');

  const workDir = envValue('RUNNER_TEMP', tmpdir());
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
    '--fail-on',
    failOn,
    '--no-color',
  ];
  if (configPath !== '') {
    diffArgs.push('--config', configPath);
  }
  if (label !== '') {
    diffArgs.push('--label', label);
  }

  const result = await invokeCli(diffArgs);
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
    const htmlRendered = await invokeCli(htmlArgs);
    if ((htmlRendered.status === 0 || htmlRendered.status === 3) && existsSync(diffHtmlPath)) {
      writtenHtmlPath = diffHtmlPath;
    } else {
      process.stderr.write('crawlvet action: HTML diff rendering failed\n');
    }
    if (annotations) {
      const rendered = await invokeCli([
        'render',
        diffJsonPath,
        '--format',
        'github',
        '--no-color',
      ]);
      if (rendered.stdout !== '') {
        process.stdout.write(rendered.stdout);
      }
      if (rendered.status !== 0) {
        process.stderr.write('crawlvet action: github annotation rendering failed\n');
      }
    }
    if (summary) {
      const rendered = await invokeCli([
        'render',
        diffJsonPath,
        '--format',
        'markdown',
        '--no-color',
      ]);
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
  return exitCode;
}

async function main() {
  const mode = actionInput('mode', 'CV_MODE', 'check').toLowerCase();
  if (mode === 'check') {
    return runCheck();
  }
  if (mode === 'diff') {
    return runDiff();
  }
  return emitFailure(`Invalid mode '${mode}'. Expected 'check' or 'diff'.`);
}

let exitCode = 1;
try {
  exitCode = await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  exitCode = emitFailure(message, 1);
}
process.exitCode = exitCode;
