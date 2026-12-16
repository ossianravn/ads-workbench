import { GOOGLE_ADS_API_VERSION, RECIPE_VERSIONS } from '../version.ts';
import { campaignFilter, dateBetween, type RecipeDefinition } from './recipesConfig.ts';

const METRICS = [
  { name: 'metrics.impressions', unit: 'count' },
  { name: 'metrics.clicks', unit: 'count' },
  { name: 'metrics.cost_micros', unit: 'micros' },
  { name: 'metrics.conversions', unit: 'count' },
];
const METRIC_FIELDS = METRICS.map((m) => m.name).join(', ');

function methodRecipe(recipe_id: string, fields: Pick<RecipeDefinition, 'resource' | 'dimensions' | 'grain_keys' | 'compileQuery'>): RecipeDefinition {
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

/**
 * What the Search method reads: totals over the whole period instead of one row per day, with the most
 * expensive first, so an answer that is cut short still holds what matters most.
 */
export const METHOD_RECIPES: Record<string, RecipeDefinition> = {
  // One row per headline or description in an ad. creative_configuration holds the same texts as a list
  // inside one field, and tools that return a flat table leave that field out without saying so.
  ad_text_performance: methodRecipe('ad_text_performance', {
    resource: 'ad_group_ad_asset_view',
    dimensions: ['campaign.id', 'ad_group.id', 'ad_group_ad.ad.id', 'ad_group_ad_asset_view.field_type', 'ad_group_ad_asset_view.pinned_field', 'asset.text_asset.text'],
    grain_keys: ['ad_group.id', 'ad_group_ad.ad.id', 'ad_group_ad_asset_view.field_type', 'ad_group_ad_asset_view.pinned_field', 'asset.text_asset.text'],
    compileQuery: ({ window, campaignIds }) =>
      `SELECT campaign.id, ad_group.id, ad_group_ad.ad.id, ad_group_ad_asset_view.field_type, ad_group_ad_asset_view.pinned_field, asset.text_asset.text, ${METRIC_FIELDS} FROM ad_group_ad_asset_view WHERE campaign.advertising_channel_type = 'SEARCH' AND campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND ad_group_ad.status = 'ENABLED' AND ad_group_ad_asset_view.enabled = TRUE AND ad_group_ad_asset_view.field_type IN ('HEADLINE', 'DESCRIPTION') AND ${dateBetween(window)}${campaignFilter(campaignIds)} ORDER BY metrics.cost_micros DESC`,
  }),
};
