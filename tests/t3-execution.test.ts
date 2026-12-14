import assert from 'node:assert/strict';
import test from 'node:test';
import { AppContext } from '../src/app/context.ts';
import { grantLocalPlanAuthority } from '../src/app/demoService.ts';
import type { ExecutionBody } from '../src/contracts/execution.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { SYNTHETIC_CAMPAIGN_PMAX_ID, SYNTHETIC_CAMPAIGN_SEARCH_ID, SYNTHETIC_CUSTOMER_ID } from '../src/providers/synthetic/configFixtures.ts';
import { SyntheticGoogleAdsProvider } from '../src/providers/synthetic/provider.ts';
import { createDemoHarness, DEMO_SCOPE, sampleEvaluationSpec } from './helpers.ts';

test('T3: Exact-negative add, pre-existing, partial failure, timeout reconciliation, lease race, and plugin-owned compensation', async () => {
  const provider = new SyntheticGoogleAdsProvider({
    faults: {
      partialFailForTerms: new Set(['ugyldig politik term']),
      timeoutAfterRemoteSuccessForTerms: new Set(['timeout efter succes']),
    },
  });
  const preExisting = provider.addPreExistingNegative(SYNTHETIC_CAMPAIGN_SEARCH_ID, 'allerede udelukket', 'EXACT');
  const h = await createDemoHarness({ syntheticAdsProvider: provider });

  try {
    const col = await dispatchTool(h.ctx, 'ads_collect', {
      workspace_id: h.workspaceId,
      request_id: 't3_col',
      scope: DEMO_SCOPE,
      windows: [{ start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' }],
      recipe_ids: ['campaign_configuration', 'search_terms', 'ad_group_keyword_configuration', 'negative_configuration', 'campaign_daily'],
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      freshness: 'live',
      question: 'T3 execution baseline',
    });
    const snapshotId = (col.data as { snapshot_id: string }).snapshot_id;
    const find = await dispatchTool(h.ctx, 'ads_findings', {
      workspace_id: h.workspaceId,
      request_id: 't3_find',
      action: 'save',
      finding: {
        expected_revision: 0,
        scope: DEMO_SCOPE,
        source_mode: 'synthetic',
        evidence_refs: [{ snapshot_id: snapshotId }],
        body: {
          type: 'search_term_business_mismatch',
          title: 'Exclude gratis rådgivning skat',
          business_goal_id: 'goal_qualified_b2b',
          observation: 'Matched excluded demand',
          rule_results: [],
          hypotheses: [],
          recommendation: { action_type: 'change', summary: 'Add exact negatives', scope: DEMO_SCOPE, mechanism: 'Block excluded demand', prerequisites: [], delivery_path: 'direct_api' },
          priority: { tier: 'now', business_relevance: 'High', plausible_effect: 'Saves exposure', effort: 'low', information_value: 'High' },
          impact: {},
          confidence_reason: 'Observed search terms',
          status: 'open',
        },
      },
    });
    const findingId = (find.data as { id: string }).id;
    const campRes = `customers/${SYNTHETIC_CUSTOMER_ID}/campaigns/${SYNTHETIC_CAMPAIGN_SEARCH_ID}`;

    // Reject non-Search PMax campaign
    const pmaxReject = await dispatchTool(h.ctx, 'ads_changes', {
      workspace_id: h.workspaceId,
      request_id: 't3_pmax',
      action: 'prepare',
      scope: DEMO_SCOPE,
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      snapshot_id: snapshotId,
      finding_refs: [{ id: findingId, revision: 1 }],
      operations: [{ type: 'campaign_negative_exact_add', campaign_resource: `customers/${SYNTHETIC_CUSTOMER_ID}/campaigns/${SYNTHETIC_CAMPAIGN_PMAX_ID}`, text: 'gratis', finding_ref: { id: findingId, revision: 1 }, rationale: 'Invalid target' }],
      evaluation_spec: sampleEvaluationSpec(snapshotId),
    });
    assert.equal(pmaxReject.error?.code, 'UNSUPPORTED_CAPABILITY');

    // Prepare batch: valid add + pre-existing + partial failure
    const prep = await dispatchTool(h.ctx, 'ads_changes', {
      workspace_id: h.workspaceId,
      request_id: 't3_prep_1',
      action: 'prepare',
      scope: DEMO_SCOPE,
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      snapshot_id: snapshotId,
      finding_refs: [{ id: findingId, revision: 1 }],
      operations: [
        { type: 'campaign_negative_exact_add', campaign_resource: campRes, text: 'gratis rådgivning skat', finding_ref: { id: findingId, revision: 1 }, rationale: 'Excluded free demand' },
        { type: 'campaign_negative_exact_add', campaign_resource: campRes, text: 'allerede udelukket', finding_ref: { id: findingId, revision: 1 }, rationale: 'Pre-existing test' },
        { type: 'campaign_negative_exact_add', campaign_resource: campRes, text: 'ugyldig politik term', finding_ref: { id: findingId, revision: 1 }, rationale: 'Partial failure test' },
      ],
      evaluation_spec: sampleEvaluationSpec(snapshotId),
    });
    assert.equal(prep.status, 'completed');
    const { plan_id: planId, revision, digest } = prep.data as { plan_id: string; revision: number; digest: string };

    // Validate_only does not mutate
    const val = await dispatchTool(h.ctx, 'ads_changes', { workspace_id: h.workspaceId, request_id: 't3_val_1', action: 'validate', plan_ref: { id: planId, revision }, digest });
    assert.equal(provider.mutateCallCount, 0, 'validate_only must never call mutate');
    assert.equal((val.data as { valid: boolean }).valid, false);

    // Execute without authority returns AUTHORIZATION_REQUIRED
    const noAuth = await dispatchTool(h.ctx, 'ads_execute', { workspace_id: h.workspaceId, request_id: 't3_exec_noauth', plan_ref: { id: planId, revision }, digest });
    assert.equal(noAuth.error?.code, 'AUTHORIZATION_REQUIRED');
    assert.equal(provider.mutateCallCount, 0);

    // Wrong digest returns STALE_PLAN
    const badDigest = await dispatchTool(h.ctx, 'ads_execute', { workspace_id: h.workspaceId, request_id: 't3_exec_stale', plan_ref: { id: planId, revision }, digest: 'sha256:wrong' });
    assert.equal(badDigest.error?.code, 'STALE_PLAN');

    // Grant local user authority and execute batch
    const grant = grantLocalPlanAuthority({ ctx: h.ctx, workspaceId: h.workspaceId, planId, planRevision: revision, planDigest: digest });
    const exec1 = await dispatchTool(h.ctx, 'ads_execute', {
      workspace_id: h.workspaceId,
      request_id: 't3_exec_1',
      plan_ref: { id: planId, revision },
      digest,
      authority_ref: grant.authority_ref,
    });
    const exBody = exec1.data as ExecutionBody;
    assert.equal(exBody.state, 'partial');
    assert.equal(exBody.counts.verified_added, 1);
    assert.equal(exBody.counts.already_satisfied, 1);
    assert.equal(exBody.counts.failed, 1);
    assert.equal(provider.mutateCallCount, 1);

    const addedReceipt = exBody.receipts.find((r) => r.state === 'verified_added')!;
    const preExistReceipt = exBody.receipts.find((r) => r.state === 'already_satisfied')!;
    assert.equal(addedReceipt.created_by_plugin, true);
    assert.equal(preExistReceipt.created_by_plugin, false);

    // Refuse removing pre-existing criterion (not plugin-created!)
    const badComp = await dispatchTool(h.ctx, 'ads_changes', {
      workspace_id: h.workspaceId,
      request_id: 't3_bad_comp',
      action: 'prepare',
      scope: DEMO_SCOPE,
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      snapshot_id: snapshotId,
      finding_refs: [{ id: findingId, revision: 1 }],
      operations: [{ type: 'campaign_negative_created_remove', criterion_resource: preExisting.criterion_resource, original_receipt_id: preExistReceipt.receipt_id, finding_ref: { id: findingId, revision: 1 }, rationale: 'Should refuse' }],
      evaluation_spec: sampleEvaluationSpec(snapshotId),
    });
    assert.equal(badComp.error?.code, 'UNSUPPORTED_CAPABILITY');

    // Deliberate compensation removes plugin-created criterion with fresh absence readback
    const compPrep = await dispatchTool(h.ctx, 'ads_changes', {
      workspace_id: h.workspaceId,
      request_id: 't3_comp_prep',
      action: 'prepare',
      scope: DEMO_SCOPE,
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      snapshot_id: snapshotId,
      finding_refs: [{ id: findingId, revision: 1 }],
      operations: [{ type: 'campaign_negative_created_remove', criterion_resource: addedReceipt.criterion_resource!, original_receipt_id: addedReceipt.receipt_id, finding_ref: { id: findingId, revision: 1 }, rationale: 'Deliberate rollback' }],
      evaluation_spec: sampleEvaluationSpec(snapshotId),
    });
    const compData = compPrep.data as { plan_id: string; revision: number; digest: string };
    const compGrant = grantLocalPlanAuthority({ ctx: h.ctx, workspaceId: h.workspaceId, planId: compData.plan_id, planRevision: compData.revision, planDigest: compData.digest });
    const compExec = await dispatchTool(h.ctx, 'ads_execute', {
      workspace_id: h.workspaceId,
      request_id: 't3_comp_exec',
      plan_ref: { id: compData.plan_id, revision: compData.revision },
      digest: compData.digest,
      authority_ref: compGrant.authority_ref,
    });
    assert.equal((compExec.data as ExecutionBody).state, 'completed');
    assert.equal((compExec.data as ExecutionBody).counts.verified_removed, 1);

    // Timeout after remote success -> needs_reconciliation -> second execute blocked -> reconcile resolves without duplicate write
    const toPrep = await dispatchTool(h.ctx, 'ads_changes', {
      workspace_id: h.workspaceId,
      request_id: 't3_to_prep',
      action: 'prepare',
      scope: DEMO_SCOPE,
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      snapshot_id: snapshotId,
      finding_refs: [{ id: findingId, revision: 1 }],
      operations: [{ type: 'campaign_negative_exact_add', campaign_resource: campRes, text: 'timeout efter succes', finding_ref: { id: findingId, revision: 1 }, rationale: 'Timeout test' }],
      evaluation_spec: sampleEvaluationSpec(snapshotId),
    });
    const toData = toPrep.data as { plan_id: string; revision: number; digest: string };
    const toGrant = grantLocalPlanAuthority({ ctx: h.ctx, workspaceId: h.workspaceId, planId: toData.plan_id, planRevision: toData.revision, planDigest: toData.digest });
    const callsBeforeTo = provider.mutateCallCount;
    const toExec = await dispatchTool(h.ctx, 'ads_execute', {
      workspace_id: h.workspaceId,
      request_id: 't3_to_exec',
      plan_ref: { id: toData.plan_id, revision: toData.revision },
      digest: toData.digest,
      authority_ref: toGrant.authority_ref,
    });
    const toBody = toExec.data as ExecutionBody;
    assert.equal(toBody.state, 'needs_reconciliation');

    const dupAttempt = await dispatchTool(h.ctx, 'ads_execute', {
      workspace_id: h.workspaceId,
      request_id: 't3_to_dup',
      plan_ref: { id: toData.plan_id, revision: toData.revision },
      digest: toData.digest,
      authority_ref: toGrant.authority_ref,
    });
    assert.equal(dupAttempt.error?.code, 'UNKNOWN_WRITE_OUTCOME', 'Must reconcile before another submission');
    assert.equal(provider.mutateCallCount, callsBeforeTo + 1, 'No duplicate mutation submitted');

    // Second host session reconciles without submitting a write, preserving creator-uncertain non-ownership
    const secondHost = new AppContext({ dataDir: h.dataDir, syntheticAdsProvider: provider });
    try {
      await dispatchTool(secondHost, 'ads_workspace', { action: 'open', path: h.workspaceDir });
      const rec = await dispatchTool(secondHost, 'ads_reconcile', { workspace_id: h.workspaceId, request_id: 't3_recon_1', execution_id: toBody.execution_id });
      const recExec = (rec.data as { execution: ExecutionBody }).execution;
      assert.equal(recExec.state, 'completed');
      assert.equal(recExec.receipts[0]!.state, 'already_satisfied');
      assert.equal(recExec.receipts[0]!.created_by_plugin, false, 'Uncertain creator must NOT gain plugin ownership');
      assert.equal(provider.mutateCallCount, callsBeforeTo + 1, 'Reconcile never submits writes');
    } finally {
      secondHost.closeAll();
    }
  } finally {
    h.cleanup();
  }
});
