/**
 * Fix playbooks for the public check registry.
 *
 * Each entry describes why the check matters for search discovery or ad operations, gives concrete
 * steps for WordPress, Cloudflare and a generic stack, and states the signal a re-run should show.
 * The copy stays descriptive and evidence-backed: findings are observations, never promises.
 */
import { CHECK_REGISTRY, type CheckId, checkDomainLabel } from '@crawlvet/core';

/** Platform-specific remediation instruction within a {@link FixPlaybook}. */
export interface FixStep {
  readonly platform: 'wordpress' | 'cloudflare' | 'generic';
  readonly text: string;
}

/** Structured fix, verification, and rollback guidance for one registered check (`1..20`). */
export interface FixPlaybook {
  readonly checkId: CheckId;
  readonly key: string;
  readonly title: string;
  readonly domain: string;
  readonly why: string;
  readonly steps: readonly FixStep[];
  readonly expectedSignal: string;
  readonly verificationDays: 3 | 7 | 14;
  readonly rollback: string;
}

type PlaybookGuidance = Omit<FixPlaybook, 'checkId' | 'key' | 'title' | 'domain'>;

/** Ordered list of all 20 check IDs backed by playbooks. */
export const PLAYBOOK_CHECK_IDS: readonly CheckId[] = Object.freeze(
  CHECK_REGISTRY.map((check) => check.id),
);

