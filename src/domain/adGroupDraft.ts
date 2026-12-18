import { wordsOf } from './controlMath.ts';
import { asKeyword, ENOUGH_CLICKS, wordCount } from './searchMethod.ts';

/** How close in meaning keywords must be to share a cluster, closest first. */
export const GROUPINGS = ['tight', 'medium', 'loose'] as const;
export type Grouping = (typeof GROUPINGS)[number];

/** Above this many keywords an ad group is worth a look: can one ad answer all of them? */
export const MANY_KEYWORDS = 20;

export interface ClusterKeyword {
  keyword: string;
  search_volume: number | null;
  cpc: number | null;
  intent: string | null;
  fit_band: string | null;
  brand: string | null;
}

/** Keywords somebody else grouped by meaning, as keyword research returns them. */
export interface Cluster {
  name: string | null;
  main_keyword: string;
  keywords: ClusterKeyword[];
}

export interface Clustering {
  grouping: Grouping;
  clusters: Cluster[];
}

export interface DraftKeyword {
  text: string;
  monthly_searches: number | null;
  price: number | null;
  intent: string | null;
  /** Only when the research did not call the fit strong. */
  fit_band?: string;
  /** Only when the keyword names a brand: the client's own or somebody else's. */
  brand?: string;
  one_word?: true;
  /** Too long, or nothing left once the signs Google refuses are gone. */
  not_a_keyword?: true;
  /** A shorter keyword in the draft whose words this one contains, so as phrase it already shows ads here. */
  covered_by?: { keyword: string; ad_group?: string };
}

export interface DraftGroup {
  name: string;
  main_keyword: string;
  monthly_searches: number;
  keyword_count: number;
  intents: Record<string, number>;
  keywords: DraftKeyword[];
  /** For an ad group with many keywords: the words that tell its keywords apart, most searched first. */
  split_words?: Array<{ word: string; keywords: number; monthly_searches: number }>;
}

export interface SmallGroup extends DraftGroup {
  /** join: an ad group nearby can take it. together: small ones nearby add up to an ad group. alone: neither. */
  suggestion: 'join' | 'together' | 'alone';
  /** The wider cluster it shares with others, nearest ad group first. */
  nearby: { grouping: Grouping; name: string; monthly_searches: number; ad_groups: string[]; small: string[] } | null;}

export interface AdGroupDraft {
  grouping: Grouping;
  wider_groupings: Grouping[];
  enough_monthly_searches: number;
  keyword_count: number;
  ad_groups: DraftGroup[];
  small: SmallGroup[];
}

interface Working extends DraftGroup {
  words: Set<string>;
  key: string;
}

const searchesOf = (keywords: ClusterKeyword[]): number => keywords.reduce((sum, k) => sum + (k.search_volume ?? 0), 0);
const longWords = (text: string): string[] => wordsOf(text).split(' ').filter((w) => w.length >= 3);

function draftKeyword(k: ClusterKeyword): DraftKeyword {
  const text = asKeyword(k.keyword);
  return {
    text: text ?? k.keyword,
    monthly_searches: k.search_volume,
    price: k.cpc,
    intent: k.intent,
    ...(k.fit_band && k.fit_band !== 'strong' ? { fit_band: k.fit_band } : {}),
    ...(k.brand && k.brand !== 'none' ? { brand: k.brand } : {}),
    ...(text && wordCount(text) === 1 ? { one_word: true as const } : {}),
    ...(text ? {} : { not_a_keyword: true as const }),
  };
}

function splitWords(keywords: DraftKeyword[]): DraftGroup['split_words'] {
  const byWord = new Map<string, { keywords: number; monthly_searches: number }>();
  for (const k of keywords) {
    for (const word of new Set(longWords(k.text))) {
      const seen = byWord.get(word) ?? { keywords: 0, monthly_searches: 0 };
      byWord.set(word, { keywords: seen.keywords + 1, monthly_searches: seen.monthly_searches + (k.monthly_searches ?? 0) });
    }
  }
  return [...byWord.entries()]
    .filter(([, n]) => n.keywords >= 2 && n.keywords <= keywords.length * 0.8)
    .map(([word, n]) => ({ word, ...n }))
    .sort((a, b) => b.monthly_searches - a.monthly_searches || b.keywords - a.keywords || a.word.localeCompare(b.word))
    .slice(0, 8);
}

