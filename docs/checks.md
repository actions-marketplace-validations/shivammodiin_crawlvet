# Checks (`v3`, IDs `1–20`)

Every check ID maps to a permanent key, domain, and SARIF 2.1.0 rule (`CV001`–`CV020`). Anchors match SARIF `helpUri` (`docs/checks.md#<key>`). Statuses are `PASS`, `WARN`, `FAIL`, `UNKNOWN`, or `NOT_APPLICABLE`. `UNKNOWN` is never promoted to `PASS`.

In offline static build-directory mode (`crawlvet check ./dist --base-url https://example.com`, `observationMode: 'local-files'`, `requestsUsed: 0`), local HTML, `robots.txt`, `sitemap.xml`, and `ads.txt` checks evaluate deterministically while network-only transport checks (`#1`, `#2`, `#13`, `#14`, `#18`) report `NOT_APPLICABLE`.

Domains: **A** Monetization & Ad Stack · **B** Crawl & Indexing · **C** Security & Transport · **D** Performance & Metadata.

Machine schemas: [report.v3.schema.json](../schemas/report.v3.schema.json) · [diff.v1.schema.json](../schemas/diff.v1.schema.json) · [config.v1.schema.json](../schemas/config.v1.schema.json) · [Architecture](../ARCHITECTURE.md).

---

<a id="homepage-https"></a>
## 1. `homepage-https` (`CV001` · Domain C)
**Homepage over HTTPS (200, ≤2 redirects)**

- `PASS`: final URL is HTTPS, status `200`, and `<=2` redirects (in loopback local mode, `http://` with `200` and `<=2` redirects passes).
- `FAIL`: final URL is not HTTPS (non-local).
- `WARN`: HTTPS with non-`200` status or `>2` redirects.
- `NOT_APPLICABLE`: offline `local-files` (`./dist`) mode.
- `UNKNOWN`: WAF challenge (`waf`), paywall (`paywall`), or fetch error.

<a id="host-canonicalization"></a>
## 2. `host-canonicalization` (`CV002` · Domain B)
**www/non-www and http→https consistent**

- `NOT_APPLICABLE`: loopback local mode or offline `local-files` (`./dist`) mode.
- `PASS`: `http://` redirects to the canonical HTTPS host and sibling `www`/apex redirects there or has no DNS record.
- `WARN`: `http://` or sibling host serves `200` without redirecting or redirects to another host.
- `UNKNOWN`: canonical host unknown, off-site redirect, or probe skipped for budget.

<a id="robots-access"></a>
## 3. `robots-access` (`CV003` · Domain B)
**robots.txt reachable; search & ad bots allowed**

- Only Search/Ad bots (`Googlebot`, `AdsBot-Google`, `Mediapartners-Google`) drive the verdict (`AdsBot-Google` and `Mediapartners-Google` ignore `*` unless named explicitly). AI Search and AI Training tokens are context/informational only. See [robots-and-ai-crawlers.md](robots-and-ai-crawlers.md).
- `PASS`: parsed and Search/Ad bots allowed (`404`/`410` and empty `200` are allow-all `PASS`).
- `WARN`: Search/Ad bot disallowed on a sampled path, or malformed/unparseable file.
- `UNKNOWN`: `waf`, `paywall`, `budget`, or fetch failure.

<a id="sitemap-reachable"></a>
## 4. `sitemap-reachable` (`CV004` · Domain B)
**Sitemap found and reachable**

- Prefers the first same-host `Sitemap:` directive in `robots.txt`, else `/sitemap.xml`. Never probes unrelated hosts.
- `PASS`: reachable and parsed as `urlset` or `index`.
- `WARN`: missing, unparseable, or unreachable without an `unknownReason`.
- `UNKNOWN`: `waf`, `paywall`, `budget`, or transport/SSRF failure.

<a id="sample-status"></a>
## 5. `sample-status` (`CV005` · Domain B)
**Sampled pages return 200**

- `PASS`: every fetched sampled page returned `200`.
- `WARN`: at least one fetched page returned non-`200`.
- `UNKNOWN`: no pages sampled, robots-blocked, or transport/WAF/budget failure.

<a id="sample-indexability"></a>
## 6. `sample-indexability` (`CV006` · Domain B)
**No unexpected noindex (meta tag or X-Robots-Tag)**

- `PASS`: no `noindex` meta tag or `X-Robots-Tag` observed on sampled HTML pages.
- `WARN`: `noindex` observed on at least one sampled page.
- `UNKNOWN`: no usable sampled HTML.

<a id="canonical-host"></a>
## 7. `canonical-host` (`CV007` · Domain B)
**Canonicals point to the same host / sensible URL**

- `PASS`: usable pages have no canonical issues (same-host or absent).
- `WARN`: off-host, invalid, or missing canonical on a usable page.
- `UNKNOWN`: no usable sampled HTML.

<a id="ads-txt-reachable"></a>
## 8. `ads-txt-reachable` (`CV008` · Domain A)
**ads.txt reachable**

- Gated on `effectiveProfile === 'publisher'` or raw-HTML ad signals.
- Not monetization-active: non-empty `ads.txt` → `PASS`; absent/`404`/empty → `NOT_APPLICABLE`.
- Monetization-active: reachable with records → `PASS`; empty or absent/`404` → `WARN`.
- `UNKNOWN`: `waf`, `paywall`, `budget`, or fetch failure.

<a id="ads-txt-publisher"></a>
## 9. `ads-txt-publisher` (`CV009` · Domain A)
**ads.txt has the Google line for the pub ID on the pages**

