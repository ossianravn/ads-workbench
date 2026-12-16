import { AppError } from '../contracts/errors.ts';
import { GOOGLE_ADS_API_VERSION, RECIPE_VERSIONS } from '../version.ts';
import { CHANGE_LIMIT, CONFIG_RECIPES, campaignFilter, dateBetween, singleCampaignFilter, type RecipeDefinition } from './recipesConfig.ts';
import { METHOD_RECIPES } from './recipesMethod.ts';
import { OVERVIEW_RECIPES } from './recipesOverview.ts';
import { ROUND_RECIPES } from './recipesRound.ts';

export type { RecipeDefinition } from './recipesConfig.ts';

const STANDARD_METRICS = [
  { name: 'metrics.impressions', unit: 'count' },
  { name: 'metrics.clicks', unit: 'count' },
  { name: 'metrics.cost_micros', unit: 'micros' },
  { name: 'metrics.conversions', unit: 'count' },
  { name: 'metrics.conversions_value', unit: 'major_currency' },
];

const METRIC_AND_AIMAX_RECIPES: Record<string, RecipeDefinition> = {
  campaign_daily: {
    recipe_id: 'campaign_daily',
    version: RECIPE_VERSIONS.campaign_daily!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'campaign',
    dimensions: ['campaign.id', 'campaign.resource_name', 'segments.date'],
    metrics: STANDARD_METRICS,
    grain_keys: ['campaign.id', 'segments.date'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.resource_name, campaign.id, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM campaign WHERE campaign.advertising_channel_type = 'SEARCH' AND ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  search_terms: {
    recipe_id: 'search_terms',
    version: RECIPE_VERSIONS.search_terms!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'search_term_view',
    dimensions: ['campaign.id', 'ad_group.id', 'search_term_view.resource_name', 'search_term_view.search_term', 'segments.date', 'segments.search_term_match_source'],
    metrics: STANDARD_METRICS,
    grain_keys: ['search_term_view.resource_name', 'segments.date', 'segments.search_term_match_source'],
    date_basis: 'interaction',
    reconciliation_parent: 'campaign_daily',
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, ad_group.id, search_term_view.resource_name, search_term_view.search_term, segments.date, segments.search_term_match_source, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM search_term_view WHERE campaign.advertising_channel_type = 'SEARCH' AND ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  keyword_performance: {
    recipe_id: 'keyword_performance',
    version: RECIPE_VERSIONS.keyword_performance!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'keyword_view',
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_criterion.criterion_id', 'segments.date'],
    metrics: STANDARD_METRICS,
    grain_keys: ['campaign.id', 'ad_group.id', 'ad_group_criterion.criterion_id', 'segments.date'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM keyword_view WHERE ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  conversion_action_daily: {
    recipe_id: 'conversion_action_daily',
    version: RECIPE_VERSIONS.conversion_action_daily!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'campaign',
    dimensions: ['campaign.id', 'segments.date', 'segments.conversion_action', 'segments.conversion_action_name'],
    metrics: [{ name: 'metrics.conversions', unit: 'count' }, { name: 'metrics.conversions_value', unit: 'major_currency' }],
    grain_keys: ['campaign.id', 'segments.date', 'segments.conversion_action'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, segments.date, segments.conversion_action, segments.conversion_action_name, metrics.conversions, metrics.conversions_value FROM campaign WHERE campaign.advertising_channel_type = 'SEARCH' AND ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  conversion_lag: {
    recipe_id: 'conversion_lag',
    version: RECIPE_VERSIONS.conversion_lag!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'campaign',
    dimensions: ['campaign.id', 'segments.conversion_lag_bucket'],
    metrics: [{ name: 'metrics.conversions', unit: 'count' }],
    grain_keys: ['campaign.id', 'segments.conversion_lag_bucket'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, segments.conversion_lag_bucket, metrics.conversions FROM campaign WHERE campaign.advertising_channel_type = 'SEARCH' AND ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  delivery_mix: {
    recipe_id: 'delivery_mix',
    version: RECIPE_VERSIONS.delivery_mix!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'campaign',
    dimensions: ['campaign.id', 'segments.date', 'segments.ad_network_type'],
    metrics: STANDARD_METRICS.slice(0, 4),
    grain_keys: ['campaign.id', 'segments.date', 'segments.ad_network_type'],
    date_basis: 'interaction',
    reconciliation_parent: 'campaign_daily',
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, segments.date, segments.ad_network_type, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE campaign.advertising_channel_type = 'SEARCH' AND ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  schedule_performance: {
    recipe_id: 'schedule_performance',
    version: RECIPE_VERSIONS.schedule_performance!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'campaign',
    dimensions: ['campaign.id', 'segments.date', 'segments.day_of_week', 'segments.hour'],
    metrics: STANDARD_METRICS.slice(0, 4),
    grain_keys: ['campaign.id', 'segments.date', 'segments.day_of_week', 'segments.hour'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, segments.date, segments.day_of_week, segments.hour, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE campaign.advertising_channel_type = 'SEARCH' AND ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  geographic_evidence: {
    recipe_id: 'geographic_evidence',
    version: RECIPE_VERSIONS.geographic_evidence!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'user_location_view',
    dimensions: ['campaign.id', 'user_location_view.country_criterion_id', 'segments.geo_target_region'],
    metrics: STANDARD_METRICS.slice(0, 4),
    grain_keys: ['campaign.id', 'user_location_view.country_criterion_id', 'segments.geo_target_region'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, user_location_view.country_criterion_id, segments.geo_target_region, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM user_location_view WHERE ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  search_delivery_constraints: {
    recipe_id: 'search_delivery_constraints',
    version: RECIPE_VERSIONS.search_delivery_constraints!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'campaign',
    dimensions: ['campaign.id', 'segments.date'],
    metrics: [
      { name: 'metrics.impressions', unit: 'count' },
      { name: 'metrics.search_impression_share', unit: 'ratio' },
      { name: 'metrics.search_budget_lost_impression_share', unit: 'ratio' },
      { name: 'metrics.search_rank_lost_impression_share', unit: 'ratio' },
    ],
    grain_keys: ['campaign.id', 'segments.date'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, segments.date, metrics.impressions, metrics.search_impression_share, metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share FROM campaign WHERE campaign.advertising_channel_type = 'SEARCH' AND ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  landing_page_performance: {
    recipe_id: 'landing_page_performance',
    version: RECIPE_VERSIONS.landing_page_performance!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'landing_page_view',
    dimensions: ['campaign.id', 'landing_page_view.unexpanded_final_url'],
    metrics: STANDARD_METRICS,
    grain_keys: ['campaign.id', 'landing_page_view.unexpanded_final_url'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, landing_page_view.unexpanded_final_url, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM landing_page_view WHERE ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  ad_performance: {
    recipe_id: 'ad_performance',
    version: RECIPE_VERSIONS.ad_performance!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'ad_group_ad',
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_ad.ad.id', 'segments.date'],
    metrics: STANDARD_METRICS,
    grain_keys: ['campaign.id', 'ad_group.id', 'ad_group_ad.ad.id', 'segments.date'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, ad_group.id, ad_group_ad.ad.id, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM ad_group_ad WHERE ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  recent_changes: {
    recipe_id: 'recent_changes',
    version: RECIPE_VERSIONS.recent_changes!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    resource: 'change_event',
    dimensions: ['change_event.resource_name', 'change_event.change_date_time', 'change_event.client_type'],
    metrics: [],
    grain_keys: ['change_event.resource_name'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: CHANGE_LIMIT,
    // Campaign criteria are left out: tools that rotate IP exclusions write thousands of them per campaign
    // and would push every other change past the limit. Newest first, so the limit cuts the oldest.
    compileQuery: ({ window, campaignIds }) =>
      `SELECT change_event.resource_name, change_event.change_date_time, change_event.change_resource_type, change_event.client_type, change_event.resource_change_operation, change_event.changed_fields, change_event.campaign FROM change_event WHERE change_event.change_date_time >= '${window?.start ?? '2026-11-01'} 00:00:00' AND change_event.change_date_time <= '${window?.end ?? '2026-11-28'} 23:59:59' AND change_event.change_resource_type != 'CAMPAIGN_CRITERION'${campaignFilter(campaignIds)} ORDER BY change_event.change_date_time DESC LIMIT ${CHANGE_LIMIT}`,
  },
  ai_max_combinations: {
    recipe_id: 'ai_max_combinations',
    version: RECIPE_VERSIONS.ai_max_combinations!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'ai_max',
    resource: 'ai_max_search_term_ad_combination_view',
    dimensions: ['campaign.id', 'ai_max_search_term_ad_combination_view.search_term', 'ai_max_search_term_ad_combination_view.headline', 'ai_max_search_term_ad_combination_view.landing_page', 'segments.date'],
    metrics: STANDARD_METRICS,
    grain_keys: ['campaign.id', 'ai_max_search_term_ad_combination_view.search_term', 'ai_max_search_term_ad_combination_view.headline', 'segments.date'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, ai_max_search_term_ad_combination_view.search_term, ai_max_search_term_ad_combination_view.headline, ai_max_search_term_ad_combination_view.landing_page, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM ai_max_search_term_ad_combination_view WHERE ${dateBetween(window)}${campaignFilter(campaignIds)}`,
  },
  ai_max_expanded_urls: {
    recipe_id: 'ai_max_expanded_urls',
    version: RECIPE_VERSIONS.ai_max_expanded_urls!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'ai_max',
    resource: 'expanded_landing_page_view',
    dimensions: ['campaign.id', 'expanded_landing_page_view.expanded_final_url'],
    metrics: STANDARD_METRICS,
    grain_keys: ['campaign.id', 'expanded_landing_page_view.expanded_final_url'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, expanded_landing_page_view.expanded_final_url, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM expanded_landing_page_view WHERE ${dateBetween(window)}${campaignFilter(campaignIds)}`, // Google rejects a filter on the AI Max setting here; the review keeps the AI Max campaigns' rows.
  },
  ai_max_expansion_assets: {
    recipe_id: 'ai_max_expansion_assets',
    version: RECIPE_VERSIONS.ai_max_expansion_assets!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'ai_max',
    resource: 'final_url_expansion_asset_view',
    dimensions: ['campaign.id', 'ad_group.id', 'final_url_expansion_asset_view.final_url'],
    metrics: STANDARD_METRICS.slice(0, 4),
    grain_keys: ['campaign.id', 'ad_group.id', 'final_url_expansion_asset_view.final_url'],
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, ad_group.id, final_url_expansion_asset_view.final_url, final_url_expansion_asset_view.status, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM final_url_expansion_asset_view WHERE campaign.advertising_channel_type = 'SEARCH' AND ${dateBetween(window)}${singleCampaignFilter(campaignIds)}`,
  },
};

export const RECIPES: Record<string, RecipeDefinition> = {
  ...CONFIG_RECIPES,
  ...METRIC_AND_AIMAX_RECIPES,
  ...OVERVIEW_RECIPES,
  ...METHOD_RECIPES,
  ...ROUND_RECIPES,
};

export function getRecipe(recipeId: string): RecipeDefinition {
  const recipe = RECIPES[recipeId];
  if (!recipe) {
    throw new AppError({
      code: 'INVALID_QUERY',
      message: `Unknown query recipe: '${recipeId}'.`,
      retryable: false,
      operation: 'recipe.get',
    });
  }
  return recipe;
}
