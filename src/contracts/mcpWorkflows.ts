import { z } from 'zod';
import {
  EvidenceRefSchema,
  IdSchema,
  recordInputSchema,
  RefSchema,
  ScopeSchema,
  TimestampSchema,
} from './common.ts';
import { FindingBodySchema, FindingStatusSchema } from './analysis.ts';
import {
  ExperimentSpecBodySchema,
  OpportunityBodySchema,
  ResearchRequestSchema,
  SiteBriefBodySchema,
} from './planning.ts';
import { CampaignSpecBodySchema, EditorObservationSchema } from './campaign.ts';
import { OperationProposalSchema } from './execution.ts';
import { EvaluationSpecSchema, JournalEntryBodySchema, OutcomeBodySchema } from './outcomes.ts';

export const AdsAnalyzeInputSchema = z.object({
  workspace_id: IdSchema,
  request_id: IdSchema,
  snapshot_id: IdSchema,
  profile_ref: RefSchema,
  goal_id: IdSchema,
  question: z.string().min(1),
  mode: z.enum(['audit', 'diagnose', 'intent', 'tracking', 'ai_max']),
  rule_ids: z.array(z.string().min(1)).optional(),
  comparison_snapshot_id: IdSchema.optional(),
}).strict();

export const FindingRevisitSchema = z.object({
  revisit_at: TimestampSchema.optional(),
  condition: z.string().optional(),
  user_reason: z.string().optional(),
}).strict();

export const AdsFindingsInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    finding: recordInputSchema(FindingBodySchema),
  }).strict(),
  z.object({
    action: z.literal('transition'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    finding_ref: RefSchema,
    expected_revision: z.number().int().positive(),
    status: FindingStatusSchema,
    reason: z.string().min(1),
    evidence_refs: z.array(EvidenceRefSchema).optional(),
    revisit: FindingRevisitSchema.optional(),
  }).strict(),
]);

export const AdsResearchInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    request: ResearchRequestSchema,
  }).strict(),
  z.object({
    action: z.literal('save_opportunity'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    opportunity: recordInputSchema(OpportunityBodySchema),
  }).strict(),
  z.object({
    action: z.literal('save_experiment'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    experiment: recordInputSchema(ExperimentSpecBodySchema),
  }).strict(),
  z.object({
    action: z.literal('ad_groups'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    source_paths: z.array(z.string().min(1)).min(1).max(3),
  }).strict(),
]);

export const AdsCampaignInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    spec: recordInputSchema(CampaignSpecBodySchema),
  }).strict(),
  z.object({
    action: z.literal('validate'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    spec_ref: RefSchema,
    export_profile_id: z.string().min(1).optional(),
    validation_scope: z.enum(['structure', 'complete']),
  }).strict(),
  z.object({
    action: z.literal('export'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    spec_ref: RefSchema,
    export_profile_id: z.string().min(1),
    entity_ids: z.array(IdSchema).optional(),
    output_path: z.string().min(1).optional(),
  }).strict(),
  z.object({
    action: z.literal('record_delivery'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    delivery_ref: RefSchema,
    expected_revision: z.number().int().positive(),
    observations: z.array(EditorObservationSchema).min(1),
  }).strict(),
  z.object({
    action: z.literal('save_site_brief'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    brief: recordInputSchema(SiteBriefBodySchema),
  }).strict(),
]);

export const AdsChangesInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('prepare'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    scope: ScopeSchema,
    profile_ref: RefSchema,
    snapshot_id: IdSchema,
    finding_refs: z.array(RefSchema).min(1),
    operations: z.array(OperationProposalSchema).min(1),
    evaluation_spec: EvaluationSpecSchema,
  }).strict(),
  z.object({
    action: z.literal('revise'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    plan_ref: RefSchema,
    expected_revision: z.number().int().positive(),
    operations: z.array(OperationProposalSchema).min(1),
    evaluation_spec: EvaluationSpecSchema,
    reason: z.string().min(1),
  }).strict(),
  z.object({
    action: z.literal('validate'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    plan_ref: RefSchema,
    digest: z.string().min(1),
  }).strict(),
  z.object({
    action: z.literal('cancel'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    plan_ref: RefSchema,
    reason: z.string().min(1),
  }).strict(),
]);

export const AdsExecuteInputSchema = z.object({
  workspace_id: IdSchema,
  request_id: IdSchema,
  plan_ref: RefSchema,
  digest: z.string().min(1),
  authority_ref: IdSchema.optional(),
}).strict();

export const AdsReconcileInputSchema = z.object({
  workspace_id: IdSchema,
  request_id: IdSchema,
  execution_id: IdSchema,
}).strict();

export const AdsJournalInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('append'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    entries: z.array(recordInputSchema(JournalEntryBodySchema)).min(1),
  }).strict(),
  z.object({
    action: z.literal('correct'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    entry_ref: RefSchema,
    expected_revision: z.number().int().positive(),
    replacement: JournalEntryBodySchema,
    reason: z.string().min(1),
  }).strict(),
  z.object({
    action: z.literal('import'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    source_path: z.string().min(1),
    scope: ScopeSchema.optional(),
    commit_mode: z.enum(['all_valid', 'partial']).default('all_valid'),
  }).strict(),
  z.object({
    action: z.literal('list'),
    workspace_id: IdSchema,
    scope: ScopeSchema.optional(),
    cohort_id: IdSchema.optional(),
    metric: z.string().min(1).optional(),
    as_of: TimestampSchema.optional(),
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }).strict(),
]);

export const AdsEvaluateInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('compute'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    intervention_ref: RefSchema,
    evaluation_spec: EvaluationSpecSchema.optional(),
    followup_snapshot_ids: z.array(IdSchema),
    journal_entry_refs: z.array(RefSchema).optional(),
    control_snapshot_ids: z.array(IdSchema).optional(),
  }).strict(),
  z.object({
    action: z.literal('save'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    draft_ref: RefSchema,
    outcome: recordInputSchema(OutcomeBodySchema),
  }).strict(),
]);

