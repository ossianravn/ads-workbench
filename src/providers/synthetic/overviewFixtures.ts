import { SYNTHETIC_CAMPAIGN_AIMAX_ID, SYNTHETIC_CAMPAIGN_PMAX_ID, SYNTHETIC_CAMPAIGN_SEARCH_ID } from './configFixtures.ts';

type Row = Record<string, unknown>;

interface ExampleCampaign {
  id: string;
  name: string;
  channel: string;
  bidding: string;
  /** Whole kroner, clicks and conversions in the example's four weeks, and in the four weeks before. */
  now: [cost: number, clicks: number, conversions: number];
  before: [cost: number, clicks: number, conversions: number];
  /** Share of possible impressions shown, lost to budget and lost to rank. Search only. */
  share?: [number, number, number];
  reasons?: string[];
}

const NOW = '2026-11-01';
const BEFORE = '2026-10-04';
const DAYS = 28;

/**
 * The example account as an overview sees it: every campaign type, with something to find. The two
 * Search campaigns the review examines have the same totals here as in its own data.
 */
const CAMPAIGNS: ExampleCampaign[] = [
  { id: SYNTHETIC_CAMPAIGN_PMAX_ID, name: 'DK - PMax - Brand & Generisk', channel: 'PERFORMANCE_MAX', bidding: 'MAXIMIZE_CONVERSIONS', now: [14500, 1180, 16], before: [9800, 860, 15] },
  { id: '9223372036854775004', name: 'DK - Search - Bogholderi', channel: 'SEARCH', bidding: 'MAXIMIZE_CONVERSIONS', now: [9400, 412, 13], before: [9100, 405, 11], share: [0.46, 0.31, 0.23], reasons: ['BUDGET_CONSTRAINED'] },
  { id: SYNTHETIC_CAMPAIGN_SEARCH_ID, name: 'DK - Search - Erhvervsrådgivning', channel: 'SEARCH', bidding: 'MAXIMIZE_CONVERSIONS', now: [7800, 134, 4], before: [7500, 141, 6], share: [0.38, 0.12, 0.5] },
  { id: '9223372036854775005', name: 'DK - Demand Gen - Årsregnskab', channel: 'DEMAND_GEN', bidding: 'MAXIMIZE_CONVERSIONS', now: [5200, 940, 0], before: [1600, 310, 0] },
  { id: '9223372036854775006', name: 'DK - Search - Brand', channel: 'SEARCH', bidding: 'TARGET_IMPRESSION_SHARE', now: [3600, 690, 22], before: [3500, 702, 23], share: [0.91, 0.02, 0.07] },
  { id: SYNTHETIC_CAMPAIGN_AIMAX_ID, name: 'DK - Search - AI Max Skat', channel: 'SEARCH', bidding: 'MAXIMIZE_CONVERSION_VALUE', now: [2700, 55, 2], before: [2400, 50, 2], share: [0.29, 0.08, 0.63] },
  { id: '9223372036854775007', name: 'DK - Display - Remarketing', channel: 'DISPLAY', bidding: 'MAXIMIZE_CONVERSIONS', now: [2100, 530, 3], before: [2200, 560, 2] },
];

const ACTIONS = [
  { name: 'Kvalificeret forespørgsel', category: 'SUBMIT_LEAD_FORM', counted: 44, all: 44 },
  { name: 'Opkald fra annoncer', category: 'PHONE_CALL_LEAD', counted: 16, all: 16 },
  { name: 'Prisliste hentet', category: 'DOWNLOAD', counted: 0, all: 118 },
  { name: 'Formular påbegyndt', category: 'SUBMIT_LEAD_FORM', counted: 0, all: 203 },
];

/** Monday to Sunday: business services are searched for on working days. */
const WEEKDAY = [1.25, 1.2, 1.15, 1.1, 0.95, 0.6, 0.75];

const dateAt = (start: string, day: number): string => new Date(Date.parse(`${start}T00:00:00Z`) + day * 86_400_000).toISOString().slice(0, 10);

