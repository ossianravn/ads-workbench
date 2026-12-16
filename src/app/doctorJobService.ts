import { release as osRelease } from 'node:os';
import type { DataMode } from '../contracts/common.ts';
import { AppError, errorEnvelope, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsDoctorInput, AdsJobInput } from '../contracts/mcpCore.ts';
import type { CapabilityOperation, CapabilityProfileBody } from '../contracts/profile.ts';
import { EXTENSION_REGISTRY } from '../domain/registry.ts';
import { currentVersions } from '../version.ts';
import type { AppContext } from './context.ts';
import { jobSummary } from './jobSupport.ts';

export async function handleDoctor(ctx: AppContext, input: AdsDoctorInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const scope = input.scope ?? ws.getSelectedScope() ?? undefined;
  const connId = scope?.connection_id ?? 'synthetic-default';
  const conn = ctx.dataStore.getConnection(connId);
  const probeKind = input.probe ?? (conn && conn.provider !== 'import' ? 'read' : 'configuration');
  const now = new Date().toISOString();
  const ops: CapabilityOperation[] = [];
  let sourceMode: DataMode = conn?.provider === 'synthetic' ? 'synthetic' : conn?.provider === 'import' ? 'imported' : 'live';

  if (conn && (conn.provider === 'google_ads' || conn.provider === 'synthetic')) {
    const { provider } = ctx.resolveGoogleAdsProvider(connId);
    sourceMode = provider.mode;
    const probe = await provider.probe_connection(connId);
    ops.push({
      id: 'google_ads.connection_probe',
      mode: 'read',
      state: probe.ok ? 'available' : 'unavailable',
      basis: probeKind === 'configuration' ? 'configured' : 'probed',
      scope,
      observed_at: now,
      evidence_refs: [],
      reason: probe.reason,
      ...(probe.next_action ? { next_action: probe.next_action } : {}),
    });

    if (probeKind === 'read' && probe.ok && scope) {
      try {
        const res = await provider.search_page({
          scope,
          query: 'SELECT campaign.id, campaign.name, campaign.advertising_channel_type FROM campaign',
          freshness: input.force_refresh ? 'bypass_cache' : 'reuse_if_suitable',
        });
        ops.push({
          id: 'google_ads.search_read',
          mode: 'read',
          state: 'available',
          basis: 'probed',
          scope,
          observed_at: res.observed_at,
          evidence_refs: [],
          reason: `Representative campaign read succeeded (${res.normalized_rows.length} rows, API ${res.api_version}, mode ${res.source_mode}).`,
        });
      } catch (err) {
        ops.push({
          id: 'google_ads.search_read',
          mode: 'read',
          state: 'unavailable',
          basis: 'probed',
          scope,
          observed_at: now,
          evidence_refs: [],
          reason: err instanceof Error ? err.message : String(err),
          next_action: 'Verify advertiser account access and login_customer_id path.',
        });
      }
    }

    ops.push({
      id: 'google_ads.negative_exact_write',
      mode: 'execute',
      state: probe.ok ? (sourceMode === 'synthetic' ? 'available' : 'unknown') : 'unavailable',
      basis: sourceMode === 'synthetic' ? 'probed' : 'configured',
      scope,
      observed_at: now,
      evidence_refs: [],
      reason: sourceMode === 'synthetic'
        ? 'Synthetic simulated exact-negative execution available (never establishes live capability).'
        : 'Live mutation readiness is unknown until validate_only runs on a concrete saved plan_ref.',
      next_action: 'Prepare a saved change set and run ads_changes(validate) or ads_doctor(probe=supported_validation, plan_ref=...).',
    });
  } else {
    ops.push({
      id: 'google_ads.connection_probe',
      mode: 'read',
      state: 'unavailable',
      basis: 'configured',
      observed_at: now,
      evidence_refs: [],
      reason: 'No live Google Ads connection configured; synthetic demo and ads_import workflows are ready.',
      next_action: 'Use synthetic-default for demo, ads_import for offline exports, or run cli.mjs connection configure.',
    });
  }

  ops.push(
    ctx.dataStore.listConnections().some((c) => c.provider === 'ccc')
      ? { id: 'research.ccc', mode: 'read', state: 'available', basis: 'configured', observed_at: now, evidence_refs: [], reason: 'A CCC connection is configured, so ads_research can look keywords up itself.' }
      : { id: 'research.ccc', mode: 'read', state: 'unavailable', basis: 'configured', observed_at: now, evidence_refs: [], reason: 'The plugin has no keyword source of its own. Only the built-in example has ready-made keywords.', next_action: 'Call ads_research(start): its answer lists where else keywords can come from.' },
    { id: 'campaign.editor_export', mode: 'prepare', state: 'available', basis: 'configured', observed_at: now, evidence_refs: [], reason: 'UTF-16LE BOM TSV Google Ads Editor export and delivery reconciliation ready.' },
    { id: 'computer_use.open_cu', mode: 'read', state: 'unavailable', basis: 'configured', observed_at: now, evidence_refs: [], reason: 'Optional open-cu desktop companion is not configured in core v0.1.' }
  );

  const storageMode = ctx.dataStore.isHostLocalDefaultWorkspace(ws.workspaceDir)
    ? 'host_local_default'
    : 'explicit_user_workspace';

  const body: CapabilityProfileBody = {
    host: ctx.hostInfo,
    runtime: { node_version: process.version, os: `${process.platform} ${osRelease()}`, arch: process.arch },
    versions: currentVersions(sourceMode === 'synthetic' ? 'synthetic-google-ads-v26' : 'google-ads-v26'),
    connection_path: {
      ...(connId ? { connection_id: connId } : {}),
      ...(scope?.customer_id ? { customer_id: scope.customer_id } : {}),
      ...(scope?.login_customer_id ? { login_customer_id: scope.login_customer_id } : {}),
    },
    checked_at: now,
    workspace_storage_mode: storageMode,
    operations: ops,
    extensions: EXTENSION_REGISTRY.map((e) => ({ id: e.id, version: e.version, state: e.state, reason: e.reason })),
  };

  const prev = ws.records.getRevision('capability', 'current');
  const saved = ws.records.saveRevision({
    kind: 'capability',
    id: 'current',
    expected_revision: prev?.revision ?? 0,
    created_by: 'service',
    scope,
    source_mode: sourceMode,
    evidence_refs: [],
    body,
  });

  return okEnvelope({
    workspace_id: ws.workspaceId,
    summary: `Doctor probe (${probeKind}) recorded CapabilityProfile rev ${saved.envelope.revision} in ${sourceMode} mode.`,
    source_modes: [sourceMode],
    data: { capability_id: saved.envelope.id, revision: saved.envelope.revision, capability: body },
    refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
    limitations: sourceMode === 'synthetic'
      ? ['Synthetic checks verify local runtime/workflow only and do not establish live Google Ads access.']
      : [],
  });
}

