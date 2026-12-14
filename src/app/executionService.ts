import { randomUUID } from 'node:crypto';
import type { ChangeSetBody, ExecutionBody } from '../contracts/execution.ts';
import { AppError, errorEnvelope, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsExecuteInput } from '../contracts/mcpWorkflows.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { normalizeNegativeExactText } from '../domain/negativeMatch.ts';
import type { AppContext } from './context.ts';
import { buildLocalAuthorizeCommand, formatPlanReviewText, resolveTrustedAuthority } from './executionAuthority.ts';
import { buildPreflightReceipts } from './executionPreflight.ts';
import { computeCountsAndState } from './reconcileService.ts';

export { handleReconcile } from './reconcileService.ts';

export async function handleExecute(ctx: AppContext, input: AdsExecuteInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const reqDigest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_execute', input.request_id, reqDigest);
  if (cached) return cached;

  const planRec = ws.records.getRevision<ChangeSetBody>('change_set', input.plan_ref.id, input.plan_ref.revision);
  if (!planRec) {
    throw new AppError({ code: 'NOT_FOUND', message: `ChangeSet not found: ${input.plan_ref.id}`, retryable: false, operation: 'ads_execute' });
  }
  if (planRec.body.canonical_digest !== input.digest) {
    throw new AppError({
      code: 'STALE_PLAN',
      message: `Plan digest mismatch for ${planRec.id}@r${planRec.revision}: expected ${planRec.body.canonical_digest}, got ${input.digest}`,
      retryable: false,
      operation: 'ads_execute',
      scope: planRec.body.scope,
    });
  }

  if (planRec.origin) {
    const conn = ctx.dataStore.getConnection(planRec.body.scope.connection_id);
    if (!conn || (conn.provider !== 'google_ads' && conn.provider !== 'synthetic')) {
      throw new AppError({
        code: 'AUTHORIZATION_REQUIRED',
        message: `Imported plan ${planRec.id} references unmapped connection '${planRec.body.scope.connection_id}'. Bind a verified local provider and prepare a live plan before execution.`,
        retryable: false,
        operation: 'ads_execute',
      });
    }
  }

  const { provider, source_mode } = ctx.resolveGoogleAdsProvider(planRec.body.scope.connection_id);
  if (source_mode === 'live' && planRec.source_mode === 'synthetic') {
    throw new AppError({ code: 'INVALID_INPUT', message: 'Synthetic plan cannot execute against live Google Ads (DC-10).', retryable: false, operation: 'ads_execute' });
  }

  const unresolvedConflicts = planRec.body.ordered_operations.flatMap((o) => o.unresolved_conflicts);
  if (unresolvedConflicts.length > 0) {
    throw new AppError({
      code: 'AUTHORIZATION_REQUIRED',
      message: `Plan ${planRec.id}@r${planRec.revision} has ${unresolvedConflicts.length} unresolved negative collision(s).`,
      retryable: false,
      operation: 'ads_execute',
      details: { unresolved_conflicts: unresolvedConflicts },
    });
  }

  const opTypes = Array.from(new Set(planRec.body.ordered_operations.map((o) => o.type)));
  const authority = resolveTrustedAuthority({
    ctx,
    planId: planRec.id,
    planRevision: planRec.revision,
    planDigest: planRec.body.canonical_digest,
    scope: planRec.body.scope,
    operationTypes: opTypes,
    requestedAuthorityRef: input.authority_ref,
  });

  if (!authority) {
    const reviewCmd = buildLocalAuthorizeCommand(ctx, {
      workspaceId: ws.workspaceId,
      planId: planRec.id,
      planRevision: planRec.revision,
      planDigest: planRec.body.canonical_digest,
    });
    return errorEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      source_modes: [source_mode],
      summary: `Authorization required for ChangeSet ${planRec.id}@r${planRec.revision}.`,
      refs: [{ record_id: planRec.id, revision: planRec.revision }],
      error: {
        code: 'AUTHORIZATION_REQUIRED',
        message: `No trusted authority grant covers ChangeSet ${planRec.id}@r${planRec.revision} (${planRec.body.canonical_digest}).`,
        retryable: false,
        operation: 'ads_execute',
        scope: planRec.body.scope,
        details: { plan_review: formatPlanReviewText(planRec.id, planRec.revision, planRec.body), local_authorize_command: reviewCmd },
      },
      next_actions: [{
        action: 'plan authorize',
        reason: 'Show the user the plan review and error.details.local_authorize_command exactly as given. They run it themselves in a terminal window and type APPROVE (an agent cannot run it); then call ads_execute again with the same plan_ref and digest.',
        related_id: planRec.id,
      }],
    });
  }

  const priorExecs = ws.executions.listExecutionsForPlan(planRec.id, planRec.revision);
  const needsRecon = priorExecs.find((e) => e.state === 'needs_reconciliation');
  if (needsRecon) {
    throw new AppError({
      code: 'UNKNOWN_WRITE_OUTCOME',
      message: `Prior execution '${needsRecon.execution_id}' for ${planRec.id}@r${planRec.revision} has uncertain operation(s). Call ads_reconcile before any new submission.`,
      retryable: false,
      operation: 'ads_execute',
      scope: planRec.body.scope,
      details: { execution_id: needsRecon.execution_id },
    });
  }

  const executionId = `exec_${randomUUID().slice(0, 12)}`;
  const effectKeys = planRec.body.ordered_operations.map((o) => o.remote_effect_key);
  const lease = ws.executions.acquireLeases(effectKeys, executionId, ctx.instanceId);
  if (!lease.acquired) {
    const existingExec = lease.existing_execution_id ? ws.executions.getExecution(lease.existing_execution_id) : null;
    return okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: 'accepted',
      summary: `Remote effect lease is currently held by execution ${lease.existing_execution_id}; joined existing execution without duplicate submission.`,
      source_modes: [source_mode],
      data: { joined_existing_execution: true, execution_id: lease.existing_execution_id, execution: existingExec },
    });
  }

  const startedAt = new Date().toISOString();
  const attemptNumber = priorExecs.length + 1;

  try {
    const campIds = Array.from(new Set(planRec.body.ordered_operations.map((o) => o.target.campaign_id)));
    const preState = await provider.read_negative_state({ scope: planRec.body.scope, campaign_ids: campIds });
    const { receipts, readyToSubmit } = buildPreflightReceipts({
      ws,
      executionId,
      planId: planRec.id,
      planRevision: planRec.revision,
      planBody: planRec.body,
      attemptNumber,
      authorityRef: authority.authority_ref,
      sourceMode: source_mode,
      preState,
    });

    ws.executions.saveExecution({
      execution_id: executionId,
      plan_ref: { id: planRec.id, revision: planRec.revision },
      plan_digest: planRec.body.canonical_digest,
      scope: planRec.body.scope,
      authority_ref: authority.authority_ref,
      authority_origin: authority.origin,
      source_mode,
      started_at: startedAt,
      completed_at: null,
      state: 'executing',
      counts: computeCountsAndState(receipts).counts,
      receipts,
    });

    if (readyToSubmit.length > 0) {
      try {
        const mutRes = await provider.mutate_negative_operations({
          scope: planRec.body.scope,
          attempt_id: `${executionId}_a${attemptNumber}`,
          operations: readyToSubmit.map(({ op }) => ({
            operation_id: op.operation_id,
            type: op.type,
            campaign_resource: op.target.campaign_resource,
            text: op.payload.original_text,
            criterion_resource: op.target.criterion_resource,
          })),
        });

        const postState = await provider.read_negative_state({ scope: planRec.body.scope, campaign_ids: campIds });
        const readbackArt = ws.artifacts.writeArtifact({
          subdir: 'artifacts',
          group_id: executionId,
          file_name: 'post_write_readback.json',
          content: JSON.stringify(postState, null, 2),
          mime_type: 'application/json',
          source_mode,
          creator: 'ads_execute',
        });

        for (let i = 0; i < readyToSubmit.length; i++) {
          const { op, receipt } = readyToSubmit[i]!;
          const item = mutRes.results[i];
          receipt.google_request_id = mutRes.request_id;
          receipt.fresh_readback_refs = [{ artifact_id: readbackArt.artifact_id }];

          if (!item || !item.ok) {
            if (item?.error?.code === 'DUPLICATE_CRITERION') {
              const dup = postState.negatives.find(
                (n) => n.campaign_id === op.target.campaign_id && n.match_type === 'EXACT' && normalizeNegativeExactText(n.text).normalized === op.payload.normalized_text
              );
              receipt.state = dup ? 'already_satisfied' : 'failed';
              receipt.criterion_resource = dup?.criterion_resource ?? null;
              receipt.created_by_plugin = false;
              receipt.verified_at = postState.observed_at;
              receipt.provider_error = item.error;
              receipt.resolution_reason = dup ? 'Provider reported duplicate; reconciled to existing criterion without plugin ownership.' : item.error.message;
            } else {
              receipt.state = 'failed';
              receipt.provider_error = item?.error ?? { code: 'UNKNOWN', message: 'No indexed result returned' };
              receipt.resolution_reason = item?.error?.message ?? 'Operation failed in partial_failure response.';
            }
          } else if (op.type === 'campaign_negative_exact_add') {
            const verified = postState.negatives.find((n) => n.criterion_resource === item.criterion_resource);
            receipt.criterion_resource = item.criterion_resource;
            receipt.provider_result = { criterion_resource: item.criterion_resource };
            receipt.state = verified ? 'verified_added' : 'applied_unverified';
            receipt.created_by_plugin = Boolean(verified);
            receipt.verified_at = verified ? postState.observed_at : null;
            receipt.resolution_reason = verified
              ? 'Created by Workbench and verified present in fresh readback.'
              : 'Provider returned criterion resource but fresh readback did not confirm it yet; run ads_reconcile.';
          } else {
            const stillThere = postState.negatives.some((n) => n.criterion_resource === op.target.criterion_resource);
            receipt.provider_result = { removed: op.target.criterion_resource };
            receipt.state = !stillThere ? 'verified_removed' : 'applied_unverified';
            receipt.verified_at = !stillThere ? postState.observed_at : null;
            receipt.resolution_reason = !stillThere
              ? 'Removed plugin-created criterion and verified absent in fresh readback.'
              : 'Removal accepted by provider but criterion still observed; run ads_reconcile.';
          }
          ws.executions.saveReceipt(receipt);
        }
      } catch (err) {
        for (const { receipt } of readyToSubmit) {
          receipt.state = 'unknown';
          receipt.provider_error = err instanceof AppError ? (err.workbenchError as unknown as Record<string, unknown>) : { message: String(err) };
          receipt.resolution_reason = 'Uncertain outcome after write submission; reconcile live state with ads_reconcile before any retry.';
          ws.executions.saveReceipt(receipt);
        }
      }
    }

    const { counts, state } = computeCountsAndState(receipts);
    const completedAt = state === 'needs_reconciliation' ? null : new Date().toISOString();
    const evalDue = (planRec.body.evaluation_spec as { review_condition?: { earliest_review_at?: string | null } })?.review_condition?.earliest_review_at ?? null;
    const finalExec: ExecutionBody = {
      execution_id: executionId,
      plan_ref: { id: planRec.id, revision: planRec.revision },
      plan_digest: planRec.body.canonical_digest,
      scope: planRec.body.scope,
      authority_ref: authority.authority_ref,
      authority_origin: authority.origin,
      source_mode,
      started_at: startedAt,
      completed_at: completedAt,
      state,
      counts,
      receipts,
      evaluation_due_at: evalDue,
    };

    ws.executions.saveExecution(finalExec);
    ws.records.saveRevision({
      kind: 'execution',
      id: executionId,
      expected_revision: 0,
      created_by: 'service',
      scope: planRec.body.scope,
      source_mode,
      evidence_refs: [{ record_id: planRec.id, revision: planRec.revision }],
      body: finalExec,
      status: state,
    });

    const resp = okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: state === 'completed' ? 'completed' : 'partial',
      summary: `Execution ${executionId} (${source_mode}): state=${state}, verified_added=${counts.verified_added}, verified_removed=${counts.verified_removed}, already_satisfied=${counts.already_satisfied}, failed=${counts.failed}, unresolved=${counts.unresolved}.`,
      source_modes: [source_mode],
      data: finalExec,
      refs: [{ record_id: executionId, revision: 1 }, { record_id: planRec.id, revision: planRec.revision }],
      limitations: source_mode === 'synthetic' ? ['Simulated execution in synthetic mode; no real Google Ads account was modified.'] : [],
      next_actions: state === 'needs_reconciliation' ? [{ action: 'ads_reconcile', reason: 'Inspect fresh live state before any retry.', related_id: executionId }] : [],
    });
    ws.jobs.saveIdempotency('ads_execute', input.request_id, reqDigest, resp);
    return resp;
  } finally {
    ws.executions.releaseLeases(effectKeys, executionId);
  }
}
