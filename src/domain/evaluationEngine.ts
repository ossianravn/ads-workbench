import { randomUUID } from 'node:crypto';
import type { Ref } from '../contracts/common.ts';
import type { EvaluationDraft, EvaluationSpec, InferenceClass, JournalEntryBody, OutcomeBody } from '../contracts/outcomes.ts';
import { AppError } from '../contracts/errors.ts';
import { computeDeliveryTotals, decomposeCpaChange } from './analysisMetrics.ts';
import { resultMovingKinds } from './controlMath.ts';
import { computeCompatibleCloseRate } from './journalRules.ts';

export function computeEvaluationDraft(params: {
  interventionRef: Ref;
  implementedAt: string | null;
  evaluationSpec: EvaluationSpec;
  currency: string;
  baselineCampaignRows: Record<string, unknown>[];
  followupCampaignRows: Record<string, unknown>[];
  controlCampaignRows: Record<string, unknown>[];
  baselineSnapshotIds: string[];
  followupSnapshotIds: string[];
  controlSnapshotIds: string[];
  concurrentChanges: Array<{ occurred_at: string; kind: string; summary: string }>;
  journalEntries: Array<{ id: string; revision: number; body: JournalEntryBody }>;
  hasArmLevelExperimentData: boolean;
}): EvaluationDraft {
  const missingInputs: string[] = [];
  const calculations: EvaluationDraft['calculations'] = [];

  if (params.baselineCampaignRows.length === 0) missingInputs.push('baseline_snapshot_metrics');
  if (params.followupCampaignRows.length === 0) missingInputs.push('followup_snapshot_metrics');

  if (params.baselineCampaignRows.length > 0 && params.followupCampaignRows.length > 0) {
    const before = computeDeliveryTotals(params.baselineCampaignRows, { currency: params.currency });
    const after = computeDeliveryTotals(params.followupCampaignRows, { currency: params.currency });
    const delta = decomposeCpaChange(before, after);
    calculations.push({
      calculation_id: `calc_eval_${randomUUID().slice(0, 8)}`,
      algorithm: 'before_after_delivery_decomposition_v1',
      outputs: { before, after, delta },
      units: { spend_major: params.currency, cpa: params.currency, conversions: 'count' },
    });
  }

  const leadEntries = params.journalEntries.filter((e) => e.body.metric.includes('lead'));
  const custEntries = params.journalEntries.filter((e) => e.body.metric.includes('customer'));
  if (leadEntries.length > 0 && custEntries.length > 0) {
    const closeRate = computeCompatibleCloseRate({ leadEntries, customerEntries: custEntries });
    calculations.push({
      calculation_id: `calc_jrn_${randomUUID().slice(0, 8)}`,
      algorithm: 'journal_compatible_close_rate_v1',
      outputs: closeRate,
      units: { close_rate: 'ratio', leads_total: 'count', customers_total: 'count' },
    });
  }

  // A change confounds when it touches a setting that moves results: budget, bidding, a conversion
  // setting, or a campaign's status, networks or location rule. `kind` is the changed resource type and
  // `summary` holds the changed fields. The word match on `kind` covers changes named in an import.
  const annotatedChanges = params.concurrentChanges.map((ch) => ({
    ...ch,
    confounds_causal_attribution:
      resultMovingKinds(ch.kind, ch.summary).length > 0 || /conversion|tracking|goal|budget|bidding/.test(ch.kind.toLowerCase()),
  }));

  const hasConfounder = annotatedChanges.some((c) => c.confounds_causal_attribution);
  const permissible: InferenceClass[] = ['descriptive'];
  if (params.evaluationSpec.method === 'modeled' && !hasConfounder && missingInputs.length === 0) {
    permissible.push('modeled');
  }
  if (params.hasArmLevelExperimentData && params.controlSnapshotIds.length > 0 && !hasConfounder) {
    permissible.push('experimental');
  }

  const allMature = params.journalEntries.length > 0 && params.journalEntries.every((e) => e.body.maturity === 'mature');
  const maturityStatus: EvaluationDraft['maturity_assessment'] =
    params.journalEntries.length === 0
      ? { status: 'unknown', reason: 'No journal cohort maturity entries linked; assess Ads conversion lag separately.' }
      : allMature
        ? { status: 'mature', reason: 'Linked business journal observations are marked mature.' }
        : { status: 'provisional', reason: 'One or more linked business journal observations are provisional or unknown maturity.' };

  return {
    draft_id: `draft_${randomUUID()}`,
    intervention_ref: params.interventionRef,
    implemented_at: params.implementedAt,
    evaluation_spec: params.evaluationSpec,
    baseline_snapshot_refs: params.baselineSnapshotIds,
    followup_snapshot_refs: params.followupSnapshotIds,
    control_snapshot_refs: params.controlSnapshotIds,
    journal_entry_refs: params.journalEntries.map((e) => ({ id: e.id, revision: e.revision })),
    maturity_assessment: maturityStatus,
    concurrent_changes: annotatedChanges,
    calculations,
    missing_inputs: missingInputs,
    permissible_inference_classes: permissible,
  };
}

export function validateOutcomeAgainstDraft(draft: EvaluationDraft, outcome: OutcomeBody): void {
  if (!draft.permissible_inference_classes.includes(outcome.inference_class)) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Claimed inference_class '${outcome.inference_class}' is not supported by draft '${draft.draft_id}'. Permissible: ${draft.permissible_inference_classes.join(', ')}.`,
      retryable: false,
      operation: 'ads_evaluate.save',
      details: {
        claimed: outcome.inference_class,
        permissible: draft.permissible_inference_classes,
        concurrent_confounders: draft.concurrent_changes.filter((c) => c.confounds_causal_attribution),
      },
    });
  }
}
