import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FindingBody } from '../contracts/analysis.ts';
import type { CampaignSpecBody } from '../contracts/campaign.ts';
import type { RecordEnvelope, RecordKind } from '../contracts/common.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsArtifactInput, AdsNextInput } from '../contracts/mcpWorkflows.ts';
import type { NextActionItem, OutcomeBody } from '../contracts/outcomes.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { renderArtifactDocument } from '../domain/artifactRenderer.ts';
import { renderCampaignReview } from '../domain/campaignReview.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import type { AppContext } from './context.ts';
import { reviewDraft } from './draftReview.ts';
import { roundsDue } from './roundDue.ts';

/** A campaign draft as a proposal to read, instead of the saved record. Null for anything else. */
function readableProposal(ctx: AppContext, ws: WorkspaceDb, input: Extract<AdsArtifactInput, { action: 'render' }>, records: Array<RecordEnvelope<unknown>>) {
  const draft = records[0];
  if (input.template !== 'campaign_review' || input.format !== 'markdown' || records.length !== 1 || draft?.kind !== 'campaign') return null;
  const spec = draft as RecordEnvelope<CampaignSpecBody>;
  const profile = ws.records.getRevision<AccountProfileBody>('profile', spec.body.profile_id, spec.body.profile_revision);
  if (!profile) return null;
  const review = reviewDraft(ctx, ws, spec, profile);
  return { content: renderCampaignReview(spec.body, review.keywords, review.method), mime_type: 'text/markdown', extension: 'md' };
}

export async function handleNext(ctx: AppContext, input: AdsNextInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const asOf = input.as_of ?? new Date().toISOString();
  const limit = Math.min(Math.max(1, input.limit ?? 5), 20);
  const items: NextActionItem[] = [];

  for (const ex of ws.executions.listAllExecutions()) {
    if (ex.state === 'needs_reconciliation') {
      items.push({
        id: `next_recon_${ex.execution_id}`,
        source_kind: 'execution',
        source_ref: { id: ex.execution_id },
        scope: ex.scope,
        reason_it_matters_now: 'Uncertain remote mutation outcome must be reconciled before further execution.',
        priority_reasons: { business_relevance: 'Protects account integrity', evidence_strength: 'Direct unresolved receipt', plausible_effect: 'Prevents duplicate mutations', effort: 'low', information_gained: 'Establishes actual account state' },
        supporting_evidence: [{ record_id: ex.execution_id }],
        prerequisites: [],
        suggested_action: `Run ads_reconcile for execution ${ex.execution_id}.`,
        recommended_workflow: 'ads-optimize',
        status: 'ready',
      });
    } else if (ex.state === 'completed' || ex.state === 'partial') {
      const hasOutcome = ws.records.listHeads<OutcomeBody>({ kind: 'outcome', limit: 200 }).items.some(
        (o) => o.body.intervention_ref.id === ex.plan_ref.id || o.body.intervention_ref.id === ex.execution_id
      );
      if (!hasOutcome && (!ex.evaluation_due_at || ex.evaluation_due_at <= asOf)) {
        items.push({
          id: `next_eval_${ex.execution_id}`,
          source_kind: 'execution',
          source_ref: { id: ex.execution_id },
          scope: ex.scope,
          reason_it_matters_now: `Executed plan ${ex.plan_ref.id} is due for outcome review (as_of ${asOf}).`,
          priority_reasons: { business_relevance: 'Closes decision-to-outcome loop', evidence_strength: 'Verified execution receipt', plausible_effect: 'Informs retain/expand/reverse decision', effort: 'low', information_gained: 'Measures reallocation and qualified outcomes' },
          supporting_evidence: [{ record_id: ex.execution_id }],
          prerequisites: ['Collect follow-up snapshot and relevant journal entries'],
          suggested_action: `Evaluate execution ${ex.execution_id} via ads_evaluate(compute).`,
          recommended_workflow: 'ads-evaluate',
          status: 'due',
        });
      }
    }
  }

  items.push(...roundsDue(ws, input.scope, asOf));

  const findings = ws.records.listHeads<FindingBody>({ kind: 'finding', scope: input.scope, limit: 100 }).items;
  for (const f of findings) {
    if (f.body.status === 'dismissed' || f.body.status === 'resolved') continue;
    if (f.body.status === 'deferred') {
      if (f.body.revisit?.revisit_at && f.body.revisit.revisit_at <= asOf) {
        items.push({
          id: `next_def_${f.id}`,
          source_kind: 'finding',
          source_ref: { id: f.id, revision: f.revision },
          scope: f.scope,
          reason_it_matters_now: `Deferred finding reached revisit date (${f.body.revisit.revisit_at}).`,
          priority_reasons: { business_relevance: f.body.priority.business_relevance, evidence_strength: f.body.confidence_reason, plausible_effect: f.body.priority.plausible_effect, effort: f.body.priority.effort, information_gained: f.body.priority.information_value },
          supporting_evidence: f.evidence_refs,
          prerequisites: f.body.recommendation.prerequisites,
          suggested_action: f.body.recommendation.summary,
          recommended_workflow: 'ads-optimize',
          status: 'deferred_condition_met',
        });
      }
      continue;
    }
    items.push({
      id: `next_find_${f.id}`,
      source_kind: 'finding',
      source_ref: { id: f.id, revision: f.revision },
      scope: f.scope,
      reason_it_matters_now: `Open ${f.body.priority.tier}-priority finding: ${f.body.title}`,
      priority_reasons: { business_relevance: f.body.priority.business_relevance, evidence_strength: f.body.confidence_reason, plausible_effect: f.body.priority.plausible_effect, effort: f.body.priority.effort, information_gained: f.body.priority.information_value },
      supporting_evidence: f.evidence_refs,
      prerequisites: f.body.recommendation.prerequisites,
      suggested_action: f.body.recommendation.summary,
      recommended_workflow: f.body.recommendation.action_type === 'site_work' ? 'ads-create' : 'ads-optimize',
      status: 'ready',
    });
  }

  const sliced = items.slice(0, limit);
  return okEnvelope({
    workspace_id: ws.workspaceId,
    summary: `Derived ${sliced.length} prioritized next action(s) (of ${items.length} total due/open as of ${asOf}).`,
    data: { as_of: asOf, total: items.length, items: sliced },
  });
}