export const AdsNextInputSchema = z.object({
  workspace_id: IdSchema,
  scope: ScopeSchema.optional(),
  as_of: TimestampSchema.optional(),
  limit: z.number().int().min(1).max(20).optional(),
}).strict();

export const NarrativeSectionSchema = z.object({
  heading: z.string().min(1),
  text: z.string().min(1),
  evidence_refs: z.array(EvidenceRefSchema).default([]),
}).strict();

export const ArtifactTemplateSchema = z.enum([
  'decision_brief',
  'evidence_appendix',
  'opportunity_table',
  'campaign_review',
  'change_review',
  'execution_receipt',
  'outcome_review',
  'site_brief',
]);

export const AdsArtifactInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('render'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    template: ArtifactTemplateSchema,
    record_refs: z.array(RefSchema).min(1),
    format: z.enum(['markdown', 'json', 'csv']),
    narrative: z.array(NarrativeSectionSchema).optional(),
    output_path: z.string().min(1).optional(),
  }).strict(),
  z.object({
    action: z.literal('read'),
    workspace_id: IdSchema,
    artifact_id: IdSchema,
    offset: z.number().int().nonnegative().optional(),
    length: z.number().int().min(1).max(65536).optional(),
  }).strict(),
]);

export type AdsAnalyzeInput = z.infer<typeof AdsAnalyzeInputSchema>;
export type AdsFindingsInput = z.infer<typeof AdsFindingsInputSchema>;
export type AdsResearchInput = z.infer<typeof AdsResearchInputSchema>;
export type AdsCampaignInput = z.infer<typeof AdsCampaignInputSchema>;
export type AdsChangesInput = z.infer<typeof AdsChangesInputSchema>;
export type AdsExecuteInput = z.infer<typeof AdsExecuteInputSchema>;
export type AdsReconcileInput = z.infer<typeof AdsReconcileInputSchema>;
export type AdsJournalInput = z.infer<typeof AdsJournalInputSchema>;
export type AdsEvaluateInput = z.infer<typeof AdsEvaluateInputSchema>;
export type AdsNextInput = z.infer<typeof AdsNextInputSchema>;
export type AdsArtifactInput = z.infer<typeof AdsArtifactInputSchema>;
