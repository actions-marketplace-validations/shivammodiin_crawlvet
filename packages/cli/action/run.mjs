/**
 * Self-contained Node 24 GitHub Action runner for CrawlVet.
 *
 * Bundled into packages/cli/action/dist/run.mjs with zero runtime npm deps
 * required at execution time. Invokes the CrawlVet CLI in-process via runCli().
 *
 * Runs live checks at most once (saving JSON outputs), then renders portable HTML,
 * optional SARIF, Markdown summary, GitHub annotations, and optional sticky PR
 * comments locally from the saved reports — even when --fail-on exits with code 3.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from '../src/cli.ts';
import {
  buildPrCommentMarkdown,
  postStickyPrComment,
  readPrNumberFromEvent,
  sanitizeCommentId,
  stickyCommentMarker,
} from './pr-comment.mjs';
import { sanitizeOutputValue, sanitizeSummary } from './sanitize.mjs';

export {
  buildPrCommentMarkdown,
  postStickyPrComment,
  readPrNumberFromEvent,
  sanitizeCommentId,
  stickyCommentMarker,
};

function makeContext(options = {}) {
  return {
    env: options.env ?? process.env,
    fetchImpl: options.fetchImpl ?? globalThis.fetch,
    stdout: options.stdout ?? ((text) => process.stdout.write(text)),
    stderr: options.stderr ?? ((text) => process.stderr.write(text)),
  };
}

function actionInput(ctx, actionName, cvEnvName, fallback = '') {
  const exactKey = `INPUT_${actionName.replace(/ /g, '_').toUpperCase()}`;
  const underscoreKey = `INPUT_${actionName.replace(/[- ]/g, '_').toUpperCase()}`;
  for (const key of [exactKey, underscoreKey, cvEnvName]) {
    if (!key) {
      continue;
    }
    const value = ctx.env[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return fallback;
}

function envValue(ctx, name, fallback = '') {
  const value = ctx.env[name];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

function boolInput(ctx, actionName, cvEnvName, fallback) {
  const value = actionInput(ctx, actionName, cvEnvName, fallback).toLowerCase();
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

function writeOutputs(ctx, values) {
  const outputPath = ctx.env.GITHUB_OUTPUT;
  if (!outputPath) {
    return;
  }
  let text = '';
  for (const [key, value] of Object.entries(values)) {
    text += `${key}=${sanitizeOutputValue(value)}\n`;
  }
  appendFileSync(outputPath, text, 'utf8');
}

function appendSummary(ctx, markdown) {
  const summaryPath = ctx.env.GITHUB_STEP_SUMMARY;
  const sanitized = sanitizeSummary(markdown);
  if (!summaryPath || sanitized.trim() === '') {
    return;
  }
  const text = sanitized.endsWith('\n') ? sanitized : `${sanitized}\n`;
  appendFileSync(summaryPath, text, 'utf8');
}

function emitFailure(ctx, message, code = 2) {
  ctx.stderr(`crawlvet action: ${message}\n`);
  writeOutputs(ctx, {
    status: statusFromExitCode(code),
    'fail-count': '0',
    'warn-count': '0',
    'regression-count': '0',
    'report-json-path': '',
    'report-html-path': '',
    'exit-code': String(code),
    'report-path': '',
    'sarif-path': '',
    'pr-comment-url': '',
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

function readJsonFileSafe(jsonPath) {
  if (!jsonPath || !existsSync(jsonPath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(jsonPath, 'utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function readSummaryCounts(parsed, mode) {
  const counts = { failCount: '0', warnCount: '0', regressionCount: '0' };
  if (!parsed) {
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
  return counts;
}

async function invokeCli(ctx, args) {
  let stdout = '';
  const status = await runCli(args, {
    io: {
      env: { ...ctx.env, NO_COLOR: '1' },
      isTty: false,
      stdout(text) {
        stdout += text;
      },
      stderr(text) {
        ctx.stderr(text);
      },
    },
  });
  return { status, stdout };
}

async function renderSideEffects(ctx, jsonPath, htmlPath, options) {
  let writtenHtmlPath = '';
  let writtenSarifPath = '';

  ensureParent(htmlPath);
  const htmlArgs = ['render', jsonPath, '--format', 'html', '--out', htmlPath, '--no-color'];
  if (options.title !== '') {
    htmlArgs.push('--title', options.title);
  }
  if (options.notes !== '') {
    htmlArgs.push('--notes', options.notes);
  }
  const htmlResult = await invokeCli(ctx, htmlArgs);
  if (htmlResult.status === 0 && existsSync(htmlPath)) {
    writtenHtmlPath = htmlPath;
  } else {
    ctx.stderr('crawlvet action: HTML report rendering failed\n');
  }

  if (options.annotations) {
    const rendered = await invokeCli(ctx, ['render', jsonPath, '--format', 'github', '--no-color']);
    if (rendered.stdout !== '') {
      ctx.stdout(rendered.stdout);
    }
    if (rendered.status !== 0) {
      ctx.stderr('crawlvet action: github annotation rendering failed\n');
    }
  }

  if (options.sarifFile !== '') {
    ensureParent(options.sarifFile);
    const rendered = await invokeCli(ctx, [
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
      ctx.stderr('crawlvet action: SARIF rendering failed\n');
    }
  }

  if (options.summary) {
    const mdArgs = ['render', jsonPath, '--format', 'markdown', '--no-color'];
    if (options.title !== '') {
      mdArgs.push('--title', options.title);
    }
    if (options.notes !== '') {
      mdArgs.push('--notes', options.notes);
    }
    const rendered = await invokeCli(ctx, mdArgs);
    if (rendered.status === 0) {
      appendSummary(ctx, rendered.stdout);
    } else {
      ctx.stderr('crawlvet action: Markdown summary rendering failed\n');
    }
  }

  return { writtenHtmlPath, writtenSarifPath };
}

async function runCheck(ctx) {
  const target = actionInput(ctx, 'target', 'CV_TARGET');
  if (target === '') {
    return emitFailure(ctx, "Input 'target' is required when mode is 'check'.");
  }
  const profile = actionInput(ctx, 'profile', 'CV_PROFILE', 'auto');
  const profiles = ['auto', 'saas', 'publisher', 'docs', 'ci'];
  if (!profiles.includes(profile)) {
    return emitFailure(
      ctx,
      `Invalid profile '${profile}'. Expected one of: ${profiles.join(', ')}.`,
    );
  }
  const rawFailOn = actionInput(ctx, 'fail-on', 'CV_FAIL_ON', 'fail').toLowerCase();
  let failOn = 'never';
  if (rawFailOn === 'never' || rawFailOn === 'none') {
    failOn = 'never';
  } else if (rawFailOn === 'warn' || rawFailOn === 'fail') {
    failOn = rawFailOn;
  } else {
    return emitFailure(
      ctx,
      `Invalid fail-on '${rawFailOn}' for mode 'check'. Expected never, warn or fail.`,
    );
  }
  const configPath = actionInput(ctx, 'config', 'CV_CONFIG');
  const allowLocal = boolInput(ctx, 'allow-local', 'CV_ALLOW_LOCAL', 'false');
  const annotations = boolInput(ctx, 'annotations', 'CV_ANNOTATIONS', 'true');
  const summary = boolInput(ctx, 'summary', 'CV_SUMMARY', 'true');
  const contact = actionInput(ctx, 'contact', 'CV_CONTACT');
  const baseUrl = actionInput(ctx, 'base-url', 'CV_BASE_URL');
  const title = actionInput(ctx, 'title', 'CV_TITLE');
  const notes = actionInput(ctx, 'notes', 'CV_NOTES');
  const commentOnPr = boolInput(ctx, 'comment-on-pr', 'CV_COMMENT_ON_PR', 'false');
  const githubToken = actionInput(ctx, 'github-token', 'CV_GITHUB_TOKEN');
  const commentId = actionInput(ctx, 'comment-id', 'CV_COMMENT_ID', 'default');
  const sarifFile = actionInput(ctx, 'sarif-file', 'CV_SARIF_FILE');
  const jsonFileInput = actionInput(ctx, 'json-file', 'CV_JSON_FILE');
  const htmlFileInput = actionInput(ctx, 'html-file', 'CV_HTML_FILE');

  const workDir = envValue(ctx, 'RUNNER_TEMP', tmpdir());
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
  if (baseUrl !== '') {
    checkArgs.push('--base-url', baseUrl);
  }
  if (title !== '') {
    checkArgs.push('--title', title);
  }
  if (notes !== '') {
    checkArgs.push('--notes', notes);
  }

  const result = await invokeCli(ctx, checkArgs);
  const exitCode = result.status;
  let writtenHtmlPath = '';
  let writtenSarifPath = '';
  let prCommentUrl = '';
  let counts = { failCount: '0', warnCount: '0', regressionCount: '0' };

  if ((exitCode === 0 || exitCode === 3) && existsSync(reportJsonPath)) {
    const parsedReport = readJsonFileSafe(reportJsonPath);
    counts = readSummaryCounts(parsedReport, 'check');
    const rendered = await renderSideEffects(ctx, reportJsonPath, reportHtmlPath, {
      annotations,
      summary,
      sarifFile,
      title,
      notes,
    });
    writtenHtmlPath = rendered.writtenHtmlPath;
    writtenSarifPath = rendered.writtenSarifPath;

    if (commentOnPr && parsedReport !== null) {
      const commentBody = buildPrCommentMarkdown(parsedReport, 'check', {
        commentId,
        title,
        notes,
      });
      const commentResult = await postStickyPrComment(ctx, {
        token: githubToken,
        commentId,
        body: commentBody,
      });
      prCommentUrl = commentResult.url;
    }
  }

  const finalJsonPath = existsSync(reportJsonPath) ? reportJsonPath : '';
  writeOutputs(ctx, {
    status: statusFromExitCode(exitCode),
    'fail-count': counts.failCount,
    'warn-count': counts.warnCount,
    'regression-count': counts.regressionCount,
    'report-json-path': finalJsonPath,
    'report-html-path': writtenHtmlPath,
    'exit-code': String(exitCode),
    'report-path': finalJsonPath,
    'sarif-path': writtenSarifPath,
    'pr-comment-url': prCommentUrl,
  });
  return exitCode;
}

async function runDiff(ctx) {
  const baselinePath =
    actionInput(ctx, 'baseline-path', 'CV_BASELINE_PATH') ||
    actionInput(ctx, 'before', 'CV_BEFORE');
  const afterPath = actionInput(ctx, 'after', 'CV_AFTER');
  if (baselinePath === '' || afterPath === '') {
    return emitFailure(
      ctx,
      "Inputs 'baseline-path' (or 'before') and 'after' are required when mode is 'diff'.",
    );
  }
  const profile = actionInput(ctx, 'profile', 'CV_PROFILE', 'auto');
  const profiles = ['auto', 'saas', 'publisher', 'docs', 'ci'];
  if (!profiles.includes(profile)) {
    return emitFailure(
      ctx,
      `Invalid profile '${profile}'. Expected one of: ${profiles.join(', ')}.`,
    );
  }
  const rawFailOn = actionInput(ctx, 'fail-on', 'CV_FAIL_ON', 'fail').toLowerCase();
  let failOn = 'never';
  if (rawFailOn === 'regression' || rawFailOn === 'fail') {
    failOn = 'regression';
  } else if (rawFailOn === 'any-change' || rawFailOn === 'warn') {
    failOn = 'any-change';
  } else if (rawFailOn === 'never' || rawFailOn === 'none') {
    failOn = 'never';
  } else {
    return emitFailure(
      ctx,
      `Invalid fail-on '${rawFailOn}' for mode 'diff'. Expected never, regression, any-change, fail or warn.`,
    );
  }
  const label = actionInput(ctx, 'label', 'CV_LABEL').replace(/\r\n?/g, '\n');
  const configPath = actionInput(ctx, 'config', 'CV_CONFIG');
  const allowLocal = boolInput(ctx, 'allow-local', 'CV_ALLOW_LOCAL', 'false');
  const allowTargetMapping = boolInput(
    ctx,
    'allow-target-mapping',
    'CV_ALLOW_TARGET_MAPPING',
    'false',
  );
  const contact = actionInput(ctx, 'contact', 'CV_CONTACT');
  const baseUrl = actionInput(ctx, 'base-url', 'CV_BASE_URL');
  const title = actionInput(ctx, 'title', 'CV_TITLE');
  const notes = actionInput(ctx, 'notes', 'CV_NOTES');
  const annotations = boolInput(ctx, 'annotations', 'CV_ANNOTATIONS', 'true');
  const summary = boolInput(ctx, 'summary', 'CV_SUMMARY', 'true');
  const commentOnPr = boolInput(ctx, 'comment-on-pr', 'CV_COMMENT_ON_PR', 'false');
  const githubToken = actionInput(ctx, 'github-token', 'CV_GITHUB_TOKEN');
  const commentId = actionInput(ctx, 'comment-id', 'CV_COMMENT_ID', 'default');
  const jsonFileInput = actionInput(ctx, 'json-file', 'CV_JSON_FILE');
  const htmlFileInput = actionInput(ctx, 'html-file', 'CV_HTML_FILE');

  const workDir = envValue(ctx, 'RUNNER_TEMP', tmpdir());
  const diffJsonPath =
    jsonFileInput !== '' ? jsonFileInput : path.join(workDir, 'crawlvet-diff.json');
  const diffHtmlPath =
    htmlFileInput !== '' ? htmlFileInput : path.join(workDir, 'crawlvet-diff.html');
  const savedBeforePath = path.join(workDir, 'crawlvet-diff-before.json');
  const savedAfterPath = path.join(workDir, 'crawlvet-diff-after.json');
  ensureParent(diffJsonPath);
  ensureParent(savedBeforePath);

  const diffArgs = [
    'diff',
    baselinePath,
    afterPath,
    '--profile',
    profile,
    '--format',
    'json',
    '--out',
    diffJsonPath,
    '--save-before',
    savedBeforePath,
    '--save-after',
    savedAfterPath,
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
  if (allowLocal) {
    diffArgs.push('--allow-local');
  }
  if (allowTargetMapping) {
    diffArgs.push('--allow-target-mapping');
  }
  if (contact !== '') {
    diffArgs.push('--contact', contact);
  }
  if (baseUrl !== '') {
    diffArgs.push('--base-url', baseUrl);
  }
  if (title !== '') {
    diffArgs.push('--title', title);
  }
  if (notes !== '') {
    diffArgs.push('--notes', notes);
  }

  const result = await invokeCli(ctx, diffArgs);
  const exitCode = result.status;
  let writtenHtmlPath = '';
  let prCommentUrl = '';
  let counts = { failCount: '0', warnCount: '0', regressionCount: '0' };

  if ((exitCode === 0 || exitCode === 3) && existsSync(diffJsonPath)) {
    const parsedDiff = readJsonFileSafe(diffJsonPath);
    counts = readSummaryCounts(parsedDiff, 'diff');
    const htmlBefore = existsSync(savedBeforePath) ? savedBeforePath : baselinePath;
    const htmlAfter = existsSync(savedAfterPath) ? savedAfterPath : afterPath;

    // Render diff HTML from the saved before/after JSON snapshots (offline, zero duplicate
    // live requests) so full evidence, coverage-lost items, bot matrix, /llms.txt and timings
    // match direct CLI and browser /compare/ output.
    ensureParent(diffHtmlPath);
    const htmlArgs = [
      'diff',
      htmlBefore,
      htmlAfter,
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
    if (allowTargetMapping) {
      htmlArgs.push('--allow-target-mapping');
    }
    if (title !== '') {
      htmlArgs.push('--title', title);
    }
    if (notes !== '') {
      htmlArgs.push('--notes', notes);
    }
    const htmlRendered = await invokeCli(ctx, htmlArgs);
    if ((htmlRendered.status === 0 || htmlRendered.status === 3) && existsSync(diffHtmlPath)) {
      writtenHtmlPath = diffHtmlPath;
    } else {
      ctx.stderr('crawlvet action: HTML diff rendering failed\n');
    }
    if (annotations) {
      const rendered = await invokeCli(ctx, [
        'render',
        diffJsonPath,
        '--format',
        'github',
        '--no-color',
      ]);
      if (rendered.stdout !== '') {
        ctx.stdout(rendered.stdout);
      }
      if (rendered.status !== 0) {
        ctx.stderr('crawlvet action: github annotation rendering failed\n');
      }
    }
    if (summary) {
      const mdArgs = ['render', diffJsonPath, '--format', 'markdown', '--no-color'];
      if (title !== '') {
        mdArgs.push('--title', title);
      }
      if (notes !== '') {
        mdArgs.push('--notes', notes);
      }
      const rendered = await invokeCli(ctx, mdArgs);
      if (rendered.status === 0) {
        appendSummary(ctx, rendered.stdout);
      } else {
        ctx.stderr('crawlvet action: Markdown summary rendering failed\n');
      }
    }
    if (commentOnPr && parsedDiff !== null) {
      const commentBody = buildPrCommentMarkdown(parsedDiff, 'diff', {
        commentId,
        title,
        notes,
        beforeReport: readJsonFileSafe(savedBeforePath),
        afterReport: readJsonFileSafe(savedAfterPath),
      });
      const commentResult = await postStickyPrComment(ctx, {
        token: githubToken,
        commentId,
        body: commentBody,
      });
      prCommentUrl = commentResult.url;
    }
  }

  const finalJsonPath = existsSync(diffJsonPath) ? diffJsonPath : '';
  writeOutputs(ctx, {
    status: statusFromExitCode(exitCode),
    'fail-count': counts.failCount,
    'warn-count': counts.warnCount,
    'regression-count': counts.regressionCount,
    'report-json-path': finalJsonPath,
    'report-html-path': writtenHtmlPath,
    'exit-code': String(exitCode),
    'report-path': finalJsonPath,
    'sarif-path': '',
    'pr-comment-url': prCommentUrl,
  });
  return exitCode;
}

export async function runAction(options = {}) {
  const ctx = makeContext(options);
  try {
    const mode = actionInput(ctx, 'mode', 'CV_MODE', 'check').toLowerCase();
    if (mode === 'check') {
      return await runCheck(ctx);
    }
    if (mode === 'diff') {
      return await runDiff(ctx);
    }
    return emitFailure(ctx, `Invalid mode '${mode}'. Expected 'check' or 'diff'.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return emitFailure(ctx, message, 1);
  }
}

function isDirectExecution() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectExecution()) {
  process.exitCode = await runAction();
}
