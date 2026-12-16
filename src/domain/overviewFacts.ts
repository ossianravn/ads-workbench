import type { Window } from '../contracts/common.ts';
import { fewerThanExpected, moreThanExpected, num, resultMovingKinds, str, type Row } from './controlMath.ts';
import { windowBefore } from './recipesOverview.ts';

/** How a campaign's conversions compare with what its peers get for the same spend. */
export type Verdict = 'cheaper' | 'in_line' | 'dearer' | 'too_early' | 'unclear' | 'alone';

export interface Totals {
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  all_conversions: number;
}

export interface OverviewCampaign extends Totals {
  id: string;
  name: string;
  channel: string;
  status: string;
  limits: string[];
  brand: boolean;
  before: Totals | null;
  /** Conversions the same spend brings in the other campaigns of its kind (brand or not). Null without any to compare with, or when one of them decides the answer. */
  expected: number | null;
  verdict: Verdict;
  impression_share: number | null;
  lost_to_budget: number | null;
  lost_to_rank: number | null;
}

export interface OverviewFacts {
  window: Window;
  window_before: Window;
  total: Totals;
  before: Totals | null;
  campaigns: OverviewCampaign[];
  /** Null when the daily rows cover the whole account and the overview covers only some of it. */
  daily: Array<{ date: string; cost: number; conversions: number; before: { cost: number; conversions: number } | null }> | null;
  conversions: Array<{ name: string; category: string; counted: number; all: number }> | null;
  changes: Array<{ date: string; client: string; kind: string; count: number; campaigns: number }> | null;
}

export interface OverviewFocus {
  channels?: string[];
  name_contains?: string;
  campaign_ids?: string[];
  /** Which campaigns buy searches for the company's own name, when their names do not say so. */
  brand_campaign_ids?: string[];
}

/** Below this many expected conversions, getting none is ordinary luck, so a campaign cannot be judged yet. */
const ENOUGH_EXPECTED = 3;

const add = (a: Totals, b: Totals): Totals => ({
  cost: a.cost + b.cost,
  clicks: a.clicks + b.clicks,
  impressions: a.impressions + b.impressions,
  conversions: a.conversions + b.conversions,
  all_conversions: a.all_conversions + b.all_conversions,
});
const ZERO: Totals = { cost: 0, clicks: 0, impressions: 0, conversions: 0, all_conversions: 0 };

/** Cost in currency units. For comparison and rounded text, never for stored amounts. */
const totalsOf = (r: Row): Totals => ({
  cost: num(r['metrics.cost_micros']) / 1e6,
  clicks: num(r['metrics.clicks']),
  impressions: num(r['metrics.impressions']),
  conversions: num(r['metrics.conversions']),
  all_conversions: num(r['metrics.all_conversions']),
});

const share = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : num(v));
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : str(v).split(/[,;|]/)).map((s) => s.trim()).filter(Boolean);

/** A name that says brand and does not also say generic. A mixed campaign is judged with the non-brand ones. */
export const namesBrand = (name: string): boolean => /(?<!\p{L})brand(?!\p{L})/iu.test(name) && !/generi[sc]|non[\s-]?brand|ikke[\s-]?brand/iu.test(name);

function inFocus(row: Row, focus: OverviewFocus): boolean {
  if (focus.campaign_ids?.length && !focus.campaign_ids.includes(str(row['campaign.id']))) return false;
  if (focus.channels?.length && !focus.channels.includes(str(row['campaign.advertising_channel_type']))) return false;
  const wanted = focus.name_contains?.toLocaleLowerCase('da-DK');
  return !wanted || str(row['campaign.name']).toLocaleLowerCase('da-DK').includes(wanted);
}

type Judgement = Pick<OverviewCampaign, 'expected' | 'verdict'>;

function compare(campaign: Totals, peers: Totals): Judgement {
  const fewer = fewerThanExpected({ cost: campaign.cost, conv: campaign.conversions }, { cost: peers.cost, conv: peers.conversions });
  // The only brand campaign, for example: there is nothing of its kind to hold it against.
  if (!fewer) return { expected: null, verdict: 'alone' };
  if (fewer.flagged) return { expected: fewer.expected, verdict: 'dearer' };
  if (moreThanExpected(campaign.conversions, fewer.expected)) return { expected: fewer.expected, verdict: 'cheaper' };
  return { expected: fewer.expected, verdict: fewer.expected < ENOUGH_EXPECTED ? 'too_early' : 'in_line' };
}

/**
 * Campaigns of one kind differ by more than chance. A small one that converts far better than the rest can
 * set the whole yardstick, so "cheaper" and "dearer" must hold with any one of the others left out.
 */
function judge(campaign: Totals, peers: Totals[]): Judgement {
  const against = compare(campaign, peers.reduce(add, ZERO));
  if (against.verdict !== 'dearer' && against.verdict !== 'cheaper') return against;
  const holds = peers.every((out) => compare(campaign, peers.filter((p) => p !== out).reduce(add, ZERO)).verdict === against.verdict);
  return holds ? against : { expected: null, verdict: 'unclear' };
}

