# Configuration (`crawlvet.config.json`)

CrawlVet reads declarative expected-state policy from a JSON file conforming to [schemas/config.v1.schema.json](../schemas/config.v1.schema.json). Scaffold a self-validated starter file offline with `crawlvet init [--profile auto|saas|publisher|docs|ci] [--out crawlvet.config.json] [--force]` (exits `2` if the target file exists without `--force`), or build and validate it visually in the offline [**Config & CI Builder**](https://shivammodiin.github.io/crawlvet/config-builder/) (powered directly by `@crawlvet/core` `validateConfig()`).

Pass `--config <file>` to `check` or `diff`, or place `crawlvet.config.json` in the working directory for automatic detection. Invalid JSON, unknown fields, duplicate values, or forbidden security keys exit with code **`2`**. Config files saved in UTF-8 BOM, UTF-16 LE BOM, or UTF-16 BE BOM (for example from Windows PowerShell) are decoded automatically.

## Example

```json
{
  "$schema": "./node_modules/crawlvet/schemas/config.v1.schema.json",
  "version": 1,
  "profile": "publisher",
  "criticalPaths": ["/", "/pricing", "/docs/getting-started"],
  "expect": {
    "canonicalHost": "example.com",
    "indexablePaths": ["/", "/pricing"],
    "robots": {
      "Googlebot": "allow",
      "AdsBot-Google": "allow",
      "Mediapartners-Google": "allow",
      "OAI-SearchBot": "allow",
      "ChatGPT-User": "allow",
      "PerplexityBot": "observe",
      "Google-Extended": "observe",
      "GPTBot": "disallow",
      "ClaudeBot": "disallow",
      "CCBot": "disallow"
    },
    "adsTxt": {
      "requiredLines": [
        "google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0"
      ]
    }
  },
  "ignore": [
    {
      "checkId": 18,
      "reason": "Staging host runs on a single cold-start container; production is cached."
    }
  ],
  "policy": {
    "failOn": "fail",
    "coverageLoss": "warn"
  }
}
```

## Schema fields

| Field | Contract |
| --- | --- |
| `$schema` | Optional string (`1–512` chars), ignored at runtime. Set to `"./node_modules/crawlvet/schemas/config.v1.schema.json"` for offline IDE autocomplete and validation. |
| `version` | Required constant `1`. |
| `profile` | Optional: `auto`, `saas`, `publisher`, `docs`, or `ci`. Note: `ci` defaults `failOn` to `fail` when neither CLI nor config sets it. |
| `criticalPaths` | Optional array of `1–3` unique same-origin paths starting with `/` (no `//`, schemes, whitespace, backslashes, or control characters). |
| `expect.canonicalHost` | Optional lowercase ASCII DNS hostname (no scheme, port, path, IP literal, query, or fragment). |
| `expect.indexablePaths` | Optional subset (`0–3` unique paths) of `criticalPaths`. Entries not present in `criticalPaths` fail validation (`exit 2`). |
| `expect.robots` | Optional map over the 10 canonical bot tokens (`Googlebot`, `AdsBot-Google`, `Mediapartners-Google`, `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Google-Extended`, `GPTBot`, `ClaudeBot`, `CCBot`) to `allow`, `disallow`, or `observe`. Export straight from [`/robots-txt-checker/`](https://shivammodiin.github.io/crawlvet/robots-txt-checker/). |
| `expect.adsTxt.requiredLines` | Optional array of unique IAB seller lines (`domain, publisherId, DIRECT\|RESELLER[, certAuthorityId]`). Export straight from [`/ads-txt-checker/`](https://shivammodiin.github.io/crawlvet/ads-txt-checker/). |
| `ignore[]` | Optional array (max `20` items) of `{ checkId: 1..20, reason: string }`. `reason` trimmed length must be `8–240` characters with no control characters. Raw evidence is **preserved** and surfaced on stderr as ignored, never rewritten as `PASS`. |
| `policy.failOn` | Optional: `never`, `warn`, `fail`, or `regression`. |
| `policy.coverageLoss` | Optional: `warn` (default) or `ignore`. |

Precedence: explicit CLI flags override `crawlvet.config.json`, which overrides profile defaults. On `diff`, `--config` honors `ignore[]` (preserving raw evidence and reporting the ignore reason), `policy.failOn`, and `policy.coverageLoss`. Passing `--fail-on never` suppresses exit `3` on the CLI while still printing expectation violations to stderr.

## Hardcoded security limits

Config files use `additionalProperties: false` and explicitly reject security-weakening keys (`allowLocal`, `allow_local`, `ssrf`, `disableSsrf`, `bypassRobots`, `ignoreRobots`, `maxRequests`, `headers`, `cookies`, `proxy`, `userAgent`, `timeout`, `followRedirects`, `insecure`, `rejectUnauthorized`, and prototype-pollution keys) with exit `2`.

A config file can **never**:

- enable `allowLocal` or weaken SSRF / connect-time IP pinning;
- bypass `robots.txt` for `CrawlVet-check/1.0`;
- exceed `MAX_REQUESTS_PER_RUN = 10`;
- inject cookies, custom spoofing headers, or proxies.

A valid optional `"$schema"` string (`1–512` chars) is accepted for editor autocomplete and ignored at runtime; any other unknown key or malformed `$schema` value exits `2`.

Next: [GitHub Actions](github-actions.md) · [Troubleshooting](troubleshooting.md) · [Architecture](../ARCHITECTURE.md)
