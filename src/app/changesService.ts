import { randomUUID } from 'node:crypto';
import type { SnapshotBody } from '../contracts/evidence.ts';
import type { ChangeSetBody } from '../contracts/execution.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsChangesInput } from '../contracts/mcpWorkflows.ts';
import { canonicalDigest, computeChangeSetDigest } from '../domain/canonical.ts';
import { normalizeNegativeExactText } from '../domain/negativeMatch.ts';
import { currentVersions, RULE_VERSIONS } from '../version.ts';
import type { AppContext } from './context.ts';
import { buildPlannedOperations } from './operationPlanner.ts';

export async function handleChanges(ctx: AppContext, input: AdsChangesInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const reqDigest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>(`ads_changes.${input.action}`, input.request_id, reqDigest);
  if (cached) return cached;

  if (input.action === 'prepare') {
    const snap = ws.records.getRevision<SnapshotBody>('snapshot', input.snapshot_id);
    if (!snap) throw new AppError({ code: 'NOT_FOUND', message: `Snapshot not found: ${input.snapshot_id}`, retryable: false, operation: 'ads_changes.prepare' });
    const { source_mode } = ctx.resolveGoogleAdsProvider(input.scope.connection_id);
    if (source_mode === 'live' && snap.source_mode === 'synthetic') {
      throw new AppError({ code: 'INVALID_INPUT', message: 'Cannot combine synthetic evidence snapshot into a live executable plan (DC-10).', retryable: false, operation: 'ads_changes.prepare' });
    }

    const built = await buildPlannedOperations({
      ctx,
      workspaceId: ws.workspaceId,
      scope: input.scope,
      snapshotId: input.snapshot_id,
      sourceMode: source_mode,
      proposals: input.operations,
    });
    const pinnedRules = { negative_matcher: RULE_VERSIONS.negative_matcher!, 'INT-02': RULE_VERSIONS['INT-02']! };
    const planId = `plan_${randomUUID().slice(0, 12)}`;
    const contentDigest = computeChangeSetDigest({
      scope: input.scope,
      plan_revision: 1,
      finding_refs: input.finding_refs,
      profile_ref: input.profile_ref,
      source_snapshot_id: input.snapshot_id,
      ordered_operations: built.operations,
      before_state_fingerprint: built.beforeStateFingerprint,
      pinned_validation_rule_versions: pinnedRules,
      evaluation_spec: input.evaluation_spec,
    });

    const body: ChangeSetBody = {
      scope: input.scope,
      finding_refs: input.finding_refs,
      profile_ref: input.profile_ref,
      source_snapshot_id: input.snapshot_id,
      versions: currentVersions(source_mode === 'synthetic' ? 'synthetic-google-ads-v26' : 'google-ads-v26'),
      ordered_operations: built.operations,
      before_state_fingerprint: built.beforeStateFingerprint,
      before_state_refs: [{ snapshot_id: input.snapshot_id }],
      pinned_validation_rule_versions: pinnedRules,
      canonical_digest: contentDigest,
      evaluation_spec: input.evaluation_spec,
    };

    const saved = ws.records.saveRevision({
      kind: 'change_set',
      id: planId,
      expected_revision: 0,
      created_by: 'service',
      scope: input.scope,
      source_mode,
      evidence_refs: [{ snapshot_id: input.snapshot_id }, ...input.finding_refs.map((f) => ({ record_id: f.id, ...(f.revision ? { revision: f.revision } : {}) }))],
      body,
      status: 'prepared',
    });

    const resp = okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      summary: `Prepared ChangeSet ${saved.envelope.id} rev ${saved.envelope.revision} (${built.operations.length} operation(s), digest ${contentDigest.slice(0, 20)}...).`,
      source_modes: [source_mode],
      data: { plan_id: saved.envelope.id, revision: saved.envelope.revision, digest: contentDigest, state: 'prepared', plan: body },
      refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
    });
    ws.jobs.saveIdempotency('ads_changes.prepare', input.request_id, reqDigest, resp);
    return resp;
  }

  if (input.action === 'revise') {
    const prev = ws.records.getRevision<ChangeSetBody>('change_set', input.plan_ref.id);
    if (!prev) throw new AppError({ code: 'NOT_FOUND', message: `ChangeSet not found: ${input.plan_ref.id}`, retryable: false, operation: 'ads_changes.revise' });
    const built = await buildPlannedOperations({
      ctx,
      workspaceId: ws.workspaceId,
      scope: prev.body.scope,
      snapshotId: prev.body.source_snapshot_id,
      sourceMode: prev.source_mode,
      proposals: input.operations,
    });
    const nextRev = prev.revision + 1;
    const contentDigest = computeChangeSetDigest({
      scope: prev.body.scope,
      plan_revision: nextRev,
      finding_refs: prev.body.finding_refs,
      profile_ref: prev.body.profile_ref,
      source_snapshot_id: prev.body.source_snapshot_id,
      ordered_operations: built.operations,
      before_state_fingerprint: built.beforeStateFingerprint,
      pinned_validation_rule_versions: prev.body.pinned_validation_rule_versions,
      evaluation_spec: input.evaluation_spec,
    });
    const nextBody: ChangeSetBody = {
      ...prev.body,
      ordered_operations: built.operations,
      before_state_fingerprint: built.beforeStateFingerprint,
      canonical_digest: contentDigest,
      evaluation_spec: input.evaluation_spec,
      revision_reason: input.reason,
    };
    const saved = ws.records.saveRevision({
      kind: 'change_set',
      id: prev.id,
      expected_revision: input.expected_revision,
      created_by: 'host',
      scope: prev.scope,
      source_mode: prev.source_mode,
      evidence_refs: prev.evidence_refs,
      body: nextBody,
      status: 'prepared',
    });
    const resp = okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      summary: `Revised ChangeSet ${saved.envelope.id} to rev ${saved.envelope.revision} (new digest ${contentDigest.slice(0, 20)}...).`,
      source_modes: [saved.envelope.source_mode],
      data: { plan_id: saved.envelope.id, revision: saved.envelope.revision, digest: contentDigest, supersedes_revision: prev.revision, plan: nextBody },
      refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
    });
    ws.jobs.saveIdempotency('ads_changes.revise', input.request_id, reqDigest, resp);
    return resp;
  }

  if (input.action === 'validate') {
    const planRec = ws.records.getRevision<ChangeSetBody>('change_set', input.plan_ref.id, input.plan_ref.revision);
    if (!planRec) throw new AppError({ code: 'NOT_FOUND', message: `ChangeSet not found: ${input.plan_ref.id}`, retryable: false, operation: 'ads_changes.validate' });
    if (planRec.body.canonical_digest !== input.digest) {
      throw new AppError({ code: 'STALE_PLAN', message: `Plan digest mismatch: expected ${planRec.body.canonical_digest}, got ${input.digest}`, retryable: false, operation: 'ads_changes.validate' });
    }
    const { provider } = ctx.resolveGoogleAdsProvider(planRec.body.scope.connection_id);
    const campIds = Array.from(new Set(planRec.body.ordered_operations.map((o) => o.target.campaign_id)));
    const fresh = await provider.read_negative_state({ scope: planRec.body.scope, campaign_ids: campIds });

    const preflightOps = planRec.body.ordered_operations.map((op) => {
      if (op.type === 'campaign_negative_exact_add') {
        const exists = fresh.negatives.some(
          (n) => n.campaign_id === op.target.campaign_id && n.match_type === 'EXACT' && normalizeNegativeExactText(n.text).normalized === op.payload.normalized_text
        );
        return { op, already_satisfied: exists, stale: false, has_unresolved_conflicts: op.unresolved_conflicts.length > 0 };
      }
      const stillPresent = fresh.negatives.some((n) => n.criterion_resource === op.target.criterion_resource);
      return { op, already_satisfied: !stillPresent, stale: false, has_unresolved_conflicts: false };
    });

    const toValidate = preflightOps.filter((p) => !p.already_satisfied && !p.stale).map((p) => ({
      operation_id: p.op.operation_id,
      type: p.op.type,
      campaign_resource: p.op.target.campaign_resource,
      text: p.op.payload.original_text,
      criterion_resource: p.op.target.criterion_resource,
    }));

    const apiVal = toValidate.length > 0
      ? await provider.validate_negative_operations({ scope: planRec.body.scope, operations: toValidate })
      : { validate_only: true, request_id: null, observed_at: new Date().toISOString(), source_mode: planRec.source_mode, results: [] };

    const anyInvalid = apiVal.results.some((r) => !r.ok) || preflightOps.some((p) => p.has_unresolved_conflicts);
    const resp = okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: anyInvalid ? 'partial' : 'completed',
      summary: `Validated ChangeSet ${planRec.id}@r${planRec.revision} (validate_only=true; zero operations applied).`,
      source_modes: [planRec.source_mode],
      data: {
        plan_id: planRec.id,
        revision: planRec.revision,
        digest: planRec.body.canonical_digest,
        valid: !anyInvalid,
        validate_only_receipt: apiVal,
        preflight: preflightOps.map((p) => ({
          operation_id: p.op.operation_id,
          already_satisfied: p.already_satisfied,
          stale: p.stale,
          unresolved_conflicts: p.op.unresolved_conflicts,
        })),
      },
      refs: [{ record_id: planRec.id, revision: planRec.revision }],
    });
    ws.jobs.saveIdempotency('ads_changes.validate', input.request_id, reqDigest, resp);
    return resp;
  }

  const planRec = ws.records.getRevision<ChangeSetBody>('change_set', input.plan_ref.id, input.plan_ref.revision);
  if (!planRec) throw new AppError({ code: 'NOT_FOUND', message: `ChangeSet not found: ${input.plan_ref.id}`, retryable: false, operation: 'ads_changes.cancel' });
  const priorExecs = ws.executions.listExecutionsForPlan(planRec.id, planRec.revision);
  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    summary: `Cancelled unsent work for ChangeSet ${planRec.id}@r${planRec.revision}. ${priorExecs.length} existing execution record(s) retain their receipts.`,
    source_modes: [planRec.source_mode],
    data: { plan_id: planRec.id, revision: planRec.revision, reason: input.reason, surviving_executions: priorExecs.map((e) => ({ execution_id: e.execution_id, state: e.state })) },
    refs: [{ record_id: planRec.id, revision: planRec.revision }],
  });
  ws.jobs.saveIdempotency('ads_changes.cancel', input.request_id, reqDigest, resp);
  return resp;
}
