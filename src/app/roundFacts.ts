import type { RecordEnvelope, Window } from '../contracts/common.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import { AppError } from '../contracts/errors.ts';
import type { KeywordEvidence } from '../contracts/planning.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import type { Figures, RoundBody, RoundChange, RoundPlace } from '../contracts/round.ts';
import { num, str, type Row } from '../domain/controlMath.ts';
import { namesBrand } from '../domain/overviewFacts.ts';
import { ROUND_RECIPE_IDS } from '../domain/recipesRound.ts';
import type { KeywordQuestion } from '../domain/recipesMethod.ts';
import { adsStillWanted, alreadyStopped, settledBy } from '../domain/roundAnswers.ts';
import { viewBids, type BidsView } from '../domain/roundBids.ts';
import { sortIntoPiles, type Opportunity, type Piles } from '../domain/roundPiles.ts';
import { enoughToActOn, fitLookup, groupByWords, judgedSearches, readKeywords, readSearches, sumFigures, type RoundSearch, type RunningKeyword, type WordGroup } from '../domain/roundSearches.ts';
import { keywordKey, type AccountKeyword } from '../domain/searchMethod.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import { accountAdGroups, askForAccountKeywords, lookUpAccountKeywords } from './accountKeywords.ts';
import type { AppContext } from './context.ts';
import { KEYWORD_RECIPE } from './keywordDataset.ts';
import { viewAds, type AdsView } from './roundAdFacts.ts';
import { viewCampaigns, type CampaignsView } from './roundCampaigns.ts';
import { viewFollowUp, type FollowUpView } from './roundFollowUp.ts';

const DAYS = 28;
/** So many keywords from keyword research are held against the account at a time. */
const MOST_OPPORTUNITIES = 40;
/** The wide keywords an answer shows. Past these the cost is small. */
export const MOST_WIDE = 15;

export interface RoundFacts {
  window: Window;
  currency: string | null;
  searches: RoundSearch[];
  keywords: RunningKeyword[];
  adGroups: Map<string, RoundPlace>;
  campaigns: Map<string, string>;
  /** The Search campaigns of the same kind as this one, brand or not, taken together. Brand searches convert far cheaper. */
  searchLike: (campaignId: string) => Figures | null;
  adRows: Row[] | null;
  newAdRows: Row[] | null;
  /** The keywords in campaigns on manual bids, with their bids. Null when they were not collected. */
  bidRows: Row[] | null;
  /** What Search cost in all, and what the searches in this round cost. The rest went to searches that are keywords already, to cheaper ones and to searches so few people make that Google does not name them. */
  coverage: { spent: number; seen: number };
  /** What the Search campaigns cost and brought. */
  total: Figures;
  limitations: string[];
}

