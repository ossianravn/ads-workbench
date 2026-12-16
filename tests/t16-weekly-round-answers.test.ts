import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { buildDemoProfileBody } from '../src/app/demoService.ts';
import type { AcceptedChange, RoundChange } from '../src/contracts/round.ts';
import { followUp } from '../src/domain/roundAnswers.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { createDemoHarness } from './helpers.ts';

const SCOPE = { connection_id: 'other-tool', customer_id: '1112223334' };
const PROFILE = { id: 'profile_client', revision: 1 };
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
/** Four weeks that end yesterday, and the four weeks a week later. */
const weeks = (end: number) => ({ start: day(end - 27), end: day(end), date_basis: 'interaction' as const });

type Three = [clicks: number, cost: number, conversions: number];
const figures = ([clicks, cost, conversions]: Three) => ({ 'metrics.impressions': String(clicks * 12), 'metrics.clicks': String(clicks), 'metrics.costMicros': String(cost * 1e6), 'metrics.conversions': conversions });
const NAMES: Record<string, string> = { '101': 'Årsregnskab', '102': 'Rådgivning' };
const at = (group: string) => ({ 'campaign.id': '11', 'adGroup.id': group, 'adGroup.name': NAMES[group] });
const keyword = (group: string, text: string, matchType: string, f: Three, status?: string) => ({ ...at(group), 'adGroupCriterion.keyword.text': text, 'adGroupCriterion.keyword.matchType': matchType, ...(status ? { 'adGroupCriterion.status': status } : {}), ...figures(f) });
const search = (group: string, text: string, caughtBy: [string, string], f: Three) => ({ ...at(group), 'searchTermView.searchTerm': text, 'segments.keyword.info.text': caughtBy[0], 'segments.keyword.info.matchType': caughtBy[1], ...figures(f) });
const ad = (id: string, f: Three) => ({ ...at('101'), 'adGroupAd.ad.id': id, 'adGroupAd.adStrength': 'GOOD', ...figures(f) });
const headline = (id: string, text: string, f: Three) => ({ ...at('101'), 'adGroupAd.ad.id': id, 'adGroupAdAssetView.fieldType': 'HEADLINE', 'asset.textAsset.text': text, ...figures(f) });

const WIDE: [string, string] = ['regnskab', 'PHRASE'];
const HELP: [string, string] = ['revisor hjælp', 'BROAD'];
const SEARCHES = [
  search('101', 'pris på årsregnskab?', WIDE, [14, 420, 2]),
  search('101', 'gratis regnskabsprogram', WIDE, [20, 400, 0]),
  search('102', 'regnskab kursus', HELP, [15, 350, 0]),
  search('102', 'revisor elev løn', HELP, [12, 300, 1]),
];
const ADS = [ad('1011', [300, 4000, 20]), ad('1012', [300, 4000, 18]), ad('1013', [250, 4000, 3])];
const ANSWERS: Record<string, unknown[]> = {
  overview_campaigns: [{ 'campaign.id': '11', 'campaign.name': 'Regnskab', 'campaign.advertisingChannelType': 'SEARCH', ...figures([1000, 20_000, 50]) }],
  searches_by_cost: SEARCHES,
  searches_by_conversions: [SEARCHES[0], SEARCHES[3]],
  wide_keywords: [keyword('101', ...WIDE, [200, 8000, 10]), keyword('102', ...HELP, [100, 4000, 5])],
  round_ads: ADS,
  new_ads: [],
};
const JUDGMENTS = [
  { search: 'pris på årsregnskab?', fits: true, reason: 'Skal have lavet årsregnskab' },
  { search: 'gratis regnskabsprogram', fits: false, reason: 'Vil gøre det selv' },
  { search: 'regnskab kursus', fits: false, reason: 'Vil lære det selv' },
  { search: 'revisor elev løn', fits: false, reason: 'Søger en læreplads' },
  { search: 'regnskab', fits: false, reason: 'Kan være hvad som helst' },
  { search: 'revisor hjælp', fits: true, reason: 'Søger en revisor' },
];

interface Query { query: string; import: { mapping: { recipe_id: string } } & Record<string, unknown> }
interface Answer {
  round_ref: { id: string; revision: number };
  changes: Array<RoundChange & { number: number; answer?: string }>;
  account_check?: { queries: Query[] };
  follow_up_check?: { queries: Query[] };
  ads: { to_write: Array<{ ad_group_id: string }>; ad_check?: { queries: Query[] } };
  since_last_round?: Array<{ change: string; in_the_account: boolean | null; since: { clicks: number } | null; old_ad_still_active?: string }>;
}
interface Delivered {
  page_path: string;
  answers: Record<'accepted' | 'declined' | 'open' | 'ask_first', number[]> & { after_confirm?: number[] };
  confirm_campaigns?: Array<{ campaign: string; reaches: string }>;
  files: Array<{ file_name: string; path: string; rows: number }>;
  by_hand: Array<{ kind: string; pause_ad_id?: string }>;
}

