import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RecordEnvelope } from '../contracts/common.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import type { AdsRoundInput, RoundAnswer, RoundBody, RoundChange } from '../contracts/round.ts';
import { overviewWords, type OverviewWords } from '../domain/overviewText.ts';
import { acceptAll, withAnswers, type AnsweredChange, type AnswerState } from '../domain/roundAnswers.ts';
import { roundFiles, type ManualStep } from '../domain/roundExport.ts';
import { bidText } from '../domain/roundBidText.ts';
import { roundPage } from '../domain/roundPage.ts';
import { roundText, type RoundText } from '../domain/roundText.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import { accountOnPage } from './overviewService.ts';
import type { RoundCampaign } from './roundCampaigns.ts';
import type { RoundView } from './roundFacts.ts';

type AnswerInput = Extract<AdsRoundInput, { action: 'answer' }>;
type PageInput = Extract<AdsRoundInput, { action: 'page' }>;

/** The user's yes and no, given by number. A later answer to the same suggestion replaces the earlier one. */
export function readAnswers(input: AnswerInput, changes: RoundChange[], earlier: RoundAnswer[]): RoundAnswer[] {
  const refuse = (message: string): never => {
    throw new AppError({ code: 'INVALID_INPUT', message, retryable: false, operation: 'ads_round.answer' });
  };
  const said: Array<{ number: number; accepted: boolean; reason?: string }> = [...input.accept.map((number) => ({ number, accepted: true })), ...input.decline.map((d) => ({ ...d, accepted: false }))];
  if (said.length === 0 && !input.accept_all) refuse('Give accept, decline or accept_all. To only draw the page, use action page.');
  const unknown = said.filter((s) => s.number > changes.length).map((s) => s.number);
  if (unknown.length > 0) refuse(`This round has ${changes.length} suggestion(s), so there is no number ${unknown.join(', ')}.`);
  const both = input.accept.filter((n) => input.decline.some((d) => d.number === n));
  if (both.length > 0) refuse(`Number ${both.join(', ')} is both accepted and declined.`);

  const own = said.map(({ number, accepted, reason }): RoundAnswer => ({ id: changes[number - 1]!.id, accepted, ...(reason ? { reason } : {}) }));
  const given = new Map([...earlier, ...own].map((a) => [a.id, a]));
  if (input.accept_all) for (const a of acceptAll(changes, [...given.values()])) given.set(a.id, a);
  return [...given.values()];
}

/** What the page does not show, in the reader's words, so that silence is never read as "nothing there". */
function gapsOf(view: RoundView, t: RoundText, words: OverviewWords): string[] {
  const { facts, ads } = view;
  const unwritten = ads.to_write.reduce((n, g) => n + g.step.write - g.written, 0);
  return [
    ...(facts.coverage.spent > 0 ? [t.gaps.coverage(words.money(facts.coverage.seen))] : []),
    ...(view.to_judge.length > 0 ? [t.gaps.to_judge(view.to_judge.length)] : []),
    ...(view.held_back > 0 ? [t.gaps.held_back(view.held_back)] : []),
    ...(view.unchecked > 0 ? [t.gaps.unchecked(view.unchecked)] : []),
    ...(view.follow_up.check ? [t.gaps.follow_up] : []),
    ...(unwritten > 0 ? [t.gaps.unwritten(unwritten)] : []),
    ...(view.bids.keywords === null ? [t.gaps.no_bids] : view.bids.keywords === 0 ? [t.gaps.no_manual] : view.bids.without_target.length > 0 ? [t.gaps.no_target(new Intl.ListFormat(words.t.locale).format(view.bids.without_target))] : []),
    ...(!ads.compared ? [t.gaps.no_ads] : !ads.small_compared ? [t.gaps.small_ads] : []),
    ...(!view.researches.some((r) => r.used) ? [t.gaps.no_research] : []),
    t.gaps.conversions,
    words.t.late,
  ];
}

function byHand({ kind, number, change: c }: ManualStep): Record<string, unknown> {
  const at = { kind, number, campaigns: c.places.map((p) => p.campaign), ...(c.places[0]!.ad_group ? { ad_group: c.places[0]!.ad_group } : {}) };
  if (kind === 'pause_ad') return { ...at, pause_ad_id: c.ad!.replaces!.ad_id, headlines: c.ad!.replaces!.headlines };
  return kind === 'swap_text' ? { ...at, replace: c.text, with: c.shared_text!.better, ads: c.shared_text!.ads } : { ...at, change: c.text };
}

/** The campaigns the round would add searches to as keywords, or block them in. Whom they are for decides whether that is right. */
function audiencesOf(answered: AnsweredChange[], campaigns: RoundCampaign[]): RoundCampaign[] {
  const onSearches = answered.filter(({ change: c }) => /^(add|block)_/.test(c.kind) && c.monthly_searches === undefined);
  const touched = new Set(onSearches.flatMap((a) => a.change.places.map((p) => p.campaign_id)));
  return campaigns.filter((c) => touched.has(c.campaign_id));
}

