export const SYNTHETIC_MANAGER_ID = '9000000001';
export const SYNTHETIC_CUSTOMER_ID = '9001002003';
export const SYNTHETIC_DENIED_CUSTOMER_ID = '9001002099';
export const SYNTHETIC_CAMPAIGN_SEARCH_ID = '9223372036854775001';
export const SYNTHETIC_CAMPAIGN_AIMAX_ID = '9223372036854775002';
export const SYNTHETIC_CAMPAIGN_PMAX_ID = '9223372036854775003';

export function buildSyntheticConfigDatasets() {
  const cust = SYNTHETIC_CUSTOMER_ID;
  const cSearch = SYNTHETIC_CAMPAIGN_SEARCH_ID;
  const cAiMax = SYNTHETIC_CAMPAIGN_AIMAX_ID;
  const cPmax = SYNTHETIC_CAMPAIGN_PMAX_ID;

  return {
    campaigns: [
      {
        campaign: {
          id: cSearch,
          resourceName: `customers/${cust}/campaigns/${cSearch}`,
          name: 'DK - Search - Erhvervsrådgivning',
          status: 'ENABLED',
          advertisingChannelType: 'SEARCH',
          biddingStrategyType: 'MAXIMIZE_CONVERSIONS',
          targetCpaMicros: '900000000',
          networkSettings: { targetGoogleSearch: true, targetSearchNetwork: true },
          geoTargetTypeSetting: { positiveGeoTargetType: 'PRESENCE_OR_INTEREST' },
          aiMaxSetting: { enableAiMax: false },
          assetAutomationSettings: [],
        },
        campaignBudget: {
          resourceName: `customers/${cust}/campaignBudgets/7001`,
          amountMicros: '1200000000',
          type: 'STANDARD',
          explicitlyShared: false,
        },
      },
      {
        campaign: {
          id: cAiMax,
          resourceName: `customers/${cust}/campaigns/${cAiMax}`,
          name: 'DK - Search - AI Max Skat',
          status: 'ENABLED',
          advertisingChannelType: 'SEARCH',
          biddingStrategyType: 'MAXIMIZE_CONVERSION_VALUE',
          targetRoas: 4.5,
          networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false },
          geoTargetTypeSetting: { positiveGeoTargetType: 'PRESENCE' },
          aiMaxSetting: { enableAiMax: true },
          assetAutomationSettings: [
            { assetAutomationType: 'TEXT_ASSET_AUTOMATION', assetAutomationStatus: 'OPTED_IN' },
            { assetAutomationType: 'FINAL_URL_EXPANSION_TEXT_ASSET_AUTOMATION', assetAutomationStatus: 'OPTED_IN' },
          ],
        },
        campaignBudget: {
          resourceName: `customers/${cust}/campaignBudgets/7002`,
          amountMicros: '800000000',
          type: 'STANDARD',
          explicitlyShared: false,
        },
      },
      {
        campaign: {
          id: cPmax,
          resourceName: `customers/${cust}/campaigns/${cPmax}`,
          name: 'DK - PMax - Brand & Generisk',
          status: 'ENABLED',
          advertisingChannelType: 'PERFORMANCE_MAX',
          biddingStrategyType: 'MAXIMIZE_CONVERSIONS',
        },
        campaignBudget: {
          resourceName: `customers/${cust}/campaignBudgets/7003`,
          amountMicros: '500000000',
          type: 'STANDARD',
          explicitlyShared: false,
        },
      },
    ],
    adGroupsAndKeywords: [
      {
        campaign: { id: cSearch, name: 'DK - Search - Erhvervsrådgivning' },
        adGroup: { id: '5001', name: 'Erhvervsrådgivning', status: 'ENABLED', aiMaxAdGroupSetting: { disableSearchTermMatching: false } },
        adGroupCriterion: {
          resourceName: `customers/${cust}/adGroupCriteria/5001~8001`,
          status: 'ENABLED',
          negative: false,
          keyword: { text: 'revisor erhverv københavn', matchType: 'EXACT' },
        },
      },
      {
        campaign: { id: cSearch, name: 'DK - Search - Erhvervsrådgivning' },
        adGroup: { id: '5001', name: 'Erhvervsrådgivning', status: 'ENABLED', aiMaxAdGroupSetting: { disableSearchTermMatching: false } },
        adGroupCriterion: {
          resourceName: `customers/${cust}/adGroupCriteria/5001~8002`,
          status: 'ENABLED',
          negative: false,
          keyword: { text: 'bogholderi til virksomhed', matchType: 'PHRASE' },
        },
      },
      {
        campaign: { id: cAiMax, name: 'DK - Search - AI Max Skat' },
        adGroup: { id: '5002', name: 'AI Max — Skatterådgivning', status: 'ENABLED', aiMaxAdGroupSetting: { disableSearchTermMatching: false } },
        adGroupCriterion: {
          resourceName: `customers/${cust}/adGroupCriteria/5002~8003`,
          status: 'ENABLED',
          negative: false,
          keyword: { text: 'årsregnskab aps', matchType: 'BROAD' },
        },
      },
      {
        campaign: { id: cAiMax, name: 'DK - Search - AI Max Skat' },
        adGroup: { id: '5003', name: 'AI Max — Brand Opt-Out', status: 'ENABLED', aiMaxAdGroupSetting: { disableSearchTermMatching: true } },
        adGroupCriterion: {
          resourceName: `customers/${cust}/adGroupCriteria/5003~8004`,
          status: 'ENABLED',
          negative: false,
          keyword: { text: 'nordic skat rådgivning', matchType: 'EXACT' },
        },
      },
    ],
    // Four separate reads, as on the real API: the campaign's goal setting, the goals it bids on, the custom goals, the conversion actions.
    conversionConfig: [
      { campaign: { id: cSearch }, conversionGoalCampaignConfig: { goalConfigLevel: 'CAMPAIGN', customConversionGoal: `customers/${cust}/customConversionGoals/901` } },
      { campaign: { id: cAiMax }, conversionGoalCampaignConfig: { goalConfigLevel: 'CUSTOMER' } },
    ],
    campaignConversionGoals: [cSearch, cAiMax].map((id) => ({ campaign: { id }, campaignConversionGoal: { category: 'QUALIFIED_LEAD', origin: 'WEBSITE', biddable: true } })),
    customConversionGoals: [
      {
        customConversionGoal: {
          resourceName: `customers/${cust}/customConversionGoals/901`,
          name: 'B2B forespørgsler',
          status: 'ENABLED',
          conversionActions: [`customers/${cust}/conversionActions/101`, `customers/${cust}/conversionActions/102`],
        },
      },
    ],
    conversionActions: [
      { conversionAction: { resourceName: `customers/${cust}/conversionActions/101`, name: 'Kvalificeret B2B Forespørgsel', category: 'QUALIFIED_LEAD', origin: 'WEBSITE', type: 'WEBPAGE', primaryForGoal: true, status: 'ENABLED' } },
      { conversionAction: { resourceName: `customers/${cust}/conversionActions/102`, name: 'PDF Brochure Download', category: 'DOWNLOAD', origin: 'WEBSITE', type: 'WEBPAGE', primaryForGoal: false, status: 'ENABLED' } },
    ],
    negatives: [
      {
        campaign: { id: cSearch, resourceName: `customers/${cust}/campaigns/${cSearch}`, advertisingChannelType: 'SEARCH', status: 'ENABLED' },
        campaignCriterion: {
          resourceName: `customers/${cust}/campaignCriteria/${cSearch}~3001`,
          criterionId: '3001',
          negative: true,
          status: 'ENABLED',
          keyword: { text: 'jobansøgning revisor', matchType: 'EXACT' },
        },
      },
    ],
    targeting: [
      {
        campaign: { id: cSearch },
        campaignCriterion: { resourceName: `customers/${cust}/campaignCriteria/${cSearch}~4001`, type: 'LOCATION', location: { geoTargetConstant: 'geoTargetConstants/2208' }, negative: false, status: 'ENABLED' },
      },
      {
        campaign: { id: cSearch },
        campaignCriterion: { resourceName: `customers/${cust}/campaignCriteria/${cSearch}~4002`, type: 'LANGUAGE', language: { languageConstant: 'languageConstants/1009' }, negative: false, status: 'ENABLED' },
      },
    ],
    schedules: [
      {
        campaign: { id: cSearch },
        campaignCriterion: {
          resourceName: `customers/${cust}/campaignCriteria/${cSearch}~4101`,
          type: 'AD_SCHEDULE',
          status: 'ENABLED',
          adSchedule: { dayOfWeek: 'MONDAY', startHour: 8, startMinute: 'ZERO', endHour: 17, endMinute: 'ZERO' },
        },
      },
    ],
    creatives: [
      {
        campaign: { id: cSearch },
        adGroup: { id: '5001' },
        adGroupAd: {
          resourceName: `customers/${cust}/adGroupAds/5001~6001`,
          status: 'ENABLED',
          policySummary: { approvalStatus: 'APPROVED' },
          ad: {
            id: '6001',
            type: 'RESPONSIVE_SEARCH_AD',
            finalUrls: ['https://example.dk/erhvervsraadgivning'],
            responsiveSearchAd: {
              headlines: [
                { text: 'Erhvervsrevisor i København', pinnedField: 'HEADLINE_1' },
                { text: 'Fast pris på årsregnskab', pinnedField: null },
                { text: 'Book uforpligtende møde', pinnedField: null },
              ],
              descriptions: [
                { text: 'Statsautoriseret rådgivning til danske virksomheder med klar prissætning.', pinnedField: null },
                { text: 'Få svar inden for 24 timer fra en fast tilknyttet revisor.', pinnedField: null },
              ],
            },
          },
        },
      },
    ],
    recommendationSubscriptions: [
      {
        recommendationSubscription: {
          resourceName: `customers/${cust}/recommendationSubscriptions/KEYWORD`,
          type: 'KEYWORD',
          status: 'ENABLED',
        },
      },
    ],
  };
}
