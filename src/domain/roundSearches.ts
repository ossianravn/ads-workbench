import type { AccountProfileBody } from '../contracts/profile.ts';
import type { Figures, RoundJudgment, RoundPlace } from '../contracts/round.ts';
import { containsPhrase, num, str, type Row } from './controlMath.ts';
import { keywordKey, wordCount } from './searchMethod.ts';
import { whyNotASearch } from './unwantedSearches.ts';

/** Enough to act on a search, with or without a conversion. */
export const ENOUGH_SEARCH_CLICKS = 10;
export const enoughToActOn = (f: Figures): boolean => f.conversions > 0 || f.clicks >= ENOUGH_SEARCH_CLICKS;

export const ZERO: Figures = { clicks: 0, cost: 0, conversions: 0 };
export const addFigures = (a: Figures, b: Figures): Figures => ({ clicks: a.clicks + b.clicks, cost: a.cost + b.cost, conversions: a.conversions + b.conversions });
export const sumFigures = (items: Figures[]): Figures => items.reduce(addFigures, ZERO);
const figuresOf = (r: Row): Figures => ({ clicks: num(r['metrics.clicks']), cost: num(r['metrics.cost_micros']) / 1e6, conversions: num(r['metrics.conversions']) });

export interface RunningKeyword extends RoundPlace, Figures {
  text: string;
  match_type: string;
}

/** The keyword that caught a search, with the search's figures. The text is empty when no keyword did, as with AI Max. */
export type SearchPlace = RunningKeyword;

export interface RoundSearch extends Figures {
  key: string;
  search: string;
  /** Where ads were shown on it, the most clicks first. */
  places: SearchPlace[];
}

const readRow = (r: Row, campaigns: Map<string, string>, field: string): RunningKeyword => ({
  campaign_id: str(r['campaign.id']),
  campaign: campaigns.get(str(r['campaign.id'])) ?? str(r['campaign.id']),
  ad_group_id: str(r['ad_group.id']),
  ad_group: str(r['ad_group.name']) || str(r['ad_group.id']),
  text: str(r[`${field}.text`]),
  match_type: str(r[`${field}.match_type`]),
  ...figuresOf(r),
});

export const readKeywords = (rows: Row[], campaigns: Map<string, string>): RunningKeyword[] => rows.map((r) => readRow(r, campaigns, 'ad_group_criterion.keyword'));

/** One entry per search with its totals, from both lists. A row on both is counted once. */
export function readSearches(rows: Row[], campaigns: Map<string, string>): RoundSearch[] {
  const seen = new Set<string>();
  const found = new Map<string, RoundSearch>();
  for (const r of rows) {
    const search = str(r['search_term_view.search_term']).trim();
    const key = keywordKey(search);
    const place = readRow(r, campaigns, 'segments.keyword.info');
    const rowKey = [place.ad_group_id, key, keywordKey(place.text), place.match_type].join('\u0000');
    if (!search || seen.has(rowKey)) continue;
    seen.add(rowKey);
    const entry = found.get(key) ?? { key, search, ...ZERO, places: [] };
    entry.places.push(place);
    found.set(key, Object.assign(entry, addFigures(entry, place)));
  }
  for (const s of found.values()) s.places.sort((a, b) => b.clicks - a.clicks || b.cost - a.cost);
  return [...found.values()].sort((a, b) => b.cost - a.cost || b.clicks - a.clicks);
}

export type Fit = Pick<RoundJudgment, 'fits' | 'reason' | 'ad_group_id' | 'words'>;

/** Whether a text fits in a campaign. Without a campaign, what was said about it in general. */
export type FitOf = (text: string, campaignId?: string) => Fit | null;

/** Among these judgments, one of the search itself wins, then the one with the most words in it, then the newest. */
function bestOf(judgments: RoundJudgment[]): (search: string) => Fit | undefined {
  const single = new Map(judgments.flatMap((j) => (j.search ? [[keywordKey(j.search), j] as const] : [])));
  const grouped = judgments.filter((j) => j.words).reverse().sort((a, b) => wordCount(b.words!) - wordCount(a.words!) || b.words!.length - a.words!.length);
  return (search) => single.get(keywordKey(search)) ?? grouped.find((j) => containsPhrase(search, j.words!));
}

