# crawlvet-mcp

`crawlvet-mcp` is a zero-dependency, strictly read-only local stdio Model Context Protocol (MCP) server for Claude Code, Cursor, Claude Desktop, Windsurf, Codex CLI, and OpenCode. It exposes 6 SSRF-locked tools (`check_url`, `diff_reports`, `diff_urls`, `check_robots_ai`, `check_ads_txt`, `get_fix_playbook`) with `allowLocal` permanently rejected (`-32602`) and compact JSON outputs under 6,400 characters.

Newline-delimited JSON-RPC 2.0 on `stdin`/`stdout`, diagnostics on `stderr` only. Requires Node.js `>=22.14.0`.

> **Compatibility note:** `crawlvet-mcp` is a **local stdio** MCP server. Hosted ChatGPT cannot one-click install a local stdio server (it requires a remote HTTPS MCP endpoint). Use `crawlvet-mcp` in local MCP-capable clients below.

## Run directly

```bash
npx -y crawlvet-mcp@1.0.0
```

Official MCP Registry metadata:

- Registry name: `io.github.shivammodiin/crawlvet`
- Package: `crawlvet-mcp@1.0.0` (`npm`, `stdio`)
- Schema: `2025-12-11` ([`server.json`](https://github.com/shivammodiin/crawlvet/blob/main/server.json)) · Glama metadata: [`glama.json`](https://github.com/shivammodiin/crawlvet/blob/main/glama.json)

## Client configurations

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

Every tool declares `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }` and `additionalProperties: false`, with action-oriented descriptions and parameter examples. Only `check_url` and `diff_urls` set `openWorldHint: true`. Responses are compact JSON capped below `6,400` characters (`MAX_RESPONSE_CHARS = 6400`; `< 2,000` tokens) so agents can call them repeatedly without exhausting context.

| Tool | Required arguments | Optional arguments | Network | Purpose |
| --- | --- | --- | --- | --- |
| `check_url` | `url` (max `2048` chars) | `profile` (`auto\|saas\|publisher\|docs\|ci`) | Yes, public hosts only | Polite v3 check (max 10 GET requests). Returns a compact summary plus an ephemeral in-memory **`snapshotId`** that can be passed directly into `diff_reports` within the same stdio session. |
| `diff_reports` | Either full v3 `CheckReport` objects (`before`, `after`) **or** ephemeral handles (`beforeSnapshotId`, `afterSnapshotId`) | `label` (`<=200` chars), `allowTargetMapping` (`boolean`) | No | Coverage-aware regression diff classifying checks into `REGRESSION`, `IMPROVEMENT`, `COVERAGE_LOST`, `COVERAGE_GAINED`, `UNCHANGED`, or `NOT_COMPARABLE`. |
| `diff_urls` | `beforeUrl`, `afterUrl` (public `http(s)` URLs) | `profile`, `label`, `allowTargetMapping` | Yes, public hosts only | Single-call SSRF-locked live regression diff across two public URLs (for example staging vs production). Permanently rejects `allowLocal` with `-32602`. |
| `check_robots_ai` | `content` (up to `512 KiB`) | `paths` (up to `50` strings), `explain` (`boolean`) | No | 10-bot `robots.txt` matrix (`search_ad`, `ai_search`, `ai_training`), per-path decisions, warnings, sitemaps, and optional `explain: true` winning directive / line traces (including `AdsBot-Google` / `Mediapartners-Google` wildcard ignore). |
| `check_ads_txt` | `content` (up to `128 KiB`) | — | No | `DIRECT`/`RESELLER`/directive counts and up to 30 capped structural issues (syntax lint only). |
| `get_fix_playbook` | `checkId` (integer `1..20`) | — | No | Why the check matters, WordPress/Cloudflare/generic steps, expected re-check signal, and rollback hint. |

### `diff_reports` input contract and error semantics

- Pass either full `CheckReport` v3 objects (from CLI `crawlvet check --format json`) via `before`/`after`, **or** ephemeral session handles returned by `check_url` via `beforeSnapshotId`/`afterSnapshotId`. (Do not pass the raw compact `check_url` summary object as `before`/`after`.)
- Malformed report objects or unknown/expired snapshot IDs return `isError: true` with `{ ok: false, comparable: false, reason: 'INVALID_REPORT' }` (or missing snapshot error).
- Structurally valid but non-comparable diffs (for example target domain mismatch without `allowTargetMapping: true`) return `isError: false` with `comparable: false` (`NOT_COMPARABLE`).

## SSRF and safety guarantees

- **`allowLocal` is permanently forbidden** in this package. Passing `allowLocal` or `allow_local` on any tool is rejected with JSON-RPC `-32602`, and both `check_url` and `diff_urls` always run with `allowLocal: false`. Use the [`crawlvet`](https://www.npmjs.com/package/crawlvet) CLI for loopback preview servers or `./dist` builds.
- Non-`http(s)` schemes, embedded credentials, loopback, private, link-local, metadata, reserved IP ranges, and non-public hostnames are rejected before any network activity (`SSRF_BLOCKED`), with connect-time IP pinning.
- Strictly static HTTP GET only: no JavaScript rendering, no cookies, no file writes, and no WAF/challenge bypass. Unobservable checks stay `UNKNOWN` (never coerced to `PASS`).

## Protocol

- `initialize` returns `{ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'crawlvet-mcp', version: '1.0.0' } }`.
- Supports `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`.
- Unknown methods return `-32601`, invalid params return `-32602`, malformed JSON returns `-32700`.
- Notifications receive no response. `stdout` never carries non-JSON output.

## Links

- Repository: [github.com/shivammodiin/crawlvet](https://github.com/shivammodiin/crawlvet) · [Architecture](https://github.com/shivammodiin/crawlvet/blob/main/ARCHITECTURE.md)
- Offline Compare Workbench: [shivammodiin.github.io/crawlvet/compare/](https://shivammodiin.github.io/crawlvet/compare/)
- Config & CI Builder: [shivammodiin.github.io/crawlvet/config-builder/](https://shivammodiin.github.io/crawlvet/config-builder/)
- CLI & SDK: [`crawlvet`](https://www.npmjs.com/package/crawlvet)

## License

MIT
