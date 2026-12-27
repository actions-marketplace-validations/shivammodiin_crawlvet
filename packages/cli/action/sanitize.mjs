/**
 * Defense-in-depth sanitizers for GitHub Actions output sinks
 * ($GITHUB_STEP_SUMMARY and $GITHUB_OUTPUT).
 */

const SAFE_DETAILS_TAG = /^<\/?details>$/;
const SAFE_SUMMARY_TAG = /^<summary>[^<>]*<\/summary>$/;
const SAFE_STICKY_MARKER = /^<!-- crawlvet:sticky-comment:[A-Za-z0-9_-]{1,64} -->$/;
const SAFE_PLAYBOOK_LINK =
  /^\[Playbook\]\(https:\/\/github\.com\/shivammodiin\/crawlvet\/blob\/main\/docs\/checks\.md#[a-z0-9-]+\)$/;
const LEADING_CODE_SPAN_KEY = /^(\s*`[a-z0-9._-]+`)([\s\S]*)$/;
const REPORT_HEADING_PREFIX = /^(# CrawlVet (?:Report|Diff) \u2014 )(.*)$/;
const NOT_COMPARABLE_PREFIX = /^(\*\*Not comparable:\*\* )(.*)$/;
const DOMAIN_LINE = /^(Domain: `)(.*)(`)$/;
const BEFORE_AFTER_LINE = /^(Before: `)(.*)(` \u2192 After: `)(.*)(`)$/;
const STATUS_LINE = /^(Status: `)(.*)(`)(?:( \u2014 )(.*))?$/;

function escapeUnescapedPipes(text) {
  let out = '';
  let backslashes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      backslashes += 1;
      out += ch;
      continue;
    }
    if (ch === '|' && backslashes % 2 === 0) {
      out += '\\|';
    } else {
      out += ch;
    }
    backslashes = 0;
  }
  return out;
}

function escapeHtmlAngles(text) {
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeUnescapedBackticks(text) {
  let out = '';
  let backslashes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      backslashes += 1;
      out += ch;
      continue;
    }
    if (ch === '`' && backslashes % 2 === 0) {
      out += '&#96;';
    } else {
      out += ch;
    }
    backslashes = 0;
  }
  return out;
}

function escapeUnescapedBrackets(text) {
  let out = '';
  let backslashes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      backslashes += 1;
      out += ch;
      continue;
    }
    if ((ch === '[' || ch === ']') && backslashes % 2 === 0) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
    backslashes = 0;
  }
  return out;
}

function escapeUntrustedInline(text) {
  return escapeHtmlAngles(
    escapeUnescapedBrackets(escapeUnescapedBackticks(escapeUnescapedPipes(text))),
  );
}

function splitTableCells(line) {
  const cells = [];
  let current = '';
  let backslashes = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\') {
      backslashes += 1;
      current += ch;
      continue;
    }
    if (ch === '|' && backslashes % 2 === 0) {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
    backslashes = 0;
  }
  cells.push(current);
  return cells;
}

function sanitizeTableCell(cell, cellIndex) {
  const escapedAngles = escapeHtmlAngles(cell);
  const trimmed = escapedAngles.trim();
  if (trimmed === '' || /^:?-{3,}:?$/.test(trimmed)) {
    return escapedAngles;
  }
  // Preserve leading `check-key` code span in the Check column (2nd content column)
  // before checking outer-backtick wrapping, so "`key` title `bad`" stays valid.
  if (cellIndex === 2) {
    const keyMatch = LEADING_CODE_SPAN_KEY.exec(escapedAngles);
    if (keyMatch) {
      return `${keyMatch[1]}${escapeUnescapedBrackets(escapeUnescapedBackticks(keyMatch[2]))}`;
    }
  }
  // Preserve outer single backticks emitted by codeSpan() in single-value cells.
  const leadingSpaces = escapedAngles.length - escapedAngles.trimStart().length;
  const trailingSpaces = escapedAngles.length - escapedAngles.trimEnd().length;
  const prefix = escapedAngles.slice(0, leadingSpaces);
  const suffix =
    trailingSpaces > 0 ? escapedAngles.slice(escapedAngles.length - trailingSpaces) : '';
  if (SAFE_PLAYBOOK_LINK.test(trimmed)) {
    return `${prefix}${trimmed}${suffix}`;
  }
  if (trimmed.length >= 2 && trimmed.startsWith('`') && trimmed.endsWith('`')) {
    const inner = escapeUnescapedBackticks(trimmed.slice(1, -1));
    return `${prefix}\`${inner}\`${suffix}`;
  }
  return escapeUnescapedBrackets(escapeUnescapedBackticks(escapedAngles));
}

function sanitizeSummaryLine(line) {
  const noCommand = line.replace(/^(\s*)::/, '$1\\::');

  // Preserve CrawlVet's attribute-free <details>/<summary> wrappers and sticky PR marker.
  if (
    SAFE_DETAILS_TAG.test(noCommand) ||
    SAFE_SUMMARY_TAG.test(noCommand) ||
    SAFE_STICKY_MARKER.test(noCommand)
  ) {
    return noCommand;
  }

  const headingMatch = REPORT_HEADING_PREFIX.exec(noCommand);
  if (headingMatch) {
    return `${headingMatch[1]}${escapeUntrustedInline(headingMatch[2])}`;
  }

  const notCompMatch = NOT_COMPARABLE_PREFIX.exec(noCommand);
  if (notCompMatch) {
    return `${notCompMatch[1]}${escapeUntrustedInline(notCompMatch[2])}`;
  }

  const domainMatch = DOMAIN_LINE.exec(noCommand);
  if (domainMatch) {
    return `${domainMatch[1]}${escapeUntrustedInline(domainMatch[2])}${domainMatch[3]}`;
  }

  const beforeAfterMatch = BEFORE_AFTER_LINE.exec(noCommand);
  if (beforeAfterMatch) {
    return (
      `${beforeAfterMatch[1]}${escapeUntrustedInline(beforeAfterMatch[2])}` +
      `${beforeAfterMatch[3]}${escapeUntrustedInline(beforeAfterMatch[4])}${beforeAfterMatch[5]}`
    );
  }

  const statusMatch = STATUS_LINE.exec(noCommand);
  if (statusMatch) {
    const base = `${statusMatch[1]}${escapeUntrustedInline(statusMatch[2])}${statusMatch[3]}`;
    if (statusMatch[4] !== undefined && statusMatch[5] !== undefined) {
      return `${base}${statusMatch[4]}${escapeUntrustedInline(statusMatch[5])}`;
    }
    return base;
  }

  if (noCommand.startsWith('|') && noCommand.trimEnd().endsWith('|')) {
    const cells = splitTableCells(noCommand);
    return cells.map((cell, index) => sanitizeTableCell(cell, index)).join('|');
  }

  return escapeHtmlAngles(escapeUnescapedBrackets(noCommand));
}

export function sanitizeOutputValue(value) {
  return String(value)
    .replace(/\0/g, '')
    .replace(/\uFEFF/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/^(\s*)::/, '$1\\::');
}

export function sanitizeSummary(markdown) {
  const normalized = String(markdown)
    .replace(/\0/g, '')
    .replace(/\uFEFF/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  return normalized.split('\n').map(sanitizeSummaryLine).join('\n');
}
