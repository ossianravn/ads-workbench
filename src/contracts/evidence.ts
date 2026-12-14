import { z } from 'zod';
import {
  DataModeSchema,
  DateBasisSchema,
  DecimalSchema,
  EvidenceRefSchema,
  IdSchema,
  LocalDateSchema,
  ScopeSchema,
  SourceSchema,
  TimestampSchema,
  VersionsSchema,
  WindowSchema,
} from './common.ts';

export const CoverageReasonCodeSchema = z.enum([
  'collector_limit',
  'permission',
  'provider_failure',
  'privacy_filter',
  'incompatible_grain',
  'report_filter',
  'data_revision',
  'unknown',
]);

export const ReconciliationMetricTotalSchema = z.object({
  metric: z.string().min(1),
  unit: z.string().min(1),
  currency: z.string().optional(),
  dataset_total: DecimalSchema,
  control_total: DecimalSchema,
  residual: DecimalSchema,
  tolerance: DecimalSchema,
}).strict();

export const ReconciliationSchema = z.object({
  control_dataset_id: IdSchema.nullable(),
  status: z.enum(['reconciled', 'residual_explained', 'residual_unresolved', 'negative_residual_anomaly', 'not_applicable']),
  totals: z.array(ReconciliationMetricTotalSchema),
  reasons: z.array(CoverageReasonCodeSchema),
  explanation: z.string(),
}).strict();

export const DatasetArtifactRefSchema = z.object({
  artifact_id: IdSchema,
  role: z.enum(['raw', 'normalized']),
  encoding: z.string().min(1),
  digest: z.string().min(1),
  size_bytes: z.number().int().nonnegative(),
}).strict();

export const DatasetManifestSchema = z.object({
  dataset_id: IdSchema,
  snapshot_id: IdSchema,
  recipe_id: z.string().min(1),
  recipe_version: z.string().min(1),
  query: z.string(),
  query_digest: z.string().min(1),
  resource: z.string().min(1),
  api_version: z.string().min(1).optional(),
  parameters: z.record(z.string(), z.unknown()).default({}),
  dimensions: z.array(z.string()),
  metrics: z.array(z.object({
    name: z.string().min(1),
    unit: z.string().min(1),
    currency: z.string().optional(),
  }).strict()),
  grain_keys: z.array(z.string()),
  date_basis: DateBasisSchema.nullable(),
  acquired_from: TimestampSchema,
  acquired_to: TimestampSchema,
  data_through: LocalDateSchema.nullable(),
  cache: z.object({
    hit: z.boolean(),
    original_acquired_at: TimestampSchema,
  }).strict(),
  collector_status: z.enum(['complete', 'partial', 'failed', 'unsupported']),
  pages_fetched: z.number().int().nonnegative(),
  cursor_exhausted: z.boolean(),
  imposed_limit: z.number().int().positive().nullable(),
  rows_returned: z.number().int().nonnegative(),
  source_visibility: z.enum(['complete', 'partial', 'unknown', 'not_applicable']),
  visibility_reasons: z.array(CoverageReasonCodeSchema).default([]),
  reconciliation: ReconciliationSchema.nullable(),
  artifacts: z.array(DatasetArtifactRefSchema),
  digest: z.string().min(1),
  source: SourceSchema,
  versions: VersionsSchema,
  error_summary: z.string().optional(),
}).strict();

export const ConfigObservationSchema = z.object({
  observed_at: TimestampSchema,
  phase: z.enum(['start', 'end']),
  resource_type: z.string().min(1),
  fingerprint: z.string().min(1),
  summary: z.string(),
}).strict();

export const SnapshotBodySchema = z.object({
  purpose: z.string().min(1),
  scope: ScopeSchema,
  windows: z.array(WindowSchema),
  profile_revision: z.number().int().positive(),
  prior_snapshot_id: IdSchema.optional(),
  started_at: TimestampSchema,
  completed_at: TimestampSchema.nullable(),
  observation_cutoff: TimestampSchema,
  versions: VersionsSchema,
  status: z.enum(['collecting', 'complete', 'partial', 'failed', 'cancelled']),
  datasets: z.array(DatasetManifestSchema),
  configuration_observations: z.array(ConfigObservationSchema),
  concurrent_changes: z.array(z.object({
    event_id: z.string().min(1),
    occurred_at: TimestampSchema,
    resource: z.string().min(1),
    client_type: z.string().optional(),
    summary: z.string(),
  }).strict()),
  config_drift_detected: z.boolean().default(false),
  currency: z.string().optional(),
  timezone: z.string().optional(),
}).strict();

export const CalculationBodySchema = z.object({
  algorithm: z.string().min(1),
  algorithm_version: z.string().min(1),
  input_refs: z.array(EvidenceRefSchema),
  filters: z.record(z.string(), z.unknown()).default({}),
  grouping: z.array(z.string()).default([]),
  parameters: z.record(z.string(), z.unknown()).default({}),
  outputs: z.record(z.string(), z.union([DecimalSchema, z.string(), z.number(), z.boolean(), z.null(), z.array(z.unknown()), z.record(z.string(), z.unknown())])),
  units: z.record(z.string(), z.string()),
  assumptions: z.array(z.string()).default([]),
  computed_at: TimestampSchema,
}).strict();

export const ImportReceiptSchema = z.object({
  import_receipt_id: IdSchema,
  imported_at: TimestampSchema,
  origin_workspace_id: IdSchema,
  origin_source_modes: z.array(DataModeSchema),
  bundle_digest: z.string().min(1),
  connection_mapping: z.record(z.string(), z.string()),
  mapped_records: z.array(z.object({
    origin_record_id: IdSchema,
    origin_revision: z.number().int().positive(),
    origin_digest: z.string().min(1),
    target_record_id: IdSchema,
    target_revision: z.number().int().positive(),
    kind: z.string().min(1),
    action: z.enum(['imported', 'dedup_noop']),
  }).strict()),
  excluded_secrets_and_grants: z.literal(true),
}).strict();

export type DatasetManifest = z.infer<typeof DatasetManifestSchema>;
export type SnapshotBody = z.infer<typeof SnapshotBodySchema>;
export type CalculationBody = z.infer<typeof CalculationBodySchema>;
export type ImportReceipt = z.infer<typeof ImportReceiptSchema>;
