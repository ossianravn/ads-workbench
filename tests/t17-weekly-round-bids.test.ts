import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { buildDemoProfileBody } from '../src/app/demoService.ts';
import type { RoundChange } from '../src/contracts/round.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { createDemoHarness } from './helpers.ts';

const SCOPE = { connection_id: 'other-tool', customer_id: '1112223334' };
const PROFILE = { id: 'profile_client', revision: 1 };
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const weeks = (end: number) => ({ start: day(end - 27), end: day(end), date_basis: 'interaction' as const });

type Three = [clicks: number, cost: number, conversions: number];
const figures = ([clicks, cost, conversions]: Three) => ({ 'metrics.clicks': String(clicks), 'metrics.costMicros': String(cost * 1e6), 'metrics.conversions': conversions });
const NAMES: Record<string, string> = { '101': 'Årsregnskab', '102': 'Rådgivning' };
/** A keyword in a campaign on manual bids: its bid, its figures, and the share of impressions it lost on ad rank. */
const bid = (group: string, text: string, matchType: string, maxCpc: number, f: Three, rankLost?: number) => ({
  'campaign.id': '11', 'adGroup.id': group, 'adGroup.name': NAMES[group], 'adGroupCriterion.keyword.text': text, 'adGroupCriterion.keyword.matchType': matchType,
  'adGroupCriterion.effectiveCpcBidMicros': String(maxCpc * 1e6), ...figures(f), ...(rankLost === undefined ? {} : { 'metrics.searchRankLostImpressionShare': rankLost }),
});

// Search as a whole: a conversion costs 400, and one click in twenty brings one.
const CHEAP = bid('101', 'årsregnskab pris', 'EXACT', 10, [100, 800, 4], 0.35);
const NONE = bid('102', 'revisor', 'PHRASE', 30, [50, 1000, 0]);
const UNSEEN = bid('102', 'bogholder aarhus', 'EXACT', 5, [3, 12, 0], 0.8);
const DEAR = bid('101', 'revision aps', 'EXACT', 30, [60, 1500, 3]);
const ANSWERS: Record<string, unknown[]> = {
  overview_campaigns: [{ 'campaign.id': '11', 'campaign.name': 'Regnskab', 'campaign.advertisingChannelType': 'SEARCH', ...figures([1000, 20_000, 50]) }],
  searches_by_cost: [],
  searches_by_conversions: [],
  wide_keywords: [],
  keyword_bids: [
    CHEAP, NONE, UNSEEN, DEAR,
    // The campaign bids more on phones, so a click cost more than the bid: the step is taken from the bid.
    bid('102', 'revisor pris', 'PHRASE', 20, [40, 1000, 0]),
    // Cheap conversions and lost impressions, with a bid that already stands over what a click may cost.
    bid('101', 'bogføring pris', 'EXACT', 30, [100, 800, 4], 0.35),
    // One conversion for the price of one: too little to move a bid on.
    bid('101', 'regnskabshjælp', 'EXACT', 12, [40, 400, 1], 0.4),
    // Cheap conversions, and the ad is shown nearly every time already.
    bid('101', 'revisor erhverv', 'EXACT', 15, [80, 600, 5], 0.05),
  ],
  round_ads: [],
  new_ads: [],
};

interface Query { recipe_id: string; query: string; import: Record<string, unknown> }
interface Answer {
  round_ref: { id: string; revision: number };
  changes: Array<RoundChange & { number: number }>;
  bids: { keywords_on_manual_bids: number | null; targets: Array<{ campaign: string; cost_per_conversion: number; from: string }>; without_target: string[] };
  since_last_round?: Array<{ change: string; in_the_account: boolean | null }>;
}
interface Delivered {
  round_ref: { id: string; revision: number };
  page_path: string;
  answers: { accepted: number[]; open: number[]; ask_first: number[] };
  files: Array<{ file_name: string; path: string }>;
}

