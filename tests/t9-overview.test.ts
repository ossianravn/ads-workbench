import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SYNTHETIC_CAMPAIGN_SEARCH_ID } from '../src/providers/synthetic/configFixtures.ts';

const SERVER = join(resolve(import.meta.dirname, '..'), 'dist', 'claude', 'ads-workbench', 'runtime', 'server.mjs');
const OVERVIEW_RECIPES = ['overview_campaigns', 'overview_campaigns_before', 'overview_daily', 'overview_conversions', 'recent_changes'];

interface Overview {
  page_path: string;
  total: { cost: number; conversions: number };
  campaigns: Array<{ id: string; name: string; cost: number; verdict: string; expected: number | null }>;
}

test('T9: the packaged server draws the example as one offline page, and a campaign keeps its verdict however the overview is cut', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'ads-wb-overview-'));
  const client = new Client({ name: 't9-test-host', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER, '--data-dir', join(temp, 'data')] }));
  const call = async <T>(name: string, args: Record<string, unknown>): Promise<{ status: string; workspace_id: string; data: T }> => {
    const env = (await client.callTool({ name, arguments: args })).structuredContent as { status: string; workspace_id: string; data: T; error?: unknown };
    assert.notEqual(env.status, 'error', `${name}: ${JSON.stringify(env.error)}`);
    return env;
  };

  try {
    const workspace_id = (await call('ads_workspace', { action: 'open', path: join(temp, 'ws') })).workspace_id;
    const seed = await call<{ suggested_collect: Record<string, unknown> & { scope: Record<string, unknown> } }>('ads_workspace', { action: 'seed_demo', workspace_id });
    const overviewOf = async (id: string, campaign_ids?: string[]): Promise<Overview> => {
      const collect = seed.data.suggested_collect;
      const scope = campaign_ids ? { ...collect.scope, campaign_ids } : collect.scope;
      const snap = await call<{ snapshot_id: string }>('ads_collect', { ...collect, scope, workspace_id, request_id: `collect_${id}`, question: 'Overview', recipe_ids: OVERVIEW_RECIPES });
      const made = await call<Overview>('ads_overview', { workspace_id, request_id: `overview_${id}`, snapshot_id: snap.data.snapshot_id, language: 'da' });
      assert.equal(made.status, 'completed');
      return made.data;
    };

    const all = await overviewOf('all');
    const page = readFileSync(all.page_path, 'utf8');
    assert.ok((page.match(/<svg/g) ?? []).length >= 4, 'The charts are drawn into the page');
    assert.ok(!/<script|<link|src=|@import|url\(/i.test(page), 'The page loads nothing and runs nothing');
    assert.ok(page.includes('Erhvervsrådgivning'), 'Danish campaign names survive the chart syntax');
    assert.equal(all.campaigns.length, 7);
    assert.equal(all.total.cost, 45300, 'The example account spent DKK 45,300');
    const judged = (name: string) => all.campaigns.filter((c) => c.name.includes(name)).map((c) => [c.verdict, c.expected === null]);
    assert.deepEqual(judged('Demand Gen'), [['dearer', false]], 'No conversions is dear, whichever other campaign is left out');
    assert.deepEqual(judged('Bogholderi'), [['unclear', true]], 'It looks cheap only because one other campaign brought nothing');

    const one = await overviewOf('one', [SYNTHETIC_CAMPAIGN_SEARCH_ID]);
    assert.equal(one.campaigns.length, 1);
    const whole = all.campaigns.find((c) => c.id === SYNTHETIC_CAMPAIGN_SEARCH_ID)!;
    assert.deepEqual({ verdict: one.campaigns[0]!.verdict, expected: one.campaigns[0]!.expected }, { verdict: whole.verdict, expected: whole.expected });
  } finally {
    await client.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
