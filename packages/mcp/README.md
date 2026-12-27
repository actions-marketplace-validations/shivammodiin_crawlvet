# crawlvet-mcp

Read-only MCP stdio server for CrawlVet. Zero MCP SDK dependencies: newline-delimited JSON-RPC 2.0 on `stdin`/`stdout`, diagnostics on `stderr` only.

Requires Node.js `>=22.14.0`.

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

## The 5 read-only tools

Every tool declares `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }` and `additionalProperties: false`, with action-oriented descriptions and parameter examples. Only `check_url` sets `openWorldHint: true`. Responses are compact JSON capped below `6,400` characters (`MAX_RESPONSE_CHARS = 6400`; target `5,800` chars) so agents can call them repeatedly without exhausting context.

| Tool | Required arguments | Optional arguments | Network | Purpose |
| --- | --- | --- | --- | --- |
| `check_url` | `url` (max `2048` chars) | `profile` (`auto\|saas\|publisher\|docs\|ci`) | Yes, public hosts only | Polite v3 check (max 10 GET requests). Returns a compact summary (`CompactCheckReport`, omitting `schemaVersion`, `domain`, `results`, `pages`, `robots` for token budget). **Not** accepted by `diff_reports` — use CLI `crawlvet check --format json` for full `CheckReport` v3 JSON. |
| `diff_reports` | `before`, `after` (full v3 `CheckReport` objects) | `label` (`<=200` chars) | No | Compares two full `CheckReport` v3 JSON files from `crawlvet check --format json` (do **not** pass `check_url` compact output). Classifies each check as `REGRESSION`, `IMPROVEMENT`, `COVERAGE_LOST`, `COVERAGE_GAINED`, `UNCHANGED`, or `NOT_COMPARABLE`. |
| `check_robots_ai` | `content` (up to `512 KiB`) | `paths` (up to `50` strings, `<=1024` chars each) | No | 10-bot `robots.txt` matrix (`search_ad`, `ai_search`, `ai_training`), per-path decisions, warnings, and sitemaps. |
| `check_ads_txt` | `content` (up to `128 KiB`) | — | No | `DIRECT`/`RESELLER`/directive counts and up to 30 capped structural issues (syntax lint only). |
| `get_fix_playbook` | `checkId` (integer `1..20`) | — | No | Why the check matters, WordPress/Cloudflare/generic steps, expected re-check signal, and rollback hint. |

### `diff_reports` input contract and error semantics

- `check_url` returns `CompactCheckReport` to stay comfortably within token budgets; it omits `schemaVersion`, `domain`, `results`, `pages`, and `robots`. To diff two live checks, save full `CheckReport` v3 JSON with `crawlvet check <url> --format json --out before.json` / `after.json` and pass those objects to `diff_reports`.
- Malformed report objects return `isError: true` with `{ ok: false, comparable: false, reason: 'INVALID_REPORT' }`.
- Structurally valid but non-comparable diffs (for example target domain or check-set version mismatches) return `isError: false` with `comparable: false` (`NOT_COMPARABLE`).

## SSRF and safety guarantees

- **`allowLocal` is permanently forbidden** in this package. Passing `allowLocal` or `allow_local` is rejected with JSON-RPC `-32602`, and `check_url` always calls `checkTarget(url, { profile, allowLocal: false })`. Use the [`crawlvet`](https://www.npmjs.com/package/crawlvet) CLI for loopback preview servers.
- Non-`http(s)` schemes, embedded credentials, loopback, private, link-local, metadata, reserved IP ranges, and non-public hostnames are rejected before any network activity (`SSRF_BLOCKED`).
- Strictly static HTTP GET only: no JavaScript rendering, no cookies, no file writes, and no WAF/challenge bypass. Unobservable checks stay `UNKNOWN` (never coerced to `PASS`).

## Protocol

- `initialize` returns `{ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'crawlvet-mcp', version: '1.0.0' } }`.
- Supports `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`.
- Unknown methods return `-32601`, invalid params return `-32602`, malformed JSON returns `-32700`.
- Notifications receive no response. `stdout` never carries non-JSON output.

## Links

- Repository: [github.com/shivammodiin/crawlvet](https://github.com/shivammodiin/crawlvet)
- Offline Compare UI: [shivammodiin.github.io/crawlvet/compare/](https://shivammodiin.github.io/crawlvet/compare/)
- CLI & SDK: [`crawlvet`](https://www.npmjs.com/package/crawlvet)

## License

MIT