/**
 * Looks up whether a search fits. What was said about the campaign wins over what was said in general, and both win
 * over the unwanted searches in the business profile. Null when nobody has judged it.
 */
export function fitLookup(judgments: RoundJudgment[], profile: AccountProfileBody): FitOf {
  const general = bestOf(judgments.filter((j) => !j.campaign_ids));
  const campaigns = new Map([...new Set(judgments.flatMap((j) => j.campaign_ids ?? []))].map((id) => [id, bestOf(judgments.filter((j) => j.campaign_ids?.includes(id)))]));
  const unwanted = [...new Set(profile.offers.flatMap((o) => o.excluded_demand))].filter((s) => whyNotASearch(s) === null);
  return (search, campaignId) => {
    const own = campaigns.get(campaignId ?? '')?.(search) ?? general(search);
    if (own) return own;
    const hit = unwanted.find((s) => containsPhrase(search, s));
    return hit ? { fits: false, words: hit, reason: `"${hit}"` } : null;
  };
}

/**
 * The searches by what was said about them in the campaigns that showed an ad. The same search can be right in one
 * campaign and wrong in another, and then each part has its own places and figures.
 */
export function judgedSearches(searches: RoundSearch[], fitOf: FitOf): Array<{ s: RoundSearch; fit: Fit | null }> {
  return searches.flatMap((s) => {
    const parts = [...Map.groupBy(s.places, (p) => fitOf(s.search, p.campaign_id)?.fits ?? null).values()];
    return parts.map((places) => ({ s: parts.length === 1 ? s : { ...s, ...sumFigures(places), places }, fit: fitOf(s.search, places[0]!.campaign_id) }));
  });
}

/** A later judgment of the same search or words, for the same campaigns, replaces the earlier one. The newest is last. */
export function mergeJudgments(earlier: RoundJudgment[], later: RoundJudgment[]): RoundJudgment[] {
  const keyOf = (j: RoundJudgment) => `${j.search ? `search ${keywordKey(j.search)}` : `words ${keywordKey(j.words!)}`} ${[...(j.campaign_ids ?? [])].sort().join(',')}`;
  const kept = new Map<string, RoundJudgment>();
  for (const j of [...earlier, ...later]) {
    kept.delete(keyOf(j));
    kept.set(keyOf(j), j);
  }
  return [...kept.values()];
}

/** Words that cannot begin or end a keyword by themselves. Danish and English, the languages the plugin writes. */
const SMALL_WORDS = new Set('og i på til af for med et en den det de der som er at min mit mine din dit dine sin vi jeg man hvad hvor hvordan hvornår kan skal om ved fra the a an of in on to for and is my your how what where when can i do at by with from'.split(' '));

/** Every run of words in a search that could stand as a keyword. */
export function wordRuns(search: string, least: number, most: number): string[] {
  const words = keywordKey(search).split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
  const runs = new Set<string>();
  for (let from = 0; from < words.length; from++) {
    for (let n = least; n <= most && from + n <= words.length; n++) {
      if (!SMALL_WORDS.has(words[from]!) && !SMALL_WORDS.has(words[from + n - 1]!)) runs.add(words.slice(from, from + n).join(' '));
    }
  }
  return [...runs];
}

export interface WordGroup extends Figures {
  words: string;
  searches: RoundSearch[];
}

/** Searches by the words they share, for runs of words that at least `fewest` searches have in common. */
export function groupByWords(searches: RoundSearch[], least: number, most: number, fewest: number): WordGroup[] {
  const groups = new Map<string, RoundSearch[]>();
  for (const s of searches) {
    for (const run of wordRuns(s.search, least, most)) groups.set(run, [...(groups.get(run) ?? []), s]);
  }
  return [...groups].filter(([, list]) => list.length >= fewest).map(([words, list]) => ({ words, searches: list, ...sumFigures(list) }));
}
