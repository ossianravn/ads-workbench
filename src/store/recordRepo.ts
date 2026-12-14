import { randomUUID } from 'node:crypto';
import type {
  CreatedBy,
  DataMode,
  EvidenceRef,
  RecordEnvelope,
  RecordKind,
  RecordOrigin,
  Scope,
} from '../contracts/common.ts';
import { AppError } from '../contracts/errors.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { SCHEMA_VERSION } from '../version.ts';
import type { SqliteDb, SqlParam } from './sqlite.ts';

interface CursorPayload {
  workspace_id: string;
  kind: RecordKind;
  filter_digest: string;
  as_of: string;
  offset: number;
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): CursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as CursorPayload;
    if (!parsed || typeof parsed.offset !== 'number' || typeof parsed.as_of !== 'string') {
      throw new Error('Malformed cursor');
    }
    return parsed;
  } catch {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: 'Invalid pagination cursor',
      retryable: false,
      operation: 'record.list',
    });
  }
}

export class RecordRepository {
  private readonly workspaceId: string;
  private readonly db: SqliteDb;

  constructor(workspaceId: string, db: SqliteDb) {
    this.workspaceId = workspaceId;
    this.db = db;
  }

  saveRevision<T>(params: {
    kind: RecordKind;
    id?: string;
    expected_revision: number;
    created_by: CreatedBy;
    scope?: Scope;
    source_mode: DataMode;
    evidence_refs: EvidenceRef[];
    origin?: RecordOrigin;
    body: T;
    status?: string;
  }): { envelope: RecordEnvelope<T>; digest: string } {
    const now = new Date().toISOString();
    const recordId = params.id ?? `${params.kind}_${randomUUID()}`;

    return this.db.transaction(() => {
      const head = this.db.get<{ current_revision: number }>(
        'SELECT current_revision FROM record_heads WHERE workspace_id = ? AND kind = ? AND record_id = ?',
        [this.workspaceId, params.kind, recordId]
      );
      const currentRev = head?.current_revision ?? 0;

      if (params.expected_revision !== currentRev) {
        throw new AppError({
          code: 'REVISION_CONFLICT',
          message: `Revision conflict for ${params.kind}:${recordId}: expected ${params.expected_revision}, current is ${currentRev}`,
          retryable: false,
          operation: 'record.saveRevision',
          details: {
            kind: params.kind,
            record_id: recordId,
            expected_revision: params.expected_revision,
            current_revision: currentRev,
          },
        });
      }

      const nextRev = currentRev + 1;
      const envelope: RecordEnvelope<T> = {
        id: recordId,
        workspace_id: this.workspaceId,
        kind: params.kind,
        revision: nextRev,
        created_at: now,
        created_by: params.created_by,
        ...(params.scope ? { scope: params.scope } : {}),
        source_mode: params.source_mode,
        schema_version: SCHEMA_VERSION,
        ...(currentRev > 0 ? { supersedes_revision: currentRev } : {}),
        evidence_refs: params.evidence_refs,
        ...(params.origin ? { origin: params.origin } : {}),
        body: params.body,
      };
      const digest = canonicalDigest(envelope);
      const bodyObj = params.body as Record<string, unknown> | null;
      const status = params.status ?? (bodyObj && typeof bodyObj.status === 'string' ? bodyObj.status : null);

      this.db.run(
        `INSERT INTO record_revisions
         (workspace_id, kind, record_id, revision, created_at, created_by, scope_json, source_mode, schema_version, supersedes_revision, evidence_refs_json, origin_json, body_json, digest, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          this.workspaceId,
          params.kind,
          recordId,
          nextRev,
          now,
          params.created_by,
          params.scope ? JSON.stringify(params.scope) : null,
          params.source_mode,
          SCHEMA_VERSION,
          currentRev > 0 ? currentRev : null,
          JSON.stringify(params.evidence_refs),
          params.origin ? JSON.stringify(params.origin) : null,
          JSON.stringify(params.body),
          digest,
          status,
        ]
      );

      this.db.run(
        `INSERT INTO record_heads (workspace_id, kind, record_id, current_revision, scope_json, status, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, kind, record_id) DO UPDATE SET
           current_revision = excluded.current_revision,
           scope_json = excluded.scope_json,
           status = excluded.status,
           updated_at = excluded.updated_at`,
        [
          this.workspaceId,
          params.kind,
          recordId,
          nextRev,
          params.scope ? JSON.stringify(params.scope) : null,
          status,
          now,
        ]
      );

      return { envelope, digest };
    });
  }

  getRevision<T = unknown>(kind: RecordKind, id: string, revision?: number): (RecordEnvelope<T> & { digest: string }) | null {
    const row = revision
      ? this.db.get<Record<string, unknown>>(
          `SELECT * FROM record_revisions WHERE workspace_id = ? AND kind = ? AND record_id = ? AND revision = ?`,
          [this.workspaceId, kind, id, revision]
        )
      : this.db.get<Record<string, unknown>>(
          `SELECT r.* FROM record_revisions r
           JOIN record_heads h ON h.workspace_id = r.workspace_id AND h.kind = r.kind
             AND h.record_id = r.record_id AND h.current_revision = r.revision
           WHERE r.workspace_id = ? AND r.kind = ? AND r.record_id = ?`,
          [this.workspaceId, kind, id]
        );

    if (!row) return null;
    return this.hydrateRow<T>(row);
  }

  listRevisions<T = unknown>(kind?: RecordKind): Array<RecordEnvelope<T> & { digest: string }> {
    const sql = kind
      ? 'SELECT * FROM record_revisions WHERE workspace_id = ? AND kind = ? ORDER BY created_at ASC, record_id ASC, revision ASC'
      : 'SELECT * FROM record_revisions WHERE workspace_id = ? ORDER BY created_at ASC, kind ASC, record_id ASC, revision ASC';
    const rows = this.db.all<Record<string, unknown>>(sql, kind ? [this.workspaceId, kind] : [this.workspaceId]);
    return rows.map((r) => this.hydrateRow<T>(r));
  }

  listHeads<T = unknown>(params: {
    kind: RecordKind;
    scope?: Scope;
    status?: string[];
    limit?: number;
    cursor?: string;
  }): { items: Array<RecordEnvelope<T> & { digest: string }>; next_cursor: string | null; total: number } {
    const limit = Math.min(Math.max(1, params.limit ?? 50), 200);
    const filterDigest = canonicalDigest({
      kind: params.kind,
      scope: params.scope ?? null,
      status: params.status ? [...params.status].sort() : null,
    });

    let asOf = new Date().toISOString();
    let offset = 0;
    if (params.cursor) {
      const decoded = decodeCursor(params.cursor);
      if (
        decoded.workspace_id !== this.workspaceId ||
        decoded.kind !== params.kind ||
        decoded.filter_digest !== filterDigest
      ) {
        throw new AppError({
          code: 'INVALID_INPUT',
          message: 'Pagination cursor does not match workspace, kind, or filters',
          retryable: false,
          operation: 'record.list',
        });
      }
      asOf = decoded.as_of;
      offset = decoded.offset;
    }

    const where: string[] = ['h.workspace_id = ?', 'h.kind = ?', 'h.updated_at <= ?'];
    const args: SqlParam[] = [this.workspaceId, params.kind, asOf];

    if (params.status && params.status.length > 0) {
      where.push(`h.status IN (${params.status.map(() => '?').join(',')})`);
      args.push(...params.status);
    }

    const allRows = this.db.all<Record<string, unknown>>(
      `SELECT r.* FROM record_heads h
       JOIN record_revisions r ON r.workspace_id = h.workspace_id AND r.kind = h.kind
         AND r.record_id = h.record_id AND r.revision = h.current_revision
       WHERE ${where.join(' AND ')}
       ORDER BY h.updated_at DESC, h.record_id ASC`,
      args
    );

    const filtered = allRows
      .map((r) => this.hydrateRow<T>(r))
      .filter((rec) => {
        if (!params.scope) return true;
        if (!rec.scope) return false;
        if (rec.scope.connection_id !== params.scope.connection_id) return false;
        if (rec.scope.customer_id !== params.scope.customer_id) return false;
        if (params.scope.login_customer_id && rec.scope.login_customer_id !== params.scope.login_customer_id) return false;
        return true;
      });

    const page = filtered.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const nextCursor = nextOffset < filtered.length
      ? encodeCursor({
          workspace_id: this.workspaceId,
          kind: params.kind,
          filter_digest: filterDigest,
          as_of: asOf,
          offset: nextOffset,
        })
      : null;

    return { items: page, next_cursor: nextCursor, total: filtered.length };
  }

  private hydrateRow<T>(row: Record<string, unknown>): RecordEnvelope<T> & { digest: string } {
    return {
      id: String(row.record_id),
      workspace_id: String(row.workspace_id),
      kind: String(row.kind) as RecordKind,
      revision: Number(row.revision),
      created_at: String(row.created_at),
      created_by: String(row.created_by) as CreatedBy,
      ...(row.scope_json ? { scope: JSON.parse(String(row.scope_json)) as Scope } : {}),
      source_mode: String(row.source_mode) as DataMode,
      schema_version: String(row.schema_version),
      ...(row.supersedes_revision != null ? { supersedes_revision: Number(row.supersedes_revision) } : {}),
      evidence_refs: JSON.parse(String(row.evidence_refs_json)) as EvidenceRef[],
      ...(row.origin_json ? { origin: JSON.parse(String(row.origin_json)) as RecordOrigin } : {}),
      body: JSON.parse(String(row.body_json)) as T,
      digest: String(row.digest),
    };
  }
}
