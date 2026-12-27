# 200-Site Empirical Study Methodology

On **December 26, 2026**, we ran an aggregate-only bounded crawl across **200 public sites** drawn from Tranco daily list **`ZZ79G`** (2026-12-25; ranks `#503`–`#98,883`, `filterPLD` enabled). Zero third-party domains are named anywhere in the report, CSV datasets, or documentation.

Live report and CSV downloads: [`https://shivammodiin.github.io/crawlvet/study/200-site-crawler-report/`](https://shivammodiin.github.io/crawlvet/study/200-site-crawler-report/) · Source CSVs in [site/data/](../site/data/).

## Cohorts and client parameters

- **Cohorts (4 × 50 = 200):** Publishers (A, curated), SaaS/dev-docs (B, curated), E-commerce (C, curated), Long-tail (D, seeded random draw from ranks `#25,000`–`#100,000`).
- **Client etiquette:** single workstation IP, honest user agent (`CrawlVet-check/1.0`), no JavaScript, no cookies, no WAF bypass.
- **Two passes:**
  - **v2 baseline:** Node 24 + `undici`, max `10` requests/site (`1,627` total requests, `94/200` hit the cap, `197/200` reports marked `partial`).
  - **v3 probe:** Python 3.13 `http.client` + `ssl`, added `Accept` + `Accept-Language`, max `3` GETs (`/robots.txt`, `/`, `/llms.txt`), `>=1.05 s/host` gap, no `robots.txt` gate on `/`.

## Bucket survival and WAF-class responses

Source: [site/data/bucket-survival.csv](../site/data/bucket-survival.csv).

| Cohort | `n` | Reachable (v3) | Clean HTTP `200` (v2) | Clean HTTP `200` (v3) | WAF-class `403`/`429`/`202` (v3) |
| --- | --- | --- | --- | --- | --- |
| SaaS / dev-docs (B) | 50 | 49 | `47/50` (`94.0%`) | `47/50` (`94.0%`) | `2/50` (`4.0%`) |
| Publishers (A) | 50 | 49 | `36/50` (`72.0%`) | `38/50` (`76.0%`) | `10/50` (`20.0%`) |
| Long-tail (D) | 50 | 37 | `28/50` (`56.0%`) | `29/50` (`58.0%`) | `7/50` (`14.0%`) |
| E-commerce (C) | 50 | 48 | `22/50` (`44.0%`) | `24/50` (`48.0%`) | `23/50` (`46.0%`) |
| **Overall** | **200** | **183** | **`133/200` (`66.5%`)** | **`138/200` (`69.0%`; `75.41%` reachable)** | **`42/200` (`21.0%`; `22.95%` reachable)** |

## Cloudflare A/B (`Accept` + `Accept-Language`)

Source: [site/data/cdn-survival-ab.csv](../site/data/cdn-survival-ab.csv).

- Cloudflare: `57/85` (`67.06%`) → `56/85` (`65.88%`) (`−1` site, `−1.18` pts).
- CloudFront: `18/26` (`69.23%`) → `20/26` (`76.92%`, `+7.69` pts).
- Akamai: `10/18` (`55.56%`) → `11/18` (`61.11%`, `+5.55` pts). Only `1/200` sites flipped directly from WAF status to `200` (an Akamai-fronted site).
- Vercel: `17/18` (`94.44%`) unchanged.

## `/llms.txt` and `HTTP 402`

Source: [site/data/llms-txt-and-402.csv](../site/data/llms-txt-and-402.csv).

| Segment | `n` | Valid Markdown `/llms.txt` | `HTTP 402` (homepage layer) |
| --- | --- | --- | --- |
| SaaS / dev-docs (B) | 50 | `35/50` (`70.0%`) | `0/50` (`0.0%`) |
| E-commerce (C) | 50 | `14/50` (`28.0%`) | `0/50` (`0.0%`) |
| Long-tail (D) | 50 | `8/50` (`16.0%`) | `0/50` (`0.0%`) |
| Publishers (A) | 50 | `7/50` (`14.0%`) | `0/50` (`0.0%`) |
| **Overall** | **200** | **`64/200` (`32.0%`)** | **`0/200` (`0.0%`)** |

Only `6/138` (`4.35%`) observed v3-200 homepages linked to `/llms.txt`. Zero homepages returned `crawler-price`, `crawler-exact-price`, `PAYMENT-REQUIRED`, or `Content-Signal` headers.

## Static HTML limits and TTFB handshake share

- Ad wrapper `UNKNOWN`: `93.0%` (`186/200`).
- Consent / CMP `UNKNOWN`: `95.5%` (`191/200`).
- Timing breakdown (`n=138` v3-200, [site/data/timing-breakdown.csv](../site/data/timing-breakdown.csv)):
  - Total TTFB `p50`: `587 ms` (mean `794.8 ms`).
  - Server TTFB after TLS `p50`: `393 ms` (mean `570.4 ms`).
  - DNS+TCP+TLS handshake `p50`: `177 ms` (median share `38.4%` of total TTFB).
- Noise self-audit: `38.94%–45.37%` strict (up to `49.72%` broad) of raw v2 warnings were eliminated by Checker v3 patches (including `133` `ads.txt` warnings on sites with no detected ad signals).

## `robots.txt` 10-bot disallow split

Source: [site/data/robots-10-bot-disallow.csv](../site/data/robots-10-bot-disallow.csv). Parsed `robots.txt`: `158/200` overall (`46/50` publishers); `42/200` `UNKNOWN` (`21` WAF-blocked, `16` errors, `5` other/HTML).

| Bot | Overall (`n=158`) | Publishers (`n=46`) |
| --- | --- | --- |
| `Googlebot` | `1` (`0.63%`) | `0` (`0.0%`) |
| `AdsBot-Google` | `1` (`0.63%`) | `0` (`0.0%`) |
| `Mediapartners-Google` | `3` (`1.9%`) | `0` (`0.0%`) |
| `OAI-SearchBot` | `3` (`1.9%`) | `2` (`4.35%`) |
| `ChatGPT-User` | `5` (`3.16%`) | `2` (`4.35%`) |
| `PerplexityBot` | `14` (`8.86%`) | `11` (`23.91%`) |
| `Google-Extended` | `19` (`12.03%`) | `12` (`26.09%`) |
| `GPTBot` | `23` (`14.56%`) | `14` (`30.43%`) |
| `ClaudeBot` | `27` (`17.09%`) | `20` (`43.48%`) |
| `CCBot` | `32` (`20.25%`) | `23` (`50.0%`) |

## Limitations and caveats

1. **Single workstation IP, single date:** edge behavior varies by ASN, geography, and time.
2. **Non-JS raw HTML:** client-rendered ad wrappers, analytics, and CMPs cannot be observed statically.
3. **Two-stack comparison:** the v2→v3 `+2.5` pt survival shift reflects headers, HTTP/TLS stack, timing, and robots gating — not pure `Accept` header causality.
4. **Homepage-layer `HTTP 402` baseline:** `0/200` at the homepage layer does not rule out closed pay-per-crawl pilots or gated sub-paths.
5. **No causal or intent claims:** observations do not prove operator intent, rankings, traffic, or revenue.
