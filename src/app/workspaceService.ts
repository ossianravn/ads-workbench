import type { DataMode } from '../contracts/common.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsAccountsInput, AdsProfileInput, AdsRecordInput, AdsWorkspaceInput } from '../contracts/mcpCore.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { requireTypedSearches } from '../domain/unwantedSearches.ts';
import { exportWorkspaceBundle } from '../store/bundleExport.ts';
import { importWorkspaceBundle } from '../store/bundleImport.ts';
import type { AppContext } from './context.ts';

/** `seed_demo` is handled by demoService.handleSeedDemo, which builds on the actions below. */
export async function handleWorkspace(
  ctx: AppContext,
  input: Exclude<AdsWorkspaceInput, { action: 'seed_demo' }>
): Promise<ResultEnvelope<unknown>> {
  switch (input.action) {
    case 'open': {
      const { workspace, storage_mode } = ctx.openWorkspace(input.path, input.create ?? true);
      const selectedScope = workspace.getSelectedScope();
      const openFindings = workspace.records.listHeads({ kind: 'finding', status: ['open', 'planned', 'applied', 'evaluating'], limit: 10 }).total;
      const savedPlans = workspace.records.listHeads({ kind: 'change_set', limit: 10 }).total;
      const latestSnapshot = workspace.records.listHeads({ kind: 'snapshot', limit: 1 }).items[0] ?? null;
      return okEnvelope({
        workspace_id: workspace.workspaceId,
        summary: `${workspace.isNew ? 'Created' : 'Opened'} workspace ${workspace.workspaceId} at ${workspace.workspaceDir} (${storage_mode}). Everything collected and saved for it stays in that folder; data_dir holds only connections, approvals and caches.`,
        source_modes: latestSnapshot ? [latestSnapshot.source_mode] : [],
        data: {
          workspace_id: workspace.workspaceId,
          path: workspace.workspaceDir,
          data_dir: ctx.dataStore.rootDir,
          is_new: workspace.isNew,
          schema_version: workspace.schemaVersion,
          storage_mode,
          selected_scope: selectedScope,
          continuity: { open_findings: openFindings, saved_plans: savedPlans, latest_snapshot_id: latestSnapshot?.id ?? null },
        },
        limitations: storage_mode === 'host_local_default'
          ? ['Workspace is stored under host-local PLUGIN_DATA; export before uninstalling if you want to keep it.']
          : [],
      });
    }

    case 'get': {
      const ws = ctx.requireWorkspace(input.workspace_id);
      const connections = ctx.dataStore.listConnections().map((c) => ({
        connection_id: c.connection_id,
        provider: c.provider,
        ...(c.provider === 'google_ads' ? { api_version: c.api_version, credential_type: c.credential_type } : {}),
      }));
      const capabilities = ws.records.listHeads({ kind: 'capability', limit: 5 }).items;
      const recentJobs = ws.jobs.listJobs(10).map((j) => ({ id: j.id, kind: j.kind, state: j.state, updated_at: j.updated_at }));
      return okEnvelope({
        workspace_id: ws.workspaceId,
        summary: `Workspace ${ws.workspaceId} (${ws.workspaceDir}) with ${connections.length} connection reference(s).`,
        data: {
          workspace_id: ws.workspaceId,
          path: ws.workspaceDir,
          data_dir: ctx.dataStore.rootDir,
          schema_version: ws.schemaVersion,
          selected_scope: ws.getSelectedScope(),
          connections,
          capability_refs: capabilities.map((c) => ({ id: c.id, revision: c.revision })),
          recent_jobs: recentJobs,
        },
      });
    }

    case 'select_account': {
      const ws = ctx.requireWorkspace(input.workspace_id);
      const digest = canonicalDigest(input);
      const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_workspace.select_account', input.request_id, digest);
      if (cached) return cached;

      const conn = ctx.dataStore.getConnection(input.scope.connection_id);
      if (!conn) {
        throw new AppError({ code: 'NOT_FOUND', message: `Connection '${input.scope.connection_id}' is not configured.`, retryable: false, operation: 'ads_workspace.select_account' });
      }
      ws.setSelectedScope(input.scope);
      const mode: DataMode = conn.provider === 'synthetic' ? 'synthetic' : conn.provider === 'import' ? 'imported' : 'live';
      const resp = okEnvelope({
        workspace_id: ws.workspaceId,
        request_id: input.request_id,
        summary: `Selected account ${input.scope.customer_id} via connection '${input.scope.connection_id}' (${mode}). Existing jobs and plans retain their saved scopes.`,
        source_modes: [mode],
        data: { selected_scope: input.scope, connection_provider: conn.provider, source_mode: mode },
      });
      ws.jobs.saveIdempotency('ads_workspace.select_account', input.request_id, digest, resp);
      return resp;
    }

    case 'export': {
      const ws = ctx.requireWorkspace(input.workspace_id);
      const digest = canonicalDigest(input);
      const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_workspace.export', input.request_id, digest);
      if (cached) return cached;

      const exported = exportWorkspaceBundle({ workspace: ws, outputDir: input.output_path, recordRefs: input.record_refs, scope: input.scope });
      const resp = okEnvelope({
        workspace_id: ws.workspaceId,
        request_id: input.request_id,
        summary: `Exported portable workspace bundle to ${exported.bundle_dir} (credentials and execution grants excluded).`,
        source_modes: exported.manifest.source_modes,
        data: { bundle_path: exported.bundle_dir, manifest_digest: exported.manifest_digest, manifest: exported.manifest },
      });
      ws.jobs.saveIdempotency('ads_workspace.export', input.request_id, digest, resp);
      return resp;
    }

    case 'import': {
      const ws = ctx.requireWorkspace(input.workspace_id);
      const digest = canonicalDigest(input);
      const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_workspace.import', input.request_id, digest);
      if (cached) return cached;

      const receipt = importWorkspaceBundle({ workspace: ws, bundleDir: input.bundle_path, connectionMapping: input.connection_mapping });
      const modes: DataMode[] = receipt.origin_source_modes.includes('synthetic') ? ['synthetic', 'imported'] : ['imported'];
      const resp = okEnvelope({
        workspace_id: ws.workspaceId,
        request_id: input.request_id,
        summary: `Imported ${receipt.mapped_records.length} record revision(s) from origin workspace ${receipt.origin_workspace_id}. Execution grants excluded; live execution requires explicit local binding and authority.`,
        source_modes: modes,
        data: { import_receipt: receipt },
        limitations: ['Imported plans are reviewable history only; establish local provider mapping and authority before any live execution.'],
      });
      ws.jobs.saveIdempotency('ads_workspace.import', input.request_id, digest, resp);
      return resp;
    }
  }
}

