import { randomUUID } from 'node:crypto';
import type { DataMode } from '../contracts/common.ts';
import type { DatasetManifest } from '../contracts/evidence.ts';
import type { KeywordEvidence } from '../contracts/planning.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import type { StoredArtifact } from '../store/artifactStore.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import { currentVersions } from '../version.ts';

export const KEYWORD_RECIPE = 'ccc_keyword_research';

export interface KeywordDatasetInput {
  group_id: string;
  creator: 'ads_research' | 'ads_import';
  source_mode: DataMode;
  provider: 'ccc26' | 'import';
  document: string;
  raw: StoredArtifact;
  rows: KeywordEvidence[];
  topics: string[];
  parameters: Record<string, unknown>;
  status: DatasetManifest['collector_status'];
  pages_fetched: number;
  acquired_from: string;
  reused: boolean;
  limitations: string[];
}

/** Saves researched keywords the same way whichever route they came by, so everything after it reads one shape. */
export function saveKeywordDataset(ws: WorkspaceDb, p: KeywordDatasetInput): { dataset_id: string; artifact_id: string; manifest: DatasetManifest } {
  const datasetId = `ds_res_${randomUUID().slice(0, 10)}`;
  const normArt = ws.artifacts.writeJsonlArtifact({ subdir: 'evidence', group_id: p.group_id, file_name: 'research_candidates.jsonl', rows: p.rows, source_mode: p.source_mode, creator: p.creator });
  const now = new Date().toISOString();
  const manifest: DatasetManifest = {
    dataset_id: datasetId,
    snapshot_id: p.group_id,
    recipe_id: KEYWORD_RECIPE,
    recipe_version: '1.0.0',
    query: `${p.provider}:${p.topics.join('|')}`,
    query_digest: canonicalDigest({ topics: p.topics, parameters: p.parameters }),
    resource: p.provider === 'ccc26' ? 'ccc26:keyword_research' : 'keyword_file',
    parameters: p.parameters,
    dimensions: ['candidate_id', 'original_text', 'normalized_text', 'fit_band', 'brand_classification', 'canonical_intent', 'network'],
    metrics: [{ name: 'monthly_search_volume', unit: 'count' }, { name: 'cpc', unit: 'major_currency' }, { name: 'competition', unit: 'index_0_100' }],
    grain_keys: ['candidate_id'],
    date_basis: null,
    acquired_from: p.acquired_from,
    acquired_to: now,
    data_through: null,
    cache: { hit: p.reused, original_acquired_at: now },
    collector_status: p.status,
    pages_fetched: p.pages_fetched,
    cursor_exhausted: p.status === 'complete',
    imposed_limit: null,
    rows_returned: p.rows.length,
    source_visibility: p.status === 'complete' ? 'complete' : 'partial',
    visibility_reasons: [],
    reconciliation: null,
    artifacts: [
      { artifact_id: p.raw.artifact_id, role: 'raw', encoding: 'utf8-jsonl', digest: p.raw.digest, size_bytes: p.raw.size_bytes },
      { artifact_id: normArt.artifact_id, role: 'normalized', encoding: 'utf8-jsonl', digest: normArt.digest, size_bytes: normArt.size_bytes },
    ],
    digest: normArt.digest,
    source: { provider: p.provider, endpoint_or_document: p.document, acquired_at: now, source_mode: p.source_mode, limitations: p.limitations },
    versions: currentVersions(p.provider),
  };
  ws.saveDataset(manifest, p.raw.artifact_id, normArt.artifact_id);
  return { dataset_id: datasetId, artifact_id: normArt.artifact_id, manifest };
}

/** The figures an answer about a keyword dataset reports. */
export function countKeywords(rows: KeywordEvidence[]) {
  const band = (b: KeywordEvidence['fit_band']) => rows.filter((r) => r.fit_band === b).length;
  return {
    candidate_count: rows.length,
    strong_count: band('strong'),
    possible_count: band('possible'),
    unclassified_count: band(null),
    filtered_out_count: band('filtered_out'),
    without_search_volume: rows.filter((r) => r.monthly_search_volume === null).length,
  };
}