const GUIDANCE: Readonly<Record<CheckId, PlaybookGuidance>> = {
  1: {
    why: 'Ad scripts and analytics tags only run reliably on a secure page, and a redirect chain slows every first visit. A homepage that does not settle on HTTPS makes click and impression totals harder to trust.',
    steps: [
      {
        platform: 'cloudflare',
        text: 'Rules → Redirect Rules: add a permanent redirect from http to https for the whole zone, then purge the cache.',
      },
      {
        platform: 'wordpress',
        text: 'Settings → General: set both WordPress Address and Site Address to the https URL, then update the .htaccess or the host redirect.',
      },
      {
        platform: 'generic',
        text: 'Terminate TLS at the edge, redirect http to https in one hop, and follow the chain in a private window until it stops at a 200.',
      },
    ],
    expectedSignal: 'A re-run reaches the HTTPS homepage in one redirect and reads PASS.',
    verificationDays: 3,
    rollback:
      'Disable the redirect rule in the edge dashboard; the previous DNS and TLS setup stays untouched.',
  },
  2: {
    why: 'Two reachable hostnames split link equity and can show the same page under two URLs. Search Console then reports impressions for a host the canonical tag does not match.',
    steps: [
      {
        platform: 'cloudflare',
        text: 'Pick one hostname and add a redirect rule from the other form to it, keeping the path intact.',
      },
      {
        platform: 'wordpress',
        text: 'Set the site URL to the chosen host and update any hard-coded links in the theme header and footer.',
      },
      {
        platform: 'generic',
        text: 'Add a 301 from the alternate host at the edge or the web server, and confirm both hosts resolve to one canonical URL.',
      },
    ],
    expectedSignal: 'Both probes redirect to the same host over HTTPS and check 2 reads PASS.',
    verificationDays: 3,
    rollback: 'Remove the redirect rule; the alternate host serves the site again as before.',
  },
  3: {
    why: 'If robots.txt disallows a search crawler such as Googlebot or Bingbot, sampled pages cannot be crawled and search impressions can fall even while the pages stay live. Ad crawlers that verify pages for ad serving are checked alongside search bots; AI crawlers are listed separately, and blocking them is a distinct choice rather than a search block.',
    steps: [
      {
        platform: 'cloudflare',
        text: 'Check WAF and bot controls for a rule that challenges verified crawlers, then confirm robots.txt returns 200 from a normal browser.',
      },
      {
        platform: 'wordpress',
        text: 'Settings → Reading: clear "Discourage search engines", then remove any Disallow: / line added by an SEO plugin.',
      },
      {
        platform: 'generic',
        text: 'Serve a plain-text robots.txt with a 200, allow the paths you want crawled for search and ad bots, and keep the sitemap line.',
      },
    ],
    expectedSignal:
      'robots.txt returns 200 and sampled paths are allowed for the checked search and ad bots; AI bot groups remain a separate, documented choice.',
    verificationDays: 3,
    rollback:
      'Restore the previous robots.txt from version control; the file is static and cache-purged separately.',
  },
  4: {
    why: 'A reachable sitemap is how new and updated URLs are discovered quickly. Without one, a fixed page can wait much longer for a crawl.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Enable the sitemap in the SEO plugin (or /wp-sitemap.xml), then submit the URL in Search Console → Sitemaps.',
      },
      {
        platform: 'cloudflare',
        text: 'Exclude /sitemap.xml from any cache rule that returns an error or a challenge page.',
      },
      {
        platform: 'generic',
        text: 'Generate sitemap.xml, return it with a 200 and an XML content type, and reference it from robots.txt.',
      },
    ],
    expectedSignal: 'The sitemap URL returns 200 with XML and check 4 reads PASS.',
    verificationDays: 7,
    rollback:
      'Remove the sitemap reference from robots.txt if the file is not ready; the site keeps serving normally.',
  },
  5: {
    why: 'A sampled URL that redirects to the homepage or returns an error is not the page a visitor or an ad buyer expects. Those sessions are lost before any ad renders.',
    steps: [
      {
        platform: 'generic',
        text: 'Open each sampled URL and follow the response; a 301 to the homepage is usually a missing route or a slug change.',
      },
      {
        platform: 'wordpress',
        text: 'Check Permalinks and any redirect plugin for a rule that catches old slugs and sends them to /.',
      },
      {
        platform: 'cloudflare',
        text: 'Look for a redirect or page rule that matches the path and remove it if the page should still exist.',
      },
    ],
    expectedSignal: 'Every sampled URL returns its own 200 page on a re-run.',
    verificationDays: 3,
    rollback:
      'Re-enable the previous redirect rule if the change was intentional and the URL should stay retired.',
  },
  6: {
    why: 'A noindex page can still serve ads to the visitors who arrive from a direct link, but it cannot earn search impressions. An unintended staging header or template default observed in production is consistent with this state.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Settings → Reading: confirm "Discourage search engines" is off; then inspect the page head for a noindex meta tag from an SEO plugin.',
      },
      {
        platform: 'cloudflare',
        text: 'Check Transform Rules for a response header that adds X-Robots-Tag: noindex.',
      },
      {
        platform: 'generic',
        text: 'Remove the noindex directive from the template or the response headers and re-fetch the page to confirm the head.',
      },
    ],
    expectedSignal: 'The sampled page head and headers carry no noindex directive.',
    verificationDays: 3,
    rollback:
      'Restore the previous header or template value; the change is one line in the template or the edge rule.',
  },
  7: {
    why: 'A canonical that points at another host, a query string or a redirect target tells search engines the page is a duplicate. The page then competes with itself and impressions split.',
    steps: [
      {
        platform: 'generic',
        text: 'Set the canonical to the absolute HTTPS URL of the page itself, without query parameters or tracking.',
      },
      {
        platform: 'wordpress',
        text: 'Remove hard-coded canonical tags from the theme header and let the SEO plugin emit one.',
      },
      {
        platform: 'cloudflare',
        text: 'Confirm no transform rule rewrites the Link header or the HTML head.',
      },
    ],
    expectedSignal:
      'Each sampled page declares a self-referencing canonical on the canonical host.',
    verificationDays: 7,
    rollback:
      'Revert the template change; the previous canonical tag reappears on the next deploy.',
  },
  8: {
    why: 'On monetized or publisher sites, buyers fetch ads.txt before bidding. A missing or unreachable file makes the inventory harder to verify, and some demand simply does not bid. On sites without ad selling, this check is not applicable.',
    steps: [
      {
        platform: 'generic',
        text: 'Serve /ads.txt as text/plain with a 200 from the canonical host, not a redirect to another domain.',
      },
      {
        platform: 'cloudflare',
        text: 'Exclude /ads.txt from cache rules that can return a challenge or a stale 404.',
      },
      {
        platform: 'wordpress',
        text: 'Place ads.txt in the web root (or use the ad network plugin that writes it) and confirm it is not served from a subdirectory.',
      },
    ],
    expectedSignal: 'https://<host>/ads.txt returns 200 text/plain on a re-run.',
    verificationDays: 3,
    rollback: 'Restore the previous ads.txt from version control; the file is static.',
  },
  9: {
    why: 'The Google line authorizes the account that serves the ads on the page. When the line and the page publisher ID differ, the file does not describe the inventory being sold.',
    steps: [
      {
        platform: 'generic',
        text: 'Copy the exact google.com, pub-…, DIRECT, f08c47fec0942fa0 line from the ad account and replace the existing Google line.',
      },
      {
        platform: 'wordpress',
        text: 'If an ad plugin writes ads.txt, update the publisher ID in the plugin settings instead of editing the file by hand.',
      },
      {
        platform: 'cloudflare',
        text: 'Purge the ads.txt cache after the change so buyers see the new line immediately.',
      },
    ],
    expectedSignal: 'Check 9 reads PASS with the same publisher ID on the page and in ads.txt.',
    verificationDays: 3,
    rollback: 'Restore the previous ads.txt line; the change is one record.',
  },
  10: {
    why: 'Without the ad script in the page HTML the slot cannot fill, so pageviews earn nothing even when the ad unit exists in the account.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Confirm the ad plugin is active for the sampled template and that the ad unit is placed in the template, not only in a widget.',
      },
      {
        platform: 'generic',
        text: 'Check that the loader script is in the head or an early body position and is not removed by a consent tool on first load.',
      },
      {
        platform: 'cloudflare',
        text: 'Confirm Rocket Loader or a script-minify rule is not deferring the loader past the ad slot.',
      },
    ],
    expectedSignal: 'The ad loader appears in the static HTML of a sampled page on a re-run.',
    verificationDays: 3,
    rollback: 'Re-enable the previous plugin or template setting; no data is deleted.',
  },
  11: {
    why: 'When the analytics tag is missing, sessions and pageviews under-report even though the traffic is real. Every later comparison then uses a smaller denominator.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Confirm the GA4 or GTM container ID in the site kit or the theme header matches the current account.',
      },
      {
        platform: 'generic',
        text: 'Add the GA4 tag or the GTM container to the shared head template and publish the container.',
      },
      {
        platform: 'cloudflare',
        text: 'Check that a consent or bot rule is not blocking the analytics request for normal visitors.',
      },
    ],
    expectedSignal:
      'The tag is present in the static HTML, or the check records UNKNOWN with the JavaScript note.',
    verificationDays: 7,
    rollback: 'Remove the added tag; the previous container is unaffected.',
  },
  12: {
    why: 'Structured data helps a recipe, article or product page show a richer result. It does not change the ad code, so this check is informational.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Enable the schema output in the SEO plugin for the relevant post type.',
      },
      {
        platform: 'generic',
        text: 'Add JSON-LD for the page type (Article, Recipe, Product) and validate it with a schema validator.',
      },
      {
        platform: 'cloudflare',
        text: 'No edge change is needed; confirm no transform rule strips JSON-LD from the head.',
      },
    ],
    expectedSignal: 'The sampled page carries at least one JSON-LD type on a re-run.',
    verificationDays: 14,
    rollback: 'Remove the JSON-LD block; it has no effect on ads or analytics.',
  },
  13: {
    why: 'An HTTP hop, weak transport policy or mixed script can interrupt a secure page load.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Confirm the canonical site URL and all script sources use HTTPS.',
      },
      {
        platform: 'cloudflare',
        text: 'Review HTTP redirects and HSTS on the final host. Do not enable subdomain coverage or preload without checking every host.',
      },
      {
        platform: 'generic',
        text: 'Check certificate coverage and test a short HSTS lifetime before increasing it.',
      },
    ],
    expectedSignal:
      'The HTTP hop resolves to HTTPS, with a valid HSTS policy and no insecure sampled scripts.',
    verificationDays: 7,
    rollback:
      'Restore the prior redirect rules. A cached HSTS policy may outlive a configuration change.',
  },
  14: {
    why: 'Repeated redirects slow navigation and can split signals between the bare host and www.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Set the site and home URLs to the same preferred HTTPS host.',
      },
      {
        platform: 'cloudflare',
        text: 'Inspect overlapping edge and origin redirects; keep one owner for each redirect.',
      },
      {
        platform: 'generic',
        text: 'Trace both host variants and correct any loops or HTTP downgrades.',
      },
    ],
    expectedSignal:
      'Both variants converge on the preferred secure host without looping or excessive hops.',
    verificationDays: 3,
    rollback: 'Restore the prior redirect configuration and check both host variants again.',
  },
  15: {
    why: 'Missing or conflicting canonical links leave the intended page URL ambiguous.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Check the canonical field in the SEO plugin and theme output.',
      },
      {
        platform: 'cloudflare',
        text: 'Confirm HTML transforms do not add a second canonical link.',
      },
      {
        platform: 'generic',
        text: 'Compare sampled links with their final URLs. Preserve intentional syndication targets.',
      },
    ],
    expectedSignal: 'The sampled pages declare one consistent canonical target each.',
    verificationDays: 7,
    rollback: 'Restore the prior template or override for the affected pages.',
  },
  16: {
    why: 'Conflicting seller records make it harder to match an authorized advertising partner.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Compare the ads.txt plugin entries with the partner-approved seller records.',
      },
      {
        platform: 'cloudflare',
        text: 'Check whether an edge response serves a different ads.txt revision.',
      },
      {
        platform: 'generic',
        text: 'Review duplicate IDs, relationship tokens and owner or manager declarations with the network.',
      },
    ],
    expectedSignal:
      'Seller lines parse consistently and the reviewed declarations appear at the root.',
    verificationDays: 3,
    rollback: 'Restore the last verified ads.txt revision before rechecking seller records.',
  },
  17: {
    why: 'An empty or outdated sitemap can point crawlers to pages no longer intended for indexing. Optional lastmod values are informational only and are not treated as an error when missing.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Regenerate the sitemap after reviewing indexing settings for sampled posts.',
      },
      {
        platform: 'cloudflare',
        text: 'Check sitemap cache headers against the origin and inspect any challenge response.',
      },
      {
        platform: 'generic',
        text: 'Validate the XML and compare listed URLs and modification dates with published pages.',
      },
    ],
    expectedSignal:
      'The sitemap parses and lists live indexable pages; optional lastmod values are checked as informational when present.',
    verificationDays: 7,
    rollback: 'Restore the prior sitemap generation settings and compare a fresh export.',
  },
  18: {
    why: 'A slow initial server response (serverTtfbMs, measured after DNS, TCP and TLS) or a large HTML document can delay the start of page rendering. HTML bytes are advisory and are reported next to the server timing.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Compare the template and plugin output with a lean copy on a staging site.',
      },
      {
        platform: 'cloudflare',
        text: 'Review cache eligibility for public HTML without caching personalized responses.',
      },
      {
        platform: 'generic',
        text: 'Compare several server TTFB timings and raw HTML sizes under similar conditions.',
      },
    ],
    expectedSignal:
      'Repeated samples stay within the documented server TTFB threshold, with HTML bytes reported as an advisory signal.',
    verificationDays: 7,
    rollback: 'Reinstate the previous cache or template settings if content changes unexpectedly.',
  },
  19: {
    why: 'A static sample can reveal missing tag signals but cannot establish runtime consent behavior.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Check CMP settings and the order of the approved advertising scripts.',
      },
      {
        platform: 'cloudflare',
        text: 'Review script-delay rules without bypassing consent requirements.',
      },
      {
        platform: 'generic',
        text: 'Test both consent choices in a separate browser session and compare with the sampled markup.',
      },
    ],
    expectedSignal:
      'The expected integration signals are present; runtime consent remains a separate check.',
    verificationDays: 3,
    rollback: 'Revert the latest tag change while keeping the consent controls enabled.',
  },
  20: {
    why: 'Malformed structured data and missing sharing metadata can leave a page preview incomplete.',
    steps: [
      {
        platform: 'wordpress',
        text: 'Inspect the SEO plugin output for one affected post type.',
      },
      {
        platform: 'cloudflare',
        text: 'Check HTML transformations for changes to metadata or JSON-LD blocks.',
      },
      {
        platform: 'generic',
        text: 'Validate JSON-LD and compare the title, description, sharing title and image with the page.',
      },
    ],
    expectedSignal: 'Sampled JSON-LD parses and required preview fields have usable values.',
    verificationDays: 7,
    rollback: 'Restore the prior metadata template and validate a fresh sample.',
  },
};

