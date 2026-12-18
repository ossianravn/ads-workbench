import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { AdGroupDraft } from '../src/domain/adGroupDraft.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { createDemoHarness } from './helpers.ts';

type Kw = [text: string, searches: number | null, more?: Record<string, unknown>];
const keyword = ([text, search_volume, more]: Kw, id: number) => ({ id, keyword: text, kind: 'idea', fit: 95, fit_band: 'strong', brand: 'none', intent: 'buy', search_volume, cpc: 2.5, ...more });
const cluster = (name: string | null, keywords: Kw[]) => ({ name, main_keyword: keywords[0]![0], search_volume: keywords.reduce((sum, k) => sum + (k[1] ?? 0), 0), keywords: keywords.map(keyword), google: null });
/** The shape CCC's connector answers get_keyword_clusters in. */
const answer = (grouping: string, clusters: Array<ReturnType<typeof cluster>>, more: Record<string, unknown> = {}) => ({ keyword_clusters: { keyword_research_id: 7, status: 'completed', grouping, cluster_count: clusters.length, clusters, ...more } });

const AUDIT: Kw[] = [['revisor pris', 900], ['hvad koster en revisor', 300, { intent: 'learn' }], ['revisor pris aarhus', 40], ['revisor', 2000], ['alfa revision pris', 20, { brand: 'other', fit_band: 'possible' }]];
const PAYROLL: Kw[] = [['lønkørsel pris', 120]];
const BOOKS_A: Kw[] = [['bogføring hjælp', 200]];
const BOOKS_B: Kw[] = [['hjælp til bogføring', 190]];
const ALONE: Kw[] = [['revisor som dødsbo behandler arv skifte bobestyrer hjælp til det hele i år', 0]];
const MANY: Kw[] = Array.from({ length: 22 }, (_, i): Kw => [`årsregnskab ${i % 2 === 0 ? 'selskab' : 'forening'} nummer${i}`, 50]);

const TIGHT = answer('tight', [cluster('Revisor og pris', AUDIT), cluster(null, PAYROLL), cluster('Bogføring', BOOKS_A), cluster(null, BOOKS_B), cluster(null, ALONE), cluster('Årsregnskab', MANY)]);
const MEDIUM = answer('medium', [cluster('Revisor og løn', [...AUDIT, ...PAYROLL]), cluster('Bogføring', [...BOOKS_A, ...BOOKS_B]), cluster(null, ALONE), cluster('Årsregnskab', MANY)]);

test('T18: clusters from keyword research become a draft of ad groups that says what is left to judge', async () => {
  const h = await createDemoHarness({});
  let n = 0;
  const save = (name: string, content: unknown) => {
    const path = join(h.rootDir, name);
    writeFileSync(path, JSON.stringify(content));
    return path;
  };
  const draftFrom = (...source_paths: string[]) => dispatchTool(h.ctx, 'ads_research', { action: 'ad_groups', workspace_id: h.workspaceId, request_id: `t18_${++n}`, source_paths });

  try {
    // The answer as the connector gave it, and as a host saves it inside an envelope, read the same.
    const res = await draftFrom(save('medium.json', MEDIUM), save('tight.json', [{ type: 'text', text: JSON.stringify(TIGHT) }]));
    assert.equal(res.status, 'completed', res.error?.message);
    const draft = res.data as AdGroupDraft & { file: string; research_id: number };
    assert.deepEqual([draft.grouping, draft.wider_groupings, draft.research_id, draft.keyword_count], ['tight', ['medium'], 7, 31]);

    // An ad group needs the searches its ads need clicks; the rest is set aside, most searched first.
    assert.deepEqual(draft.ad_groups.map((g) => [g.name, g.monthly_searches]), [['Revisor og pris', 3260], ['Årsregnskab', 1100]]);
    assert.deepEqual(draft.small.map((g) => [g.name, g.suggestion]), [['Bogføring', 'together'], ['hjælp til bogføring', 'together'], ['lønkørsel pris', 'join'], [ALONE[0]![0], 'alone']]);
    assert.deepEqual(draft.small[2]!.nearby, { grouping: 'medium', name: 'Revisor og løn', monthly_searches: 3380, ad_groups: ['Revisor og pris'], small: [] });
    assert.deepEqual(draft.small[0]!.nearby!.small, ['hjælp til bogføring']);
    assert.equal(draft.small[3]!.keywords[0]!.not_a_keyword, true, 'More than ten words is not a keyword');

    // What a reader has to judge is marked on the keyword, and nothing is dropped.
    const audit = Object.fromEntries(draft.ad_groups[0]!.keywords.map((k) => [k.text, k]));
    assert.equal(audit.revisor!.one_word, true);
    assert.deepEqual(audit['revisor pris aarhus']!.covered_by, { keyword: 'revisor pris' }, 'As phrase, the shorter keyword already shows ads on it');
    assert.equal(audit['revisor pris']!.covered_by, undefined, 'One word as phrase covers nothing by the method');
    assert.deepEqual([audit['alfa revision pris']!.brand, audit['alfa revision pris']!.fit_band, audit['revisor pris']!.fit_band], ['other', 'possible', undefined]);
    assert.deepEqual(draft.ad_groups[0]!.intents, { buy: 4, learn: 1 });
    assert.deepEqual(draft.small[2]!.keywords[0]!.covered_by, undefined);

    // A large ad group comes with the words that tell its keywords apart, and the answer shows only its top.
    const many = draft.ad_groups[1] as AdGroupDraft['ad_groups'][number] & { more_keywords?: number };
    assert.deepEqual(many.split_words!.map((w) => [w.word, w.keywords]), [['forening', 11], ['selskab', 11]]);
    assert.equal(draft.ad_groups[0]!.split_words, undefined);
    assert.equal(many.keywords.length, 22);

    // Without the wider grouping a small cluster has no neighbours, and the answer says so.
    const alone = await draftFrom(save('tight-only.json', TIGHT));
    assert.ok((alone.data as AdGroupDraft).small.every((g) => g.suggestion === 'alone'));
    assert.match(alone.limitations!.join(' '), /Only the tight grouping was given/);
    // Clusters that are not finished, or not from one research, draft nothing.
    assert.match((await draftFrom(save('running.json', answer('tight', [], { status: 'running' })))).summary, /status 'running'/);
    assert.match((await draftFrom(save('a.json', TIGHT), save('b.json', answer('medium', [], { keyword_research_id: 8 })))).summary, /different keyword researches/);
    assert.equal((await draftFrom(save('twice.json', TIGHT), save('tight.json', TIGHT))).status, 'needs_input');
    assert.equal((await draftFrom(save('other.json', { keywords: [] }))).status, 'needs_input');
  } finally {
    h.cleanup();
  }
});
