import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { DataMode, RecordEnvelope, RecordKind } from '../contracts/common.ts';
import type { ImportReceipt } from '../contracts/evidence.ts';
import { AppError } from '../contracts/errors.ts';
import { canonicalDigest, sha256Hex } from '../domain/canonical.ts';
import { CORE_VERSION, WORKSPACE_SCHEMA_VERSION } from '../version.ts';
import { assertBundlePath, type BundleManifest } from './bundleExport.ts';
import type { WorkspaceDb } from './workspaceDb.ts';

export function importWorkspaceBundle(params: {
  workspace: WorkspaceDb;
  bundleDir: string;
  connectionMapping?: Record<string, string>;
}): ImportReceipt {
  const root = resolve(params.bundleDir);
  const manifestPath = assertBundlePath(root, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new AppError({
      code: 'NOT_FOUND',
      message: `Bundle manifest.json not found at ${root}`,
      retryable: false,
      operation: 'workspace.import',
    });
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as BundleManifest;
  if (manifest.workspace_schema_version > WORKSPACE_SCHEMA_VERSION) {
    throw new AppError({
      code: 'WORKSPACE_INCOMPATIBLE',
      message: `Bundle schema version ${manifest.workspace_schema_version} is newer than runtime version ${WORKSPACE_SCHEMA_VERSION}`,
      retryable: false,
      operation: 'workspace.import',
    });
  }

  const recordsPath = assertBundlePath(root, manifest.records_file);
  const recordsBuf = readFileSync(recordsPath);
  const actualRecordsDigest = `sha256:${sha256Hex(recordsBuf)}`;
  if (actualRecordsDigest !== manifest.records_digest) {
    throw new AppError({
      code: 'ARTIFACT_CONFLICT',
      message: `Bundle records digest mismatch: expected ${manifest.records_digest}, got ${actualRecordsDigest}`,
      retryable: false,
      operation: 'workspace.import',
    });
  }

  const verifiedArtifacts: Array<{ entry: BundleManifest['artifacts'][number]; buf: Buffer }> = [];
  for (const entry of manifest.artifacts) {
    const abs = assertBundlePath(root, entry.relative_path);
    if (!existsSync(abs)) {
      throw new AppError({
        code: 'NOT_FOUND',
        message: `Missing artifact blob in bundle: ${entry.relative_path}`,
        retryable: false,
        operation: 'workspace.import',
      });
    }
    const buf = readFileSync(abs);
    const actualDigest = `sha256:${sha256Hex(buf)}`;
    if (actualDigest !== entry.digest) {
      throw new AppError({
        code: 'ARTIFACT_CONFLICT',
        message: `Checksum mismatch for artifact ${entry.artifact_id}`,
        retryable: false,
        operation: 'workspace.import',
      });
    }
    verifiedArtifacts.push({ entry, buf });
  }

  const rawText = recordsBuf.toString('utf8').trim();
  const originRecords = rawText
    ? rawText.split('\n').map((line) => JSON.parse(line) as RecordEnvelope<unknown> & { digest: string })
    : [];

  const importReceiptId = `imp_${randomUUID()}`;
  const connectionMap = params.connectionMapping ?? {};
  const mappedRecords: ImportReceipt['mapped_records'] = [];
  const originRecordToTarget = new Map<string, string>();
  const artifactIdMap = new Map<string, string>();

  params.workspace.db.transaction(() => {
    for (const { entry, buf } of verifiedArtifacts) {
      const targetMode: DataMode = entry.source_mode === 'synthetic' ? 'synthetic' : 'imported';
      const stored = params.workspace.artifacts.writeArtifact({
        subdir: 'artifacts',
        group_id: importReceiptId,
        file_name: `${entry.artifact_id}_${entry.relative_path.split('/').pop() ?? 'blob.dat'}`,
        content: buf,
        mime_type: entry.mime_type,
        source_mode: targetMode,
        creator: `import:${CORE_VERSION}`,
      });
      artifactIdMap.set(entry.artifact_id, stored.artifact_id);
    }

    for (const rec of originRecords) {
      const existing = params.workspace.db.get<{
        origin_digest: string;
        target_record_id: string;
        target_revision: number;
      }>(
        `SELECT origin_digest, target_record_id, target_revision FROM origin_imports
         WHERE workspace_id = ? AND origin_workspace_id = ? AND origin_record_id = ? AND origin_revision = ?`,
        [params.workspace.workspaceId, manifest.origin_workspace_id, rec.id, rec.revision]
      );

      if (existing) {
        if (existing.origin_digest !== rec.digest) {
          throw new AppError({
            code: 'ARTIFACT_CONFLICT',
            message: `Origin record ${rec.id} rev ${rec.revision} from workspace ${manifest.origin_workspace_id} has conflicting digest`,
            retryable: false,
            operation: 'workspace.import',
          });
        }
        originRecordToTarget.set(rec.id, existing.target_record_id);
        mappedRecords.push({
          origin_record_id: rec.id,
          origin_revision: rec.revision,
          origin_digest: rec.digest,
          target_record_id: existing.target_record_id,
          target_revision: existing.target_revision,
          kind: rec.kind,
          action: 'dedup_noop',
        });
        continue;
      }

      const priorTarget = params.workspace.db.get<{ target_record_id: string; max_rev: number }>(
        `SELECT target_record_id, MAX(target_revision) AS max_rev FROM origin_imports
         WHERE workspace_id = ? AND origin_workspace_id = ? AND origin_record_id = ?
         GROUP BY target_record_id`,
        [params.workspace.workspaceId, manifest.origin_workspace_id, rec.id]
      );

      const targetId = priorTarget?.target_record_id ?? originRecordToTarget.get(rec.id) ?? `${rec.kind}_imp_${randomUUID()}`;
      const expectedRev = priorTarget?.max_rev ?? 0;
      const mappedScope = rec.scope
        ? {
            ...rec.scope,
            connection_id: connectionMap[rec.scope.connection_id] ?? `import:${rec.scope.connection_id}`,
          }
        : undefined;
      const targetMode: DataMode = rec.source_mode === 'synthetic' ? 'synthetic' : 'imported';

      const saved = params.workspace.records.saveRevision({
        kind: rec.kind as RecordKind,
        id: targetId,
        expected_revision: expectedRev,
        created_by: 'import',
        scope: mappedScope,
        source_mode: targetMode,
        evidence_refs: rec.evidence_refs,
        origin: {
          workspace_id: manifest.origin_workspace_id,
          record_id: rec.id,
          revision: rec.revision,
          digest: rec.digest,
          source_mode: rec.source_mode,
          ...(rec.scope?.connection_id ? { connection_id: rec.scope.connection_id } : {}),
          import_receipt_id: importReceiptId,
        },
        body: rec.body,
      });

      originRecordToTarget.set(rec.id, targetId);
      params.workspace.db.run(
        `INSERT INTO origin_imports
         (workspace_id, origin_workspace_id, origin_record_id, origin_revision, origin_digest, target_record_id, target_revision, kind, import_receipt_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          params.workspace.workspaceId,
          manifest.origin_workspace_id,
          rec.id,
          rec.revision,
          rec.digest,
          targetId,
          saved.envelope.revision,
          rec.kind,
          importReceiptId,
        ]
      );

      mappedRecords.push({
        origin_record_id: rec.id,
        origin_revision: rec.revision,
        origin_digest: rec.digest,
        target_record_id: targetId,
        target_revision: saved.envelope.revision,
        kind: rec.kind,
        action: 'imported',
      });
    }

    for (const ds of manifest.datasets) {
      const targetDatasetId = `ds_imp_${sha256Hex(`${manifest.origin_workspace_id}:${ds.dataset_id}`).slice(0, 16)}`;
      const mappedSnapshotId = originRecordToTarget.get(ds.snapshot_id) ?? ds.snapshot_id;
      const mappedRaw = ds.raw_artifact_id ? (artifactIdMap.get(ds.raw_artifact_id) ?? null) : null;
      const mappedNorm = ds.normalized_artifact_id ? (artifactIdMap.get(ds.normalized_artifact_id) ?? null) : null;
      params.workspace.db.run(
        `INSERT OR IGNORE INTO datasets
         (workspace_id, dataset_id, snapshot_id, recipe_id, recipe_version, query_digest, manifest_json, raw_artifact_id, normalized_artifact_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          params.workspace.workspaceId,
          targetDatasetId,
          mappedSnapshotId,
          ds.recipe_id,
          ds.recipe_version,
          ds.query_digest,
          JSON.stringify(ds.manifest),
          mappedRaw,
          mappedNorm,
          new Date().toISOString(),
        ]
      );
    }
  });

  return {
    import_receipt_id: importReceiptId,
    imported_at: new Date().toISOString(),
    origin_workspace_id: manifest.origin_workspace_id,
    origin_source_modes: manifest.source_modes,
    bundle_digest: canonicalDigest(manifest),
    connection_mapping: connectionMap,
    mapped_records: mappedRecords,
    excluded_secrets_and_grants: true,
  };
}
