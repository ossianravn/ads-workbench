import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { AnalysisResult } from '../src/contracts/analysis.ts';
import type { AccountProfileBody } from '../src/contracts/profile.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { createDemoHarness, DEMO_SCOPE } from './helpers.ts';

test('T2: Goal/lag diagnosis separates custom-goal mismatch, conversion lag, tracking change, business mismatch, and retain/observe', async () => {
  const h = await createDemoHarness();
  try {
    const col = await dispatchTool(h.ctx, 'ads_collect', {
      workspace_id: h.workspaceId,
      request_id: 't2_collect',
      scope: DEMO_SCOPE,
      windows: [{ start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' }],
      recipe_ids: [
        'campaign_configuration',
        'conversion_configuration', 'campaign_conversion_goals', 'custom_conversion_goals', 'conversion_actions',
        'conversion_lag',
        'campaign_daily',
        'search_terms',
        'ad_group_keyword_configuration',
        'negative_configuration',
        'recent_changes',
        'recommendation_subscriptions',
      ],
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      freshness: 'live',
      question: 'Why did B2B qualified lead CPA rise?',
    });
    const snapshotId = (col.data as { snapshot_id: string }).snapshot_id;

    const ana = await dispatchTool(h.ctx, 'ads_analyze', {
      workspace_id: h.workspaceId,
      request_id: 't2_analyze',
      snapshot_id: snapshotId,
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      goal_id: 'goal_qualified_b2b',
      question: 'Diagnose B2B lead CPA and query quality',
      mode: 'audit',
    });
    const result = ana.data as AnalysisResult;

    const meas01 = result.rule_results.find((r) => r.rule_id === 'MEAS-01')!;
    assert.equal(meas01.outcome, 'fail', 'Secondary PDF Download action inside custom goal must be caught');
    assert.match(meas01.reason, /PDF Brochure Download/);

    const meas02 = result.rule_results.find((r) => r.rule_id === 'MEAS-02')!;
    assert.equal(meas02.outcome, 'unknown', 'API change history cannot show conversion-action edits, so the check must not pass');

    const meas03 = result.rule_results.find((r) => r.rule_id === 'MEAS-03')!;
    assert.equal(meas03.outcome, 'fail', '62.5% >2d conversion lag marks recent window provisional');

    const mismatchFindings = result.candidate_findings.filter((f) => f.intent_classification === 'business_mismatch');
    assert.ok(mismatchFindings.some((f) => f.title.includes('gratis rådgivning skat')));
    assert.ok(!mismatchFindings.some((f) => f.title.includes('revisor erhverv københavn')), 'Relevant converting query must NOT be flagged as business mismatch');

    // Non-Search PMax campaign is inventoried, not analyzed as Search
    const pmaxInv = result.campaign_type_inventory.find((c) => c.campaign_type === 'PERFORMANCE_MAX');
    assert.equal(pmaxInv?.analysis_depth, 'inventory_only');

    // Save a retain/observe finding for relevant term with immature lag
    const calcId = result.calculations[0]!.calculation_id;
    const saved = await dispatchTool(h.ctx, 'ads_findings', {
      workspace_id: h.workspaceId,
      request_id: 't2_save_observe',
      action: 'save',
      finding: {
        expected_revision: 0,
        scope: DEMO_SCOPE,
        source_mode: 'synthetic',
        evidence_refs: [{ snapshot_id: snapshotId, calculation_id: calcId }],
        body: {
          type: 'lag_immature_relevant_query',
          title: 'Observe relevant query bogholderi til virksomhed pris pending conversion lag',
          business_goal_id: 'goal_qualified_b2b',
          observation: 'Click date 2026-11-26 is within 14-day conversion lag window; 0.5 fractional conversion recorded so far.',
          rule_results: [meas03],
          hypotheses: [{
            id: 'hyp_lag_1',
            explanation: 'Additional B2B conversions are likely still maturing.',
            supporting_refs: [{ snapshot_id: snapshotId }],
            contradicting_refs: [],
            alternatives: ['Lower closing intent on price-focused phrase match'],
            next_discriminating_observation: 'Re-check cohort after 14 days before adjusting bids or excluding.',
            inference_strength: 'plausible_mechanism',
          }],
          recommendation: {
            action_type: 'observe',
            summary: 'Retain keyword and re-evaluate after 14-day lag window.',
            scope: DEMO_SCOPE,
            mechanism: 'Avoids excluding profitable demand due to immature conversion reporting.',
            prerequisites: [],
            delivery_path: 'none',
          },
          priority: { tier: 'next', business_relevance: 'Protects valuable B2B demand', plausible_effect: 'Prevents false exclusion', effort: 'low', information_value: 'Resolves lag uncertainty' },
          impact: {},
          confidence_reason: '62.5% of observed conversions occur 7-14 days post-click.',
          status: 'open',
          intent_classification: 'relevant_underperforming',
        },
      },
    });
    assert.equal(saved.status, 'completed');

    // A choice that waits for results is saved with its date, and comes back in the queue on that date (ads-plan follow-ups)
    const later = await dispatchTool(h.ctx, 'ads_findings', {
      workspace_id: h.workspaceId,
      request_id: 't2_save_follow_up',
      action: 'save',
      finding: {
        expected_revision: 0,
        scope: DEMO_SCOPE,
        source_mode: 'synthetic',
        evidence_refs: [{ snapshot_id: snapshotId }],
        body: {
          type: 'follow_up',
          title: 'Raise the daily budget for the high season',
          business_goal_id: 'goal_qualified_b2b',
          observation: 'The budget holds today. The high season starts in February.',
          rule_results: [],
          hypotheses: [],
          recommendation: { action_type: 'observe', summary: 'Raise the budget when it runs out before the day ends and a lead costs less than the target.', mechanism: 'More of the season\'s searches are answered.', prerequisites: [], delivery_path: 'none' },
          priority: { tier: 'later', business_relevance: 'High season', plausible_effect: 'More leads at the same price', effort: 'low', information_value: 'Shows whether the budget holds the campaign back' },
          impact: {},
          confidence_reason: 'Last season\'s price per lead.',
          status: 'deferred',
          revisit: { revisit_at: '2027-02-01T00:00:00Z', condition: 'Budget lost impression share above 10% and cost per lead under target' },
        },
      },
    });
    const laterId = (later.data as { id: string }).id;
    const queued = async (as_of: string) => ((await dispatchTool(h.ctx, 'ads_next', { workspace_id: h.workspaceId, as_of, limit: 20 })).data as { items: Array<{ source_ref: { id: string }; status: string }> }).items.filter((i) => i.source_ref.id === laterId);
    assert.equal((await queued('2027-01-15T00:00:00Z')).length, 0, 'A follow-up stays out of the queue before its date');
    assert.equal((await queued('2027-02-01T08:00:00Z'))[0]?.status, 'deferred_condition_met', 'and comes back on its date');

    // Accepted exception on MEAS-01 suppresses repeat failure cleanly (OUT-11)
    const profRes = await dispatchTool(h.ctx, 'ads_profile', { action: 'get', workspace_id: h.workspaceId, profile_id: h.profileId });
    const profBody = (profRes.data as { profile: { body: AccountProfileBody; revision: number } }).profile;
    await dispatchTool(h.ctx, 'ads_profile', {
      action: 'upsert',
      workspace_id: h.workspaceId,
      request_id: 't2_add_exc',
      profile: {
        id: h.profileId,
        expected_revision: profBody.revision,
        scope: DEMO_SCOPE,
        source_mode: 'synthetic',
        evidence_refs: [],
        body: {
          ...profBody.body,
          exceptions: [{
            id: 'exc_pdf_goal',
            reason: 'Owner intentionally includes PDF Brochure Download during Q4 ramp-up',
            scoped_rule_or_goal: 'MEAS-01',
            accepted_tradeoff: 'Higher lead volume with manual sales filtering',
            revisit_at: '2027-01-15T00:00:00Z',
          }],
        },
      },
    });
    const ana2 = await dispatchTool(h.ctx, 'ads_analyze', {
      workspace_id: h.workspaceId,
      request_id: 't2_analyze_exc',
      snapshot_id: snapshotId,
      profile_ref: { id: h.profileId, revision: profBody.revision + 1 },
      goal_id: 'goal_qualified_b2b',
      question: 'Re-check with accepted exception',
      mode: 'audit',
      rule_ids: ['MEAS-01'],
    });
    const meas01After = (ana2.data as AnalysisResult).rule_results[0]!;
    assert.equal(meas01After.outcome, 'pass');
    assert.equal(meas01After.exception_id, 'exc_pdf_goal');
  } finally {
    h.cleanup();
  }
});

// A campaign on the account's goals bids on some of them only. The review once passed this and
// named every primary action in the account as counted.
test('T2b: A primary action counts only when the campaign bids on its goal', async () => {
  const h = await createDemoHarness();
  try {
    const action = (id: string, name: string, category: string, origin: string) => ({ conversionAction: { resourceName: `customers/9001002003/conversionActions/${id}`, name, category, origin, primaryForGoal: true, status: 'ENABLED' } });
    const form = action('1', 'Booking form', 'DEFAULT', 'WEBSITE');
    const directions = action('2', 'Map directions', 'GET_DIRECTIONS', 'GOOGLE_HOSTED');
    const review = async (run: string, answers: Record<string, unknown[]>) => {
      let snapshotId: string | undefined;
      for (const [recipeId, rows] of Object.entries(answers)) {
        const file = join(h.rootDir, `${run}-${recipeId}.json`);
        writeFileSync(file, JSON.stringify(rows), 'utf8');
        const imported = await dispatchTool(h.ctx, 'ads_import', { workspace_id: h.workspaceId, request_id: `${run}_${recipeId}`, kind: 'ads_export', source_path: file, scope: DEMO_SCOPE, mapping: { recipe_id: recipeId }, ...(snapshotId ? { snapshot_id: snapshotId } : {}) });
        assert.equal(imported.status, 'completed', imported.summary);
        snapshotId = (imported.data as { snapshot_id: string }).snapshot_id;
      }
      const ana = await dispatchTool(h.ctx, 'ads_analyze', { workspace_id: h.workspaceId, request_id: `${run}_analyze`, snapshot_id: snapshotId, profile_ref: { id: h.profileId, revision: h.profileRevision }, goal_id: 'goal_qualified_b2b', question: 'What does bidding count?', mode: 'audit', rule_ids: ['MEAS-01'] });
      return (ana.data as AnalysisResult).rule_results[0]!;
    };
    const config = [{ campaign: { id: '7' }, conversionGoalCampaignConfig: { goalConfigLevel: 'CUSTOMER' } }];
    const bidsOnForms = [{ campaign: { id: '7' }, campaignConversionGoal: { category: 'DEFAULT', origin: 'WEBSITE', biddable: true } }];

    const both = await review('both', { conversion_configuration: config, campaign_conversion_goals: bidsOnForms, conversion_actions: [form, directions] });
    assert.equal(both.outcome, 'pass');
    assert.match(both.reason, /counts only: Booking form\. .*not counted.*: Map directions\./);

    const none = await review('none', { conversion_configuration: config, campaign_conversion_goals: bidsOnForms, conversion_actions: [directions] });
    assert.equal(none.outcome, 'fail', 'The only primary action sits in a goal the campaign does not bid on');

    const unread = await review('unread', { conversion_configuration: config, conversion_actions: [form, directions] });
    assert.equal(unread.outcome, 'unknown', 'Without the goals the campaign bids on, the check must not pass');
    assert.deepEqual(unread.missing_prerequisites, ['campaign_conversion_goals']);
  } finally {
    h.cleanup();
  }
});
