# `robots.txt` and AI Crawlers

CrawlVet evaluates a deterministic 10-bot `robots.txt` matrix grouped by crawler purpose. Rule evaluation uses parsed text only: exact user-agent group takes precedence over `*`, longest matching path pattern wins, and `Allow` wins ties.

## The 10 canonical bot tokens

| Group | Token | Role and CrawlVet distinction |
| --- | --- | --- |
| Search / Ad (`search_ad`) | `Googlebot` | Primary Google Search crawler. Drives check `#3` (`robots-access`). |
| Search / Ad (`search_ad`) | `AdsBot-Google` | Special-case Google Ads landing-page quality crawler; governed separately from `Googlebot` and not matched by `*` in Google's rules when evaluating ad-quality policy. Check `#3` tracks it explicitly. |
| Search / Ad (`search_ad`) | `Mediapartners-Google` | Special-case Google AdSense crawler for ad-serving relevance; separate from `Googlebot` search indexing. Check `#3` tracks it explicitly. |
| AI Search (`ai_search`) | `OAI-SearchBot` | Search indexing crawler for OpenAI search features. Context only in check `#3`. |
| AI Search (`ai_search`) | `ChatGPT-User` | User-initiated fetch token triggered when a user asks ChatGPT to visit a page or link, rather than an autonomous bulk training crawl. Context only in check `#3`. |
| AI Search (`ai_search`) | `PerplexityBot` | Search/citation crawler for Perplexity. Context only in check `#3`. |
| AI Training (`ai_training`) | `Google-Extended` | Product-use control token in `robots.txt` that signals whether content crawled by Google may be used for Gemini / Vertex AI model training and grounding. It is **not** a separate crawler that removes pages from Google Search indexing. Informational only in check `#3`. |
| AI Training (`ai_training`) | `GPTBot` | OpenAI training crawler token. Informational only in check `#3`. |
| AI Training (`ai_training`) | `ClaudeBot` | Anthropic training/retrieval crawler token. Informational only in check `#3`. |
| AI Training (`ai_training`) | `CCBot` | Common Crawl corpus crawler token. Informational only in check `#3`. |

Only the `search_ad` group drives PASS/WARN in check `#3` (`robots-access`). Blocking AI training tokens is a policy choice, not a technical failure.

## Commands

```bash
# Local file
npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog,/docs

# Stdin
cat ./public/robots.txt | npx crawlvet@1.0.0 robots - --paths /,/docs

# Multiple files
npx crawlvet@1.0.0 robots ./a/robots.txt ./b/robots.txt --format markdown

# Live URL (SSRF-guarded; loopback requires --allow-local)
npx crawlvet@1.0.0 robots https://example.com/robots.txt --paths /,/pricing
```

## Example split policy

```txt
User-agent: Googlebot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: Google-Extended
Disallow: /

User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /

User-agent: CCBot
Disallow: /
```

Enforce your expected policy in CI with `expect.robots` in [crawlvet.config.json](configuration.md) using `allow`, `disallow`, or `observe`.

## `/llms.txt` classification

When request budget remains after core checks, CrawlVet checks `<origin>/llms.txt` as a **non-scored** observation (`valid_markdown`, `404`, `soft_404_html`, `waf`, `paywall`, `error`, `skipped_budget`, or `not_checked`).

Google Search ignores `/llms.txt` for ranking; it serves as a concise agent/docs index. Presence and Markdown validity never prove that any model consumes the file.

Next: [Checks](checks.md) · [Methodology](methodology.md)
