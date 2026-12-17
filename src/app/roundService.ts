import { randomUUID } from 'node:crypto';
import type { RecordEnvelope } from '../contracts/common.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import type { AdsRoundInput, CampaignPurpose, Figures, RoundBody } from '../contracts/round.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { carryOver, withAnswers } from '../domain/roundAnswers.ts';
import { namesBrand } from '../domain/overviewFacts.ts';
import { enoughToActOn, fitLookup, mergeJudgments } from '../domain/roundSearches.ts';
import type { Shown } from '../domain/roundAds.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import type { AppContext } from './context.ts';
import type { AdsView } from './roundAdFacts.ts';
import { deliverRound, readAnswers } from './roundDelivery.ts';
import { MOST_WIDE, viewRound, type RoundView } from './roundFacts.ts';

/** More in one answer only fills the conversation; the rest comes with the next call. */
const MOST_TO_JUDGE = 150;
const MOST_AD_GROUPS = 60;

const cents = (n: number): number => Math.round(n * 100) / 100;
const figures = (f: Figures): Figures => ({ clicks: f.clicks, cost: cents(f.cost), conversions: cents(f.conversions) });

/** The date where the user is. Google dates the account's changes in local time too. */
const today = (): string => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

function notFound(message: string): AppError {
  return new AppError({ code: 'NOT_FOUND', message, retryable: false, operation: 'ads_round' });
}

/** A figure per ad and per text, rounded, with the fields the host does not need left out. */
function adsOf(ads: AdsView): Record<string, unknown> {
  const shown = (s: Shown & { verdict: string }) => ({ impressions: s.impressions, ...figures(s), cost_per_conversion: s.conversions >= 1 ? Math.round(s.cost / s.conversions) : null, verdict: s.verdict });
  return {
    ad_groups_compared: ads.compared?.length ?? null,
    waiting: (ads.compared ?? []).filter((g) => g.step.action === 'wait').slice(0, 10).map((g) => ({ campaign: g.campaign, ad_group: g.ad_group, why: g.step.why })),
    to_write: ads.to_write.map((g) => ({
      ad_group_id: g.ad_group_id, campaign: g.campaign, ad_group: g.ad_group, write: g.step.write - g.written, replaces: g.step.pause, why: g.step.why, page: g.page,
      ads: g.ads.map((a) => ({ ad_id: a.ad_id, google_rating: a.strength, ...shown(a) })),
      // A text nothing takes turns with says nothing about itself.
      texts: g.texts?.map((c) => ({ ads: c.ad_ids, place: c.position || `${c.field}, not pinned`, texts: c.texts.map((t) => ({ text: t.text, ...(c.texts.length > 1 ? shown(t) : {}) })) })) ?? null,
      converting_searches: g.converting_searches,
      keywords: g.keywords,
    })),
    problems: ads.problems,
    ...(ads.ad_check ? { ad_check: ads.ad_check } : {}),
  };
}

/**
 * The suggestions with what the host needs to judge them and to talk about them. A whole round has to fit in a
 * conversation, so ids the page does not show are left out, and so are the texts of ads the host wrote itself.
 */
function changesOf(view: RoundView, answers: RoundBody['answers']): Array<Record<string, unknown>> {
  return withAnswers(view.changes, answers).map(({ number, change, state }) => {
    const { searches, reason, places, keyword, ad, figures: f, ...rest } = change;
    return {
      number, ...rest, figures: figures(f),
      ...(reason ? { reason } : {}),
      // A block is put on the campaign. One that waits for a keyword goes where that keyword is.
      ...(change.only_if_kept ? {} : { places: places.map(({ campaign, ad_group }) => (change.kind.startsWith('block') ? { campaign } : { campaign, ad_group })) }),
      ...(searches.length > 0 ? { searches: searches.slice(0, 5), searches_in_all: searches.length } : {}),
      ...(keyword ? { keyword: { match_type: keyword.match_type, becomes: keyword.becomes, already_has: keyword.keeps, rest_of_search: keyword.others && { ...figures(keyword.others), holds: namesBrand(places[0]!.campaign) ? 'everything else in the Search campaigns on the own brand' : 'everything else in the Search campaigns without brand' } } } : {}),
      ...(ad ? { ad: { final_url: ad.final_url, replaces: ad.replaces } } : {}),
      ...(answers.length > 0 ? { answer: state } : {}),
    };
  });
}

const purposesOf = (said: Extract<AdsRoundInput, { action: 'judge' }>['campaign_purposes']): CampaignPurpose[] => said.flatMap((p) => p.campaign_ids.map((campaign_id) => ({ campaign_id, reaches: p.reaches, confirmed: p.confirmed })));

