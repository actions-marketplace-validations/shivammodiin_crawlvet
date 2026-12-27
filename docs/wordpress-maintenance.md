# WordPress Maintenance Workflow

Plugin, theme, and core updates frequently flip `robots.txt` rules, inject `noindex`, break canonical tags, drop `ads.txt` redirects, or alter HSTS and redirect chains. Capture a baseline before touching production and diff immediately after purging cache.

Try an interactive example in the offline browser workbench: [`/compare/#example=wordpress-plugin-update`](https://shivammodiin.github.io/crawlvet/compare/#example=wordpress-plugin-update).

## Pre- and post-update gate (with client-ready HTML branding)

```bash
# 1. Baseline before plugin/theme/core updates
npx crawlvet@1.0.0 check https://example.com --profile publisher --format json --out before.json

# 2. Apply updates in wp-admin, then purge page cache and CDN cache

# 3. Diff directly against live production and emit a branded zero-JS HTML report for the client
npx crawlvet@1.0.0 diff before.json https://example.com \
  --profile publisher \
  --save-after after.json \
  --label "wp-update-$(date +%F)" \
  --title "Client Monthly WordPress Maintenance" \
  --notes "Verified after SEO & caching plugin updates" \
  --fail-on regression \
  --format html \
  --out wp-diff.html
```

Exit `3` flags any `REGRESSION` or `COVERAGE_LOST` (for example if a security plugin update suddenly returns `403` to `CrawlVet-check/1.0`, or an optimizer plugin defers GA4 out of raw HTML, turning a prior `PASS` into `UNKNOWN`).

Use `--profile auto` (or `saas`) instead of `publisher` for non-monetized WordPress sites so `ads.txt` checks stay `NOT_APPLICABLE`.

## Frequent WordPress checks and playbooks

```bash
npx crawlvet@1.0.0 playbook 3 --format markdown   # robots.txt rules (SEO plugins, security rules)
npx crawlvet@1.0.0 playbook 4 --format markdown   # XML sitemap reachability
npx crawlvet@1.0.0 playbook 6 --format markdown   # accidental noindex (Reading settings, SEO plugin)
npx crawlvet@1.0.0 playbook 8 --format markdown   # ads.txt reachability and managed redirects
npx crawlvet@1.0.0 playbook 13 --format markdown  # HTTPS, mixed content, HSTS headers
npx crawlvet@1.0.0 playbook 14 --format markdown  # redirect chains and trailing-slash loops
npx crawlvet@1.0.0 playbook 17 --format markdown  # sitemap XML validity and 404/noindex members
```

Each playbook provides WordPress, Cloudflare, and generic steps, an expected re-check signal, a verification window (`T+3`, `T+7`, or `T+14` days), and a rollback hint.

## Agency portfolio HTML dashboard & batch summary

For multiple client sites, capture one v3 JSON file per site and generate ONE self-contained zero-JS portfolio HTML dashboard (`0` `<script>`, inline SVG health/coverage chart, worst-first triage table, per-site disclosures) — or export Markdown/CSV:

```bash
mkdir -p reports
for host in site-a.example site-b.example site-c.example; do
  npx crawlvet@1.0.0 check "https://$host" --format json --out "reports/$host.json"
done
npx crawlvet@1.0.0 batch --reports ./reports --format html --title "Monthly Client Portfolio" --fail-on fail --out portfolio.html
npx crawlvet@1.0.0 batch --reports ./reports --format csv --out portfolio.csv
```

Need to send a non-technical update email to an individual client? Drop `before.json` and `after.json` into [`/compare/`](https://shivammodiin.github.io/crawlvet/compare/) (`0` uploads) and click **Copy Plain-English Client Email**.

Note: if a WordPress host sits behind a WAF that challenges non-JS clients, CrawlVet reports affected checks as `UNKNOWN` (`reason=waf`). Do not disable firewall rules globally; review `unknownReason` and decide whether to run checks from an allowed origin/CI runner or verify by hand.

Next: [robots.txt & AI crawlers](robots-and-ai-crawlers.md) · [Compare deployments](compare-deployments.md) · [Config & CI Builder](https://shivammodiin.github.io/crawlvet/config-builder/)