test('T16b: two new ads in one ad group, approved a week apart, are each found among the ads made since', () => {
  const approved = (text: string, answered_on: string) => ({ round_id: text, answered_on, change: { id: text, kind: 'new_ad', text, places: [{ ad_group_id: '101' }], ad: {} } }) as unknown as AcceptedChange;
  const made = (id: string, on: string) => ({ 'change_event.change_resource_name': `customers/1/adGroupAds/101~${id}`, 'change_event.change_date_time': `${on} 09:00:00` });
  const live = (...newAds: Array<ReturnType<typeof made>>) => followUp([approved('first', '2026-11-02'), approved('second', '2026-11-09')], { keywords: null, blocks: null, ads: [], newAds, adsUntil: '2026-11-15' }).map((f) => f.live);
  assert.deepEqual(live(made('1', '2026-11-03'), made('2', '2026-11-10')), [true, true]);
  assert.deepEqual(live(made('1', '2026-11-03')), [true, false]);
  assert.deepEqual(live(), [false, false]);
});

test('T16: the user answers the weekly round by number, gets files for Editor, and the next round says what became of it', async () => {
  const h = await createDemoHarness({});
  let n = 0;
  const call = (tool: string, args: Record<string, unknown>) => dispatchTool(h.ctx, tool, { workspace_id: h.workspaceId, ...(tool === 'ads_next' ? {} : { request_id: `t16_${++n}` }), ...args });
  const ok = async <T>(tool: string, args: Record<string, unknown>): Promise<T> => {
    const res = await call(tool, args);
    assert.notEqual(res.status, 'error', res.error?.message);
    return res.data as T;
  };
  const refused = async (args: Record<string, unknown>) => (await call('ads_round', args)).error?.message ?? assert.fail('It should have been refused');
  const bring = async (q: Query, rows: unknown[], more: Record<string, unknown> = {}) => {
    const source_path = join(h.rootDir, `answer_${++n}.json`);
    writeFileSync(source_path, JSON.stringify(rows), 'utf8');
    return ok<{ snapshot_id: string }>('ads_import', { ...q.import, source_path, ...more });
  };
  const start = async (window: ReturnType<typeof weeks>, rows: Record<string, unknown[]>) => {
    const { queries } = await ok<{ queries: Array<Query & { recipe_id: string }> }>('ads_collect', { scope: SCOPE, profile_ref: PROFILE, recipe_ids: Object.keys(rows), windows: [window], freshness: 'queries_only', question: 'Weekly round' });
    let snapshot: { snapshot_id?: string } = {};
    for (const q of queries) snapshot = { snapshot_id: (await bring(q, rows[q.recipe_id]!, snapshot)).snapshot_id };
    return ok<Answer>('ads_round', { action: 'start', ...snapshot, profile_ref: { id: PROFILE.id } });
  };
  const judge = (a: Answer, more: Record<string, unknown> = {}) => ok<Answer>('ads_round', { action: 'judge', round_ref: a.round_ref, ...more });
  const listed = (a: Answer) => a.changes.map((c) => `${c.number} ${c.kind} ${c.text}`);
  const rowsIn = (d: Delivered, file: string) => readFileSync(d.files.find((f) => f.file_name === file)!.path).subarray(2).toString('utf16le').trim().split('\r\n').map((r) => r.split('\t'));

  try {
    const demo = buildDemoProfileBody();
    const body = { ...demo, account: { ...demo.account!, customer_id: SCOPE.customer_id, connection_id: SCOPE.connection_id, manager_path: [SCOPE.customer_id], login_customer_id: undefined }, business_unit: { ...demo.business_unit, account_ids: [SCOPE.customer_id], campaign_ids: undefined } };
    await ok('ads_profile', { action: 'upsert', profile: { id: PROFILE.id, expected_revision: 0, scope: SCOPE, source_mode: 'imported', evidence_refs: [], body: JSON.parse(JSON.stringify(body)) } });

    const reaches = 'Virksomheder, der skal bruge en revisor';
    let first = await judge(await start(weeks(-1), ANSWERS), { judgments: JUDGMENTS, campaign_purposes: [{ campaign_ids: ['11'], reaches, confirmed: false }] });
    for (const q of first.ads.ad_check!.queries) await bring(q, q.import.mapping.recipe_id === 'ad_pages' ? [{ 'campaign.id': '11', 'adGroup.id': '101', 'landingPageView.unexpandedFinalUrl': 'https://example.dk/regnskab', 'metrics.clicks': '10' }] : [headline('1011', 'Årsregnskab til tiden', [300, 4000, 20]), headline('1013', 'Velkommen til os', [250, 4000, 3])]);
    for (const q of first.account_check!.queries) await bring(q, []);
    first = await judge(first, { new_ads: [{ ad_group_id: '101', angle: 'Prisen', reason: 'Mange spørger til prisen', headlines: ['Kend prisen på forhånd', 'Se hvad det koster', 'Book et møde'].map((text) => ({ text })), descriptions: ['Vi laver regnskabet, så du kan passe forretningen.', 'Ring og hør, hvad det koster for dig.'].map((text) => ({ text })) }] });
    assert.deepEqual(listed(first), ['1 pause_keyword regnskab', '2 pause_keyword revisor hjælp', '3 add_exact pris på årsregnskab', '4 block_exact regnskab kursus', '5 block_exact revisor elev løn', '6 new_ad Prisen', '7 block_exact gratis regnskabsprogram'], 'What is only needed if a keyword stays comes last. Signs Google refuses in a keyword are left out of it');
    assert.deepEqual(first.changes[0]!.keyword, { match_type: 'PHRASE', becomes: null, already_has: null, rest_of_search: { clicks: 800, cost: 12_000, conversions: 40, holds: 'everything else in the Search campaigns without brand' } }, 'What the rest of Search brings, to hold the keyword against');

    // The page before the answers: no block that is only needed if the keyword stays is counted.
    const page = await ok<Delivered>('ads_round', { action: 'page', round_ref: first.round_ref, language: 'da' });
    const html = readFileSync(page.page_path, 'utf8');
    assert.match(html, /6 forslag til jeres Google-annoncer/);
    assert.match(html, /En konvertering kostede 800\skr\. På de øvrige søgeannoncer kostede den 300\skr\./);
    assert.match(html, /Søgeordet gav 10 konverteringer, 20\s% af alle på søgeannoncerne/);
    assert.match(html, /Hvis I beholder “regnskab” med sætningsmatch[\s\S]*Siger I nej til nr\. 1/);
    assert.match(html, /Gav 1 konvertering\. Sig nej, hvis det var en rigtig kunde/);
    assert.doesNotMatch(html, /\.\.(?!\.)/, 'An amount ends in "kr.", and the sentence with it');
    assert.equal(/<p class="eyebrow">([^<]+)/.exec(html)![1]!.replace('&amp;', '&'), demo.account!.name, 'The client\'s name from the profile, not the account number');
    assert.doesNotMatch(html, /<script|Siden sidst/);
    assert.deepEqual([page.answers.ask_first, page.files], [[1, 2, 5], []]);

    // Nobody has said yet who the campaign is for, so the page asks that first, and "yes to all" leaves out what stands on it.
    assert.ok(html.indexOf('Er det de rigtige målgrupper?') < html.indexOf('Søgeord, der rammer for bredt') && html.includes(reaches));
    assert.deepEqual([page.answers.after_confirm, page.confirm_campaigns!.map((c) => [c.campaign, c.reaches])], [[3, 4, 5], [['Regnskab', reaches]]]);
    const early = await ok<Delivered & Answer>('ads_round', { action: 'answer', round_ref: first.round_ref, language: 'da', accept_all: true });
    assert.deepEqual(early.answers.accepted, [6]);
    first = await judge({ ...first, round_ref: early.round_ref }, { campaign_purposes: [{ campaign_ids: ['11'], reaches, confirmed: true }] });
    const agreed = await ok<Delivered>('ads_round', { action: 'page', round_ref: first.round_ref, language: 'da' });
    assert.equal(agreed.confirm_campaigns, undefined);
    assert.doesNotMatch(readFileSync(agreed.page_path, 'utf8'), /Er det de rigtige målgrupper/);

    const answer = { action: 'answer', round_ref: first.round_ref, language: 'da' };
    assert.match(await refused({ ...answer, accept: [8] }), /no number 8/);
    assert.match(await refused({ ...answer, accept: [3], decline: [{ number: 3 }] }), /both accepted and declined/);
    assert.match(await refused(answer), /Give accept, decline or accept_all/);

    // Yes to all leaves out what has to be asked about by itself. Keeping a keyword brings up the blocks it needs.
    const all = await ok<Delivered & Answer>('ads_round', { ...answer, accept_all: true });
    assert.deepEqual(all.answers, { accepted: [3, 4, 6], declined: [], open: [1, 2, 5], ask_first: [1, 2, 5] });
    const kept = await ok<Delivered & Answer>('ads_round', { ...answer, round_ref: all.round_ref, accept: [2], decline: [{ number: 1, reason: 'Det er vores vigtigste ord' }, { number: 5 }] });
    assert.deepEqual(kept.answers.open, [7]);
    const done = await ok<Delivered & Answer>('ads_round', { ...answer, round_ref: kept.round_ref, accept: [7] });
    assert.deepEqual(done.answers, { accepted: [2, 3, 4, 6, 7], declined: [1, 5], open: [], ask_first: [] });
    assert.deepEqual(rowsIn(done, '1-keywords.tsv'), [
      ['Campaign', 'Ad Group', 'Keyword', 'Criterion Type', 'Status'],
      ['Regnskab', 'Rådgivning', 'revisor hjælp', 'Phrase', 'Enabled'],
      ['Regnskab', 'Rådgivning', 'revisor hjælp', 'Broad', 'Paused'],
      ['Regnskab', 'Årsregnskab', 'pris på årsregnskab', 'Exact', 'Enabled'],
    ]);
    assert.deepEqual(rowsIn(done, '2-negative-keywords.tsv').slice(1), [['Regnskab', 'regnskab kursus', 'Negative Exact'], ['Regnskab', 'gratis regnskabsprogram', 'Negative Exact']]);
    const [columns, row] = rowsIn(done, '3-ads.tsv');
    assert.deepEqual(['Headline 1', 'Final URL', 'Status'].map((c) => row![columns!.indexOf(c)]), ['Kend prisen på forhånd', 'https://example.dk/regnskab', 'Enabled']);
    assert.deepEqual(done.by_hand.map((b) => [b.kind, b.pause_ad_id]), [['pause_ad', '1013']]);
    assert.doesNotMatch(readFileSync(done.page_path, 'utf8'), /hvis det var en rigtig kunde/, 'Every one that had to be asked about has been answered');
    assert.match(readFileSync(done.page_path, 'utf8'), /5 ændringer godkendt[\s\S]*Sæt annonce 1013 \(“Velkommen til os”\) på pause/);

    // A week later the old clicks are still in the figures, but what was answered does not come back.
    let second = await start(weeks(6), { ...ANSWERS, round_ads: [...ADS, ad('1014', [40, 500, 3])], new_ads: [{ 'changeEvent.changeResourceName': 'customers/1/adGroupAds/101~1014', 'changeEvent.changeDateTime': `${day(1)} 10:00:00` }] });
    assert.deepEqual([listed(second), second.ads.to_write], [[], []]);
    assert.equal(second.since_last_round!.filter((s) => s.in_the_account === null).length, 4, 'Not looked up yet, except the ad');
    const now: Record<string, unknown[]> = {
      keyword_results: [keyword('101', 'Pris på årsregnskab', 'EXACT', [6, 150, 2], 'ENABLED'), keyword('102', 'revisor hjælp', 'PHRASE', [30, 900, 2], 'ENABLED'), keyword('102', 'revisor hjælp', 'BROAD', [70, 2800, 3], 'PAUSED')],
      negative_configuration: [{ 'campaign.id': '11', 'campaignCriterion.resourceName': 'customers/1/campaignCriteria/11~1', 'campaignCriterion.criterionId': '1', 'campaignCriterion.negative': true, 'campaignCriterion.status': 'ENABLED', 'campaignCriterion.keyword.text': 'regnskab kursus', 'campaignCriterion.keyword.matchType': 'EXACT' }],
    };
    for (const q of second.follow_up_check!.queries) await bring(q, now[q.import.mapping.recipe_id]!);
    second = await judge(second);
    assert.equal(second.follow_up_check, undefined);
    assert.deepEqual(second.since_last_round!.map((s) => [s.change, s.in_the_account, s.since?.clicks ?? null, s.old_ad_still_active ?? null]), [
      ['revisor hjælp', true, null, null], ['pris på årsregnskab', true, 6, null], ['regnskab kursus', true, null, null], ['Prisen', true, 40, '1013'], ['gratis regnskabsprogram', false, null, null],
    ]);
    assert.deepEqual(listed(second), ['1 block_exact gratis regnskabsprogram'], 'What never reached the account is suggested again');
    const next = await ok<Delivered>('ads_round', { action: 'page', round_ref: second.round_ref, language: 'da' });
    assert.match(readFileSync(next.page_path, 'utf8'), /Siden sidst[\s\S]*4 af 5 godkendte ændringer er kommet i kontoen[\s\S]*Den gamle annonce kører stadig/);

    // The queue of what to do next reminds about the answers, and about the round when a week has passed.
    const queue = async (as_of?: string) => (await ok<{ items: Array<{ source_kind: string; status: string; source_ref: { id: string } }> }>('ads_next', { ...(as_of ? { as_of } : {}), limit: 20 })).items.filter((i) => i.source_kind === 'round').map((i) => [i.source_ref.id, i.status]);
    assert.deepEqual(await queue(), [[second.round_ref.id, 'ready']]);
    assert.deepEqual(await queue(new Date(Date.now() + 8 * 86_400_000).toISOString()), [[second.round_ref.id, 'due']]);
  } finally {
    h.cleanup();
  }
});
