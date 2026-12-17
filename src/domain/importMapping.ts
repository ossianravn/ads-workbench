import { majorToMicros } from './decimal.ts';
import { RECIPES } from './recipes.ts';

type Row = Record<string, unknown>;

/** English column headers of Google Ads report exports, and the API field each one holds. */
const HEADER_ALIASES: Record<string, string> = {
  'search term': 'search_term_view.search_term',
  'campaign id': 'campaign.id',
  campaign: 'campaign.name',
  'ad group id': 'ad_group.id',
  'ad group': 'ad_group.name',
  day: 'segments.date',
  'impr.': 'metrics.impressions',
  impressions: 'metrics.impressions',
  clicks: 'metrics.clicks',
  cost: 'metrics.cost',
  conversions: 'metrics.conversions',
  'conv. value': 'metrics.conversions_value',
  'conversion action': 'segments.conversion_action_name',
  'currency code': 'customer.currency_code',
};

/** The fields the review reads from the reports people export by hand. Other recipes fall back to their key fields. */
const REVIEW_FIELDS: Record<string, string[]> = {
  search_terms: ['campaign.id', 'search_term_view.search_term', 'metrics.cost_micros', 'metrics.conversions'],
  campaign_daily: ['campaign.id', 'segments.date', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions'],
  conversion_lag: ['campaign.id', 'segments.conversion_lag_bucket', 'metrics.conversions'],
  conversion_action_daily: ['campaign.id', 'segments.date', 'segments.conversion_action', 'metrics.conversions'],
  campaign_conversion_goals: ['campaign.id', 'campaign_conversion_goal.category', 'campaign_conversion_goal.origin', 'campaign_conversion_goal.biddable'],
  conversion_actions: ['conversion_action.resource_name', 'conversion_action.category', 'conversion_action.origin', 'conversion_action.primary_for_goal'],
  overview_campaigns: ['campaign.id', 'campaign.name', 'campaign.advertising_channel_type', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions'],
  overview_campaigns_before: ['campaign.id', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions'],
  // Without campaign.id these two cover the whole account, which is what an overview of everything reads.
  overview_daily: ['segments.date', 'metrics.cost_micros', 'metrics.conversions'],
  overview_conversions: ['segments.conversion_action_name', 'metrics.conversions', 'metrics.all_conversions'],
  // The keyword is empty for a search AI Max found without one.
  searches_by_cost: ['campaign.id', 'ad_group.id', 'search_term_view.search_term', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions'],
  searches_by_conversions: ['campaign.id', 'ad_group.id', 'search_term_view.search_term', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions'],
  wide_keywords: ['campaign.id', 'ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions'],
  // The rank share is left out by Google for a keyword it has none for.
  keyword_bids: ['campaign.id', 'ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type', 'ad_group_criterion.effective_cpc_bid_micros', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions'],
  round_ads: ['campaign.id', 'ad_group.id', 'ad_group_ad.ad.id', 'metrics.impressions', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions'],
  new_ads: ['change_event.change_resource_name'],
  keyword_results: ['ad_group.id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type', 'ad_group_criterion.status', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions'],
  ad_pages: ['ad_group.id', 'landing_page_view.unexpanded_final_url', 'metrics.clicks'],
  campaign_pages: ['campaign.id', 'landing_page_view.unexpanded_final_url', 'metrics.clicks'],
  account_keywords: ['campaign.id', 'campaign.name', 'ad_group.id', 'ad_group.name', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type'],
  // pinned_field is empty for a text that is not pinned, and an answer without any pinned text leaves it out.
  ad_text_performance: ['ad_group_ad.ad.id', 'ad_group_ad_asset_view.field_type', 'asset.text_asset.text', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions'],
};

/**
 * Fields the query selected that no row of the answer holds. Google leaves out a field without a value,
 * and a tool that returns a flat table drops every field that holds a list, without saying so.
 */
export function selectedButAbsent(query: string, rows: Row[]): string[] {
  const selected = /^\s*SELECT\s+([\s\S]+?)\s+FROM\s/i.exec(query)?.[1]?.split(',').map((field) => field.trim()).filter(Boolean) ?? [];
  if (rows.length === 0) return [];
  const present = new Set(rows.flatMap((row) => Object.entries(row).filter(([, value]) => value !== null && value !== undefined).map(([key]) => key)));
  // Asking for a resource ("campaign.network_settings") can come back as its parts.
  return selected.filter((field) => !present.has(field) && ![...present].some((key) => key.startsWith(`${field}.`)));
}

const API_NAME_FIELDS = ['segments.conversion_lag_bucket'];

export function fieldsTheReviewReads(recipeId: string): string[] {
  const recipe = RECIPES[recipeId];
  if (!recipe) return [];
  if (REVIEW_FIELDS[recipeId]) return REVIEW_FIELDS[recipeId]!;
  const keys = recipe.grain_keys.filter((k) => !k.endsWith('.resource_name'));
  return keys.length > 0 ? keys : recipe.grain_keys;
}

/** Which field each file column lands in: the caller's mapping first, then the known export headers. */
export function columnTargets(headers: string[], columns: Record<string, string> = {}): Record<string, string> {
  const taken = new Set(headers);
  const targets: Record<string, string> = {};
  for (const header of headers) {
    const target = columns[header] ?? HEADER_ALIASES[header.trim().toLowerCase()];
    if (!target || target === header || (taken.has(target) && !columns[header])) continue;
    targets[header] = target;
    taken.add(target);
  }
  return targets;
}

export interface MappedImport {
  rows: Row[];
  headers: string[];
  applied_columns: Record<string, string>;
  missing_fields: string[];
}

/**
 * Renames an imported report's columns to the field names the review reads, turns a cost in
 * currency units into micros, and says which fields the recipe's checks would not find.
 */
export function mapImportedRows(rows: Row[], headers: string[], recipeId: string, columns: Record<string, string> = {}): MappedImport {
  const targets = columnTargets(headers, columns);
  const mapped = rows.map((row) => {
    const out: Row = {};
    for (const [key, value] of Object.entries(row)) out[targets[key] ?? key] = value;
    const cost = out['metrics.cost'];
    if (out['metrics.cost_micros'] === undefined && cost !== undefined) {
      out['metrics.cost_micros'] = /^-?\d+(?:\.\d+)?$/.test(String(cost)) ? majorToMicros(String(cost), { allowRounding: true }) : null;
    }
    return out;
  });
  // A report with headers and no rows still shows which columns it has.
  const present = new Set([...headers.map((header) => targets[header] ?? header), ...mapped.flatMap((row) => Object.keys(row))]);
  if (present.has('metrics.cost')) present.add('metrics.cost_micros');
  const required = fieldsTheReviewReads(recipeId);
  // The review compares these values with Google's API names; a report export spells them as text ("2-3 days").
  const misspelled = API_NAME_FIELDS.filter((field) => required.includes(field) && mapped.some((row) => row[field] != null && !/^[A-Z][A-Z0-9_]*$/.test(String(row[field]))));
  return {
    rows: mapped,
    headers: [...present],
    applied_columns: targets,
    missing_fields: [...required.filter((field) => !present.has(field)), ...misspelled.map((field) => `${field} (as Google Ads API names, for example LESS_THAN_ONE_DAY)`)],
  };
}
