import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Scope } from '../contracts/common.ts';
import type { DatasetManifest } from '../contracts/evidence.ts';
import { AppError } from '../contracts/errors.ts';
import { ArtifactStore } from './artifactStore.ts';
import { ExecutionRepository } from './executionRepo.ts';
import { JobRepository } from './jobRepo.ts';
import { runMigrations } from './migrations.ts';
import { RecordRepository } from './recordRepo.ts';
import { SqliteDb } from './sqlite.ts';

export interface DiscoveredAccountRow {
  connection_id: string;
  customer_id: string;
  login_customer_id: string | null;
  name: string;
  timezone: string;
  currency: string;
  manager: boolean;
  manager_path: string[];
  business_unit_id: string | null;
  capability_state: string;
  account_type: string;
  updated_at: string;
}

export interface StoredDatasetRow {
  dataset_id: string;
  snapshot_id: string;
  recipe_id: string;
  recipe_version: string;
  query_digest: string;
  manifest: DatasetManifest;
  raw_artifact_id: string | null;
  normalized_artifact_id: string | null;
  created_at: string;
}

export class WorkspaceDb {
  readonly workspaceDir: string;
  readonly workspaceId: string;
  readonly isNew: boolean;
  readonly schemaVersion: number;
  readonly db: SqliteDb;
  readonly artifacts: ArtifactStore;
  readonly records: RecordRepository;
  readonly jobs: JobRepository;
  readonly executions: ExecutionRepository;

  constructor(workspacePath: string, opts: { create?: boolean; instanceId: string }) {
    const absPath = resolve(workspacePath);
    const dirExists = existsSync(absPath);
    if (!dirExists) {
      if (opts.create === false) {
        throw new AppError({
          code: 'NOT_FOUND',
          message: `Workspace directory does not exist and create=false: ${absPath}`,
          retryable: false,
          operation: 'workspace.open',
        });
      }
      mkdirSync(absPath, { recursive: true });
    }
    this.workspaceDir = realpathSync(absPath);
    const dbFile = join(this.workspaceDir, 'workbench.sqlite');
    const hadDb = existsSync(dbFile);
    this.db = new SqliteDb(dbFile);
    this.schemaVersion = runMigrations(this.db);

    const meta = this.db.get<{ workspace_id: string }>('SELECT workspace_id FROM workspace_meta LIMIT 1');
    if (meta) {
      this.workspaceId = meta.workspace_id;
      this.isNew = false;
      this.db.run('UPDATE workspace_meta SET canonical_path = ?, updated_at = ? WHERE workspace_id = ?', [
        this.workspaceDir,
        new Date().toISOString(),
        this.workspaceId,
      ]);
    } else {
      this.workspaceId = `ws_${randomUUID()}`;
      this.isNew = !hadDb;
      const now = new Date().toISOString();
      this.db.run(
        `INSERT INTO workspace_meta (workspace_id, canonical_path, created_at, selected_scope_json, updated_at)
         VALUES (?, ?, ?, NULL, ?)`,
        [this.workspaceId, this.workspaceDir, now, now]
      );
    }

    this.artifacts = new ArtifactStore(this.workspaceDir, this.workspaceId, this.db);
    this.records = new RecordRepository(this.workspaceId, this.db);
    this.jobs = new JobRepository(this.workspaceId, this.db);
    this.executions = new ExecutionRepository(this.workspaceId, this.db);
    this.jobs.recoverAbandonedJobs(opts.instanceId);
  }

  getSelectedScope(): Scope | null {
    const row = this.db.get<{ selected_scope_json: string | null }>(
      'SELECT selected_scope_json FROM workspace_meta WHERE workspace_id = ?',
      [this.workspaceId]
    );
    return row?.selected_scope_json ? (JSON.parse(row.selected_scope_json) as Scope) : null;
  }

  setSelectedScope(scope: Scope): void {
    this.db.run('UPDATE workspace_meta SET selected_scope_json = ?, updated_at = ? WHERE workspace_id = ?', [
      JSON.stringify(scope),
      new Date().toISOString(),
      this.workspaceId,
    ]);
  }

