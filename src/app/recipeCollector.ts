import { randomUUID } from 'node:crypto';
import type { DataMode, Scope, Window } from '../contracts/common.ts';
import type { DatasetManifest } from '../contracts/evidence.ts';
import { AppError } from '../contracts/errors.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { getRecipe } from '../domain/recipes.ts';
import type { GoogleAdsProvider } from '../providers/types.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import { currentVersions } from '../version.ts';

function buildRowKey(row: Record<string, unknown>, grainKeys: string[], fallbackIndex: number): string {
  const vals = grainKeys.map((k) => row[k]);
  if (vals.every((v) => v === undefined || v === null)) return `idx:${fallbackIndex}`;
  return JSON.stringify(vals);
}

/** The query a recipe sends for this scope and window. The same text is handed out for another tool to run. */
export function compileRecipeQuery(recipeId: string, scope: Scope, window: Window): string {
  const recipe = getRecipe(recipeId);
  return recipe.compileQuery({ window: recipe.requires_date_window ? window : undefined, campaignIds: scope.campaign_ids });
}

export async function collectSingleRecipe(params: {
  ws: WorkspaceDb;
  provider: GoogleAdsProvider;
  sourceMode: DataMode;
  snapshotId: string;
  scope: Scope;
  recipeId: string;
  window: Window;
  currency: string;
}): Promise<{
  manifest: DatasetManifest;
  normRows: Record<string, unknown>[];
  errorSummary?: string;
}> {
  const { ws, provider, sourceMode, snapshotId, scope, recipeId, window, currency } = params;
  const recipe = getRecipe(recipeId);
  const compiledQuery = compileRecipeQuery(recipeId, scope, window);
  const datasetId = `ds_${randomUUID().slice(0, 12)}`;
  const acqStart = new Date().toISOString();

  let pageToken: string | undefined;
  let pagesFetched = 0;
  let cursorExhausted = false;
  let cacheHit = false;
  let originalAcquiredAt = acqStart;
  let lastRequestId: string | null = null;
  const rawRows: Record<string, unknown>[] = [];
  const normRows: Record<string, unknown>[] = [];
  const seenKeys = new Set<string>();
  let recipeStatus: DatasetManifest['collector_status'] = 'complete';
  let errorSummary: string | undefined;

  try {
    while (true) {
      let page;
      let attempts = 0;
      while (true) {
        attempts += 1;
        try {
          page = await provider.search_page({
            scope,
            query: compiledQuery,
            page_token: pageToken,
            freshness: 'bypass_cache',
          });
          break;
        } catch (err) {
          const retryable = err instanceof AppError && err.workbenchError.retryable;
          if (!retryable || attempts >= 3) throw err;
        }
      }

      pagesFetched += 1;
      cacheHit = page.cache_hit;
      originalAcquiredAt = page.original_acquired_at;
      lastRequestId = page.request_id;
      for (let i = 0; i < page.normalized_rows.length; i++) {
        const nRow = page.normalized_rows[i]!;
        const gKey = buildRowKey(nRow, recipe.grain_keys, normRows.length);
        if (seenKeys.has(gKey)) continue;
        seenKeys.add(gKey);
        rawRows.push(page.raw_rows[i]!);
        normRows.push(nRow);
      }

      if (!page.next_page_token) {
        cursorExhausted = true;
        break;
      }
      pageToken = page.next_page_token;
    }
  } catch (err) {
    const code = err instanceof AppError ? err.workbenchError.code : 'TRANSIENT_PROVIDER_ERROR';
    recipeStatus = code === 'UNSUPPORTED_CAPABILITY' ? 'unsupported' : (rawRows.length > 0 ? 'partial' : 'failed');
    errorSummary = err instanceof Error ? err.message : String(err);
  }

  const rawArt = ws.artifacts.writeJsonlArtifact({
    subdir: 'evidence',
    group_id: snapshotId,
    file_name: `${recipeId}_raw.jsonl`,
    rows: rawRows,
    source_mode: sourceMode,
    creator: 'ads_collect',
  });
  const normArt = ws.artifacts.writeJsonlArtifact({
    subdir: 'evidence',
    group_id: snapshotId,
    file_name: `${recipeId}_normalized.jsonl`,
    rows: normRows,
    source_mode: sourceMode,
    creator: 'ads_collect',
  });

  const manifest: DatasetManifest = {
    dataset_id: datasetId,
    snapshot_id: snapshotId,
    recipe_id: recipeId,
    recipe_version: recipe.version,
    query: compiledQuery,
    query_digest: canonicalDigest({ recipe_id: recipeId, version: recipe.version, query: compiledQuery }),
    resource: recipe.resource,
    api_version: provider.apiVersion,
    parameters: { window, campaign_ids: scope.campaign_ids ?? null },
    dimensions: recipe.dimensions,
    metrics: recipe.metrics.map((m) => ({
      name: m.name,
      unit: m.unit,
      ...(m.unit === 'micros' || m.unit === 'major_currency' ? { currency } : {}),
    })),
    grain_keys: recipe.grain_keys,
    date_basis: recipe.date_basis,
    acquired_from: acqStart,
    acquired_to: new Date().toISOString(),
    data_through: window.end,
    cache: { hit: cacheHit, original_acquired_at: originalAcquiredAt },
    collector_status: recipeStatus,
    pages_fetched: pagesFetched,
    cursor_exhausted: cursorExhausted,
    imposed_limit: recipe.imposed_limit,
    rows_returned: normRows.length,
    source_visibility: recipeStatus === 'complete' ? 'complete' : recipeStatus === 'unsupported' ? 'unknown' : 'partial',
    visibility_reasons: recipeStatus === 'complete' ? [] : [recipeStatus === 'unsupported' ? 'permission' : 'provider_failure'],
    reconciliation: null,
    artifacts: [
      { artifact_id: rawArt.artifact_id, role: 'raw', encoding: 'utf8-jsonl', digest: rawArt.digest, size_bytes: rawArt.size_bytes },
      { artifact_id: normArt.artifact_id, role: 'normalized', encoding: 'utf8-jsonl', digest: normArt.digest, size_bytes: normArt.size_bytes },
    ],
    digest: normArt.digest,
    source: {
      provider: sourceMode === 'synthetic' ? 'synthetic_google_ads' : 'google_ads',
      endpoint_or_document: `googleAds:search/${recipe.resource}`,
      acquired_at: acqStart,
      ...(lastRequestId ? { request_id: lastRequestId } : {}),
      source_mode: sourceMode,
      scope,
    },
    versions: currentVersions(sourceMode === 'synthetic' ? 'synthetic-google-ads-v26' : 'google-ads-v26'),
    ...(errorSummary ? { error_summary: errorSummary } : {}),
  };

  ws.saveDataset(manifest, rawArt.artifact_id, normArt.artifact_id);
  return { manifest, normRows, errorSummary };
}
