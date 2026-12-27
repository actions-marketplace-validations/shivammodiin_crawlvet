/**
 * Zero-dependency sticky PR comment builder and GitHub REST client for CrawlVet Action.
 *
 * Uses Node 24 native `fetch`, sanitizes all untrusted content through `sanitizeSummary()`,
 * and degrades gracefully on fork PRs (HTTP 401/403) and non-PR workflow events.
 */
import { existsSync, readFileSync } from 'node:fs';
import { sanitizeOutputValue, sanitizeSummary } from './sanitize.mjs';

const PLAYBOOK_BASE_URL = 'https://github.com/shivammodiin/crawlvet/blob/main/docs/checks.md';
const VALID_REPO_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const VALID_CHECK_KEY = /^[a-z0-9-]+$/;

function envValue(env, name, fallback = '') {
  const value = env?.[name];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

export function sanitizeCommentId(raw) {
  const cleaned = String(raw ?? '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 64);
  return cleaned === '' ? 'default' : cleaned;
}

export function stickyCommentMarker(commentId) {
  return `<!-- crawlvet:sticky-comment:${sanitizeCommentId(commentId)} -->`;
}

export function readPrNumberFromEvent(eventPath) {
  if (!eventPath || !existsSync(eventPath)) {
    return null;
  }
  try {
    const payload = JSON.parse(readFileSync(eventPath, 'utf8'));
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }
    const prNum = payload.pull_request?.number;
    if (typeof prNum === 'number' && Number.isInteger(prNum) && prNum > 0) {
      return prNum;
    }
    if (payload.issue && typeof payload.issue === 'object' && payload.issue.pull_request) {
      const issueNum = payload.issue.number;
      if (typeof issueNum === 'number' && Number.isInteger(issueNum) && issueNum > 0) {
        return issueNum;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function singleLineText(value, maxLength = 240) {
  const text = String(value ?? '')
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLength - 1))}\u2026`;
}

function escapeCommentCell(value, maxLength = 240) {
  return singleLineText(value, maxLength).replace(/\|/g, '\\|');
}

function playbookCellForKey(key) {
  const normalized = String(key ?? '').trim();
  if (!VALID_CHECK_KEY.test(normalized)) {
    return '-';
  }
  return `[Playbook](${PLAYBOOK_BASE_URL}#${normalized})`;
}

function formatBotBool(value) {
  if (value === true) {
    return 'allow';
  }
  if (value === false) {
    return 'block';
  }
  return 'unknown';
}

function formatLlmsLine(llms) {
  if (!llms || typeof llms !== 'object' || typeof llms.status !== 'string') {
    return '_No `/llms.txt` classification in this report._';
  }
  const extras = [];
  if (typeof llms.title === 'string' && llms.title.trim() !== '') {
    extras.push(`"${singleLineText(llms.title, 100)}"`);
  }
  if (typeof llms.linkCount === 'number' && Number.isFinite(llms.linkCount)) {
    extras.push(`${llms.linkCount} links`);
  }
  const suffix = extras.length > 0 ? ` \u2014 ${extras.join(', ')}` : '';
  return `Status: \`${singleLineText(llms.status, 60)}\`${suffix}`;
}

export function buildPrCommentMarkdown(parsed, mode, options = {}) {
  const marker = stickyCommentMarker(options.commentId ?? 'default');
  const title = typeof options.title === 'string' ? singleLineText(options.title, 160) : '';
  const notes = typeof options.notes === 'string' ? singleLineText(options.notes, 600) : '';
  const lines = [marker];

  if (mode === 'check') {
    const target = typeof parsed?.target === 'string' ? parsed.target : '(unknown target)';
    const summary = parsed?.summary ?? {};
    const results = Array.isArray(parsed?.results) ? parsed.results : [];
    const fail = Number(summary.fail ?? 0);
    const warn = Number(summary.warn ?? 0);
    const unknown = Number(summary.unknown ?? 0);
    const observed = Number(summary.observed ?? 0);
    const total = Number(summary.total ?? results.length);

    lines.push(`# CrawlVet Report \u2014 ${singleLineText(target, 200)}`);
    lines.push('');
    if (title !== '') {
      lines.push(`**Title:** ${title}`);
    }
    if (notes !== '') {
      lines.push(`**Notes:** ${notes}`);
    }
    if (title !== '' || notes !== '') {
      lines.push('');
    }

    if (fail > 0) {
      lines.push(
        `**Verdict:** FAIL \u2014 ${fail} FAIL, ${warn} WARN, ${unknown} UNKNOWN (observed ${observed}/${total})`,
      );
    } else if (warn > 0) {
      lines.push(
        `**Verdict:** WARN \u2014 0 FAIL, ${warn} WARN, ${unknown} UNKNOWN (observed ${observed}/${total})`,
      );
    } else if (unknown > 0) {
      lines.push(
        `**Verdict:** INCOMPLETE EVIDENCE \u2014 0 FAIL, 0 WARN, ${unknown} UNKNOWN (\`UNKNOWN\` is never \`PASS\`)`,
      );
    } else {
      lines.push(`**Verdict:** PASS \u2014 ${observed}/${total} observed checks passed`);
    }
    lines.push('');

    const attention = results
      .filter((r) => r && (r.status === 'FAIL' || r.status === 'WARN'))
      .slice()
      .sort((a, b) => {
        if (a.status !== b.status) {
          return a.status === 'FAIL' ? -1 : 1;
        }
        return Number(a.id ?? 0) - Number(b.id ?? 0);
      });

    if (attention.length > 0) {
      lines.push('## Active FAIL & WARN checks');
      lines.push('');
      lines.push('| # | Check | Status | Evidence | Playbook |');
      lines.push('| --- | --- | --- | --- | --- |');
      for (const item of attention) {
        const key = String(item.key ?? `check-${item.id ?? ''}`);
        const ev = Array.isArray(item.evidence)
          ? escapeCommentCell(item.evidence.join('; '))
          : escapeCommentCell(item.evidence ?? '');
        lines.push(
          `| ${item.id} | \`${key}\` ${escapeCommentCell(item.title ?? '', 120)} | **${item.status}** | ${ev} | ${playbookCellForKey(key)} |`,
        );
      }
      lines.push('');
    }

    const unknowns = results.filter((r) => r && r.status === 'UNKNOWN');
    if (unknowns.length > 0) {
      lines.push('## Coverage warning (UNKNOWN is never PASS)');
      lines.push('');
      lines.push(
        `${unknowns.length} check(s) returned UNKNOWN and could not be verified. UNKNOWN is never treated as PASS:`,
      );
      lines.push('');
      for (const item of unknowns.slice(0, 20)) {
        const key = String(item.key ?? `check-${item.id ?? ''}`);
        const reason = item.unknownReason ? ` (${singleLineText(item.unknownReason, 40)})` : '';
        const ev = Array.isArray(item.evidence)
          ? singleLineText(item.evidence.join('; '), 180)
          : singleLineText(item.evidence ?? '', 180);
        lines.push(`- #${item.id} \`${key}\`${reason}: ${ev}`);
      }
      lines.push('');
    }

    const bots = Array.isArray(parsed?.robots?.bots) ? parsed.robots.bots : [];
    lines.push('<details>');
    lines.push('<summary>10-bot AI access & /llms.txt</summary>');
    lines.push('');
    if (bots.length > 0) {
      lines.push('| Group | Bot | robots.txt |');
      lines.push('| --- | --- | --- |');
      for (const bot of bots) {
        lines.push(
          `| ${escapeCommentCell(bot.group ?? 'other', 40)} | ${escapeCommentCell(bot.bot ?? '', 60)} | ${formatBotBool(bot.allowedHome)} |`,
        );
      }
    } else {
      lines.push('_Bot matrix unavailable._');
    }
    lines.push('');
    lines.push('### /llms.txt');
    lines.push('');
    lines.push(formatLlmsLine(parsed?.llmsTxt));
    lines.push('');
    lines.push('</details>');

    return sanitizeSummary(lines.join('\n'));
  }

  const label = typeof parsed?.label === 'string' && parsed.label.trim() !== '' ? parsed.label : '';
  const domain = typeof parsed?.domain === 'string' ? parsed.domain : '';
  const comparable = parsed?.comparable !== false;
  const reason = typeof parsed?.reason === 'string' ? parsed.reason : 'UNKNOWN';
  const summary = parsed?.summary ?? {};
  const regressions = Number(summary.regressions ?? 0);
  const improvements = Number(summary.improvements ?? 0);
  const coverageLost = Number(summary.coverageLost ?? 0);
  const coverageGained = Number(summary.coverageGained ?? 0);
  const unchanged = Number(summary.unchanged ?? 0);
  const changes = Array.isArray(parsed?.changes) ? parsed.changes : [];
  const botChanges = Array.isArray(parsed?.botChanges) ? parsed.botChanges : [];

  lines.push(
    label !== '' ? `# CrawlVet Diff \u2014 ${singleLineText(label, 160)}` : '# CrawlVet Diff',
  );
  lines.push('');
  if (title !== '') {
    lines.push(`**Title:** ${title}`);
  }
  if (notes !== '') {
    lines.push(`**Notes:** ${notes}`);
  }
  if (title !== '' || notes !== '') {
    lines.push('');
  }
  if (domain !== '') {
    lines.push(`Domain: \`${singleLineText(domain, 160)}\``);
    lines.push('');
  }

  if (!comparable) {
    lines.push(`**Not comparable:** ${singleLineText(reason, 120)}`);
    lines.push(`**Verdict:** NOT COMPARABLE (${singleLineText(reason, 120)})`);
  } else if (regressions > 0 || coverageLost > 0) {
    lines.push(
      `**Verdict:** REGRESSION \u2014 ${regressions} regression(s), ${coverageLost} coverage lost, ${improvements} improvement(s)`,
    );
  } else if (improvements > 0 || coverageGained > 0) {
    lines.push(
      `**Verdict:** IMPROVED \u2014 0 regressions, ${improvements} improvement(s), ${coverageGained} coverage gained`,
    );
  } else {
    lines.push(`**Verdict:** NO CHANGE \u2014 0 regressions, ${unchanged} unchanged`);
  }
  lines.push('');

  const problematicChanges = changes
    .filter(
      (c) =>
        c &&
        (c.classification === 'REGRESSION' ||
          c.classification === 'COVERAGE_LOST' ||
          c.classification === 'NOT_COMPARABLE'),
    )
    .slice()
    .sort((a, b) => {
      const rank = (cls) => (cls === 'REGRESSION' ? 0 : cls === 'COVERAGE_LOST' ? 1 : 2);
      const diffRank = rank(a.classification) - rank(b.classification);
      return diffRank !== 0 ? diffRank : Number(a.checkId ?? 0) - Number(b.checkId ?? 0);
    });

  if (problematicChanges.length > 0) {
    lines.push('## Regressions & Coverage Loss');
    lines.push('');
    lines.push('| # | Check | Change | Transition | Detail | Playbook |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const item of problematicChanges) {
      const key = String(item.key ?? `check-${item.checkId ?? ''}`);
      const transition = `${singleLineText(item.from ?? '?', 24)} \u2192 ${singleLineText(item.to ?? '?', 24)}`;
      lines.push(
        `| ${item.checkId} | \`${key}\` ${escapeCommentCell(item.title ?? '', 120)} | **${item.classification}** | ${transition} | ${escapeCommentCell(item.reason ?? '', 200)} | ${playbookCellForKey(key)} |`,
      );
    }
    lines.push('');
  }

  const afterResults = Array.isArray(options.afterReport?.results)
    ? options.afterReport.results
    : [];
  const activeIssues = afterResults
    .filter((r) => r && (r.status === 'FAIL' || r.status === 'WARN'))
    .slice()
    .sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === 'FAIL' ? -1 : 1;
      }
      return Number(a.id ?? 0) - Number(b.id ?? 0);
    });
  if (activeIssues.length > 0 && problematicChanges.length === 0) {
    lines.push('## Active FAIL & WARN checks (after)');
    lines.push('');
    lines.push('| # | Check | Status | Evidence | Playbook |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const item of activeIssues) {
      const key = String(item.key ?? `check-${item.id ?? ''}`);
      const ev = Array.isArray(item.evidence)
        ? escapeCommentCell(item.evidence.join('; '))
        : escapeCommentCell(item.evidence ?? '');
      lines.push(
        `| ${item.id} | \`${key}\` ${escapeCommentCell(item.title ?? '', 120)} | **${item.status}** | ${ev} | ${playbookCellForKey(key)} |`,
      );
    }
    lines.push('');
  }

  const lostItems = changes.filter((c) => c && c.classification === 'COVERAGE_LOST');
  const afterUnknowns = afterResults.filter((r) => r && r.status === 'UNKNOWN');
  if (lostItems.length > 0 || afterUnknowns.length > 0) {
    lines.push('## Coverage warning (COVERAGE_LOST is never a recovery; UNKNOWN is never PASS)');
    lines.push('');
    if (lostItems.length > 0) {
      for (const item of lostItems.slice(0, 20)) {
        const key = String(item.key ?? `check-${item.checkId ?? ''}`);
        lines.push(
          `- #${item.checkId} \`${key}\`: ${singleLineText(item.from ?? '?', 24)} \u2192 ${singleLineText(item.to ?? '?', 24)} (${singleLineText(item.reason ?? 'coverage lost', 180)})`,
        );
      }
    } else {
      lines.push(
        `${afterUnknowns.length} check(s) in the candidate report returned UNKNOWN and could not be verified.`,
      );
    }
    lines.push('');
  }

  lines.push('<details>');
  lines.push('<summary>10-bot AI changes & /llms.txt</summary>');
  lines.push('');
  if (botChanges.length > 0) {
    lines.push('| Bot | Change | Before | After |');
    lines.push('| --- | --- | --- | --- |');
    for (const change of botChanges) {
      lines.push(
        `| ${escapeCommentCell(change.bot ?? '', 60)} | ${escapeCommentCell(change.classification ?? '', 40)} | ${formatBotBool(change.from)} | ${formatBotBool(change.to)} |`,
      );
    }
  } else {
    lines.push('No 10-bot robots.txt changes observed.');
  }
  lines.push('');
  lines.push('### /llms.txt');
  lines.push('');
  const beforeLlms = options.beforeReport?.llmsTxt;
  const afterLlms = options.afterReport?.llmsTxt;
  if (
    beforeLlms &&
    afterLlms &&
    typeof beforeLlms.status === 'string' &&
    typeof afterLlms.status === 'string'
  ) {
    lines.push(
      `Before: \`${singleLineText(beforeLlms.status, 60)}\` \u2192 After: \`${singleLineText(afterLlms.status, 60)}\``,
    );
  } else if (afterLlms) {
    lines.push(formatLlmsLine(afterLlms));
  } else {
    lines.push('_No `/llms.txt` details available in this diff._');
  }
  lines.push('');
  lines.push('</details>');

  return sanitizeSummary(lines.join('\n'));
}

