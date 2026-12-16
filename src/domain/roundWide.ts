import type { Figures, RoundChange } from '../contracts/round.ts';
import type { FitOf, RoundSearch, RunningKeyword } from './roundSearches.ts';
import { keywordKey, wordCount } from './searchMethod.ts';

/** Each one is a question to the user, so only the most expensive. */
const MOST_PAUSES = 5;

export interface WideKeyword extends RunningKeyword {
  id: string;
  /** What the money went to. Most of it can be on searches Google does not name or that are further down the list. */
  spend_on: { fits: number; does_not_fit: number; not_judged: number; not_seen: number };
  worst_searches: string[];
  /** Conversions from the searches that do not fit. Whether those were customers is for the client to look up. */
  conversions_outside: number;
  /** The searches among them with the most conversions. */
  outside_examples: string[];
  /** Why the keyword's own text does not fit, when it does not. */
  itself_wrong: string | null;
  /** What the other Search campaigns brought, to hold the keyword against. */
  others: Figures | null;
  /**
   * The keyword's own text decides, so it is judged like a search: pause it when no customer would search for it,
   * otherwise narrow it, because the method has no broad keywords. Keep a one-word phrase keyword that names the
   * service and mostly catches searches that fit. 'wait' is a keyword to narrow later: its conversions cost less than
   * the rest, so the good searches get keywords of their own first.
   */
  advice: 'pause' | 'narrow' | 'wait' | 'keep' | 'unknown';
  narrow_to: 'PHRASE' | 'EXACT' | null;
}

export const keywordId = (k: RunningKeyword): string => `wide:${k.ad_group_id}:${k.match_type.toLowerCase()}:${keywordKey(k.text)}`;

/** Whether pausing a keyword ends its searches. As phrase it still catches much of what it catches as broad. */
export const stopsSearches = (pause: RoundChange): boolean => pause.keyword!.becomes !== 'PHRASE' && pause.keyword!.keeps !== 'PHRASE';

/** Broad keywords and one-word phrase keywords, the most expensive first, with what their money went to. */
export function wideKeywords(keywords: RunningKeyword[], searches: RoundSearch[], fitOf: FitOf, searchLike: (campaignId: string) => Figures | null): WideKeyword[] {
  return keywords
    .filter((k) => k.match_type === 'BROAD' || (k.match_type === 'PHRASE' && wordCount(k.text) === 1))
    .map((k): WideKeyword => {
      const id = keywordId(k);
      const caught = searches.flatMap((s) => s.places.filter((p) => keywordId(p) === id).map((p) => ({ search: s.search, cost: p.cost, conversions: p.conversions, fit: fitOf(s.search, p.campaign_id)?.fits ?? null })));
      const spend = (fit: boolean | null) => caught.filter((c) => c.fit === fit).reduce((n, c) => n + c.cost, 0);
      const [fits, unfit, open] = [spend(true), spend(false), spend(null)];
      const own = fitOf(k.text, k.campaign_id);
      const itself = own?.fits;
      const outside = caught.filter((c) => c.fit === false && c.conversions > 0).sort((a, b) => b.conversions - a.conversions || b.cost - a.cost);
      const others = without(searchLike(k.campaign_id), k);
      const cheaper = others !== null && k.conversions > 1 && others.conversions > 1 && k.cost / k.conversions < others.cost / others.conversions;
      const narrowest = wordCount(k.text) > 1 || fits >= unfit ? 'PHRASE' : 'EXACT';
      return {
        ...k,
        id,
        spend_on: { fits, does_not_fit: unfit, not_judged: open, not_seen: Math.max(0, k.cost - fits - unfit - open) },
        worst_searches: caught.filter((c) => c.fit === false).sort((a, b) => b.cost - a.cost).slice(0, 5).map((c) => c.search),
        conversions_outside: outside.reduce((n, c) => n + c.conversions, 0),
        outside_examples: outside.slice(0, 3).map((c) => c.search),
        itself_wrong: itself === false ? own!.reason : null,
        others,
        advice: itself === undefined ? 'unknown' : !itself ? 'pause' : narrowest === k.match_type ? 'keep' : cheaper ? 'wait' : 'narrow',
        narrow_to: !itself || narrowest === k.match_type ? null : narrowest,
      };
    })
    .sort((a, b) => b.cost - a.cost);
}

/** What the others brought without this one. Null when the two answers do not add up, so they cannot be held against each other. */
function without(all: Figures | null, one: Figures): Figures | null {
  if (!all || all.clicks < one.clicks || all.cost < one.cost || all.conversions < one.conversions) return null;
  return { clicks: all.clicks - one.clicks, cost: all.cost - one.cost, conversions: all.conversions - one.conversions };
}

/** The questions to the user. The keyword that takes over is left out when the campaign already has it. */
export function suggestPauses(wide: WideKeyword[], has: (keyword: WideKeyword, matchType: string) => boolean): RoundChange[] {
  return wide
    .filter((k) => k.advice === 'pause' || k.advice === 'narrow')
    .slice(0, MOST_PAUSES)
    .map((k) => ({ k, keeps: k.narrow_to && has(k, k.narrow_to) ? k.narrow_to : has(k, 'EXACT') ? ('EXACT' as const) : null }))
    .map(({ k, keeps }): RoundChange => ({
      id: k.id, kind: 'pause_keyword', text: k.text, reason: k.itself_wrong ?? '', figures: { clicks: k.clicks, cost: k.cost, conversions: k.conversions },
      places: [{ campaign_id: k.campaign_id, campaign: k.campaign, ad_group_id: k.ad_group_id, ad_group: k.ad_group }],
      searches: k.worst_searches, ask_first: true,
      keyword: { match_type: k.match_type, becomes: k.narrow_to && !has(k, k.narrow_to) ? k.narrow_to : null, keeps, others: k.others },
    }));
}
