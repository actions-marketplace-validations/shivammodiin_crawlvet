## Summary

<!-- Describe what changed and why. Link any related issues (for example: Fixes #123). -->

## Verification output

Run the full workspace checks before requesting review and paste a concise summary:

```text
corepack pnpm lint        # PASS / FAIL
corepack pnpm typecheck   # PASS / FAIL
corepack pnpm test        # PASS / FAIL (N files / M tests)
corepack pnpm build       # PASS / FAIL
corepack pnpm build:action # PASS / FAIL
corepack pnpm site:build  # PASS / FAIL
```

## Non-negotiable invariant checklist

- [ ] **Pure `@crawlvet/core`:** Zero `node:*` imports, filesystem, network, DNS, subprocess, `process.env`, clock reads, or randomness under `packages/core/src/` (`purity.test.ts` passes).
- [ ] **SSRF & MCP lock:** Connect-time IP pinning preserved; redirects re-validated per hop; `allowLocal` / `allow_local` permanently rejected in `packages/mcp` with JSON-RPC `-32602` and zero local path access.
- [ ] **Honest `UNKNOWN` & coverage:** `UNKNOWN` never becomes `PASS`; `COVERAGE_LOST` is never a recovery; `COVERAGE_GAINED` is never an improvement; `OBSERVATION_MODE_MISMATCH` stays strict.
- [ ] **LF, shebangs, and Action bundle:** All built outputs (`bin.js`, `sdk.js`, `sdk.d.ts`, `packages/cli/action/dist/run.mjs`) use strict LF (`0` CR bytes), valid `#!/usr/bin/env node\n` shebangs, and committed `build:action` bundle has zero drift.
- [ ] **Biome & offline tests:** `corepack pnpm lint` passes cleanly; all tests stay 100% offline using loopback fixtures or mocks (zero live third-party site requests).
- [ ] **Zero PII, zero telemetry, zero invented claims:** No personal paths/emails, no remote CDNs/fonts/beacons, no `<script>` in portable HTML reports, and no fabricated SEO/traffic/revenue promises.
- [ ] **Docs, schemas, and static site synced:** `schemas/*.schema.json` keep `additionalProperties: false`, check IDs `1`–`20` are never renumbered/reused, and `site/dist/` was regenerated via `corepack pnpm site:build` (never hand-edited).
