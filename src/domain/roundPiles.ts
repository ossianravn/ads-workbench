import type { Figures, RoundChange, RoundPlace } from '../contracts/round.ts';
import { containsPhrase } from './controlMath.ts';
import { enoughToActOn, ENOUGH_SEARCH_CLICKS, groupByWords, judgedSearches, sumFigures, ZERO, type Fit, type FitOf, type RoundSearch, type RunningKeyword } from './roundSearches.ts';
import { keywordId, stopsSearches, suggestPauses, wideKeywords, type WideKeyword } from './roundWide.ts';
import { asKeyword, keywordKey, wordCount, type AccountKeyword } from './searchMethod.ts';

/** So many searches have to share the words before they become one keyword, or one block. */
const ENOUGH_SEARCHES = 3;
/** A phrase that also catches this much of what does not fit would buy the wrong searches. */
const MOST_UNFIT = 0.2;
/** More than this in one week is not read before it is approved. */
export const MOST_PER_PILE = 40;
const MOST_PHRASES = 10;

/** A keyword from keyword research, for a search the account has never shown an ad on. */
export interface Opportunity {
  keyword: string;
  monthly_searches: number | null;
  price: string | null;
  fit_band: string | null;
}

export interface Piles {
  changes: RoundChange[];
  /** Suggestions beyond what one week can take, most expensive first in the next round. Those that only matter if a keyword is kept are counted apart. */
  held_back: number;
  held_back_if_kept: number;
  watch: RoundSearch[];
  /** Keywords that buy more than they name, for the user to decide on. */
  wide: WideKeyword[];
  /** Good searches from keyword research that still need an ad group. */
  homeless: Opportunity[];
}

const bare = ({ campaign_id, campaign, ad_group_id, ad_group }: RoundPlace): RoundPlace => ({ campaign_id, campaign, ad_group_id, ad_group });
const only = ({ clicks, cost, conversions }: Figures): Figures => ({ clicks, cost, conversions });
const byCost = (a: RoundChange, b: RoundChange): number => b.figures.cost - a.figures.cost;

/** The place with the most clicks across these searches. */
function busiestPlace(searches: RoundSearch[]): RoundPlace {
  const groups = [...Map.groupBy(searches.flatMap((s) => s.places), (p) => p.ad_group_id).values()];
  return bare(groups.sort((a, b) => sumFigures(b).clicks - sumFigures(a).clicks)[0]![0]!);
}

/** One entry per campaign that showed ads on these searches. */
const campaignsOf = (searches: RoundSearch[]): RoundPlace[] => [...new Map(searches.flatMap((s) => s.places).map((p) => [p.campaign_id, bare(p)])).values()];

/**
 * Sorts the searches into what to add, what to block and what to leave for now. Counting only: whether a search
 * fits is the host's judgment, and a search nobody has judged is never added or blocked.
 */
