import { GOOGLE_ADS_API_VERSION, RECIPE_VERSIONS } from '../version.ts';
import { campaignFilter, dateBetween, type RecipeDefinition } from './recipesConfig.ts';

const METRICS = [
  { name: 'metrics.impressions', unit: 'count' },
  { name: 'metrics.clicks', unit: 'count' },
  { name: 'metrics.cost_micros', unit: 'micros' },
  { name: 'metrics.conversions', unit: 'count' },
];
export const METRIC_FIELDS = METRICS.map((m) => m.name).join(', ');

export function methodRecipe(recipe_id: string, fields: Pick<RecipeDefinition, 'resource' | 'dimensions' | 'grain_keys' | 'compileQuery'> & Partial<RecipeDefinition>): RecipeDefinition {
  return {
    recipe_id,
    version: RECIPE_VERSIONS[recipe_id]!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    metrics: METRICS,
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    ...fields,
  };
}

const ACCOUNT_KEYWORDS = "SELECT campaign.id, campaign.name, ad_group.id, ad_group.name, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED' AND campaign.advertising_channel_type = 'SEARCH'";
const TEXT_FILTER = 'ad_group_criterion.keyword.text REGEXP_MATCH';
const TEXTS_PER_QUERY = 60;

/**
 * A question about the account's keywords: the keyword that is exactly this text, anywhere in the account, or every
 * keyword with these words in it in the campaigns named. Local campaigns can hold the same words hundreds of times.
 */
export type KeywordQuestion = string | { words: string; campaign_ids: string[] };

/** A keyword as a search pattern: anything but letters, digits, spaces and hyphens matches any one character, so nothing needs escaping. */
const asPattern = (text: string): string => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('da-DK').replace(/[^\p{L}\p{N} -]/gu, '.');
const patternOf = (q: KeywordQuestion): string => (typeof q === 'string' ? asPattern(q) : `.*${asPattern(q.words)}.*`);
/** These texts as one pattern for REGEXP_MATCH, whatever capitals they are saved with. */
export const textPatterns = (texts: string[]): string => `'(?i)(${[...new Set(texts.map(asPattern))].sort().join('|')})'`;
const campaignsIn = (q: KeywordQuestion): string => (typeof q === 'string' ? '' : campaignFilter([...q.campaign_ids].sort()));

/** Looks up only these keywords. Google's IN tells capitals apart, and a keyword can be saved with them, so this uses a pattern that does not. */
export function compactAccountKeywordQueries(questions: KeywordQuestion[]): string[] {
  return [...Map.groupBy(questions, campaignsIn)].flatMap(([campaigns, group]) => {
    const patterns = [...new Set(group.map(patternOf))];
    const queries: string[] = [];
    for (let i = 0; i < patterns.length; i += TEXTS_PER_QUERY) {
      queries.push(`${ACCOUNT_KEYWORDS}${campaigns} AND ${TEXT_FILTER} '(?i)(${patterns.slice(i, i + TEXTS_PER_QUERY).join('|')})'`);
    }
    return queries;
  });
}

/** Whether the answer to an account_keywords query settles a question. */
export function asksFor(query: string): (question: KeywordQuestion) => boolean {
  if (!query.startsWith(ACCOUNT_KEYWORDS)) return () => false;
  const asked = new Set((/REGEXP_MATCH '\(\?i\)\((.*?)\)'/.exec(query)?.[1] ?? '').split('|'));
  return (q) => (query.includes(TEXT_FILTER) ? query.startsWith(`${ACCOUNT_KEYWORDS}${campaignsIn(q)} AND ${TEXT_FILTER}`) && asked.has(patternOf(q)) : query === ACCOUNT_KEYWORDS);
}

/**
 * What the Search method reads: totals over the whole period instead of one row per day, with the most
 * expensive first, so an answer that is cut short still holds what matters most.
 */
