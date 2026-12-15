import type { Window } from '../contracts/common.ts';
import { AppError } from '../contracts/errors.ts';
import { GOOGLE_ADS_API_VERSION, RECIPE_VERSIONS } from '../version.ts';

export interface RecipeDefinition {
  recipe_id: string;
  version: string;
  api_major: string;
  category: 'config' | 'metric' | 'ai_max';
  resource: string;
  dimensions: string[];
  metrics: Array<{ name: string; unit: string }>;
  grain_keys: string[];
  date_basis: 'interaction' | 'conversion' | null;
  reconciliation_parent: string | null;
  requires_date_window: boolean;
  imposed_limit: number | null;
  compileQuery: (params: { window?: Window; campaignIds?: string[] }) => string;
}

/** The most change events one read returns. Google allows no more than 10,000 per query. */
export const CHANGE_LIMIT = 10000;

export function campaignFilter(campaignIds?: string[]): string {
  if (!campaignIds || campaignIds.length === 0) return '';
  for (const id of campaignIds) {
    if (!/^\d+$/.test(id)) {
      throw new AppError({
        code: 'INVALID_INPUT',
        message: `Invalid numeric campaign ID in filter: '${id}'`,
        retryable: false,
        operation: 'recipe.compile',
      });
    }
  }
  return ` AND campaign.id IN (${campaignIds.join(', ')})`;
}

/**
 * final_url_expansion_asset_view accepts 'campaign.id = N' and rejects 'campaign.id IN (...)'.
 * With several campaigns in scope the query therefore covers every Search campaign in the account.
 */
export function singleCampaignFilter(campaignIds?: string[]): string {
  return campaignIds?.length === 1 ? campaignFilter(campaignIds).replace(/ IN \((\d+)\)$/, ' = $1') : '';
}

export function dateBetween(window?: Window): string {
  if (!window) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: 'Metric recipe requires an explicit date window',
      retryable: false,
      operation: 'recipe.compile',
    });
  }
  return `segments.date BETWEEN '${window.start}' AND '${window.end}'`;
}