export function sortIntoPiles(params: {
  searches: RoundSearch[];
  keywords: RunningKeyword[];
  /** Looked up in the account, also those without a click in the period. */
  accountKeywords: AccountKeyword[];
  fitOf: FitOf;
  /** Whether the user has yet to confirm who a campaign is meant to reach. */
  purposeOpen: (campaignId: string) => boolean;
  opportunities: Opportunity[];
  adGroups: Map<string, RoundPlace>;
  /** What the Search campaigns of the same kind as this one spent and brought. */
  searchLike: (campaignId: string) => Figures | null;
  /** Suggestions the host left out, or the user has answered in an earlier round. */
  silent: Set<string>;
  /** Searches an earlier round has already stopped. */
  stopped: (search: RoundSearch) => boolean;
}): Piles {
  const { searches, keywords, fitOf, adGroups } = params;
  const known = [...keywords, ...searches.flatMap((s) => s.places), ...params.accountKeywords];
  const has = (text: string, ...types: string[]) => known.some((k) => keywordKey(k.text) === keywordKey(text) && types.includes(k.match_type));
  const judged = judgedSearches(searches, fitOf);
  const fitting = judged.filter((j) => j.fit?.fits);
  const good = fitting.map((j) => j.s);
  const bad = judged.filter((j) => j.fit && !j.fit.fits);
  const target = (fit: Fit | null, searchesBehind: RoundSearch[]) => adGroups.get(fit?.ad_group_id ?? '') ?? busiestPlace(searchesBehind);
  const onAGuess = (places: RoundPlace[]) => (places.some((p) => params.purposeOpen(p.campaign_id)) ? { purpose_open: true as const } : {});
  const isKeyword = (s: RoundSearch) => has(s.search, 'EXACT');
  // One conversion earns a search its own keyword when a wide door let it in. Where a precise keyword caught it, it is served already.
  const precise = (p: RunningKeyword) => p.match_type === 'EXACT' || (p.match_type === 'PHRASE' && wordCount(p.text) > 1);
  const earned = (s: RoundSearch) => s.clicks >= ENOUGH_SEARCH_CLICKS || (enoughToActOn(s) && !s.places.every(precise));

  const exact = fitting
    .filter(({ s }) => !isKeyword(s) && earned(s) && asKeyword(s.search))
    .map(({ s, fit }): RoundChange => {
      const places = [target(fit, [s])];
      return { id: `exact:${s.key}`, kind: 'add_exact', text: asKeyword(s.search)!, reason: fit!.reason, figures: only(s), places, searches: [], ask_first: false, ...onAGuess(places) };
    });

  // The words that gather most of the fitting clicks first; each next phrase has to bring searches the others do not cover.
  const phrases: RoundChange[] = [];
  const open = new Set(good);
  const candidates = groupByWords(good, 2, 4, ENOUGH_SEARCHES).filter((g) => {
    const unfit = bad.filter((b) => containsPhrase(b.s.search, g.words)).reduce((n, b) => n + b.s.clicks, 0);
    const covered = known.some((k) => k.match_type === 'PHRASE' && wordCount(k.text) > 1 && containsPhrase(g.words, k.text));
    return !covered && unfit <= MOST_UNFIT * (unfit + g.clicks) && !params.silent.has(`phrase:${g.words}`);
  });
  while (phrases.length < MOST_PHRASES) {
    const next = candidates
      .map((g) => ({ g, fresh: g.searches.filter((s) => open.has(s)) }))
      .filter((c) => c.fresh.length >= ENOUGH_SEARCHES)
      .sort((a, b) => sumFigures(b.fresh).clicks - sumFigures(a.fresh).clicks || wordCount(b.g.words) - wordCount(a.g.words) || a.g.words.localeCompare(b.g.words))[0];
    if (!next) break;
    for (const s of next.fresh) open.delete(s);
    const fit = fitOf(next.g.words, busiestPlace(next.g.searches).campaign_id);
    const places = [target(fit, next.g.searches)];
    phrases.push({
      id: `phrase:${next.g.words}`, kind: 'add_phrase', text: next.g.words, reason: fit?.fits ? fit.reason : '', figures: only(next.g),
      places, searches: next.g.searches.map((s) => s.search), ask_first: false, ...onAGuess(places),
    });
  }

  const wide = wideKeywords(keywords, searches, fitOf, params.searchLike).filter((k) => !params.silent.has(k.id));
  // Only what the account was seen to have active: a search can have come through a keyword that is paused by now.
  const pauses = suggestPauses(wide, (k, matchType) => params.accountKeywords.some((o) => o.campaign_id === k.campaign_id && o.match_type === matchType && keywordKey(o.text) === keywordKey(k.text)));
  const gone = new Set(pauses.filter(stopsSearches).map((p) => p.id));
  const onlyThrough = (list: RoundSearch[]): string | undefined => {
    const ids = list.flatMap((s) => s.places).map(keywordId);
    return ids.every((id) => gone.has(id)) ? ids[0] : undefined;
  };

  // Words that settled several searches become one block, unless a search that fits there or a keyword in those campaigns contains them too.
  const blocks: RoundChange[] = [];
  const byWords = Map.groupBy(bad.filter(({ s }) => s.cost > 0 && !params.stopped(s)), ({ fit }) => fit!.words ?? '');
  for (const [words, group] of byWords) {
    const campaigns = new Set(campaignsOf(group.map((g) => g.s)).map((p) => p.campaign_id));
    const together =
      words !== '' && group.length >= ENOUGH_SEARCHES &&
      !searches.some((s) => containsPhrase(s.search, words) && [...campaigns].some((id) => fitOf(s.search, id)?.fits)) &&
      !known.some((k) => campaigns.has(k.campaign_id) && containsPhrase(k.text, words));
    const units = together ? [group] : group.filter((g) => !isKeyword(g.s) && asKeyword(g.s.search)).map((g) => [g]);
    for (const unit of units) {
      const list = unit.map((u) => u.s);
      const text = together ? keywordKey(words) : asKeyword(list[0]!.search)!;
      const figures = sumFigures(list);
      const keyword = onlyThrough(list);
      const places = campaignsOf(list);
      blocks.push({
        id: `${together ? 'block_phrase' : 'block'}:${keywordKey(text)}`, kind: together ? 'block_phrase' : 'block_exact', text, reason: unit[0]!.fit!.reason, figures,
        places, searches: together ? list.map((s) => s.search) : [], ask_first: figures.conversions > 0, ...onAGuess(places), ...(keyword ? { only_if_kept: keyword } : {}),
      });
    }
  }

  // Keyword research that calls a keyword a strong fit counts as judged, unless the host says otherwise.
  const unseen = params.opportunities.filter((o) => !searches.some((s) => s.key === keywordKey(o.keyword)) && !has(o.keyword, 'EXACT', 'PHRASE') && (fitOf(o.keyword)?.fits ?? o.fit_band === 'strong'));
  const homeOf = (o: Opportunity) => adGroups.get(fitOf(o.keyword)?.ad_group_id ?? '');
  const housed = unseen.filter(homeOf).map((o): RoundChange => ({
    id: `exact:${keywordKey(o.keyword)}`, kind: 'add_exact', text: o.keyword, reason: fitOf(o.keyword)!.reason, figures: ZERO, places: [homeOf(o)!], searches: [], ask_first: false, monthly_searches: o.monthly_searches,
  }));

  const heard = (c: RoundChange) => !params.silent.has(c.id);
  const piles = [pauses, exact.filter(heard).sort((a, b) => b.figures.conversions - a.figures.conversions || byCost(a, b)), phrases, blocks.filter((b) => heard(b) && !b.only_if_kept).sort(byCost), blocks.filter((b) => heard(b) && b.only_if_kept).sort(byCost), housed.filter(heard)];
  const beyond = (p: RoundChange[]) => Math.max(0, p.length - MOST_PER_PILE);
  const ifKept = piles.filter((p) => p[0]?.only_if_kept).reduce((n, p) => n + beyond(p), 0);
  return {
    changes: piles.flatMap((p) => p.slice(0, MOST_PER_PILE)),
    held_back: piles.reduce((n, p) => n + beyond(p), 0) - ifKept,
    held_back_if_kept: ifKept,
    watch: good.filter((s) => !isKeyword(s) && !earned(s)),
    wide,
    homeless: unseen.filter((o) => !homeOf(o) && !params.silent.has(`exact:${keywordKey(o.keyword)}`)),
  };
}
