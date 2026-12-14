import { copyFileSync, existsSync } from 'node:fs';
import { AppError } from '../contracts/errors.ts';
import { WORKSPACE_SCHEMA_VERSION } from '../version.ts';
import type { SqliteDb } from './sqlite.ts';

const MIGRATION_V1 = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_meta (
  workspace_id TEXT PRIMARY KEY,
  canonical_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  selected_scope_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  workspace_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  login_customer_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  timezone TEXT NOT NULL,
  currency TEXT NOT NULL,
  manager INTEGER NOT NULL DEFAULT 0,
  manager_path_json TEXT NOT NULL,
  business_unit_id TEXT,
  capability_state TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'ADVERTISER',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, connection_id, customer_id, login_customer_id)
);

CREATE TABLE IF NOT EXISTS record_revisions (
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  record_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  scope_json TEXT,
  source_mode TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  supersedes_revision INTEGER,
  evidence_refs_json TEXT NOT NULL,
  origin_json TEXT,
  body_json TEXT NOT NULL,
  digest TEXT NOT NULL,
  status TEXT,
  PRIMARY KEY (workspace_id, kind, record_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_record_revisions_lookup
  ON record_revisions (workspace_id, kind, created_at);

CREATE TABLE IF NOT EXISTS record_heads (
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  record_id TEXT NOT NULL,
  current_revision INTEGER NOT NULL,
  scope_json TEXT,
  status TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, kind, record_id)
);
CREATE INDEX IF NOT EXISTS idx_record_heads_list
  ON record_heads (workspace_id, kind, updated_at, record_id);

CREATE TABLE IF NOT EXISTS origin_imports (
  workspace_id TEXT NOT NULL,
  origin_workspace_id TEXT NOT NULL,
  origin_record_id TEXT NOT NULL,
  origin_revision INTEGER NOT NULL,
  origin_digest TEXT NOT NULL,
  target_record_id TEXT NOT NULL,
  target_revision INTEGER NOT NULL,
  kind TEXT NOT NULL,
  import_receipt_id TEXT NOT NULL,
  PRIMARY KEY (workspace_id, origin_workspace_id, origin_record_id, origin_revision)
);

CREATE TABLE IF NOT EXISTS datasets (
  workspace_id TEXT NOT NULL,
  dataset_id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL,
  recipe_id TEXT NOT NULL,
  recipe_version TEXT NOT NULL,
  query_digest TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  raw_artifact_id TEXT,
  normalized_artifact_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_datasets_snapshot
  ON datasets (workspace_id, snapshot_id);

CREATE TABLE IF NOT EXISTS artifacts (
  workspace_id TEXT NOT NULL,
  artifact_id TEXT PRIMARY KEY,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  digest TEXT NOT NULL,
  creator TEXT NOT NULL,
  creator_version TEXT NOT NULL,
  source_mode TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  workspace_id TEXT NOT NULL,
  job_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  scope_json TEXT,
  request_id TEXT,
  input_digest TEXT NOT NULL,
  state TEXT NOT NULL,
  owner_instance_id TEXT,
  heartbeat_at TEXT,
  lease_expires_at TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  steps_completed INTEGER NOT NULL DEFAULT 0,
  steps_total INTEGER,
  checkpoint_refs_json TEXT NOT NULL DEFAULT '[]',
  output_refs_json TEXT NOT NULL DEFAULT '[]',
  payload_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT,
  error_json TEXT,
  cancellation_requested INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_jobs_workspace_state
  ON jobs (workspace_id, state, updated_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  workspace_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  request_id TEXT NOT NULL,
  input_digest TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, tool, request_id)
);

CREATE TABLE IF NOT EXISTS operation_leases (
  workspace_id TEXT NOT NULL,
  remote_effect_key TEXT NOT NULL,
  owner_instance_id TEXT NOT NULL,
  execution_id TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, remote_effect_key)
);

CREATE TABLE IF NOT EXISTS executions (
  workspace_id TEXT NOT NULL,
  execution_id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  plan_revision INTEGER NOT NULL,
  plan_digest TEXT NOT NULL,
  scope_json TEXT NOT NULL,
  authority_ref TEXT NOT NULL,
  state TEXT NOT NULL,
  body_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_executions_plan
  ON executions (workspace_id, plan_id, plan_revision);

CREATE TABLE IF NOT EXISTS operation_receipts (
  workspace_id TEXT NOT NULL,
  receipt_id TEXT PRIMARY KEY,
  execution_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  plan_revision INTEGER NOT NULL,
  operation_id TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  remote_effect_key TEXT NOT NULL,
  attempt_number INTEGER NOT NULL,
  criterion_resource TEXT,
  created_by_plugin INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,
  body_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_receipts_execution
  ON operation_receipts (workspace_id, execution_id, operation_id);
CREATE INDEX IF NOT EXISTS idx_receipts_effect
  ON operation_receipts (workspace_id, remote_effect_key);

CREATE TABLE IF NOT EXISTS journal_index (
  workspace_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  business_unit_id TEXT NOT NULL,
  customer_id TEXT,
  cohort_id TEXT NOT NULL,
  cohort_basis TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  metric TEXT NOT NULL,
  attribution_scope TEXT NOT NULL,
  source TEXT NOT NULL,
  source_record_id TEXT,
  source_version TEXT,
  supersedes_entry_id TEXT,
  superseded_by_id TEXT,
  payload_digest TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id, record_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_journal_lookup
  ON journal_index (workspace_id, cohort_id, metric, is_active);
`;

export function runMigrations(db: SqliteDb): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const row = db.get<{ max_version: number | null }>('SELECT MAX(version) AS max_version FROM schema_migrations');
  const current = row?.max_version ?? 0;

  if (current > WORKSPACE_SCHEMA_VERSION) {
    throw new AppError({
      code: 'WORKSPACE_INCOMPATIBLE',
      message: `Workspace schema version ${current} is newer than runtime supported version ${WORKSPACE_SCHEMA_VERSION}. Upgrade Ads Workbench before opening this workspace.`,
      retryable: false,
      operation: 'store.migrate',
      details: { workspace_schema_version: current, runtime_schema_version: WORKSPACE_SCHEMA_VERSION },
    });
  }

  if (current < 1) {
    if (current > 0 && existsSync(db.filePath)) {
      copyFileSync(db.filePath, `${db.filePath}.bak.${Date.now()}`);
    }
    db.transaction(() => {
      db.exec(MIGRATION_V1);
      db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [
        1,
        new Date().toISOString(),
      ]);
    });
    return 1;
  }

  return current;
}