/** Reads one snapshot for a round. What the round cannot do without is refused, what it can do without is named. */
export function readRoundFacts(ws: WorkspaceDb, snap: RecordEnvelope<SnapshotBody>): RoundFacts {
  const refuse = (message: string): never => {
    throw new AppError({ code: 'INVALID_INPUT', message: `${message} Collect ${ROUND_RECIPE_IDS.join(', ')} with ads_collect for the ${DAYS} days that end yesterday.`, retryable: false, operation: 'ads_round.start' });
  };
  const window = snap.body.windows[0] ?? refuse(`Snapshot ${snap.id} has no period.`);
  const days = Math.round((Date.parse(`${window.end}T00:00:00Z`) - Date.parse(`${window.start}T00:00:00Z`)) / 86_400_000) + 1;
  if (days !== DAYS) refuse(`Snapshot ${snap.id} covers ${days} day(s), and what counts as enough clicks and conversions is set for four whole weeks.`);

  const limitations: string[] = [];
  const rowsOf = (recipeId: string): Row[] | null => {
    const ds = snap.body.datasets.find((d) => d.recipe_id === recipeId && (d.collector_status === 'complete' || d.collector_status === 'partial'));
    const artifact = ds?.artifacts.find((a) => a.role === 'normalized');
    if (!artifact) return null;
    if (ds!.collector_status === 'partial') limitations.push(`The answer to ${recipeId} was cut short, so this round sees only part of it.`);
    return ws.artifacts.readJsonlRows<Row>(artifact.artifact_id);
  };
  const required = (recipeId: string): Row[] => rowsOf(recipeId) ?? refuse(`Snapshot ${snap.id} has no answer to ${recipeId}.`);
  const byCost = required('searches_by_cost');
  const campaigns = required('overview_campaigns');
  const keywordRows = rowsOf('wide_keywords');
  if (!keywordRows) limitations.push('wide_keywords was not collected, so keywords that are too wide are not looked for.');
  const byConversions = rowsOf('searches_by_conversions');
  if (!byConversions) limitations.push('searches_by_conversions was not collected, so a cheap search that brings conversions can be missing.');
  const adRows = rowsOf('round_ads');
  const newAdRows = rowsOf('new_ads');
  if (!adRows) limitations.push('round_ads was not collected, so the ads are not compared.');
  else if (!newAdRows) limitations.push('new_ads was not collected, so it is not known which ads are younger than four weeks. An ad is only swapped where the difference is clear.');
  const bidRows = rowsOf('keyword_bids');
  if (!bidRows) limitations.push('keyword_bids was not collected, so the bids in campaigns on manual bids are not looked at.');
  const inScope = (r: Row) => !snap.body.scope.campaign_ids?.length || snap.body.scope.campaign_ids.includes(str(r['campaign.id']));
  const searchCampaigns = campaigns.filter((r) => str(r['campaign.advertising_channel_type']) === 'SEARCH' && inScope(r)).map((r) => ({ brand: namesBrand(str(r['campaign.name'])), clicks: num(r['metrics.clicks']), cost: num(r['metrics.cost_micros']) / 1e6, conversions: num(r['metrics.conversions']) }));
  const total = sumFigures(searchCampaigns);

  const names = new Map(campaigns.map((r) => [str(r['campaign.id']), str(r['campaign.name'])]));
  const searches = readSearches([...byCost, ...(byConversions ?? [])], names);
  const keywords = readKeywords(keywordRows ?? [], names);
  const places = [...keywords, ...searches.flatMap((s) => s.places)];
  return {
    window,
    currency: snap.body.currency ?? null,
    searches,
    keywords,
    adGroups: new Map(places.map(({ campaign_id, campaign, ad_group_id, ad_group }) => [ad_group_id, { campaign_id, campaign, ad_group_id, ad_group }])),
    campaigns: names,
    searchLike: (id) => (names.has(id) ? sumFigures(searchCampaigns.filter((c) => c.brand === namesBrand(names.get(id)!))) : null),
    adRows,
    newAdRows,
    bidRows,
    coverage: { spent: total.cost, seen: sumFigures(searches).cost },
    total,
    limitations,
  };
}

export interface RoundResearch {
  dataset_id: string;
  topic: string;
  used: boolean;
}

/** The keyword researches in the workspace. One workspace can hold several clients, so only those named for this account are used. */
export function roundResearches(ws: WorkspaceDb, used: string[]): RoundResearch[] {
  const all = ws.listDatasets().filter((d) => d.recipe_id === KEYWORD_RECIPE && d.normalized_artifact_id);
  const unknown = used.filter((id) => !all.some((d) => d.dataset_id === id));
  if (unknown.length > 0) throw new AppError({ code: 'NOT_FOUND', message: `No keyword research has the dataset id ${unknown.join(', ')}. The workspace has: ${all.map((d) => d.dataset_id).join(', ') || 'none'}.`, retryable: false, operation: 'ads_round' });
  return all.map((d) => ({ dataset_id: d.dataset_id, topic: d.manifest.query.slice(d.manifest.query.indexOf(':') + 1), used: used.includes(d.dataset_id) }));
}

