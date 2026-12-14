import type { ChangeSetBody, ChangeSetState, ExecutionBody, ExecutionReceipt } from '../contracts/execution.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsReconcileInput } from '../contracts/mcpWorkflows.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { normalizeNegativeExactText } from '../domain/negativeMatch.ts';
import type { AppContext } from './context.ts';

export function computeCountsAndState(receipts: ExecutionReceipt[]): { counts: ExecutionBody['counts']; state: ChangeSetState } {
  const counts: ExecutionBody['counts'] = {
    selected: receipts.length,
    submitted: receipts.filter((r) => r.submitted_at !== null).length,
    verified_added: receipts.filter((r) => r.state === 'verified_added').length,
    already_satisfied: receipts.filter((r) => r.state === 'already_satisfied').length,
    verified_removed: receipts.filter((r) => r.state === 'verified_removed').length,
    failed: receipts.filter((r) => r.state === 'failed').length,
    stale: receipts.filter((r) => r.state === 'stale').length,
    cancelled: receipts.filter((r) => r.state === 'cancelled').length,
    unresolved: receipts.filter((r) => r.state === 'unknown' || r.state === 'unresolved' || r.state === 'applied_unverified').length,
  };

  const satisfiedCount = counts.verified_added + counts.verified_removed + counts.already_satisfied;
  let state: ChangeSetState;
  if (counts.unresolved > 0) state = 'needs_reconciliation';
  else if (satisfiedCount === counts.selected && counts.selected > 0) state = 'completed';
  else if (satisfiedCount > 0) state = 'partial';
  else if (counts.cancelled === counts.selected && counts.selected > 0) state = 'cancelled';
  else state = 'failed';
  return { counts, state };
}

export async function handleReconcile(ctx: AppContext, input: AdsReconcileInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const reqDigest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_reconcile', input.request_id, reqDigest);
  if (cached) return cached;

  const exec = ws.executions.getExecution(input.execution_id);
  if (!exec) {
    throw new AppError({ code: 'NOT_FOUND', message: `Execution not found: ${input.execution_id}`, retryable: false, operation: 'ads_reconcile' });
  }
  const planRec = ws.records.getRevision<ChangeSetBody>('change_set', exec.plan_ref.id, exec.plan_ref.revision);
  if (!planRec) {
    throw new AppError({ code: 'NOT_FOUND', message: `Plan not found for execution ${exec.execution_id}`, retryable: false, operation: 'ads_reconcile' });
  }

  const { provider, source_mode } = ctx.resolveGoogleAdsProvider(exec.scope.connection_id);
  const campIds = Array.from(new Set(planRec.body.ordered_operations.map((o) => o.target.campaign_id)));
  const fresh = await provider.read_negative_state({ scope: exec.scope, campaign_ids: campIds });
  const reconArt = ws.artifacts.writeArtifact({
    subdir: 'artifacts',
    group_id: exec.execution_id,
    file_name: `reconcile_${Date.now()}.json`,
    content: JSON.stringify(fresh, null, 2),
    mime_type: 'application/json',
    source_mode,
    creator: 'ads_reconcile',
  });

  const retryCandidates: string[] = [];
  const opMap = new Map(planRec.body.ordered_operations.map((o) => [o.operation_id, o]));

  for (const rcpt of exec.receipts) {
    if (!['unknown', 'unresolved', 'applied_unverified', 'submitted'].includes(rcpt.state)) continue;
    const op = opMap.get(rcpt.operation_id);
    if (!op) continue;
    rcpt.fresh_readback_refs = [...rcpt.fresh_readback_refs, { artifact_id: reconArt.artifact_id }];

    if (op.type === 'campaign_negative_exact_add') {
      const match = fresh.negatives.find(
        (n) => n.campaign_id === op.target.campaign_id && n.match_type === 'EXACT' && normalizeNegativeExactText(n.text).normalized === op.payload.normalized_text
      );
      if (match) {
        const attributable = Boolean(rcpt.criterion_resource && rcpt.criterion_resource === match.criterion_resource);
        rcpt.criterion_resource = match.criterion_resource;
        rcpt.verified_at = fresh.observed_at;
        rcpt.created_by_plugin = attributable;
        rcpt.state = attributable ? 'verified_added' : 'already_satisfied';
        rcpt.resolution_reason = attributable
          ? 'Reconciled: criterion matches submitted attempt and is present in fresh readback.'
          : 'Reconciled: desired exact negative is present, but creator attribution is uncertain after timeout; marked already_satisfied without plugin ownership (not eligible for automatic compensation).';
      } else {
        rcpt.state = 'failed';
        rcpt.resolution_reason = 'Reconciled: criterion absent in fresh readback; eligible for an explicitly recorded new execution attempt.';
        retryCandidates.push(op.operation_id);
      }
    } else {
      const stillPresent = fresh.negatives.some((n) => n.criterion_resource === op.target.criterion_resource);
      if (!stillPresent) {
        rcpt.state = 'verified_removed';
        rcpt.verified_at = fresh.observed_at;
        rcpt.resolution_reason = 'Reconciled: criterion absent in fresh readback.';
      } else {
        rcpt.state = 'failed';
        rcpt.resolution_reason = 'Reconciled: criterion still present; eligible for retry.';
        retryCandidates.push(op.operation_id);
      }
    }
    ws.executions.saveReceipt(rcpt);
  }

  const { counts, state } = computeCountsAndState(exec.receipts);
  const updated: ExecutionBody = {
    ...exec,
    state,
    counts,
    completed_at: state === 'needs_reconciliation' ? null : new Date().toISOString(),
  };
  ws.executions.saveExecution(updated);
  const prevRec = ws.records.getRevision('execution', exec.execution_id);
  ws.records.saveRevision({
    kind: 'execution',
    id: exec.execution_id,
    expected_revision: prevRec?.revision ?? 0,
    created_by: 'service',
    scope: exec.scope,
    source_mode,
    evidence_refs: [{ artifact_id: reconArt.artifact_id }],
    body: updated,
    status: state,
  });

  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    status: state === 'completed' ? 'completed' : 'partial',
    summary: `Reconciled execution ${exec.execution_id}: state=${state}, retry_candidates=${retryCandidates.length} (no writes submitted by reconcile).`,
    source_modes: [source_mode],
    data: { execution: updated, retry_candidates: retryCandidates, readback_artifact_id: reconArt.artifact_id },
    refs: [{ artifact_id: reconArt.artifact_id }, { record_id: exec.execution_id }],
  });
  ws.jobs.saveIdempotency('ads_reconcile', input.request_id, reqDigest, resp);
  return resp;
}
