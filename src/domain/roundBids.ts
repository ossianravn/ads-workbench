import type { BidTarget, Figures, RoundChange } from '../contracts/round.ts';
import { num, type Row } from './controlMath.ts';
import { ENOUGH_SEARCH_CLICKS, readKeywords, type RunningKeyword } from './roundSearches.ts';
import { keywordKey } from './searchMethod.ts';

/** A bid moves this much at a time: the figures cover four weeks, and a larger step answers to chance. */
export const BID_STEP = 0.2;
/** A new bid this close to the old one changes nothing worth a yes. */
const SMALLEST_MOVE = 0.05;
/** So many conversions say what one costs on a keyword. */
const ENOUGH_CONVERSIONS = 2;
/** A conversion has to cost this much more than the target before the bid is lowered. */
const CLEARLY_OVER = 1.2;
/**
 * With fewer conversions than that, a keyword has to have cost this many targets more than it brought. At the
 * target's own rate, two targets without a conversion happens about one time in seven.
 */
const TARGETS_SPENT = 2;
/** The share of its auctions a keyword loses on ad rank before a higher bid is worth a yes, and the share that says it is hardly shown. */
const LOSES_SOME = 0.1;
const LOSES_MOST = 0.5;
/** Each one is a bid the user reads before a yes, so only the most expensive. */
export const MOST_BIDS = 10;

/** A keyword in a campaign on manual bids, where the bid is the user's to set. */
export interface BidKeyword extends RunningKeyword {
  bid: number;
  /** The share of impressions lost on ad rank. Null when Google gave none. */
  rank_lost: number | null;
}

/** What a keyword's bid is held against in its campaign. */
export interface Yardstick {
  /** What a conversion may cost: the user's own word, or what one cost on Search of the same kind (brand or not). */
  target: number;
  from: 'user' | 'account';
  /** Conversions per click on Search of the same kind, for a keyword with too few clicks to have a rate of its own. */
  rate: number | null;
}

export interface BidsView {
  changes: RoundChange[];
  held_back: number;
  /** The keywords on manual bids that were looked at. Null when their bids were not collected. */
  keywords: number | null;
  targets: Array<{ campaign_id: string; campaign: string; cost_per_conversion: number; from: Yardstick['from'] }>;
  /** Campaigns on manual bids with too few conversions on Search to say what one costs, and no word from the user. */
  without_target: string[];
}

export const isBid = (c: Pick<RoundChange, 'kind'>): boolean => c.kind === 'raise_bid' || c.kind === 'lower_bid';
/** The keyword whichever way its bid would go, so a yes to one direction rests both. */
const keyOf = (k: { ad_group_id: string; match_type: string; text: string }): string => `${k.ad_group_id}:${k.match_type.toLowerCase()}:${keywordKey(k.text)}`;
const amount = (n: number): number => (n >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100);

export function readBids(rows: Row[], campaigns: Map<string, string>): BidKeyword[] {
  const share = (v: unknown): number | null => (v === undefined || v === null || v === '' ? null : num(v));
  return readKeywords(rows, campaigns)
    .map((k, i): BidKeyword => ({ ...k, bid: num(rows[i]!['ad_group_criterion.effective_cpc_bid_micros']) / 1e6, rank_lost: share(rows[i]!['metrics.search_rank_lost_impression_share']) }))
    .filter((k) => k.bid > 0);
}

export function yardsticks(said: BidTarget[], searchLike: (campaignId: string) => Figures | null): (campaignId: string) => Yardstick | null {
  const own = new Map(said.map((t) => [t.campaign_id, t.cost_per_conversion]));
  return (id) => {
    const like = searchLike(id);
    const rate = like && like.clicks > 0 && like.conversions > 0 ? like.conversions / like.clicks : null;
    if (own.has(id)) return { target: own.get(id)!, from: 'user', rate };
    return like && like.conversions >= ENOUGH_CONVERSIONS ? { target: like.cost / like.conversions, from: 'account', rate } : null;
  };
}

/**
 * Where the bid should go. Up: never past what a click may cost at the target, by the keyword's own conversion
 * rate, or by the campaign's kind for a keyword too new to have one. Down: a step under what a click costs today,
 * because the bid itself can stand far above that and a step from it would change nothing. A click can also cost
 * more than the bid, where the campaign adjusts bids by device or place: then the step is taken from the bid.
 */
