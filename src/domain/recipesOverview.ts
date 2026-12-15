import type { Window } from '../contracts/common.ts';
import { GOOGLE_ADS_API_VERSION, RECIPE_VERSIONS } from '../version.ts';
import { campaignFilter, dateBetween, type RecipeDefinition } from './recipesConfig.ts';

const DAY_MS = 86_400_000;
const shift = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The period of the same length that ends the day before this one starts. */
export function windowBefore(window: Window): Window {
  const days = Math.round((Date.parse(`${window.end}T00:00:00Z`) - Date.parse(`${window.start}T00:00:00Z`)) / DAY_MS) + 1;
  return { ...window, start: shift(window.start, -days), end: shift(window.start, -1) };
}

const bothWindows = (window?: Window): string => dateBetween(window && { ...window, start: windowBefore(window).start });

const OVERVIEW_METRICS = [
  { name: 'metrics.impressions', unit: 'count' },
  { name: 'metrics.clicks', unit: 'count' },
  { name: 'metrics.cost_micros', unit: 'micros' },
  { name: 'metrics.conversions', unit: 'count' },
  { name: 'metrics.conversions_value', unit: 'major_currency' },
  { name: 'metrics.all_conversions', unit: 'count' },
];
const METRIC_FIELDS = OVERVIEW_METRICS.map((m) => m.name).join(', ');

function overviewRecipe(
  recipe_id: string,
  fields: Pick<RecipeDefinition, 'resource' | 'dimensions' | 'grain_keys' | 'compileQuery'>
): RecipeDefinition {
  return {
    recipe_id,
    version: RECIPE_VERSIONS[recipe_id]!,
    api_major: GOOGLE_ADS_API_VERSION,
    category: 'metric',
    metrics: OVERVIEW_METRICS,
    date_basis: 'interaction',
    reconciliation_parent: null,
    requires_date_window: true,
    imposed_limit: null,
    ...fields,
  };
}

/**
 * What an overview of the whole account reads. Unlike the review's queries these cover every campaign
 * type, and each answers with few rows (one per campaign, day or conversion action), so they also fit
 * tools that return a few hundred rows at a time.
 *
 * The two campaign queries read the whole account even when the scope names campaigns. Each campaign is
 * judged against the others of its kind, so reading fewer of them would change the verdict.
 */
export const OVERVIEW_RECIPES: Record<string, RecipeDefinition> = {
  overview_campaigns: overviewRecipe('overview_campaigns', {
    resource: 'campaign',
    dimensions: ['campaign.id', 'campaign.name', 'campaign.status', 'campaign.advertising_channel_type'],
    grain_keys: ['campaign.id'],
    compileQuery: ({ window }) =>
      `SELECT campaign.id, campaign.name, campaign.status, campaign.primary_status, campaign.primary_status_reasons, campaign.advertising_channel_type, campaign.bidding_strategy_type, campaign_budget.amount_micros, ${METRIC_FIELDS}, metrics.search_impression_share, metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share FROM campaign WHERE metrics.impressions > 0 AND ${dateBetween(window)} ORDER BY metrics.cost_micros DESC`,
  }),
  overview_campaigns_before: overviewRecipe('overview_campaigns_before', {
    resource: 'campaign',
    dimensions: ['campaign.id', 'campaign.name', 'campaign.advertising_channel_type'],
    grain_keys: ['campaign.id'],
    compileQuery: ({ window }) =>
      `SELECT campaign.id, campaign.name, campaign.advertising_channel_type, ${METRIC_FIELDS} FROM campaign WHERE metrics.impressions > 0 AND ${dateBetween(window && windowBefore(window))} ORDER BY metrics.cost_micros DESC`,
  }),
  overview_daily: overviewRecipe('overview_daily', {
    resource: 'customer',
    dimensions: ['segments.date'],
    // campaign.id is only there when the scope names campaigns; without it the rows are the whole account's.
    grain_keys: ['segments.date', 'campaign.id'],
    compileQuery: ({ window, campaignIds }) =>
      campaignIds?.length
        ? `SELECT campaign.id, segments.date, ${METRIC_FIELDS} FROM campaign WHERE ${bothWindows(window)}${campaignFilter(campaignIds)} ORDER BY segments.date`
        : `SELECT segments.date, ${METRIC_FIELDS} FROM customer WHERE ${bothWindows(window)} ORDER BY segments.date`,
  }),
  overview_conversions: {
    ...overviewRecipe('overview_conversions', {
      resource: 'customer',
      dimensions: ['segments.conversion_action_name', 'segments.conversion_action_category'],
      grain_keys: ['segments.conversion_action_name', 'segments.conversion_action_category', 'campaign.id'],
      compileQuery: ({ window, campaignIds }) =>
        `SELECT ${campaignIds?.length ? 'campaign.id, ' : ''}segments.conversion_action_name, segments.conversion_action_category, metrics.conversions, metrics.conversions_value, metrics.all_conversions FROM ${campaignIds?.length ? 'campaign' : 'customer'} WHERE metrics.all_conversions > 0 AND ${dateBetween(window)}${campaignFilter(campaignIds)} ORDER BY metrics.all_conversions DESC`,
    }),
    metrics: OVERVIEW_METRICS.slice(3),
  },
};

/** Everything an overview reads: its own queries and the review's change history. */
export const OVERVIEW_RECIPE_IDS = [...Object.keys(OVERVIEW_RECIPES), 'recent_changes'];
