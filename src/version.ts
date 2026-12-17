export const PRODUCT_NAME = 'ads-workbench';
export const PRODUCT_VERSION = '0.1.0';
export const SCHEMA_VERSION = '1.0' as const;
export const CORE_VERSION = '0.1.0';
export const WORKSPACE_SCHEMA_VERSION = 1;
export const GOOGLE_ADS_API_VERSION = 'v26';
export const AGENT_PLUGINS_SPEC_VERSION = '1.0.0';
export const AGENT_PLUGINS_SPEC_COMMIT = 'a22c4937fb463d79e4a9d361580aa56d2116a631';
export const DECISION_DATE = '2026-12-11';

export const OPEN_CU_BASELINE_COMMIT = 'f49821dc8e85f91bf2072ef8a07efacdebc4e7d7';

export const RECIPE_VERSIONS: Record<string, string> = {
  account_inventory: '1.0.0',
  campaign_configuration: '1.0.0',
  targeting_configuration: '1.0.0',
  schedule_configuration: '1.0.0',
  ad_group_keyword_configuration: '1.1.0',
  conversion_configuration: '1.1.0',
  campaign_conversion_goals: '1.0.0',
  custom_conversion_goals: '1.0.0',
  conversion_actions: '1.0.0',
  negative_configuration: '1.0.0',
  creative_configuration: '1.0.0',
  recommendation_subscriptions: '1.0.0',
  campaign_daily: '1.0.0',
  search_terms: '1.0.0',
  keyword_performance: '1.0.0',
  conversion_action_daily: '1.0.0',
  conversion_lag: '1.0.0',
  delivery_mix: '1.0.0',
  schedule_performance: '1.0.0',
  geographic_evidence: '1.0.0',
  search_delivery_constraints: '1.1.0',
  landing_page_performance: '1.0.0',
  ad_performance: '1.0.0',
  recent_changes: '1.1.0',
  ai_max_combinations: '1.0.0',
  ai_max_expanded_urls: '1.1.0',
  ai_max_expansion_assets: '1.1.0',
  overview_campaigns: '1.0.0',
  overview_campaigns_before: '1.0.0',
  overview_daily: '1.0.0',
  overview_conversions: '1.0.0',
  ad_text_performance: '1.0.0',
  account_keywords: '1.0.0',
  searches_by_cost: '1.0.0',
  searches_by_conversions: '1.0.0',
  wide_keywords: '1.0.0',
  keyword_bids: '1.0.0',
  round_ads: '1.0.0',
  new_ads: '1.0.0',
  ad_pages: '1.1.0',
  campaign_pages: '1.0.0',
  keyword_results: '1.0.0',
};

export const RULE_VERSIONS: Record<string, string> = {
  'MEAS-01': '1.3.0',
  'MEAS-02': '1.1.0',
  'MEAS-03': '1.0.0',
  'INT-01': '1.2.0',
  'INT-02': '1.0.0',
  'STR-01': '1.1.0',
  'GEO-01': '1.0.0',
  'NET-01': '1.1.0',
  'SCHED-01': '1.1.1',
  'AUTO-01': '1.0.0',
  'BID-01': '1.1.0',
  'BUD-01': '1.1.0',
  'IS-01': '1.1.0',
  'AD-01': '1.2.0',
  'PAGE-01': '1.1.1',
  'CHANGE-01': '1.2.0',
  'AI-01': '1.2.0',
  'MIG-01': '1.0.1',
  negative_matcher: '1.0.0',
  rsa_validator: '1.1.0',
  search_method: '1.0.0',
  editor_export_v1: '1.0.0',
};

export function currentVersions(provider = 'google-ads-v26') {
  return {
    schema: SCHEMA_VERSION,
    core: CORE_VERSION,
    api: GOOGLE_ADS_API_VERSION,
    provider,
    query_recipes: { ...RECIPE_VERSIONS },
    rules: { ...RULE_VERSIONS },
  };
}