export const METHOD_RECIPES: Record<string, RecipeDefinition> = {
  // The keywords that can show ads today, to leave them out of a new campaign and out of the missed opportunities.
  account_keywords: methodRecipe('account_keywords', {
    resource: 'ad_group_criterion',
    category: 'config',
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type'],
    metrics: [],
    grain_keys: ['ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type'],
    date_basis: null,
    requires_date_window: false,
    compileQuery: ({ campaignIds }) => `${ACCOUNT_KEYWORDS}${campaignFilter(campaignIds)}`,
  }),
  // One row per headline or description in an ad. creative_configuration holds the same texts as a list
  // inside one field, and tools that return a flat table leave that field out without saying so.
  ad_text_performance: methodRecipe('ad_text_performance', {
    resource: 'ad_group_ad_asset_view',
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_ad.ad.id', 'ad_group_ad_asset_view.field_type', 'ad_group_ad_asset_view.pinned_field', 'asset.text_asset.text'],
    grain_keys: ['ad_group.id', 'ad_group_ad.ad.id', 'ad_group_ad_asset_view.field_type', 'ad_group_ad_asset_view.pinned_field', 'asset.text_asset.text'],
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, ad_group.id, ad_group_ad.ad.id, ad_group_ad_asset_view.field_type, ad_group_ad_asset_view.pinned_field, asset.text_asset.text, ${METRIC_FIELDS} FROM ad_group_ad_asset_view WHERE campaign.advertising_channel_type = 'SEARCH' AND campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND ad_group_ad.status = 'ENABLED' AND ad_group_ad_asset_view.enabled = TRUE AND ad_group_ad_asset_view.field_type IN ('HEADLINE', 'DESCRIPTION') AND ${dateBetween(window)}${campaignFilter(campaignIds)} ORDER BY metrics.cost_micros DESC`,
  }),
  // Also the paused ones and those without a click: whether a keyword runs is half the answer.
  keyword_results: methodRecipe('keyword_results', {
    resource: 'keyword_view',
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type', 'ad_group_criterion.status'],
    grain_keys: ['ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type'],
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, ad_group.id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status, ${METRIC_FIELDS} FROM keyword_view WHERE campaign.advertising_channel_type = 'SEARCH' AND campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND ad_group_criterion.status IN ('ENABLED', 'PAUSED') AND ${dateBetween(window)}${campaignFilter(campaignIds)} ORDER BY metrics.cost_micros DESC`,
  }),
  // The page an ad group's ads lead to. The ads themselves hold it in a list, which many tools leave out.
  // Google refuses a condition on the campaign's type or status in this view.
  ad_pages: methodRecipe('ad_pages', {
    resource: 'landing_page_view',
    dimensions: ['campaign.id', 'ad_group.id', 'landing_page_view.unexpanded_final_url'],
    metrics: [{ name: 'metrics.clicks', unit: 'count' }],
    grain_keys: ['ad_group.id', 'landing_page_view.unexpanded_final_url'],
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, ad_group.id, landing_page_view.unexpanded_final_url, metrics.clicks FROM landing_page_view WHERE metrics.clicks > 0 AND ${dateBetween(window)}${campaignFilter(campaignIds)} ORDER BY metrics.clicks DESC`,
  }),
  // Where each campaign sends people: the best sign in the account of who it is meant to reach.
  campaign_pages: methodRecipe('campaign_pages', {
    resource: 'landing_page_view',
    dimensions: ['campaign.id', 'landing_page_view.unexpanded_final_url'],
    metrics: [{ name: 'metrics.clicks', unit: 'count' }],
    grain_keys: ['campaign.id', 'landing_page_view.unexpanded_final_url'],
    imposed_limit: 50,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, landing_page_view.unexpanded_final_url, metrics.clicks FROM landing_page_view WHERE metrics.clicks > 0 AND ${dateBetween(window)}${campaignFilter(campaignIds)} ORDER BY metrics.clicks DESC LIMIT 50`,
  }),
};

/** The same query for a few ad groups only: each row can pass through a conversation. */
export const forAdGroups = (query: string, adGroupIds: string[]): string => query.replace(' ORDER BY ', ` AND ad_group.id IN (${adGroupIds.join(', ')}) ORDER BY `);
