# MCP Server & AI Agent Integration

`crawlvet-mcp` is a zero-dependency, strictly read-only Model Context Protocol (MCP) stdio server for CrawlVet. It speaks newline-delimited JSON-RPC 2.0 on stdin/stdout and writes diagnostics to stderr only. Every tool is read-only, and every response is compact JSON sized for small agent context windows.

Related: [README](../README.md) · [Use cases](use-cases.md) · [Checks reference](checks-reference.md) · [CI & SARIF](ci-and-sarif.md)

## Install and run

```bash
npx -y crawlvet-mcp
```

Requires Node.js 22+. The package is `crawlvet-mcp`; the binary is `crawlvet-mcp`. No MCP SDK dependency is required.

### Claude Desktop

Edit `claude_desktop_config.json` (Claude Desktop settings):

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

### Claude Code

Project `.mcp.json`:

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

Or register it from the CLI:

```bash
claude mcp add crawlvet -- npx -y crawlvet-mcp
```

### Cursor

`.cursor/mcp.json`:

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

### OpenCode

`opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "crawlvet": {
      "type": "local",
      "command": ["npx", "-y", "crawlvet-mcp"],
      "enabled": true
    }
  }
}
```

### Codex

Codex reads MCP servers from `~/.codex/config.toml`:

```toml
[mcp_servers.crawlvet]
command = "npx"
args = ["-y", "crawlvet-mcp"]
```

If your Codex client or wrapper consumes JSON MCP config instead, use the same `mcpServers` JSON block shown for Claude Desktop.

## Protocol

- Transport: stdio, newline-delimited JSON-RPC 2.0. `stdout` carries protocol messages only; diagnostics go to `stderr`.
- Default protocol version: `2025-03-26`. `initialize` echoes a valid requested `protocolVersion` and returns `capabilities: { tools: {} }` and `serverInfo: { name: "crawlvet-mcp", version: "1.0.0" }`.
- Supported methods: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`.
- Errors: `-32700` parse error, `-32600` invalid request (including batch arrays, which are rejected), `-32601` unknown method, `-32602` invalid params / unknown tool. Notifications receive no response.
- All tool definitions set `additionalProperties: false` and annotations `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`; `openWorldHint` is `true` only for `check_url`.

## Response budgets

- Per-tool compact JSON target: `MAX_TOOL_TEXT_CHARS = 5800` characters.
- Hard serialized tool-result ceiling: `MAX_RESPONSE_CHARS = 6400` characters. The server deterministically shrinks strings, then arrays, then falls back to `{"truncated":true}` until the payload fits.
- In practice every tool response stays **<2,000 tokens** (well below 6,400 chars plus the small JSON-RPC envelope), so agents can call tools repeatedly without exhausting context.

## The five read-only tools

### 1. `check_url`

Run a live CrawlVet v3 check against a public `http(s)` URL or domain. Makes at most 10 polite GET requests, no JavaScript, no cookies.

Input schema:

```json
{
  "type": "object",
  "properties": {
    "url": {
      "type": "string",
      "description": "Public http(s) URL or domain to check. Private, loopback, link-local and metadata hosts are rejected."
    },
    "profile": {
      "type": "string",
      "enum": ["auto", "saas", "publisher", "docs", "ci"],
      "default": "auto",
      "description": "Check profile: auto, saas, publisher, docs or ci."
    }
  },
  "required": ["url"],
  "additionalProperties": false
}
```

Annotations: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: true`.

Target screening before any network activity:

- Max 2048 characters; scheme-relative `//...` rejected; scheme must be `http:` or `https:` (bare domains get `https://`); embedded credentials rejected.
- Hostnames `localhost`, `metadata`, `metadata.google.internal`, `metadata.goog`, `instance-data`, `kubernetes.default.svc` and suffixes `.localhost`, `.local`, `.internal`, `.lan`, `.home.arpa`, `.localdomain` are rejected.
- IP literals must be public unicast; private, loopback, link-local, reserved and multicast ranges are rejected. Hostnames must contain a dot.
- A blocked target returns a tool result with `isError: true` and payload `{"error":"Blocked target: ...","code":"SSRF_BLOCKED"}`.

Compact response shape:

```json
{
  "target": "https://example.com/",
  "profile": "saas",
  "checkSetVersion": "v3",
  "checkedAt": "2026-12-26T12:00:00.000Z",
  "coverage": "partial",
  "counts": {
    "pass": 12, "warn": 2, "fail": 0, "unknown": 3, "notApplicable": 3,
    "observed": 14, "attention": 2
  },
  "requests": { "used": 8, "max": 10 },
  "checks": [
    { "id": 18, "key": "latency-payload", "status": "WARN", "detail": "Server TTFB ..." },
    { "id": 10, "key": "ad-script", "status": "UNKNOWN", "detail": "no ad script seen in raw HTML; ...", "reason": "js" }
  ],
  "bots": [
    { "bot": "Googlebot", "group": "search_ad", "allow": true },
    { "bot": "GPTBot", "group": "ai_training", "allow": false }
  ],
  "llmsTxt": { "status": "valid_markdown", "title": "Example Docs", "linkCount": 6 },
  "timing": { "serverTtfbMs": 912, "totalTtfbMs": 1474 }
}
```

