import { list, num, str, type Row } from './controlMath.ts';

/** More than this share of eligible impressions lost to budget, or to rank, fails IS-01. */
export const BUDGET_LOSS_LIMIT = 0.15;
export const RANK_LOSS_LIMIT = 0.5;

export interface ShareLoss {
  campaignId: string;
  budget: number;
  rank: number;
  days: number;
}

/**
 * Impression share lost over the window, per campaign. Google reports the shares per day; a day
 * counts by the impressions the campaign was eligible for (impressions / impression share), so a
 * quiet Sunday does not weigh as much as a busy Monday. Rows without impressions count equally.
 */
export function lostImpressionShare(rows: Row[]): ShareLoss[] {
  const byCampaign = new Map<string, Row[]>();
  for (const r of rows) {
    if (r['metrics.search_budget_lost_impression_share'] == null && r['metrics.search_rank_lost_impression_share'] == null) continue;
    const id = str(r['campaign.id']);
    byCampaign.set(id, [...(byCampaign.get(id) ?? []), r]);
  }
  return [...byCampaign.entries()].map(([campaignId, days]) => {
    const eligible = (r: Row) => (num(r['metrics.search_impression_share']) > 0 ? num(r['metrics.impressions']) / num(r['metrics.search_impression_share']) : 0);
    const weighted = days.every((r) => eligible(r) > 0);
    const weight = (r: Row) => (weighted ? eligible(r) : 1);
    const total = days.reduce((sum, r) => sum + weight(r), 0);
    const share = (field: string) => days.reduce((sum, r) => sum + weight(r) * num(r[field]), 0) / total;
    return { campaignId, budget: share('metrics.search_budget_lost_impression_share'), rank: share('metrics.search_rank_lost_impression_share'), days: days.length };
  });
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** IS-01: which campaigns miss a large part of the searches they could show on, and whether budget or ad rank is the cause. */
export function checkImpressionShare(rows: Row[], campaigns: Row[]): { outcome: 'pass' | 'fail' | 'unknown'; reason: string; next?: string } {
  const losses = lostImpressionShare(rows);
  if (losses.length === 0) return { outcome: 'unknown', reason: 'Google reported no impression share for the window, which happens when a campaign has too few impressions.', next: 'Use a longer window.' };
  const nameOf = (id: string) => `'${str(campaigns.find((c) => str(c['campaign.id']) === id)?.['campaign.name']) || id}'`;
  const budget = losses.filter((l) => l.budget > BUDGET_LOSS_LIMIT).map((l) => `${nameOf(l.campaignId)} lost ${pct(l.budget)} of the impressions it was eligible for to budget`);
  const rank = losses.filter((l) => l.rank > RANK_LOSS_LIMIT).map((l) => `${nameOf(l.campaignId)} lost ${pct(l.rank)} to ad rank and ${pct(l.budget)} to budget`);
  if (budget.length + rank.length === 0) {
    const worst = [...losses].sort((a, b) => b.budget + b.rank - (a.budget + a.rank))[0]!;
    return { outcome: 'pass', reason: `No campaign lost more than ${pct(BUDGET_LOSS_LIMIT)} of its eligible impressions to budget or more than ${pct(RANK_LOSS_LIMIT)} to ad rank. The most constrained, ${nameOf(worst.campaignId)}, lost ${pct(worst.budget)} to budget and ${pct(worst.rank)} to ad rank.` };
  }
  const parts = [...(budget.length > 0 ? [`${list(budget)}.`] : []), ...(rank.length > 0 ? [`${list(rank)}, so a larger budget would not win those impressions; bids, ad relevance and landing page do.`] : [])];
  return { outcome: 'fail', reason: parts.join(' '), next: rank.length > 0 ? 'Look at the keywords with the lowest Quality Score and at whether the bid strategy can afford these auctions.' : 'Compare the budget with what the campaign could spend at its current cost per conversion.' };
}
