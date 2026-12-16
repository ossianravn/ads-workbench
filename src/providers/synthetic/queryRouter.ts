import type { NegativeCriterionState } from '../types.ts';
import { methodRows } from './methodFixtures.ts';
import type { SyntheticDatasetSet } from './metricFixtures.ts';
import { isOverviewQuery, overviewRows } from './overviewFixtures.ts';
import { roundRows } from './roundFixtures.ts';

export function routeSyntheticQuery(
  query: string,
  datasets: SyntheticDatasetSet,
  negatives: Map<string, NegativeCriterionState>
): Record<string, unknown>[] {
  if (isOverviewQuery(query)) return overviewRows(query);
  const method = methodRows(query) ?? roundRows(query, datasets);
  if (method) return method;
  if (query.includes('FROM search_term_view')) return datasets.searchTerms;
  if (query.includes('FROM ai_max_search_term_ad_combination_view')) return datasets.aiMaxCombinations;
  if (query.includes('FROM expanded_landing_page_view')) return datasets.aiMaxExpandedUrls;
  if (query.includes('FROM final_url_expansion_asset_view')) return datasets.aiMaxExpansionAssets;
  if (query.includes('FROM keyword_view')) return datasets.keywordPerf;
  if (query.includes('FROM landing_page_view')) return datasets.landingPages;
  if (query.includes('FROM user_location_view') || query.includes('FROM geographic_view')) return datasets.geoEvidence;
  if (query.includes('FROM change_event')) return datasets.recentChanges;
  if (query.includes('FROM recommendation_subscription')) return datasets.recommendationSubscriptions;
  if (query.includes('FROM ad_group_ad') && query.includes('segments.date')) return datasets.adPerf;
  if (query.includes('FROM ad_group_ad')) return datasets.creatives;
  if (query.includes('FROM ad_group_criterion') || query.includes('FROM ad_group')) return datasets.adGroupsAndKeywords;
  if (query.includes('FROM conversion_goal_campaign_config')) return datasets.conversionConfig;
  if (query.includes('FROM campaign_conversion_goal')) return datasets.campaignConversionGoals;
  if (query.includes('FROM custom_conversion_goal')) return datasets.customConversionGoals;
  if (query.includes('FROM conversion_action')) return datasets.conversionActions;
  if (query.includes('FROM campaign_criterion') && query.includes('AD_SCHEDULE')) return datasets.schedules;
  if (query.includes('FROM campaign_criterion') && query.includes('negative = TRUE')) {
    return Array.from(negatives.values()).map((n) => ({
      campaign: { id: n.campaign_id, resourceName: n.campaign_resource, advertisingChannelType: n.campaign_channel_type, status: n.campaign_status },
      campaignCriterion: {
        resourceName: n.criterion_resource,
        criterionId: n.criterion_id,
        negative: n.negative,
        status: n.status,
        keyword: { text: n.text, matchType: n.match_type },
      },
    }));
  }
  if (query.includes('FROM campaign_criterion')) return datasets.targeting;
  if (query.includes('segments.conversion_action')) return datasets.conversionActionDaily;
  if (query.includes('segments.conversion_lag_bucket')) return datasets.conversionLag;
  if (query.includes('segments.ad_network_type')) return datasets.deliveryMix;
  if (query.includes('segments.day_of_week') || query.includes('segments.hour')) return datasets.schedulePerf;
  if (query.includes('search_budget_lost_impression_share')) return datasets.deliveryConstraints;
  if (query.includes('FROM campaign') && query.includes('segments.date')) return datasets.campaignDaily;
  if (query.includes('FROM campaign')) return datasets.campaigns;
  return [];
}