export async function handleAccounts(ctx: AppContext, input: AdsAccountsInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const { provider, source_mode } = ctx.resolveGoogleAdsProvider(input.connection_id);
  const existing = ws.listAccounts(input.connection_id);
  let perRootErrors: unknown[] = [];

  if (input.refresh || existing.length === 0) {
    const discovered = await provider.discover_accounts(input.connection_id, input.root_customer_ids);
    perRootErrors = discovered.per_root_errors;
    const now = discovered.observed_at;
    ws.upsertAccounts(
      discovered.accounts.map((a) => ({
        connection_id: input.connection_id,
        customer_id: a.customer_id,
        login_customer_id: a.login_customer_id,
        name: a.name,
        timezone: a.timezone,
        currency: a.currency,
        manager: a.manager,
        manager_path: a.manager_path,
        business_unit_id: null,
        capability_state: a.capability_state,
        account_type: a.account_type,
        updated_at: now,
      }))
    );
  }

  const all = ws.listAccounts(input.connection_id);
  const limit = Math.min(Math.max(1, input.limit ?? 50), 200);
  const offset = input.cursor ? Number(Buffer.from(input.cursor, 'base64url').toString('utf8')) : 0;
  const page = all.slice(offset, offset + limit);
  const nextCursor = offset + page.length < all.length ? Buffer.from(String(offset + page.length), 'utf8').toString('base64url') : null;

  return okEnvelope({
    workspace_id: ws.workspaceId,
    status: perRootErrors.length > 0 && page.length > 0 ? 'partial' : 'completed',
    summary: `Listed ${page.length} of ${all.length} account(s) for connection '${input.connection_id}' (${source_mode}).`,
    source_modes: [source_mode],
    data: { accounts: page, total: all.length, next_cursor: nextCursor, per_root_errors: perRootErrors },
  });
}

export async function handleProfile(ctx: AppContext, input: AdsProfileInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  if (input.action === 'get') {
    const rec = input.profile_id
      ? ws.records.getRevision<AccountProfileBody>('profile', input.profile_id, input.revision)
      : ws.records.listHeads<AccountProfileBody>({ kind: 'profile', scope: input.scope, limit: 1 }).items[0] ?? null;
    if (!rec) {
      throw new AppError({ code: 'NOT_FOUND', message: 'Account profile not found. Create one via ads_profile(upsert) with expected_revision: 0.', retryable: false, operation: 'ads_profile.get' });
    }
    const missing: string[] = [];
    if (!rec.body.account) missing.push('account (unbound business profile)');
    if (rec.body.offers.length === 0) missing.push('offers');
    if (rec.body.goals.length === 0) missing.push('goals');
    if (!rec.body.economics.contribution_margin_rate && !rec.body.economics.lead_value) missing.push('economics');
    return okEnvelope({
      workspace_id: ws.workspaceId,
      summary: `Loaded profile ${rec.id} rev ${rec.revision} (${rec.body.business_unit.name}).`,
      source_modes: [rec.source_mode],
      data: { profile: rec, missing_fields: missing },
      refs: [{ record_id: rec.id, revision: rec.revision }],
    });
  }

  const digest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_profile.upsert', input.request_id, digest);
  if (cached) return cached;
  requireTypedSearches(input.profile.body);

  const saved = ws.records.saveRevision({
    kind: 'profile',
    id: input.profile.id,
    expected_revision: input.profile.expected_revision,
    created_by: 'host',
    scope: input.profile.scope,
    source_mode: input.profile.source_mode,
    evidence_refs: input.profile.evidence_refs,
    body: input.profile.body,
  });

  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    summary: `Saved profile ${saved.envelope.id} rev ${saved.envelope.revision}.`,
    source_modes: [saved.envelope.source_mode],
    data: { id: saved.envelope.id, revision: saved.envelope.revision, digest: saved.digest, profile: saved.envelope },
    refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
  });
  ws.jobs.saveIdempotency('ads_profile.upsert', input.request_id, digest, resp);
  return resp;
}

