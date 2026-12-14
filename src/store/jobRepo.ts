import { randomUUID } from 'node:crypto';
import type { EvidenceRef, Scope } from '../contracts/common.ts';
import type { JobRecord, JobState, WorkbenchError } from '../contracts/errors.ts';
import { AppError } from '../contracts/errors.ts';
import type { SqliteDb } from './sqlite.ts';

export interface StoredJob extends JobRecord {
  payload: Record<string, unknown>;
  result: unknown | null;
}

export class JobRepository {
  private readonly workspaceId: string;
  private readonly db: SqliteDb;

  constructor(workspaceId: string, db: SqliteDb) {
    this.workspaceId = workspaceId;
    this.db = db;
  }

  checkIdempotency<T>(tool: string, requestId: string, inputDigest: string): T | null {
    const row = this.db.get<{ input_digest: string; response_json: string }>(
      'SELECT input_digest, response_json FROM idempotency_keys WHERE workspace_id = ? AND tool = ? AND request_id = ?',
      [this.workspaceId, tool, requestId]
    );
    if (!row) return null;
    if (row.input_digest !== inputDigest) {
      throw new AppError({
        code: 'REQUEST_CONFLICT',
        message: `Idempotency key '${requestId}' for '${tool}' was already used with a different input payload`,
        retryable: false,
        operation: `${tool}.idempotency`,
        details: { request_id: requestId, existing_digest: row.input_digest, new_digest: inputDigest },
      });
    }
    return JSON.parse(row.response_json) as T;
  }