/** Searches that were judged for other people than the ones their campaign turns out to be for. The host judges them again. */
function toJudgeAgain(view: RoundView, judgments: RoundBody['judgments'], profile: AccountProfileBody, moved: string[]): Record<string, unknown> | null {
  const fitOf = fitLookup(judgments, profile);
  const rows = view.facts.searches.flatMap((s) => moved.flatMap((id) => {
    const fit = s.places.some((p) => p.campaign_id === id) ? fitOf(s.search, id) : null;
    return fit ? [[s.search, id, fit.fits, fit.reason]] : [];
  }));
  return rows.length === 0 ? null : { columns: ['search', 'campaign_id', 'fits', 'reason'], rows: rows.slice(0, MOST_TO_JUDGE), total: rows.length };
}

/** What the host needs for the next step: what is left to judge, and what the judgments so far lead to. */
function dataOf(round: RecordEnvelope<RoundBody>, view: RoundView): Record<string, unknown> {
  const { facts } = view;
  const shareOf = (cost: number): number | null => (facts.coverage.spent > 0 ? cents(cost / facts.coverage.spent) : null);
  return {
    round_ref: { id: round.id, revision: round.revision },
    window: facts.window,
    currency: facts.currency,
    coverage: { search_spend: cents(facts.coverage.spent), on_these_searches: cents(facts.coverage.seen), share: shareOf(facts.coverage.seen) },
    campaigns: view.audiences.campaigns,
    ...(view.audiences.check ? { campaign_check: view.audiences.check } : {}),
    to_judge: {
      columns: ['search', 'clicks', 'cost', 'conversions', 'ad_group', 'campaign_ids'],
      rows: view.to_judge.slice(0, MOST_TO_JUDGE).map((s) => [s.search, s.clicks, cents(s.cost), cents(s.conversions), s.places[0]!.ad_group, [...new Set(s.places.map((p) => p.campaign_id))].join(', ')]),
      total: view.to_judge.length,
      first: view.to_judge.filter(enoughToActOn).length,
    },
    keywords_to_judge: view.keywords_to_judge,
    shared_words: view.shared_words.slice(0, 30).map((g) => ({ words: g.words, searches: g.searches.length, ...figures(g), examples: g.searches.slice(0, 4).map((s) => s.search) })),
    changes: changesOf(view, round.body.answers),
    ...(view.follow_up.changes.length > 0 ? { since_last_round: view.follow_up.changes.map((f) => ({ change: f.change.text, kind: f.change.kind, place: f.change.places[0]!.ad_group || f.change.places[0]!.campaign, answered_on: f.answered_on, in_the_account: f.live, since: f.since && figures(f.since), ...(f.old_ad_runs ? { old_ad_still_active: f.change.ad!.replaces!.ad_id } : {}) })) } : {}),
    ...(view.follow_up.check ? { follow_up_check: view.follow_up.check } : {}),
    ...(round.body.declined.some((d) => d.reason) ? { declined_before: round.body.declined.filter((d) => d.reason).slice(-30).map((d) => ({ change: d.text, reason: d.reason })) } : {}),
    held_back: view.held_back,
    held_back_if_kept: view.held_back_if_kept,
    wide_keywords: view.wide.slice(0, MOST_WIDE).map((k) => ({ id: k.id, keyword: k.text, match_type: k.match_type, campaign: k.campaign, ad_group: k.ad_group, ...figures(k), share_of_search_spend: shareOf(k.cost), spend_on: { fits: cents(k.spend_on.fits), does_not_fit: cents(k.spend_on.does_not_fit), not_judged: cents(k.spend_on.not_judged), not_seen: cents(k.spend_on.not_seen) }, conversions_from_searches_that_do_not_fit: cents(k.conversions_outside), advice: k.advice, worst_searches: k.worst_searches })),
    opportunities: view.homeless.slice(0, 20),
    keyword_research: view.researches,
    watching: view.watch.length,
    ads: adsOf(view.ads),
    // What each bid is held against. `from: 'account'` is what a conversion cost on Search, not the user's word.
    bids: { keywords_on_manual_bids: view.bids.keywords, targets: view.bids.targets, without_target: view.bids.without_target },
    ad_groups: [...facts.adGroups.values()].slice(0, MOST_AD_GROUPS).map((g) => [g.ad_group_id, g.campaign, g.ad_group]),
    not_checked: view.not_checked,
    ...(view.account_check ? { account_check: view.account_check } : {}),
  };
}

function load(ws: WorkspaceDb, round: { snapshot_id: string; profile_ref: { id: string; revision: number } }) {
  const snap = ws.records.getRevision<SnapshotBody>('snapshot', round.snapshot_id);
  if (!snap) throw notFound(`Snapshot not found: ${round.snapshot_id}`);
  const profile = ws.records.getRevision<AccountProfileBody>('profile', round.profile_ref.id, round.profile_ref.revision);
  if (!profile) throw notFound(`Profile not found: ${round.profile_ref.id}`);
  return { snap, profile };
}

