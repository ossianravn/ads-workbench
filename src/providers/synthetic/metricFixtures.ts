import {
  buildSyntheticConfigDatasets,
  SYNTHETIC_CAMPAIGN_AIMAX_ID,
  SYNTHETIC_CAMPAIGN_SEARCH_ID,
  SYNTHETIC_CUSTOMER_ID,
} from './configFixtures.ts';

export interface SyntheticDatasetSet {
  campaigns: Record<string, unknown>[];
  adGroupsAndKeywords: Record<string, unknown>[];
  conversionConfig: Record<string, unknown>[];
  campaignConversionGoals: Record<string, unknown>[];
  customConversionGoals: Record<string, unknown>[];
  conversionActions: Record<string, unknown>[];
  negatives: Record<string, unknown>[];
  targeting: Record<string, unknown>[];
  schedules: Record<string, unknown>[];
  creatives: Record<string, unknown>[];
  recommendationSubscriptions: Record<string, unknown>[];
  campaignDaily: Record<string, unknown>[];
  searchTerms: Record<string, unknown>[];
  keywordPerf: Record<string, unknown>[];
  conversionActionDaily: Record<string, unknown>[];
  conversionLag: Record<string, unknown>[];
  deliveryMix: Record<string, unknown>[];
  schedulePerf: Record<string, unknown>[];
  geoEvidence: Record<string, unknown>[];
  deliveryConstraints: Record<string, unknown>[];
  landingPages: Record<string, unknown>[];
  adPerf: Record<string, unknown>[];
  recentChanges: Record<string, unknown>[];
  aiMaxCombinations: Record<string, unknown>[];
  aiMaxExpandedUrls: Record<string, unknown>[];
  aiMaxExpansionAssets: Record<string, unknown>[];
}

