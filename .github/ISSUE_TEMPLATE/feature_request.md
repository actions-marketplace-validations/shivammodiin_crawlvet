---
name: Feature request
about: Suggest a focused improvement to CrawlVet
title: 'feat: '
labels: enhancement
assignees: ''
---

## Problem

What workflow is awkward, missing or unclear today? Include the persona (frontend, WordPress, technical SEO, docs/AI, publisher/AdOps, DevOps/security, AI agent) and the interface you use.

## Proposed solution

Describe the change you want and the exact command, flag, report field, MCP tool or output you would use.

## Example

```bash
# desired usage
npx crawlvet check https://example.com
```

## Alternatives considered

Other approaches or workarounds you tried.

## Scope and invariants

Please confirm your proposal respects CrawlVet's design:

- [ ] Read-only and polite (live checks stay at or below 10 physical requests; no JavaScript execution, cookies or WAF bypassing)
- [ ] SSRF-safe by default (connect-time IP pinning; loopback only through explicit `--allow-local`; never `allowLocal` in MCP)
- [ ] Honest statuses (`UNKNOWN` is never promoted to `PASS`; `NOT_APPLICABLE` is not a pass)
- [ ] Zero telemetry (no phone-home, analytics or third-party assets)
- [ ] Evidence-backed copy (no ranking, traffic, revenue or outcome promises)
- [ ] Deterministic and testable (would include tests and docs/schema updates if behavior changes)

## Additional context

Links to related checks (`docs/checks-reference.md`), schemas, examples or prior discussion.