/** Keywords from the account's own research that no ad was shown on in the period, the strongest fit and most searched first. */
function readOpportunities(ws: WorkspaceDb, searches: RoundSearch[], datasets: string[]): Opportunity[] {
  const seen = new Set(searches.map((s) => s.key));
  const found = new Map<string, Opportunity>();
  for (const ds of ws.listDatasets().filter((d) => datasets.includes(d.dataset_id)).reverse()) {
    for (const row of ws.artifacts.readJsonlRows<KeywordEvidence>(ds.normalized_artifact_id!)) {
      const key = keywordKey(row.original_text);
      if (seen.has(key) || found.has(key) || row.fit_band === 'filtered_out') continue;
      found.set(key, { keyword: row.original_text, monthly_searches: row.monthly_search_volume === null ? null : Number(row.monthly_search_volume), price: row.cpc === null ? null : `${row.cpc} ${row.currency ?? ''}`.trim(), fit_band: row.fit_band });
    }
  }
  return [...found.values()].sort((a, b) => Number(b.fit_band === 'strong') - Number(a.fit_band === 'strong') || (b.monthly_searches ?? -1) - (a.monthly_searches ?? -1)).slice(0, MOST_OPPORTUNITIES);
}

export interface RoundView extends Piles {
  facts: RoundFacts;
  /** What became of the changes from earlier rounds. */
  follow_up: FollowUpView;
  ads: AdsView;
  /** The bids to change in campaigns on manual bids, and what they are held against. */
  bids: BidsView;
  researches: RoundResearch[];
  /** Who each campaign is meant to reach, which is what the blocks stand on. */
  audiences: CampaignsView;
  /** Searches nobody has judged: those with enough to act on first, then the most expensive. */
  to_judge: RoundSearch[];
  /** The most expensive wide keywords whose own text nobody has judged. */
  keywords_to_judge: string[];
  /** Words that many of them share, so one judgment can settle several. */
  shared_words: WordGroup[];
  not_checked: string[];
  /** Suggestions nobody has held against the account's own keywords. */
  unchecked: number;
  account_check: ReturnType<typeof askForAccountKeywords> | null;
}

/** Blocks that are only needed if a keyword is kept come last, one keyword at a time, so the numbers of each part follow on. */
function numberedOrder(changes: RoundChange[]): RoundChange[] {
  const now = changes.filter((c) => !c.only_if_kept);
  const place = (c: RoundChange) => now.findIndex((n) => n.id === c.only_if_kept);
  return [...now, ...changes.filter((c) => c.only_if_kept).sort((a, b) => place(a) - place(b))];
}