Detail truncation budgets per check: `FAIL`/`WARN` 240 chars, `UNKNOWN` 160 chars, `PASS` 80 chars, `NOT_APPLICABLE` none. `reason` carries the `unknownReason` when present. `llmsTxt` and `timing` are optional fields.

### 2. `diff_reports`

Compare two CrawlVet v3 `CheckReport` objects completely offline.

Input schema:

```json
{
  "type": "object",
  "properties": {
    "before": { "type": "object", "description": "Baseline CrawlVet v3 CheckReport JSON object." },
    "after": { "type": "object", "description": "New CrawlVet v3 CheckReport JSON object." },
    "label": { "type": "string", "description": "Optional short label recorded on the diff." }
  },
  "required": ["before", "after"],
  "additionalProperties": false
}
```

Annotations: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`.

Validation: `before` and `after` must be non-null JSON objects (arrays rejected); `label` must be ≤200 characters. Returns compact JSON:

```json
{
  "schemaVersion": "1",
  "label": "release-42",
  "comparable": true,
  "reason": "COMPARABLE",
  "domain": "example.com",
  "beforeCheckedAt": "...",
  "afterCheckedAt": "...",
  "summary": {
    "total": 20, "regressions": 0, "improvements": 1, "coverageLost": 0,
    "coverageGained": 0, "unchanged": 19, "notComparable": 0
  },
  "changes": [
    {
      "id": 18, "key": "latency-payload", "classification": "IMPROVEMENT",
      "from": "WARN", "to": "PASS", "reason": "Observed status moved from WARN to PASS."
    }
  ],
  "pageChanges": [
    { "url": "/docs", "field": "noindex", "classification": "REGRESSION", "from": "false", "to": "true" }
  ],
  "botChanges": [
    { "bot": "GPTBot", "classification": "IMPROVEMENT", "from": false, "to": true }
  ]
}
```

`changes` lists only non-`UNCHANGED` checks; `pageChanges` is capped at 20 entries and `botChanges` at 12. Classifications: `REGRESSION`, `IMPROVEMENT`, `COVERAGE_LOST`, `COVERAGE_GAINED`, `NOT_COMPARABLE`. Non-comparable report pairs (invalid report, schema mismatch, check-set mismatch, domain mismatch) return `comparable: false` with empty arrays and `reason` naming the cause.

### 3. `check_robots_ai`

Analyze raw `robots.txt` text offline — no network fetching.

Input schema:

```json
{
  "type": "object",
  "properties": {
    "content": { "type": "string", "description": "Raw robots.txt text (up to 512 KiB)." },
    "paths": {
      "type": "array",
      "items": { "type": "string" },
      "description": "Optional paths to simulate, for example [\"/\", \"/blog\"]."
    }
  },
  "required": ["content"],
  "additionalProperties": false
}
```

Annotations: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`.

Handler limits: `content` must be a string (≤2,000,000 JS characters; the analyzer enforces 512 KiB UTF-8, 20,000 lines, 10,000 rules and 2,048 characters per rule); `paths` accepts up to 50 strings of ≤1024 characters each. Group values in the response are `search_ad`, `ai_search`, `ai_training`.

Response shape:

```json
{
  "ok": true,
  "paths": ["/", "/blog"],
  "bots": [
    { "bot": "Googlebot", "group": "search_ad", "allowHome": true, "allowPaths": { "/": true, "/blog": true } },
    { "bot": "GPTBot", "group": "ai_training", "allowHome": false, "allowPaths": { "/": false, "/blog": false } }
  ],
  "warnings": ["Line 4: ignored a line without a directive name."],
  "sitemaps": ["https://example.com/sitemap.xml"]
}
```

Warnings are capped at 20 entries (160 chars each) and sitemaps at 20 entries. Unparseable or oversized input returns `isError: true` with `{ "ok": false, "reason": "..." }`.

### 4. `check_ads_txt`

Lint raw `ads.txt` text offline — structural lint only, not a seller lookup or authorization check.

Input schema:

```json
{
  "type": "object",
  "properties": {
    "content": { "type": "string", "description": "Raw ads.txt text (up to 128 KiB)." }
  },
  "required": ["content"],
  "additionalProperties": false
}
```