test('T17: the weekly round says which bids to raise and lower on manual bids, and rests a keyword whose bid was changed', async () => {
  const h = await createDemoHarness({});
  let n = 0;
  const call = (tool: string, args: Record<string, unknown>) => dispatchTool(h.ctx, tool, { workspace_id: h.workspaceId, request_id: `t17_${++n}`, ...args });
  const ok = async <T>(tool: string, args: Record<string, unknown>): Promise<T> => {
    const res = await call(tool, args);
    assert.notEqual(res.status, 'error', res.error?.message);
    return res.data as T;
  };
  const start = async (window: ReturnType<typeof weeks>, rows: Record<string, unknown[]>) => {
    const { queries } = await ok<{ queries: Query[] }>('ads_collect', { scope: SCOPE, profile_ref: PROFILE, recipe_ids: Object.keys(rows), windows: [window], freshness: 'queries_only', question: 'Weekly round' });
    let snapshot: { snapshot_id?: string } = {};
    for (const q of queries) {
      const source_path = join(h.rootDir, `answer_${++n}.json`);
      writeFileSync(source_path, JSON.stringify(rows[q.recipe_id]), 'utf8');
      snapshot = { snapshot_id: (await ok<{ snapshot_id: string }>('ads_import', { ...q.import, source_path, ...snapshot })).snapshot_id };
    }
    return { queries, started: await call('ads_round', { action: 'start', ...snapshot, profile_ref: { id: PROFILE.id } }) };
  };
  const listed = (a: Answer) => a.changes.map((c) => `${c.number} ${c.kind} ${c.text} ${c.bid!.from} -> ${c.bid!.to} (${c.bid!.why})`);

  try {
    const demo = buildDemoProfileBody();
    const body = { ...demo, account: { ...demo.account!, customer_id: SCOPE.customer_id, connection_id: SCOPE.connection_id, manager_path: [SCOPE.customer_id], login_customer_id: undefined }, business_unit: { ...demo.business_unit, account_ids: [SCOPE.customer_id], campaign_ids: undefined } };
    await ok('ads_profile', { action: 'upsert', profile: { id: PROFILE.id, expected_revision: 0, scope: SCOPE, source_mode: 'imported', evidence_refs: [], body: JSON.parse(JSON.stringify(body)) } });

    const { queries, started } = await start(weeks(-1), ANSWERS);
    assert.notEqual(started.status, 'error', started.error?.message);
    assert.match(queries.find((q) => q.recipe_id === 'keyword_bids')!.query, /bidding_strategy_type = 'MANUAL_CPC'[\s\S]*LIMIT 100$/, 'Only keywords whose bid is the user\'s to set');
    let first = started.data as Answer;

    // Nobody has said what a conversion may cost, so each keyword is held against what one cost on Search: 400.
    assert.deepEqual(first.bids, { keywords_on_manual_bids: 8, targets: [{ campaign_id: '11', campaign: 'Regnskab', cost_per_conversion: 400, from: 'account' }], without_target: [] });
    assert.deepEqual(listed(first), [
      '1 lower_bid revision aps 30 -> 20 (dear)',
      '2 lower_bid revisor 30 -> 16 (none)',
      '3 lower_bid revisor pris 20 -> 16 (none)',
      '4 raise_bid årsregnskab pris 10 -> 12 (cheap)',
      '5 raise_bid bogholder aarhus 5 -> 6 (unseen)',
    ], 'A step of a fifth: up from the bid and never past what a click may cost at the target, down from what a click costs today');
    assert.ok(started.next_actions!.some((a) => a.action === 'ads_round(judge, bid_targets)'), 'The host is told to ask what a conversion may cost');

    const page = await ok<Delivered>('ads_round', { action: 'page', round_ref: first.round_ref, language: 'da' });
    const html = readFileSync(page.page_path, 'utf8');
    assert.match(html, /5 forslag til jeres Google-annoncer[\s\S]*Ændr buddet på 5 søgeord/);
    assert.match(html, /revisor pris[\s\S]*Det nye bud ligger 20 % under buddet i dag\./);
    assert.match(html, /Regnskab kører med manuelle bud[\s\S]*Hvor I ikke har sagt, hvad en konvertering må koste/);
    assert.match(html, /årsregnskab pris[\s\S]*En konvertering kostede 200\skr\., og målet er 400\skr\. Annoncen gik glip af 35\s% af visningerne/);
    assert.match(html, /Søgeordet kostede 1\.000\skr\. og gav ingen konvertering\.[\s\S]*Et klik kostede 20,00\skr\., og det nye bud ligger 20 % under/);
    assert.match(html, /10,00\skr\.<\/td><td[^>]*><strong>12,00\skr\./, 'The bid today beside the new one');
    assert.doesNotMatch(html, /\.\.(?!\.)|buddene i kampagner med manuelle bud/);
    assert.deepEqual(page.answers.ask_first, []);
    // The user's own word replaces the account's average, and the suggestions follow it.
    first = await ok<Answer>('ads_round', { action: 'judge', round_ref: first.round_ref, bid_targets: [{ campaign_ids: ['11'], cost_per_conversion: 500 }] });
    assert.equal(first.bids.targets[0]!.from, 'user');
    assert.deepEqual(listed(first), ['1 lower_bid revisor 30 -> 16 (none)', '2 lower_bid revisor pris 20 -> 16 (none)', '3 raise_bid årsregnskab pris 10 -> 12 (cheap)', '4 raise_bid bogholder aarhus 5 -> 6 (unseen)'], 'At 500 a conversion on "revision aps" costs what it may');

    const done = await ok<Delivered>('ads_round', { action: 'answer', round_ref: first.round_ref, language: 'da', accept_all: true });
    assert.deepEqual(done.answers.accepted, [1, 2, 3, 4]);
    assert.doesNotMatch(readFileSync(done.page_path, 'utf8'), /Hvor I ikke har sagt/);
    assert.deepEqual(readFileSync(done.files.find((f) => f.file_name === '4-bids.tsv')!.path).subarray(2).toString('utf16le').trim().split('\r\n').map((r) => r.split('\t')), [
      ['Campaign', 'Ad Group', 'Keyword', 'Criterion Type', 'Max CPC'],
      ['Regnskab', 'Rådgivning', 'revisor', 'Phrase', '16.00'],
      ['Regnskab', 'Rådgivning', 'revisor pris', 'Phrase', '16.00'],
      ['Regnskab', 'Årsregnskab', 'årsregnskab pris', 'Exact', '12.00'],
      ['Regnskab', 'Rådgivning', 'bogholder aarhus', 'Exact', '6.00'],
    ]);

    // A week later the figures are mostly the old ones. One bid was typed in, one was not, and one keyword is gone from the list.
    const later = (await start(weeks(6), { ...ANSWERS, keyword_bids: [{ ...CHEAP, 'adGroupCriterion.effectiveCpcBidMicros': String(12e6) }, NONE, DEAR] })).started.data as Answer;
    assert.deepEqual(later.since_last_round!.map((s) => [s.change, s.in_the_account]), [['revisor', false], ['revisor pris', null], ['årsregnskab pris', true], ['bogholder aarhus', null]]);
    assert.deepEqual(listed(later), ['1 lower_bid revisor 30 -> 16 (none)'], 'What never reached the account is suggested again, and the keyword with a new bid rests');
    assert.equal(later.bids.targets[0]!.cost_per_conversion, 500, 'What the user said is remembered');
  } finally {
    h.cleanup();
  }
});
