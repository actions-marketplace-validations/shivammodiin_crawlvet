# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| `1.x` (current major) | Yes |
| Older pre-release snapshots | No |

## Reporting a vulnerability

Please use GitHub's **Private Vulnerability Reporting** in the repository Security tab (Security → Advisories → Report a vulnerability). That creates a private advisory visible only to you and the CrawlVet maintainers.

- Do **not** open a public GitHub issue, discussion or pull request with exploit details, proof-of-concept payloads against third-party targets, or credential material.
- Include: affected package or file, version/commit, environment (Node version, OS), a minimal reproduction against a target you own, observed behavior, expected behavior and the security impact you believe it has.
- If you are unsure whether something is in scope, report it privately anyway.
- Maintainers will acknowledge the report in the GitHub advisory thread, ask follow-up questions there, and coordinate disclosure after a fix is available.

No personal email address is provided for security reports; GitHub private vulnerability reporting is the supported channel.

## Threat model summary

CrawlVet makes outbound HTTP(S) GET requests to user-supplied targets from the CLI and the MCP server. The threat model centers on **server-side request forgery (SSRF)**, **unsafe target selection**, **resource exhaustion** and **unintended data disclosure**.

### Protections in place

- **SSRF connect-time IP pinning.** Every URL is parsed and validated; the host is resolved; **all** resolved addresses are screened; the connection is pinned to a validated address via the transport lookup hook, closing the DNS-rebinding window between resolution and connect.
- **Blocked address ranges.** Loopback, private, link-local, carrier-grade NAT, metadata endpoints, multicast, reserved and other non-public ranges are blocked. Redirects (maximum 5) are re-validated and re-screened at every hop; DNS failures are not bypassed.
- **Loopback-only opt-in for the CLI.** `--allow-local` (and `allowLocal: true` in the library API) permits only the exact loopback hosts `localhost`, `127.0.0.1` and `[::1]` and only when **every** resolved address is loopback. Metadata and all other non-public ranges remain blocked in local mode.
- **MCP is permanently locked strict.** `crawlvet-mcp` rejects `allowLocal` / `allow_local` arguments with JSON-RPC `-32602` and always calls `checkTarget(url, { profile, allowLocal: false })`. There is no local-target escape hatch in the MCP package.
- **Read-only bounded GETs.** Live checks issue GET requests only (no writes, no cookies, no script execution), with an honest `CrawlVet-check/1.0` user agent, a hard ceiling of 10 physical requests per run (redirect hops count), a 10-second per-request timeout, a 30-second per-run deadline, 1-second per-host pacing (25 ms for loopback) and size caps (2 MiB HTML; 512 KiB each for `robots.txt`, `ads.txt` and `/llms.txt`; 1 MiB sitemaps).
- **Decompression caps.** `gzip`, `x-gzip`, `deflate`, `br` and `.gz` sitemap bodies are decoded with output-length caps so decompression bombs are refused.
- **Zero telemetry.** The CLI, MCP server and website make no analytics, phone-home or third-party asset requests. The only outbound requests are the checked target's own URLs (for `check`, `robots <url>`, and MCP `check_url`). Browser tools are local-only.
- **Evidence sanitization.** Reports omit page bodies, query strings, arbitrary script URLs and full publisher IDs (last 4 characters only).
- **MCP protocol hygiene.** `stdout` carries JSON-RPC messages only; diagnostics go to `stderr`. Responses are compact and size-capped.

### Out of scope

- Attacks that require modifying the target site, the user's machine, or the installed Node runtime.
- Findings about third-party sites you do not own or lack authorization to test. This project accepts reports about CrawlVet's own code and behavior, not vulnerability claims about arbitrary scanned sites.
- Volumetric denial of service, WAF bypass efficacy claims, or bypassing access controls on systems you do not own.
- Bot-challenge, CAPTCHA or WAF responses being reported as `UNKNOWN`; that is intended behavior, not a vulnerability.
- Missing JavaScript rendering, missing ad-script visibility or missing rich-result eligibility; these are documented limitations, not security bugs.
- Vulnerabilities in optional third-party MCP clients or CI providers, which should be reported to those projects.

## Safe harbor and good-faith research

Test only against systems you own or are authorized to test. When reporting, avoid accessing, modifying or exfiltrating other users' data, avoid persistence, and avoid destructive or denial-of-service actions. Coordinated private disclosure through GitHub Security Advisories is appreciated.

## Dependency and supply-chain notes

The workspace pins shared dependency versions in `pnpm-workspace.yaml` (`undici`, `htmlparser2`, `fast-xml-parser`, `ipaddr.js`, `robots-parser`, `typescript`, `vitest`, `@biomejs/biome`, `fast-check`) with overrides for transitive packages. Keep lockfile updates explicit in pull requests and never disable signature or TLS verification.
