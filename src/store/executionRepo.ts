import type { ExecutionBody, ExecutionReceipt } from '../contracts/execution.ts';
import type { SqliteDb } from './sqlite.ts';

export interface LeaseAcquisition {
  acquired: boolean;
  existing_execution_id?: string;
  existing_owner_instance_id?: string;
  expired_prior_lease?: boolean;
}

export class ExecutionRepository {
  private readonly workspaceId: string;
  private readonly db: SqliteDb;

  constructor(workspaceId: string, db: SqliteDb) {
    this.workspaceId = workspaceId;
    this.db = db;
  }

  acquireLeases(
    remoteEffectKeys: string[],
    executionId: string,
    ownerInstanceId: string,
    ttlMs = 60_000
  ): LeaseAcquisition {
    return this.db.transaction(() => {
      const now = new Date();
      const nowIso = now.toISOString();
      const expiresIso = new Date(now.getTime() + ttlMs).toISOString();
      let expiredPrior = false;

      for (const key of remoteEffectKeys) {
        const existing = this.db.get<{
          owner_instance_id: string;
          execution_id: string;
          expires_at: string;
        }>(
          'SELECT owner_instance_id, execution_id, expires_at FROM operation_leases WHERE workspace_id = ? AND remote_effect_key = ?',
          [this.workspaceId, key]
        );
        if (existing) {
          if (existing.expires_at > nowIso && existing.execution_id !== executionId) {
            return {
              acquired: false,
              existing_execution_id: existing.execution_id,
              existing_owner_instance_id: existing.owner_instance_id,
            };
          }
          if (existing.expires_at <= nowIso) {
            expiredPrior = true;
          }
        }
      }

      for (const key of remoteEffectKeys) {
        this.db.run(
          `INSERT INTO operation_leases (workspace_id, remote_effect_key, owner_instance_id, execution_id, acquired_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, remote_effect_key) DO UPDATE SET
             owner_instance_id = excluded.owner_instance_id,
             execution_id = excluded.execution_id,
             acquired_at = excluded.acquired_at,
             expires_at = excluded.expires_at`,
          [this.workspaceId, key, ownerInstanceId, executionId, nowIso, expiresIso]
        );
      }

      return { acquired: true, expired_prior_lease: expiredPrior };
    });
  }

  releaseLeases(remoteEffectKeys: string[], executionId: string): void {
    this.db.transaction(() => {
      for (const key of remoteEffectKeys) {
        this.db.run(
          'DELETE FROM operation_leases WHERE workspace_id = ? AND remote_effect_key = ? AND execution_id = ?',
          [this.workspaceId, key, executionId]
        );
      }
    });
  }

  saveExecution(exec: ExecutionBody): void {
    const nowIso = new Date().toISOString();
    this.db.run(
      `INSERT INTO executions (workspace_id, execution_id, plan_id, plan_revision, plan_digest, scope_json, authority_ref, state, body_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(execution_id) DO UPDATE SET
         state = excluded.state,
         body_json = excluded.body_json,
         updated_at = excluded.updated_at`,
      [
        this.workspaceId,
        exec.execution_id,
        exec.plan_ref.id,
        exec.plan_ref.revision ?? 1,
        exec.plan_digest,
        JSON.stringify(exec.scope),
        exec.authority_ref,
        exec.state,
        JSON.stringify(exec),
        exec.started_at,
        nowIso,
      ]
    );
  }

  getExecution(executionId: string): ExecutionBody | null {
    const row = this.db.get<{ body_json: string }>(
      'SELECT body_json FROM executions WHERE workspace_id = ? AND execution_id = ?',
      [this.workspaceId, executionId]
    );
    return row ? (JSON.parse(row.body_json) as ExecutionBody) : null;
  }

  listExecutionsForPlan(planId: string, planRevision?: number): ExecutionBody[] {
    const rows = planRevision
      ? this.db.all<{ body_json: string }>(
          'SELECT body_json FROM executions WHERE workspace_id = ? AND plan_id = ? AND plan_revision = ? ORDER BY created_at DESC',
          [this.workspaceId, planId, planRevision]
        )
      : this.db.all<{ body_json: string }>(
          'SELECT body_json FROM executions WHERE workspace_id = ? AND plan_id = ? ORDER BY created_at DESC',
          [this.workspaceId, planId]
        );
    return rows.map((r) => JSON.parse(r.body_json) as ExecutionBody);
  }

  listAllExecutions(): ExecutionBody[] {
    const rows = this.db.all<{ body_json: string }>(
      'SELECT body_json FROM executions WHERE workspace_id = ? ORDER BY created_at DESC',
      [this.workspaceId]
    );
    return rows.map((r) => JSON.parse(r.body_json) as ExecutionBody);
  }

  saveReceipt(receipt: ExecutionReceipt): void {
    const nowIso = new Date().toISOString();
    this.db.run(
      `INSERT INTO operation_receipts (
         workspace_id, receipt_id, execution_id, plan_id, plan_revision,
         operation_id, operation_key, remote_effect_key, attempt_number,
         criterion_resource, created_by_plugin, state, body_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(receipt_id) DO UPDATE SET
         criterion_resource = excluded.criterion_resource,
         created_by_plugin = excluded.created_by_plugin,
         state = excluded.state,
         body_json = excluded.body_json,
         updated_at = excluded.updated_at`,
      [
        this.workspaceId,
        receipt.receipt_id,
        receipt.execution_id,
        receipt.plan_id,
        receipt.plan_revision,
        receipt.operation_id,
        receipt.operation_key,
        receipt.remote_effect_key,
        receipt.attempt_number,
        receipt.criterion_resource,
        receipt.created_by_plugin ? 1 : 0,
        receipt.state,
        JSON.stringify(receipt),
        receipt.submitted_at ?? nowIso,
        nowIso,
      ]
    );
  }

  getReceipt(receiptId: string): ExecutionReceipt | null {
    const row = this.db.get<{ body_json: string }>(
      'SELECT body_json FROM operation_receipts WHERE workspace_id = ? AND receipt_id = ?',
      [this.workspaceId, receiptId]
    );
    return row ? (JSON.parse(row.body_json) as ExecutionReceipt) : null;
  }

  listReceiptsByRemoteEffect(remoteEffectKey: string): ExecutionReceipt[] {
    const rows = this.db.all<{ body_json: string }>(
      'SELECT body_json FROM operation_receipts WHERE workspace_id = ? AND remote_effect_key = ? ORDER BY created_at DESC',
      [this.workspaceId, remoteEffectKey]
    );
    return rows.map((r) => JSON.parse(r.body_json) as ExecutionReceipt);
  }
}
