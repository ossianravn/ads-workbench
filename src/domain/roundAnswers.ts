import type { AcceptedChange, Figures, NewAd, RoundAnswer, RoundBody, RoundChange } from '../contracts/round.ts';
import { containsPhrase, str, type Row } from './controlMath.ts';
import { shownOf } from './roundAds.ts';
import { bidIsLive, isBid } from './roundBids.ts';
import { sumFigures, type RoundSearch } from './roundSearches.ts';
import { keywordId, stopsSearches } from './roundWide.ts';
import { keywordKey } from './searchMethod.ts';

/** 'waits' for the answer about a keyword, and 'not_needed' once that keyword is paused. */
export type AnswerState = 'accepted' | 'declined' | 'open' | 'waits' | 'not_needed';

export interface AnsweredChange {
  /** The number on the page, which is what the user says yes or no to. */
  number: number;
  change: RoundChange;
  state: AnswerState;
  reason?: string;
}

export function withAnswers(changes: RoundChange[], answers: RoundAnswer[]): AnsweredChange[] {
  const said = new Map(answers.map((a) => [a.id, a]));
  return changes.map((change, i): AnsweredChange => {
    const own = said.get(change.id);
    const keyword = change.only_if_kept ? said.get(change.only_if_kept) : undefined;
    const state = own ? (own.accepted ? 'accepted' : 'declined') : !change.only_if_kept || keyword?.accepted === false ? 'open' : keyword ? 'not_needed' : 'waits';
    return { number: i + 1, change, state, ...(own?.reason ? { reason: own.reason } : {}) };
  });
}

/** "Yes to all" says yes to what is open, except what has to be asked about by itself, or stands on a guess about who a campaign is for. */
export function acceptAll(changes: RoundChange[], answers: RoundAnswer[]): RoundAnswer[] {
  return withAnswers(changes, answers).filter((a) => a.state === 'open' && !a.change.ask_first && !a.change.purpose_open).map((a) => ({ id: a.change.id, accepted: true }));
}

/**
 * What a round takes over from the one before. A no is remembered for good. A yes is followed for as long as the
 * four weeks still hold days from before it, because until then the old figures suggest the same thing again.
 */
export function carryOver(id: string, body: RoundBody, windowStart: string): Pick<RoundBody, 'declined' | 'accepted_before'> {
  const answered = withAnswers(body.changes, body.answers);
  const no = answered.filter((a) => a.state === 'declined');
  const yes = answered.filter((a) => a.state === 'accepted').map((a): AcceptedChange => ({ change: a.change, round_id: id, answered_on: body.answered_on! }));
  const refused = new Set(no.map((a) => a.change.id));
  const followed = new Map([...body.accepted_before, ...yes].filter((a) => !refused.has(a.change.id) && a.answered_on >= windowStart).map((a) => [a.change.id, a]));
  const declined = new Map([...body.declined, ...no.map((a) => ({ id: a.change.id, text: a.change.text, ...(a.reason ? { reason: a.reason } : {}) }))].map((d) => [d.id, d]));
  for (const a of yes) declined.delete(a.change.id);
  return { declined: [...declined.values()], accepted_before: [...followed.values()] };
}

export interface FollowUp extends AcceptedChange {
  /** Whether the account has it now. Null when that has not been looked up. */
  live: boolean | null;
  /** What it has brought. Only for something new, whose figures all come after the change. */
  since: Figures | null;
  /** For a new ad: the ad it should replace is still active, so it has to be paused by hand. */
  old_ad_runs?: boolean;
}