  upsertAccounts(rows: DiscoveredAccountRow[]): void {
    this.db.transaction(() => {
      for (const r of rows) {
        this.db.run(
          `INSERT INTO accounts (
             workspace_id, connection_id, customer_id, login_customer_id, name,
             timezone, currency, manager, manager_path_json, business_unit_id,
             capability_state, account_type, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, connection_id, customer_id, login_customer_id) DO UPDATE SET
             name = excluded.name,
             timezone = excluded.timezone,
             currency = excluded.currency,
             manager = excluded.manager,
             manager_path_json = excluded.manager_path_json,
             business_unit_id = COALESCE(excluded.business_unit_id, accounts.business_unit_id),
             capability_state = excluded.capability_state,
             account_type = excluded.account_type,
             updated_at = excluded.updated_at`,
          [
            this.workspaceId,
            r.connection_id,
            r.customer_id,
            r.login_customer_id ?? '',
            r.name,
            r.timezone,
            r.currency,
            r.manager ? 1 : 0,
            JSON.stringify(r.manager_path),
            r.business_unit_id,
            r.capability_state,
            r.account_type,
            r.updated_at,
          ]
        );
      }
    });
  }

  listAccounts(connectionId?: string): DiscoveredAccountRow[] {
    const sql = connectionId
      ? 'SELECT * FROM accounts WHERE workspace_id = ? AND connection_id = ? ORDER BY customer_id ASC, login_customer_id ASC'
      : 'SELECT * FROM accounts WHERE workspace_id = ? ORDER BY connection_id ASC, customer_id ASC';
    const rows = this.db.all<Record<string, unknown>>(
      sql,
      connectionId ? [this.workspaceId, connectionId] : [this.workspaceId]
    );
    return rows.map((r) => ({
      connection_id: String(r.connection_id),
      customer_id: String(r.customer_id),
      login_customer_id: String(r.login_customer_id) || null,
      name: String(r.name),
      timezone: String(r.timezone),
      currency: String(r.currency),
      manager: Number(r.manager) === 1,
      manager_path: JSON.parse(String(r.manager_path_json)) as string[],
      business_unit_id: r.business_unit_id ? String(r.business_unit_id) : null,
      capability_state: String(r.capability_state),
      account_type: String(r.account_type),
      updated_at: String(r.updated_at),
    }));
  }

  saveDataset(manifest: DatasetManifest, rawArtifactId: string | null, normalizedArtifactId: string | null): void {
    this.db.run(
      `INSERT OR REPLACE INTO datasets
       (workspace_id, dataset_id, snapshot_id, recipe_id, recipe_version, query_digest, manifest_json, raw_artifact_id, normalized_artifact_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        this.workspaceId,
        manifest.dataset_id,
        manifest.snapshot_id,
        manifest.recipe_id,
        manifest.recipe_version,
        manifest.query_digest,
        JSON.stringify(manifest),
        rawArtifactId,
        normalizedArtifactId,
        new Date().toISOString(),
      ]
    );
  }

  getDataset(datasetId: string): StoredDatasetRow | null {
    const row = this.db.get<Record<string, unknown>>(
      'SELECT * FROM datasets WHERE workspace_id = ? AND dataset_id = ?',
      [this.workspaceId, datasetId]
    );
    if (!row) return null;
    return this.hydrateDataset(row);
  }

  listDatasets(snapshotId?: string): StoredDatasetRow[] {
    const sql = snapshotId
      ? 'SELECT * FROM datasets WHERE workspace_id = ? AND snapshot_id = ? ORDER BY created_at ASC'
      : 'SELECT * FROM datasets WHERE workspace_id = ? ORDER BY created_at ASC';
    const rows = this.db.all<Record<string, unknown>>(
      sql,
      snapshotId ? [this.workspaceId, snapshotId] : [this.workspaceId]
    );
    return rows.map((r) => this.hydrateDataset(r));
  }

  private hydrateDataset(row: Record<string, unknown>): StoredDatasetRow {
    return {
      dataset_id: String(row.dataset_id),
      snapshot_id: String(row.snapshot_id),
      recipe_id: String(row.recipe_id),
      recipe_version: String(row.recipe_version),
      query_digest: String(row.query_digest),
      manifest: JSON.parse(String(row.manifest_json)) as DatasetManifest,
      raw_artifact_id: row.raw_artifact_id ? String(row.raw_artifact_id) : null,
      normalized_artifact_id: row.normalized_artifact_id ? String(row.normalized_artifact_id) : null,
      created_at: String(row.created_at),
    };
  }

  close(instanceId?: string): void {
    if (instanceId) {
      this.jobs.markInstanceJobsInterrupted(instanceId);
    }
    this.db.close();
  }
}
