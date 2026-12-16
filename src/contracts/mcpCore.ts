import { z } from 'zod';
import {
  IdSchema,
  RecordKindSchema,
  recordInputSchema,
  RefSchema,
  ScopeSchema,
  WindowSchema,
} from './common.ts';
import { AccountProfileBodySchema } from './profile.ts';

export const AdsWorkspaceInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('open'),
    path: z.string().min(1).optional(),
    create: z.boolean().optional(),
  }).strict(),
  z.object({
    action: z.literal('get'),
    workspace_id: IdSchema,
  }).strict(),
  z.object({
    action: z.literal('select_account'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    scope: ScopeSchema,
  }).strict(),
  z.object({
    action: z.literal('seed_demo'),
    workspace_id: IdSchema,
    scenario: z.enum(['search-v1']).optional(),
  }).strict(),
  z.object({
    action: z.literal('export'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    record_refs: z.array(RefSchema).optional(),
    scope: ScopeSchema.optional(),
    output_path: z.string().min(1).optional(),
  }).strict(),
  z.object({
    action: z.literal('import'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    bundle_path: z.string().min(1),
    connection_mapping: z.record(z.string(), z.string()).optional(),
  }).strict(),
]);

export const AdsDoctorInputSchema = z.object({
  workspace_id: IdSchema,
  scope: ScopeSchema.optional(),
  probe: z.enum(['configuration', 'read', 'supported_validation']).optional(),
  plan_ref: RefSchema.optional(),
  force_refresh: z.boolean().optional(),
}).strict();

export const AdsAccountsInputSchema = z.object({
  workspace_id: IdSchema,
  connection_id: IdSchema,
  root_customer_ids: z.array(IdSchema).optional(),
  refresh: z.boolean().optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
}).strict();

export const AdsProfileInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('get'),
    workspace_id: IdSchema,
    profile_id: IdSchema.optional(),
    scope: ScopeSchema.optional(),
    revision: z.number().int().positive().optional(),
  }).strict(),
  z.object({
    action: z.literal('upsert'),
    workspace_id: IdSchema,
    request_id: IdSchema,
    profile: recordInputSchema(AccountProfileBodySchema),
  }).strict(),
]);

export const AdsCollectInputSchema = z.object({
  workspace_id: IdSchema,
  request_id: IdSchema,
  scope: ScopeSchema,
  windows: z.array(WindowSchema).min(1),
  recipe_ids: z.array(z.string().min(1)).min(1),
  profile_ref: RefSchema,
  freshness: z.enum(['live', 'reuse_snapshot', 'queries_only']),
  existing_snapshot_id: IdSchema.optional(),
  question: z.string().min(1),
}).strict();

export const AdsImportInputSchema = z.object({
  workspace_id: IdSchema,
  request_id: IdSchema,
  kind: z.enum(['ads_export', 'research', 'business_document', 'site_observation']),
  source_path: z.string().min(1),
  more_source_paths: z.array(z.string().min(1)).optional().describe('The next pages of the same answer, one file each, when the tool gives a page at a time.'),
  scope: ScopeSchema.optional(),
  snapshot_id: IdSchema.optional(),
  manifest: z.record(z.string(), z.unknown()).optional(),
  mapping: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const QueryAggregateSchema = z.object({
  field: z.string().min(1),
  fn: z.enum(['sum', 'count', 'min', 'max']),
  as: z.string().min(1),
}).strict();

const ScalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const QueryFilterSchema = z.object({
  field: z.string().min(1),
  op: z.enum(['eq', 'in', 'gt', 'gte', 'lt', 'lte', 'is_null', 'contains']),
  value: z.union([ScalarSchema, z.array(ScalarSchema)]).optional(),
}).strict();

export const QueryOrderSchema = z.object({
  field: z.string().min(1),
  direction: z.enum(['asc', 'desc']),
}).strict();

export const AdsQueryInputSchema = z.object({
  workspace_id: IdSchema,
  dataset_id: IdSchema,
  select: z.array(z.string().min(1)).optional(),
  group_by: z.array(z.string().min(1)).optional(),
  aggregates: z.array(QueryAggregateSchema).optional(),
  filters: z.array(QueryFilterSchema).optional(),
  order_by: z.array(QueryOrderSchema).optional(),
  limit: z.number().int().min(1).max(200).optional(),
  cursor: z.string().optional(),
}).strict();

export const AdsJobInputSchema = z.object({
  workspace_id: IdSchema,
  job_id: IdSchema,
  action: z.enum(['status', 'cancel', 'resume']),
}).strict();

export const AdsRecordInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('get'),
    workspace_id: IdSchema,
    kind: RecordKindSchema,
    id: IdSchema,
    revision: z.number().int().positive().optional(),
    fields: z.array(z.string().min(1)).optional(),
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }).strict(),
  z.object({
    action: z.literal('list'),
    workspace_id: IdSchema,
    kind: RecordKindSchema,
    scope: ScopeSchema.optional(),
    status: z.array(z.string().min(1)).optional(),
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }).strict(),
]);

export type AdsWorkspaceInput = z.infer<typeof AdsWorkspaceInputSchema>;
export type AdsDoctorInput = z.infer<typeof AdsDoctorInputSchema>;
export type AdsAccountsInput = z.infer<typeof AdsAccountsInputSchema>;
export type AdsProfileInput = z.infer<typeof AdsProfileInputSchema>;
export type AdsCollectInput = z.infer<typeof AdsCollectInputSchema>;
export type AdsImportInput = z.infer<typeof AdsImportInputSchema>;
export type AdsQueryInput = z.infer<typeof AdsQueryInputSchema>;
export type AdsJobInput = z.infer<typeof AdsJobInputSchema>;
export type AdsRecordInput = z.infer<typeof AdsRecordInputSchema>;
