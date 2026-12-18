import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { buildDemoProfileBody } from '../src/app/demoService.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { createDemoHarness } from './helpers.ts';

const SCOPE = { connection_id: 'other-tool', customer_id: '1112223334' };

/** The shape CCC's connector answers in. */
const keyword = (id: number, text: string, fit_band: string | null, more: Record<string, unknown> = {}) => ({
  id, keyword: text, kind: 'idea', fit: 80, fit_band, company_fit: null, same_page: 'section', brand: 'none', match: null, clarity: null, intent: 'buy',
  kept: false, search_volume: 90, cpc: 4.5, competition: 40, competitor_count: 1, sources: ['autocomplete', 'ranked_overlap'], saved: false, ...more,
});
const RUN = { id: 7, topic: 'revisor', country_name: 'Denmark', language_code: 'da', status: 'completed', completed_at: '2026-12-01T10:00:00Z', counts: { ideas: 3, questions: 0, entities: 0, filtered_out: 1 } };
const PAGES = [
  { organization: { id: 5 }, keywords: [keyword(1, 'revisor pris', 'strong', { search_volume: 1300 }), keyword(2, 'revisor, aarhus', 'possible', { cpc: null })], total: 3, next_cursor: 'Mg==' },
  { organization: { id: 5 }, keywords: [keyword(3, 'bliv revisor', null, { search_volume: null })], total: 3, next_cursor: null },
  { organization: { id: 5 }, keywords: [keyword(4, 'alfa revision', 'filtered_out', { brand: 'other' })], total: 1, next_cursor: null },
];