export const CONFIG_RECIPES: Record<string, RecipeDefinition> = {
  account_inventory: {
    recipe_id: 'account_inventory',
    version: RECIPE_VERSIONS.account_inventory!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'customer_client',
    dimensions: ['customer_client.id', 'customer_client.descriptive_name', 'customer_client.currency_code', 'customer_client.time_zone'],
    metrics: [],
    grain_keys: ['customer_client.id'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    compileQuery: () =>
      'SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.time_zone, customer_client.manager, customer_client.status FROM customer_client',
  },
  campaign_configuration: {
    recipe_id: 'campaign_configuration',
    version: RECIPE_VERSIONS.campaign_configuration!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'campaign',
    dimensions: ['campaign.id', 'campaign.name', 'campaign.advertising_channel_type', 'campaign.status'],
    metrics: [],
    grain_keys: ['campaign.id'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    compileQuery: ({ campaignIds }) =>
      `SELECT campaign.id, campaign.resource_name, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type, campaign.network_settings.target_google_search, campaign.network_settings.target_search_network, campaign.geo_target_type_setting.positive_geo_target_type, campaign.ai_max_setting.enable_ai_max, campaign.asset_automation_settings, campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.type, campaign_budget.explicitly_shared FROM campaign WHERE campaign.status != 'REMOVED'${campaignFilter(campaignIds)}`,
  },
  targeting_configuration: {
    recipe_id: 'targeting_configuration',
    version: RECIPE_VERSIONS.targeting_configuration!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'campaign_criterion',
    dimensions: ['campaign.id', 'campaign_criterion.resource_name', 'campaign_criterion.type'],
    metrics: [],
    grain_keys: ['campaign_criterion.resource_name'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    compileQuery: ({ campaignIds }) =>
      `SELECT campaign.id, campaign_criterion.resource_name, campaign_criterion.type, campaign_criterion.negative, campaign_criterion.status, campaign_criterion.location.geo_target_constant, campaign_criterion.language.language_constant FROM campaign_criterion WHERE campaign_criterion.type IN ('LOCATION', 'PROXIMITY', 'LANGUAGE', 'BRAND_LIST')${campaignFilter(campaignIds)}`,
  },
  schedule_configuration: {
    recipe_id: 'schedule_configuration',
    version: RECIPE_VERSIONS.schedule_configuration!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'campaign_criterion',
    dimensions: ['campaign.id', 'campaign_criterion.resource_name', 'campaign_criterion.ad_schedule.day_of_week'],
    metrics: [],
    grain_keys: ['campaign_criterion.resource_name'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    compileQuery: ({ campaignIds }) =>
      `SELECT campaign.id, campaign_criterion.resource_name, campaign_criterion.status, campaign_criterion.ad_schedule.day_of_week, campaign_criterion.ad_schedule.start_hour, campaign_criterion.ad_schedule.start_minute, campaign_criterion.ad_schedule.end_hour, campaign_criterion.ad_schedule.end_minute FROM campaign_criterion WHERE campaign_criterion.type = 'AD_SCHEDULE'${campaignFilter(campaignIds)}`,
  },
  ad_group_keyword_configuration: {
    recipe_id: 'ad_group_keyword_configuration',
    version: RECIPE_VERSIONS.ad_group_keyword_configuration!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'ad_group_criterion',
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_criterion.resource_name'],
    metrics: [],
    grain_keys: ['ad_group_criterion.resource_name'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    compileQuery: ({ campaignIds }) =>
      `SELECT campaign.id, ad_group.id, ad_group.name, ad_group.status, ad_group.ai_max_ad_group_setting.disable_search_term_matching, ad_group_criterion.resource_name, ad_group_criterion.status, ad_group_criterion.negative, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED' AND ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'${campaignFilter(campaignIds)}`,
  },
  conversion_configuration: {
    recipe_id: 'conversion_configuration',
    version: RECIPE_VERSIONS.conversion_configuration!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'conversion_goal_campaign_config',
    dimensions: ['campaign.id', 'conversion_goal_campaign_config.goal_config_level', 'conversion_goal_campaign_config.custom_conversion_goal'],
    metrics: [],
    grain_keys: ['campaign.id'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    // Google rejects conversion_action fields in this query, so the goals and the actions are read by the three recipes below.
    compileQuery: ({ campaignIds }) =>
      `SELECT campaign.id, conversion_goal_campaign_config.goal_config_level, conversion_goal_campaign_config.custom_conversion_goal FROM conversion_goal_campaign_config WHERE campaign.status != 'REMOVED'${campaignFilter(campaignIds)}`,
  },
  campaign_conversion_goals: {
    recipe_id: 'campaign_conversion_goals',
    version: RECIPE_VERSIONS.campaign_conversion_goals!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'campaign_conversion_goal',
    dimensions: ['campaign.id', 'campaign_conversion_goal.category', 'campaign_conversion_goal.origin', 'campaign_conversion_goal.biddable'],
    metrics: [],
    grain_keys: ['campaign.id', 'campaign_conversion_goal.category', 'campaign_conversion_goal.origin'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    // Only the goals a campaign bids on. Google returns them for campaigns on the account's goals too.
    compileQuery: ({ campaignIds }) =>
      `SELECT campaign.id, campaign_conversion_goal.category, campaign_conversion_goal.origin, campaign_conversion_goal.biddable FROM campaign_conversion_goal WHERE campaign_conversion_goal.biddable = TRUE AND campaign.status != 'REMOVED'${campaignFilter(campaignIds)}`,
  },
  custom_conversion_goals: {
    recipe_id: 'custom_conversion_goals',
    version: RECIPE_VERSIONS.custom_conversion_goals!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'custom_conversion_goal',
    dimensions: ['custom_conversion_goal.resource_name', 'custom_conversion_goal.conversion_actions'],
    metrics: [],
    grain_keys: ['custom_conversion_goal.resource_name'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    compileQuery: () =>
      "SELECT custom_conversion_goal.resource_name, custom_conversion_goal.name, custom_conversion_goal.conversion_actions, custom_conversion_goal.status FROM custom_conversion_goal WHERE custom_conversion_goal.status != 'REMOVED'",
  },
  conversion_actions: {
    recipe_id: 'conversion_actions',
    version: RECIPE_VERSIONS.conversion_actions!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'conversion_action',
    dimensions: ['conversion_action.resource_name', 'conversion_action.primary_for_goal'],
    metrics: [],
    grain_keys: ['conversion_action.resource_name'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    compileQuery: () =>
      "SELECT conversion_action.resource_name, conversion_action.name, conversion_action.category, conversion_action.origin, conversion_action.type, conversion_action.primary_for_goal, conversion_action.status FROM conversion_action WHERE conversion_action.status != 'REMOVED'",
  },
  negative_configuration: {
    recipe_id: 'negative_configuration',
    version: RECIPE_VERSIONS.negative_configuration!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'campaign_criterion',
    dimensions: ['campaign.id', 'campaign_criterion.resource_name'],
    metrics: [],
    grain_keys: ['campaign_criterion.resource_name'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    compileQuery: ({ campaignIds }) =>
      `SELECT campaign.id, campaign.resource_name, campaign_criterion.resource_name, campaign_criterion.criterion_id, campaign_criterion.negative, campaign_criterion.status, campaign_criterion.keyword.text, campaign_criterion.keyword.match_type FROM campaign_criterion WHERE campaign_criterion.negative = TRUE AND campaign_criterion.type = 'KEYWORD'${campaignFilter(campaignIds)}`,
  },
  creative_configuration: {
    recipe_id: 'creative_configuration',
    version: RECIPE_VERSIONS.creative_configuration!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'ad_group_ad',
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_ad.resource_name'],
    metrics: [],
    grain_keys: ['ad_group_ad.resource_name'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    compileQuery: ({ campaignIds }) =>
      `SELECT campaign.id, ad_group.id, ad_group_ad.resource_name, ad_group_ad.status, ad_group_ad.policy_summary.approval_status, ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED'${campaignFilter(campaignIds)}`,
  },
  recommendation_subscriptions: {
    recipe_id: 'recommendation_subscriptions',
    version: RECIPE_VERSIONS.recommendation_subscriptions!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'config',
    resource: 'recommendation_subscription',
    dimensions: ['recommendation_subscription.resource_name', 'recommendation_subscription.type', 'recommendation_subscription.status'],
    metrics: [],
    grain_keys: ['recommendation_subscription.resource_name'],
    date_basis: null,
    reconciliation_parent: null,
    requires_date_window: false,
    imposed_limit: null,
    compileQuery: () =>
      'SELECT recommendation_subscription.resource_name, recommendation_subscription.type, recommendation_subscription.status FROM recommendation_subscription',
  },
};