export async function postStickyPrComment(ctx, options) {
  const env = ctx.env ?? process.env;
  const stdout = ctx.stdout ?? ((text) => process.stdout.write(text));
  const fetchImpl = ctx.fetchImpl ?? globalThis.fetch;

  const eventPath = envValue(env, 'GITHUB_EVENT_PATH');
  const prNumber = readPrNumberFromEvent(eventPath);
  if (prNumber === null) {
    stdout('::notice::CrawlVet PR comment skipped: workflow event is not a pull request.\n');
    return { url: '', skipped: true };
  }
  const repo = envValue(env, 'GITHUB_REPOSITORY');
  if (!VALID_REPO_SLUG.test(repo)) {
    stdout('::notice::CrawlVet PR comment skipped: GITHUB_REPOSITORY is missing or invalid.\n');
    return { url: '', skipped: true };
  }
  const token = String(options.token ?? '').trim();
  if (token === '') {
    stdout('::notice::CrawlVet PR comment skipped: github-token is empty.\n');
    return { url: '', skipped: true };
  }
  if (typeof fetchImpl !== 'function') {
    stdout('::warning::CrawlVet PR comment skipped: fetch is unavailable.\n');
    return { url: '', skipped: true };
  }

  const apiBase = envValue(env, 'GITHUB_API_URL', 'https://api.github.com').replace(/\/+$/, '');
  const marker = stickyCommentMarker(options.commentId);
  const body = sanitizeSummary(options.body);
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'crawlvet-action/1.0',
  };

  try {
    const listUrl = `${apiBase}/repos/${repo}/issues/${prNumber}/comments?per_page=100`;
    const listRes = await fetchImpl(listUrl, { method: 'GET', headers });
    if (listRes.status === 401 || listRes.status === 403) {
      stdout(
        `::notice::CrawlVet could not post PR comment (HTTP ${listRes.status} \u2014 expected on fork PRs without pull-requests: write). Job summary still written.\n`,
      );
      return { url: '', skipped: true };
    }
    if (!listRes.ok) {
      stdout(
        `::warning::CrawlVet could not list PR comments (HTTP ${listRes.status}). Job summary still written.\n`,
      );
      return { url: '', skipped: true };
    }

    const existingComments = await listRes.json();
    const existing = Array.isArray(existingComments)
      ? existingComments.find(
          (item) =>
            item &&
            typeof item === 'object' &&
            typeof item.body === 'string' &&
            item.body.includes(marker) &&
            (typeof item.id === 'number' || typeof item.id === 'string'),
        )
      : undefined;

    const writeUrl = existing
      ? `${apiBase}/repos/${repo}/issues/comments/${existing.id}`
      : `${apiBase}/repos/${repo}/issues/${prNumber}/comments`;
    const method = existing ? 'PATCH' : 'POST';
    const writeRes = await fetchImpl(writeUrl, {
      method,
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    });

    if (writeRes.status === 401 || writeRes.status === 403) {
      stdout(
        `::notice::CrawlVet could not post PR comment (HTTP ${writeRes.status} \u2014 expected on fork PRs without pull-requests: write). Job summary still written.\n`,
      );
      return { url: '', skipped: true };
    }
    if (!writeRes.ok) {
      stdout(
        `::warning::CrawlVet could not post PR comment (HTTP ${writeRes.status}). Job summary still written.\n`,
      );
      return { url: '', skipped: true };
    }

    const created = await writeRes.json();
    const htmlUrl =
      created && typeof created === 'object' && typeof created.html_url === 'string'
        ? created.html_url
        : '';
    return { url: htmlUrl, skipped: false, updated: Boolean(existing) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stdout(
      `::warning::CrawlVet PR comment request failed (${sanitizeOutputValue(message)}). Job summary still written.\n`,
    );
    return { url: '', skipped: true };
  }
}