export async function handleJob(
  ctx: AppContext,
  input: AdsJobInput,
  resumers: {
    resumeCollect?: (wsId: string, jobId: string) => Promise<ResultEnvelope<unknown>>;
    resumeResearch?: (wsId: string, jobId: string) => Promise<ResultEnvelope<unknown>>;
    reconcileExecution?: (wsId: string, execId: string) => Promise<ResultEnvelope<unknown>>;
  } = {}
): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const job = ws.jobs.getJob(input.job_id);
  if (!job) {
    throw new AppError({ code: 'NOT_FOUND', message: `Job not found: ${input.job_id}`, retryable: false, operation: 'ads_job' });
  }

  if (input.action === 'status') {
    if (job.state === 'failed') {
      return errorEnvelope({
        workspace_id: ws.workspaceId,
        summary: `Job ${job.id} (${job.kind}) failed.`,
        refs: job.output_refs,
        error: job.error ?? { code: 'TRANSIENT_PROVIDER_ERROR', message: 'Job failed', retryable: true, operation: `job.${job.kind}` },
      });
    }
    return okEnvelope({
      workspace_id: ws.workspaceId,
      status: job.state === 'partial' ? 'partial' : job.state === 'completed' ? 'completed' : 'accepted',
      summary: `Job ${job.id} (${job.kind}) is ${job.state} (${job.steps_completed}/${job.steps_total ?? '?'} steps).`,
      data: { job: jobSummary(job), result: job.result },
      refs: job.output_refs,
      job: { id: job.id, state: job.state, poll_after_ms: job.state === 'running' || job.state === 'queued' ? 250 : 0 },
    });
  }

  if (input.action === 'cancel') {
    if (['completed', 'cancelled', 'failed'].includes(job.state)) {
      return okEnvelope({
        workspace_id: ws.workspaceId,
        summary: `Job ${job.id} is already terminal (${job.state}); cancellation is a no-op.`,
        data: { job: jobSummary(job) },
        refs: job.output_refs,
        job: { id: job.id, state: job.state, poll_after_ms: 0 },
      });
    }
    const updated = ws.jobs.updateJob(job.id, {
      cancellation_requested: true,
      state: 'cancelled',
      completed_at: new Date().toISOString(),
    });
    return okEnvelope({
      workspace_id: ws.workspaceId,
      summary: `Cancelled unsent work on job ${job.id}. Any previously submitted external operations retain their receipts.`,
      data: { job: jobSummary(updated) },
      refs: updated.output_refs,
      job: { id: updated.id, state: updated.state, poll_after_ms: 0 },
    });
  }

  if (job.state === 'completed') {
    return okEnvelope({ workspace_id: ws.workspaceId, summary: `Job ${job.id} is already completed.`, data: { job: jobSummary(job), result: job.result }, refs: job.output_refs, job: { id: job.id, state: job.state, poll_after_ms: 0 } });
  }
  if (job.kind === 'collect' && resumers.resumeCollect) return resumers.resumeCollect(ws.workspaceId, job.id);
  if (job.kind === 'research' && resumers.resumeResearch) return resumers.resumeResearch(ws.workspaceId, job.id);
  if (job.kind === 'execute' && typeof job.payload.execution_id === 'string' && resumers.reconcileExecution) {
    return resumers.reconcileExecution(ws.workspaceId, job.payload.execution_id);
  }

  return okEnvelope({ workspace_id: ws.workspaceId, status: 'partial', summary: `Job ${job.id} (${job.kind}) is in state '${job.state}'.`, data: { job: jobSummary(job) }, refs: job.output_refs, job: { id: job.id, state: job.state, poll_after_ms: 0 } });
}
