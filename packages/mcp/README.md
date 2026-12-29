# crawlvet-mcp

`crawlvet-mcp` is a local Model Context Protocol (MCP) server that gives AI coding agents 6 strictly read-only, SSRF-hardened stdio tools for website SEO audits, `robots.txt` AI-crawler matrices, `ads.txt` linting, deployment regression diffs, and fix playbooks. It needs zero accounts, sends zero telemetry, and returns compact JSON outputs under 6,400 characters.

Speaks newline-delimited JSON-RPC 2.0 on `stdin`/`stdout` with diagnostics on `stderr` only and zero MCP SDK runtime dependency. Requires Node.js `>=22.14.0`.

> **Compatibility note:** `crawlvet-mcp` is a **local stdio** MCP server. Hosted ChatGPT requires a remote HTTPS MCP endpoint and cannot one-click install a local stdio server. Use `crawlvet-mcp` in local MCP-capable clients such as Claude Code, Claude Desktop, Cursor, Windsurf, Codex CLI, and OpenCode.

## Quick start

Run directly without global installation:

```bash
npx -y crawlvet-mcp@1.0.0
```

## Client setup

### Claude Desktop, Claude Code, Cursor, and Windsurf (JSON)

Works in `claude_desktop_config.json`, `.mcp.json`, `.cursor/mcp.json`, and `mcp_config.json`:

```json
{
  "mcpServers": {
    "crawlvet": {
      "command": "npx",
      "args": ["-y", "crawlvet-mcp@1.0.0"]
    }
  }
}
```

### Codex CLI (TOML — `~/.codex/config.toml`)

```toml
[mcp_servers.crawlvet]
command = "npx"
args = ["-y", "crawlvet-mcp@1.0.0"]
```

### OpenCode (`opencode.json`)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "crawlvet": {
      "type": "local",
      "command": ["npx", "-y", "crawlvet-mcp@1.0.0"],
      "enabled": true
    }
  }
}
```

## The 6 read-only tools

Every tool declares strict MCP annotations (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`) and strict input validation (`additionalProperties: false`). Only `check_url` and `diff_urls` set `openWorldHint: true`; the other 4 tools run completely offline (`openWorldHint: false`).

**Token discipline:** Tool payloads target `MAX_TOOL_TEXT_CHARS = 5800` and enforce a hard serialized response ceiling of `MAX_RESPONSE_CHARS = 6400` (`< 2,000` tokens), deterministically shrinking long strings and arrays so agents can call tools repeatedly without exhausting context.

| Tool | Required arguments | Optional arguments | Network | Purpose |
| --- | --- | --- | --- | --- |
| `check_url` | `url` (public `http(s)` URL or domain, max `2048` chars) | `profile` (`auto\|saas\|publisher\|docs\|ci`, default `auto`) | Yes, public hosts only (`<=10` GETs) | Polite v3 check across 20 checks. Returns a compact summary plus an ephemeral in-memory `snapshotId` (up to `16` per session) usable directly in `diff_reports`. |
| `diff_reports` | Either full v3 `CheckReport` JSON objects (`before`, `after`) **or** session handles (`beforeSnapshotId`, `afterSnapshotId`, max `32` chars) | `label` (max `200` chars), `allowTargetMapping` (`boolean`, default `false`) | No | Offline coverage-aware regression diff classifying each check as `REGRESSION`, `IMPROVEMENT`, `COVERAGE_LOST`, `COVERAGE_GAINED`, `UNCHANGED`, or `NOT_COMPARABLE`. |
| `diff_urls` | `beforeUrl`, `afterUrl` (public `http(s)` URLs or domains, max `2048` chars) | `profile`, `label` (max `200` chars), `allowTargetMapping` (`boolean`, default `false`) | Yes, public hosts only (sequential) | Single-call SSRF-locked live regression diff across two public URLs (such as production vs staging). Caches both snapshots (`beforeSnapshotId`, `afterSnapshotId`) and permanently rejects `allowLocal` (`-32602`). |
| `check_robots_ai` | `content` (raw UTF-8 `robots.txt` text, max `512 KiB`) | `paths` (up to `50` strings, max `1024` chars each), `explain` (`boolean`, default `false`) | No | Offline 10-bot `robots.txt` matrix (`search_ad`, `ai_search`, `ai_training`), per-path allow/block decisions, warnings, sitemaps, and optional `explain: true` winning-rule and line traces (up to `40` traces, including `AdsBot-Google` and `Mediapartners-Google` wildcard-ignore behavior). |
| `check_ads_txt` | `content` (raw UTF-8 `ads.txt` text, max `128 KiB`) | — | No | Offline `ads.txt` syntax lint returning `DIRECT`, `RESELLER`, directive, and problem counts plus up to `30` line-numbered structural issues. |
| `get_fix_playbook` | `checkId` (integer `1..20`) | — | No | Offline remediation guide for check IDs `1..20`: why it matters, WordPress/Cloudflare/generic steps, expected PASS re-check signal, verification window, and rollback hint. |

### `diff_reports` contract and error semantics