function campaignsOf(rows: Row[], rowsBefore: Row[] | null, focus: OverviewFocus): OverviewCampaign[] {
  const before = new Map((rowsBefore ?? []).map((r) => [str(r['campaign.id']), totalsOf(r)]));
  const all = rows.map((r) => {
    const id = str(r['campaign.id']);
    const name = str(r['campaign.name']) || id;
    return { row: r, id, name, totals: totalsOf(r), brand: focus.brand_campaign_ids ? focus.brand_campaign_ids.includes(id) : namesBrand(name) };
  });
  // Brand searches convert far cheaper than the rest, so each campaign is compared with its own kind,
  // and with every one of them in the account, also when the overview shows only some.
  return all
    .filter((c) => inFocus(c.row, focus))
    .map((c) => {
      const peers = all.filter((p) => p !== c && p.brand === c.brand).map((p) => p.totals);
      return {
        id: c.id,
        name: c.name,
        channel: str(c.row['campaign.advertising_channel_type']) || 'UNKNOWN',
        status: str(c.row['campaign.status']) || 'UNKNOWN',
        limits: listOf(c.row['campaign.primary_status_reasons']),
        brand: c.brand,
        ...c.totals,
        before: rowsBefore ? before.get(c.id) ?? ZERO : null,
        ...judge(c.totals, peers),
        impression_share: share(c.row['metrics.search_impression_share']),
        lost_to_budget: share(c.row['metrics.search_budget_lost_impression_share']),
        lost_to_rank: share(c.row['metrics.search_rank_lost_impression_share']),
      };
    })
    .sort((a, b) => b.cost - a.cost);
}

function dailyOf(rows: Row[], window: Window, ids: Set<string> | null): OverviewFacts['daily'] {
  const perCampaign = rows.some((r) => r['campaign.id'] !== undefined && r['campaign.id'] !== null);
  if (ids && !perCampaign) return null;
  const byDate = new Map<string, { cost: number; conversions: number }>();
  for (const r of rows) {
    if (ids && !ids.has(str(r['campaign.id']))) continue;
    const t = totalsOf(r);
    const day = byDate.get(str(r['segments.date'])) ?? { cost: 0, conversions: 0 };
    byDate.set(str(r['segments.date']), { cost: day.cost + t.cost, conversions: day.conversions + t.conversions });
  }
  const datesOf = (w: Window): string[] => {
    const out: string[] = [];
    for (let t = Date.parse(`${w.start}T00:00:00Z`); t <= Date.parse(`${w.end}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
    return out;
  };
  const earlier = datesOf(windowBefore(window));
  const hasEarlier = earlier.some((d) => byDate.has(d));
  return datesOf(window).map((date, i) => ({
    date,
    ...(byDate.get(date) ?? { cost: 0, conversions: 0 }),
    before: hasEarlier ? byDate.get(earlier[i]!) ?? { cost: 0, conversions: 0 } : null,
  }));
}

function conversionsOf(rows: Row[], ids: Set<string> | null): OverviewFacts['conversions'] {
  if (ids && !rows.some((r) => r['campaign.id'])) return null;
  const byName = new Map<string, { name: string; category: string; counted: number; all: number }>();
  for (const r of rows) {
    if (ids && !ids.has(str(r['campaign.id']))) continue;
    const name = str(r['segments.conversion_action_name']);
    const c = byName.get(name) ?? { name, category: str(r['segments.conversion_action_category']), counted: 0, all: 0 };
    c.counted += num(r['metrics.conversions']);
    c.all += num(r['metrics.all_conversions']);
    byName.set(name, c);
  }
  return [...byName.values()].sort((a, b) => b.counted - a.counted || b.all - a.all);
}

/** Changes grouped by day, tool and kind. Who made them is left out: the history holds people's email addresses. */
function changesOf(rows: Row[], ids: Set<string> | null): OverviewFacts['changes'] {
  const groups = new Map<string, { date: string; client: string; kind: string; count: number; seen: Set<string> }>();
  for (const r of rows) {
    const campaign = str(r['change_event.campaign']).split('/').pop() ?? '';
    if (ids && !ids.has(campaign)) continue;
    const type = str(r['change_event.change_resource_type']);
    const date = str(r['change_event.change_date_time']).slice(0, 10);
    const client = str(r['change_event.client_type']) || 'UNKNOWN';
    const kind = resultMovingKinds(type, listOf(r['change_event.changed_fields']).join(','))[0] ?? type.toLowerCase();
    const key = `${date}|${client}|${kind}`;
    const group = groups.get(key) ?? { date, client, kind, count: 0, seen: new Set<string>() };
    group.count += 1;
    if (campaign) group.seen.add(campaign);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ seen, ...g }) => ({ ...g, campaigns: seen.size })).sort((a, b) => b.date.localeCompare(a.date) || b.count - a.count);
}

/** Every figure the overview shows, from the saved rows of one snapshot. A missing dataset gives null, never zero. */
export function overviewFacts(rowsOf: (recipeId: string) => Row[] | null, window: Window, focus: OverviewFocus = {}): OverviewFacts {
  const rowsBefore = rowsOf('overview_campaigns_before');
  const campaigns = campaignsOf(rowsOf('overview_campaigns') ?? [], rowsBefore, focus);
  const narrowed = Boolean(focus.campaign_ids?.length || focus.channels?.length || focus.name_contains);
  const ids = narrowed ? new Set(campaigns.map((c) => c.id)) : null;
  const daily = rowsOf('overview_daily');
  const conversions = rowsOf('overview_conversions');
  const changes = rowsOf('recent_changes');
  return {
    window,
    window_before: windowBefore(window),
    total: campaigns.reduce(add, ZERO),
    // Campaigns that ran before and not now still count in the earlier total.
    before: rowsBefore && rowsBefore.filter((r) => inFocus(r, focus)).map(totalsOf).reduce(add, ZERO),
    campaigns,
    daily: daily && dailyOf(daily, window, ids),
    conversions: conversions && conversionsOf(conversions, ids),
    changes: changes && changesOf(changes, ids),
  };
}