- Compares the last 4 characters of any AdSense publisher ID observed in raw HTML against `google.com` lines in `ads.txt` (never prints full publisher IDs).
- `PASS`: matching line found.
- `WARN`: ID observed without matching line (or managed redirect requiring manual review).
- `NOT_APPLICABLE`: no publisher ID in raw HTML and no monetization signals.
- `UNKNOWN`: `ads.txt` fetch blocked/failed or no usable HTML when signals exist.

<a id="ad-script"></a>
## 10. `ad-script` (`CV010` · Domain A)
**Ad script seen on sampled pages**

- `PASS`: AdSense or recognized ad-network marker seen in raw HTML.
- `UNKNOWN`: no marker in raw HTML (`reason=js`) or no usable HTML. Never `WARN` or `FAIL`.

<a id="analytics-tag"></a>
## 11. `analytics-tag` (`CV011` · Domain A)
**Analytics tag (GA4/GTM) seen on sampled pages**

- `PASS`: GA4 or GTM identifier seen in raw HTML.
- `UNKNOWN`: no tag in raw HTML (`reason=js`) or no usable HTML. Never `WARN` or `FAIL`.

<a id="structured-data-types"></a>
## 12. `structured-data-types` (`CV012` · Domain D)
**Structured-data types found (info only)**

- Informational only; lists observed JSON-LD `@type` values. Never `WARN` or `FAIL`.

<a id="https-hsts"></a>
## 13. `https-hsts` (`CV013` · Domain C)
**HTTPS & HSTS**

- `NOT_APPLICABLE`: loopback local mode or offline `local-files` (`./dist`) mode.
- `FAIL`: homepage not HTTPS, or mixed-content script URLs seen.
- `WARN`: HSTS absent/short (`<86400s`)/disabled/malformed, or `http://` first hop does not redirect to canonical.
- `PASS`: single valid HSTS `max-age >= 86400` and canonical `http://` redirect with complete sample.
- `UNKNOWN`: homepage unavailable or incomplete sample.

<a id="redirect-chain"></a>
## 14. `redirect-chain` (`CV014` · Domain B)
**Redirect chain**

- `NOT_APPLICABLE`: offline `local-files` (`./dist`) mode.
- `FAIL`: `>5` redirects or HTTPS→HTTP downgrade observed.
- `WARN`: loop, off-site homepage redirect, `>2` followed hops, or non-redirecting canonicalization probe.
- `PASS`: depth `<=2`, probes clean, chains known.
- `UNKNOWN`: redirect history incomplete.

<a id="canonical-integrity"></a>
## 15. `canonical-integrity` (`CV015` · Domain B)
**Canonical tag**

- `FAIL`: conflicting canonicals or invalid canonical URL in raw HTML.
- `WARN`: repeated canonicals, cross-domain canonical, different same-site target, or clearly missing canonical.
- `PASS`: valid single canonical across complete sample.
- `UNKNOWN`: incomplete sample or JS-dependent absence.

<a id="ads-txt-hygiene"></a>
## 16. `ads-txt-hygiene` (`CV016` · Domain A)
**ads.txt hygiene**

- `FAIL`: zero valid lines with malformed or missing-relationship records.
- `WARN`: duplicate pairs, malformed lines, missing `DIRECT`/`RESELLER`, or `>1,000` records.
- `PASS`: `>=1` valid line with clean structure (`<=1,000` records).
- `NOT_APPLICABLE`: absent/`404`/`410` or no ad signals and no file.
- `UNKNOWN`: `waf`, `paywall`, `budget`, truncated, or fetch failure.

<a id="sitemap-health"></a>
## 17. `sitemap-health` (`CV017` · Domain B)
**Sitemap health**

- `FAIL`: invalid XML sitemap, or sampled sitemap URL returned `404`/`410` or `noindex`.
- `WARN`: zero eligible URLs, duplicate/invalid entries, count mismatch, or malformed/future `lastmod`.
- `PASS`: complete inventory with clean sampled membership.
- `UNKNOWN`: truncated, index-only, `waf`, `paywall`, or `budget`.
- Optional `lastmod` is informational; age alone never warns.

<a id="latency-payload"></a>
## 18. `latency-payload` (`CV018` · Domain D)
**Server TTFB & payload**

- `NOT_APPLICABLE`: offline `local-files` (`./dist`) mode.
- Measures **server TTFB after DNS + TCP + TLS** so handshake latency does not trigger false positives (`38.4%` median handshake share in the Dec 26, 2026 study).
- `FAIL`: `serverTtfbMs > 1800`.
- `WARN`: `serverTtfbMs > 800`.
- `PASS`: complete sample with `serverTtfbMs <= 800`.
- `UNKNOWN`: no usable response or incomplete sample.
- Decoded HTML byte size is advisory only.

<a id="consent-ad-signals"></a>
## 19. `consent-ad-signals` (`CV019` · Domain A)
**Consent & ad tag signals**

- `FAIL`: HTTP ad/CMP reference seen on an HTTPS page.
- `WARN`: recognized ad script hosts present without paired CMP/TCF markers on all such pages.
- `PASS`: all pages with ad hosts show CMP/TCF markers (static raw HTML only; not a compliance audit).
- `UNKNOWN`: no recognized ad hosts (`reason=js`) or incomplete sample.

<a id="structured-open-graph"></a>
## 20. `structured-open-graph` (`CV020` · Domain D)
**Structured data & Open Graph**

- `FAIL`: malformed JSON-LD (`invalidJson > 0`) on a sampled content page.
- `WARN`: clear raw HTML missing `title`, `description`, `og:title`, or `og:image`.
- `PASS`: complete sample with valid JSON-LD and all four metadata tags present.
- `UNKNOWN`: incomplete sample or JS-dependent absence.

Run `crawlvet playbook <id>` (or `get_fix_playbook` in MCP) for WordPress, Cloudflare, and generic remediation steps with rollback hints.
