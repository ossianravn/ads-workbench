import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { buildDemoProfileBody } from '../src/app/demoService.ts';
import type { NewAd, RoundChange } from '../src/contracts/round.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { createDemoHarness } from './helpers.ts';

const SCOPE = { connection_id: 'other-tool', customer_id: '1112223334' };
const WINDOW = { start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' as const };
type Four = [impressions: number, clicks: number, cost: number, conversions: number];
const figures = ([impressions, clicks, cost, conversions]: Four) => ({ 'metrics.impressions': String(impressions), 'metrics.clicks': String(clicks), 'metrics.costMicros': String(cost * 1e6), 'metrics.conversions': conversions });

/** What each ad group is there to show, and its ads. The first three digits of an ad are its ad group. */
const [CLEAR, EVEN, YOUNG, SINGLE, SMALL] = ['101', '102', '103', '104', '2'];
const ADS: Array<[ad: string, figures: Four]> = [
  ['1011', [4000, 300, 4000, 20]], ['1012', [4000, 300, 4000, 18]], ['1013', [3000, 250, 4000, 3]],
  ['1021', [3000, 200, 3000, 6]], ['1022', [3000, 200, 3000, 5]], ['1023', [200, 12, 160, 1]],
  ['1031', [3000, 200, 2000, 6]], ['1032', [3000, 200, 2000, 5]], ['1033', [100, 7, 90, 0]],
  ['1041', [2000, 400, 900, 1]],
  ...Array.from({ length: 12 }, (_, i): [string, Four] => [`2${String(i).padStart(2, '0')}1`, [400, 20, 300, 2]]),
];
const groupOf = (ad: string) => ad.slice(0, 3);
const place = (ad: string) => ({ 'campaign.id': groupOf(ad).startsWith(SMALL!) ? '12' : '11', 'adGroup.id': groupOf(ad), 'adGroup.name': `Gruppe ${groupOf(ad)}`, 'adGroupAd.ad.id': ad });
const text = (ad: string, field: string, pinned: string | null, words: string, f: Four) => ({ ...place(ad), 'adGroupAdAssetView.fieldType': field, ...(pinned ? { 'adGroupAdAssetView.pinnedField': pinned } : {}), 'asset.textAsset.text': words, ...figures(f) });
const TEXTS = [
  text('1011', 'HEADLINE', 'HEADLINE_1', 'Årsregnskab til fast pris', [2000, 160, 2000, 17]),
  text('1011', 'HEADLINE', 'HEADLINE_1', 'Din revisor i byen', [2000, 140, 2000, 3]),
  text('1012', 'HEADLINE', null, 'Få styr på årsregnskabet', [4000, 300, 4000, 18]),
  text('1012', 'HEADLINE', null, 'En revisor der svarer', [4000, 300, 4000, 18]),
  text('1012', 'HEADLINE', null, 'Book et møde i dag', [4000, 300, 4000, 18]),
  ...ADS.filter(([ad]) => ad.startsWith(SMALL!)).flatMap(([ad]) => [text(ad, 'HEADLINE', 'HEADLINE_2', 'Book et gratis møde', [200, 12, 150, 1.75]), text(ad, 'HEADLINE', 'HEADLINE_2', 'Kontakt os', [200, 8, 150, 0.25])]),
];
const search = { 'campaign.id': '11', 'adGroup.id': CLEAR, 'adGroup.name': 'Gruppe 101', 'searchTermView.searchTerm': 'pris på årsregnskab', 'segments.keyword.info.text': 'årsregnskab pris', 'segments.keyword.info.matchType': 'PHRASE', ...figures([100, 12, 300, 2]) };
const ANSWERS: Record<string, unknown[]> = {
  overview_campaigns: [['11', 'Regnskab', 22_000], ['12', 'Byer', 3600]].map(([id, name, cost]) => ({ 'campaign.id': id, 'campaign.name': name, 'campaign.advertisingChannelType': 'SEARCH', ...figures([1, 1, Number(cost), 1]) })),
  searches_by_cost: [search],
  searches_by_conversions: [search],
  wide_keywords: [],
  round_ads: ADS.map(([ad, f]) => ({ ...place(ad), 'adGroupAd.adStrength': 'GOOD', ...figures(f) })),
  new_ads: [{ 'changeEvent.changeResourceName': `customers/1/adGroupAds/${YOUNG}~1033`, 'changeEvent.changeDateTime': '2026-11-20 10:00:00' }],
};

interface ToWrite {
  ad_group_id: string;
  write: number;
  replaces: string | null;
  why: string;
  page: string | null;
  ads: Array<{ ad_id: string; verdict: string }>;
  texts: Array<{ place: string; texts: Array<{ text: string; verdict?: string }> }> | null;
  converting_searches: string[];
}
interface Answer {
  round_ref: { id: string; revision: number };
  changes: RoundChange[];
  not_checked: string[];
  ads: { waiting: Array<{ ad_group: string; why: string }>; to_write: ToWrite[]; problems: Array<{ ad_group_id: string; problem: string }>; ad_check?: { queries: Array<{ query: string; import: Record<string, unknown> }> } };
}

test('T15: the weekly round swaps the ad that does worse, waits for young ads, judges small ad groups together and checks new ads', async () => {
  const h = await createDemoHarness({});
  let n = 0;
  const ok = async (tool: string, args: Record<string, unknown>) => {
    const res = await dispatchTool(h.ctx, tool, { workspace_id: h.workspaceId, request_id: `t15_${++n}`, ...args });
    assert.notEqual(res.status, 'error', res.error?.message);
    return res;
  };
  const save = (content: unknown, extension = 'json') => {
    const path = join(h.rootDir, `answer_${++n}.${extension}`);
    writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
    return path;
  };
  /** A page of an answer the way a connector gives it and a session saves it. */
  const page = (rows: unknown[], hasMore: boolean) => save(JSON.stringify([{ type: 'text', text: JSON.stringify({ summary: 'Returned rows', preview: { meta: { hasMore }, response: { table: { columns: [{ key: 'campaign.id' }], rows } } } }) }]), 'txt');
  const round = async (args: Record<string, unknown>) => (await ok('ads_round', args)).data as unknown as Answer;
  const group = (a: Answer, id: string) => a.ads.to_write.find((g) => g.ad_group_id === id) ?? assert.fail(`${id} is not to be written`);

  try {
    const demo = buildDemoProfileBody();
    const body = { ...demo, account: { ...demo.account!, customer_id: SCOPE.customer_id, connection_id: SCOPE.connection_id, manager_path: [SCOPE.customer_id], login_customer_id: undefined }, business_unit: { ...demo.business_unit, account_ids: [SCOPE.customer_id], campaign_ids: undefined } };
    await ok('ads_profile', { action: 'upsert', profile: { id: 'profile_client', expected_revision: 0, scope: SCOPE, source_mode: 'imported', evidence_refs: [], body: JSON.parse(JSON.stringify(body)) } });
    const asked = (await ok('ads_collect', { scope: SCOPE, profile_ref: { id: 'profile_client', revision: 1 }, recipe_ids: Object.keys(ANSWERS), windows: [WINDOW], freshness: 'queries_only', question: 'Weekly round' })).data as { queries: Array<{ recipe_id: string; query: string; import: Record<string, unknown> }> };

    let snapshot_id: string | undefined;
    for (const q of asked.queries) {
      const rows = ANSWERS[q.recipe_id]!;
      // The ads come in two pages, saved by the session itself. The first alone is a cut answer, both together are whole.
      const files = q.recipe_id === 'round_ads' ? { source_path: page(rows.slice(0, 10), true), more_source_paths: [page(rows.slice(10), false)] } : { source_path: save(rows) };
      const first = q.recipe_id === 'round_ads' ? await ok('ads_import', { ...q.import, source_path: files.source_path }) : null;
      if (first) assert.equal(first.status, 'partial');
      const res = await ok('ads_import', { ...q.import, ...files, ...(snapshot_id ? { snapshot_id } : {}) });
      assert.equal(res.status, 'completed', res.summary);
      snapshot_id = (res.data as { snapshot_id: string }).snapshot_id;
    }

    const started = await round({ action: 'start', snapshot_id, profile_ref: { id: 'profile_client' } });
    // The worst ad goes as soon as the difference is clear. Nothing clear after four weeks: the one Google hardly shows goes.
    assert.deepEqual(group(started, CLEAR!).ads.map((a) => a.verdict), ['unclear', 'unclear', 'worse']);
    assert.deepEqual([CLEAR, EVEN, SINGLE].map((id) => { const g = group(started, id!); return [g.write, g.replaces, g.why]; }), [[1, '1013', 'clearly_worse'], [1, '1023', 'weakest_after_four_weeks'], [2, null, 'room_for_more']]);
    assert.deepEqual(started.ads.waiting.map((w) => [w.ad_group, w.why]), [['Gruppe 103', 'too_early']]);
    assert.match(started.not_checked.join(' '), /too little traffic to compare ads in/);

    // An answer for the whole account also settles the small ad groups, by the texts they share.
    const [texts, pages] = started.ads.ad_check!.queries;
    const whole = texts!.query.replace(/ AND ad_group\.id IN \([\d, ]+\)/, '');
    await ok('ads_import', { ...texts!.import, manifest: { query: whole, window: WINDOW }, source_path: save(TEXTS) });
    await ok('ads_import', { ...pages!.import, source_path: save([CLEAR, EVEN, SINGLE].map((id) => ({ 'campaign.id': '11', 'adGroup.id': id, 'landingPageView.unexpandedFinalUrl': `https://example.dk/${id}`, 'metrics.clicks': '10' }))) });
    const judgments = [{ words: 'årsregnskab', fits: true, reason: 'Skal have lavet årsregnskab' }];
    const read = await round({ action: 'judge', round_ref: started.round_ref, judgments });
    const clear = group(read, CLEAR!);
    assert.deepEqual(clear.texts!.find((c) => c.place === 'HEADLINE_1')!.texts.map((t) => [t.text, t.verdict]).sort(), [['Din revisor i byen', 'worse'], ['Årsregnskab til fast pris', 'better']].sort());
    assert.deepEqual([clear.page, clear.converting_searches], ['https://example.dk/101', ['pris på årsregnskab']]);
    const shared = read.changes.find((c) => c.kind === 'swap_text')!;
    assert.deepEqual([shared.text, shared.shared_text], ['Kontakt os', { field: 'HEADLINE', position: 'HEADLINE_2', ads: 12, better: 'Book et gratis møde' }]);
    assert.ok(!read.not_checked.join(' ').includes('too little traffic'));

    const ad = (ad_group_id: string, angle: string, headlines: string[], more: Partial<NewAd> = {}) => ({ ad_group_id, angle, reason: 'Bygger på den bedste overskrift', headlines: headlines.map((t) => ({ text: t })), descriptions: [{ text: 'Vi laver regnskabet, så du kan passe forretningen.' }, { text: 'Ring og hør, hvad det koster for dig.' }], ...more });
    const written = await round({
      action: 'judge', round_ref: read.round_ref,
      new_ads: [
        ad(CLEAR!, 'Prisen', ['Kend prisen på forhånd', 'Årsregnskab til fast pris', 'Se hvad det koster']),
        ad(EVEN!, 'For lang', ['Denne overskrift er alt for lang til Google', 'Kort', 'Også kort']),
        ad(SINGLE!, 'Hjælpen', ['Få hjælp til regnskabet', 'Vi svarer samme dag', 'Garanti for ro i maven']),
        ad(SINGLE!, 'Kopi', ['Få hjælp til regnskabet', 'Vi svarer samme dag', 'En helt ny overskrift']),
        ad(YOUNG!, 'Ikke spurgt', ['En', 'To', 'Tre']),
      ],
    });
    const made = written.changes.filter((c) => c.kind === 'new_ad');
    assert.deepEqual(made.map((c) => [c.text, c.ad!.replaces?.ad_id ?? null, c.ad!.final_url, c.ask_first]), [['Prisen', '1013', 'https://example.dk/101', false], ['Hjælpen', null, 'https://example.dk/104', true]], 'A claim without proof is asked about, never part of yes to all');
    assert.deepEqual(written.ads.problems.map((p) => p.ad_group_id).sort(), [EVEN, YOUNG, SINGLE].sort());
    assert.match(written.ads.problems.find((p) => p.ad_group_id === SINGLE)!.problem, /shares 2 headlines/);

    // Writing for one ad group again replaces what was written there, and leaves the others alone.
    const again = await round({ action: 'judge', round_ref: written.round_ref, new_ads: [ad(EVEN!, 'Roen', ['Slip for regnskabet', 'Mere tid til kunderne', 'Vi tager papirerne'])] });
    assert.deepEqual(again.changes.filter((c) => c.kind === 'new_ad').map((c) => [c.text, c.ad!.replaces?.ad_id ?? null]), [['Prisen', '1013'], ['Roen', '1023'], ['Hjælpen', null]]);
  } finally {
    h.cleanup();
  }
});
