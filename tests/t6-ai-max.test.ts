import assert from 'node:assert/strict';
import test from 'node:test';
import type { AnalysisResult } from '../src/contracts/analysis.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { SYNTHETIC_CAMPAIGN_AIMAX_ID, SYNTHETIC_CUSTOMER_ID } from '../src/providers/synthetic/configFixtures.ts';
import { createDemoHarness, DEMO_SCOPE } from './helpers.ts';

test('T6: AI Max keeps overlapping views separate, rejects unsupported segments, detects opt-outs, and validates shared experiment brand settings', async () => {
  const h = await createDemoHarness();
  try {
    // 1. Collect canonical search_terms + AI Max recipes
    const col = await dispatchTool(h.ctx, 'ads_collect', {
      workspace_id: h.workspaceId,
      request_id: 't6_col',
      scope: DEMO_SCOPE,
      windows: [{ start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' }],
      recipe_ids: [
        'campaign_configuration',
        'ad_group_keyword_configuration',
        'campaign_daily',
        'search_terms',
        'ai_max_combinations',
        'ai_max_expanded_urls',
        'ai_max_expansion_assets',
      ],
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      freshness: 'live',
      question: 'Investigate AI Max expansion and ad-group opt-outs',
    });
    assert.equal(col.status, 'completed');
    const snapshotId = (col.data as { snapshot_id: string }).snapshot_id;

    // 2. Analyze in ai_max mode -> AI-01 inspects independent sub-settings, opt-outs, expanded URLs, and keeps combination totals separate
    const ana = await dispatchTool(h.ctx, 'ads_analyze', {
      workspace_id: h.workspaceId,
      request_id: 't6_ana',
      snapshot_id: snapshotId,
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      goal_id: 'goal_qualified_b2b',
      question: 'AI Max query/headline/URL diagnosis',
      mode: 'ai_max',
    });
    const res = ana.data as AnalysisResult;
    const aiRule = res.rule_results.find((r) => r.rule_id === 'AI-01')!;
    assert.equal(aiRule.outcome, 'fail', 'Expanded /karriere URL on AI Max campaign must trigger investigation');
    assert.match(aiRule.reason, /1 ad group\(s\) opted out/i);
    assert.match(aiRule.reason, /non-additive/i);

    const searchTotals = res.calculations.find((c) => c.algorithm === 'search_campaign_delivery_totals')!;
    const aiComboTotals = res.calculations.find((c) => c.algorithm === 'ai_max_combinations_separate_totals')!;
    assert.ok(searchTotals && aiComboTotals);
    assert.equal(searchTotals.outputs.spend_major, '10500', 'Canonical campaign totals stay untouched by overlapping combination view');
    assert.equal(aiComboTotals.outputs.spend_major, '2700', 'Combination view totals remain strictly separate');

    // 3. Provider explicitly rejects unsupported direct segmentation on ai_max_search_term_ad_combination_view
    await assert.rejects(
      () =>
        h.ctx.syntheticAds.search_page({
          scope: DEMO_SCOPE,
          query: 'SELECT segments.device, metrics.clicks FROM ai_max_search_term_ad_combination_view WHERE segments.date BETWEEN \'2026-11-01\' AND \'2026-11-28\'',
          freshness: 'bypass_cache',
        }),
      (err: unknown) => (err as { workbenchError?: { code: string } })?.workbenchError?.code === 'UNSUPPORTED_CAPABILITY'
    );

    // 4. Save intra-campaign AI Max ExperimentSpec: shared brand controls recorded as shared_conditions, non-50/50 split warned
    const exp = await dispatchTool(h.ctx, 'ads_research', {
      workspace_id: h.workspaceId,
      request_id: 't6_exp',
      action: 'save_experiment',
      experiment: {
        expected_revision: 0,
        scope: DEMO_SCOPE,
        source_mode: 'synthetic',
        evidence_refs: [{ snapshot_id: snapshotId }],
        body: {
          title: 'AI Max Intra-Campaign Split Test',
          experiment_type: 'ai_max_intra_campaign',
          account_customer_id: SYNTHETIC_CUSTOMER_ID,
          campaign_ids: [SYNTHETIC_CAMPAIGN_AIMAX_ID],
          eligibility_observations: [{ check: 'campaign_type_search', state: 'eligible', evidence_refs: [{ snapshot_id: snapshotId }], note: 'Campaign is active Search' }],
          baseline_settings: { enable_ai_max: false },
          treatment_settings: { enable_ai_max: true, text_customization: true, final_url_expansion: false },
          shared_conditions: ['Brand exclusion list applies identically to both control and treatment arms'],
          assignment_unit: 'search_auction_cookie_split',
          split_percent: { control: 60, treatment: 40 },
          start_date: '2026-12-15',
          end_date: '2027-01-15',
          goal_id: 'goal_qualified_b2b',
          conversion_maturity_days: 14,
          expected_result_resource: 'experiment_arm_metrics',
          analysis_method: 'arm_level_difference_in_qualified_cpl',
          arm_level_result_required: true,
        },
      },
    });
    assert.equal(exp.status, 'completed');
    const notes = (exp.data as { validation_notes: string[] }).validation_notes;
    assert.ok(notes.some((n) => n.includes('50/50')), 'Non-50/50 intra-campaign AI Max split must be flagged');
  } finally {
    h.cleanup();
  }
});