const PLATFORM_LABEL: Readonly<Record<FixStep['platform'], string>> = {
  wordpress: 'WordPress',
  cloudflare: 'Cloudflare',
  generic: 'Generic',
};

function freezeStep(step: FixStep): FixStep {
  return Object.freeze({ platform: step.platform, text: step.text });
}

const PLAYBOOKS: readonly FixPlaybook[] = Object.freeze(
  CHECK_REGISTRY.map((check) => {
    const guidance: PlaybookGuidance | undefined = GUIDANCE[check.id];
    if (guidance === undefined) {
      throw new Error(`Missing playbook guidance for check ${check.id}`);
    }
    return Object.freeze({
      checkId: check.id,
      key: check.key,
      title: check.title,
      domain: checkDomainLabel(check.id),
      why: guidance.why,
      steps: Object.freeze(guidance.steps.map(freezeStep)),
      expectedSignal: guidance.expectedSignal,
      verificationDays: guidance.verificationDays,
      rollback: guidance.rollback,
    });
  }),
);

/**
 * Return all 20 frozen fix playbooks ordered by check ID (`1..20`).
 *
 * @returns Immutable array of every registered {@link FixPlaybook}.
 */
export function getAllPlaybooks(): readonly FixPlaybook[] {
  return PLAYBOOKS;
}

