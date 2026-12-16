import { campaignFilter, dateBetween, type RecipeDefinition } from './recipesConfig.ts';
import { methodRecipe } from './recipesMethod.ts';

const RUNNING = "campaign.advertising_channel_type = 'SEARCH' AND campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED'";
const PLACE = 'campaign.id, ad_group.id, ad_group.name';
const METRICS = [
  { name: 'metrics.clicks', unit: 'count' },
  { name: 'metrics.cost_micros', unit: 'micros' },
  { name: 'metrics.conversions', unit: 'count' },
];
const FIGURES = METRICS.map((m) => m.name).join(', ');

/**
 * One row per search, ad group and the keyword that caught it, for searches that are neither a keyword nor blocked
 * yet. search_terms holds neither the keyword nor that status, and has one row per day.
 *
 * Every row can pass through a conversation once a week, when another tool reads the account. So these queries ask
 * for the rows that matter most and only the fields the round reads; campaign names come from overview_campaigns.
 */
const searches = (recipe_id: string, condition: string, order: string, limit: number): RecipeDefinition =>
  methodRecipe(recipe_id, {
    resource: 'search_term_view',
    metrics: METRICS,
    dimensions: ['campaign.id', 'ad_group.id', 'search_term_view.search_term', 'segments.keyword.info.text', 'segments.keyword.info.match_type'],
    grain_keys: ['campaign.id', 'ad_group.id', 'search_term_view.search_term', 'segments.keyword.info.text', 'segments.keyword.info.match_type'],
    imposed_limit: limit,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT ${PLACE}, search_term_view.search_term, segments.keyword.info.text, segments.keyword.info.match_type, ${FIGURES} FROM search_term_view WHERE ${RUNNING} AND search_term_view.status = 'NONE' AND ${condition} AND ${dateBetween(window)}${campaignFilter(campaignIds)} ORDER BY ${order} DESC LIMIT ${limit}`,
  });

/** What the weekly round reads on top of overview_campaigns, which gives the campaigns' names and the whole Search spend. */
export const ROUND_RECIPES: Record<string, RecipeDefinition> = {
  searches_by_cost: searches('searches_by_cost', 'metrics.clicks > 0', 'metrics.cost_micros', 200),
  // A search that brings conversions cheaply never makes the list above.
  searches_by_conversions: searches('searches_by_conversions', 'metrics.conversions > 0', 'metrics.conversions', 100),
  // Only to find keywords that are too wide, which an exact keyword never is.
  wide_keywords: methodRecipe('wide_keywords', {
    resource: 'keyword_view',
    metrics: METRICS,
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type'],
    grain_keys: ['ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type'],
    imposed_limit: 50,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT ${PLACE}, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ${FIGURES} FROM keyword_view WHERE ${RUNNING} AND ad_group_criterion.status = 'ENABLED' AND ad_group_criterion.keyword.match_type != 'EXACT' AND metrics.clicks > 0 AND ${dateBetween(window)}${campaignFilter(campaignIds)} ORDER BY metrics.cost_micros DESC LIMIT 50`,
  }),
};

export const ROUND_RECIPE_IDS = ['overview_campaigns', ...Object.keys(ROUND_RECIPES)];