/** Holds what the user said yes to in earlier rounds against the account as it is now. The new ads are known until `adsUntil`. */
export function followUp(accepted: AcceptedChange[], now: { keywords: Row[] | null; blocks: Row[] | null; bids?: Row[] | null; ads: Row[] | null; newAds: Row[] | null; adsUntil: string }): FollowUp[] {
  const keywordRows = (text: string, type: string, adGroup: string) =>
    (now.keywords ?? []).filter((r) => str(r['ad_group.id']) === adGroup && str(r['ad_group_criterion.keyword.match_type']) === type && keywordKey(str(r['ad_group_criterion.keyword.text'])) === keywordKey(text));
  const running = (rows: Row[]) => rows.some((r) => str(r['ad_group_criterion.status']) === 'ENABLED');
  const sum = (rows: Row[]): Figures => sumFigures(rows.map(shownOf));
  const groupOf = (a: AcceptedChange) => a.change.places[0]?.ad_group_id ?? '';

  return accepted.map((a): FollowUp => {
    const c = a.change;
    const unknown: FollowUp = { ...a, live: null, since: null };
    const group = groupOf(a);
    if (c.kind === 'add_exact' || c.kind === 'add_phrase') {
      if (!now.keywords) return unknown;
      const rows = keywordRows(c.text, c.kind === 'add_exact' ? 'EXACT' : 'PHRASE', group);
      return { ...a, live: running(rows), since: running(rows) ? sum(rows) : null };
    }
    if (c.kind === 'pause_keyword') {
      if (!now.keywords) return unknown;
      const replaced = !c.keyword!.becomes || running(keywordRows(c.text, c.keyword!.becomes, group));
      return { ...a, live: replaced && !running(keywordRows(c.text, c.keyword!.match_type, group)), since: null };
    }
    if (c.kind === 'block_exact' || c.kind === 'block_phrase') {
      if (!now.blocks) return unknown;
      // The same words in a wider match type stop the search as well.
      const types = c.kind === 'block_exact' ? ['EXACT', 'PHRASE', 'BROAD'] : ['PHRASE', 'BROAD'];
      const has = (campaign: string) => now.blocks!.some((r) => str(r['campaign.id']) === campaign && types.includes(str(r['campaign_criterion.keyword.match_type'])) && keywordKey(str(r['campaign_criterion.keyword.text'])) === keywordKey(c.text));
      return { ...a, live: c.places.every((p) => has(p.campaign_id)), since: null };
    }
    // A keyword that is no longer among those on manual bids cannot be looked up.
    if (isBid(c)) return { ...a, live: now.bids ? bidIsLive(c, now.bids) : null, since: null };
    if (c.kind === 'new_ad' && now.newAds && now.adsUntil >= a.answered_on) {
      const made = now.newAds
        .filter((r) => str(r['change_event.change_date_time']).slice(0, 10) >= a.answered_on)
        .map((r) => str(r['change_event.change_resource_name']).split('/').pop()!.split('~'))
        .flatMap(([ad_group, ad]) => (ad_group === group && ad ? [ad] : []));
      // Google says which ads are new, not which text they hold, so two new ads in one ad group cannot be told apart here.
      // An ad approved in an earlier week is not among those made since this one was.
      const wanted = accepted.filter((b) => b.change.kind === 'new_ad' && groupOf(b) === group && b.answered_on >= a.answered_on);
      const live = made.length > wanted.indexOf(a);
      const rows = (now.ads ?? []).filter((r) => made.includes(str(r['ad_group_ad.ad.id'])));
      const old = c.ad!.replaces?.ad_id;
      return { ...a, live, since: live && wanted.length === 1 && made.length === 1 && rows.length > 0 ? sum(rows) : null, ...(live && old ? { old_ad_runs: (now.ads ?? []).some((r) => str(r['ad_group_ad.ad.id']) === old) } : {}) };
    }
    return unknown;
  });
}

/** What an earlier yes has taken care of. Something the account turned out not to have is suggested again. */
export const settledBy = (followUps: FollowUp[]): RoundChange[] => followUps.filter((f) => f.live !== false).map((f) => f.change);

/** Ads the user said yes to that never reached the account, as they were written. */
export const adsStillWanted = (followUps: FollowUp[]): NewAd[] =>
  followUps.filter((f) => f.live === false && f.change.kind === 'new_ad').map(({ change: c }) => ({ ad_group_id: c.places[0]!.ad_group_id, angle: c.text, reason: c.reason, headlines: c.ad!.headlines, descriptions: c.ad!.descriptions, final_url: c.ad!.final_url, path_1: c.ad!.path_1, path_2: c.ad!.path_2 }));

/**
 * Whether an earlier round has already stopped a search. Its clicks from before the block stay in the figures for
 * four weeks, so without this the same block would be suggested every week.
 */
export function alreadyStopped(settled: RoundChange[]): (search: RoundSearch) => boolean {
  const paused = new Set(settled.filter((c) => c.kind === 'pause_keyword' && stopsSearches(c)).map((c) => c.id));
  return (search) =>
    search.places.every((p) => paused.has(keywordId(p)) || settled.some((c) => {
      const names = c.kind === 'block_exact' ? keywordKey(c.text) === search.key : c.kind === 'block_phrase' && containsPhrase(search.search, c.text);
      return names && c.places.some((place) => place.campaign_id === p.campaign_id);
    }));
}
