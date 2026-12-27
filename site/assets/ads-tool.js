/* CrawlVet ads.txt validator — 100% browser-side, mirrors packages/checker/src/parsers/ads-txt-analysis.ts */

const ADS_LIMIT = 128 * 1024;
const ISSUE_LIMIT = 100;
const PLACEHOLDER =
  /^(?:pub-)?(?:x+|0+|1234567890(?:123456)?|example|your[_-]?(?:pub(?:lisher)?[_-]?)?id|replace[_-]?me|\{.+\}|\[.+\]|<.+>)$/i;

const SAMPLE_CLEAN = [
  '# Sample ads.txt (IAB Tech Lab 1.1) — replace with your own file',
  'OWNERDOMAIN=example.com',
  'CONTACT=https://example.com/contact',
  '',
  'google.com, pub-4829173056182947, DIRECT, f08c47fec0942fa0',
  'adnetwork.example, 12345, RESELLER, 8b6a5b3c1d2e4f60',
].join('\n');

const SAMPLE_BROKEN = [
  '# Sample ads.txt with deliberate structural issues',
  'OWNERDOMAIN=https://example.com',
  'google.com, pub-1234, DIRECT',
  'adnetwork.example, 12345, SELLER, abc',
  'adnetwork.example, 12345, RESELLER, abc',
  'BADLINE',
].join('\n');

function sellerDomain(s) {
  const parts = s.split('.');
  return (
    s.length <= 253 &&
    parts.length >= 2 &&
    !/^\d+$/.test(parts.at(-1) ?? '') &&
    parts.every((part) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(part))
  );
}

