import { z } from 'zod';
import { DataModeSchema, EvidenceRefSchema, IdSchema, ScopeSchema, TimestampSchema } from './common.ts';

export const ErrorCodeSchema = z.enum([
  'INVALID_INPUT',
  'INVALID_QUERY',
  'AUTH_REQUIRED',
  'ACCESS_DENIED',
  'UNSUPPORTED_CAPABILITY',
  'RATE_LIMITED',
  'TRANSIENT_PROVIDER_ERROR',
  'PARTIAL_EVIDENCE',
  'INCOMPATIBLE_GRAIN',
  'REVISION_CONFLICT',
  'REQUEST_CONFLICT',
  'STALE_PLAN',
  'AUTHORIZATION_REQUIRED',
  'UNKNOWN_WRITE_OUTCOME',
  'WORKSPACE_INCOMPATIBLE',
  'ARTIFACT_CONFLICT',
  'NOT_FOUND',
  'CANCELLED',
]);

export const FieldErrorSchema = z.object({
  path: z.string(),
  message: z.string(),
}).strict();

export const WorkbenchErrorSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string().min(1),
  retryable: z.boolean(),
  operation: z.string().min(1),
  scope: ScopeSchema.optional(),
  provider_code: z.string().optional(),
  provider_request_id: z.string().optional(),
  field_errors: z.array(FieldErrorSchema).optional(),
  diagnostic_ref: EvidenceRefSchema.optional(),
  retry_after_ms: z.number().int().nonnegative().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const JobStateSchema = z.enum([
  'queued',
  'running',
  'completed',
  'partial',
  'failed',
  'cancel_requested',
  'cancelled',
  'interrupted',
]);

export const JobHandleSchema = z.object({
  id: IdSchema,
  state: JobStateSchema,
  poll_after_ms: z.number().int().nonnegative(),
}).strict();

export const JobRecordSchema = z.object({
  id: IdSchema,
  kind: z.string().min(1),
  workspace_id: IdSchema,
  scope: ScopeSchema.optional(),
  request_id: IdSchema.optional(),
  input_digest: z.string().min(1),
  state: JobStateSchema,
  owner_instance_id: z.string().min(1).nullable(),
  heartbeat_at: TimestampSchema.nullable(),
  lease_expires_at: TimestampSchema.nullable(),
  created_at: TimestampSchema,
  started_at: TimestampSchema.nullable(),
  updated_at: TimestampSchema,
  completed_at: TimestampSchema.nullable(),
  steps_completed: z.number().int().nonnegative(),
  steps_total: z.number().int().nonnegative().nullable(),
  checkpoint_refs: z.array(EvidenceRefSchema),
  output_refs: z.array(EvidenceRefSchema),
  error: WorkbenchErrorSchema.optional(),
  cancellation_requested: z.boolean(),
}).strict();

export const NextActionHintSchema = z.object({
  action: z.string().min(1),
  reason: z.string().min(1),
  related_id: IdSchema.optional(),
}).strict();

export const ResultStatusSchema = z.enum(['completed', 'accepted', 'partial', 'needs_input', 'error']);

export const ResultEnvelopeSchema = z.object({
  schema_version: z.literal('1.0'),
  request_id: IdSchema.optional(),
  workspace_id: IdSchema.optional(),
  status: ResultStatusSchema,
  summary: z.string(),
  source_modes: z.array(DataModeSchema),
  data: z.unknown().nullable(),
  refs: z.array(EvidenceRefSchema),
  limitations: z.array(z.string()),
  next_actions: z.array(NextActionHintSchema),
  job: JobHandleSchema.optional(),
  error: WorkbenchErrorSchema.optional(),
}).strict();

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
export type FieldError = z.infer<typeof FieldErrorSchema>;
export type WorkbenchError = z.infer<typeof WorkbenchErrorSchema>;
export type JobState = z.infer<typeof JobStateSchema>;
export type JobHandle = z.infer<typeof JobHandleSchema>;
export type JobRecord = z.infer<typeof JobRecordSchema>;
export type NextActionHint = z.infer<typeof NextActionHintSchema>;
export type ResultStatus = z.infer<typeof ResultStatusSchema>;

export interface ResultEnvelope<T = unknown> {
  schema_version: '1.0';
  request_id?: string;
  workspace_id?: string;
  status: ResultStatus;
  summary: string;
  source_modes: Array<'live' | 'imported' | 'synthetic'>;
  data: T | null;
  refs: z.infer<typeof EvidenceRefSchema>[];
  limitations: string[];
  next_actions: NextActionHint[];
  job?: JobHandle;
  error?: WorkbenchError;
}

export class AppError extends Error {
  readonly workbenchError: WorkbenchError;

  constructor(err: WorkbenchError) {
    super(err.message);
    this.name = 'AppError';
    this.workbenchError = err;
  }
}

export function okEnvelope<T>(params: {
  workspace_id?: string;
  request_id?: string;
  status?: Exclude<ResultStatus, 'error'>;
  summary: string;
  source_modes?: Array<'live' | 'imported' | 'synthetic'>;
  data: T | null;
  refs?: z.infer<typeof EvidenceRefSchema>[];
  limitations?: string[];
  next_actions?: NextActionHint[];
  job?: JobHandle;
  error?: WorkbenchError;
}): ResultEnvelope<T> {
  return {
    schema_version: '1.0',
    ...(params.request_id ? { request_id: params.request_id } : {}),
    ...(params.workspace_id ? { workspace_id: params.workspace_id } : {}),
    status: params.status ?? 'completed',
    summary: params.summary,
    source_modes: params.source_modes ?? [],
    data: params.data,
    refs: params.refs ?? [],
    limitations: params.limitations ?? [],
    next_actions: params.next_actions ?? [],
    ...(params.job ? { job: params.job } : {}),
    ...(params.error ? { error: params.error } : {}),
  };
}

export function errorEnvelope(params: {
  error: WorkbenchError;
  workspace_id?: string;
  request_id?: string;
  summary?: string;
  source_modes?: Array<'live' | 'imported' | 'synthetic'>;
  refs?: z.infer<typeof EvidenceRefSchema>[];
  next_actions?: NextActionHint[];
}): ResultEnvelope<null> {
  return {
    schema_version: '1.0',
    ...(params.request_id ? { request_id: params.request_id } : {}),
    ...(params.workspace_id ? { workspace_id: params.workspace_id } : {}),
    status: 'error',
    summary: params.summary ?? params.error.message,
    source_modes: params.source_modes ?? [],
    data: null,
    refs: params.refs ?? [],
    limitations: [],
    next_actions: params.next_actions ?? [],
    error: params.error,
  };
}
