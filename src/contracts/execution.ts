import { z } from 'zod';
import {
  DataModeSchema,
  EvidenceRefSchema,
  IdSchema,
  RefSchema,
  ScopeSchema,
  TimestampSchema,
  VersionsSchema,
} from './common.ts';

export const AcceptedConflictSchema = z.object({
  conflict_id: IdSchema,
  reason: z.string().min(1),
  authority_ref: IdSchema,
}).strict();

export const OperationProposalSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('campaign_negative_exact_add'),
    campaign_resource: z.string().regex(/^customers\/\d+\/campaigns\/\d+$/, 'Must be customers/<id>/campaigns/<id>'),
    text: z.string().min(1),
    finding_ref: RefSchema,
    rationale: z.string().min(1),
    accepted_conflicts: z.array(AcceptedConflictSchema).optional(),
  }).strict(),
  z.object({
    type: z.literal('campaign_negative_created_remove'),
    criterion_resource: z.string().regex(/^customers\/\d+\/campaignCriteria\/\d+~\d+$/, 'Must be customers/<id>/campaignCriteria/<campaign>~<criterion>'),
    original_receipt_id: IdSchema,
    finding_ref: RefSchema,
    rationale: z.string().min(1),
  }).strict(),
]);

export const PlannedOperationSchema = z.object({
  operation_id: IdSchema,
  operation_key: z.string().min(1),
  remote_effect_key: z.string().min(1),
  type: z.enum(['campaign_negative_exact_add', 'campaign_negative_created_remove']),
  target: z.object({
    customer_id: IdSchema,
    campaign_id: IdSchema,
    campaign_resource: z.string().min(1),
    criterion_resource: z.string().optional(),
  }).strict(),
  payload: z.object({
    original_text: z.string().optional(),
    normalized_text: z.string().optional(),
    normalization_version: z.string().optional(),
    match_type: z.literal('EXACT').optional(),
    negative: z.literal(true).optional(),
    criterion_resource: z.string().optional(),
    original_receipt_id: IdSchema.optional(),
  }).strict(),
  before_state: z.record(z.string(), z.unknown()),
  expected_after_state: z.record(z.string(), z.unknown()),
  dependency_group: z.string().optional(),
  rationale: z.string().min(1),
  finding_ref: RefSchema,
  source_refs: z.array(EvidenceRefSchema),
  accepted_conflicts: z.array(AcceptedConflictSchema).default([]),
  unresolved_conflicts: z.array(z.object({
    conflict_id: IdSchema,
    severity: z.enum(['confirmed_collision', 'potential_collision']),
    reason: z.string(),
    examples: z.array(z.string()),
  }).strict()).default([]),
}).strict();

export const ChangeSetBodySchema = z.object({
  scope: ScopeSchema,
  finding_refs: z.array(RefSchema),
  profile_ref: RefSchema,
  source_snapshot_id: IdSchema,
  versions: VersionsSchema,
  ordered_operations: z.array(PlannedOperationSchema).min(1),
  before_state_fingerprint: z.string().min(1),
  before_state_refs: z.array(EvidenceRefSchema),
  pinned_validation_rule_versions: z.record(z.string(), z.string()),
  canonical_digest: z.string().min(1),
  evaluation_spec: z.record(z.string(), z.unknown()),
  revision_reason: z.string().optional(),
}).strict();

export const ChangeSetStateSchema = z.enum([
  'draft',
  'prepared',
  'validated',
  'ready',
  'executing',
  'completed',
  'partial',
  'needs_reconciliation',
  'failed',
  'cancelled',
  'superseded',
]);

export const OperationStateSchema = z.enum([
  'pending',
  'submitted',
  'applied_unverified',
  'verified_added',
  'verified_removed',
  'already_satisfied',
  'failed',
  'unknown',
  'unresolved',
  'cancelled',
  'stale',
]);

export const AuthorityGrantSchema = z.object({
  authority_ref: IdSchema,
  origin: z.enum(['delegated_policy', 'trusted_host_grant', 'local_user_grant']),
  issuer: z.string().min(1),
  task_or_grant_ref: z.string().min(1),
  scope: ScopeSchema,
  operation_types: z.array(z.enum(['campaign_negative_exact_add', 'campaign_negative_created_remove'])).min(1),
  plan_id: IdSchema.optional(),
  plan_revision: z.number().int().positive().optional(),
  plan_digest: z.string().optional(),
  allowed_conflict_ids: z.array(IdSchema).optional(),
  granted_at: TimestampSchema,
  expires_at: TimestampSchema.optional(),
  limits: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const ExecutionReceiptSchema = z.object({
  receipt_id: IdSchema,
  execution_id: IdSchema,
  plan_id: IdSchema,
  plan_revision: z.number().int().positive(),
  plan_digest: z.string().min(1),
  operation_id: IdSchema,
  operation_key: z.string().min(1),
  remote_effect_key: z.string().min(1),
  attempt_number: z.number().int().positive(),
  authority_ref: IdSchema,
  source_mode: DataModeSchema,
  submitted_at: TimestampSchema.nullable(),
  google_request_id: z.string().nullable(),
  provider_result: z.record(z.string(), z.unknown()).nullable(),
  provider_error: z.record(z.string(), z.unknown()).nullable(),
  operation_index: z.number().int().nonnegative().nullable(),
  criterion_resource: z.string().nullable(),
  created_by_plugin: z.boolean(),
  state: OperationStateSchema,
  fresh_readback_refs: z.array(EvidenceRefSchema),
  verified_at: TimestampSchema.nullable(),
  resolution_reason: z.string().min(1),
}).strict();

export const ExecutionBodySchema = z.object({
  execution_id: IdSchema,
  plan_ref: RefSchema,
  plan_digest: z.string().min(1),
  scope: ScopeSchema,
  authority_ref: IdSchema,
  authority_origin: z.enum(['delegated_policy', 'trusted_host_grant', 'local_user_grant']),
  source_mode: DataModeSchema,
  started_at: TimestampSchema,
  completed_at: TimestampSchema.nullable(),
  state: ChangeSetStateSchema,
  counts: z.object({
    selected: z.number().int().nonnegative(),
    submitted: z.number().int().nonnegative(),
    verified_added: z.number().int().nonnegative(),
    already_satisfied: z.number().int().nonnegative(),
    verified_removed: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    stale: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
    unresolved: z.number().int().nonnegative(),
  }).strict(),
  receipts: z.array(ExecutionReceiptSchema),
  evaluation_due_at: TimestampSchema.nullable().optional(),
}).strict();

export type OperationProposal = z.infer<typeof OperationProposalSchema>;
export type PlannedOperation = z.infer<typeof PlannedOperationSchema>;
export type ChangeSetBody = z.infer<typeof ChangeSetBodySchema>;
export type ChangeSetState = z.infer<typeof ChangeSetStateSchema>;
export type OperationState = z.infer<typeof OperationStateSchema>;
export type AuthorityGrant = z.infer<typeof AuthorityGrantSchema>;
export type ExecutionReceipt = z.infer<typeof ExecutionReceiptSchema>;
export type ExecutionBody = z.infer<typeof ExecutionBodySchema>;
