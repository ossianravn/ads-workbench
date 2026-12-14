import type { DataMode } from '../contracts/common.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import type { ChangeSetBody, ExecutionBody } from '../contracts/execution.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsEvaluateInput } from '../contracts/mcpWorkflows.ts';
import type { EvaluationDraft, EvaluationSpec, JournalEntryBody } from '../contracts/outcomes.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { computeEvaluationDraft, validateOutcomeAgainstDraft } from '../domain/evaluationEngine.ts';
import type { AppContext } from './context.ts';

export { handleArtifact, handleNext } from './nextArtifactService.ts';

export async function handleEvaluate(ctx: AppContext, input: AdsEvaluateInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const reqDigest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>(`ads_evaluate.${input.action}`, input.request_id, reqDigest);
  if (cached) return cached;

  if (input.action === 'compute') {
    const planRec = ws.records.getRevision<ChangeSetBody>('change_set', input.intervention_ref.id, input.intervention_ref.revision);
    const execRec = !planRec ? ws.records.getRevision<ExecutionBody>('execution', input.intervention_ref.id, input.intervention_ref.revision) : null;

    let evalSpec: EvaluationSpec;
    let baselineIds: string[] = [];
    let implementedAt: string | null = null;
    let sourceMode: DataMode = 'synthetic';
    let scope = planRec?.scope ?? execRec?.scope;

    if (planRec) {
      evalSpec = (input.evaluation_spec ?? planRec.body.evaluation_spec) as EvaluationSpec;
      baselineIds = [planRec.body.source_snapshot_id];
      const execs = ws.executions.listExecutionsForPlan(planRec.id, planRec.revision);
      implementedAt = execs[0]?.completed_at ?? execs[0]?.started_at ?? null;
      sourceMode = planRec.source_mode;
    } else if (execRec) {
      const linkedPlan = ws.records.getRevision<ChangeSetBody>('change_set', execRec.body.plan_ref.id, execRec.body.plan_ref.revision);
      evalSpec = (input.evaluation_spec ?? linkedPlan?.body.evaluation_spec) as EvaluationSpec;
      if (linkedPlan) baselineIds = [linkedPlan.body.source_snapshot_id];
      implementedAt = execRec.body.completed_at ?? execRec.body.started_at;
      sourceMode = execRec.source_mode;
    } else {
      throw new AppError({ code: 'NOT_FOUND', message: `Intervention not found: ${input.intervention_ref.id}`, retryable: false, operation: 'ads_evaluate.compute' });
    }

    const readCampaignDaily = (snapIds: string[]) => {
      const rows: Record<string, unknown>[] = [];
      let currency = 'DKK';
      const changes: Array<{ occurred_at: string; kind: string; summary: string }> = [];
      for (const sid of snapIds) {
        const s = ws.records.getRevision<SnapshotBody>('snapshot', sid);
        if (!s) continue;
        if (s.body.currency) currency = s.body.currency;
        const cd = s.body.datasets.find((d) => d.recipe_id === 'campaign_daily');
        const normArt = cd?.artifacts.find((a) => a.role === 'normalized');
        if (normArt) rows.push(...ws.artifacts.readJsonlRows<Record<string, unknown>>(normArt.artifact_id));
        for (const ch of s.body.concurrent_changes) {
          changes.push({ occurred_at: ch.occurred_at, kind: ch.resource, summary: ch.summary });
        }
      }
      return { rows, currency, changes };
    };

    const baselineData = readCampaignDaily(baselineIds);
    const followupData = readCampaignDaily(input.followup_snapshot_ids);
    const controlData = readCampaignDaily(input.control_snapshot_ids ?? []);

    const journalEntries: Array<{ id: string; revision: number; body: JournalEntryBody }> = [];
    for (const ref of input.journal_entry_refs ?? []) {
      const j = ws.records.getRevision<JournalEntryBody>('journal', ref.id, ref.revision);
      if (j) journalEntries.push({ id: j.id, revision: j.revision, body: j.body });
    }

    const draft = computeEvaluationDraft({
      interventionRef: input.intervention_ref,
      implementedAt,
      evaluationSpec: evalSpec,
      currency: followupData.currency ?? baselineData.currency,
      baselineCampaignRows: baselineData.rows,
      followupCampaignRows: followupData.rows,
      controlCampaignRows: controlData.rows,
      baselineSnapshotIds: baselineIds,
      followupSnapshotIds: input.followup_snapshot_ids,
      controlSnapshotIds: input.control_snapshot_ids ?? [],
      concurrentChanges: followupData.changes,
      journalEntries,
      hasArmLevelExperimentData: (input.control_snapshot_ids?.length ?? 0) > 0 && evalSpec.method === 'experimental',
    });

    const savedDraft = ws.records.saveRevision({
      kind: 'calculation',
      id: draft.draft_id,
      expected_revision: 0,
      created_by: 'service',
      scope,
      source_mode: sourceMode,
      evidence_refs: [
        ...baselineIds.map((id) => ({ snapshot_id: id })),
        ...input.followup_snapshot_ids.map((id) => ({ snapshot_id: id })),
      ],
      body: {
        algorithm: 'evaluation_draft_v1',
        algorithm_version: '1.0.0',
        input_refs: [{ record_id: input.intervention_ref.id }],
        filters: {},
        grouping: [],
        parameters: {},
        outputs: draft as unknown as Record<string, unknown>,
        units: {},
        assumptions: evalSpec.assumptions,
        computed_at: new Date().toISOString(),
      },
    });

    const resp = okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: draft.missing_inputs.length > 0 ? 'partial' : 'completed',
      summary: `Computed EvaluationDraft ${draft.draft_id} (permissible inference: ${draft.permissible_inference_classes.join(', ')}; confounders: ${draft.concurrent_changes.filter((c) => c.confounds_causal_attribution).length}).`,
      source_modes: [sourceMode],
      data: { draft_ref: { id: savedDraft.envelope.id, revision: savedDraft.envelope.revision }, draft },
      refs: [{ record_id: savedDraft.envelope.id, revision: savedDraft.envelope.revision }],
    });
    ws.jobs.saveIdempotency('ads_evaluate.compute', input.request_id, reqDigest, resp);
    return resp;
  }

  const draftRec = ws.records.getRevision<{ outputs: EvaluationDraft }>('calculation', input.draft_ref.id, input.draft_ref.revision);
  if (!draftRec) {
    throw new AppError({ code: 'NOT_FOUND', message: `EvaluationDraft not found: ${input.draft_ref.id}`, retryable: false, operation: 'ads_evaluate.save' });
  }
  const draft = draftRec.body.outputs;
  validateOutcomeAgainstDraft(draft, input.outcome.body);

  const saved = ws.records.saveRevision({
    kind: 'outcome',
    id: input.outcome.id,
    expected_revision: input.outcome.expected_revision,
    created_by: 'host',
    scope: input.outcome.scope ?? draftRec.scope,
    source_mode: input.outcome.source_mode,
    evidence_refs: [...input.outcome.evidence_refs, { record_id: draftRec.id, revision: draftRec.revision }],
    body: input.outcome.body,
    status: input.outcome.body.verdict,
  });

  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    summary: `Saved Outcome ${saved.envelope.id} rev ${saved.envelope.revision} (verdict: ${saved.envelope.body.verdict}, inference: ${saved.envelope.body.inference_class}).`,
    source_modes: [saved.envelope.source_mode],
    data: { id: saved.envelope.id, revision: saved.envelope.revision, outcome: saved.envelope },
    refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
    next_actions: saved.envelope.body.verdict === 'reverse'
      ? [{ action: 'ads_changes(prepare)', reason: 'Outcome verdict is reverse; prepare a deliberate compensation plan (not executed automatically).', related_id: saved.envelope.id }]
      : [],
  });
  ws.jobs.saveIdempotency('ads_evaluate.save', input.request_id, reqDigest, resp);
  return resp;
}
