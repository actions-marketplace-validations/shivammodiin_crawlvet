---
name: Bug report
about: Report a reproducible bug in the CLI, checker, diff engine, GitHub Action, MCP server or static site
title: 'bug: '
labels: bug
assignees: ''
---

## What happened

A clear, short description of the behavior you observed.

## Reproduction

Exact commands, config or inputs that reproduce the issue:

```bash
# example
npx crawlvet check https://example.com
```

Use only domains you own or `example.com`; remove tokens, private domains and personal data from pasted output.

## Expected behavior

What you expected instead, and why.

## Actual output

Paste the relevant output, report statuses or error message. Redact anything sensitive.

```text

```

## Environment

- CrawlVet version (`crawlvet --version` or package version):
- Interface: CLI / GitHub Action / MCP server / static site / library
- Node.js version (`node --version`):
- OS:
- Profile or flags used:

## Verification already run

- [ ] `corepack pnpm lint` (if contributing from a checkout)
- [ ] `corepack pnpm typecheck`
- [ ] `corepack pnpm test`
- [ ] Reproduced against the latest `main` or released version

## Additional context

Anything else that helps, such as the relevant check ID (`1`–`20`), `UNKNOWN` reason, or whether the target is behind a WAF.

> Security vulnerabilities: do not file a public issue. Use GitHub private vulnerability reporting as described in [SECURITY.md](../../SECURITY.md).
