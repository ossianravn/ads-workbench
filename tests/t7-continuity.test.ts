import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AppContext } from '../src/app/context.ts';
import { grantLocalPlanAuthority } from '../src/app/demoService.ts';
import type { EvaluationDraft } from '../src/contracts/outcomes.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { SYNTHETIC_CAMPAIGN_SEARCH_ID, SYNTHETIC_CUSTOMER_ID } from '../src/providers/synthetic/configFixtures.ts';
import { createDemoHarness, DEMO_SCOPE, sampleEvaluationSpec } from './helpers.ts';

test('T7: Cross-host continuity, revision conflicts, portable bundle lineage & grant exclusion, and confounder evaluation', async () => {
  const h = await createDemoHarness();
  const secondRoot = mkdtempSync(join(tmpdir(), 'ads-wb-host2-'));

  try {
    // 1. Collect snapshot, save finding, prepare/authorize/execute synthetic plan in Host 1
    const col1 = await dispatchTool(h.ctx, 'ads_collect', {
      workspace_id: h.workspaceId,
      request_id: 't7_col_1',
      scope: DEMO_SCOPE,
      windows: [{ start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' }],
      recipe_ids: ['campaign_configuration', 'campaign_daily', 'search_terms', 'recent_changes'],
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      freshness: 'live',
      question: 'T7 baseline snapshot',
    });
    const snap1Id = (col1.data as { snapshot_id: string }).snapshot_id;

    const find = await dispatchTool(h.ctx, 'ads_findings', {
      workspace_id: h.workspaceId,
      request_id: 't7_find_1',
      action: 'save',
      finding: {
        expected_revision: 0,
        scope: DEMO_SCOPE,
        source_mode: 'synthetic',
        evidence_refs: [{ snapshot_id: snap1Id }],
        body: {
          type: 'search_term_business_mismatch',
          title: 'Exclude gratis rådgivning skat',
          business_goal_id: 'goal_qualified_b2b',
          observation: 'Matched excluded term with Danish characters æøå',
          rule_results: [],
          hypotheses: [],
          recommendation: { action_type: 'change', summary: 'Exclude exact term', scope: DEMO_SCOPE, mechanism: 'Reduce waste', prerequisites: [], delivery_path: 'direct_api' },
          priority: { tier: 'now', business_relevance: 'High', plausible_effect: 'High', effort: 'low', information_value: 'High' },
          impact: {},
          confidence_reason: 'Observed in snapshot',
          status: 'open',
        },
      },
    });
    const findingId = (find.data as { id: string }).id;

    const prep = await dispatchTool(h.ctx, 'ads_changes', {
      workspace_id: h.workspaceId,
      request_id: 't7_prep_1',
      action: 'prepare',
      scope: DEMO_SCOPE,
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      snapshot_id: snap1Id,
      finding_refs: [{ id: findingId, revision: 1 }],
      operations: [{ type: 'campaign_negative_exact_add', campaign_resource: `customers/${SYNTHETIC_CUSTOMER_ID}/campaigns/${SYNTHETIC_CAMPAIGN_SEARCH_ID}`, text: 'gratis rådgivning skat', finding_ref: { id: findingId, revision: 1 }, rationale: 'Excluded demand' }],
      evaluation_spec: sampleEvaluationSpec(snap1Id),
    });
    const { plan_id: planId, revision: planRev, digest: planDigest } = prep.data as { plan_id: string; revision: number; digest: string };
    const grant = grantLocalPlanAuthority({ ctx: h.ctx, workspaceId: h.workspaceId, planId, planRevision: planRev, planDigest });
    await dispatchTool(h.ctx, 'ads_execute', {
      workspace_id: h.workspaceId,
      request_id: 't7_exec_1',
      plan_ref: { id: planId, revision: planRev },
      digest: planDigest,
      authority_ref: grant.authority_ref,
    });

    // 2. Host 2 opens the SAME workspace -> sees identical records and enforces optimistic revision concurrency
    const host2 = new AppContext({ dataDir: join(secondRoot, 'host2-data'), hostName: 'claude-code', hostSurface: 'cli' });
    try {
      const opened = await dispatchTool(host2, 'ads_workspace', { action: 'open', path: h.workspaceDir });
      assert.equal((opened.data as { workspace_id: string }).workspace_id, h.workspaceId);

      // Stale expected_revision triggers REVISION_CONFLICT
      const stale = await dispatchTool(host2, 'ads_findings', {
        workspace_id: h.workspaceId,
        request_id: 't7_stale_find',
        action: 'save',
        finding: {
          id: findingId,
          expected_revision: 0,
          scope: DEMO_SCOPE,
          source_mode: 'synthetic',
          evidence_refs: [{ snapshot_id: snap1Id }],
          body: {
            type: 'search_term_business_mismatch',
            title: 'Stale overwrite attempt',
            business_goal_id: 'goal_qualified_b2b',
            observation: 'Should conflict',
            rule_results: [],
            hypotheses: [],
            recommendation: { action_type: 'observe', summary: 'Observe', mechanism: 'None', prerequisites: [], delivery_path: 'none' },
            priority: { tier: 'later', business_relevance: 'Low', plausible_effect: 'Low', effort: 'low', information_value: 'Low' },
            impact: {},
            confidence_reason: 'Test',
            status: 'open',
          },
        },
      });
      assert.equal(stale.error?.code, 'REVISION_CONFLICT');

      // Evaluate against follow-up snapshot (which contains a concurrent CAMPAIGN_BUDGET change event)
      const col2 = await dispatchTool(host2, 'ads_collect', {
        workspace_id: h.workspaceId,
        request_id: 't7_col_2',
        scope: DEMO_SCOPE,
        windows: [{ start: '2026-11-29', end: '2026-12-10', date_basis: 'interaction' }],
        recipe_ids: ['campaign_daily', 'recent_changes'],
        profile_ref: { id: h.profileId, revision: h.profileRevision },
        freshness: 'live',
        question: 'Follow-up evaluation snapshot',
      });
      const snap2Id = (col2.data as { snapshot_id: string }).snapshot_id;

      const evalComp = await dispatchTool(host2, 'ads_evaluate', {
        workspace_id: h.workspaceId,
        request_id: 't7_eval_comp',
        action: 'compute',
        intervention_ref: { id: planId, revision: planRev },
        followup_snapshot_ids: [snap2Id],
      });
      const { draft_ref, draft } = evalComp.data as { draft_ref: { id: string; revision: number }; draft: EvaluationDraft };
      assert.ok(draft.concurrent_changes.some((c) => c.confounds_causal_attribution), 'Budget change confounds causal attribution');
      assert.deepEqual(draft.permissible_inference_classes, ['descriptive']);

      // Claiming experimental inference under a confounding change MUST be rejected
      const badOutcome = await dispatchTool(host2, 'ads_evaluate', {
        workspace_id: h.workspaceId,
        request_id: 't7_bad_out',
        action: 'save',
        draft_ref,
        outcome: {
          expected_revision: 0,
          scope: DEMO_SCOPE,
          source_mode: 'synthetic',
          evidence_refs: [{ snapshot_id: snap2Id }],
          body: {
            intervention_ref: { id: planId, revision: planRev },
            draft_id: draft.draft_id,
            goal_id: 'goal_qualified_b2b',
            expected_mechanism: 'Exclude waste',
            evaluation_spec: draft.evaluation_spec,
            baseline_snapshot_refs: draft.baseline_snapshot_refs,
            followup_snapshot_refs: draft.followup_snapshot_refs,
            control_snapshot_refs: [],
            journal_entry_refs: [],
            maturity: 'provisional',
            calculation_refs: draft.calculations.map((c) => c.calculation_id),
            concurrent_changes: ['CAMPAIGN_BUDGET changed'],
            inference_class: 'experimental',
            verdict: 'maintain',
            confidence_reason: 'Unsupported claim',
            next_action: 'None',
            lessons: [],
          },
        },
      });
      assert.equal(badOutcome.error?.code, 'INVALID_INPUT');

      // Descriptive outcome succeeds cleanly
      const goodOutcome = await dispatchTool(host2, 'ads_evaluate', {
        workspace_id: h.workspaceId,
        request_id: 't7_good_out',
        action: 'save',
        draft_ref,
        outcome: {
          expected_revision: 0,
          scope: DEMO_SCOPE,
          source_mode: 'synthetic',
          evidence_refs: [{ snapshot_id: snap2Id }],
          body: {
            intervention_ref: { id: planId, revision: planRev },
            draft_id: draft.draft_id,
            goal_id: 'goal_qualified_b2b',
            expected_mechanism: 'Exclude waste',
            evaluation_spec: draft.evaluation_spec,
            baseline_snapshot_refs: draft.baseline_snapshot_refs,
            followup_snapshot_refs: draft.followup_snapshot_refs,
            control_snapshot_refs: [],
            journal_entry_refs: [],
            maturity: 'provisional',
            calculation_refs: draft.calculations.map((c) => c.calculation_id),
            concurrent_changes: ['CAMPAIGN_BUDGET changed'],
            inference_class: 'descriptive',
            verdict: 'observe',
            confidence_reason: 'Simultaneous budget change prevents causal attribution; continue observing mature cohort.',
            next_action: 'Revisit once post-change conversion cohort matures.',
            lessons: [],
          },
        },
      });
      assert.equal(goodOutcome.status, 'completed');
    } finally {
      host2.closeAll();
    }

    // 3. Export portable workspace bundle -> import into Host 3 (isolated workspace)
    const bundleDir = join(secondRoot, 'exported-bundle');
    const exp = await dispatchTool(h.ctx, 'ads_workspace', {
      workspace_id: h.workspaceId,
      request_id: 't7_exp',
      action: 'export',
      output_path: bundleDir,
    });
    assert.equal(exp.status, 'completed');

    const host3 = new AppContext({ dataDir: join(secondRoot, 'host3-data'), hostName: 'claude-chat', hostSurface: 'isolated' });
    try {
      const ws3Open = await dispatchTool(host3, 'ads_workspace', { action: 'open', path: join(secondRoot, 'ws3') });
      const ws3Id = (ws3Open.data as { workspace_id: string }).workspace_id;

      const imp1 = await dispatchTool(host3, 'ads_workspace', {
        workspace_id: ws3Id,
        request_id: 't7_imp_1',
        action: 'import',
        bundle_path: bundleDir,
      });
      assert.equal(imp1.status, 'completed');
      const rcpt = (imp1.data as { import_receipt: { excluded_secrets_and_grants: boolean; mapped_records: Array<{ kind: string; target_record_id: string; action: string }> } }).import_receipt;
      assert.equal(rcpt.excluded_secrets_and_grants, true);

      // Re-importing identical bundle is a deduplicated no-op
      const imp2 = await dispatchTool(host3, 'ads_workspace', {
        workspace_id: ws3Id,
        request_id: 't7_imp_2',
        action: 'import',
        bundle_path: bundleDir,
      });
      const rcpt2 = (imp2.data as { import_receipt: { mapped_records: Array<{ action: string }> } }).import_receipt;
      assert.ok(rcpt2.mapped_records.every((m) => m.action === 'dedup_noop'));

      // Imported ChangeSet retains synthetic mode, has NO executable grant, and refuses execution without fresh local mapping/authority
      const impPlanRef = rcpt.mapped_records.find((m) => m.kind === 'change_set')!;
      const impPlanRec = await dispatchTool(host3, 'ads_record', { action: 'get', workspace_id: ws3Id, kind: 'change_set', id: impPlanRef.target_record_id });
      const impPlanEnv = (impPlanRec.data as { record: { source_mode: string; body: { canonical_digest: string } } }).record;
      assert.equal(impPlanEnv.source_mode, 'synthetic', 'Synthetic lineage never promoted to live via import');

      const execImported = await dispatchTool(host3, 'ads_execute', {
        workspace_id: ws3Id,
        request_id: 't7_exec_imp',
        plan_ref: { id: impPlanRef.target_record_id, revision: 1 },
        digest: impPlanEnv.body.canonical_digest,
      });
      assert.equal(execImported.error?.code, 'AUTHORIZATION_REQUIRED');

      // Tampering bundle records triggers ARTIFACT_CONFLICT
      const recPath = join(bundleDir, 'records.jsonl');
      writeFileSync(recPath, `${readFileSync(recPath, 'utf8')}\n`, 'utf8');
      const tampered = await dispatchTool(host3, 'ads_workspace', {
        workspace_id: ws3Id,
        request_id: 't7_imp_tamper',
        action: 'import',
        bundle_path: bundleDir,
      });
      assert.equal(tampered.error?.code, 'ARTIFACT_CONFLICT');
    } finally {
      host3.closeAll();
    }
  } finally {
    h.cleanup();
    rmSync(secondRoot, { recursive: true, force: true });
  }
});