/**
 * Look up the fix playbook for a single registered check ID (`1..20`).
 *
 * @param checkId - Numeric check ID to look up.
 * @returns Matching {@link FixPlaybook}, or `undefined` if no check exists for `checkId`.
 */
export function getPlaybook(checkId: number): FixPlaybook | undefined {
  return PLAYBOOKS.find((playbook) => playbook.checkId === checkId);
}

/**
 * Look up unique fix playbooks for a list of check IDs, preserving first-seen order.
 *
 * @param ids - Check IDs to resolve.
 * @returns Deduplicated array of matching {@link FixPlaybook} entries.
 */
export function getPlaybooksForIds(ids: readonly number[]): FixPlaybook[] {
  const seen = new Set<number>();
  const playbooks: FixPlaybook[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const playbook = getPlaybook(id);
    if (playbook !== undefined) playbooks.push(playbook);
  }
  return playbooks;
}

/**
 * Format a {@link FixPlaybook} as readable Markdown for CLI output, PR comments, or docs.
 *
 * @param playbook - Playbook to render.
 * @returns Markdown section with check metadata, rationale, steps, expected signal, and rollback.
 */
export function formatPlaybookMarkdown(playbook: FixPlaybook): string {
  const lines: string[] = [
    `## ${playbook.title}`,
    '',
    `- **Check:** ${playbook.checkId} (\`${playbook.key}\`)`,
    `- **Domain:** ${playbook.domain}`,
    `- **Re-check window:** T+${playbook.verificationDays}`,
    '',
    '### Why it matters',
    playbook.why,
    '',
    '### Steps',
  ];
  playbook.steps.forEach((step, index) => {
    lines.push(`${index + 1}. **${PLATFORM_LABEL[step.platform]}:** ${step.text}`);
  });
  lines.push(
    '',
    '### Expected signal',
    playbook.expectedSignal,
    '',
    '### Rollback',
    playbook.rollback,
    '',
  );
  return lines.join('\n');
}
