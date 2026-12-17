import type { SyntheticDatasetSet } from './metricFixtures.ts';

type Metric = 'clicks' | 'costMicros' | 'conversions';
interface SearchRow {
  campaign: { id: string };
  adGroup: { id: string; name: string };
  searchTermView: { searchTerm: string };
  segments: { searchTermMatchSource: string };
  metrics: Record<Metric, string>;
}
interface KeywordRow {
  campaign: { id: string };
  adGroup: { id: string; name: string };
  adGroupCriterion: { status: string; keyword: { text: string; matchType: string } };
}

/** The keyword that caught a search: the one with the same text, else the ad group's widest. AI Max shows ads without one. */
function caughtBy(row: SearchRow, keywords: KeywordRow[]): KeywordRow | undefined {
  if (row.segments.searchTermMatchSource === 'AI_MAX_KEYWORDLESS') return undefined;
  const inGroup = keywords.filter((k) => k.adGroup.id === row.adGroup.id);
  return inGroup.find((k) => k.adGroupCriterion.keyword.text === row.searchTermView.searchTerm) ?? inGroup.find((k) => k.adGroupCriterion.keyword.matchType !== 'EXACT');
}

/** The example's answers to the weekly round's queries, made from the same searches as the rest of the example. */
export function roundRows(query: string, datasets: SyntheticDatasetSet): Record<string, unknown>[] | null {
  const ofSearches = query.includes('FROM search_term_view') && query.includes('segments.keyword.info.text');
  const ofKeywords = query.includes('FROM keyword_view') && query.includes("match_type != 'EXACT'");
  // What became of changed keywords: every keyword with its status, also those nobody clicked.
  const ofResults = query.includes('FROM keyword_view') && query.includes("ad_group_criterion.status IN ('ENABLED', 'PAUSED')");
  // Every campaign in the example lets Google set the bids, so none of its keywords has a bid to change.
  if (query.includes("campaign.bidding_strategy_type = 'MANUAL_CPC'")) return [];
  if (!ofSearches && !ofKeywords && !ofResults) return null;

  const keywords = datasets.adGroupsAndKeywords as unknown as KeywordRow[];
  const searches = datasets.searchTerms as unknown as SearchRow[];

  if (ofKeywords || ofResults) {
    return keywords
      .filter((k) => ofResults || k.adGroupCriterion.keyword.matchType !== 'EXACT')
      .map((k) => {
        const caught = searches.filter((s) => caughtBy(s, keywords) === k);
        const sum = (m: Metric) => String(caught.reduce((n, s) => n + Number(s.metrics[m]), 0));
        return { campaign: { id: k.campaign.id }, adGroup: k.adGroup, adGroupCriterion: { keyword: k.adGroupCriterion.keyword, ...(ofResults ? { status: k.adGroupCriterion.status } : {}) }, metrics: { clicks: sum('clicks'), costMicros: sum('costMicros'), conversions: sum('conversions') } };
      })
      .filter((r) => ofResults || Number(r.metrics.clicks) > 0);
  }

  const order: Metric = query.includes('metrics.conversions > 0') ? 'conversions' : 'costMicros';
  return searches
    .filter((s) => Number(s.metrics[order]) > 0 && !keywords.some((k) => k.adGroupCriterion.keyword.text === s.searchTermView.searchTerm))
    .map((s) => {
      const keyword = caughtBy(s, keywords)?.adGroupCriterion.keyword;
      return { campaign: s.campaign, adGroup: s.adGroup, searchTermView: { searchTerm: s.searchTermView.searchTerm }, ...(keyword ? { segments: { keyword: { info: keyword } } } : {}), metrics: s.metrics };
    })
    .sort((a, b) => Number(b.metrics[order]) - Number(a.metrics[order]));
}
