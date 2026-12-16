import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { RoundChange, RoundJudgment } from '../src/contracts/round.ts';
import { buildDemoProfileBody } from '../src/app/demoService.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { createDemoHarness } from './helpers.ts';

/** A client's account, read through another tool: the plugin itself has no connection to it. */
const SCOPE = { connection_id: 'other-tool', customer_id: '1112223334' };
const WINDOW = { start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' as const };
const [YEAR, BOOKS, LOCAL] = ['21', '22', '31'];
const GROUPS: Record<string, { campaign: string; name: string }> = { [YEAR]: { campaign: '11', name: 'Årsregnskab' }, [BOOKS]: { campaign: '11', name: 'Bogføring' }, [LOCAL]: { campaign: '12', name: 'Aarhus' } };

const figures = (clicks: number, cost: number, conversions: number) => ({ 'metrics.clicks': String(clicks), 'metrics.costMicros': String(cost * 1e6), 'metrics.conversions': conversions });
const place = (group: string) => ({ 'campaign.id': GROUPS[group]!.campaign, 'adGroup.id': group, 'adGroup.name': GROUPS[group]!.name });
const search = (text: string, group: string, keyword: [string, string], ...f: [number, number, number]) => ({ ...place(group), 'searchTermView.searchTerm': text, 'segments.keyword.info.text': keyword[0], 'segments.keyword.info.matchType': keyword[1], ...figures(...f) });

const WIDE: [string, string] = ['regnskab', 'PHRASE'];
const BROAD: [string, string] = ['bogføring hjælp', 'BROAD'];
const CHEAP: [string, string] = ['årsregnskab hjælp', 'BROAD'];
const PRECISE: [string, string] = ['revisor erhverv', 'PHRASE'];
const SEARCHES = [
  search('regnskab eksempel', YEAR, WIDE, 40, 1200, 0),
  search('regnskab kursus', YEAR, WIDE, 9, 300, 1),
  search('regnskab kursus', LOCAL, PRECISE, 12, 60, 0),
  search('årsregnskab aps pris', YEAR, WIDE, 12, 480, 0),
  search('gratis regnskabsprogram', YEAR, WIDE, 8, 240, 0),
  search('ekstern bogholder pris', BOOKS, BROAD, 4, 200, 1),
  search('ekstern bogholder aarhus', BOOKS, BROAD, 3, 150, 0),
  search('find ekstern bogholder', BOOKS, BROAD, 2, 90, 0),
  search('studiejob bogholder', BOOKS, BROAD, 6, 180, 0),
  search('studiejob regnskab', BOOKS, BROAD, 5, 150, 0),
  search('studiejob økonomi', BOOKS, BROAD, 4, 120, 0),
  search('bogføring hjælp online', BOOKS, BROAD, 11, 330, 0),
  search('revisor erhverv aarhus', LOCAL, PRECISE, 1, 40, 1),
  search('noget helt andet', LOCAL, PRECISE, 1, 10, 0),
];
const ANSWERS: Record<string, unknown[]> = {
  overview_campaigns: [['11', 'Regnskab', 'SEARCH', 9000], ['12', 'Lokalt', 'SEARCH', 1000], ['13', 'Display', 'DISPLAY', 5000]].map(([id, name, type, cost]) => ({ 'campaign.id': id, 'campaign.name': name, 'campaign.advertisingChannelType': type, ...figures(100, Number(cost), 5) })),
  searches_by_cost: SEARCHES,
  searches_by_conversions: SEARCHES.filter((s) => s['metrics.conversions'] > 0),
  wide_keywords: [[YEAR, WIDE, 300, 5000, 4], [BOOKS, BROAD, 80, 4000, 2], [LOCAL, PRECISE, 9, 300, 1], [YEAR, CHEAP, 20, 100, 4]].map(([group, keyword, ...f]) => ({ ...place(group as string), 'adGroupCriterion.keyword.text': (keyword as string[])[0], 'adGroupCriterion.keyword.matchType': (keyword as string[])[1], ...figures(...(f as [number, number, number])) })),
};

type Change = RoundChange;
interface Answer {
  round_ref: { id: string; revision: number };
  coverage: Record<string, number>;
  to_judge: { rows: unknown[][]; total: number; first: number };
  keywords_to_judge: string[];
  shared_words: Array<{ words: string; searches: number }>;
  changes: Change[];
  wide_keywords: Array<{ keyword: string; advice: string; spend_on: Record<string, number> }>;
  opportunities: Array<{ keyword: string }>;
  keyword_research: Array<{ dataset_id: string; topic: string; used: boolean }>;
  account_check?: { queries: Array<{ query: string; import: Record<string, unknown> }> };
  campaigns: Array<{ campaign: string; reaches: string | null; confirmed: boolean; leads_to: string | null }>;
  campaign_check?: { queries: Array<{ query: string; import: Record<string, unknown> }> };
  judge_again?: { rows: unknown[][] };
}

test('T14: the weekly round adds, blocks and narrows by what people searched for, and only what somebody judged', async () => {
  const h = await createDemoHarness({});
  let n = 0;
  const call = (tool: string, args: Record<string, unknown>) => dispatchTool(h.ctx, tool, { workspace_id: h.workspaceId, request_id: `t14_${++n}`, ...args });
  const ok = async (tool: string, args: Record<string, unknown>) => {
    const res = await call(tool, args);
    assert.notEqual(res.status, 'error', res.error?.message);
    return res;
  };
  const save = (name: string, content: unknown) => {
    const path = join(h.rootDir, `${name}_${++n}.json`);
    writeFileSync(path, JSON.stringify(content), 'utf8');
    return path;
  };
  const round = async (args: Record<string, unknown>) => (await ok('ads_round', args)).data as unknown as Answer;
  const ids = (a: Answer) => a.changes.map((c) => c.id);
  const one = (a: Answer, id: string): Change => a.changes.find((c) => c.id === id) ?? assert.fail(`${id} is not among ${ids(a).join(', ')}`);

  try {
    const demo = buildDemoProfileBody();
    const body = { ...demo, account: { ...demo.account!, customer_id: SCOPE.customer_id, connection_id: SCOPE.connection_id, manager_path: [SCOPE.customer_id], login_customer_id: undefined }, business_unit: { ...demo.business_unit, account_ids: [SCOPE.customer_id], campaign_ids: undefined }, offers: demo.offers.map((o) => ({ ...o, excluded_demand: ['gratis'] })) };
    await ok('ads_profile', { action: 'upsert', profile: { id: 'profile_client', expected_revision: 0, scope: SCOPE, source_mode: 'imported', evidence_refs: [], body: JSON.parse(JSON.stringify(body)) } });

    // The other tool gets the round's queries, is told that their LIMIT is meant, and is sent on to the round.
    const asked = (await ok('ads_collect', { scope: SCOPE, profile_ref: { id: 'profile_client', revision: 1 }, recipe_ids: Object.keys(ANSWERS), windows: [WINDOW], freshness: 'queries_only', question: 'Weekly round' })).data as { queries: Array<{ recipe_id: string; query: string; import: Record<string, unknown> }>; steps: string[] };
    assert.match(asked.steps.join(' '), /ends in LIMIT stops there on purpose.*Call ads_round\(start\)/);
    let snapshot_id: string | undefined;
    for (const q of asked.queries) {
      const res = await ok('ads_import', { ...q.import, source_path: save(q.recipe_id, ANSWERS[q.recipe_id]), ...(snapshot_id ? { snapshot_id } : {}) });
      snapshot_id = (res.data as { snapshot_id: string }).snapshot_id;
    }
    const research = await ok('ads_import', { kind: 'research', source_path: save('ccc', [{ keywords: ['selskabsregnskab pris', 'ekstern bogholder pris', 'lave regnskab selv'].map((keyword, i) => ({ id: i + 1, keyword, kind: 'idea', fit: 80, fit_band: i === 2 ? 'possible' : 'strong', brand: 'none', intent: 'buy', search_volume: 300, cpc: 4, competition: 40, sources: [] })), total: 3, next_cursor: null }]), manifest: { run: { id: 7, topic: 'regnskab', country_name: 'Denmark', language_code: 'da', status: 'completed', completed_at: '2026-12-01T10:00:00Z', counts: { ideas: 3, questions: 0, entities: 0, filtered_out: 0 } } } });
    const dataset_id = (research.data as { dataset_id: string }).dataset_id;

    // Nothing is suggested before somebody has said what fits. The profile's unwanted searches count as said.
    const started = await round({ action: 'start', snapshot_id, profile_ref: { id: 'profile_client' } });
    assert.deepEqual(ids(started), ['block:gratis regnskabsprogram']);
    assert.equal(started.coverage.search_spend, 10_000, 'Display is not part of what Search cost');
    assert.deepEqual(started.to_judge.rows[0]!.slice(0, 2), ['regnskab kursus', 21], 'What converted comes first');
    assert.equal(started.to_judge.first, 6);
    assert.deepEqual(started.keywords_to_judge, ['regnskab', 'bogføring hjælp', 'årsregnskab hjælp'], 'Whether a wide keyword is paused or narrowed is judged on its own text');
    assert.ok(started.shared_words.some((g) => g.words === 'studiejob' && g.searches === 3));
    assert.deepEqual(started.keyword_research, [{ dataset_id, topic: 'regnskab', used: false }], 'Research is not used until it is named for this account');
    assert.deepEqual(started.opportunities, []);

    // Who a campaign is for is asked before its searches are judged. A campaign with many pages can crowd the others out of the answer.
    assert.deepEqual(started.campaigns.map((c) => [c.campaign, c.reaches, c.leads_to]), [['Regnskab', null, null], ['Lokalt', null, null]]);
    const pages = (campaign: string, paths: string[]) => paths.map((path, i) => ({ 'campaign.id': campaign, 'landingPageView.unexpandedFinalUrl': `https://www.example.dk/${path}?gclid={gclid}`, 'metrics.clicks': String(100 - i) }));
    const everyPage = started.campaign_check!.queries[0]!;
    assert.match(everyPage.query, /campaign\.id IN \(11, 12\)/);
    await ok('ads_import', { ...everyPage.import, source_path: save('pages', pages('11', Array.from({ length: 50 }, (_, i) => `ydelser/side-${i}`))) });
    const crowded = await round({ action: 'judge', round_ref: started.round_ref });
    assert.match(crowded.campaign_check!.queries[0]!.query, /campaign\.id IN \(12\)/);
    await ok('ads_import', { ...crowded.campaign_check!.queries[0]!.import, source_path: save('pages', pages('12', ['kurser/regnskab/'])) });
    const purposes = [{ campaign_ids: ['11'], reaches: 'Virksomheder, der vil have hjælp', confirmed: false }, { campaign_ids: ['12'], reaches: 'Folk, der vil på kursus', confirmed: true }];
    const described = await round({ action: 'judge', round_ref: crowded.round_ref, campaign_purposes: purposes });
    assert.deepEqual([described.campaign_check, described.campaigns.map((c) => [c.reaches, c.confirmed, c.leads_to])], [undefined, [['Virksomheder, der vil have hjælp', false, 'example.dk/ydelser/…'], ['Folk, der vil på kursus', true, 'example.dk/kurser/regnskab']]]);

    const judgments: RoundJudgment[] = [
      { words: 'regnskab', fits: false, reason: 'Vil lære det selv' },
      { search: 'regnskab kursus', fits: true, reason: 'Vil på kursus', campaign_ids: ['12'] },
      { words: 'årsregnskab', fits: true, reason: 'Skal have lavet årsregnskab' },
      { words: 'ekstern bogholder', fits: true, reason: 'Vil købe bogføring' },
      { words: 'bogføring hjælp', fits: true, reason: 'Vil købe bogføring' },
      { words: 'studiejob', fits: false, reason: 'Søger job' },
      { words: 'revisor', fits: true, reason: 'Leder efter en revisor' },
      { search: 'selskabsregnskab pris', fits: true, reason: 'Skal have lavet årsregnskab', ad_group_id: YEAR },
    ];
    const judged = await round({ action: 'judge', round_ref: described.round_ref, judgments, keyword_datasets: [dataset_id] });

    // A conversion through a wide keyword or 10 clicks earns a search its own keyword; a precise keyword has already served it.
    assert.deepEqual(one(judged, 'exact:ekstern bogholder pris').places.map((p) => [p.campaign, p.ad_group]), [['Regnskab', 'Bogføring']]);
    one(judged, 'exact:årsregnskab aps pris');
    assert.ok(!ids(judged).includes('exact:revisor erhverv aarhus'));
    assert.equal(one(judged, 'phrase:ekstern bogholder').searches.length, 3);
    assert.equal(one(judged, 'exact:selskabsregnskab pris').monthly_searches, 300);
    assert.deepEqual(judged.opportunities, [], 'A possible fit nobody has judged is not an opportunity');

    // The one-word phrase keyword is the problem, so its searches need a block only if it is kept.
    const wide = one(judged, `wide:${YEAR}:phrase:regnskab`);
    assert.deepEqual([wide.ask_first, wide.keyword, wide.figures.cost], [true, { match_type: 'PHRASE', becomes: null, already_has: null, rest_of_search: null }, 5000], 'Fewer clicks in the campaign than in the keyword: nothing to hold it against');
    assert.equal(one(judged, 'block:regnskab kursus').only_if_kept, wide.id);
    assert.equal(one(judged, 'block:regnskab kursus').ask_first, true, 'It has brought a conversion');
    // The same search is wrong in one campaign and right in the other. Only what stands on a guess about a campaign is marked.
    const seen = (id: string) => [(one(judged, id).places ?? []).map((p) => p.campaign), one(judged, id).figures.clicks, one(judged, id).purpose_open ?? false];
    assert.deepEqual([seen('block:regnskab kursus'), seen('exact:regnskab kursus')], [[[], 9, true], [['Lokalt'], 12, false]], 'A block that waits for a keyword goes where that keyword is');
    assert.deepEqual(one(judged, `wide:${BOOKS}:broad:bogføring hjælp`).keyword, { match_type: 'BROAD', becomes: 'PHRASE', already_has: null, rest_of_search: { clicks: 120, cost: 6000, conversions: 8, holds: 'everything else in the Search campaigns without brand' } });
    assert.equal(judged.wide_keywords.find((k) => k.keyword === 'årsregnskab hjælp')!.advice, 'wait', 'A broad keyword with cheaper conversions than the rest is left alone for now');
    assert.ok(!ids(judged).some((id) => id.includes('årsregnskab hjælp')));
    assert.deepEqual(judged.wide_keywords[0]!.spend_on, { fits: 480, does_not_fit: 1740, not_judged: 0, not_seen: 2780 });
    const block = one(judged, 'block_phrase:studiejob');
    assert.deepEqual([block.kind, block.figures.cost, block.only_if_kept], ['block_phrase', 450, undefined]);

    // The account is asked only about the suggestions, and for a block only in the campaigns it would be put in.
    const [plain, words] = judged.account_check!.queries;
    assert.match(plain!.query, /årsregnskab aps pris/);
    assert.match(words!.query, /campaign\.id IN \(11\).*\(\.\*studiejob\.\*\)/);
    const own = (text: string, type: string, group: string) => ({ ...place(group), 'campaign.name': 'x', 'adGroupCriterion.keyword.text': text, 'adGroupCriterion.keyword.matchType': type });
    await ok('ads_import', { ...plain!.import, source_path: save('own', [own('Årsregnskab ApS pris', 'EXACT', LOCAL), { ...own('nordisk bogholder', 'EXACT', BOOKS), 'campaign.id': '22', 'campaign.name': 'Eget navn', 'adGroup.id': '900', 'adGroup.name': 'Navnet' }]) });
    await ok('ads_import', { ...words!.import, source_path: save('own', [own('studiejob revision', 'EXACT', BOOKS)]) });
    const final = await round({ action: 'judge', round_ref: judged.round_ref, leave_out: ['phrase:ekstern bogholder'], judgments: [{ search: 'ekstern bogholder pris', fits: true, reason: 'Leder efter os', ad_group_id: '900' }] });
    assert.deepEqual(one(final, 'exact:ekstern bogholder pris').places, [{ campaign: 'Eget navn', ad_group: 'Navnet' }], 'A search can go to an ad group the round itself has no figures for');
    assert.equal(final.account_check, undefined);
    assert.ok(!ids(final).includes('exact:årsregnskab aps pris'), 'The account has it already');
    assert.ok(!ids(final).includes('phrase:ekstern bogholder'));
    assert.deepEqual(ids(final).filter((id) => id.includes('studiejob')), ['block:studiejob bogholder', 'block:studiejob regnskab', 'block:studiejob økonomi'], 'A block on the word alone would stop one of the account\'s own keywords');

    // The next round starts from what is already said.
    const next = await round({ action: 'start', snapshot_id, profile_ref: { id: 'profile_client' } });
    assert.deepEqual([next.to_judge.total, next.to_judge.first, next.keywords_to_judge], [1, 0, []]);
    assert.deepEqual(ids(next), ids(final));
    assert.deepEqual(next.campaigns, final.campaigns);
    // When the user says a campaign is for other people, its searches are judged again. The rest stands.
    const moved = await round({ action: 'judge', round_ref: next.round_ref, campaign_purposes: [{ campaign_ids: ['12'], reaches: 'Virksomheder i Aarhus', confirmed: true }] });
    assert.deepEqual(moved.judge_again!.rows.map((r) => r.slice(0, 3)), [['regnskab kursus', '12', true], ['revisor erhverv aarhus', '12', true]]);
    assert.equal(next.keyword_research[0]!.used, true);

    const short = await call('ads_round', { action: 'start', snapshot_id: 'snap_missing', profile_ref: { id: 'profile_client' } });
    assert.equal(short.error?.code, 'NOT_FOUND');
  } finally {
    h.cleanup();
  }
});