test('T12: keywords from a CCC sign-in or a file become one kind of dataset, and what is missing is said', async () => {
  const h = await createDemoHarness({});
  let n = 0;
  const call = (tool: string, args: Record<string, unknown>) => dispatchTool(h.ctx, tool, { workspace_id: h.workspaceId, request_id: `t12_${++n}`, ...args });
  const importText = (name: string, content: string | Buffer, args: Record<string, unknown> = {}) => {
    const source_path = join(h.rootDir, name);
    writeFileSync(source_path, content);
    return call('ads_import', { kind: 'research', source_path, ...args });
  };
  const keywordsIn = async (res: { data?: unknown }) => {
    const q = await dispatchTool(h.ctx, 'ads_query', {
      workspace_id: h.workspaceId, dataset_id: (res.data as { dataset_id: string }).dataset_id,
      select: ['original_text', 'fit_band', 'cpc', 'currency', 'brand_classification'], order_by: [{ field: 'monthly_search_volume', direction: 'desc' }, { field: 'original_text', direction: 'asc' }], limit: 50,
    });
    assert.notEqual(q.status, 'error', q.error?.message);
    return (q.data as { rows: Array<Record<string, unknown>> }).rows;
  };

  try {
    // The steps carry what the profile already knows and everything the connector's start call needs.
    const body = { ...buildDemoProfileBody(), keyword_research: { ccc_organization_id: 5, ccc_organization_name: 'Example Ltd', ccc_knowledge_base_document_id: 8 } };
    const profile = { ...body, account: { ...body.account!, customer_id: SCOPE.customer_id, connection_id: SCOPE.connection_id, manager_path: [SCOPE.customer_id], login_customer_id: undefined }, business_unit: { ...body.business_unit, account_ids: [SCOPE.customer_id], campaign_ids: undefined } };
    const saved = await call('ads_profile', { action: 'upsert', profile: { id: 'profile_client', expected_revision: 0, scope: SCOPE, source_mode: 'imported', evidence_refs: [], body: JSON.parse(JSON.stringify(profile)) } });
    assert.equal(saved.status, 'completed', saved.error?.message);
    const research = await call('ads_research', { action: 'start', request: { profile_id: 'profile_client', profile_revision: 1, question: 'What do people search for?', seed_topics: ['revisor'], country: 'Denmark', language: 'da', source_families: ['autocomplete', 'competitor_keywords'] } });
    const way = (research.data as { ways: Array<{ steps?: string[]; start?: unknown }> }).ways[0]!;
    assert.deepEqual(way.start, [{ organization_id: 5, topic: 'revisor', country_name: 'Denmark', language_code: 'da', autocomplete: true, questions: false, entities: false, related_searches: false, competitor_keywords: true, fit_filter: true, knowledge_base_document_id: 8 }]);
    assert.match(way.steps!.join(' '), /wait for a yes/);
    assert.match(way.steps!.at(-1)!, /get_keyword_clusters.*action "ad_groups"/, 'The steps the assistant follows lead to the ad group draft');

    // CCC's answers as they are, and the same keywords written out as a table, give the same rows.
    const header = 'id;keyword;kind;fit;fit_band;company_fit;brand;intent;search_volume;cpc;competition;sources';
    const line = (k: Record<string, unknown>) => header.split(';').map((f) => (Array.isArray(k[f]) ? k[f].join('|') : (k[f] ?? ''))).join(';');
    const all = PAGES.flatMap((p) => p.keywords);
    const asAnswered = await importText('answers.json', JSON.stringify(PAGES), { manifest: { run: RUN } });
    assert.equal(asAnswered.status, 'completed', asAnswered.error?.message);
    const rows = await keywordsIn(asAnswered);
    assert.deepEqual(rows.map((r) => r.original_text), ['revisor pris', 'alfa revision', 'revisor, aarhus', 'bliv revisor'], 'Most searched first, and no figure last');
    assert.deepEqual([rows[0]!.currency, rows[1]!.fit_band, rows[3]!.fit_band], ['USD', 'filtered_out', null]);
    assert.deepEqual(await keywordsIn(await importText('table.csv', [header, ...all.map(line)].join('\n'), { manifest: { run: RUN } })), rows);

    // Half a research is not a whole one, and keywords nobody can trace are not taken in.
    const half = await importText('half.json', JSON.stringify(PAGES.slice(0, 2)), { manifest: { run: RUN } });
    assert.equal(half.status, 'partial');
    assert.match(half.limitations!.join(' '), /1 of the research's 4 keywords are missing/);
    const broken = await importText('broken.csv', [header, ...all.map(line), '9;revisor;nær;idea;80'].join('\n'), { manifest: { run: RUN } });
    assert.equal(broken.status, 'partial');
    assert.match(broken.limitations!.join(' '), /line 6/);
    assert.equal((await importText('untraced.json', JSON.stringify(PAGES))).status, 'needs_input');

    // Keyword Planner: UTF-16, tabs, a title above the header, and ranges instead of numbers on small accounts.
    const planner = ['Keyword Stats 2026-12-01', '"1 November 2025 - 31 October 2026"', 'Keyword\tCurrency\tAvg. monthly searches\tCompetition\tCompetition (indexed value)\tTop of page bid (high range)', 'bogføring pris\tDKK\t1,900\tHigh\t71\t"38,50"', 'lønkørsel\tDKK\t1K – 10K\tLow\t12\t'].join('\n');
    const fromPlanner = await importText('planner.csv', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(planner, 'utf16le')]), { manifest: { topic: 'bogføring', country: 'Denmark', language: 'da' } });
    assert.equal(fromPlanner.status, 'completed', fromPlanner.error?.message);
    assert.deepEqual(await keywordsIn(fromPlanner), [
      { original_text: 'bogføring pris', fit_band: null, cpc: '38.5', currency: 'DKK', brand_classification: 'unknown' },
      { original_text: 'lønkørsel', fit_band: null, cpc: null, currency: 'DKK', brand_classification: 'unknown' },
    ]);
    assert.match(fromPlanner.limitations!.join(' '), /1K – 10K/);

    assert.equal((await importText('other.csv', 'Sted,Antal\nAarhus,3')).status, 'needs_input');
  } finally {
    h.cleanup();
  }
});