export function buildSyntheticDatasets(opts: { largeSearchTermCount?: number } = {}): SyntheticDatasetSet {
  const cust = SYNTHETIC_CUSTOMER_ID;
  const cSearch = SYNTHETIC_CAMPAIGN_SEARCH_ID;
  const cAiMax = SYNTHETIC_CAMPAIGN_AIMAX_ID;
  const cfg = buildSyntheticConfigDatasets();

  const baseSearchTerms: Record<string, unknown>[] = [
    {
      campaign: { id: cSearch, resourceName: `customers/${cust}/campaigns/${cSearch}`, advertisingChannelType: 'SEARCH' },
      adGroup: { id: '5001', name: 'Erhvervsrådgivning' },
      searchTermView: { resourceName: `customers/${cust}/searchTermViews/${cSearch}~5001~t1`, searchTerm: 'gratis rådgivning skat' },
      segments: { date: '2026-11-15', searchTermMatchSource: 'BROAD_MATCH' },
      metrics: { impressions: '420', clicks: '48', costMicros: '2400000000', conversions: '0', conversionsValue: '0' },
    },
    {
      campaign: { id: cSearch, resourceName: `customers/${cust}/campaigns/${cSearch}`, advertisingChannelType: 'SEARCH' },
      adGroup: { id: '5001', name: 'Erhvervsrådgivning' },
      searchTermView: { resourceName: `customers/${cust}/searchTermViews/${cSearch}~5001~t2`, searchTerm: 'revisor erhverv københavn' },
      segments: { date: '2026-11-15', searchTermMatchSource: 'EXACT_MATCH' },
      metrics: { impressions: '310', clicks: '62', costMicros: '3100000000', conversions: '3.5', conversionsValue: '52500.5' },
    },
    {
      campaign: { id: cSearch, resourceName: `customers/${cust}/campaigns/${cSearch}`, advertisingChannelType: 'SEARCH' },
      adGroup: { id: '5001', name: 'Erhvervsrådgivning' },
      searchTermView: { resourceName: `customers/${cust}/searchTermViews/${cSearch}~5001~t3`, searchTerm: 'bogholderi til virksomhed pris' },
      segments: { date: '2026-11-26', searchTermMatchSource: 'PHRASE_MATCH' },
      metrics: { impressions: '180', clicks: '24', costMicros: '1800000000', conversions: '0.5', conversionsValue: '7500' },
    },
    {
      campaign: { id: cAiMax, resourceName: `customers/${cust}/campaigns/${cAiMax}`, advertisingChannelType: 'SEARCH' },
      adGroup: { id: '5002', name: 'AI Max — Skatterådgivning' },
      searchTermView: { resourceName: `customers/${cust}/searchTermViews/${cAiMax}~5002~t4`, searchTerm: 'årsregnskab aps pris' },
      segments: { date: '2026-11-18', searchTermMatchSource: 'AI_MAX_KEYWORDLESS' },
      metrics: { impressions: '260', clicks: '35', costMicros: '1750000000', conversions: '2', conversionsValue: '30000' },
    },
    {
      campaign: { id: cAiMax, resourceName: `customers/${cust}/campaigns/${cAiMax}`, advertisingChannelType: 'SEARCH' },
      adGroup: { id: '5002', name: 'AI Max — Skatterådgivning' },
      searchTermView: { resourceName: `customers/${cust}/searchTermViews/${cAiMax}~5002~t5`, searchTerm: 'studiejob bogholder' },
      segments: { date: '2026-11-18', searchTermMatchSource: 'AI_MAX_BROAD_MATCH' },
      metrics: { impressions: '150', clicks: '20', costMicros: '950000000', conversions: '0', conversionsValue: '0' },
    },
  ];

  const searchTerms = [...baseSearchTerms];
  const extraCount = Math.max(0, (opts.largeSearchTermCount ?? 0) - baseSearchTerms.length);
  for (let i = 0; i < extraCount; i++) {
    const idx = i + 1;
    searchTerms.push({
      campaign: { id: cSearch, resourceName: `customers/${cust}/campaigns/${cSearch}`, advertisingChannelType: 'SEARCH' },
      adGroup: { id: '5001', name: 'Erhvervsrådgivning' },
      searchTermView: {
        resourceName: `customers/${cust}/searchTermViews/${cSearch}~5001~gen_${idx}`,
        searchTerm: `erhverv revisor forespørgsel ${idx}`,
      },
      segments: { date: '2026-11-16', searchTermMatchSource: 'BROAD_MATCH' },
      metrics: { impressions: '10', clicks: '1', costMicros: '1000000', conversions: '0', conversionsValue: '0' },
    });
  }

  const extraMicros = BigInt(extraCount) * 1_000_000n;
  const searchVisibleMicros = 2_400_000_000n + 3_100_000_000n + 1_800_000_000n + extraMicros;
  const searchWithheldResidual = 500_000_000n;
  const aiMaxVisibleMicros = 1_750_000_000n + 950_000_000n;

  return {
    ...cfg,
    campaignDaily: [
      {
        campaign: { id: cSearch, resourceName: `customers/${cust}/campaigns/${cSearch}`, advertisingChannelType: 'SEARCH' },
        segments: { date: '2026-11-15' },
        metrics: {
          impressions: String(910 + extraCount * 10),
          clicks: String(134 + extraCount),
          costMicros: (searchVisibleMicros + searchWithheldResidual).toString(),
          conversions: '4',
          conversionsValue: '60000.5',
        },
      },
      {
        campaign: { id: cAiMax, resourceName: `customers/${cust}/campaigns/${cAiMax}`, advertisingChannelType: 'SEARCH' },
        segments: { date: '2026-11-18' },
        metrics: {
          impressions: '410',
          clicks: '55',
          costMicros: aiMaxVisibleMicros.toString(),
          conversions: '2',
          conversionsValue: '30000',
        },
      },
    ],
    searchTerms,
    keywordPerf: [
      {
        campaign: { id: cSearch },
        adGroup: { id: '5001' },
        adGroupCriterion: { criterionId: '8001', keyword: { text: 'revisor erhverv københavn', matchType: 'EXACT' } },
        segments: { date: '2026-11-15' },
        metrics: { impressions: '310', clicks: '62', costMicros: '3100000000', conversions: '3.5', conversionsValue: '52500.5' },
      },
    ],
    conversionActionDaily: [
      {
        campaign: { id: cSearch },
        segments: { date: '2026-11-15', conversionAction: `customers/${cust}/conversionActions/101`, conversionActionName: 'Kvalificeret B2B Forespørgsel' },
        metrics: { conversions: '3.5', conversionsValue: '52500.5' },
      },
      {
        campaign: { id: cSearch },
        segments: { date: '2026-11-15', conversionAction: `customers/${cust}/conversionActions/102`, conversionActionName: 'PDF Brochure Download' },
        metrics: { conversions: '0.5', conversionsValue: '7500' },
      },
    ],
    conversionLag: [
      { campaign: { id: cSearch }, segments: { conversionLagBucket: 'LESS_THAN_ONE_DAY' }, metrics: { conversions: '1.5' } },
      { campaign: { id: cSearch }, segments: { conversionLagBucket: 'SEVEN_TO_FOURTEEN_DAYS' }, metrics: { conversions: '2.5' } },
    ],
    deliveryMix: [
      { campaign: { id: cSearch }, segments: { date: '2026-11-15', adNetworkType: 'SEARCH' }, metrics: { impressions: '800', clicks: '120', costMicros: '7200000000', conversions: '4' } },
      { campaign: { id: cSearch }, segments: { date: '2026-11-15', adNetworkType: 'SEARCH_PARTNERS' }, metrics: { impressions: '110', clicks: '14', costMicros: '600000000', conversions: '0' } },
    ],
    schedulePerf: [
      { campaign: { id: cSearch }, segments: { date: '2026-10-25', dayOfWeek: 'SUNDAY', hour: 2 }, metrics: { impressions: '25', clicks: '3', costMicros: '120000000', conversions: '0' } },
      { campaign: { id: cSearch }, segments: { date: '2026-11-16', dayOfWeek: 'MONDAY', hour: 10 }, metrics: { impressions: '240', clicks: '45', costMicros: '2100000000', conversions: '2.5' } },
    ],
    geoEvidence: [
      { campaign: { id: cSearch }, userLocationView: { countryCriterionId: '2208' }, segments: { geoTargetRegion: 'geoTargetConstants/20238' }, metrics: { impressions: '850', clicks: '128', costMicros: '7400000000', conversions: '4' } },
    ],
    deliveryConstraints: [
      {
        campaign: { id: cSearch },
        segments: { date: '2026-11-15' },
        metrics: { impressions: '620', searchImpressionShare: '0.62', searchBudgetLostImpressionShare: '0.24', searchRankLostImpressionShare: '0.14' },
      },
    ],
    landingPages: [
      {
        campaign: { id: cSearch },
        landingPageView: { unexpandedFinalUrl: 'https://example.dk/erhvervsraadgivning' },
        metrics: { impressions: '910', clicks: '134', costMicros: '7800000000', conversions: '4', conversionsValue: '60000.5' },
      },
    ],
    adPerf: [
      {
        campaign: { id: cSearch },
        adGroup: { id: '5001' },
        adGroupAd: { ad: { id: '6001' } },
        segments: { date: '2026-11-15' },
        metrics: { impressions: '910', clicks: '134', costMicros: '7800000000', conversions: '4', conversionsValue: '60000.5' },
      },
    ],
    recentChanges: [
      {
        changeEvent: {
          resourceName: `customers/${cust}/changeEvents/chg_auto_1`,
          changeDateTime: '2026-11-14 09:15:00.000000',
          changeResourceType: 'AD_GROUP_CRITERION',
          clientType: 'GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION',
          resourceChangeOperation: 'CREATE',
          changedFields: 'keyword.text,keyword.matchType',
          campaign: `customers/${cust}/campaigns/${cSearch}`,
        },
      },
      // Google's change history has no events for conversion actions, so the example's second
      // change is one the API does return: a budget edit.
      {
        changeEvent: {
          resourceName: `customers/${cust}/changeEvents/chg_budget_2`,
          changeDateTime: '2026-11-20 11:00:00.000000',
          changeResourceType: 'CAMPAIGN_BUDGET',
          clientType: 'GOOGLE_ADS_WEB_CLIENT',
          resourceChangeOperation: 'UPDATE',
          changedFields: 'amountMicros',
          campaign: `customers/${cust}/campaigns/${cSearch}`,
        },
      },
    ],
    aiMaxCombinations: [
      {
        campaign: { id: cAiMax },
        aiMaxSearchTermAdCombinationView: {
          searchTerm: 'årsregnskab aps pris',
          headline: 'Årsregnskab for ApS — Fast pris',
          landingPage: 'https://example.dk/aarsregnskab-aps',
        },
        segments: { date: '2026-11-18' },
        metrics: { impressions: '260', clicks: '35', costMicros: '1750000000', conversions: '2', conversionsValue: '30000' },
      },
      {
        campaign: { id: cAiMax },
        aiMaxSearchTermAdCombinationView: {
          searchTerm: 'studiejob bogholder',
          headline: 'Karriere hos Nordic Skat',
          landingPage: 'https://example.dk/karriere',
        },
        segments: { date: '2026-11-18' },
        metrics: { impressions: '150', clicks: '20', costMicros: '950000000', conversions: '0', conversionsValue: '0' },
      },
    ],
    aiMaxExpandedUrls: [
      {
        campaign: { id: cAiMax },
        expandedLandingPageView: { expandedFinalUrl: 'https://example.dk/karriere' },
        metrics: { impressions: '150', clicks: '20', costMicros: '950000000', conversions: '0', conversionsValue: '0' },
      },
    ],
    aiMaxExpansionAssets: [
      {
        campaign: { id: cAiMax, advertisingChannelType: 'SEARCH' },
        adGroup: { id: '5002' },
        finalUrlExpansionAssetView: { finalUrl: 'https://example.dk/karriere', status: 'ENABLED' },
        metrics: { impressions: '150', clicks: '20', costMicros: '950000000', conversions: '0' },
      },
    ],
  };
}
