import { z } from 'zod';

export const IdSchema = z.string().min(1).max(256);
export const RevisionSchema = z.number().int().positive();
export const DecimalSchema = z.string().regex(/^-?\d+(?:\.\d+)?$/, 'Must be a finite base-10 decimal string without exponent');
export const IntegerStringSchema = z.string().regex(/^-?\d+$/, 'Must be a signed base-10 integer string');
export const TimestampSchema = z.string().regex(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/,
  'Must be an ISO-8601 UTC timestamp with timezone suffix'
);
export const LocalDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD');

export const DataModeSchema = z.enum(['live', 'imported', 'synthetic']);
export const DateBasisSchema = z.enum(['interaction', 'conversion']);

export const WindowSchema = z.object({
  start: LocalDateSchema,
  end: LocalDateSchema,
  date_basis: DateBasisSchema,
}).strict();

export const MoneySchema = z.object({
  micros: IntegerStringSchema,
  currency: z.string().regex(/^[A-Z]{3}$/, 'Must be ISO-4217 3-letter currency code'),
}).strict();

export const ScopeSchema = z.object({
  connection_id: IdSchema,
  customer_id: IdSchema,
  login_customer_id: IdSchema.optional(),
  business_unit_id: IdSchema.optional(),
  campaign_ids: z.array(IdSchema).optional(),
}).strict();

export const RefSchema = z.object({
  id: IdSchema,
  revision: RevisionSchema.optional(),
}).strict();

export const EvidenceRefSchema = z.object({
  snapshot_id: IdSchema.optional(),
  dataset_id: IdSchema.optional(),
  artifact_id: IdSchema.optional(),
  record_id: IdSchema.optional(),
  revision: RevisionSchema.optional(),
  row_keys: z.array(z.string().min(1)).optional(),
  calculation_id: IdSchema.optional(),
}).strict().refine(
  (r) => Boolean(r.snapshot_id || r.dataset_id || r.artifact_id || r.record_id || r.calculation_id),
  { message: 'EvidenceRef must reference at least one object' }
);

export const SourceSchema = z.object({
  provider: z.string().min(1),
  endpoint_or_document: z.string().min(1),
  acquired_at: TimestampSchema,
  source_url: z.string().min(1).optional(),
  request_id: z.string().min(1).optional(),
  source_mode: DataModeSchema,
  scope: ScopeSchema.optional(),
  limitations: z.array(z.string()).optional(),
}).strict();

export const VersionsSchema = z.object({
  schema: z.string().min(1),
  core: z.string().min(1),
  api: z.string().min(1).optional(),
  provider: z.string().min(1).optional(),
  query_recipes: z.record(z.string(), z.string()),
  rules: z.record(z.string(), z.string()),
}).strict();

export function assumptionSchema<T extends z.ZodTypeAny>(valueSchema: T) {
  return z.object({
    value: valueSchema.nullable(),
    origin: z.enum(['user', 'source', 'inferred', 'scenario']),
    evidence_refs: z.array(EvidenceRefSchema),
    reason: z.string().optional(),
    review_at: TimestampSchema.optional(),
  }).strict();
}

export const CreatedBySchema = z.enum(['user', 'host', 'service', 'import']);

export const RecordKindSchema = z.enum([
  'profile',
  'capability',
  'snapshot',
  'finding',
  'opportunity',
  'campaign',
  'experiment',
  'site_brief',
  'change_set',
  'execution',
  'journal',
  'outcome',
  'calculation',
  'artifact',
  'delivery',
  'round',
]);

export const RecordOriginSchema = z.object({
  workspace_id: IdSchema,
  record_id: IdSchema,
  revision: RevisionSchema,
  digest: z.string().min(1),
  source_mode: DataModeSchema,
  connection_id: IdSchema.optional(),
  import_receipt_id: IdSchema,
}).strict();

export function recordEnvelopeSchema<T extends z.ZodTypeAny>(bodySchema: T) {
  return z.object({
    id: IdSchema,
    workspace_id: IdSchema,
    kind: RecordKindSchema,
    revision: RevisionSchema,
    created_at: TimestampSchema,
    created_by: CreatedBySchema,
    scope: ScopeSchema.optional(),
    source_mode: DataModeSchema,
    schema_version: z.string().min(1),
    supersedes_revision: RevisionSchema.optional(),
    evidence_refs: z.array(EvidenceRefSchema),
    origin: RecordOriginSchema.optional(),
    body: bodySchema,
  }).strict();
}

export function recordInputSchema<T extends z.ZodTypeAny>(bodySchema: T) {
  return z.object({
    id: IdSchema.optional(),
    expected_revision: z.number().int().min(0),
    scope: ScopeSchema.optional(),
    source_mode: DataModeSchema,
    evidence_refs: z.array(EvidenceRefSchema),
    body: bodySchema,
  }).strict();
}

export type Id = z.infer<typeof IdSchema>;
export type Revision = z.infer<typeof RevisionSchema>;
export type DecimalString = z.infer<typeof DecimalSchema>;
export type IntegerString = z.infer<typeof IntegerStringSchema>;
export type Timestamp = z.infer<typeof TimestampSchema>;
export type LocalDate = z.infer<typeof LocalDateSchema>;
export type DataMode = z.infer<typeof DataModeSchema>;
export type Window = z.infer<typeof WindowSchema>;
export type Money = z.infer<typeof MoneySchema>;
export type Scope = z.infer<typeof ScopeSchema>;
export type Ref = z.infer<typeof RefSchema>;
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;
export type Source = z.infer<typeof SourceSchema>;
export type Versions = z.infer<typeof VersionsSchema>;
export type CreatedBy = z.infer<typeof CreatedBySchema>;
export type RecordKind = z.infer<typeof RecordKindSchema>;
export type RecordOrigin = z.infer<typeof RecordOriginSchema>;

export interface RecordEnvelope<T> {
  id: string;
  workspace_id: string;
  kind: RecordKind;
  revision: number;
  created_at: string;
  created_by: CreatedBy;
  scope?: Scope;
  source_mode: DataMode;
  schema_version: string;
  supersedes_revision?: number;
  evidence_refs: EvidenceRef[];
  origin?: RecordOrigin;
  body: T;
}

export interface RecordInput<T> {
  id?: string;
  expected_revision: number;
  scope?: Scope;
  source_mode: DataMode;
  evidence_refs: EvidenceRef[];
  body: T;
}
