import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { RuleResult } from '../src/contracts/analysis.ts';
import type { AccountProfileBody } from '../src/contracts/profile.ts';
import { buildDemoProfileBody } from '../src/app/demoService.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { SyntheticCccProvider } from '../src/providers/ccc/syntheticCcc.ts';
import { createDemoHarness } from './helpers.ts';

/** A client's account, read through another tool: the plugin itself has no connection to it. */
const SCOPE = { connection_id: 'other-tool', customer_id: '1112223334' };
const WINDOW = { start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' as const };

function clientProfile(excluded: string[]): AccountProfileBody {
  const body = buildDemoProfileBody();
  return {
    ...body,
    account: { ...body.account!, customer_id: SCOPE.customer_id, connection_id: SCOPE.connection_id, manager_path: [SCOPE.customer_id], login_customer_id: undefined },
    business_unit: { ...body.business_unit, account_ids: [SCOPE.customer_id], campaign_ids: undefined },
    offers: body.offers.map((offer) => ({ ...offer, excluded_demand: excluded })),
  };
}

test("T11: a client's own account never gets made-up keywords, and a check that could not look says so", async () => {
  const ccc = new SyntheticCccProvider();
  const h = await createDemoHarness({ syntheticCccProvider: ccc });
  let n = 0;
  const call = (tool: string, args: Record<string, unknown>) => dispatchTool(h.ctx, tool, { workspace_id: h.workspaceId, request_id: `t11_${++n}`, ...args });
  const saveProfile = (excluded: string[], expected_revision: number) =>
    call('ads_profile', { action: 'upsert', profile: { id: 'profile_client', expected_revision, scope: SCOPE, source_mode: 'imported', evidence_refs: [], body: JSON.parse(JSON.stringify(clientProfile(excluded))) } });

  try {
    // Unwanted searches are words people type. A description would match nothing and look like a clean account.
    const described = await saveProfile(['Competitor firms: Alfa, Beta Revision'], 0);
    assert.equal(described.error?.code, 'INVALID_INPUT');
    assert.match(described.error!.message, /"alfa", "beta revision"/);
    assert.equal((await saveProfile([], 0)).status, 'completed');

    const research = await call('ads_research', {
      action: 'start',
      request: { profile_id: 'profile_client', profile_revision: 1, question: 'What do people search for?', seed_topics: ['revisor'], country: 'Denmark', language: 'da', source_families: ['autocomplete'] },
    });
    assert.equal(research.status, 'needs_input');
    assert.equal(ccc.startCallCount, 0);
    assert.ok((research.data as { ways: unknown[] }).ways.length >= 2);

    let snapshot_id: string | undefined;
    const importRows = async (recipe_id: string, query: string, rows: unknown[]) => {
      const source_path = join(h.rootDir, `${recipe_id}.json`);
      writeFileSync(source_path, JSON.stringify(rows), 'utf8');
      const res = await call('ads_import', { kind: 'ads_export', source_path, scope: SCOPE, mapping: { recipe_id, currency: 'DKK' }, manifest: { query, window: WINDOW }, ...(snapshot_id ? { snapshot_id } : {}) });
      assert.notEqual(res.status, 'error', res.error?.message);
      snapshot_id = (res.data as { snapshot_id: string }).snapshot_id;
      return res.data as { absent_fields?: string[] };
    };
    const ruleAfterReview = async (revision: number, ruleId: string): Promise<RuleResult> => {
      const res = await call('ads_analyze', { snapshot_id, profile_ref: { id: 'profile_client', revision }, goal_id: 'goal_qualified_b2b', question: 'Review', mode: 'audit', rule_ids: [ruleId] });
      assert.notEqual(res.status, 'error', res.error?.message);
      return (res.data as { rule_results: RuleResult[] }).rule_results.find((r) => r.rule_id === ruleId)!;
    };

    // The answer of a tool that returns a flat table: the lists of headlines and descriptions are gone.
    await importRows('campaign_configuration', 'SELECT campaign.id FROM campaign', [{ 'campaign.id': '1', 'campaign.name': 'Search', 'campaign.status': 'ENABLED', 'campaign.advertisingChannelType': 'SEARCH' }]);
    await importRows('search_terms', 'SELECT campaign.id FROM search_term_view', [{ 'campaign.id': '1', 'segments.date': '2026-11-03', 'searchTermView.searchTerm': 'gratis revisor', 'metrics.clicks': '9', 'metrics.costMicros': '90000000', 'metrics.conversions': 0 }]);
    const ads = await importRows(
      'creative_configuration',
      'SELECT campaign.id, ad_group.id, ad_group_ad.resource_name, ad_group_ad.status, ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.ad.responsive_search_ad.headlines FROM ad_group_ad',
      [{ 'campaign.id': '1', 'adGroup.id': '2', 'adGroupAd.resourceName': 'customers/1112223334/adGroupAds/2~3', 'adGroupAd.status': 'ENABLED', 'adGroupAd.ad.id': '3', 'adGroupAd.ad.type': 'RESPONSIVE_SEARCH_AD' }]
    );
    assert.deepEqual(ads.absent_fields, ['ad_group_ad.ad.responsive_search_ad.headlines']);

    const nothingSaved = await ruleAfterReview(1, 'INT-01');
    assert.equal(nothingSaved.outcome, 'unknown', 'An empty list of unwanted searches is not a pass');
    assert.match((await ruleAfterReview(1, 'AD-01')).reason, /The text of 1 responsive search ad\(s\) was not in the data/);

    const text = (field: string, value: string) => ({ 'campaign.id': '1', 'adGroup.id': '2', 'adGroupAd.ad.id': '3', 'adGroupAdAssetView.fieldType': field, 'asset.textAsset.text': value, 'metrics.impressions': '10', 'metrics.clicks': '1', 'metrics.costMicros': '1000000', 'metrics.conversions': 0 });
    await importRows('ad_text_performance', 'SELECT campaign.id FROM ad_group_ad_asset_view', [...['A', 'B', 'C'].map((t) => text('HEADLINE', t)), ...['D', 'E'].map((t) => text('DESCRIPTION', t))]);
    const thin = await ruleAfterReview(1, 'AD-01');
    assert.equal(thin.outcome, 'fail');
    assert.match(thin.reason, /1 responsive search ad\(s\) hold only the minimum/);

    assert.equal((await saveProfile(['gratis'], 1)).status, 'completed');
    const matched = await ruleAfterReview(2, 'INT-01');
    assert.equal(matched.outcome, 'fail');
    assert.match(matched.reason, /^1 search term\(s\) match demand the business profile excludes\. Together they cost 90 DKK\./);
  } finally {
    h.cleanup();
  }
});
