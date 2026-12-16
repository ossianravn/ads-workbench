import { randomUUID } from 'node:crypto';
import { WindowSchema, type Scope } from '../contracts/common.ts';
import type { DatasetManifest, SnapshotBody } from '../contracts/evidence.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsImportInput, AdsQueryInput } from '../contracts/mcpCore.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { changeEventsFromRows } from '../domain/changeEvents.ts';
import { columnTargets, mapImportedRows, selectedButAbsent } from '../domain/importMapping.ts';
import { executeDatasetQuery } from '../domain/queryEngine.ts';
import { RECIPES } from '../domain/recipes.ts';
import { normalizeGoogleAdsRow } from '../providers/google-ads/normalize.ts';
import { parseImportFiles } from '../providers/import/parts.ts';
import { currentVersions } from '../version.ts';
import type { AppContext } from './context.ts';
import { importKeywords } from './keywordImport.ts';

/** Row counts at which reporting tools commonly cap an answer. An answer of exactly this size gets a warning. */
const ROW_CAPS = new Set([50, 100, 200, 250, 500, 1000, 2000, 5000, 10000]);

export async function handleImport(ctx: AppContext, input: AdsImportInput): Promise<ResultEnvelope<unknown>> {
  if (input.kind === 'research') return importKeywords(ctx, input);
  const ws = ctx.requireWorkspace(input.workspace_id);
  const digest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_import', input.request_id, digest);
  if (cached) return cached;

  const mapping = (input.mapping ?? {}) as { decimal_separator?: '.' | ','; delimiter?: string; numeric_columns?: string[]; recipe_id?: string; columns?: Record<string, string>; currency?: string; truncated?: boolean };
  const parseOpts = { decimal_separator: mapping.decimal_separator, delimiter: mapping.delimiter, numeric_columns: mapping.numeric_columns };
  // A file filed under one of the review's recipes is mapped to that recipe's field names, so its metric columns are numbers.
  const reviewRecipe = input.kind === 'ads_export' && mapping.recipe_id && RECIPES[mapping.recipe_id] ? mapping.recipe_id : null;
  const files = [input.source_path, ...(input.more_source_paths ?? [])];
  let parsed = parseImportFiles(files, parseOpts);
  if (reviewRecipe && parsed.format === 'csv') {
    const metricColumns = Object.entries(columnTargets(parsed.headers, mapping.columns)).filter(([, target]) => target.startsWith('metrics.')).map(([header]) => header);
    if (metricColumns.length > 0) parsed = parseImportFiles(files, { ...parseOpts, numeric_columns: [...(mapping.numeric_columns ?? []), ...metricColumns] });
  }
  const prior = input.snapshot_id ? ws.records.getRevision<SnapshotBody>('snapshot', input.snapshot_id) : null;
  if (input.snapshot_id && !prior) {
    throw new AppError({ code: 'NOT_FOUND', message: `Snapshot not found: ${input.snapshot_id}`, retryable: false, operation: 'ads_import' });
  }
  if (prior && input.scope) ctx.assertScopeMatchesWorkspace(prior.body.scope, input.scope);
  // The period an answer covers, when the caller says so (ads_collect with freshness queries_only hands it out).
  const given = (input.manifest ?? {}) as { query?: unknown; window?: unknown };
  const window = WindowSchema.safeParse(given.window).data ?? null;
  const priorWindow = prior?.body.windows[0] ?? null;
  if (window && priorWindow && (window.start !== priorWindow.start || window.end !== priorWindow.end)) {
    throw new AppError({ code: 'INVALID_INPUT', message: `Snapshot ${prior!.id} holds answers for ${priorWindow.start} to ${priorWindow.end}; this one covers ${window.start} to ${window.end}. Import another period into a snapshot of its own.`, retryable: false, operation: 'ads_import' });
  }

  const importId = `imp_${randomUUID().slice(0, 12)}`;
  const rawArt = ws.artifacts.writeJsonlArtifact({
    subdir: 'evidence',
    group_id: importId,
    file_name: 'imported_raw.jsonl',
    rows: parsed.raw_rows,
    source_mode: 'imported',
    creator: 'ads_import',
  });

  if (parsed.ambiguous_locale && !mapping.decimal_separator) {
    return okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: 'needs_input',
      summary: `Ambiguous locale decimal formatting detected in column '${parsed.ambiguous_locale.column}'. Confirm decimal_separator in mapping.`,
      source_modes: ['imported'],
      data: {
        format: parsed.format,
        headers: parsed.headers,
        row_count: parsed.raw_rows.length,
        raw_artifact_id: rawArt.artifact_id,
        ambiguous_locale: parsed.ambiguous_locale,
        proposed_mapping: { decimal_separator: parsed.ambiguous_locale.proposed_decimal_separator },
      },
      refs: [{ artifact_id: rawArt.artifact_id }],
      next_actions: [{ action: 'ads_import(mapping={decimal_separator})', reason: 'Resolve ambiguous numeric locale before committing normalized dataset.' }],
    });
  }

  // A JSON answer spells fields as the API or another tool does (camelCase, nested or flat); the review reads snake_case paths.
  const jsonAnswer = Boolean(reviewRecipe) && parsed.format !== 'csv';
  // Two identical rows are one row read twice (parts that overlap), but only where a row names what it is about:
  // a setting, or a figure for one date. A figure without a date repeats rightly when its query was split by day.
  const recipe = reviewRecipe ? RECIPES[reviewRecipe]! : null;
  const rowsAreDistinct = Boolean(recipe) && (recipe!.category === 'config' || recipe!.dimensions.some((d) => d === 'segments.date' || d.endsWith('.resource_name')));
  const seenRows = new Set<string>();
  const firstSight = (row: Record<string, unknown>) => { if (!rowsAreDistinct) return true; const key = canonicalDigest(row); return seenRows.has(key) ? false : Boolean(seenRows.add(key)); };
  const reviewRows = jsonAnswer ? parsed.normalized_rows.map(normalizeGoogleAdsRow).filter(firstSight) : parsed.normalized_rows;
  const repeats = parsed.normalized_rows.length - reviewRows.length;
  const reviewHeaders = jsonAnswer ? [...new Set(reviewRows.flatMap((row) => Object.keys(row)))] : parsed.headers;
  const mapped = reviewRecipe ? mapImportedRows(reviewRows, reviewHeaders, reviewRecipe, mapping.columns) : null;
  // A JSON answer with no rows is a query that returned nothing, which is itself evidence (no changes, no conversions).
  const emptyAnswer = jsonAnswer && reviewRows.length === 0;
  if (mapped && mapped.missing_fields.length > 0 && !emptyAnswer) {
    return okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: 'needs_input',
      summary: `Not imported: the review reads ${mapped.missing_fields.join(', ')} from '${reviewRecipe}', and this file has no column for ${mapped.missing_fields.length === 1 ? 'it' : 'them'}.`,
      source_modes: ['imported'],
      data: { format: parsed.format, headers: parsed.headers, row_count: parsed.raw_rows.length, recipe_id: reviewRecipe, missing_fields: mapped.missing_fields, applied_columns: mapped.applied_columns },
      refs: [{ artifact_id: rawArt.artifact_id }],
      next_actions: [{ action: 'ads_import(mapping={columns})', reason: 'Name the file column that holds each missing field, or export the report again with that column added.' }],
    });
  }

  const normArt = ws.artifacts.writeJsonlArtifact({
    subdir: 'evidence',
    group_id: importId,
    file_name: 'imported_normalized.jsonl',
    rows: mapped?.rows ?? parsed.normalized_rows,
    source_mode: 'imported',
    creator: 'ads_import',
  });

  const scope: Scope = input.scope ?? prior?.body.scope ?? { connection_id: 'import-default', customer_id: `import:${randomUUID().slice(0, 8)}` };
  const datasetId = `ds_imp_${randomUUID().slice(0, 10)}`;
  const snapshotId = prior?.id ?? `snap_imp_${randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  // The caller knows whether the tool that produced the file cut the answer short; the file cannot show it.
  const rowCount = parsed.normalized_rows.length;
  const asked = /\bLIMIT (\d+)\s*$/i.exec(typeof given.query === 'string' ? given.query : '')?.[1];
  // A query that asks for that many rows itself got what it asked for.
  const roundCount = jsonAnswer && mapping.truncated !== true && ROW_CAPS.has(rowCount) && Number(asked) !== rowCount;
  const partialReasons = [...parsed.partial_reasons.filter((r) => r !== 'collector_limit' || Number(asked) !== rowCount), ...(mapping.truncated === true ? ['collector_limit'] : [])];
  const partial = partialReasons.length > 0;

  const manifest: DatasetManifest = {
    dataset_id: datasetId,
    snapshot_id: snapshotId,
    recipe_id: mapping.recipe_id ?? `import_${input.kind}`,
    recipe_version: '1.0.0',
    query: typeof given.query === 'string' && given.query ? given.query : `import:${input.source_path}`,
    query_digest: canonicalDigest({ source: files.length > 1 ? files : input.source_path, format: parsed.format }),
    resource: input.kind,
    parameters: input.manifest ?? {},
    dimensions: mapped?.headers ?? parsed.headers,
    metrics: [],
    grain_keys: (mapped?.headers ?? parsed.headers).slice(0, 2),
    date_basis: null,
    acquired_from: now,
    acquired_to: now,
    data_through: window?.end ?? null,
    cache: { hit: false, original_acquired_at: now },
    collector_status: partial ? 'partial' : 'complete',
    pages_fetched: parsed.envelopes_meta?.envelope_count ?? 1,
    cursor_exhausted: !(parsed.envelopes_meta && parsed.envelopes_meta.next_page_tokens.length > 0),
    imposed_limit: null,
    rows_returned: reviewRows.length,
    source_visibility: partial ? 'partial' : 'unknown',
    visibility_reasons: partialReasons as DatasetManifest['visibility_reasons'],
    reconciliation: null,
    artifacts: [
      { artifact_id: rawArt.artifact_id, role: 'raw', encoding: 'utf8-jsonl', digest: rawArt.digest, size_bytes: rawArt.size_bytes },
      { artifact_id: normArt.artifact_id, role: 'normalized', encoding: 'utf8-jsonl', digest: normArt.digest, size_bytes: normArt.size_bytes },
    ],
    digest: normArt.digest,
    source: {
      provider: 'import',
      endpoint_or_document: input.source_path,
      acquired_at: now,
      source_mode: 'imported',
      scope,
      limitations: partial
        ? [mapping.truncated === true ? 'The tool that produced this file cut the answer short, so rows are missing.' : 'Imported file carries partial coverage or rejected rows.']
        : ['Imported file does not independently prove complete live account state.'],
    },
    versions: currentVersions('import'),
  };

  ws.saveDataset(manifest, rawArt.artifact_id, normArt.artifact_id);

  // Reports imported for review share one snapshot, which is what ads_analyze reads. A later file for the same recipe replaces the earlier one.
  let reviewable: string[] | undefined;
  if (input.kind === 'ads_export') {
    const datasets = [...(prior?.body.datasets ?? []).filter((d) => d.recipe_id !== manifest.recipe_id), manifest];
    const currency = mapping.currency && /^[A-Z]{3}$/.test(mapping.currency) ? mapping.currency : prior?.body.currency;
    ws.records.saveRevision<SnapshotBody>({
      kind: 'snapshot',
      id: snapshotId,
      expected_revision: prior?.revision ?? 0,
      created_by: 'service',
      scope,
      source_mode: 'imported',
      evidence_refs: datasets.map((d) => ({ snapshot_id: snapshotId, dataset_id: d.dataset_id })),
      body: {
        purpose: prior?.body.purpose ?? 'Imported reports',
        scope,
        windows: priorWindow ? prior!.body.windows : window ? [window] : [],
        profile_revision: prior?.body.profile_revision ?? 1,
        started_at: prior?.body.started_at ?? now,
        completed_at: now,
        observation_cutoff: now,
        versions: currentVersions('import'),
        status: datasets.some((d) => d.collector_status !== 'complete') ? 'partial' : 'complete',
        datasets,
        configuration_observations: [],
        concurrent_changes: manifest.recipe_id === 'recent_changes' ? changeEventsFromRows(mapped?.rows ?? []) : prior?.body.concurrent_changes ?? [],
        config_drift_detected: false,
        ...(currency ? { currency } : {}),
      },
    });
    reviewable = datasets.map((d) => d.recipe_id).filter((id) => Boolean(RECIPES[id]));
  }

  const absent = mapped && typeof given.query === 'string' ? selectedButAbsent(given.query, mapped.rows) : [];
  const absentNote = absent.length > 0
    ? [`No row of this answer holds ${absent.join(', ')}, which the query asked for. Google leaves out a field without a value, but some tools drop every field that holds a list. A check that needs such a field says so instead of judging it.${absent.some((field) => field.includes('responsive_search_ad')) ? " The answer to 'ad_text_performance' holds the same ad texts, one per row." : ''}`]
    : [];

  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    status: partial ? 'partial' : 'completed',
    summary: `Imported ${reviewRows.length} row(s) (${parsed.format}) into dataset ${datasetId} (${parsed.rejected_rows.length} rejected${repeats > 0 ? `, ${repeats} repeated row(s) dropped` : ''}).${mapping.truncated === true ? ' Marked as cut short: checks that read it run on part of the data.' : ''}${roundCount ? ` Exactly ${parsed.normalized_rows.length} rows is where tools often cut an answer: check that this one is whole, and if it is not, get the rest or import it again with mapping.truncated: true.` : ''}${emptyAnswer ? ` The review reads an empty answer as Google returning nothing for '${reviewRecipe}'.` : ''}${reviewable ? ` Snapshot ${snapshotId} now holds ${reviewable.length} report(s) the review can read${reviewable.length > 0 ? `: ${reviewable.join(', ')}` : '; pass mapping.recipe_id to file a report under the recipe it stands in for'}.` : ''}`,
    source_modes: ['imported'],
    data: { dataset_id: datasetId, snapshot_id: snapshotId, format: parsed.format, scope, manifest, rejected_rows: parsed.rejected_rows, envelopes_meta: parsed.envelopes_meta, ...(mapped ? { applied_columns: mapped.applied_columns } : {}), ...(reviewable ? { reviewable_recipes: reviewable } : {}), ...(absent.length > 0 ? { absent_fields: absent } : {}) },
    refs: [{ dataset_id: datasetId, artifact_id: normArt.artifact_id }, ...(reviewable ? [{ snapshot_id: snapshotId }] : [])],
    limitations: [...(manifest.source.limitations ?? []), ...absentNote],
  });
  ws.jobs.saveIdempotency('ads_import', input.request_id, digest, resp);
  return resp;
}

export async function handleQuery(ctx: AppContext, input: AdsQueryInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const ds = ws.getDataset(input.dataset_id);
  if (!ds || !ds.normalized_artifact_id) {
    throw new AppError({ code: 'NOT_FOUND', message: `Dataset not found: ${input.dataset_id}`, retryable: false, operation: 'ads_query' });
  }
  const rows = ws.artifacts.readJsonlRows<Record<string, unknown>>(ds.normalized_artifact_id);
  const queried = executeDatasetQuery({ workspaceId: ws.workspaceId, manifest: ds.manifest, rows, input });

  return okEnvelope({
    workspace_id: ws.workspaceId,
    summary: `Returned ${queried.rows.length} of ${queried.total_matching} row(s) from dataset ${ds.dataset_id} (${ds.recipe_id}).`,
    source_modes: [ds.manifest.source.source_mode],
    data: {
      dataset_id: ds.dataset_id,
      recipe_id: ds.recipe_id,
      columns: queried.columns,
      rows: queried.rows,
      total_matching: queried.total_matching,
      next_cursor: queried.next_cursor,
      units: queried.units,
      query_ref: queried.query_ref,
      coverage: {
        collector_status: ds.manifest.collector_status,
        source_visibility: ds.manifest.source_visibility,
        rows_in_dataset: ds.manifest.rows_returned,
      },
    },
    refs: [{ dataset_id: ds.dataset_id, snapshot_id: ds.snapshot_id }],
  });
}
