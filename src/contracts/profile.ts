import { z } from 'zod';
import {
  assumptionSchema,
  DecimalSchema,
  EvidenceRefSchema,
  IdSchema,
  MoneySchema,
  ScopeSchema,
  TimestampSchema,
  VersionsSchema,
} from './common.ts';

export const GoogleAdsConnectionDescriptorSchema = z.object({
  connection_id: IdSchema,
  provider: z.literal('google_ads'),
  api_version: z.string().min(1),
  credential_type: z.enum(['authorized_user', 'service_account']),
  credential_ref: z.string().min(1),
  cloud_project_id: z.string().min(1).optional(),
  default_login_customer_id: IdSchema.nullable().optional(),
  configured_access_level: z.enum(['test', 'explorer', 'basic', 'standard', 'unknown']).optional(),
}).strict();

export const CccConnectionDescriptorSchema = z.object({
  connection_id: IdSchema,
  provider: z.literal('ccc'),
  endpoint_url: z.string().url(),
  organization_id: z.string().min(1),
  credential_ref: z.string().min(1),
  transport: z.enum(['http', 'mcp']).default('http'),
}).strict();

export const SyntheticConnectionDescriptorSchema = z.object({
  connection_id: IdSchema,
  provider: z.literal('synthetic'),
  scenario: z.string().default('search-v1'),
}).strict();

export const ImportConnectionDescriptorSchema = z.object({
  connection_id: IdSchema,
  provider: z.literal('import'),
}).strict();

export const ConnectionDescriptorSchema = z.discriminatedUnion('provider', [
  GoogleAdsConnectionDescriptorSchema,
  CccConnectionDescriptorSchema,
  SyntheticConnectionDescriptorSchema,
  ImportConnectionDescriptorSchema,
]);

export const AccountIdentitySchema = z.object({
  customer_id: IdSchema,
  name: z.string().min(1),
  timezone: z.string().min(1),
  currency: z.string().regex(/^[A-Z]{3}$/),
  manager_path: z.array(IdSchema),
  connection_id: IdSchema,
  login_customer_id: IdSchema.optional(),
}).strict();

export const BusinessUnitSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  type: z.enum(['lead_gen', 'commerce', 'hybrid', 'other']),
  account_ids: z.array(IdSchema),
  campaign_ids: z.array(IdSchema).optional(),
}).strict();

export const OfferSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  audience: z.string().min(1),
  customer_need: z.string().min(1),
  fulfilment_geography: z.array(z.string().min(1)),
  excluded_demand: z.array(z.string().min(1)),
  proof_refs: z.array(EvidenceRefSchema),
}).strict();

export const GoalMappingSchema = z.object({
  goal_id: IdSchema,
  name: z.string().min(1),
  business_metric: z.string().min(1),
  unit: z.string().min(1),
  ads_action_resources: z.array(z.string()),
  custom_goal_resources: z.array(z.string()).optional(),
  owner_customer_id: IdSchema.optional(),
  primary_objective: z.boolean(),
}).strict();

export const EconomicsSchema = z.object({
  contribution_margin_rate: assumptionSchema(DecimalSchema).optional(),
  lead_value: assumptionSchema(MoneySchema).optional(),
  close_rate: assumptionSchema(DecimalSchema).optional(),
  customer_value: assumptionSchema(MoneySchema).optional(),
  customer_horizon_months: assumptionSchema(z.number().int().positive()).optional(),
}).strict();

export const ConstraintsSchema = z.object({
  monthly_budget: MoneySchema.optional(),
  capacity_notes: z.string().optional(),
  seasonality_notes: z.string().optional(),
  locations: z.array(z.string()).optional(),
  languages: z.array(z.string()).optional(),
  approved_targeting_notes: z.string().optional(),
}).strict();

export const BrandClaimSchema = z.object({
  id: IdSchema,
  statement: z.string().min(1),
  evidence_refs: z.array(EvidenceRefSchema),
  expires_at: TimestampSchema.optional(),
}).strict();

export const BrandGuidanceSchema = z.object({
  language: z.string().min(1),
  tone: z.string().optional(),
  mandatory_disclosures: z.array(z.string()).default([]),
  allowed_claims: z.array(BrandClaimSchema).default([]),
  preferred_terms: z.array(z.string()).optional(),
  avoided_terms: z.array(z.string()).optional(),
}).strict();

export const LandingPageEntrySchema = z.object({
  url: z.string().url(),
  offer_ids: z.array(IdSchema),
  goal_ids: z.array(IdSchema),
  known_limitations: z.array(z.string()).default([]),
  source_observations: z.array(EvidenceRefSchema).default([]),
}).strict();

export const AcceptedExceptionSchema = z.object({
  id: IdSchema,
  reason: z.string().min(1),
  scoped_rule_or_goal: z.string().min(1),
  accepted_tradeoff: z.string().min(1),
  effective_from: TimestampSchema.optional(),
  revisit_at: TimestampSchema.optional(),
  revisit_condition: z.string().optional(),
}).strict();

/** Where this business does its keyword research, so the same question is not asked every time. */
export const KeywordResearchHomeSchema = z.object({
  ccc_organization_id: z.number().int().positive(),
  ccc_organization_name: z.string().min(1).optional(),
  ccc_knowledge_base_document_id: z.number().int().positive().optional(),
}).strict();

export const AccountProfileBodySchema = z.object({
  account: AccountIdentitySchema.nullable(),
  business_unit: BusinessUnitSchema,
  offers: z.array(OfferSchema),
  goals: z.array(GoalMappingSchema),
  economics: EconomicsSchema,
  constraints: ConstraintsSchema,
  brand: BrandGuidanceSchema,
  landing_pages: z.array(LandingPageEntrySchema),
  exceptions: z.array(AcceptedExceptionSchema),
  keyword_research: KeywordResearchHomeSchema.optional(),
}).strict();

export const CapabilityOperationSchema = z.object({
  id: z.string().min(1),
  mode: z.enum(['read', 'prepare', 'execute', 'verify']),
  state: z.enum(['available', 'unavailable', 'unknown']),
  basis: z.enum(['configured', 'probed', 'integration_tested']),
  scope: ScopeSchema.optional(),
  observed_at: TimestampSchema,
  evidence_refs: z.array(EvidenceRefSchema),
  reason: z.string().min(1),
  next_action: z.string().optional(),
}).strict();

export const CapabilityProfileBodySchema = z.object({
  host: z.object({
    name: z.string().min(1),
    surface: z.string().min(1),
    version: z.string().min(1),
  }).strict(),
  runtime: z.object({
    node_version: z.string().min(1),
    os: z.string().min(1),
    arch: z.string().min(1),
  }).strict(),
  versions: VersionsSchema,
  connection_path: z.object({
    connection_id: IdSchema.optional(),
    customer_id: IdSchema.optional(),
    login_customer_id: IdSchema.optional(),
  }).strict(),
  checked_at: TimestampSchema,
  workspace_storage_mode: z.enum(['explicit_user_workspace', 'host_local_default']),
  operations: z.array(CapabilityOperationSchema),
  extensions: z.array(z.object({
    id: z.string().min(1),
    version: z.string().min(1),
    state: z.enum(['available', 'unavailable', 'unknown']),
    reason: z.string(),
  }).strict()).default([]),
}).strict();

export type ConnectionDescriptor = z.infer<typeof ConnectionDescriptorSchema>;
export type AccountProfileBody = z.infer<typeof AccountProfileBodySchema>;
export type CapabilityProfileBody = z.infer<typeof CapabilityProfileBodySchema>;
export type CapabilityOperation = z.infer<typeof CapabilityOperationSchema>;