/** Marks every keyword that contains a shorter keyword of the draft, in its own ad group first. */
function markCovered(groups: Working[]): void {
  const all = groups.flatMap((g) => g.keywords.map((k) => ({ k, group: g.name, words: wordsOf(k.text) })));
  const phrases = all.filter((a) => !a.k.not_a_keyword && a.words.includes(' '));
  for (const own of all) {
    const padded = ` ${own.words} `;
    const by = phrases
      .filter((p) => p.words !== own.words && padded.includes(` ${p.words} `))
      .sort((a, b) => Number(b.group === own.group) - Number(a.group === own.group) || a.words.length - b.words.length || (b.k.monthly_searches ?? 0) - (a.k.monthly_searches ?? 0))[0];
    if (by) own.k.covered_by = { keyword: by.k.text, ...(by.group === own.group ? {} : { ad_group: by.group }) };
  }
}

/**
 * Turns clusters of keywords into a first draft of ad groups. It counts and sorts, and judges nothing: whether one
 * ad can answer every keyword of a cluster, and which searches come from customers, is for whoever reads it.
 * A cluster with fewer monthly searches than an ad group needs clicks cannot compare ads, so it is set aside
 * with the ad groups nearest to it: the ones it shares a wider cluster with.
 */
export function draftAdGroups(clusterings: Clustering[]): AdGroupDraft {
  const ordered = [...clusterings].sort((a, b) => GROUPINGS.indexOf(a.grouping) - GROUPINGS.indexOf(b.grouping));
  const [base, ...wider] = ordered as [Clustering, ...Clustering[]];

  const names = new Set<string>();
  const groups: Working[] = base.clusters.filter((c) => c.keywords.length > 0).map((c) => {
    const keywords = [...c.keywords].sort((a, b) => (b.search_volume ?? 0) - (a.search_volume ?? 0)).map(draftKeyword);
    const main = keywords[0]!.text;
    let name = c.name?.trim() || main;
    if (names.has(name)) name = `${name} (${main})`;
    names.add(name);
    const intents: Record<string, number> = {};
    for (const k of keywords) intents[k.intent ?? 'unknown'] = (intents[k.intent ?? 'unknown'] ?? 0) + 1;
    return {
      name, main_keyword: main, monthly_searches: searchesOf(c.keywords), keyword_count: keywords.length, intents, keywords,
      ...(keywords.length > MANY_KEYWORDS ? { split_words: splitWords(keywords) } : {}),
      words: new Set(keywords.flatMap((k) => longWords(k.text))),
      key: wordsOf(c.keywords.reduce((top, k) => ((k.search_volume ?? 0) > (top.search_volume ?? 0) ? k : top)).keyword),
    };
  });
  markCovered(groups);

  const isAdGroup = (g: Working): boolean => g.monthly_searches >= ENOUGH_CLICKS;
  const shared = (a: Working, b: Working): number => [...a.words].filter((w) => b.words.has(w)).length;
  const lookups = wider.map((w) => ({
    grouping: w.grouping,
    clusterOf: new Map(w.clusters.flatMap((c) => c.keywords.map((k) => [wordsOf(k.keyword), c] as const))),
  }));

  const nearbyOf = (g: Working): Pick<SmallGroup, 'suggestion' | 'nearby'> => {
    for (const { grouping, clusterOf } of lookups) {
      const cluster = clusterOf.get(g.key);
      if (!cluster) continue;
      const others = groups.filter((o) => o !== g && clusterOf.get(o.key) === cluster);
      const closest = (list: Working[]) => list.sort((a, b) => shared(g, b) - shared(g, a) || b.monthly_searches - a.monthly_searches).map((o) => o.name);
      const big = others.filter(isAdGroup);
      const small = others.filter((o) => !isAdGroup(o));
      const together = g.monthly_searches + small.reduce((sum, o) => sum + o.monthly_searches, 0);
      if (big.length === 0 && together < ENOUGH_CLICKS) continue;
      return {
        suggestion: big.length > 0 ? 'join' : 'together',
        nearby: { grouping, name: cluster.name?.trim() || cluster.main_keyword, monthly_searches: searchesOf(cluster.keywords), ad_groups: closest(big), small: closest(small) },
      };
    }
    return { suggestion: 'alone', nearby: null };
  };

  const out = ({ words: _words, key: _key, ...g }: Working): DraftGroup => g;
  const bySearches = (a: DraftGroup, b: DraftGroup) => b.monthly_searches - a.monthly_searches || a.name.localeCompare(b.name);
  return {
    grouping: base.grouping,
    wider_groupings: wider.map((w) => w.grouping),
    enough_monthly_searches: ENOUGH_CLICKS,
    keyword_count: groups.reduce((sum, g) => sum + g.keyword_count, 0),
    ad_groups: groups.filter(isAdGroup).map(out).sort(bySearches),
    small: groups.filter((g) => !isAdGroup(g)).map((g) => ({ ...out(g), ...nearbyOf(g) })).sort(bySearches),
  };
}