- Pass either full `CheckReport` v3 JSON objects (from CLI `crawlvet check --format json`) via `before`/`after`, **or** ephemeral session handles returned by `check_url` or `diff_urls` via `beforeSnapshotId`/`afterSnapshotId`. Do not pass a raw compact `check_url` summary object as `before`/`after`.
- Malformed report objects return `isError: true` with `{ "ok": false, "comparable": false, "reason": "INVALID_REPORT" }`; missing, conflicting, or evicted snapshot IDs also return `isError: true`.
- Structurally valid but non-comparable diffs (such as a target domain mismatch without `allowTargetMapping: true`) return `isError: false` with `comparable: false` (`NOT_COMPARABLE`).

## Security, SSRF, and static-HTTP guarantees

- **`allowLocal` is permanently forbidden:** Passing `allowLocal` or `allow_local` to any tool is rejected immediately with JSON-RPC error `-32602`. Both `check_url` and `diff_urls` unconditionally call the checker with `allowLocal: false`.
- **No local filesystem access:** Local file paths (`.`, `..`, `./`, `../`, `/`, `\`, Windows drive paths), scheme-relative URLs (`//`), non-`http(s)` schemes, and URLs with embedded credentials are rejected before any network call (`SSRF_BLOCKED`). No tool reads or writes disk files; session snapshots are kept only in an ephemeral 16-entry in-memory ring buffer.
- **Two-layer SSRF protection with connect-time IP pinning:** First-layer URL screening rejects loopback, private, link-local, metadata (`localhost`, `metadata.google.internal`, `metadata.goog`, `instance-data`, `kubernetes.default.svc`, `.local`, `.internal`, `.localhost`, `.lan`, `.home.arpa`, `.localdomain`), reserved IP literals, and non-dotted hostnames. Second-layer checker validation re-checks every DNS resolution and redirect hop and pins the resolved public IP at connect time.
- **Need local previews or `./dist` audits?** Use the [`crawlvet`](https://www.npmjs.com/package/crawlvet) CLI (`--allow-local` for loopback or `crawlvet check ./dist` for offline build directories).
- **Honest static-HTTP limitations (`UNKNOWN != PASS`):** Live checks make at most `10` polite static HTTP GET requests per target with an honest `CrawlVet-check/1.0` user agent—no JavaScript execution, no cookies, no headless browser, and no WAF or challenge bypass. Unobservable checks (WAF challenges, paywalls, `robots.txt` blocks, request-budget skips, transport failures, or JS-only signals) remain `UNKNOWN` with an explicit `reason` and are never coerced to `PASS`. In diffs, `COVERAGE_LOST` is never treated as a recovery and `COVERAGE_GAINED` is never treated as an improvement. `check_ads_txt` performs syntax linting only.

## Common agent workflows

1. **Single-call staging vs production diff:** Call `diff_urls` with `{ "beforeUrl": "https://example.com", "afterUrl": "https://staging.example.com", "allowTargetMapping": true, "label": "pre-cutover" }`, then call `get_fix_playbook` for any `REGRESSION` or `COVERAGE_LOST` check ID.
2. **Before/after release diff in one session:** Call `check_url` before deploy to get `snapshotId` (for example `snap_01`), call `check_url` after deploy (`snap_02`), then call `diff_reports` with `{ "beforeSnapshotId": "snap_01", "afterSnapshotId": "snap_02", "label": "release-check" }`.
3. **Explain AI-crawler `robots.txt` rules offline:** Call `check_robots_ai` with `{ "content": "...", "paths": ["/", "/docs"], "explain": true }` to inspect exact winning directives, line numbers, and matched bot groups.

## Packages and directories

Run `npx -y crawlvet-mcp@1.0.0` in a local stdio client. Verify the package and transport in the [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.shivammodiin%2Fcrawlvet/versions/latest).

[CLI and SDK on npm](https://www.npmjs.com/package/crawlvet) · [MCP server on npm](https://www.npmjs.com/package/crawlvet-mcp) · [Glama](https://glama.ai/mcp/servers/shivammodiin/crawlvet) · [MCP Servers](https://mcpservers.org/servers/shivammodiin/crawlvet) · [GitHub Marketplace](https://github.com/marketplace/actions/crawlvet) · [LibHunt](https://www.libhunt.com/r/crawlvet)

## Protocol

- `initialize` returns `{ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "crawlvet-mcp", version: "1.0.0" } }` (echoing the requested `protocolVersion`, default `2025-03-26`).
- Supports `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`.
- Returns `-32600` on invalid/batch requests or lines over `4 MiB`, `-32601` on unknown methods, `-32602` on invalid parameters (including `allowLocal` / `allow_local` and unknown arguments), and `-32700` on malformed JSON.
- Notifications (messages without `id`) receive no response. `stdout` never emits non-JSON output.

## Links

- GitHub Repository: [github.com/shivammodiin/crawlvet](https://github.com/shivammodiin/crawlvet) · [MCP Guide](https://github.com/shivammodiin/crawlvet/blob/main/docs/mcp.md) · [Architecture](https://github.com/shivammodiin/crawlvet/blob/main/ARCHITECTURE.md)
- CrawlVet Homepage: [shivammodiin.github.io/crawlvet/](https://shivammodiin.github.io/crawlvet/)
- Offline Compare Workbench: [shivammodiin.github.io/crawlvet/compare/](https://shivammodiin.github.io/crawlvet/compare/)
- Config & CI Builder: [shivammodiin.github.io/crawlvet/config-builder/](https://shivammodiin.github.io/crawlvet/config-builder/)
- CLI & SDK Package: [`crawlvet`](https://www.npmjs.com/package/crawlvet)

## License

MIT