function save(ws: WorkspaceDb, snap: RecordEnvelope<SnapshotBody>, id: string, expected: number, body: RoundBody): RecordEnvelope<RoundBody> {
  return ws.records.saveRevision<RoundBody>({
    kind: 'round', id, expected_revision: expected, created_by: 'service',
    scope: { connection_id: snap.body.scope.connection_id, customer_id: snap.body.scope.customer_id },
    source_mode: snap.source_mode, evidence_refs: [{ snapshot_id: snap.id }], body,
  }).envelope;
}

/** The weekly round: code counts and sorts the searches, the host judges whether they come from the people their campaign is meant to reach. */
export async function handleRound(ctx: AppContext, input: AdsRoundInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const operation = `ads_round.${input.action}`;
  const digest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>(operation, input.request_id, digest);
  if (cached) return cached;

  let id: string;
  let expected = 0;
  let body: RoundBody;
  /** Campaigns that turned out to be meant for other people than was said before. */
  let moved: string[] = [];
  if (input.action === 'start') {
    const profileRevision = input.profile_ref.revision ?? ws.records.getRevision('profile', input.profile_ref.id)?.revision ?? 0;
    const { snap, profile } = load(ws, { snapshot_id: input.snapshot_id, profile_ref: { id: input.profile_ref.id, revision: profileRevision } });
    if (profile.scope) ctx.assertScopeMatchesWorkspace(snap.body.scope, profile.scope);
    const previous = ws.records.listHeads<RoundBody>({ kind: 'round', scope: { connection_id: snap.body.scope.connection_id, customer_id: snap.body.scope.customer_id }, limit: 1 }).items[0] ?? null;
    id = `round_${snap.body.windows[0]?.end ?? 'open'}_${randomUUID().slice(0, 6)}`;
    body = {
      snapshot_id: snap.id,
      profile_ref: { id: profile.id, revision: profile.revision },
      previous_round_id: previous?.id ?? null,
      ...(previous ? carryOver(previous.id, previous.body, snap.body.windows[0]?.start ?? '') : { declined: [], accepted_before: [] }),
      answers: [],
      answered_on: null,
      campaign_purposes: previous?.body.campaign_purposes ?? [],
      bid_targets: previous?.body.bid_targets ?? [],
      judgments: previous?.body.judgments ?? [],
      left_out: previous?.body.left_out ?? [],
      keyword_datasets: input.keyword_datasets ?? previous?.body.keyword_datasets ?? [],
      new_ads: [],
      changes: [],
    };
  } else {
    const round = ws.records.getRevision<RoundBody>('round', input.round_ref.id);
    if (!round) throw notFound(`Round not found: ${input.round_ref.id}`);
    id = round.id;
    expected = input.round_ref.revision;
    if (input.action === 'page' || input.action === 'answer') {
      const changed = input.action === 'answer';
      body = changed ? { ...round.body, answers: readAnswers(input, round.body.changes, round.body.answers), answered_on: today() } : round.body;
      const { snap, profile } = load(ws, body);
      const view = viewRound(ctx, ws, snap, profile.body, body);
      const response = deliverRound(ws, changed ? save(ws, snap, id, expected, body) : round, snap, view, input);
      ws.jobs.saveIdempotency(operation, input.request_id, digest, response);
      return response;
    }
    const rewritten = new Set(input.new_ads.map((a) => a.ad_group_id));
    const purposes = new Map((round.body.campaign_purposes ?? []).map((p) => [p.campaign_id, p]));
    const said = purposesOf(input.campaign_purposes);
    moved = said.filter((p) => purposes.has(p.campaign_id) && purposes.get(p.campaign_id)!.reaches !== p.reaches).map((p) => p.campaign_id);
    for (const p of said) purposes.set(p.campaign_id, p);
    const targets = new Map([...(round.body.bid_targets ?? []), ...input.bid_targets.flatMap((t) => t.campaign_ids.map((campaign_id) => ({ campaign_id, cost_per_conversion: t.cost_per_conversion })))].map((t) => [t.campaign_id, t]));
    body = { ...round.body, campaign_purposes: [...purposes.values()], bid_targets: [...targets.values()], new_ads: [...round.body.new_ads.filter((a) => !rewritten.has(a.ad_group_id)), ...input.new_ads], judgments: mergeJudgments(round.body.judgments, input.judgments), left_out: [...new Set([...round.body.left_out, ...input.leave_out])], keyword_datasets: input.keyword_datasets ?? round.body.keyword_datasets };
  }

  const { snap, profile } = load(ws, body);
  const view = viewRound(ctx, ws, snap, profile.body, body);
  const suggested = new Set(view.changes.map((c) => c.id));
  const saved = save(ws, snap, id, expected, { ...body, changes: view.changes, answers: body.answers.filter((a) => suggested.has(a.id)) });

  const count = (start: string) => view.changes.filter((c) => c.kind.startsWith(start) && !c.only_if_kept).length;
  const must = view.to_judge.filter(enoughToActOn).length;
  const undescribed = view.audiences.campaigns.filter((c) => !c.reaches).length;
  const again = toJudgeAgain(view, body.judgments, profile.body, moved);
  const left = must + view.keywords_to_judge.length + undescribed;
  const unwritten = view.ads.to_write.reduce((n, g) => n + g.step.write - g.written, 0);
  const unsaid = [...view.bids.targets.filter((t) => t.from === 'account').map((t) => t.campaign), ...view.bids.without_target];
  const ready = left === 0 && unwritten === 0 && !view.account_check && !view.ads.ad_check && !view.follow_up.check;
  const next_actions = [
    ...(view.follow_up.check ? [{ action: 'follow_up_check', reason: 'Find out whether the changes from the last round are in the account and what they have brought. Until then they are taken as done.' }] : []),
    ...(undescribed > 0 && view.audiences.check ? [{ action: 'campaign_check', reason: 'Find out where each campaign sends people, before you say who it is meant to reach.' }] : []),
    ...(undescribed > 0 ? [{ action: 'ads_round(judge, campaign_purposes)', reason: `Say who each of the ${undescribed} campaign(s) without reaches is meant to reach. One client can have campaigns for different people, and a search is only wrong for the people its campaign is not for. Go by the page, the keywords and the name; where the page could serve several kinds of people, read the campaign's ads as well. Ask the user when they are here, and set confirmed only on what they have said.` }] : []),
    ...(again ? [{ action: 'ads_round(judge, judgments)', reason: 'Who a campaign is meant to reach has changed. Go through judge_again and send a judgment with campaign_ids for every search that now is right or wrong for other reasons.' }] : []),
    ...(must + view.keywords_to_judge.length > 0 ? [{ action: 'ads_round(judge, judgments)', reason: 'Say which searches come from the people their campaign is meant to reach. The first rows have a conversion or 10 clicks and need an answer each. Below them, use words for what many searches share and skip single cheap ones. Give campaign_ids when a search is right in one campaign and wrong in another. Judge keywords_to_judge the same way, as if a customer had typed the keyword itself.' }] : []),
    ...(view.account_check ? [{ action: 'account_check', reason: 'Find out which suggestions clash with keywords the account has. Do it when the searches are judged, because the suggestions change until then.' }] : []),
    ...(view.ads.ad_check ? [{ action: 'ads.ad_check', reason: 'Read the texts of the ads before writing new ones.' }] : unwritten > 0 ? [{ action: 'ads_round(judge, new_ads)', reason: `Write ${unwritten} new ad(s) for ads.to_write, each with an angle of its own. Build on the texts that do better and on converting_searches, and never claim what the profile has no proof for. Verdicts on single texts are a guide, not proof.` }] : []),
    ...(unsaid.length > 0 ? [{ action: 'ads_round(judge, bid_targets)', reason: `Nobody has said what a conversion may cost in ${unsaid.join(', ')}, which run on manual bids. Ask the user, in the account's currency, and save it. Until then ${view.bids.without_target.length > 0 ? 'some of them get no bid suggestions, and the rest are' : 'the bids are'} held against what a conversion cost on Search in the period: say so when you show the page.` }] : []),
    ...(ready && !again ? [{ action: 'ads_round(page)', reason: 'Draw the page, show it, and ask for a yes or no by number. The numbers can differ from a page drawn earlier in this round.' }] : []),
  ];
  const response = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    status: left > 0 ? 'needs_input' : 'completed',
    summary: `Round ${saved.id}, ${view.facts.window.start} to ${view.facts.window.end}: ${undescribed > 0 ? `${undescribed} campaign(s) nobody has said who are for, ` : ''}${must} search(es) that must be judged and ${view.to_judge.length - must} smaller ones, ${view.keywords_to_judge.length} wide keyword(s) to judge, ${count('add')} keyword(s) to add, ${count('block')} block(s) and ${count('pause')} keyword(s) to pause or narrow, ${count('raise') + count('lower')} bid(s) to change, ${unwritten} ad(s) to write.`,
    source_modes: [snap.source_mode],
    data: { ...dataOf(saved, view), ...(again ? { judge_again: again } : {}) },
    refs: [{ record_id: saved.id, revision: saved.revision }, { snapshot_id: snap.id }],
    limitations: view.facts.limitations,
    next_actions,
  });
  ws.jobs.saveIdempotency(operation, input.request_id, digest, response);
  return response;
}
