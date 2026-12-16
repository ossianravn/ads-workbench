import type { Figures, RoundPlace } from '../contracts/round.ts';
import { chanceInShare, num, str, type Row } from './controlMath.ts';
import { ADS_PER_AD_GROUP, ENOUGH_CLICKS, ENOUGH_CONVERSIONS, keywordKey } from './searchMethod.ts';

export interface Shown extends Figures {
  impressions: number;
}
const NOTHING: Shown = { impressions: 0, clicks: 0, cost: 0, conversions: 0 };
const add = (a: Shown, b: Shown): Shown => ({ impressions: a.impressions + b.impressions, clicks: a.clicks + b.clicks, cost: a.cost + b.cost, conversions: a.conversions + b.conversions });
const sum = (items: Shown[]): Shown => items.reduce(add, NOTHING);
export const shownOf = (r: Row): Shown => ({ impressions: num(r['metrics.impressions']), clicks: num(r['metrics.clicks']), cost: num(r['metrics.cost_micros']) / 1e6, conversions: num(r['metrics.conversions']) });
const per = (n: number, d: number): number => (d > 0 ? n / d : 0);

/** 'unclear' when chance can explain the difference, 'alone' when there is nothing to hold it against. */
export type Verdict = 'better' | 'worse' | 'unclear' | 'alone';

function against(one: Shown, rest: Shown): Verdict {
  const total = one.conversions + rest.conversions;
  if (total < ENOUGH_CONVERSIONS || one.cost <= 0 || rest.cost <= 0) return 'unclear';
  // Were the two equally good, each conversion would fall on one of them by its share of the money.
  const share = one.cost / (one.cost + rest.cost);
  const [rate, others] = [per(one.conversions, one.impressions), per(rest.conversions, rest.impressions)];
  if (rate < others && chanceInShare('at most', Math.ceil(one.conversions), total, share) < 0.05) return 'worse';
  if (rate > others && chanceInShare('at least', Math.floor(one.conversions), total, share) < 0.05) return 'better';
  return 'unclear';
}

/**
 * Holds ads, or texts in the same position, against each other. A verdict needs both the cost per conversion and
 * the conversions per time shown to point the same way, and must hold with any one of the others left out.
 */
export function judgeTogether<T extends Shown>(items: T[]): Array<T & { verdict: Verdict }> {
  return items.map((item) => {
    const others = items.filter((o) => o !== item);
    if (others.length === 0) return { ...item, verdict: 'alone' };
    const verdict = against(item, sum(others));
    const holds = others.length === 1 || others.every((out) => against(item, sum(others.filter((o) => o !== out))) === verdict);
    return { ...item, verdict: holds ? verdict : 'unclear' };
  });
}

export interface RoundAd extends Shown {
  ad_id: string;
  /** Google's own rating of the texts, from POOR to EXCELLENT. It does not say how the ad performs. */
  strength: string | null;
  /** Made during the four weeks. Null when the change history does not say. */
  is_new: boolean | null;
  verdict: Verdict;
}

export interface AdStep {
  action: 'swap' | 'add' | 'wait';
  write: number;
  pause: string | null;
  why: 'clearly_worse' | 'weakest_after_four_weeks' | 'room_for_more' | 'too_early' | 'age_unknown';
}

export interface AdGroupAds extends RoundPlace {
  ads: RoundAd[];
  total: Shown;
  step: AdStep;
}

/** An ad Google has shown less than this share of the time after four weeks has lost, whatever its few figures say. */
const HARDLY_SHOWN = 0.1;

const weakest = (ads: RoundAd[]): RoundAd => {
  const total = sum(ads).impressions;
  const least = [...ads].sort((a, b) => a.impressions - b.impressions)[0]!;
  if (least.impressions < total * HARDLY_SHOWN) return least;
  return [...ads].sort((a, b) => per(a.conversions, a.impressions) - per(b.conversions, b.impressions) || per(a.clicks, a.impressions) - per(b.clicks, b.impressions))[0]!;
};

