import { copyFileSync, existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import type { DataMode, Ref, Scope } from '../contracts/common.ts';
import { AppError } from '../contracts/errors.ts';
import { canonicalDigest, sha256Hex } from '../domain/canonical.ts';
import { SCHEMA_VERSION, WORKSPACE_SCHEMA_VERSION, currentVersions } from '../version.ts';
import type { WorkspaceDb } from './workspaceDb.ts';

export interface BundleManifest {
  bundle_schema_version: '1.0';
  workspace_schema_version: number;
  origin_workspace_id: string;
  exported_at: string;
  versions: ReturnType<typeof currentVersions>;
  source_modes: DataMode[];
  scopes: Scope[];
  credentials_and_grants_excluded: true;
  records_file: string;
  records_digest: string;
  artifacts: Array<{
    artifact_id: string;
    relative_path: string;
    mime_type: string;
    size_bytes: number;
    digest: string;
    source_mode: DataMode;
    creator: string;
  }>;
  datasets: Array<{
    dataset_id: string;
    snapshot_id: string;
    recipe_id: string;
    recipe_version: string;
    query_digest: string;
    manifest: Record<string, unknown>;
    raw_artifact_id: string | null;
    normalized_artifact_id: string | null;
  }>;
}

export function assertBundlePath(bundleRoot: string, relPath: string): string {
  if (relPath.startsWith('/') || relPath.includes('..') || /^[A-Za-z]:/.test(relPath)) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Bundle path escapes root: ${relPath}`,
      retryable: false,
      operation: 'workspace.import',
    });
  }
  const abs = resolve(bundleRoot, relPath);
  const rootReal = realpathSync(bundleRoot);
  if (abs !== bundleRoot && !abs.startsWith(bundleRoot + sep)) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Bundle path escapes root: ${relPath}`,
      retryable: false,
      operation: 'workspace.import',
    });
  }
  if (existsSync(abs)) {
    const stat = lstatSync(abs);
    if (stat.isSymbolicLink()) {
      throw new AppError({
        code: 'INVALID_INPUT',
        message: `Symlinks are prohibited in portable evidence bundles: ${relPath}`,
        retryable: false,
        operation: 'workspace.import',
      });
    }
    const real = realpathSync(abs);
    if (real !== rootReal && !real.startsWith(rootReal + sep)) {
      throw new AppError({
        code: 'INVALID_INPUT',
        message: `Resolved bundle path escapes root: ${relPath}`,
        retryable: false,
        operation: 'workspace.import',
      });
    }
  }
  return abs;
}

export function exportWorkspaceBundle(params: {
  workspace: WorkspaceDb;
  outputDir?: string;
  recordRefs?: Ref[];
  scope?: Scope;
}): { bundle_dir: string; manifest: BundleManifest; manifest_digest: string } {
  const bundleDir = resolve(
    params.outputDir ?? join(params.workspace.workspaceDir, 'exports', `bundle_${Date.now()}`)
  );
  mkdirSync(bundleDir, { recursive: true });

  let records = params.workspace.records.listRevisions();
  if (params.recordRefs && params.recordRefs.length > 0) {
    records = records.filter((rec) =>
      params.recordRefs!.some((ref) => ref.id === rec.id && (ref.revision === undefined || ref.revision === rec.revision))
    );
  }
  if (params.scope) {
    records = records.filter(
      (rec) => !rec.scope || (rec.scope.connection_id === params.scope!.connection_id && rec.scope.customer_id === params.scope!.customer_id)
    );
  }

  const recordsLines = records.map((r) => JSON.stringify(r)).join('\n');
  const recordsContent = recordsLines.length > 0 ? `${recordsLines}\n` : '';
  const recordsRel = 'records.jsonl';
  writeFileSync(join(bundleDir, recordsRel), recordsContent, 'utf8');
  const recordsDigest = `sha256:${sha256Hex(recordsContent)}`;

  const allArtifacts = params.workspace.artifacts.listMetadata();
  const exportedArtifacts: BundleManifest['artifacts'] = [];
  for (const art of allArtifacts) {
    if (!existsSync(art.absolute_path)) continue;
    const rel = `blobs/${art.artifact_id}/${art.relative_path.split('/').pop() ?? 'blob.dat'}`;
    const dest = join(bundleDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(art.absolute_path, dest);
    exportedArtifacts.push({
      artifact_id: art.artifact_id,
      relative_path: rel,
      mime_type: art.mime_type,
      size_bytes: art.size_bytes,
      digest: art.digest,
      source_mode: art.source_mode,
      creator: art.creator,
    });
  }

  const datasets = params.workspace.listDatasets().map((d) => ({
    dataset_id: d.dataset_id,
    snapshot_id: d.snapshot_id,
    recipe_id: d.recipe_id,
    recipe_version: d.recipe_version,
    query_digest: d.query_digest,
    manifest: d.manifest as unknown as Record<string, unknown>,
    raw_artifact_id: d.raw_artifact_id,
    normalized_artifact_id: d.normalized_artifact_id,
  }));

  const sourceModes = Array.from(new Set(records.map((r) => r.source_mode)));
  const scopeMap = new Map<string, Scope>();
  for (const rec of records) {
    if (rec.scope) scopeMap.set(`${rec.scope.connection_id}:${rec.scope.customer_id}`, rec.scope);
  }

  const manifest: BundleManifest = {
    bundle_schema_version: SCHEMA_VERSION,
    workspace_schema_version: WORKSPACE_SCHEMA_VERSION,
    origin_workspace_id: params.workspace.workspaceId,
    exported_at: new Date().toISOString(),
    versions: currentVersions(),
    source_modes: sourceModes,
    scopes: Array.from(scopeMap.values()),
    credentials_and_grants_excluded: true,
    records_file: recordsRel,
    records_digest: recordsDigest,
    artifacts: exportedArtifacts,
    datasets,
  };

  writeFileSync(join(bundleDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  writeFileSync(
    join(bundleDir, 'REPORT.md'),
    [
      '# Ads Workbench Portable Evidence Bundle',
      '',
      `- Origin workspace: \`${manifest.origin_workspace_id}\``,
      `- Exported at: \`${manifest.exported_at}\``,
      `- Source modes: ${manifest.source_modes.join(', ') || 'none'}`,
      `- Records included: ${records.length}`,
      `- Datasets included: ${datasets.length}`,
      `- Artifacts included: ${exportedArtifacts.length}`,
      '- Credentials, host execution grants, and active leases are excluded.',
      '',
      'To continue locally, import this directory with `ads_workspace(import)` or `cli.mjs workspace import`.',
    ].join('\n'),
    'utf8'
  );

  return { bundle_dir: bundleDir, manifest, manifest_digest: canonicalDigest(manifest) };
}
