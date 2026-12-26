# crawlvet-mcp

Read-only MCP stdio server for CrawlVet. Zero MCP SDK dependencies: newline-delimited JSON-RPC 2.0 on stdin/stdout, diagnostics on stderr only.

## Run

```bash
npx -y crawlvet-mcp
```

Example MCP client configuration:

```json
{
  "mcpServers": {
    "crawlvet": {
      "command": "npx",
      "args": ["-y", "crawlvet-mcp"]
    }
  }
}
```

## Tools

| Tool | Required arguments | Network | Purpose |
| --- | --- | --- | --- |
| `check_url` | `url`, optional `profile` | Yes, public hosts only | Polite v3 check (max 10 GET requests). Returns counts, 20 check statuses, 10-bot matrix, `/llms.txt` status and timing. |
| `diff_reports` | `before`, `after` report objects, optional `label` | No | Classifies each check as `REGRESSION`, `IMPROVEMENT`, `COVERAGE_LOST`, `COVERAGE_GAINED`, `UNCHANGED` or `NOT_COMPARABLE`. |
| `check_robots_ai` | `content`, optional `paths` | No | 10-bot robots.txt matrix (`search_ad`, `ai_search`, `ai_training`), per-path decisions, warnings and sitemaps. |
| `check_ads_txt` | `content` | No | DIRECT/RESELLER/directive counts and up to 30 capped structural issues. |
| `get_fix_playbook` | `checkId` (integer 1-20) | No | Why the check matters, WordPress/Cloudflare/generic steps, expected signal and rollback hint. |

## Security invariants

- **`allowLocal` is permanently forbidden** in this package. The argument is rejected with JSON-RPC `-32602`, and `check_url` always calls `checkTarget(url, { profile, allowLocal: false })`.
- Non-`http(s)` schemes, embedded credentials, loopback, private, link-local, metadata, reserved IP ranges and non-public hostnames are rejected before any network activity.
- Every tool declares `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }` plus `openWorldHint` (`true` only for `check_url`).
- Tool responses are compact JSON capped below 6,500 characters (including the JSON-RPC envelope), so agents can call them repeatedly without exhausting context.

## Protocol

- `initialize` returns `{ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'crawlvet-mcp', version: '1.0.0' } }`.
- Supports `initialize`, `notifications/initialized`, `ping`, `tools/list` and `tools/call`.
- Unknown methods return `-32601`, invalid params return `-32602`, malformed JSON returns `-32700`.
- Notifications receive no response. `stdout` never carries non-JSON output.

## License

MIT
