import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { CampaignSpecBody, EditorDeliveryBody } from '../contracts/campaign.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsCampaignInput } from '../contracts/mcpWorkflows.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { renderCampaignReview } from '../domain/campaignReview.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { reconcileEditorDelivery } from '../domain/editorDelivery.ts';
import { buildEditorExportFiles, TARGET_EDITOR_VERSION } from '../domain/editorExport.ts';
import { validateCampaignSpec } from '../domain/rsaValidation.ts';
import type { AppContext } from './context.ts';
import { reviewDraft } from './draftReview.ts';

/** More than this in one answer only fills the conversation. */
const MOST_KEYWORDS = 150;

export async function handleCampaign(ctx: AppContext, input: AdsCampaignInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const digest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>(`ads_campaign.${input.action}`, input.request_id, digest);
  if (cached) return cached;

  switch (input.action) {
    case 'save': {
      const saved = ws.records.saveRevision({
        kind: 'campaign',
        id: input.spec.id,
        expected_revision: input.spec.expected_revision,
        created_by: 'host',
        scope: input.spec.scope,
        source_mode: input.spec.source_mode,
        evidence_refs: input.spec.evidence_refs,
        body: input.spec.body,
      });
      const resp = okEnvelope({
        workspace_id: ws.workspaceId,
        request_id: input.request_id,
        summary: `Saved CampaignSpec ${saved.envelope.id} rev ${saved.envelope.revision} ('${saved.envelope.body.name}').`,
        source_modes: [saved.envelope.source_mode],
        data: { id: saved.envelope.id, revision: saved.envelope.revision, digest: saved.digest, spec: saved.envelope },
        refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
        next_actions: [{ action: 'ads_campaign(validate)', reason: 'Check the draft against the Search method, and its ads for structure, claims, commercial fit and editorial rules, before export.', related_id: saved.envelope.id }],
      });
      ws.jobs.saveIdempotency('ads_campaign.save', input.request_id, digest, resp);
      return resp;
    }

    case 'validate': {
      const specRec = ws.records.getRevision<CampaignSpecBody>('campaign', input.spec_ref.id, input.spec_ref.revision);
      if (!specRec) {
        throw new AppError({ code: 'NOT_FOUND', message: `CampaignSpec not found: ${input.spec_ref.id}`, retryable: false, operation: 'ads_campaign.validate' });
      }
      const profRec = ws.records.getRevision<AccountProfileBody>('profile', specRec.body.profile_id, specRec.body.profile_revision);
      if (!profRec) {
        throw new AppError({ code: 'NOT_FOUND', message: `Referenced profile ${specRec.body.profile_id} rev ${specRec.body.profile_revision} not found`, retryable: false, operation: 'ads_campaign.validate' });
      }

      const val = validateCampaignSpec({ spec: specRec.body, profile: profRec.body, scope: input.validation_scope });
      const draft = input.validation_scope === 'complete' ? reviewDraft(ctx, ws, specRec, profRec) : null;
      const findings = [...val.findings, ...(draft?.method.findings ?? [])];
      const byLayer = {
        structure: val.findings.filter((f) => f.layer === 'structure'),
        claims: val.findings.filter((f) => f.layer === 'claims'),
        commercial_fit: val.findings.filter((f) => f.layer === 'commercial_fit'),
        client_editorial: val.findings.filter((f) => f.layer === 'client_editorial'),
        method: draft?.method.findings ?? [],
      };

      const resp = okEnvelope({
        workspace_id: ws.workspaceId,
        request_id: input.request_id,
        status: val.has_blocking_errors ? 'partial' : 'completed',
        summary: `Validated CampaignSpec ${specRec.id}@r${specRec.revision}: ${byLayer.structure.length} structure, ${byLayer.claims.length} claims, ${byLayer.commercial_fit.length} commercial-fit, ${byLayer.client_editorial.length} editorial and ${byLayer.method.length} method findings${draft?.method.overruled.length ? ` (${draft.method.overruled.length} more overruled with a reason)` : ''}.`,
        source_modes: [specRec.source_mode],
        data: {
          spec_ref: { id: specRec.id, revision: specRec.revision },
          has_blocking_errors: val.has_blocking_errors,
          findings,
          findings_by_layer: byLayer,
          supported_export_entity_ids: val.supported_export_entity_ids,
          unsupported_export_notes: val.unsupported_export_notes,
          ...(draft ? { overruled: draft.method.overruled, not_checked: draft.method.not_checked, keywords: draft.keywords.slice(0, MOST_KEYWORDS) } : {}),
          ...(draft?.account_check ? { account_check: draft.account_check } : {}),
        },
        limitations: draft && draft.keywords.length > MOST_KEYWORDS ? [`data.keywords holds the first ${MOST_KEYWORDS} of ${draft.keywords.length} keywords. The exported campaign-review.md has them all.`] : [],
        refs: [{ record_id: specRec.id, revision: specRec.revision }],
      });
      ws.jobs.saveIdempotency('ads_campaign.validate', input.request_id, digest, resp);
      return resp;
    }

    case 'export': {
      const specRec = ws.records.getRevision<CampaignSpecBody>('campaign', input.spec_ref.id, input.spec_ref.revision);
      if (!specRec) {
        throw new AppError({ code: 'NOT_FOUND', message: `CampaignSpec not found: ${input.spec_ref.id}`, retryable: false, operation: 'ads_campaign.export' });
      }
      const profRec = ws.records.getRevision<AccountProfileBody>('profile', specRec.body.profile_id, specRec.body.profile_revision);
      if (!profRec) {
        throw new AppError({ code: 'NOT_FOUND', message: `Referenced profile ${specRec.body.profile_id} rev ${specRec.body.profile_revision} not found`, retryable: false, operation: 'ads_campaign.export' });
      }
      const val = validateCampaignSpec({ spec: specRec.body, profile: profRec.body, scope: 'structure' });
      if (val.has_blocking_errors && !input.entity_ids) {
        throw new AppError({
          code: 'INVALID_INPUT',
          message: `CampaignSpec ${specRec.id}@r${specRec.revision} has ${val.findings.filter((f) => f.severity === 'error').length} blocking structural error(s). Fix them or explicitly select supported entity_ids.`,
          retryable: false,
          operation: 'ads_campaign.export',
          details: { errors: val.findings.filter((f) => f.severity === 'error') },
        });
      }
      const draft = reviewDraft(ctx, ws, specRec, profRec);
      const reviewText = renderCampaignReview(specRec.body, draft.keywords, draft.method);

      const deliveryId = `dlv_${randomUUID().slice(0, 12)}`;
      const built = buildEditorExportFiles({
        spec: specRec.body,
        exportProfileId: input.export_profile_id,
        selectedEntityIds: input.entity_ids ? new Set(input.entity_ids) : undefined,
      });

      const storedFiles: EditorDeliveryBody['files'] = [];
      const rowEntityMap: EditorDeliveryBody['row_entity_map'] = [];
      const exportOutDir = input.output_path ? resolve(input.output_path) : null;
      if (exportOutDir) mkdirSync(exportOutDir, { recursive: true });

      for (const f of built.files) {
        const art = ws.artifacts.writeArtifact({
          subdir: 'artifacts',
          group_id: deliveryId,
          file_name: f.file_name,
          content: f.content_utf16le_bom,
          mime_type: 'text/tab-separated-values; charset=utf-16le',
          source_mode: specRec.source_mode,
          creator: 'ads_campaign.export',
          related_record_refs: [{ id: specRec.id, revision: specRec.revision }],
        });
        if (exportOutDir) {
          writeFileSync(join(exportOutDir, f.file_name), f.content_utf16le_bom);
        }
        storedFiles.push({
          file_name: f.file_name,
          family: f.family,
          import_context: f.import_context,
          artifact_id: art.artifact_id,
          digest: art.digest,
          row_count: f.row_mappings.length,
        });
        for (const rm of f.row_mappings) {
          rowEntityMap.push({ file_name: f.file_name, ...rm });
        }
      }

      const mappingJson = JSON.stringify(built.mapping_doc, null, 2);
      const mapArt = ws.artifacts.writeArtifact({
        subdir: 'artifacts',
        group_id: deliveryId,
        file_name: 'editor-mapping.json',
        content: mappingJson,
        mime_type: 'application/json',
        source_mode: specRec.source_mode,
        creator: 'ads_campaign.export',
        related_record_refs: [{ id: specRec.id, revision: specRec.revision }],
      });
      if (exportOutDir) {
        writeFileSync(join(exportOutDir, 'editor-mapping.json'), mappingJson, 'utf8');
        writeFileSync(join(exportOutDir, 'campaign-review.md'), reviewText, 'utf8');
      }

      const reviewArt = ws.artifacts.writeArtifact({
        subdir: 'artifacts',
        group_id: deliveryId,
        file_name: 'campaign-review.md',
        content: reviewText,
        mime_type: 'text/markdown',
        source_mode: specRec.source_mode,
        creator: 'ads_campaign.export',
        related_record_refs: [{ id: specRec.id, revision: specRec.revision }],
      });

      const deliveryBody: EditorDeliveryBody = {
        delivery_id: deliveryId,
        campaign_spec_ref: { id: specRec.id, revision: specRec.revision },
        campaign_spec_digest: specRec.digest,
        target_customer_id: specRec.body.target_customer_id ?? null,
        export_profile_id: input.export_profile_id,
        editor_version: TARGET_EDITOR_VERSION,
        locale: 'en-US-headers',
        files: storedFiles,
        mapping_artifact_id: mapArt.artifact_id,
        review_artifact_id: reviewArt.artifact_id,
        manual_setup_steps: built.manual_setup_steps,
        unsupported_planning_fields: built.unsupported_planning_fields,
        row_entity_map: rowEntityMap,
        stage: 'exported',
        observations: [],
        reconciled_counts: { expected: rowEntityMap.length, added: 0, updated: 0, unchanged: 0, skipped: 0, error: 0, unknown: rowEntityMap.length },
        remaining_work: ['Import files into Google Ads Editor in numbered order, run Check changes, and record observations via ads_campaign(record_delivery).', ...built.manual_setup_steps],
      };

      const savedDlv = ws.records.saveRevision({
        kind: 'delivery',
        id: deliveryId,
        expected_revision: 0,
        created_by: 'service',
        scope: specRec.scope,
        source_mode: specRec.source_mode,
        evidence_refs: [{ record_id: specRec.id, revision: specRec.revision }, { artifact_id: mapArt.artifact_id }],
        body: deliveryBody,
        status: 'exported',
      });

      const resp = okEnvelope({
        workspace_id: ws.workspaceId,
        request_id: input.request_id,
        summary: `Exported ${storedFiles.length} Editor TSV file(s) (${rowEntityMap.length} rows) as delivery ${savedDlv.envelope.id} (stage: exported; not yet imported or posted).`,
        source_modes: [specRec.source_mode],
        data: { delivery_id: savedDlv.envelope.id, revision: savedDlv.envelope.revision, output_path: exportOutDir, delivery: deliveryBody },
        refs: [{ record_id: savedDlv.envelope.id, revision: savedDlv.envelope.revision }, { artifact_id: mapArt.artifact_id }, { artifact_id: reviewArt.artifact_id }],
        limitations: [
          'File export establishes exported stage only; import, Check changes, posting, and live readback are separate observed stages.',
          ...specRec.body.entities.campaigns.filter((c) => c.existing_resource_name && !input.entity_ids?.includes(c.entity_id)).map((c) => `Campaign '${c.name}' is already in the account, so its own settings are not in the files. Name it in entity_ids to change them.`),
          ...(draft.method.findings.length > 0 ? [`The draft departs from the Search method in ${draft.method.findings.length} place(s), listed in campaign-review.md. Settle them with the user, or save the reason in method_overrides.`] : []),
        ],
      });
      ws.jobs.saveIdempotency('ads_campaign.export', input.request_id, digest, resp);
      return resp;
    }

    case 'record_delivery': {
      const current = ws.records.getRevision<EditorDeliveryBody>('delivery', input.delivery_ref.id);
      if (!current) {
        throw new AppError({ code: 'NOT_FOUND', message: `EditorDelivery not found: ${input.delivery_ref.id}`, retryable: false, operation: 'ads_campaign.record_delivery' });
      }
      const updated = reconcileEditorDelivery(current.body, input.observations);
      const saved = ws.records.saveRevision({
        kind: 'delivery',
        id: current.id,
        expected_revision: input.expected_revision,
        created_by: 'host',
        scope: current.scope,
        source_mode: current.source_mode,
        evidence_refs: current.evidence_refs,
        body: updated,
        status: updated.stage,
      });
      const resp = okEnvelope({
        workspace_id: ws.workspaceId,
        request_id: input.request_id,
        summary: `Recorded Editor delivery stage '${updated.stage}' on ${saved.envelope.id} rev ${saved.envelope.revision}: added=${updated.reconciled_counts.added}, updated=${updated.reconciled_counts.updated}, error=${updated.reconciled_counts.error}, unknown=${updated.reconciled_counts.unknown}.`,
        source_modes: [saved.envelope.source_mode],
        data: { delivery_id: saved.envelope.id, revision: saved.envelope.revision, delivery: updated },
        refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
      });
      ws.jobs.saveIdempotency('ads_campaign.record_delivery', input.request_id, digest, resp);
      return resp;
    }

    case 'save_site_brief': {
      const saved = ws.records.saveRevision({
        kind: 'site_brief',
        id: input.brief.id,
        expected_revision: input.brief.expected_revision,
        created_by: 'host',
        scope: input.brief.scope,
        source_mode: input.brief.source_mode,
        evidence_refs: input.brief.evidence_refs,
        body: input.brief.body,
      });
      const resp = okEnvelope({
        workspace_id: ws.workspaceId,
        request_id: input.request_id,
        summary: `Saved SiteBrief ${saved.envelope.id} rev ${saved.envelope.revision} for ${saved.envelope.body.target_url}.`,
        source_modes: [saved.envelope.source_mode],
        data: { id: saved.envelope.id, revision: saved.envelope.revision, site_brief: saved.envelope },
        refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
      });
      ws.jobs.saveIdempotency('ads_campaign.save_site_brief', input.request_id, digest, resp);
      return resp;
    }
  }
}