/** Spreads a whole number over the days by weekday, so that the days add up to exactly the total. */
function spread(total: number, start: string): number[] {
  const weights = Array.from({ length: DAYS }, (_, d) => WEEKDAY[(new Date(`${dateAt(start, d)}T00:00:00Z`).getUTCDay() + 6) % 7]!);
  const sum = weights.reduce((a, b) => a + b, 0);
  let reached = 0;
  let given = 0;
  return weights.map((w) => {
    reached += (w / sum) * total;
    const upTo = Math.round(reached);
    const day = upTo - given;
    given = upTo;
    return day;
  });
}

const metrics = (cost: number, clicks: number, conversions: number, all = conversions * 3): Row => ({
  impressions: String(clicks * 14),
  clicks: String(clicks),
  costMicros: String(cost * 1_000_000),
  conversions,
  conversionsValue: conversions * 15000,
  allConversions: all,
});

export const isOverviewQuery = (query: string): boolean => query.includes('metrics.all_conversions');

/** Answers the four overview queries. With campaign ids in the query, only for those campaigns. */
export function overviewRows(query: string): Row[] {
  const ids = /campaign\.id IN \(([\d, ]+)\)/.exec(query)?.[1]?.split(', ');
  const campaigns = CAMPAIGNS.filter((c) => !ids || ids.includes(c.id));

  if (query.includes('segments.conversion_action_name')) {
    const row = (a: (typeof ACTIONS)[number], counted: number, all: number, id?: string): Row => ({
      ...(id ? { campaign: { id } } : {}),
      segments: { conversionActionName: a.name, conversionActionCategory: a.category },
      metrics: { conversions: counted, conversionsValue: counted * 15000, allConversions: all },
    });
    if (!ids) return ACTIONS.map((a) => row(a, a.counted, a.all));
    // Whole conversions per campaign that add up to the account's, shared out by each campaign's own number.
    const total = CAMPAIGNS.reduce((s, c) => s + c.now[2], 0);
    let before = 0;
    return CAMPAIGNS.flatMap((c) => {
      const part = (n: number): number => Math.round((n * (before + c.now[2])) / total) - Math.round((n * before) / total);
      const calls = part(ACTIONS[1]!.counted);
      const rows = ACTIONS.map((a, i) => {
        const counted = [c.now[2] - calls, calls][i] ?? 0;
        return row(a, counted, a.counted ? counted : part(a.all), c.id);
      });
      before += c.now[2];
      return ids.includes(c.id) && c.now[2] > 0 ? rows : [];
    });
  }

  if (query.includes('segments.date, metrics')) {
    const rows: Row[] = [];
    for (const [start, field] of [[BEFORE, 'before'], [NOW, 'now']] as const) {
      const perCampaign = campaigns.map((c) => ({ id: c.id, days: c[field].map((total) => spread(total, start)) }));
      for (let d = 0; d < DAYS; d++) {
        const segments = { date: dateAt(start, d) };
        const values = perCampaign.map((c) => c.days.map((days) => days[d]!) as [number, number, number]);
        if (ids) perCampaign.forEach((c, i) => rows.push({ campaign: { id: c.id }, segments, metrics: metrics(...values[i]!) }));
        else rows.push({ segments, metrics: metrics(...(values.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]))) });
      }
    }
    return rows;
  }

  const current = query.includes('campaign.primary_status');
  return campaigns.map((c) => ({
    campaign: {
      id: c.id,
      name: c.name,
      advertisingChannelType: c.channel,
      ...(current ? { status: 'ENABLED', primaryStatus: c.reasons ? 'LIMITED' : 'ELIGIBLE', primaryStatusReasons: c.reasons ?? [], biddingStrategyType: c.bidding } : {}),
    },
    metrics: {
      ...metrics(...(current ? c.now : c.before)),
      ...(current && c.share ? { searchImpressionShare: c.share[0], searchBudgetLostImpressionShare: c.share[1], searchRankLostImpressionShare: c.share[2] } : {}),
    },
  }));
}