/** Draws the round as a page and, once the user has answered, writes the accepted changes as files for Google Ads Editor. */
export function deliverRound(ws: WorkspaceDb, round: RecordEnvelope<RoundBody>, snap: RecordEnvelope<SnapshotBody>, view: RoundView, input: AnswerInput | PageInput): ResultEnvelope<unknown> {
  const operation = `ads_round.${input.action}`;
  const { name, currency } = accountOnPage(ws, snap, input, operation);
  const words = overviewWords(input.language, currency);
  const text = roundText(input.language);
  const answered = withAnswers(round.body.changes, round.body.answers);
  const delivery = round.body.answers.length > 0 ? roundFiles(answered) : null;
  const page = roundPage({
    language: input.language, account: name, source_mode: snap.source_mode, window: view.facts.window, words, text, bid_text: bidText(input.language),
    price: (amount) => new Intl.NumberFormat(words.t.locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount),
    total: view.facts.total, seen: view.facts.coverage.seen, audiences: audiencesOf(answered, view.audiences.campaigns),
    answered, follow_up: view.follow_up.changes, wide: view.wide, homeless: view.homeless, delivery, gaps: gapsOf(view, text, words),
  });

  const folder = input.output_path ? resolve(input.output_path) : null;
  if (folder) mkdirSync(folder, { recursive: true });
  const save = (file_name: string, content: string | Buffer, mime_type: string) => {
    const art = ws.artifacts.writeArtifact({ subdir: 'artifacts', group_id: `${round.id}_r${round.revision}`, file_name, content, mime_type, source_mode: snap.source_mode, creator: operation, related_record_refs: [{ id: round.id, revision: round.revision }] });
    if (folder) writeFileSync(join(folder, file_name), content);
    return { path: folder ? join(folder, file_name) : art.absolute_path, artifact_id: art.artifact_id };
  };
  const saved = save('round.html', page, 'text/html');
  const files = (delivery?.files ?? []).map((f) => ({ file_name: f.file_name, holds: f.holds, rows: f.rows, path: save(f.file_name, f.content, 'text/tab-separated-values; charset=utf-16le').path }));

  const numbers = (state: AnswerState) => answered.filter((a) => a.state === state).map((a) => a.number);
  const open = numbers('open');
  const askFirst = answered.filter((a) => a.state === 'open' && a.change.ask_first).map((a) => a.number);
  // One answer about a campaign settles all its keywords and blocks, so these are not asked about one at a time.
  const onAGuess = answered.filter((a) => a.state === 'open' && a.change.purpose_open);
  const toConfirm = audiencesOf(onAGuess, view.audiences.campaigns).filter((c) => !c.confirmed);
  return okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    status: open.length > 0 ? 'needs_input' : 'completed',
    summary: `${delivery ? `${numbers('accepted').length} change(s) accepted, ${numbers('declined').length} declined, ${open.length} without an answer.` : `${open.length} suggestion(s) to answer.`} Page: ${saved.path}${files.length > 0 ? `. Files for Google Ads Editor: ${files.map((f) => f.file_name).join(', ')}` : ''}`,
    source_modes: [snap.source_mode],
    data: {
      round_ref: { id: round.id, revision: round.revision },
      page_path: saved.path,
      page_url: pathToFileURL(saved.path).href,
      answers: { accepted: numbers('accepted'), declined: numbers('declined'), open, ask_first: askFirst, ...(onAGuess.length > 0 ? { after_confirm: onAGuess.map((a) => a.number) } : {}) },
      ...(toConfirm.length > 0 ? { confirm_campaigns: toConfirm } : {}),
      files,
      by_hand: (delivery?.by_hand ?? []).map(byHand),
    },
    refs: [{ record_id: round.id, revision: round.revision }, { artifact_id: saved.artifact_id }],
    limitations: files.length > 0 ? ['The files use the column names of Google Ads Editor, but an import has not been tried. Look the first one over in Editor before posting.'] : [],
    next_actions: [
      ...(toConfirm.length > 0 ? [{ action: 'ads_round(judge, campaign_purposes)', reason: `Ask the user first whether confirm_campaigns says who these campaigns are meant to reach, and whether any of them should reach others too. Name each campaign and its people in the question. Save the answer with confirmed: true, judge again what it changes, and draw the page anew. Until then ${onAGuess.length} suggestion(s) stand on a guess and are not part of "yes to all".` }] : []),
      ...(open.length > 0 ? [{ action: 'ads_round(answer)', reason: `Show the page and ask for a yes or no by number.${askFirst.length > 0 ? ` Ask about ${askFirst.join(', ')} one at a time, with the figures: they are never part of "yes to all".` : ''}` }] : []),
      ...(files.length > 0 ? [{ action: 'import in Google Ads Editor', reason: 'The user does this. First what is in by_hand, because Google runs at most three active ads in an ad group; then they import the files, look them over and post them. The next round checks what reached the account.' }] : []),
    ],
  });
}