  saveIdempotency(tool: string, requestId: string, inputDigest: string, response: unknown): void {
    this.db.run(
      `INSERT OR REPLACE INTO idempotency_keys (workspace_id, tool, request_id, input_digest, response_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [this.workspaceId, tool, requestId, inputDigest, JSON.stringify(response), new Date().toISOString()]
    );
  }

  createOrGetJob(params: {
    kind: string;
    scope?: Scope;
    request_id?: string;
    input_digest: string;
    owner_instance_id: string;
    steps_total: number | null;
    payload: Record<string, unknown>;
    lease_ms?: number;
  }): { job: StoredJob; existing: boolean } {
    return this.db.transaction(() => {
      if (params.request_id) {
        const existing = this.db.get<Record<string, unknown>>(
          'SELECT * FROM jobs WHERE workspace_id = ? AND kind = ? AND request_id = ?',
          [this.workspaceId, params.kind, params.request_id]
        );
        if (existing) {
          if (String(existing.input_digest) !== params.input_digest) {
            throw new AppError({
              code: 'REQUEST_CONFLICT',
              message: `Request ID '${params.request_id}' already exists for job '${params.kind}' with different input`,
              retryable: false,
              operation: 'job.create',
            });
          }
          return { job: this.hydrate(existing), existing: true };
        }
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const leaseIso = new Date(now.getTime() + (params.lease_ms ?? 30_000)).toISOString();
      const jobId = `job_${randomUUID()}`;

      this.db.run(
        `INSERT INTO jobs (
          workspace_id, job_id, kind, scope_json, request_id, input_digest, state,
          owner_instance_id, heartbeat_at, lease_expires_at, created_at, started_at, updated_at,
          completed_at, steps_completed, steps_total, checkpoint_refs_json, output_refs_json,
          payload_json, result_json, error_json, cancellation_requested
        ) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, NULL, ?, NULL, 0, ?, '[]', '[]', ?, NULL, NULL, 0)`,
        [
          this.workspaceId,
          jobId,
          params.kind,
          params.scope ? JSON.stringify(params.scope) : null,
          params.request_id ?? null,
          params.input_digest,
          params.owner_instance_id,
          nowIso,
          leaseIso,
          nowIso,
          nowIso,
          params.steps_total,
          JSON.stringify(params.payload),
        ]
      );

      const created = this.getJob(jobId)!;
      return { job: created, existing: false };
    });
  }

  getJob(jobId: string): StoredJob | null {
    const row = this.db.get<Record<string, unknown>>(
      'SELECT * FROM jobs WHERE workspace_id = ? AND job_id = ?',
      [this.workspaceId, jobId]
    );
    return row ? this.hydrate(row) : null;
  }

  listJobs(limit = 50): StoredJob[] {
    const rows = this.db.all<Record<string, unknown>>(
      'SELECT * FROM jobs WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT ?',
      [this.workspaceId, limit]
    );
    return rows.map((r) => this.hydrate(r));
  }

  updateJob(
    jobId: string,
    patch: Partial<{
      state: JobState;
      owner_instance_id: string | null;
      started_at: string | null;
      completed_at: string | null;
      steps_completed: number;
      steps_total: number | null;
      checkpoint_refs: EvidenceRef[];
      output_refs: EvidenceRef[];
      payload: Record<string, unknown>;
      result: unknown;
      error: WorkbenchError | null;
      cancellation_requested: boolean;
      lease_ms: number;
    }>
  ): StoredJob {
    const current = this.getJob(jobId);
    if (!current) {
      throw new AppError({
        code: 'NOT_FOUND',
        message: `Job not found: ${jobId}`,
        retryable: false,
        operation: 'job.update',
      });
    }
    const now = new Date();
    const nowIso = now.toISOString();
    const leaseIso = new Date(now.getTime() + (patch.lease_ms ?? 30_000)).toISOString();

    const nextState = patch.state ?? current.state;
    const isTerminal = ['completed', 'partial', 'failed', 'cancelled', 'interrupted'].includes(nextState);

    this.db.run(
      `UPDATE jobs SET
        state = ?,
        owner_instance_id = ?,
        heartbeat_at = ?,
        lease_expires_at = ?,
        started_at = ?,
        updated_at = ?,
        completed_at = ?,
        steps_completed = ?,
        steps_total = ?,
        checkpoint_refs_json = ?,
        output_refs_json = ?,
        payload_json = ?,
        result_json = ?,
        error_json = ?,
        cancellation_requested = ?
       WHERE workspace_id = ? AND job_id = ?`,
      [
        nextState,
        patch.owner_instance_id !== undefined ? patch.owner_instance_id : current.owner_instance_id,
        nowIso,
        isTerminal ? null : leaseIso,
        patch.started_at !== undefined ? patch.started_at : current.started_at,
        nowIso,
        patch.completed_at !== undefined ? patch.completed_at : current.completed_at,
        patch.steps_completed ?? current.steps_completed,
        patch.steps_total !== undefined ? patch.steps_total : current.steps_total,
        JSON.stringify(patch.checkpoint_refs ?? current.checkpoint_refs),
        JSON.stringify(patch.output_refs ?? current.output_refs),
        JSON.stringify(patch.payload ?? current.payload),
        patch.result !== undefined ? JSON.stringify(patch.result) : (current.result !== null ? JSON.stringify(current.result) : null),
        patch.error !== undefined ? (patch.error ? JSON.stringify(patch.error) : null) : (current.error ? JSON.stringify(current.error) : null),
        (patch.cancellation_requested ?? current.cancellation_requested) ? 1 : 0,
        this.workspaceId,
        jobId,
      ]
    );
    return this.getJob(jobId)!;
  }

  recoverAbandonedJobs(currentInstanceId: string): number {
    const nowIso = new Date().toISOString();
    const result = this.db.run(
      `UPDATE jobs
       SET state = 'interrupted', updated_at = ?, owner_instance_id = NULL, lease_expires_at = NULL
       WHERE workspace_id = ?
         AND state IN ('queued', 'running', 'cancel_requested')
         AND (owner_instance_id IS NULL OR owner_instance_id != ?)
         AND (lease_expires_at IS NULL OR lease_expires_at < ?)`,
      [nowIso, this.workspaceId, currentInstanceId, nowIso]
    );
    return Number(result.changes);
  }

  markInstanceJobsInterrupted(instanceId: string): number {
    const nowIso = new Date().toISOString();
    const result = this.db.run(
      `UPDATE jobs
       SET state = 'interrupted', updated_at = ?, lease_expires_at = NULL
       WHERE workspace_id = ?
         AND owner_instance_id = ?
         AND state IN ('queued', 'running', 'cancel_requested')`,
      [nowIso, this.workspaceId, instanceId]
    );
    return Number(result.changes);
  }

  private hydrate(row: Record<string, unknown>): StoredJob {
    return {
      id: String(row.job_id),
      kind: String(row.kind),
      workspace_id: String(row.workspace_id),
      ...(row.scope_json ? { scope: JSON.parse(String(row.scope_json)) as Scope } : {}),
      ...(row.request_id ? { request_id: String(row.request_id) } : {}),
      input_digest: String(row.input_digest),
      state: String(row.state) as JobState,
      owner_instance_id: row.owner_instance_id ? String(row.owner_instance_id) : null,
      heartbeat_at: row.heartbeat_at ? String(row.heartbeat_at) : null,
      lease_expires_at: row.lease_expires_at ? String(row.lease_expires_at) : null,
      created_at: String(row.created_at),
      started_at: row.started_at ? String(row.started_at) : null,
      updated_at: String(row.updated_at),
      completed_at: row.completed_at ? String(row.completed_at) : null,
      steps_completed: Number(row.steps_completed),
      steps_total: row.steps_total != null ? Number(row.steps_total) : null,
      checkpoint_refs: JSON.parse(String(row.checkpoint_refs_json)) as EvidenceRef[],
      output_refs: JSON.parse(String(row.output_refs_json)) as EvidenceRef[],
      payload: JSON.parse(String(row.payload_json)) as Record<string, unknown>,
      result: row.result_json ? JSON.parse(String(row.result_json)) : null,
      ...(row.error_json ? { error: JSON.parse(String(row.error_json)) as WorkbenchError } : {}),
      cancellation_requested: Number(row.cancellation_requested) === 1,
    };
  }
}