function moveOf(k: BidKeyword, { target, rate }: Yardstick): { to: number; why: NonNullable<RoundChange['bid']>['why'] } | null {
  if (k.clicks <= 0) return null;
  const lost = k.rank_lost ?? 0;
  const down = Math.min(k.cost / k.clicks, k.bid) * (1 - BID_STEP);
  // A bid that already stands at or over what a click may cost is left where it is.
  const up = (ceiling: number, why: 'cheap' | 'unseen') => (ceiling > k.bid ? { to: Math.min(k.bid * (1 + BID_STEP), ceiling), why } : null);
  if (k.conversions >= ENOUGH_CONVERSIONS) {
    const each = k.cost / k.conversions;
    if (each > target * CLEARLY_OVER) return { to: down, why: 'dear' };
    return each <= target && lost >= LOSES_SOME ? up((target * k.conversions) / k.clicks, 'cheap') : null;
  }
  if (k.cost >= (k.conversions + TARGETS_SPENT) * target) return { to: down, why: Math.round(k.conversions) === 0 ? 'none' : 'dear' };
  return k.conversions < 1 && k.clicks < ENOUGH_SEARCH_CLICKS && lost >= LOSES_MOST && rate !== null ? up(target * rate, 'unseen') : null;
}

/**
 * The bids to change, the most expensive keywords first. Counting only: `leaving` are keywords this round pauses or
 * narrows, `silent` what the user has said no to, and `settled` the bid changes they said yes to in the last weeks,
 * whose keywords rest until the four weeks hold figures from after the change.
 */
export function viewBids(params: { rows: Row[] | null; campaigns: Map<string, string>; said: BidTarget[]; searchLike: (campaignId: string) => Figures | null; leaving: Set<string>; silent: Set<string>; settled: RoundChange[] }): BidsView {
  if (!params.rows) return { changes: [], held_back: 0, keywords: null, targets: [], without_target: [] };
  const keywords = readBids(params.rows, params.campaigns);
  const yardstick = yardsticks(params.said, params.searchLike);
  const resting = new Set(params.settled.filter(isBid).map((c) => c.id.replace(/^bid_(up|down):/, '')));
  const all = keywords.flatMap((k): RoundChange[] => {
    const y = yardstick(k.campaign_id);
    const move = y && !resting.has(keyOf(k)) && !params.leaving.has(`wide:${keyOf(k)}`) ? moveOf(k, y) : null;
    if (!y || !move) return [];
    const raised = move.to > k.bid;
    if (Math.abs(move.to - k.bid) < k.bid * SMALLEST_MOVE) return [];
    return [{
      id: `bid_${raised ? 'up' : 'down'}:${keyOf(k)}`, kind: raised ? 'raise_bid' : 'lower_bid', text: k.text, reason: '', figures: { clicks: k.clicks, cost: k.cost, conversions: k.conversions },
      places: [{ campaign_id: k.campaign_id, campaign: k.campaign, ad_group_id: k.ad_group_id, ad_group: k.ad_group }], searches: [], ask_first: false,
      bid: { match_type: k.match_type, from: amount(k.bid), to: amount(move.to), why: move.why, target: amount(y.target), target_from: y.from, cost_per_click: amount(k.cost / k.clicks), rank_lost: k.rank_lost },
    }];
  }).filter((c) => !params.silent.has(c.id)).sort((a, b) => b.figures.cost - a.figures.cost);
  const ids = [...new Set(keywords.map((k) => k.campaign_id))];
  return {
    changes: all.slice(0, MOST_BIDS),
    held_back: Math.max(0, all.length - MOST_BIDS),
    keywords: keywords.length,
    targets: ids.flatMap((id) => { const y = yardstick(id); return y ? [{ campaign_id: id, campaign: params.campaigns.get(id) ?? id, cost_per_conversion: amount(y.target), from: y.from }] : []; }),
    without_target: ids.filter((id) => !yardstick(id)).map((id) => params.campaigns.get(id) ?? id),
  };
}

/** Whether an approved bid is in the account. It is typed in by hand, so a bid most of the way there counts. */
export function bidIsLive(change: RoundChange, rows: Row[], campaigns: Map<string, string> = new Map()): boolean | null {
  const now = readBids(rows, campaigns).find((k) => `bid_${change.kind === 'raise_bid' ? 'up' : 'down'}:${keyOf(k)}` === change.id);
  return now ? (now.bid - change.bid!.from) / (change.bid!.to - change.bid!.from) >= 0.5 : null;
}