export async function handleRecord(ctx: AppContext, input: AdsRecordInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  if (input.action === 'get') {
    if (input.kind === 'artifact') {
      const meta = ws.artifacts.getMetadata(input.id);
      if (!meta) throw new AppError({ code: 'NOT_FOUND', message: `Artifact not found: ${input.id}`, retryable: false, operation: 'ads_record.get' });
      return okEnvelope({ workspace_id: ws.workspaceId, summary: `Retrieved artifact metadata ${meta.artifact_id}.`, source_modes: [meta.source_mode], data: { record: meta }, refs: [{ artifact_id: meta.artifact_id }] });
    }
    const rec = ws.records.getRevision(input.kind, input.id, input.revision);
    if (!rec) throw new AppError({ code: 'NOT_FOUND', message: `Record ${input.kind}:${input.id}${input.revision ? `@r${input.revision}` : ''} not found.`, retryable: false, operation: 'ads_record.get' });
    const refs = [{ record_id: rec.id, revision: rec.revision }];
    if (input.fields && input.fields.length > 0) {
      const body = (rec.body && typeof rec.body === 'object' && !Array.isArray(rec.body) ? rec.body : {}) as Record<string, unknown>;
      const missing = input.fields.filter((f) => !Object.hasOwn(body, f));
      const picked = Object.fromEntries(input.fields.filter((f) => Object.hasOwn(body, f)).map((f) => [f, body[f]]));
      return okEnvelope({
        workspace_id: ws.workspaceId,
        summary: `Retrieved ${rec.kind}:${rec.id} rev ${rec.revision} (${Object.keys(picked).length} of ${Object.keys(body).length} body field(s)).`,
        source_modes: [rec.source_mode],
        data: { record: { ...rec, body: picked }, body_fields_available: Object.keys(body) },
        refs,
        limitations: missing.length > 0 ? [`No such body field(s): ${missing.join(', ')}.`] : [],
      });
    }
    return okEnvelope({ workspace_id: ws.workspaceId, summary: `Retrieved ${rec.kind}:${rec.id} rev ${rec.revision}.`, source_modes: [rec.source_mode], data: { record: rec }, refs });
  }

  const listed = ws.records.listHeads({ kind: input.kind, scope: input.scope, status: input.status, limit: input.limit, cursor: input.cursor });
  const modes = Array.from(new Set(listed.items.map((i) => i.source_mode)));
  const items = listed.items.map((r) => ({ id: r.id, kind: r.kind, revision: r.revision, created_at: r.created_at, source_mode: r.source_mode, scope: r.scope ?? null, origin: r.origin ?? null, ...compactListBody(r.body) }));
  const previewed = items.filter((i) => 'body_preview' in i).length;
  return okEnvelope({
    workspace_id: ws.workspaceId,
    summary: `Listed ${listed.items.length} of ${listed.total} ${input.kind} record(s).`,
    source_modes: modes,
    data: { items, total: listed.total, next_cursor: listed.next_cursor },
    limitations: previewed > 0
      ? [`${previewed} large record body(ies) are shown as body_preview. Read one in full with ads_record(get), or only some of it with fields.`]
      : [],
  });
}

const LIST_BODY_INLINE_BYTES = 2048;

/**
 * What a list shows of one record body. Small bodies are returned whole. A large one (a snapshot
 * body is tens of kilobytes) is reduced to its top-level scalars, so that a page of records stays
 * a few kilobytes instead of overflowing the host's limit on tool output.
 */
function compactListBody(body: unknown): { body: unknown; body_bytes: number } | { body_preview: Record<string, unknown>; body_bytes: number } {
  const bytes = Buffer.byteLength(JSON.stringify(body ?? null), 'utf8');
  if (bytes <= LIST_BODY_INLINE_BYTES) return { body, body_bytes: bytes };
  const preview: Record<string, unknown> = {};
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    for (const [key, value] of Object.entries(body)) {
      if (value === null || typeof value === 'number' || typeof value === 'boolean') preview[key] = value;
      else if (typeof value === 'string') preview[key] = value.length > 200 ? `${value.slice(0, 200)}…` : value;
      else if (Array.isArray(value)) preview[key] = `[${value.length} item(s)]`;
      else if (typeof value === 'object') preview[key] = `{${Object.keys(value).length} field(s)}`;
    }
  }
  return { body_preview: preview, body_bytes: bytes };
}