export async function handleArtifact(ctx: AppContext, input: AdsArtifactInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  if (input.action === 'read') {
    const slice = ws.artifacts.readSlice(input.artifact_id, input.offset ?? 0, input.length ?? 8192);
    return okEnvelope({
      workspace_id: ws.workspaceId,
      summary: `Read ${slice.bytes_read} bytes of artifact ${slice.metadata.artifact_id} (offset ${slice.offset}/${slice.total_bytes}).`,
      source_modes: [slice.metadata.source_mode],
      data: slice,
      refs: [{ artifact_id: slice.metadata.artifact_id }],
    });
  }

  const reqDigest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_artifact.render', input.request_id, reqDigest);
  if (cached) return cached;

  const kinds: RecordKind[] = ['finding', 'opportunity', 'campaign', 'change_set', 'execution', 'outcome', 'site_brief', 'snapshot', 'profile', 'delivery', 'calculation', 'journal', 'experiment', 'capability', 'round'];
  const loaded: Array<RecordEnvelope<unknown>> = [];
  for (const ref of input.record_refs) {
    let found: RecordEnvelope<unknown> | null = null;
    for (const k of kinds) {
      const rec = ws.records.getRevision(k, ref.id, ref.revision);
      if (rec) {
        found = rec;
        break;
      }
    }
    if (!found) {
      throw new AppError({ code: 'NOT_FOUND', message: `Referenced record not found for render: ${ref.id}`, retryable: false, operation: 'ads_artifact.render' });
    }
    loaded.push(found);
  }

  const rendered = readableProposal(ctx, ws, input, loaded) ?? renderArtifactDocument({ template: input.template, format: input.format, records: loaded, narrative: input.narrative });
  const modes = Array.from(new Set(loaded.map((r) => r.source_mode)));
  const art = ws.artifacts.writeArtifact({
    subdir: 'artifacts',
    group_id: `render_${Date.now()}`,
    file_name: `${input.template}.${rendered.extension}`,
    content: rendered.content,
    mime_type: rendered.mime_type,
    source_mode: modes[0] ?? 'synthetic',
    creator: 'ads_artifact.render',
    related_record_refs: input.record_refs,
    template: input.template,
    format: input.format,
  });

  if (input.output_path) {
    writeFileSync(resolve(input.output_path), rendered.content, 'utf8');
  }

  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    summary: `Rendered ${input.template} (${input.format}) as artifact ${art.artifact_id} (${art.size_bytes} bytes).`,
    source_modes: modes,
    data: { artifact: art, output_path: input.output_path ? resolve(input.output_path) : art.absolute_path },
    refs: [{ artifact_id: art.artifact_id }],
  });
  ws.jobs.saveIdempotency('ads_artifact.render', input.request_id, reqDigest, resp);
  return resp;
}
