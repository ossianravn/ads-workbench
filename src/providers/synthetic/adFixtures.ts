import { SYNTHETIC_CAMPAIGN_SEARCH_ID, SYNTHETIC_CUSTOMER_ID } from './configFixtures.ts';

type Row = Record<string, unknown>;

/** [impressions, clicks, whole kroner, conversions] in the example's four weeks. */
type Figures = [impressions: number, clicks: number, cost: number, conversions: number];

const metrics = ([impressions, clicks, cost, conversions]: Figures) => ({
  impressions: String(impressions),
  clicks: String(clicks),
  costMicros: String(cost * 1_000_000),
  conversions: String(conversions),
});

const GROUPS: Record<string, { campaign: string; name: string; page: string }> = {
  '5001': { campaign: SYNTHETIC_CAMPAIGN_SEARCH_ID, name: 'Erhvervsrådgivning', page: 'https://example.dk/erhvervsraadgivning' },
  '5004': { campaign: '9223372036854775004', name: 'Bogføring', page: 'https://example.dk/bogfoering' },
  '5005': { campaign: '9223372036854775006', name: 'Nordic Skat', page: 'https://example.dk/' },
};

interface ExampleAd {
  group: string;
  id: string;
  strength: string;
  /** The day it was made, when that is within the example's four weeks. */
  made?: string;
  figures: Figures;
}

/** One ad group with a clear loser, one with an ad that is too young to judge and one with too little traffic. Each adds up to its campaign in the overview. */
const ADS: ExampleAd[] = [
  { group: '5001', id: '6001', strength: 'AVERAGE', figures: [910, 134, 7800, 4] },
  { group: '5004', id: '6101', strength: 'GOOD', figures: [2500, 190, 3800, 8] },
  { group: '5004', id: '6102', strength: 'AVERAGE', figures: [1900, 130, 3000, 5] },
  { group: '5004', id: '6103', strength: 'EXCELLENT', figures: [1368, 92, 2600, 0] },
  { group: '5005', id: '6201', strength: 'GOOD', figures: [4600, 330, 1700, 11] },
  { group: '5005', id: '6202', strength: 'GOOD', figures: [3900, 280, 1450, 9] },
  { group: '5005', id: '6203', strength: 'AVERAGE', made: '2026-11-20', figures: [1160, 80, 450, 2] },
];

/** The texts of the ads, one per row, the way ad_group_ad_asset_view returns them. */
const TEXTS: Array<[ad: string, field: 'HEADLINE' | 'DESCRIPTION', pinned: string | null, text: string, figures: Figures]> = [
  ['6001', 'HEADLINE', 'HEADLINE_1', 'Erhvervsrevisor i København', [910, 134, 7800, 4]],
  ['6001', 'DESCRIPTION', null, 'Statsautoriseret rådgivning til danske virksomheder med klar prissætning.', [880, 130, 7560, 4]],
  ['6001', 'HEADLINE', null, 'Fast pris på årsregnskab', [805, 121, 7050, 4]],
  ['6001', 'HEADLINE', null, 'Book uforpligtende møde', [640, 88, 5100, 2]],
  ['6001', 'DESCRIPTION', null, 'Få svar inden for 24 timer fra en fast tilknyttet revisor.', [410, 57, 3320, 1]],
  ['6101', 'HEADLINE', 'HEADLINE_1', 'Bogføring til fast pris', [1300, 110, 1700, 8]],
  ['6101', 'HEADLINE', 'HEADLINE_1', 'Bogholder til din virksomhed', [1200, 80, 2100, 0]],
  ['6101', 'HEADLINE', null, 'Kend prisen på forhånd', [2300, 178, 3560, 8]],
  ['6101', 'DESCRIPTION', null, 'Vi tager bogføringen, så du kan passe forretningen.', [2410, 185, 3700, 8]],
  ['6102', 'HEADLINE', 'HEADLINE_1', 'Slip for bogføringen', [1900, 130, 3000, 5]],
  ['6102', 'HEADLINE', null, 'En fast bogholder ved din side', [1650, 112, 2600, 4]],
  ['6102', 'DESCRIPTION', null, 'Du får den samme bogholder hver måned.', [1820, 125, 2880, 5]],
  ['6103', 'HEADLINE', 'HEADLINE_1', 'Digital bogføring', [1368, 92, 2600, 0]],
  ['6103', 'HEADLINE', null, 'Kom godt i gang med regnskabet', [1100, 75, 2100, 0]],
  ['6103', 'DESCRIPTION', null, 'Læs om moderne bogføring og regnskab i skyen.', [1290, 88, 2470, 0]],
];

const place = (group: string) => ({ campaign: { id: GROUPS[group]!.campaign }, adGroup: { id: group, name: GROUPS[group]!.name } });
const groupOf = (ad: string): string => ADS.find((a) => a.id === ad)!.group;

/** The example's answers about its ads, or null for a query about something else. */
export function adRows(query: string): Row[] | null {
  const only = /ad_group\.id IN \(([\d, ]+)\)/.exec(query)?.[1]?.split(', ');
  const asked = (group: string): boolean => !only || only.includes(group);

  if (query.includes('FROM ad_group_ad_asset_view')) {
    return TEXTS.filter(([ad]) => asked(groupOf(ad))).map(([ad, field, pinned, text, figures]) => ({
      ...place(groupOf(ad)),
      adGroupAd: { ad: { id: ad } },
      adGroupAdAssetView: { fieldType: field, ...(pinned ? { pinnedField: pinned } : {}) },
      asset: { textAsset: { text } },
      metrics: metrics(figures),
    }));
  }
  if (query.includes('FROM ad_group_ad ') && query.includes('ad_group.name')) {
    return ADS.map((a) => ({ ...place(a.group), adGroupAd: { adStrength: a.strength, ad: { id: a.id } }, metrics: metrics(a.figures) })).sort((a, b) => Number(b.metrics.costMicros) - Number(a.metrics.costMicros));
  }
  if (query.includes('FROM change_event') && query.includes("'AD_GROUP_AD'")) {
    return ADS.filter((a) => a.made).map((a) => ({ changeEvent: { changeResourceName: `customers/${SYNTHETIC_CUSTOMER_ID}/adGroupAds/${a.group}~${a.id}`, changeDateTime: `${a.made} 10:12:00.000000` } }));
  }
  if (query.includes('FROM landing_page_view') && query.includes('ad_group.id')) {
    return Object.keys(GROUPS).filter(asked).map((group) => ({
      ...place(group),
      landingPageView: { unexpandedFinalUrl: GROUPS[group]!.page },
      metrics: { clicks: String(ADS.filter((a) => a.group === group).reduce((n, a) => n + a.figures[1], 0)) },
    }));
  }
  return null;
}
