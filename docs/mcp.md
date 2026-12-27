# MCP Server (`crawlvet-mcp@1.0.0`)

`crawlvet-mcp` is a zero-dependency, strictly read-only Model Context Protocol (MCP) stdio server (`server.json` registry name: `io.github.shivammodiin/crawlvet`, Glama metadata: [glama.json](../glama.json)). It speaks newline-delimited JSON-RPC 2.0 on stdin/stdout and logs diagnostics to stderr only.

Requires Node.js `>=22.14.0`.

> **Compatibility note:** `crawlvet-mcp` is a **local stdio** MCP server. It does **not** provide one-click installation in hosted ChatGPT (which requires a remote HTTPS MCP endpoint). Use it in local MCP-capable clients listed below.

## Client configurations

### Claude Desktop, Cursor, and Windsurf

Claude Desktop (`claude_desktop_config.json`), Cursor (`.cursor/mcp.json`), Windsurf (`mcp_config.json`), and Claude Code (`.mcp.json`) use `mcpServers`:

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

### Codex CLI (`~/.codex/config.toml`)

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

## The 5 read-only tools

Every tool sets `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `additionalProperties: false`, with action-oriented descriptions and parameter examples. Only `check_url` sets `openWorldHint: true`. Responses are compact JSON capped below `6,400` characters (`MAX_RESPONSE_CHARS = 6400`; target `5,800` chars).

| Tool | Required args | Optional args | Network |
| --- | --- | --- | --- |
| `check_url` | `url` (public `http(s)` URL or domain) | `profile` (`auto\|saas\|publisher\|docs\|ci`) | Public `http(s)` only, max `10` GETs |
| `diff_reports` | `before`, `after` (full `CheckReport` v3 JSON objects, not `check_url` compact output) | `label` (`<=200` chars) | None |
| `check_robots_ai` | `content` (raw text, up to `512 KiB`) | `paths` (up to `50` strings) | None |
| `check_ads_txt` | `content` (raw text, up to `128 KiB`) | — | None |
| `get_fix_playbook` | `checkId` (integer `1..20`) | — | None |

### `diff_reports` error semantics

- Malformed report objects return `isError: true` with `{ ok: false, comparable: false, reason: 'INVALID_REPORT' }`.
- Structurally valid but non-comparable diffs (for example domain or check-set version mismatches) return `isError: false` with `comparable: false` (`NOT_COMPARABLE`).

## Security invariants

- **SSRF protection is locked ON.** Targets are screened before any network call (non-`http(s)` schemes, credentials, loopback/local/metadata hostnames, and non-unicast IP literals are rejected with `SSRF_BLOCKED`), and the checker pins resolved public IPs at connect time.
- **`allowLocal` is permanently forbidden.** Passing `allowLocal` or `allow_local` returns JSON-RPC error `-32602`. There is no flag or environment variable to enable loopback targets in MCP; use the CLI for local previews.
- **Strict read-only.** No tool writes files, alters sites, bypasses WAFs, executes JavaScript, or sends cookies.

## Recommended agent workflows

> **Important contract distinction:** `check_url` returns a `CompactCheckReport` (optimized for agent token budget), **not** the full `CheckReport` v3 JSON required by `diff_reports`. Passing `check_url` output into `diff_reports` returns `isError: true` with `INVALID_REPORT`.

### Quick triage loop (MCP only)

1. Call `check_url` with `{"url": "https://example.com", "profile": "auto"}`.
2. Call `check_robots_ai` and `check_ads_txt` directly if you have local or draft `robots.txt` / `ads.txt` text to inspect offline.
3. Call `get_fix_playbook` for each `FAIL` or `WARN` check ID.
4. Report exact statuses and `UNKNOWN` reasons without treating `UNKNOWN` as `PASS`.

### Regression diff loop (CLI full v3 JSON → MCP `diff_reports`)

1. Capture full `CheckReport` v3 JSON before the change: `npx crawlvet@1.0.0 check https://example.com --format json > before.json`.
2. Apply one site change and capture full v3 JSON again: `npx crawlvet@1.0.0 check https://example.com --format json > after.json`.
3. Pass the parsed full `CheckReport` v3 objects from `before.json` and `after.json` into `diff_reports` with `{ before, after, label }` and verify `coverageLost` is `0`.
4. Call `get_fix_playbook` for any `REGRESSION` or `COVERAGE_LOST` check ID and report exact statuses and `UNKNOWN` reasons without treating `UNKNOWN` as `PASS`.

See also [SKILL.md](../SKILL.md), [llms.txt](../llms.txt), [llms-full.txt](../llms-full.txt), and [server.json](../server.json).
