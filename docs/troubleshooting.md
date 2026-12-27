# Troubleshooting

## Exit code reference

| Code | Cause | Fix |
| --- | --- | --- |
| `0` | Clean, or below `--fail-on` threshold | Expected. `UNKNOWN` and `NOT_APPLICABLE` never trigger exit `3`. |
| `1` | Runtime error | Verify file paths, permissions, valid JSON in input reports, and DNS/network reachability. |
| `2` | Invalid CLI usage or config | Check flag spelling, enum values, required positional args, or validate `crawlvet.config.json` against [schemas/config.v1.schema.json](../schemas/config.v1.schema.json). |
| `3` | Policy threshold triggered | Inspect `FAIL`/`WARN` checks, `REGRESSION`/`COVERAGE_LOST` transitions, or `expect.*` violations printed to stderr. |

## WAF / challenge responses returning `UNKNOWN` (`reason=waf`)

HTTP `202`, `403`, `429`, or `503` responses with bot-challenge markers (Cloudflare, Akamai, DataDome, PerimeterX/HUMAN, Imperva, Sucuri, AWS WAF, Vercel, CloudFront `202`) become `UNKNOWN` with `reason=waf`. CrawlVet does not spoof browsers, send cookies, or bypass challenges.

Options:

- Run CrawlVet inside CI against a loopback preview (`--allow-local`) before deploying.
- Allowlist your own honest `CrawlVet-check/1.0 (+https://your-site.example/bot)` user agent only if your origin policy supports it.
- Treat `UNKNOWN` as unobserved evidence — never rewrite it as `PASS`.

## `COVERAGE_LOST` failing `crawlvet diff`

`diff --fail-on regression` exits `3` when a previously observed check (`PASS`, `WARN`, or `FAIL`) turns into `UNKNOWN` or `NOT_APPLICABLE`. That prevents a newly introduced WAF block or timeout from masking a regression as a recovery.

If you explicitly want to tolerate coverage loss in CI while still gating on observed regressions, set `"policy": { "coverageLoss": "ignore" }` in `crawlvet.config.json`.

## `DOMAIN_MISMATCH` / `NOT_COMPARABLE` in `diff`

By default, `diff` compares reports only when schema version, check-set version (`v3`), and normalized domain match. To compare staging against production intentionally, pass `--allow-target-mapping`.

## SSRF blocks and loopback preview errors

- CLI checks reject loopback (`localhost`, `127.0.0.1`, `[::1]`) unless `--allow-local` is passed.
- Even with `--allow-local`, private RFC1918, link-local, cloud metadata (`169.254.169.254`), reserved, and multicast addresses stay blocked.
- In `crawlvet-mcp`, `allowLocal` / `allow_local` is permanently rejected with JSON-RPC `-32602` (`SSRF_BLOCKED` for non-public targets). Use the CLI for local previews.

### Localhost recipe (`--allow-local`)

Running `crawlvet check http://127.0.0.1:3000` without `--allow-local` keeps Checker v3 JSON, HTML, SARIF, and Markdown output pure on `stdout` (recording `UNKNOWN` with reason `ssrf`) and prints a one-line hint to `stderr` (suppressed by `--quiet` / `-q`).

To check a local preview server explicitly, pass `--allow-local`:

```bash
crawlvet check http://127.0.0.1:3000 --allow-local --fail-on fail
```

## `robots.txt` blocks our checker

CrawlVet obeys `robots.txt` for `CrawlVet-check/1.0`. If a site disallows `CrawlVet-check` (or `*`), sampled pages are recorded as not fetched rather than fetched anyway.

## `ads.txt` or analytics showing `UNKNOWN` (`reason=js`)

Static HTML alone cannot confirm JavaScript-injected ad wrappers, analytics tags, or CMP/TCF consent libraries. In the Dec 26, 2026 200-site study, ad wrapper checks were `UNKNOWN` on `93.0%` (`186/200`) and consent/CMP checks on `95.5%` (`191/200`) of sites. Verify runtime script loading separately in a real browser if needed.

## Windows PowerShell encoding (BOM)

CLI file and stdin readers (`diff`, `--config`, `robots`, `ads`, `render`, `batch`, and stdin `-`) automatically decode UTF-8, UTF-8 BOM, UTF-16 LE BOM, and UTF-16 BE BOM. The offline browser [`/compare/`](https://shivammodiin.github.io/crawlvet/compare/) tool uses the same BOM-safe byte decoding (`File.arrayBuffer()` + `TextDecoder`), so PowerShell `Set-Content` / `Out-File` snapshots load without manual conversion.

## Config validation errors (exit `2`)

Common causes:

- Unknown key (a valid optional `"$schema"` non-empty string up to `512` chars is accepted and ignored at runtime; any other unknown key or invalid `$schema` exits `2`).
- Running `crawlvet init` when the output file already exists without `--force`.
- `expect.indexablePaths` containing a path not listed in `criticalPaths`.
- `ignore[].reason` shorter than `8` characters or longer than `240` characters after trimming.
- Forbidden security keys (`allowLocal`, `headers`, `cookies`, `maxRequests`, `bypassRobots`, etc.).

Next: [Configuration](configuration.md) · [Checks](checks.md) · [MCP](mcp.md)
