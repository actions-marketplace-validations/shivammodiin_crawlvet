/**
 * SARIF 2.1.0 renderer for GitHub Code Scanning and any SARIF viewer.
 *
 * Only actionable findings (WARN, FAIL) become `results`. PASS, NOT_APPLICABLE and
 * UNKNOWN are intentionally excluded so code scanning stays signal-rich; the
 * coverage summary on `invocations[0].properties.coverageSummary` records how many
 * checks were UNKNOWN so the omission is explicit rather than silent.
 */
import {
  CHECK_COUNT,
  CHECK_REGISTRY,
  type CheckDefinition,
  checkDomainLabel,
} from '@crawlvet/core';
import { type FixPlaybook, formatPlaybookMarkdown, getPlaybook } from '@crawlvet/playbooks';
import {
  type CliCheckResult,
  type CliReport,
  countStatuses,
  stripControlChars,
} from '../normalize.ts';
import { CLI_NAME, CLI_VERSION, PROJECT_URL } from '../version.ts';

export const SARIF_SCHEMA_URI = 'https://json.schemastore.org/sarif-2.1.0.json';
export const SARIF_VERSION = '2.1.0';

export interface SarifText {
  text: string;
}

export interface SarifMarkdown {
  text: string;
  markdown: string;
}

export interface SarifRule {
  id: string;
  name: string;
  shortDescription: SarifText;
  fullDescription: SarifText;
  helpUri: string;
  help: SarifMarkdown;
  properties: {
    checkId: number;
    key: string;
    domain: string;
    domainLabel: string;
    tags: string[];
  };
}

export interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: 'error' | 'warning';
  message: SarifText;
  locations: {
    physicalLocation: {
      artifactLocation: {
        uri: string;
      };
    };
  }[];
  properties: {
    checkId: number;
    key: string;
    status: string;
  };
}

export interface SarifCoverageSummary {
  checkCount: number;
  reportedCount: number;
  observedCount: number;
  passCount: number;
  warnCount: number;
  failCount: number;
  unknownCount: number;
  notApplicableCount: number;
  requestsUsed: number;
  maxRequests: number;
  effectiveProfile: string;
}

export interface SarifInvocation {
  executionSuccessful: boolean;
  properties: {
    coverageSummary: SarifCoverageSummary;
  };
}

export interface SarifLog {
  $schema: string;
  version: string;
  runs: {
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: SarifRule[];
      };
    };
    invocations: SarifInvocation[];
    results: SarifResult[];
    properties: {
      coverageSummary: SarifCoverageSummary;
    };
  }[];
}

export function sarifRuleId(checkId: number): string {
  return `CV${String(checkId).padStart(3, '0')}`;
}

export function sarifHelpUri(key: string): string {
  return `${PROJECT_URL}/blob/main/docs/checks.md#${key}`;
}

const PLATFORM_LABELS: Record<string, string> = {
  wordpress: 'WordPress',
  cloudflare: 'Cloudflare',
  generic: 'Generic',
};

function plainPlaybookHelp(playbook: FixPlaybook | undefined, fallbackTitle: string): string {
  if (playbook === undefined) {
    return fallbackTitle;
  }
  const steps = playbook.steps
    .map(
      (step, index) =>
        `${index + 1}. [${PLATFORM_LABELS[step.platform] ?? step.platform}] ${step.text}`,
    )
    .join('\n');
  return (
    `${playbook.why}\n\n` +
    `Steps:\n${steps}\n\n` +
    `Expected signal: ${playbook.expectedSignal}\n\n` +
    `Re-check window: T+${playbook.verificationDays} days\n\n` +
    `Rollback: ${playbook.rollback}`
  );
}

export function buildSarifRules(): SarifRule[] {
  return CHECK_REGISTRY.map((definition: CheckDefinition) => {
    const playbook = getPlaybook(definition.id);
    const domainLabel = checkDomainLabel(definition.id);
    return {
      id: sarifRuleId(definition.id),
      name: definition.key,
      shortDescription: { text: definition.title },
      fullDescription: {
        text: `${definition.title} (domain: ${domainLabel})`,
      },
      helpUri: sarifHelpUri(definition.key),
      help: {
        text: plainPlaybookHelp(playbook, definition.title),
        markdown:
          playbook !== undefined ? formatPlaybookMarkdown(playbook) : `## ${definition.title}\n`,
      },
      properties: {
        checkId: definition.id,
        key: definition.key,
        domain: definition.domain,
        domainLabel,
        tags: [definition.key, domainLabel],
      },
    };
  });
}

function resultMessage(result: CliCheckResult): string {
  const evidence = result.evidence.trim();
  if (evidence === '' || evidence === result.title) {
    return result.title;
  }
  return `${result.title} - ${evidence}`;
}

function locationUri(report: CliReport): string {
  const cleaned = stripControlChars(report.target).trim();
  if (cleaned === '' || cleaned.startsWith('//')) {
    return 'index.html';
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return cleaned;
      }
      return 'index.html';
    } catch {
      return 'index.html';
    }
  }
  return cleaned;
}

export function renderSarif(report: CliReport): SarifLog {
  const rules = buildSarifRules();
  const ruleIndex = new Map<string, number>();
  rules.forEach((rule, index) => {
    ruleIndex.set(rule.id, index);
  });
  const counts = countStatuses(report.results);
  const uri = locationUri(report);

  const results: SarifResult[] = [];
  for (const result of report.results) {
    if (result.status !== 'FAIL' && result.status !== 'WARN') {
      continue;
    }
    const ruleId = sarifRuleId(result.id);
    const index = ruleIndex.get(ruleId) ?? 0;
    results.push({
      ruleId,
      ruleIndex: index,
      level: result.status === 'FAIL' ? 'error' : 'warning',
      message: { text: resultMessage(result) },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri,
            },
          },
        },
      ],
      properties: {
        checkId: result.id,
        key: result.key,
        status: result.status,
      },
    });
  }

  const coverageSummary: SarifCoverageSummary = {
    checkCount: CHECK_COUNT,
    reportedCount: report.results.length,
    observedCount: counts.observed,
    passCount: counts.pass,
    warnCount: counts.warn,
    failCount: counts.fail,
    unknownCount: counts.unknown,
    notApplicableCount: counts.notApplicable,
    requestsUsed: report.requestsUsed,
    maxRequests: report.maxRequests,
    effectiveProfile: report.effectiveProfile,
  };

  return {
    $schema: SARIF_SCHEMA_URI,
    version: SARIF_VERSION,
    runs: [
      {
        tool: {
          driver: {
            name: CLI_NAME,
            version: CLI_VERSION,
            informationUri: PROJECT_URL,
            rules,
          },
        },
        invocations: [
          {
            executionSuccessful: true,
            properties: {
              coverageSummary,
            },
          },
        ],
        results,
        properties: {
          coverageSummary,
        },
      },
    ],
  };
}

export function renderSarifString(report: CliReport): string {
  return `${JSON.stringify(renderSarif(report), null, 2)}\n`;
}
