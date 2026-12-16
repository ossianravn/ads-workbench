import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { ValidationFinding } from '../src/contracts/campaign.ts';
import { buildDemoProfileBody } from '../src/app/demoService.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { createDemoHarness, sampleEvaluationSpec } from './helpers.ts';

const SCOPE = { connection_id: 'other-tool', customer_id: '1112223334' };
const PAGE = 'https://example.dk/regnskab';

const keyword = (id: string, group: string, text: string, match_type: string, more = {}) => ({ entity_id: id, ad_group_entity_id: group, text, match_type, ...more });
const ad = (id: string, group: string, headlines: string[], more = {}) => ({
  entity_id: id, ad_group_entity_id: group, headlines: headlines.map((text) => ({ text })), descriptions: [{ text: 'Vi svarer samme dag.' }, { text: 'Tal med en revisor om dit regnskab.' }], final_urls: [PAGE], offer_id: 'offer_erhverv', ...more,
});
const group = (id: string, name: string, more = {}) => ({ entity_id: id, campaign_entity_id: 'camp', name, intent_summary: 'wants help with the annual accounts', offer_id: 'offer_erhverv', landing_page_url: PAGE, ...more });
const campaign = (more = {}) => ({
  entity_id: 'camp', channel_type: 'SEARCH', name: 'Search - Regnskab', goal_ids: [], budget: { type: 'average_daily', amount: { micros: '300000000', currency: 'DKK' } },
  bidding: { strategy_type: 'MAXIMIZE_CONVERSIONS' }, networks: { google_search: true, search_partners: false }, geography: { location_ids: ['2208'], location_option: 'presence' }, languages: ['da'], ...more,
});

/** One intention, one page, exact and phrase keywords, three different ads. */
const FOLLOWS = {
  campaigns: [campaign()],
  ad_groups: [group('ag', 'Årsregnskab')],
  positive_keywords: [keyword('k1', 'ag', 'årsregnskab pris', 'EXACT', { reason: 'Asks for a price' }), keyword('k2', 'ag', 'hjælp til regnskab', 'PHRASE')],
  campaign_exact_negatives: [{ entity_id: 'n1', campaign_entity_id: 'camp', text: 'regnskab skabelon', match_type: 'EXACT', rationale: 'Wants a template, not a service' }],
  rsas: [ad('a1', 'ag', ['Få lavet dit årsregnskab', 'Revisor med faste aftaler', 'Vi tager hele opgaven'], { angle: 'The offer' }), ad('a2', 'ag', ['Kunder anbefaler os', 'Erfaren revisor', 'Se hvad andre siger'], { angle: 'The proof' }), ad('a3', 'ag', ['Mangler du en revisor?', 'Er regnskabet for svært?', 'Spørg os i dag'], { angle: "The customer's question" })],
};

/** Breaks every rule once. */
const BREAKS = {
  campaigns: [campaign({ ai_max: true })],
  ad_groups: [group('ag', 'Regnskab'), group('ag2', 'Revisor')],
  positive_keywords: [keyword('k1', 'ag', 'regnskab hjælp', 'BROAD'), keyword('k2', 'ag', 'regnskab', 'PHRASE'), keyword('k3', 'ag', 'gratis revisor', 'EXACT'), keyword('k4', 'ag', 'årsregnskab pris', 'EXACT'), keyword('k5', 'ag2', 'Årsregnskab pris', 'EXACT')],
  campaign_exact_negatives: [],
  rsas: [ad('a1', 'ag', ['Få lavet dit årsregnskab', 'Revisor med faste aftaler', 'Vi tager hele opgaven']), ad('a2', 'ag', ['Få lavet dit årsregnskab', 'Revisor med faste aftaler', 'Spørg os i dag'], { final_urls: ['https://example.dk/priser'] })],
};

