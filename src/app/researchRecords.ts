import { okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsResearchInput } from '../contracts/mcpWorkflows.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import type { AppContext } from './context.ts';

export function saveResearchRecord(
  ctx: AppContext,
  input: Extract<AdsResearchInput, { action: 'save_opportunity' | 'save_experiment' }>
): ResultEnvelope<unknown> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const digest = canonicalDigest(input);

  if (input.action === 'save_opportunity') {
    const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_research.save_opportunity', input.request_id, digest);
    if (cached) return cached;
    const saved = ws.records.saveRevision({
      kind: 'opportunity',
      id: input.opportunity.id,
      expected_revision: input.opportunity.expected_revision,
      created_by: 'host',
      scope: input.opportunity.scope,
      source_mode: input.opportunity.source_mode,
      evidence_refs: input.opportunity.evidence_refs,
      body: input.opportunity.body,
      status: input.opportunity.body.status,
    });
    const resp = okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      summary: `Saved opportunity ${saved.envelope.id} rev ${saved.envelope.revision} ('${saved.envelope.body.title}').`,
      source_modes: [saved.envelope.source_mode],
      data: { id: saved.envelope.id, revision: saved.envelope.revision, opportunity: saved.envelope },
      refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
    });
    ws.jobs.saveIdempotency('ads_research.save_opportunity', input.request_id, digest, resp);
    return resp;
  }

  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_research.save_experiment', input.request_id, digest);
  if (cached) return cached;
  const exp = input.experiment.body;
  const findings: string[] = [];
  if (exp.experiment_type === 'ai_max_intra_campaign' && (exp.split_percent.control !== 50 || exp.split_percent.treatment !== 50)) {
    findings.push('Intra-campaign AI Max experiments require a 50/50 traffic split under current Google documentation.');
  }
  if (!exp.account_customer_id) {
    findings.push('Draft experiment uses unbound account identity; bind a verified customer and campaign ID before live execution.');
  }
  const saved = ws.records.saveRevision({
    kind: 'experiment',
    id: input.experiment.id,
    expected_revision: input.experiment.expected_revision,
    created_by: 'host',
    scope: input.experiment.scope,
    source_mode: input.experiment.source_mode,
    evidence_refs: input.experiment.evidence_refs,
    body: exp,
  });
  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    summary: `Saved experiment spec ${saved.envelope.id} rev ${saved.envelope.revision} ('${exp.title}').`,
    source_modes: [saved.envelope.source_mode],
    data: { id: saved.envelope.id, revision: saved.envelope.revision, experiment: saved.envelope, validation_notes: findings },
    refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
    limitations: findings,
  });
  ws.jobs.saveIdempotency('ads_research.save_experiment', input.request_id, digest, resp);
  return resp;
}
