/**
 * The ten bots evaluated against an already-fetched robots.txt (no extra requests).
 * Search/ad bots drive the Check 3 verdict; AI-search is a context note; AI-training
 * is informational.
 */
export type BotGroup = 'search_ad' | 'ai_search' | 'ai_training';

export type BotMatrixEntry = {
  bot: string;
  group: BotGroup;
  allowedHome: boolean | null;
  allowedPaths?: Record<string, boolean | null>;
};

export const BOT_MATRIX: readonly { bot: string; group: BotGroup }[] = Object.freeze([
  { bot: 'Googlebot', group: 'search_ad' },
  { bot: 'AdsBot-Google', group: 'search_ad' },
  { bot: 'Mediapartners-Google', group: 'search_ad' },
  { bot: 'OAI-SearchBot', group: 'ai_search' },
  { bot: 'ChatGPT-User', group: 'ai_search' },
  { bot: 'PerplexityBot', group: 'ai_search' },
  { bot: 'Google-Extended', group: 'ai_training' },
  { bot: 'GPTBot', group: 'ai_training' },
  { bot: 'ClaudeBot', group: 'ai_training' },
  { bot: 'CCBot', group: 'ai_training' },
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
