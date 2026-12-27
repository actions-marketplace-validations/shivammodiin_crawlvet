# Security Policy

**Report a vulnerability privately:** <https://github.com/shivammodiin/crawlvet/security/advisories/new>

No personal email address is used for security reports; GitHub Private Vulnerability Reporting is the sole supported channel.

## Supported versions

| Version | Supported |
| --- | --- |
| `1.x` (current major) | Yes |
| Older pre-release snapshots | No |

## Reporting a vulnerability

Please submit reports through GitHub's **Private Vulnerability Reporting** form (<https://github.com/shivammodiin/crawlvet/security/advisories/new>, or Security → Advisories → Report a vulnerability). That creates a private advisory visible only to you and the CrawlVet maintainers.

- Do **not** open a public GitHub issue, discussion, or pull request with exploit details, proof-of-concept payloads against third-party targets, or credential material.
- Include: affected package or file, version/commit, environment (Node version, OS), a minimal reproduction against a target you own, observed behavior, expected behavior, and the security impact you believe it has.
- If you are unsure whether something is in scope, report it privately anyway.
- Maintainers will acknowledge the report in the GitHub advisory thread, ask follow-up questions there, and coordinate disclosure after a fix is available.

## Threat model summary

CrawlVet makes outbound HTTP(S) GET requests to user-supplied targets from the CLI, GitHub Action, and MCP server. The threat model centers on **server-side request forgery (SSRF)**, **unsafe target selection**, **untrusted repository configuration**, **resource exhaustion**, and **unintended data disclosure**.

### Protections in place

- **SSRF connect-time IP pinning (including Node 24 lookup pinning).** Every URL is parsed and validated; the host is resolved; **all** resolved addresses are screened; the connection is pinned to a validated address via the `undici` transport lookup hook (supporting Node 24 `autoSelectFamily` `{ all: true }` lookups), closing the DNS-rebinding window between resolution and connect.
- **Blocked address ranges.** Loopback, private, link-local, carrier-grade NAT, cloud metadata endpoints (`169.254.169.254`), multicast, reserved, and other non-public ranges are blocked. Redirects (maximum `5`) are re-validated and re-screened at every hop; DNS failures are never bypassed.
- **Loopback-only opt-in for the CLI.** `--allow-local` (and `allowLocal: true` in the library API) permits only the exact loopback hosts `localhost`, `127.0.0.1`, and `[::1]` and only when **every** resolved address is loopback. Metadata and all other non-public ranges remain blocked in local mode.
- **MCP is permanently locked strict.** `crawlvet-mcp` rejects `allowLocal` / `allow_local` arguments with JSON-RPC `-32602`, and both `check_url` and `diff_urls` always pass `allowLocal: false`. Ephemeral `snapshotId` handles live strictly in process memory for the active stdio session. There is no local-target escape hatch in the MCP package.
- **Config v1 forbidden security keys.** `schemas/config.v1.schema.json` enforces `additionalProperties: false` and `validateConfig()` rejects security-weakening keys (`allowLocal`, `allow_local`, `ssrf`, `disableSsrf`, `bypassRobots`, `ignoreRobots`, `maxRequests`, `headers`, `cookies`, `proxy`, `userAgent`, `timeout`, `followRedirects`, `insecure`, `rejectUnauthorized`, and prototype-pollution keys) with exit code `2`. Untrusted pull-request configs cannot weaken SSRF, loopback, robots, or request-budget guards.
- **Read-only bounded GETs and offline `./dist` audits.** Live checks issue GET requests only (no writes, no cookies, no script execution), with an honest `CrawlVet-check/1.0` user agent, a hard ceiling of `10` physical requests per run (redirect hops count), a `10 s` per-request timeout, a `30 s` per-run deadline, `1 s` per-host pacing (`25 ms` for loopback), and size caps (`2 MiB` HTML; `512 KiB` each for `robots.txt`, `ads.txt`, and `/llms.txt`; `1 MiB` sitemaps). Offline static directory audits (`check ./dist`) perform `0` network requests.
- **Decompression caps.** `gzip`, `x-gzip`, `deflate`, `br`, and `.gz` sitemap bodies are decoded with output-length caps so decompression bombs are refused.
- **Minimal GitHub Action permissions.** `shivammodiin/crawlvet@v1` defaults `comment-on-pr` to `'false'` so workflows run with `contents: read`; `pull-requests: write` is only needed when the repository owner explicitly opts into PR comments.
- **Zero telemetry and strict HTML CSP.** The CLI, MCP server, portable HTML reports (`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';`, `0` `<script>`), and static site make no analytics, phone-home, or third-party asset requests.
- **Evidence sanitization.** Reports omit page bodies, query strings, arbitrary script URLs, and full publisher IDs (last 4 characters only).
- **MCP protocol hygiene.** `stdout` carries JSON-RPC messages only; diagnostics go to `stderr`. Responses are compact and size-capped under `6,400` characters.

### Out of scope

- Attacks that require modifying the target site, the user's machine, or the installed Node runtime.
- Findings about third-party sites you do not own or lack authorization to test. This project accepts reports about CrawlVet's own code and behavior, not vulnerability claims about arbitrary scanned sites.
- Volumetric denial of service, WAF bypass efficacy claims, or bypassing access controls on systems you do not own.
- Bot-challenge, CAPTCHA, or WAF responses being reported as `UNKNOWN`; that is intended behavior, not a vulnerability.
- Missing JavaScript rendering, missing ad-script visibility, or missing rich-result eligibility; these are documented limitations, not security bugs.
- Vulnerabilities in optional third-party MCP clients or CI providers, which should be reported to those projects.

## Safe harbor and good-faith research

Test only against systems you own or are authorized to test. When reporting, avoid accessing, modifying, or exfiltrating other users' data, avoid persistence, and avoid destructive or denial-of-service actions. Coordinated private disclosure through GitHub Security Advisories (<https://github.com/shivammodiin/crawlvet/security/advisories/new>) is appreciated.

## Dependency and supply-chain notes

The workspace pins shared dependency versions in `pnpm-workspace.yaml` (`undici`, `htmlparser2`, `fast-xml-parser`, `ipaddr.js`, `robots-parser`, `typescript`, `vitest`, `@biomejs/biome`, `fast-check`) with overrides for transitive packages. Keep lockfile updates explicit in pull requests and never disable signature or TLS verification.
