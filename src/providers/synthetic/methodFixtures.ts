import { SYNTHETIC_CAMPAIGN_SEARCH_ID } from './configFixtures.ts';

type Row = Record<string, unknown>;

/** [impressions, clicks, whole kroner, conversions] in the example's four weeks. */
type Figures = [impressions: number, clicks: number, cost: number, conversions: number];

const metrics = ([impressions, clicks, cost, conversions]: Figures) => ({
  impressions: String(impressions),
  clicks: String(clicks),
  costMicros: String(cost * 1_000_000),
  conversions: String(conversions),
});

interface ExampleText {
  adGroupId: string;
  adId: string;
  field: 'HEADLINE' | 'DESCRIPTION';
  pinned: string | null;
  text: string;
  figures: Figures;
}

/** The same texts as in the example's ads, one per row, the way ad_group_ad_asset_view returns them. */
const AD_TEXTS: ExampleText[] = [
  { adGroupId: '5001', adId: '6001', field: 'HEADLINE', pinned: 'HEADLINE_1', text: 'Erhvervsrevisor i København', figures: [910, 134, 7800, 4] },
  { adGroupId: '5001', adId: '6001', field: 'DESCRIPTION', pinned: null, text: 'Statsautoriseret rådgivning til danske virksomheder med klar prissætning.', figures: [880, 130, 7560, 4] },
  { adGroupId: '5001', adId: '6001', field: 'HEADLINE', pinned: null, text: 'Fast pris på årsregnskab', figures: [805, 121, 7050, 4] },
  { adGroupId: '5001', adId: '6001', field: 'HEADLINE', pinned: null, text: 'Book uforpligtende møde', figures: [640, 88, 5100, 2] },
  { adGroupId: '5001', adId: '6001', field: 'DESCRIPTION', pinned: null, text: 'Få svar inden for 24 timer fra en fast tilknyttet revisor.', figures: [410, 57, 3320, 1] },
];

/** The example's answers to the queries of the Search method, or null for a query that is not one of them. */
export function methodRows(query: string): Row[] | null {
  if (query.includes('FROM ad_group_ad_asset_view')) {
    return AD_TEXTS.map((t) => ({
      campaign: { id: SYNTHETIC_CAMPAIGN_SEARCH_ID },
      adGroup: { id: t.adGroupId },
      adGroupAd: { ad: { id: t.adId } },
      adGroupAdAssetView: { fieldType: t.field, ...(t.pinned ? { pinnedField: t.pinned } : {}) },
      asset: { textAsset: { text: t.text } },
      metrics: metrics(t.figures),
    }));
  }
  return null;
}