/** Swap the worst ad as soon as the difference is clear, at the latest after four weeks, and keep three running. */
export function nextStep(ads: RoundAd[]): AdStep {
  const worst = ads.filter((a) => a.verdict === 'worse').sort((a, b) => per(a.conversions, a.cost) - per(b.conversions, b.cost))[0];
  const room = ADS_PER_AD_GROUP - ads.length;
  if (worst) return { action: 'swap', write: Math.max(1, room + 1), pause: worst.ad_id, why: 'clearly_worse' };
  if (room > 0) return { action: 'add', write: room, pause: null, why: 'room_for_more' };
  if (ads.some((a) => a.is_new)) return { action: 'wait', write: 0, pause: null, why: 'too_early' };
  if (ads.some((a) => a.is_new === null)) return { action: 'wait', write: 0, pause: null, why: 'age_unknown' };
  return { action: 'swap', write: 1, pause: weakest(ads).ad_id, why: 'weakest_after_four_weeks' };
}

export const enoughTraffic = (f: Figures): boolean => f.conversions >= ENOUGH_CONVERSIONS || f.clicks >= ENOUGH_CLICKS;

/** The ad groups with enough traffic to learn from, the most expensive first. */
export function readAdGroups(rows: Row[], campaigns: Map<string, string>, isNew: (adId: string) => boolean | null): AdGroupAds[] {
  const groups = Map.groupBy(rows, (r) => str(r['ad_group.id']));
  return [...groups]
    .map(([ad_group_id, own]): AdGroupAds => {
      const first = own[0]!;
      const campaign_id = str(first['campaign.id']);
      const ads: RoundAd[] = judgeTogether(own.map((r) => ({ ad_id: str(r['ad_group_ad.ad.id']), strength: str(r['ad_group_ad.ad_strength']) || null, is_new: isNew(str(r['ad_group_ad.ad.id'])), ...shownOf(r) })));
      return { campaign_id, campaign: campaigns.get(campaign_id) ?? campaign_id, ad_group_id, ad_group: str(first['ad_group.name']) || ad_group_id, ads, total: sum(ads), step: nextStep(ads) };
    })
    .filter((g) => enoughTraffic(g.total))
    .sort((a, b) => b.total.cost - a.total.cost);
}

export interface AdText extends Shown {
  campaign_id: string;
  ad_group_id: string;
  ad_id: string;
  field: 'HEADLINE' | 'DESCRIPTION';
  /** HEADLINE_1 and so on, or empty when Google chooses the place. */
  position: string;
  text: string;
}

export const readAdTexts = (rows: Row[]): AdText[] =>
  rows.map((r) => {
    const pinned = str(r['ad_group_ad_asset_view.pinned_field']);
    return {
      campaign_id: str(r['campaign.id']), ad_group_id: str(r['ad_group.id']), ad_id: str(r['ad_group_ad.ad.id']),
      field: str(r['ad_group_ad_asset_view.field_type']) === 'DESCRIPTION' ? 'DESCRIPTION' : 'HEADLINE',
      position: /_\d$/.test(pinned) ? pinned : '', text: str(r['asset.text_asset.text']), ...shownOf(r),
    };
  });

/** Texts that took turns in the same place, in one ad or in several ads that offer the same choice. */
export interface TextContest {
  field: AdText['field'];
  position: string;
  ad_ids: string[];
  texts: Array<Shown & { text: string; verdict: Verdict }>;
}

/**
 * Compares a text only with the ones it took turns with. Ads that offer the same texts in the same place count as
 * one, which is how small ad groups with the same ads are judged together. Google credits a whole ad's result to
 * every text it showed, so this is a guide for writing, never proof.
 */
export function contests(texts: AdText[]): TextContest[] {
  const places = Map.groupBy(texts, (t) => `${t.ad_id}|${t.field}|${t.position}`);
  const alike = Map.groupBy([...places.values()], (own) => `${own[0]!.field}|${own[0]!.position}|${own.map((t) => keywordKey(t.text)).sort().join('|')}`);
  return [...alike.values()].map((ads): TextContest => {
    const all = ads.flat();
    const byText = [...Map.groupBy(all, (t) => keywordKey(t.text)).values()].map((same) => ({ text: same[0]!.text, ...sum(same) }));
    return { field: all[0]!.field, position: all[0]!.position, ad_ids: [...new Set(all.map((t) => t.ad_id))], texts: judgeTogether(byText).sort((a, b) => b.cost - a.cost) };
  });
}