Annotations: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`.

Handler limits: `content` must be a string (≤1,000,000 JS characters; the analyzer enforces 128 KiB UTF-8 and 2,500 lines).

Response shape:

```json
{
  "ok": true,
  "counts": { "direct": 2, "reseller": 1, "directives": 1, "problems": 0 },
  "issuesShown": 0,
  "issuesTruncated": false,
  "issues": []
}
```

Up to 30 issues are returned (`issuesShown` ≤30, `message` ≤160 chars); `issuesTruncated` is true when more problems exist. Oversized or unparseable input returns `isError: true` with `{ "ok": false, "reason": "..." }`.

### 5. `get_fix_playbook`

Return the fix playbook for a CrawlVet check id.

Input schema:

```json
{
  "type": "object",
  "properties": {
    "checkId": {
      "type": "integer",
      "minimum": 1,
      "maximum": 20,
      "description": "Check id from 1 to 20."
    }
  },
  "required": ["checkId"],
  "additionalProperties": false
}
```

Annotations: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`.

`checkId` must be an integer `1`–`20`. Response shape:

```json
{
  "checkId": 3,
  "key": "robots-access",
  "title": "robots.txt reachable; search & ad bots allowed",
  "domain": "Crawl & Indexing",
  "verificationDays": 3,
  "why": "...",
  "steps": [
    { "platform": "cloudflare", "text": "..." },
    { "platform": "wordpress", "text": "..." },
    { "platform": "generic", "text": "..." }
  ],
  "expectedSignal": "...",
  "rollback": "..."
}
```

## Security invariants

1. **`allowLocal` is permanently forbidden in MCP.** Passing `allowLocal` or `allow_local` in tool arguments returns JSON-RPC error `-32602` with the message `allowLocal is permanently forbidden in crawlvet-mcp; local targets are never allowed.` `check_url` always calls `checkTarget(url, { profile, allowLocal: false })`. There is no environment variable, flag or alternate argument that enables local targets in this package.
2. **SSRF stays locked ON.** The MCP layer screens targets before network activity (schemes, credentials, blocked hostnames/suffixes, non-unicast IP literals) and the checker's own transport validates, resolves, screens every resolved address and pins the connection to a validated address at connect time. Loopback, private, link-local, metadata and reserved ranges are blocked.
3. **Strict read-only.** No tool writes files, changes site configuration, fetches arbitrary URLs beyond `check_url`'s single target, or executes scripts. Offline tools (`diff_reports`, `check_robots_ai`, `check_ads_txt`, `get_fix_playbook`) perform zero network operations.
4. **Bounded and polite.** `check_url` performs at most 10 GET requests with the honest `CrawlVet-check/1.0` user agent, no JavaScript and no cookies. WAF challenges, paywalls, budget skips and JavaScript-only signals remain `UNKNOWN` with a `reason`.
5. **Context-safe.** Every result is compact JSON capped under ~6,400 characters and ~2,000 tokens, with deterministic truncation.
6. **Protocol hygiene.** `stdout` carries JSON-RPC messages only; never mix logs into it. Unknown methods return `-32601`, invalid params `-32602`, parse errors `-32700`.

## Agent skill and discovery files

- [SKILL.md](../SKILL.md): an Agent Skills workflow file for coding agents. It describes when to choose the CLI vs MCP vs offline browser tools, safe target rules, how to interpret `PASS`/`WARN`/`FAIL`/`UNKNOWN`/`NOT_APPLICABLE`, before/after diff discipline, and explicit "never claim" rules. Load it into Claude Code, Codex, OpenCode or any harness that supports skill files.
- [llms.txt](../llms.txt): compact discovery index with links to docs, schemas, examples and static tools.
- [llms-full.txt](../llms-full.txt): single-file technical digest of CLI grammar, checks, profiles, schemas, MCP tools, Action inputs, limitations and study numbers.
- Local-only browser tools (zero network calls): [robots.txt 10-bot checker](https://crawlvet.dev/robots-txt-checker/), [ads.txt validator](https://crawlvet.dev/ads-txt-checker/), [playbook reference](https://crawlvet.dev/playbooks/) and the [200-site study](https://crawlvet.dev/study/200-site-crawler-report/).

### Recommended agent loop

1. Call `check_url` with `{"url": "https://example.com", "profile": "auto"}`.
2. Call `get_fix_playbook` for each `FAIL` and `WARN` id.
3. Apply one change (human or agent), then call `check_url` again.
4. Call `diff_reports` with the before and after report objects and verify `coverageLost` is `0`.
5. Report exact statuses and reasons. Never describe an `UNKNOWN` check as passing, never claim a WAF was bypassed, and never claim that `/llms.txt` consumption or ranking impact was proven.