test('T13: a draft that breaks the Search method hears about each rule, one that follows it hears nothing, and a decision is kept with its reason', async () => {
  const h = await createDemoHarness({});
  let n = 0;
  const call = (tool: string, args: Record<string, unknown>) => dispatchTool(h.ctx, tool, { workspace_id: h.workspaceId, request_id: `t13_${++n}`, ...args });
  const save = async (id: string, entities: unknown, more = {}) => {
    const res = await call('ads_campaign', { action: 'save', spec: { id, expected_revision: 0, scope: SCOPE, source_mode: 'imported', evidence_refs: [], body: { name: 'Regnskab', profile_id: 'profile_client', profile_revision: 1, currency: 'DKK', account_timezone: 'Europe/Copenhagen', target_customer_id: SCOPE.customer_id, purpose: 'prepare', entities, evaluation_spec: sampleEvaluationSpec(null), ...more } } });
    assert.equal(res.status, 'completed', JSON.stringify(res.error));
    return { id, revision: 1 };
  };
  type Checked = { findings: ValidationFinding[]; overruled: Array<ValidationFinding & { reason: string }>; not_checked: string[]; keywords: Array<Record<string, unknown>>; account_check?: { queries: Array<{ query: string; import: Record<string, unknown> }> } };
  const check = async (spec_ref: { id: string; revision: number }): Promise<Checked> => {
    const res = await call('ads_campaign', { action: 'validate', spec_ref, validation_scope: 'complete' });
    assert.notEqual(res.status, 'error', res.error?.message);
    return res.data as Checked;
  };
  const rules = (c: Checked) => [...new Set(c.findings.filter((f) => f.layer === 'method').map((f) => f.rule_id))].sort();

  try {
    const demo = buildDemoProfileBody();
    const body = { ...demo, account: { ...demo.account!, customer_id: SCOPE.customer_id, connection_id: SCOPE.connection_id, manager_path: [SCOPE.customer_id], login_customer_id: undefined }, business_unit: { ...demo.business_unit, account_ids: [SCOPE.customer_id], campaign_ids: undefined }, offers: demo.offers.map((o) => ({ ...o, excluded_demand: ['gratis'] })) };
    assert.equal((await call('ads_profile', { action: 'upsert', profile: { id: 'profile_client', expected_revision: 0, scope: SCOPE, source_mode: 'imported', evidence_refs: [], body: JSON.parse(JSON.stringify(body)) } })).status, 'completed');

    const good = await save('camp_good', FOLLOWS);
    const before = await check(good);
    assert.deepEqual(before.findings, []);
    assert.match(before.not_checked.join(' '), /Whether the account already has these keywords/, 'Not having looked is said, not passed over');

    // The other tool gets one small query with the draft's own keywords, and its answer settles the question.
    const { query, import: args } = before.account_check!.queries[0]!;
    assert.match(query, /REGEXP_MATCH '\(\?i\)\(årsregnskab pris\|hjælp til regnskab\)'/);
    const source_path = join(h.rootDir, 'account-keywords.json');
    writeFileSync(source_path, JSON.stringify([{ 'campaign.id': '71', 'campaign.name': 'Gammel', 'adGroup.id': '72', 'adGroup.name': 'Priser', 'adGroupCriterion.keyword.text': 'Årsregnskab Pris', 'adGroupCriterion.keyword.matchType': 'EXACT' }]));
    const imported = await call('ads_import', { ...args, source_path });
    assert.equal(imported.status, 'completed', imported.summary);
    const after = await check(good);
    assert.deepEqual(rules(after), ['METHOD_ALREADY_IN_ACCOUNT']);
    assert.match(after.findings[0]!.explanation, /campaign 'Gammel', ad group 'Priser'/);
    assert.deepEqual(after.not_checked, []);

    // Moving that keyword: on in the new ad group, paused where it runs today. That is not having it twice.
    const moves = await save('camp_moves', {
      ...FOLLOWS,
      campaigns: [campaign(), campaign({ entity_id: 'old', name: 'Gammel', existing_resource_name: 'customers/1112223334/campaigns/71', intended_status: 'ENABLED' })],
      ad_groups: [...FOLLOWS.ad_groups, group('old_ag', 'Priser', { campaign_entity_id: 'old', existing_resource_name: 'customers/1112223334/adGroups/72', intended_status: 'ENABLED' })],
      positive_keywords: [...FOLLOWS.positive_keywords, keyword('k3', 'old_ag', 'årsregnskab pris', 'EXACT', { existing_resource_name: 'customers/1112223334/adGroupCriteria/72~9', intended_status: 'PAUSED' })],
    });
    assert.deepEqual(rules(await check(moves)), []);
    const moveDir = join(h.rootDir, 'moves');
    await call('ads_campaign', { action: 'export', spec_ref: moves, export_profile_id: 'google-ads-editor-tsv-utf16le-v1', output_path: moveDir });
    assert.match(readFileSync(join(moveDir, 'campaign-review.md'), 'utf8'), /## Campaign: Gammel\n\nAlready in the account\. The files leave its budget[\s\S]*Paused here: årsregnskab pris \(exact\)\./);

    const bad = await save('camp_bad', BREAKS);
    const broken = await check(bad);
    assert.deepEqual(rules(broken), ['METHOD_ADS_ALIKE', 'METHOD_AI_MAX', 'METHOD_ALREADY_IN_ACCOUNT', 'METHOD_BROAD', 'METHOD_KEYWORD_TWICE', 'METHOD_ONE_PAGE', 'METHOD_ONE_WORD_PHRASE', 'METHOD_THREE_ADS', 'METHOD_UNWANTED_SEARCH']);

    // One decision for a keyword, one for everything in the campaign. The rest still stands.
    const decided = await check(await save('camp_decided', BREAKS, { method_overrides: [{ rule_id: 'METHOD_ONE_WORD_PHRASE', entity_id: 'k2', reason: 'The client wants to see what it brings' }, { rule_id: 'METHOD_THREE_ADS', entity_id: 'camp', reason: 'Too few searches to compare' }] }));
    assert.ok(!rules(decided).includes('METHOD_ONE_WORD_PHRASE') && !rules(decided).includes('METHOD_THREE_ADS') && rules(decided).includes('METHOD_BROAD'));
    assert.deepEqual([...new Set(decided.overruled.map((f) => f.reason))].sort(), ['The client wants to see what it brings', 'Too few searches to compare']);

    // Saved research fills in searches and price. Exact keywords with too few searches to compare ads need only one.
    const research = join(h.rootDir, 'research.csv');
    writeFileSync(research, 'Keyword;Currency;Search volume;CPC\nårsregnskab pris;DKK;90;22,50');
    assert.equal((await call('ads_import', { kind: 'research', source_path: research })).status, 'completed');
    const small = await check(await save('camp_small', { ...FOLLOWS, positive_keywords: FOLLOWS.positive_keywords.slice(0, 1), rsas: FOLLOWS.rsas.slice(0, 1) }));
    assert.ok(!rules(small).includes('METHOD_THREE_ADS'));
    assert.deepEqual(small.keywords, [{ ad_group: 'Årsregnskab', keyword: 'årsregnskab pris', match_type: 'exact', monthly_searches: 90, price: '22.5 DKK', reason: 'Asks for a price' }]);

    // New campaigns arrive with AI Max off. One that already runs is named by its rows, and its own settings are left out.
    const outDir = join(h.rootDir, 'out');
    assert.equal((await call('ads_campaign', { action: 'export', spec_ref: good, export_profile_id: 'google-ads-editor-tsv-utf16le-v1', output_path: outDir })).status, 'completed');
    const file = (dir: string, name: string) => readFileSync(join(dir, name)).subarray(2).toString('utf16le').trim().split('\r\n').map((l) => l.split('\t'));
    const [headers, row] = file(outDir, '01-campaigns.tsv') as [string[], string[]];
    assert.equal(row[headers.indexOf('AI Max')], 'Disabled');
    assert.equal(file(outDir, '05-campaign-negatives.tsv')[1]![2], 'Negative Exact');
    const proposal = readFileSync(join(outDir, 'campaign-review.md'), 'utf8');
    assert.match(proposal, /\| årsregnskab pris \| exact \| 90 \| 22\.5 DKK \| Asks for a price \|/);
    assert.match(proposal, /\*\*Ad 2: The proof\*\*/);
    assert.ok(proposal.indexOf('## To decide before this goes live') < proposal.indexOf('## Campaign:'), 'What the reader must decide comes first');

    const running = await save('camp_running', { ...FOLLOWS, campaigns: [campaign({ existing_resource_name: 'customers/1112223334/campaigns/1' })] });
    const runDir = join(h.rootDir, 'running');
    const exported = await call('ads_campaign', { action: 'export', spec_ref: running, export_profile_id: 'google-ads-editor-tsv-utf16le-v1', output_path: runDir });
    assert.deepEqual((exported.data as { delivery: { files: Array<{ file_name: string }> } }).delivery.files.map((f) => f.file_name), ['03-ad-groups.tsv', '04-positive-keywords.tsv', '05-campaign-negatives.tsv', '06-responsive-search-ads.tsv']);
    assert.match(exported.limitations!.join(' '), /already in the account, so its own settings are not in the files/);
  } finally {
    h.cleanup();
  }
});
