# MCP Server (`crawlvet-mcp@1.0.0`)

`crawlvet-mcp` is a zero-dependency, strictly read-only Model Context Protocol (MCP) stdio server (`server.json` registry name: `io.github.shivammodiin/crawlvet`, Glama metadata: [glama.json](../glama.json)). It speaks newline-delimited JSON-RPC 2.0 on stdin/stdout and logs diagnostics to stderr only.

Requires Node.js `>=22.14.0`.

> **Compatibility note:** `crawlvet-mcp` is a **local stdio** MCP server. It does **not** provide one-click installation in hosted ChatGPT (which requires a remote HTTPS MCP endpoint). Use it in local MCP-capable clients listed below.

Run `npx -y crawlvet-mcp@1.0.0` in a local stdio client. Verify the package and transport in the [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.shivammodiin%2Fcrawlvet/versions/latest).

[CLI and SDK on npm](https://www.npmjs.com/package/crawlvet) · [MCP server on npm](https://www.npmjs.com/package/crawlvet-mcp) · [Glama](https://glama.ai/mcp/servers/shivammodiin/crawlvet) · [MCP Servers](https://mcpservers.org/servers/shivammodiin/crawlvet) · [GitHub Marketplace](https://github.com/marketplace/actions/crawlvet) · [LibHunt](https://www.libhunt.com/r/crawlvet)

## Client configurations

### Claude Desktop, Cursor, Windsurf, and Claude Code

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

## The 6 read-only tools

Every tool sets `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `additionalProperties: false`, with action-oriented descriptions and parameter examples. Only `check_url` and `diff_urls` set `openWorldHint: true`. Responses are compact JSON capped below `6,400` characters (`< 2,000` tokens).

| Tool | Required args | Optional args | Network |
| --- | --- | --- | --- |
| `check_url` | `url` (public `http(s)` URL or domain) | `profile` (`auto\|saas\|publisher\|docs\|ci`) | Public `http(s)` only, max `10` GETs; returns ephemeral in-memory **`snapshotId`** |
| `diff_reports` | Either full `CheckReport` v3 objects (`before`, `after`) **or** ephemeral handles (`beforeSnapshotId`, `afterSnapshotId`) | `label` (`<=200` chars), `allowTargetMapping` (`boolean`) | None |
| `diff_urls` | `beforeUrl`, `afterUrl` (public `http(s)` URLs) | `profile`, `label`, `allowTargetMapping` | Public `http(s)` only (`allowLocal` permanently rejected `-32602`) |
| `check_robots_ai` | `content` (raw text, up to `512 KiB`) | `paths` (up to `50` strings), `explain` (`boolean`) | None |
| `check_ads_txt` | `content` (raw text, up to `128 KiB`) | — | None |
| `get_fix_playbook` | `checkId` (integer `1..20`) | — | None |

### `diff_reports` input contract & error semantics

- Pass either full `CheckReport` v3 objects (from CLI `crawlvet check --format json`) via `before`/`after`, **or** ephemeral `snapshotId` handles returned by `check_url` in the current stdio session via `beforeSnapshotId`/`afterSnapshotId`.
- Malformed report objects or unknown snapshot IDs return `isError: true` with `{ ok: false, comparable: false, reason: 'INVALID_REPORT' }` (or missing snapshot error).
- Structurally valid but non-comparable diffs (for example domain mismatch without `allowTargetMapping: true`) return `isError: false` with `comparable: false` (`NOT_COMPARABLE`).

## Security invariants

- **SSRF protection is locked ON.** Targets are screened before any network call (non-`http(s)` schemes, credentials, loopback/local/metadata hostnames, and non-unicast IP literals are rejected with `SSRF_BLOCKED`), and the checker pins resolved public IPs at connect time.
- **`allowLocal` is permanently forbidden.** Passing `allowLocal` or `allow_local` on any tool returns JSON-RPC error `-32602`, and both `check_url` and `diff_urls` always pass `allowLocal: false`. Use the CLI for local previews or `./dist` builds.
- **Strict read-only.** No tool writes files, alters sites, bypasses WAFs, executes JavaScript, or sends cookies.

## Recommended agent workflows

### 1. Single-call live regression diff (`diff_urls`)

Call `diff_urls` with `{ "beforeUrl": "https://staging.example.com", "afterUrl": "https://example.com", "allowTargetMapping": true, "label": "pre-cutover" }`, then call `get_fix_playbook` for any `REGRESSION` or `COVERAGE_LOST` check ID.

### 2. Two-step session diff (`check_url` → `snapshotId` → `diff_reports`)

1. Call `check_url` before a change and note the returned `snapshotId` (for example `snap_...`).
2. After deploying, call `check_url` again to get the second `snapshotId`.
3. Call `diff_reports` with `{ "beforeSnapshotId": "<before>", "afterSnapshotId": "<after>", "label": "release-42" }` and verify `coverageLost` is `0`.
4. Call `get_fix_playbook` for any `REGRESSION` or `COVERAGE_LOST` check ID and report exact statuses and `UNKNOWN` reasons without treating `UNKNOWN` as `PASS`.

### 3. Offline policy debugging (`check_robots_ai` + `check_ads_txt`)

Call `check_robots_ai` with `{ "content": "...", "paths": ["/", "/docs", "/api"], "explain": true }` to retrieve exact winning directives, line numbers, matched groups, and `AdsBot-Google`/`Mediapartners-Google` wildcard-ignore traces.

See also [SKILL.md](../SKILL.md), [llms.txt](../llms.txt), [llms-full.txt](../llms-full.txt), [ARCHITECTURE.md](../ARCHITECTURE.md), and [server.json](../server.json).