function analyzeAdsTxt(rawText) {
  const text = rawText.replace(/^\uFEFF/, '');
  const issues = [];
  const validSellerLines = [];
  let problems = 0;
  let direct = 0;
  let reseller = 0;
  let directives = 0;

  function note(line, message) {
    problems += 1;
    if (issues.length < ISSUE_LIMIT) issues.push({ line, message });
  }

  if (text.length > ADS_LIMIT || new TextEncoder().encode(text).length > ADS_LIMIT) {
    return { ok: false, reason: 'Use at most 128 KiB of plain text. No partial check was run.' };
  }
  const lines = text.split(/\r\n?|\n/);
  if (lines.length > 2500 || text.includes('\u0000')) {
    return { ok: false, reason: 'Use plain text with at most 2,500 lines.' };
  }

  const seen = new Map();
  for (const [index, raw] of lines.entries()) {
    const value = (raw.split('#', 1)[0] ?? '').trim();
    if (!value) continue;
    const line = index + 1;
    if (value.length > 1024) {
      note(line, 'Line too long. Check for a pasted page or combined records.');
      continue;
    }
    if (/^[a-z][a-z\d_-]*\s*=/i.test(value)) {
      directives += 1;
      const at = value.indexOf('=');
      const directive = value.slice(0, at).trim().toUpperCase();
      const body = value.slice(at + 1).trim();
      if (!body) note(line, 'Missing directive value.');
      else if (
        ['OWNERDOMAIN', 'SUBDOMAIN', 'INVENTORYPARTNERDOMAIN'].includes(directive) &&
        !sellerDomain(body)
      ) {
        note(line, 'Check the domain declaration. Use a host, not a full URL.');
      } else if (
        ![
          'CONTACT',
          'OWNERDOMAIN',
          'MANAGERDOMAIN',
          'SUBDOMAIN',
          'INVENTORYPARTNERDOMAIN',
        ].includes(directive)
      ) {
        note(line, 'Unrecognized directive. Confirm it with your provider.');
      }
      continue;
    }
    const parts = value.split(',').map((v) => v.trim());
    const domain = (parts[0] ?? '').toLowerCase();
    const account = parts[1] ?? '';
    const relation = (parts[2] ?? '').toUpperCase();
    const certificate = (parts[3] ?? '').toLowerCase();
    const before = problems;
    if (parts.length < 3 || parts.length > 4) {
      note(line, 'Use three fields, plus an optional fourth certification ID.');
    }
    if (!sellerDomain(domain)) {
      note(line, 'Invalid seller domain. Use a host without a scheme, path or port.');
    }
    if (!account || /\s/.test(account)) {
      note(line, 'Add a seller account ID without spaces.');
    } else if (PLACEHOLDER.test(account)) {
      note(line, 'Possible example or placeholder account ID. Compare with your seller dashboard.');
    } else if (domain === 'google.com' && !/^pub-\d{16}$/.test(account)) {
      note(line, 'Check the Google publisher ID: pub- followed by 16 digits.');
    }
    if (relation !== 'DIRECT' && relation !== 'RESELLER') {
      note(line, 'Specify DIRECT or RESELLER to describe who controls the account.');
    }
    if (parts.length === 4 && (!certificate || /\s/.test(certificate))) {
      note(line, 'Complete the certification ID or omit the fourth field.');
    }
    if (before !== problems) continue;
    const key = JSON.stringify([domain, account]);
    const prior = seen.get(key);
    if (prior) {
      const label =
        prior.relation !== relation
          ? 'Conflicting relationship'
          : prior.certificate !== certificate
            ? 'Different certificate'
            : 'Duplicate seller record';
      note(line, `${label} compared with line ${prior.line}. Confirm with the advertising system.`);
      continue;
    }
    seen.set(key, { line, relation, certificate });
    const canonicalLine =
      parts.length === 4
        ? `${domain}, ${account}, ${relation}, ${certificate}`
        : `${domain}, ${account}, ${relation}`;
    validSellerLines.push(canonicalLine);
    if (relation === 'DIRECT') direct += 1;
    else reseller += 1;
  }
  if (!seen.size) {
    note(
      0,
      'No usable DIRECT or RESELLER entries. Check whether this site is intended to sell ad space.',
    );
  }
  return { ok: true, issues, problems, direct, reseller, directives, validSellerLines };
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function selectTextareaLine(textarea, lineNumber) {
  const lines = textarea.value.split(/\r\n?|\n/);
  const clamped = Math.max(1, Math.min(lineNumber, lines.length));
  let start = 0;
  for (let i = 0; i < clamped - 1; i += 1) {
    start += (lines[i]?.length ?? 0) + 1;
  }
  const lineText = lines[clamped - 1] ?? '';
  const end = start + lineText.length;
  textarea.focus();
  textarea.setSelectionRange(start, end);
  const style = window.getComputedStyle(textarea);
  const lineHeight = Number.parseFloat(style.lineHeight) || 20;
  textarea.scrollTop = Math.max(0, (clamped - 4) * lineHeight);
  return lineText;
}

function buildReport(result) {
  const lines = [];
  lines.push('CrawlVet ads.txt structural lint (local browser simulation)');
  lines.push(
    `DIRECT: ${result.direct} | RESELLER: ${result.reseller} | Directives: ${result.directives} | Issues: ${result.problems}`,
  );
  if (result.issues.length === 0) {
    lines.push('No structural issues found.');
  } else {
    lines.push('');
    for (const issue of result.issues) {
      const where = issue.line === 0 ? 'General' : `Line ${issue.line}`;
      lines.push(`- ${where}: ${issue.message}`);
    }
    if (result.problems > result.issues.length) {
      lines.push(`- ... ${result.problems - result.issues.length} more issue(s) not shown`);
    }
  }
  return lines.join('\n');
}

function buildConfigSnippet(validSellerLines) {
  return JSON.stringify(
    {
      expect: {
        adsTxt: {
          requiredLines: validSellerLines,
        },
      },
    },
    null,
    2,
  );
}

function render(result, input, activeLineStrip) {
  const container = document.getElementById('ads-results');
  if (!container) return;
  const configBuilderHref = container.dataset.configBuilderHref ?? '../config-builder/';
  container.replaceChildren();

  const head = make('div', 'result-head');
  head.setAttribute('data-copy-wrap', '');
  head.append(make('strong', '', 'Lint results'));

  const actions = make('div', 'tool-actions');
  actions.style.margin = '0';

  const copyButton = make('button', 'btn btn-small', 'Copy Markdown report');
  copyButton.type = 'button';
  copyButton.setAttribute('data-copy-target', '#ads-report-out');

  const copyConfigButton = make(
    'button',
    'btn btn-small',
    'Copy as crawlvet.config.json expect.adsTxt.requiredLines',
  );
  copyConfigButton.type = 'button';
  copyConfigButton.setAttribute('data-copy-target', '#ads-config-out');
  copyConfigButton.disabled = result.validSellerLines.length === 0;

  const status = make('span', 'copy-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  actions.append(copyButton, copyConfigButton, status);
  head.append(actions);
  container.append(head);

  const stats = make('div', 'stat-grid');
  const items = [
    [String(result.direct), 'DIRECT records'],
    [String(result.reseller), 'RESELLER records'],
    [String(result.directives), 'Directives'],
    [String(result.problems), 'Issues'],
  ];
  for (const [value, label] of items) {
    const stat = make('div', 'stat');
    stat.append(make('span', 'stat-value', value), make('span', 'stat-label', label));
    stats.append(stat);
  }
  container.append(stats);

  if (result.issues.length === 0) {
    const clean = make('div', 'callout');
    clean.append(
      make(
        'p',
        '',
        `No structural issues found in ${result.direct + result.reseller} usable seller record(s) and ${result.directives} directive(s).`,
      ),
    );
    container.append(clean);
  } else {
    const list = make('ul', 'result-list');
    for (const issue of result.issues) {
      const item = make('li', 'issue-item');
      if (issue.line > 0) {
        const lineBtn = make('button', 'line-no line-no-btn', `Line ${issue.line}`);
        lineBtn.type = 'button';
        lineBtn.setAttribute('aria-label', `Jump to line ${issue.line} in ads.txt input`);
        lineBtn.addEventListener('click', () => {
          const lineText = selectTextareaLine(input, issue.line);
          if (activeLineStrip) {
            activeLineStrip.hidden = false;
            activeLineStrip.replaceChildren(
              make('span', 'line-no', `Line ${issue.line}`),
              make('code', 'active-line-code', lineText || '(empty line)'),
              make('span', 'small muted', ` — ${issue.message}`),
            );
          }
        });
        item.append(lineBtn, make('span', '', issue.message));
      } else {
        item.append(make('span', 'line-no', 'Note'), make('span', '', issue.message));
      }
      list.append(item);
    }
    container.append(list);
    if (result.problems > result.issues.length) {
      const more = make(
        'p',
        'small muted',
        `Showing the first ${result.issues.length} of ${result.problems} issues.`,
      );
      container.append(more);
    }
  }

  const configSnippet = buildConfigSnippet(result.validSellerLines);
  const configOut = document.getElementById('ads-config-out');
  if (configOut && 'value' in configOut) {
    configOut.value = result.validSellerLines.length > 0 ? configSnippet : '';
  }

  const details = make('details', 'config-snippet-details');
  const summary = make(
    'summary',
    '',
    `Preview crawlvet.config.json expect.adsTxt.requiredLines (${result.validSellerLines.length} line${result.validSellerLines.length === 1 ? '' : 's'})`,
  );
  const pre = make('pre');
  pre.append(make('code', '', configSnippet));
  const builderNote = make('p', 'small muted');
  builderNote.style.marginTop = '0.5rem';
  builderNote.append(document.createTextNode('Combine with full CI workflow YAML in '));
  const builderLink = make('a', '', 'Config & CI Builder →');
  builderLink.href = configBuilderHref;
  builderNote.append(builderLink);
  details.append(summary, pre, builderNote);
  container.append(details);

  const reportOut = document.getElementById('ads-report-out');
  if (reportOut && 'value' in reportOut) reportOut.value = buildReport(result);
}

function showError(message, activeLineStrip) {
  const container = document.getElementById('ads-results');
  if (!container) return;
  container.replaceChildren();
  const panel = make('div', 'callout compare-callout-warn');
  panel.append(make('strong', '', 'Could not analyze ads.txt. '), document.createTextNode(message));
  container.append(panel);
  if (activeLineStrip) {
    activeLineStrip.hidden = true;
    activeLineStrip.replaceChildren();
  }
  const reportOut = document.getElementById('ads-report-out');
  if (reportOut && 'value' in reportOut) reportOut.value = '';
  const configOut = document.getElementById('ads-config-out');
  if (configOut && 'value' in configOut) configOut.value = '';
}

function initAdsTool() {
  const input = document.getElementById('ads-input');
  const runButton = document.getElementById('ads-run');
  const cleanButton = document.getElementById('ads-load-clean');
  const issuesButton = document.getElementById('ads-load-issues');
  const clearButton = document.getElementById('ads-clear');
  const activeLineStrip = document.getElementById('ads-active-line');
  if (!input || !runButton) return;

  const clearActiveLine = () => {
    if (activeLineStrip) {
      activeLineStrip.hidden = true;
      activeLineStrip.replaceChildren();
    }
  };

  const run = () => {
    const result = analyzeAdsTxt(input.value);
    if (!result.ok) {
      showError(result.reason, activeLineStrip);
      return;
    }
    render(result, input, activeLineStrip);
  };

  input.value = SAMPLE_CLEAN;
  runButton.addEventListener('click', run);
  input.addEventListener('input', () => {
    clearActiveLine();
    run();
  });
  if (cleanButton) {
    cleanButton.addEventListener('click', () => {
      input.value = SAMPLE_CLEAN;
      clearActiveLine();
      run();
    });
  }
  if (issuesButton) {
    issuesButton.addEventListener('click', () => {
      input.value = SAMPLE_BROKEN;
      clearActiveLine();
      run();
    });
  }
  if (clearButton) {
    clearButton.addEventListener('click', () => {
      input.value = '';
      clearActiveLine();
      run();
      input.focus();
    });
  }
  run();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAdsTool);
} else {
  initAdsTool();
}
