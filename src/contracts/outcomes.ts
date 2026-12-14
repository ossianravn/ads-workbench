import { z } from 'zod';
import {
  DataModeSchema,
  DecimalSchema,
  EvidenceRefSchema,
  IdSchema,
  LocalDateSchema,
  RefSchema,
  ScopeSchema,
  TimestampSchema,
} from './common.ts';

export const CohortBasisSchema = z.enum([
  'lead_acquired',
  'customer_acquired',
  'event_occurred',
  'reporting_period',
  'custom',
]);

export const JournalEntryBodySchema = z.object({
  business_unit_id: IdSchema,
  customer_id: IdSchema.nullable().optional(),
  cohort_id: IdSchema,
  cohort_basis: CohortBasisSchema,
  custom_cohort_definition: z.string().optional(),
  period_start: LocalDateSchema,
  period_end: LocalDateSchema,
  observed_at: TimestampSchema,
  metric: z.string().min(1),
  metric_definition: z.string().min(1),
  value: DecimalSchema.nullable(),
  unit: z.string().min(1),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  attribution_scope: z.string().min(1),
  source: z.string().min(1),
  source_record_id: z.string().min(1).nullable().optional(),
  source_version: z.string().min(1).nullable().optional(),
  completeness: z.enum(['complete', 'partial', 'unknown']),
  maturity: z.enum(['mature', 'provisional', 'unknown']),
  maturity_basis: z.string().optional(),
  supersedes_entry_id: IdSchema.nullable().optional(),
  correction_reason: z.string().optional(),
}).strict();

export const InferenceClassSchema = z.enum(['descriptive', 'modeled', 'experimental']);

export const VerdictSchema = z.enum([
  'maintain',
  'expand',
  'revise',
  'reverse',
  'observe',
  'inconclusive',
]);

export const EvaluationSpecSchema = z.object({
  goal_id: IdSchema,
  mechanism: z.string().min(1),
  primary_metric: z.object({
    name: z.string().min(1),
    unit: z.string().min(1),
    definition: z.string().min(1),
    required_source: z.string().min(1),
  }).strict(),
  secondary_metrics: z.array(z.object({
    name: z.string().min(1),
    unit: z.string().min(1),
    definition: z.string().min(1),
    required_source: z.string().min(1),
  }).strict()).default([]),
  baseline: z.object({
    snapshot_id: IdSchema.nullable(),
    window_description: z.string(),
    current_state_summary: z.string(),
    acquisition_prerequisite: z.string().optional(),
  }).strict(),
  method: InferenceClassSchema,
  assumptions: z.array(z.string()).default([]),
  review_condition: z.object({
    earliest_review_at: TimestampSchema.nullable(),
    maturity_condition: z.string().min(1),
    user_override_reason: z.string().optional(),
  }).strict(),
  comparison: z.string().min(1),
  decision_conditions: z.record(z.string(), z.string()),
  confounders: z.array(z.string()).default([]),
  required_evidence: z.array(z.string()).default([]),
}).strict();

export const EvaluationDraftSchema = z.object({
  draft_id: IdSchema,
  intervention_ref: RefSchema,
  implemented_at: TimestampSchema.nullable(),
  evaluation_spec: EvaluationSpecSchema,
  baseline_snapshot_refs: z.array(IdSchema),
  followup_snapshot_refs: z.array(IdSchema),
  control_snapshot_refs: z.array(IdSchema),
  journal_entry_refs: z.array(RefSchema),
  maturity_assessment: z.object({
    status: z.enum(['mature', 'provisional', 'unknown']),
    reason: z.string(),
  }).strict(),
  concurrent_changes: z.array(z.object({
    occurred_at: TimestampSchema,
    kind: z.string(),
    summary: z.string(),
    confounds_causal_attribution: z.boolean(),
  }).strict()),
  calculations: z.array(z.object({
    calculation_id: IdSchema,
    algorithm: z.string(),
    outputs: z.record(z.string(), z.unknown()),
    units: z.record(z.string(), z.string()),
  }).strict()),
  missing_inputs: z.array(z.string()),
  permissible_inference_classes: z.array(InferenceClassSchema),
}).strict();

export const OutcomeBodySchema = z.object({
  intervention_ref: RefSchema,
  draft_id: IdSchema,
  goal_id: IdSchema,
  expected_mechanism: z.string().min(1),
  evaluation_spec: EvaluationSpecSchema,
  baseline_snapshot_refs: z.array(IdSchema),
  followup_snapshot_refs: z.array(IdSchema),
  control_snapshot_refs: z.array(IdSchema),
  journal_entry_refs: z.array(RefSchema),
  maturity: z.enum(['mature', 'provisional', 'unknown']),
  calculation_refs: z.array(IdSchema),
  concurrent_changes: z.array(z.string()),
  inference_class: InferenceClassSchema,
  verdict: VerdictSchema,
  confidence_reason: z.string().min(1),
  next_action: z.string().min(1),
  revisit_at: TimestampSchema.optional(),
  revisit_condition: z.string().optional(),
  lessons: z.array(z.object({
    lesson: z.string().min(1),
    scope_conditions: z.string().min(1),
    uncertainty: z.string().min(1),
  }).strict()).default([]),
}).strict();

export const NextActionItemSchema = z.object({
  id: IdSchema,
  source_kind: z.string().min(1),
  source_ref: RefSchema,
  scope: ScopeSchema.optional(),
  reason_it_matters_now: z.string().min(1),
  priority_reasons: z.object({
    business_relevance: z.string(),
    evidence_strength: z.string(),
    plausible_effect: z.string(),
    effort: z.string(),
    information_gained: z.string(),
  }).strict(),
  supporting_evidence: z.array(EvidenceRefSchema),
  prerequisites: z.array(z.string()),
  suggested_action: z.string().min(1),
  recommended_workflow: z.string().min(1),
  status: z.enum(['ready', 'blocked', 'due', 'deferred_condition_met', 'unresolved']),
}).strict();

export const ArtifactMetadataBodySchema = z.object({
  artifact_id: IdSchema,
  mime_type: z.string().min(1),
  size_bytes: z.number().int().nonnegative(),
  digest: z.string().min(1),
  creator: z.string().min(1),
  creator_version: z.string().min(1),
  source_mode: DataModeSchema,
  relative_path: z.string().min(1),
  related_record_refs: z.array(RefSchema).default([]),
  template: z.string().optional(),
  format: z.string().optional(),
}).strict();

export type JournalEntryBody = z.infer<typeof JournalEntryBodySchema>;
export type InferenceClass = z.infer<typeof InferenceClassSchema>;
export type Verdict = z.infer<typeof VerdictSchema>;
export type EvaluationSpec = z.infer<typeof EvaluationSpecSchema>;
export type EvaluationDraft = z.infer<typeof EvaluationDraftSchema>;
export type OutcomeBody = z.infer<typeof OutcomeBodySchema>;
export type NextActionItem = z.infer<typeof NextActionItemSchema>;
export type ArtifactMetadataBody = z.infer<typeof ArtifactMetadataBodySchema>;
