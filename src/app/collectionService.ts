import { randomUUID } from 'node:crypto';
import type { EvidenceRef } from '../contracts/common.ts';
import type { DatasetManifest, SnapshotBody } from '../contracts/evidence.ts';
import { AppError, errorEnvelope, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsCollectInput } from '../contracts/mcpCore.ts';
import { computeVisibleQueryCoverage } from '../domain/analysisMetrics.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { changeEventsFromRows } from '../domain/changeEvents.ts';
import { getRecipe, RECIPES } from '../domain/recipes.ts';
import { currentVersions } from '../version.ts';
import { handleCollectQueries } from './collectQueries.ts';
import type { AppContext } from './context.ts';
import { failJobOnThrow } from './jobSupport.ts';
import { collectSingleRecipe } from './recipeCollector.ts';

export async function handleCollect(ctx: AppContext, input: AdsCollectInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const inputDigest = canonicalDigest(input);

  // Checked before a job exists: a misspelled recipe id is a bad request, not a failed collection.
  const unknownRecipes = input.recipe_ids.filter((id) => !Object.hasOwn(RECIPES, id));
  if (unknownRecipes.length > 0) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Unknown recipe id(s): ${unknownRecipes.join(', ')}. Valid ids: ${Object.keys(RECIPES).join(', ')}.`,
      retryable: false,
      operation: 'ads_collect',
      field_errors: unknownRecipes.map((id) => ({ path: 'recipe_ids', message: `Unknown recipe id '${id}'` })),
    });
  }

  if (input.freshness === 'queries_only') return handleCollectQueries(ctx, input);

  if (input.freshness === 'reuse_snapshot') {
    const snap = input.existing_snapshot_id
      ? ws.records.getRevision<SnapshotBody>('snapshot', input.existing_snapshot_id)
      : ws.records.listHeads<SnapshotBody>({ kind: 'snapshot', scope: input.scope, limit: 1 }).items[0] ?? null;

    if (snap && snap.body.status === 'complete') {
      const covered = new Set(snap.body.datasets.filter((d) => d.collector_status === 'complete').map((d) => d.recipe_id));
      const missingRecipes = input.recipe_ids.filter((r) => !covered.has(r));
      if (missingRecipes.length === 0) {
        return okEnvelope({
          workspace_id: ws.workspaceId,
          request_id: input.request_id,
          summary: `Reused adequate saved snapshot ${snap.id} (${snap.body.datasets.length} datasets).`,
          source_modes: [snap.source_mode],
          data: { snapshot_id: snap.id, reused: true, snapshot: snap.body },
          refs: [{ snapshot_id: snap.id }],
        });
      }
      return okEnvelope({
        workspace_id: ws.workspaceId,
        request_id: input.request_id,
        status: 'needs_input',
        summary: `Saved snapshot ${snap.id} is missing recipe(s): ${missingRecipes.join(', ')}. Run ads_collect with freshness:'live'.`,
        source_modes: [snap.source_mode],
        data: { existing_snapshot_id: snap.id, missing_recipes: missingRecipes },
        next_actions: [{ action: 'ads_collect(freshness=live)', reason: 'Collect missing recipes into a fresh snapshot.' }],
      });
    }
    return okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: 'needs_input',
      summary: 'No matching complete snapshot exists to reuse; collect fresh evidence with freshness: live.',
      data: { missing_recipes: input.recipe_ids },
      next_actions: [{ action: 'ads_collect(freshness=live)', reason: 'Create an initial complete snapshot.' }],
    });
  }

  const { job, existing } = ws.jobs.createOrGetJob({
    kind: 'collect',
    scope: input.scope,
    request_id: input.request_id,
    input_digest: inputDigest,
    owner_instance_id: ctx.instanceId,
    steps_total: input.recipe_ids.length,
    payload: { input, completed_recipes: {}, snapshot_id: `snap_${randomUUID()}` },
  });

  if (existing && (job.state === 'completed' || job.state === 'partial')) {
    return okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: job.state === 'partial' ? 'partial' : 'completed',
      summary: `Returned existing collection job ${job.id} (${job.state}).`,
      data: job.result,
      refs: job.output_refs,
      job: { id: job.id, state: job.state, poll_after_ms: 0 },
    });
  }

  return runCollectionJob(ctx, ws.workspaceId, job.id);
}

export async function runCollectionJob(ctx: AppContext, workspaceId: string, jobId: string): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(workspaceId);
  return failJobOnThrow(ws, jobId, 'ads_collect', () => runCollectionJobBody(ctx, workspaceId, jobId));
}

async function runCollectionJobBody(ctx: AppContext, workspaceId: string, jobId: string): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(workspaceId);
  const job = ws.jobs.getJob(jobId);
  if (!job) {
    throw new AppError({ code: 'NOT_FOUND', message: `Collection job not found: ${jobId}`, retryable: false, operation: 'ads_collect.resume' });
  }

  const input = job.payload.input as AdsCollectInput;
  const snapshotId = String(job.payload.snapshot_id);
  const completedMap = (job.payload.completed_recipes as Record<string, DatasetManifest>) ?? {};
  const { provider, source_mode } = ctx.resolveGoogleAdsProvider(input.scope.connection_id);
  const primaryWindow = input.windows[0]!;
  const startedAt = job.started_at ?? new Date().toISOString();
  ws.jobs.updateJob(jobId, { state: 'running', owner_instance_id: ctx.instanceId, started_at: startedAt });

  const acctRow = ws.listAccounts(input.scope.connection_id).find((a) => a.customer_id === input.scope.customer_id);
  const currency = acctRow?.currency ?? 'DKK';
  const timezone = acctRow?.timezone ?? 'Europe/Copenhagen';

  const configObservations: SnapshotBody['configuration_observations'] = [];
  const startCfgPage = await provider.search_page({
    scope: input.scope,
    query: getRecipe('campaign_configuration').compileQuery({ campaignIds: input.scope.campaign_ids }),
    freshness: 'bypass_cache',
  }).catch(() => null);
  if (startCfgPage) {
    configObservations.push({
      observed_at: startCfgPage.observed_at,
      phase: 'start',
      resource_type: 'campaign',
      fingerprint: canonicalDigest(startCfgPage.normalized_rows),
      summary: `${startCfgPage.normalized_rows.length} campaign configuration rows observed at start.`,
    });
  }

  const datasets: DatasetManifest[] = [];
  const rowsByRecipe = new Map<string, Record<string, unknown>[]>();
  const failedRecipes: Array<{ recipe_id: string; error: string }> = [];
  let stepsCompleted = 0;

  for (const recipeId of input.recipe_ids) {
    if (ws.jobs.getJob(jobId)?.cancellation_requested) break;
    if (completedMap[recipeId]) {
      const m = completedMap[recipeId]!;
      datasets.push(m);
      const normRef = m.artifacts.find((a) => a.role === 'normalized');
      if (normRef) rowsByRecipe.set(recipeId, ws.artifacts.readJsonlRows(normRef.artifact_id));
      stepsCompleted += 1;
      continue;
    }

    const res = await collectSingleRecipe({
      ws,
      provider,
      sourceMode: source_mode,
      snapshotId,
      scope: input.scope,
      recipeId,
      window: primaryWindow,
      currency,
    });
    datasets.push(res.manifest);
    rowsByRecipe.set(recipeId, res.normRows);
    if (res.errorSummary) failedRecipes.push({ recipe_id: recipeId, error: res.errorSummary });
    if (res.manifest.collector_status === 'complete') {
      completedMap[recipeId] = res.manifest;
      stepsCompleted += 1;
    }
    ws.jobs.updateJob(jobId, {
      steps_completed: stepsCompleted,
      checkpoint_refs: [{ snapshot_id: snapshotId, dataset_id: res.manifest.dataset_id }],
      payload: { ...job.payload, completed_recipes: completedMap },
    });
  }

  // Reconcile search_terms against campaign_daily
  const stManifest = datasets.find((d) => d.recipe_id === 'search_terms' && d.collector_status === 'complete');
  const campManifest = datasets.find((d) => d.recipe_id === 'campaign_daily' && d.collector_status === 'complete');
  if (stManifest && campManifest) {
    const cov = computeVisibleQueryCoverage({
      visibleSearchTermRows: rowsByRecipe.get('search_terms') ?? [],
      campaignDailyRows: rowsByRecipe.get('campaign_daily') ?? [],
      currency,
    });
    stManifest.reconciliation = {
      control_dataset_id: campManifest.dataset_id,
      status: cov.status,
      totals: [{ metric: 'metrics.cost_micros', unit: 'micros', currency, dataset_total: cov.visible_cost_micros, control_total: cov.campaign_cost_micros, residual: cov.residual_cost_micros, tolerance: '0' }],
      reasons: cov.status === 'residual_explained' ? ['privacy_filter'] : cov.status === 'negative_residual_anomaly' ? ['incompatible_grain'] : [],
      explanation: cov.explanation,
    };
    if (cov.status === 'residual_explained') {
      stManifest.source_visibility = 'partial';
      stManifest.visibility_reasons = ['privacy_filter'];
    }
    ws.saveDataset(stManifest, stManifest.artifacts.find((a) => a.role === 'raw')?.artifact_id ?? null, stManifest.artifacts.find((a) => a.role === 'normalized')?.artifact_id ?? null);
  }

  let configDrift = false;
  if (startCfgPage) {
    const endCfgPage = await provider.search_page({
      scope: input.scope,
      query: getRecipe('campaign_configuration').compileQuery({ campaignIds: input.scope.campaign_ids }),
      freshness: 'bypass_cache',
    }).catch(() => null);
    if (endCfgPage) {
      configDrift = canonicalDigest(endCfgPage.normalized_rows) !== configObservations[0]!.fingerprint;
      configObservations.push({ observed_at: endCfgPage.observed_at, phase: 'end', resource_type: 'campaign', fingerprint: canonicalDigest(endCfgPage.normalized_rows), summary: configDrift ? 'Configuration drift detected.' : 'No configuration drift.' });
    }
  }

  const recentChanges = changeEventsFromRows(rowsByRecipe.get('recent_changes') ?? []);

  const anyIncomplete = datasets.some((d) => d.collector_status === 'failed' || d.collector_status === 'partial');
  const allFailed = datasets.length > 0 && datasets.every((d) => d.collector_status === 'failed');
  const snapStatus: SnapshotBody['status'] = allFailed ? 'failed' : anyIncomplete ? 'partial' : 'complete';
  const now = new Date().toISOString();

  const savedSnap = ws.records.saveRevision({
    kind: 'snapshot',
    id: snapshotId,
    expected_revision: ws.records.getRevision('snapshot', snapshotId)?.revision ?? 0,
    created_by: 'service',
    scope: input.scope,
    source_mode,
    evidence_refs: datasets.map((d) => ({ snapshot_id: snapshotId, dataset_id: d.dataset_id })),
    body: {
      purpose: input.question,
      scope: input.scope,
      windows: input.windows,
      profile_revision: input.profile_ref.revision ?? 1,
      started_at: startedAt,
      completed_at: now,
      observation_cutoff: now,
      versions: currentVersions(source_mode === 'synthetic' ? 'synthetic-google-ads-v26' : 'google-ads-v26'),
      status: snapStatus,
      datasets,
      configuration_observations: configObservations,
      concurrent_changes: recentChanges,
      config_drift_detected: configDrift,
      currency,
      timezone,
    },
    status: snapStatus,
  });

  const refs: EvidenceRef[] = [{ snapshot_id: savedSnap.envelope.id, record_id: savedSnap.envelope.id, revision: savedSnap.envelope.revision }];
  const jobState = snapStatus === 'complete' ? 'completed' : snapStatus === 'partial' ? 'partial' : 'failed';
  const resultPayload = { snapshot_id: savedSnap.envelope.id, revision: savedSnap.envelope.revision, status: snapStatus, datasets: datasets.map((d) => ({ dataset_id: d.dataset_id, recipe_id: d.recipe_id, rows_returned: d.rows_returned, pages_fetched: d.pages_fetched, collector_status: d.collector_status, source_visibility: d.source_visibility, reconciliation: d.reconciliation })), failed_recipes: failedRecipes };
  ws.jobs.updateJob(jobId, { state: jobState, completed_at: now, steps_completed: stepsCompleted, output_refs: refs, result: resultPayload });

  if (jobState === 'failed') {
    return errorEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      summary: `Collection failed for all requested recipes in snapshot ${savedSnap.envelope.id}.`,
      source_modes: [source_mode],
      refs,
      error: { code: 'TRANSIENT_PROVIDER_ERROR', message: failedRecipes.map((f) => `${f.recipe_id}: ${f.error}`).join('; '), retryable: true, operation: 'ads_collect', scope: input.scope },
    });
  }

  return okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    status: jobState === 'partial' ? 'partial' : 'completed',
    summary: `Collection ${snapStatus}: snapshot ${savedSnap.envelope.id} with ${datasets.length} dataset(s) (${failedRecipes.length} incomplete).`,
    source_modes: [source_mode],
    data: resultPayload,
    refs,
    limitations: failedRecipes.map((f) => `${f.recipe_id}: ${f.error}`),
    job: { id: jobId, state: jobState, poll_after_ms: 0 },
  });
}
