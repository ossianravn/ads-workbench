import { campaignFilter, dateBetween, type RecipeDefinition } from './recipesConfig.ts';
import { METRIC_FIELDS, methodRecipe } from './recipesMethod.ts';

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

export const MOST_NEW_ADS = 200;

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
  // The bid is only the user's to set in a campaign on manual bids, so only those keywords. Google gives the rank share
  // for the whole period only when the rows are not split by day.
  keyword_bids: methodRecipe('keyword_bids', {
    resource: 'keyword_view',
    metrics: [...METRICS, { name: 'metrics.search_rank_lost_impression_share', unit: 'ratio' }],
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type', 'ad_group_criterion.effective_cpc_bid_micros'],
    grain_keys: ['ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type'],
    imposed_limit: 100,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT ${PLACE}, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.effective_cpc_bid_micros, ${FIGURES}, metrics.search_rank_lost_impression_share FROM keyword_view WHERE ${RUNNING} AND campaign.bidding_strategy_type = 'MANUAL_CPC' AND ad_group_criterion.status = 'ENABLED' AND metrics.impressions > 0 AND ${dateBetween(window)}${campaignFilter(campaignIds)} ORDER BY metrics.cost_micros DESC LIMIT 100`,
  }),
  // One row per ad. The ad groups with enough traffic to compare ads are among the most expensive.
  round_ads: methodRecipe('round_ads', {
    resource: 'ad_group_ad',
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_ad.ad.id'],
    grain_keys: ['ad_group.id', 'ad_group_ad.ad.id'],
    imposed_limit: 60,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT ${PLACE}, ad_group_ad.ad.id, ad_group_ad.ad_strength, ${METRIC_FIELDS} FROM ad_group_ad WHERE ${RUNNING} AND ad_group_ad.status = 'ENABLED' AND ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD' AND ${dateBetween(window)}${campaignFilter(campaignIds)} ORDER BY metrics.cost_micros DESC LIMIT 60`,
  }),
  // An ad made during the four weeks has not had its time yet.
  new_ads: methodRecipe('new_ads', {
    resource: 'change_event',
    metrics: [],
    dimensions: ['change_event.change_resource_name', 'change_event.change_date_time'],
    grain_keys: ['change_event.change_resource_name', 'change_event.change_date_time'],
    date_basis: null,
    imposed_limit: MOST_NEW_ADS,
    compileQuery: ({ window }) =>
      `SELECT change_event.change_resource_name, change_event.change_date_time FROM change_event WHERE change_event.change_resource_type = 'AD_GROUP_AD' AND change_event.resource_change_operation = 'CREATE' AND change_event.change_date_time >= '${window?.start ?? '2026-11-01'} 00:00:00' AND change_event.change_date_time <= '${window?.end ?? '2026-11-28'} 23:59:59' ORDER BY change_event.change_date_time DESC LIMIT ${MOST_NEW_ADS}`,
  }),
};

export const ROUND_RECIPE_IDS = ['overview_campaigns', ...Object.keys(ROUND_RECIPES)];
