# TypeScript SDK

The `crawlvet` package exports a minimal typed SDK (`packages/cli/dist/sdk.js` with clean self-contained declarations at `packages/cli/dist/sdk.d.ts`, zero `TS7016`, zero `@crawlvet/*` references; import from either `'crawlvet'` or `'crawlvet/sdk'`) sharing the exact checker, diff, policy, inline SVG chart, HTML report, portfolio rollup, and playbook engines used by the CLI.

Requires Node.js `>=22.14.0`.

## Install

```bash
npm install crawlvet@1.0.0
```

## Example

```ts
import {
  checkUrl,
  compareReports,
  evaluatePolicy,
  getPlaybook,
  renderCheckHtmlReport,
  renderDiffHtmlReport,
  resolveEffectivePolicy,
  validateConfig,
} from 'crawlvet';

const before = await checkUrl('https://example.com', { profile: 'auto' });
// ...deploy...
const after = await checkUrl('https://example.com', { profile: 'auto' });

const diff = compareReports(before, after, { label: 'release-42' });
const html = renderDiffHtmlReport(diff, {
  beforeReport: before,
  afterReport: after,
  title: 'Release 42 Audit',
  notes: 'Staging vs production verification',
});

const parsedConfig = validateConfig({
  version: 1,
  policy: { failOn: 'regression', coverageLoss: 'warn' },
});
if (!parsedConfig.ok) {
  throw new Error(parsedConfig.issues.map((i) => i.message).join('; '));
}

const policy = resolveEffectivePolicy({}, parsedConfig.config, 'auto');
const evaluation = evaluatePolicy(diff, policy);
console.log(evaluation.exitCode, evaluation.shouldFail, html.length);

const playbook = getPlaybook(18);
console.log(playbook?.expectedSignal);
```

## Exported functions and constants

| Export | Purpose |
| --- | --- |
| `checkUrl(target, options?)` | Runs a polite, SSRF-guarded check (max `10` GETs). Defaults strictly to `allowLocal: false`. |
| `checkDirectory(dirPath, options?)` | Audits a local static build directory (`./dist`, `observationMode: 'local-files'`, `0` requests). |
| `compareReports(before, after, options?)` | Pure coverage-aware comparator producing `ReportDiff` v1. |
| `validateConfig(input)` | Validates a parsed `crawlvet.config.json` v1 object; returns `{ ok, exitCode, config, issues }`. |
| `resolveEffectivePolicy(cliFlags, config?, defaultProfile)` | Merges CLI flags, config file, and profile defaults. |
| `evaluatePolicy(reportOrDiff, policy)` | Evaluates `failOn`, `coverageLoss`, `expect.*`, and `ignore[]` without hiding raw evidence. |
| `renderCheckHtmlReport(report, options?)` | Renders a zero-JS, zero-external-request portable HTML report with 4 inline SVG charts (supports custom `title` and `notes`). |
| `renderDiffHtmlReport(diff, options?)` | Renders a zero-JS, zero-external-request portable HTML diff with 4 inline SVG charts (supports custom `title` and `notes`). |
| `renderHtmlReport(input, options?)` | Polymorphic portable HTML renderer accepting `CheckReport \| ReportDiff \| ReportViewModel`. |
| `renderReportCharts(viewModel, options?)` | Renders all 4 pure WCAG 2.2 AA inline SVG charts (`verdictShiftSvg`, `coverageMeterSvg`, `latencyBreakdownSvg`, `botMatrixSvg`). |
| `renderPortfolioHtmlReport(summary, options?)` | Renders a zero-JS multi-site agency portfolio HTML rollup dashboard with inline SVG coverage bars. |
| `getPlaybook(id)` | Returns the `FixPlaybook` for check ID `1..20`. |
| `getAllPlaybooks()` | Returns all 20 fix playbooks. |
| `CLI_VERSION` | Package version string (`'1.0.0'`). |

Key exported types include `CheckUrlOptions`, `CheckProfile`, `CheckReport`, `CheckResult`, `CheckStatus`, `ReportDiff`, `DiffClass`, `CheckDiffEntry`, `PageDiffEntry`, `CrawlVetConfig`, `EffectivePolicy`, `PolicyEvaluation`, `ConfigValidationResult`, `FixPlaybook`, `FixStep`, `RobotsExpectation`, and `CanonicalRobotsToken`.

Next: [MCP server](mcp.md) · [Configuration](configuration.md) · [All 20 checks](checks.md) · [Architecture](../ARCHITECTURE.md)
