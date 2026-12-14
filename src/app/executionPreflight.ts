import { randomUUID } from 'node:crypto';
import type { DataMode } from '../contracts/common.ts';
import type { ChangeSetBody, ExecutionReceipt, PlannedOperation } from '../contracts/execution.ts';
import { normalizeNegativeExactText } from '../domain/negativeMatch.ts';
import type { ReadNegativeStateResult } from '../providers/types.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';

export function buildPreflightReceipts(params: {
  ws: WorkspaceDb;
  executionId: string;
  planId: string;
  planRevision: number;
  planBody: ChangeSetBody;
  attemptNumber: number;
  authorityRef: string;
  sourceMode: DataMode;
  preState: ReadNegativeStateResult;
}): {
  receipts: ExecutionReceipt[];
  readyToSubmit: Array<{ op: PlannedOperation; receipt: ExecutionReceipt }>;
} {
  const receipts: ExecutionReceipt[] = [];
  const readyToSubmit: Array<{ op: PlannedOperation; receipt: ExecutionReceipt }> = [];

  for (const op of params.planBody.ordered_operations) {
    const receiptId = `rcpt_${randomUUID().slice(0, 12)}`;
    if (op.type === 'campaign_negative_exact_add') {
      const already = params.preState.negatives.find(
        (n) => n.campaign_id === op.target.campaign_id && n.match_type === 'EXACT' && normalizeNegativeExactText(n.text).normalized === op.payload.normalized_text
      );
      if (already) {
        const r: ExecutionReceipt = {
          receipt_id: receiptId,
          execution_id: params.executionId,
          plan_id: params.planId,
          plan_revision: params.planRevision,
          plan_digest: params.planBody.canonical_digest,
          operation_id: op.operation_id,
          operation_key: op.operation_key,
          remote_effect_key: op.remote_effect_key,
          attempt_number: params.attemptNumber,
          authority_ref: params.authorityRef,
          source_mode: params.sourceMode,
          submitted_at: null,
          google_request_id: params.preState.request_id,
          provider_result: { existing_criterion: already.criterion_resource },
          provider_error: null,
          operation_index: null,
          criterion_resource: already.criterion_resource,
          created_by_plugin: false,
          state: 'already_satisfied',
          fresh_readback_refs: [],
          verified_at: params.preState.observed_at,
          resolution_reason: 'Desired exact negative already existed before submission; skipped API add and did not attribute ownership to plugin.',
        };
        receipts.push(r);
        params.ws.executions.saveReceipt(r);
        continue;
      }
    } else {
      const stillPresent = params.preState.negatives.find((n) => n.criterion_resource === op.target.criterion_resource);
      if (!stillPresent) {
        const r: ExecutionReceipt = {
          receipt_id: receiptId,
          execution_id: params.executionId,
          plan_id: params.planId,
          plan_revision: params.planRevision,
          plan_digest: params.planBody.canonical_digest,
          operation_id: op.operation_id,
          operation_key: op.operation_key,
          remote_effect_key: op.remote_effect_key,
          attempt_number: params.attemptNumber,
          authority_ref: params.authorityRef,
          source_mode: params.sourceMode,
          submitted_at: null,
          google_request_id: params.preState.request_id,
          provider_result: null,
          provider_error: null,
          operation_index: null,
          criterion_resource: op.target.criterion_resource ?? null,
          created_by_plugin: false,
          state: 'already_satisfied',
          fresh_readback_refs: [],
          verified_at: params.preState.observed_at,
          resolution_reason: 'Criterion was already absent during fresh preflight.',
        };
        receipts.push(r);
        params.ws.executions.saveReceipt(r);
        continue;
      }
    }

    const pendingReceipt: ExecutionReceipt = {
      receipt_id: receiptId,
      execution_id: params.executionId,
      plan_id: params.planId,
      plan_revision: params.planRevision,
      plan_digest: params.planBody.canonical_digest,
      operation_id: op.operation_id,
      operation_key: op.operation_key,
      remote_effect_key: op.remote_effect_key,
      attempt_number: params.attemptNumber,
      authority_ref: params.authorityRef,
      source_mode: params.sourceMode,
      submitted_at: new Date().toISOString(),
      google_request_id: null,
      provider_result: null,
      provider_error: null,
      operation_index: readyToSubmit.length,
      criterion_resource: op.target.criterion_resource ?? null,
      created_by_plugin: false,
      state: 'submitted',
      fresh_readback_refs: [],
      verified_at: null,
      resolution_reason: 'Submitted to provider; awaiting response and fresh readback.',
    };
    receipts.push(pendingReceipt);
    readyToSubmit.push({ op, receipt: pendingReceipt });
    params.ws.executions.saveReceipt(pendingReceipt);
  }

  return { receipts, readyToSubmit };
}