/** Everything one round says about the searches, from the snapshot and the judgments so far. */
export function viewRound(ctx: AppContext, ws: WorkspaceDb, snap: RecordEnvelope<SnapshotBody>, profile: AccountProfileBody, round: Pick<RoundBody, 'campaign_purposes' | 'bid_targets' | 'judgments' | 'left_out' | 'keyword_datasets' | 'new_ads' | 'declined' | 'accepted_before'>): RoundView {
  const facts = readRoundFacts(ws, snap);
  const follow_up = viewFollowUp(ctx, ws, snap, round.accepted_before, facts);
  const settled = settledBy(follow_up.changes);
  const silent = new Set([...round.left_out, ...round.declined.map((d) => d.id), ...settled.map((c) => c.id)]);
  // A keyword on its way into the account counts as one it has.
  const onTheirWay = settled.flatMap((c): AccountKeyword[] => (c.kind === 'add_exact' || c.kind === 'add_phrase' ? [{ ...c.places[0]!, text: c.text, match_type: c.kind === 'add_exact' ? 'EXACT' : 'PHRASE' }] : []));
  // Keywords change from week to week, so an answer from before this round's figures does not count.
  const { customer_id: customerId } = snap.body.scope;
  const since = snap.body.started_at;
  for (const place of accountAdGroups(ws, customerId, since)) if (!facts.adGroups.has(place.ad_group_id)) facts.adGroups.set(place.ad_group_id, place);
  const fitOf = fitLookup(round.judgments, profile);
  // A search can be sent to an ad group in a campaign no search came in through. Whom that one is for has to be confirmed as well.
  const sentTo = round.judgments.flatMap((j) => facts.adGroups.get(j.ad_group_id ?? '')?.campaign_id ?? []);
  const audiences = viewCampaigns(ctx, ws, snap, facts.campaigns, [...facts.searches.flatMap((s) => s.places.map((p) => p.campaign_id)), ...sentTo], round.campaign_purposes ?? []);
  const confirmed = new Set(audiences.campaigns.filter((c) => c.confirmed).map((c) => c.campaign_id));
  const researches = roundResearches(ws, round.keyword_datasets);
  const opportunities = readOpportunities(ws, facts.searches, round.keyword_datasets);
  if (round.keyword_datasets.length === 0) facts.limitations.push('No keyword research is named for this account, so good searches it does not show ads on are not looked for.');
  const sort = (accountKeywords: AccountKeyword[]) => sortIntoPiles({ ...facts, opportunities, accountKeywords: [...accountKeywords, ...onTheirWay], fitOf, purposeOpen: (id) => !confirmed.has(id), silent, stopped: alreadyStopped(settled) });
  const asks = (p: Piles): KeywordQuestion[] => [
    ...p.changes.flatMap((c): KeywordQuestion[] => (c.kind === 'block_phrase' ? [{ words: c.text, campaign_ids: c.places.map((place) => place.campaign_id) }] : c.kind === 'block_exact' ? [] : [c.text])),
    ...p.homeless.map((o) => o.keyword),
  ];

  // What the account already has is looked up only for what would be suggested: a keyword it has is taken out, and so is a block that would stop one.
  const first = sort([]);
  const piles = sort(lookUpAccountKeywords(ws, customerId, asks(first), since).found);
  const { unchecked } = lookUpAccountKeywords(ws, customerId, asks(piles), since);

  const unknown = [...new Set(round.judgments.flatMap((j) => (j.fits && j.ad_group_id && !facts.adGroups.has(j.ad_group_id) ? [j.ad_group_id] : [])))];
  if (unknown.length > 0) facts.limitations.push(`No ad group ${unknown.join(', ')} turned up among the account's searches and keywords in this round, so those searches are put where the ad was shown. Use an id from ad_groups, or import an answer to account_keywords that holds the ad group.`);

  const to_judge = judgedSearches(facts.searches, fitOf).filter((j) => j.fit === null).map((j) => j.s).sort((a, b) => Number(enoughToActOn(b)) - Number(enoughToActOn(a)) || b.conversions - a.conversions || b.cost - a.cost);
  const ads = viewAds(ctx, ws, snap, { profile, ...facts, fitOf, newAds: round.new_ads, stillWanted: adsStillWanted(follow_up.changes), busy: new Set(settled.filter((c) => c.kind === 'new_ad').map((c) => c.places[0]!.ad_group_id)), silent });
  const bids = viewBids({ rows: facts.bidRows, campaigns: facts.campaigns, said: round.bid_targets ?? [], searchLike: facts.searchLike, leaving: new Set(piles.changes.filter((c) => c.kind === 'pause_keyword').map((c) => c.id)), silent, settled });
  return {
    ...piles,
    changes: numberedOrder([...piles.changes, ...bids.changes, ...ads.changes]),
    held_back: piles.held_back + bids.held_back,
    audiences,
    ads,
    bids,
    facts,
    follow_up,
    researches,
    to_judge,
    keywords_to_judge: [...new Set(piles.wide.slice(0, MOST_WIDE).filter((k) => k.advice === 'unknown').map((k) => keywordKey(k.text)))],
    shared_words: groupByWords(to_judge, 1, 3, 3).sort((a, b) => b.cost - a.cost || b.words.length - a.words.length),
    not_checked: [...(unchecked.length > 0 ? [`Whether ${unchecked.length} of the suggestions clash with keywords the account already has. Follow account_check.`] : []), ...(ads.compared && !ads.small_compared ? ['The ads in ad groups with too little traffic to compare ads in. They can only be judged together, by the texts they share, and that takes an ad_text_performance answer for the whole account.'] : [])],
    unchecked: unchecked.length,
    account_check: unchecked.length > 0 ? askForAccountKeywords(ctx, snap.body.scope, unchecked) : null,
  };
}
