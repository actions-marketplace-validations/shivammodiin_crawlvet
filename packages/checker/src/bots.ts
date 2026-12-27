/**
 * The ten bots evaluated against an already-fetched robots.txt (no extra requests).
 * Search/ad bots drive the Check 3 verdict; AI-search is a context note; AI-training
 * is informational.
 */
export type BotGroup = 'search_ad' | 'ai_search' | 'ai_training';

export type BotSemanticRole =
  | 'search_crawler'
  | 'ad_crawler_special'
  | 'ai_search_crawler'
  | 'user_initiated_access'
  | 'product_use_control_token'
  | 'ai_training_crawler';

export type BotMatrixEntry = {
  bot: string;
  group: BotGroup;
  semanticRole?: BotSemanticRole;
  description?: string;
  allowedHome: boolean | null;
  allowedPaths?: Record<string, boolean | null>;
};

export const BOT_MATRIX: readonly {
  bot: string;
  group: BotGroup;
  semanticRole: BotSemanticRole;
  description: string;
}[] = Object.freeze([
  {
    bot: 'Googlebot',
    group: 'search_ad',
    semanticRole: 'search_crawler',
    description: 'Google web search crawler used for Search indexing.',
  },
  {
    bot: 'AdsBot-Google',
    group: 'search_ad',
    semanticRole: 'ad_crawler_special',
    description:
      'Special-case Google Ads landing-page quality crawler; ignores the wildcard (*) user-agent group unless explicitly targeted.',
  },
  {
    bot: 'Mediapartners-Google',
    group: 'search_ad',
    semanticRole: 'ad_crawler_special',
    description: 'Special-case Google AdSense crawler used for ad relevance and page review.',
  },
  {
    bot: 'OAI-SearchBot',
    group: 'ai_search',
    semanticRole: 'ai_search_crawler',
    description: 'OpenAI search crawler used for surfacing pages in search results.',
  },
  {
    bot: 'ChatGPT-User',
    group: 'ai_search',
    semanticRole: 'user_initiated_access',
    description:
      'User-initiated page fetch triggered on behalf of a ChatGPT user, not automated bulk crawling.',
  },
  {
    bot: 'PerplexityBot',
    group: 'ai_search',
    semanticRole: 'ai_search_crawler',
    description: 'Perplexity AI search crawler used for surfacing pages in search answers.',
  },
  {
    bot: 'Google-Extended',
    group: 'ai_training',
    semanticRole: 'product_use_control_token',
    description:
      'Product-use control token governing AI training and grounding, not a standalone HTTP crawler.',
  },
  {
    bot: 'GPTBot',
    group: 'ai_training',
    semanticRole: 'ai_training_crawler',
    description: 'OpenAI automated crawler that collects content for AI model training.',
  },
  {
    bot: 'ClaudeBot',
    group: 'ai_training',
    semanticRole: 'ai_training_crawler',
    description: 'Anthropic automated crawler that collects content for AI model training.',
  },
  {
    bot: 'CCBot',
    group: 'ai_training',
    semanticRole: 'ai_training_crawler',
    description:
      'Common Crawl automated web crawler building open crawl archives used in AI training datasets.',
  },
]);

export const SEARCH_AD_BOTS: readonly string[] = Object.freeze(
  BOT_MATRIX.filter((entry) => entry.group === 'search_ad').map((entry) => entry.bot),
);

export const AI_SEARCH_BOTS: readonly string[] = Object.freeze(
  BOT_MATRIX.filter((entry) => entry.group === 'ai_search').map((entry) => entry.bot),
);

export const AI_TRAINING_BOTS: readonly string[] = Object.freeze(
  BOT_MATRIX.filter((entry) => entry.group === 'ai_training').map((entry) => entry.bot),
);
