import { z } from 'zod';
import {
  DecimalSchema,
  EvidenceRefSchema,
  IdSchema,
  LocalDateSchema,
  MoneySchema,
  RefSchema,
  TimestampSchema,
} from './common.ts';

export function fieldIntentSchema<T extends z.ZodTypeAny>(valSchema: T) {
  return z.discriminatedUnion('op', [
    z.object({ op: z.literal('unchanged') }).strict(),
    z.object({ op: z.literal('set'), value: valSchema }).strict(),
    z.object({ op: z.literal('clear') }).strict(),
  ]);
}

export const EntityStatusSchema = z.enum(['ENABLED', 'PAUSED']);

export const BidStrategyTypeSchema = z.enum([
  'MANUAL_CPC',
  'MAXIMIZE_CLICKS',
  'MAXIMIZE_CONVERSIONS',
  'MAXIMIZE_CONVERSION_VALUE',
  'OTHER_PLANNING_ONLY',
]);

export const CampaignEntitySchema = z.object({
  entity_id: IdSchema,
  existing_resource_name: z.string().optional(),
  existing_customer_id: IdSchema.optional(),
  channel_type: z.literal('SEARCH'),
  name: z.string().min(1),
  intended_status: EntityStatusSchema.default('PAUSED'),
  current_status: EntityStatusSchema.optional(),
  goal_ids: z.array(IdSchema),
  budget: z.object({
    type: z.enum(['average_daily', 'supported_other']),
    amount: MoneySchema,
    shared_budget_resource: z.string().optional(),
    spend_scenario: z.string().optional(),
  }).strict(),
  bidding: z.object({
    strategy_type: BidStrategyTypeSchema,
    bid_strategy_name: z.string().optional(),
    target_cpa: MoneySchema.optional(),
    target_roas_ratio: DecimalSchema.optional(),
    max_cpc_bid_limit: MoneySchema.optional(),
    goal_and_tracking_readiness: z.string().optional(),
  }).strict(),
  networks: z.object({
    google_search: z.literal(true),
    search_partners: z.boolean(),
  }).strict(),
  geography: z.object({
    location_ids: z.array(IdSchema),
    location_option: z.enum(['presence', 'presence_or_interest']),
  }).strict(),
  languages: z.array(z.string().min(1)),
  ai_max: z.boolean().optional().describe('Off in a new campaign unless true. For a campaign already in the account, leaving it out keeps its setting.'),
  eu_political_ads: z.boolean().optional().describe('The advertiser\'s own statement, which Google requires for a new campaign. Ask; never fill it in yourself.'),
  start_date: LocalDateSchema.optional(),
  end_date: LocalDateSchema.optional(),
}).strict();

export const AdGroupEntitySchema = z.object({
  entity_id: IdSchema,
  existing_resource_name: z.string().optional(),
  campaign_entity_id: IdSchema,
  name: z.string().min(1),
  intended_status: EntityStatusSchema.default('PAUSED'),
  current_status: EntityStatusSchema.optional(),
  intent_summary: z.string().min(1),
  offer_id: IdSchema,
  landing_page_url: z.string().url(),
  default_max_cpc: MoneySchema.optional(),
}).strict();

export const PositiveKeywordEntitySchema = z.object({
  entity_id: IdSchema,
  existing_resource_name: z.string().optional(),
  ad_group_entity_id: IdSchema,
  text: z.string().min(1),
  match_type: z.enum(['BROAD', 'PHRASE', 'EXACT']),
  intended_status: EntityStatusSchema.default('PAUSED'),
  current_status: EntityStatusSchema.optional(),
  opportunity_ref: RefSchema.optional(),
  source_refs: z.array(EvidenceRefSchema).default([]),
  reason: z.string().min(1).optional().describe('Why this keyword and this match type, in one sentence for the reader of the proposal.'),
  final_url: z.string().url().optional(),
  max_cpc: MoneySchema.optional(),
}).strict();

export const CampaignExactNegativeEntitySchema = z.object({
  entity_id: IdSchema,
  existing_resource_name: z.string().optional(),
  campaign_entity_id: IdSchema,
  text: z.string().min(1),
  match_type: z.literal('EXACT'),
  operation: z.enum(['add', 'remove']).default('add'),
  rationale: z.string().min(1),
  collision_status: z.enum(['confirmed_collision', 'potential_collision', 'no_known_collision', 'unchecked']).default('unchecked'),
}).strict();

export const RsaAssetLineSchema = z.object({
  text: z.string().min(1),
  pin_position: z.number().int().min(1).max(3).nullable().optional(),
  claim_ids: z.array(IdSchema).default([]),
  requires_other_asset_text: z.string().optional(),
}).strict();

export const RsaEntitySchema = z.object({
  entity_id: IdSchema,
  existing_resource_name: z.string().optional(),
  replaces_entity_id: IdSchema.optional(),
  original_headlines_for_edit: z.array(z.string()).optional(),
  ad_group_entity_id: IdSchema,
  intended_status: EntityStatusSchema.default('PAUSED'),
  current_status: EntityStatusSchema.optional(),
  headlines: z.array(RsaAssetLineSchema),
  descriptions: z.array(RsaAssetLineSchema),
  final_urls: z.array(z.string().url()).min(1),
  path_1: z.string().optional(),
  path_2: z.string().optional(),
  offer_id: IdSchema,
  angle: z.string().min(1).optional().describe('What sets this ad apart from the others in its ad group: the offer, the proof, or the customer\'s question.'),
  message_refs: z.array(EvidenceRefSchema).default([]),
  field_intents: z.record(z.string(), fieldIntentSchema(z.unknown())).optional(),
}).strict();

export const AssetBriefEntitySchema = z.object({
  entity_id: IdSchema,
  asset_type: z.enum(['sitelink', 'callout', 'structured_snippet', 'image', 'call', 'other']),
  content: z.record(z.string(), z.unknown()),
  intended_parent_entity_id: IdSchema,
  evidence_refs: z.array(EvidenceRefSchema).default([]),
}).strict();

export const ValidationFindingSchema = z.object({
  id: IdSchema,
  layer: z.enum(['structure', 'claims', 'commercial_fit', 'client_editorial', 'method']),
  severity: z.enum(['error', 'review', 'suggestion']),
  entity_id: IdSchema,
  field: z.string().min(1),
  rule_id: z.string().min(1),
  rule_version: z.string().min(1),
  evidence_refs: z.array(EvidenceRefSchema).default([]),
  explanation: z.string().min(1),
  proposed_correction: z.string().optional(),
}).strict();

/** A decision to depart from the Search method, and why. Without entity_id it covers the whole draft; a campaign or ad group covers everything in it. */
export const MethodOverrideSchema = z.object({
  rule_id: z.string().startsWith('METHOD_'),
  entity_id: IdSchema.optional(),
  reason: z.string().min(1),
}).strict();

export const CampaignSpecBodySchema = z.object({
  name: z.string().min(1),
  profile_id: IdSchema,
  profile_revision: z.number().int().positive(),
  opportunity_refs: z.array(RefSchema).default([]),
  currency: z.string().regex(/^[A-Z]{3}$/),
  account_timezone: z.string().min(1),
  target_customer_id: IdSchema.nullable().optional(),
  purpose: z.enum(['prepare', 'launch', 'revise']),
  entities: z.object({
    campaigns: z.array(CampaignEntitySchema),
    ad_groups: z.array(AdGroupEntitySchema),
    positive_keywords: z.array(PositiveKeywordEntitySchema),
    campaign_exact_negatives: z.array(CampaignExactNegativeEntitySchema),
    rsas: z.array(RsaEntitySchema),
    asset_briefs: z.array(AssetBriefEntitySchema).default([]),
  }).strict(),
  experiment_ref: RefSchema.optional(),
  evaluation_spec: z.record(z.string(), z.unknown()),
  validation_findings: z.array(ValidationFindingSchema).default([]),
  method_overrides: z.array(MethodOverrideSchema).default([]),
  export_profile_id: z.string().min(1).default('google-ads-editor-tsv-utf16le-v1'),
}).strict();

export const EditorRowOutcomeSchema = z.object({
  file_name: z.string().min(1),
  row_number: z.number().int().positive(),
  entity_id: IdSchema,
  outcome: z.enum(['added', 'updated', 'unchanged', 'skipped', 'error', 'unknown']),
  observed_identity: z.string().optional(),
  observed_status: EntityStatusSchema.optional(),
  diagnostic: z.string().optional(),
}).strict();

export const EditorObservationSchema = z.object({
  stage: z.enum(['exported', 'imported', 'checked', 'posted', 'reconciled']),
  observed_at: TimestampSchema,
  observer: z.string().min(1),
  editor_version: z.string().min(1),
  account_customer_id: IdSchema.nullable().optional(),
  file_digest: z.string().min(1),
  row_outcomes: z.array(EditorRowOutcomeSchema),
  evidence_refs: z.array(EvidenceRefSchema).default([]),
  notes: z.string().optional(),
}).strict();

export const EditorDeliveryBodySchema = z.object({
  delivery_id: IdSchema,
  campaign_spec_ref: RefSchema,
  campaign_spec_digest: z.string().min(1),
  target_customer_id: IdSchema.nullable(),
  export_profile_id: z.string().min(1),
  editor_version: z.string().min(1),
  locale: z.string().min(1),
  files: z.array(z.object({
    file_name: z.string().min(1),
    family: z.string().min(1),
    import_context: z.string().min(1),
    artifact_id: IdSchema,
    digest: z.string().min(1),
    row_count: z.number().int().nonnegative(),
  }).strict()),
  mapping_artifact_id: IdSchema,
  review_artifact_id: IdSchema.optional(),
  manual_setup_steps: z.array(z.string()),
  unsupported_planning_fields: z.array(z.string()),
  row_entity_map: z.array(z.object({
    file_name: z.string().min(1),
    row_number: z.number().int().positive(),
    entity_id: IdSchema,
    entity_family: z.string().min(1),
    expected_action: z.enum(['add', 'update', 'remove']),
    intended_status: EntityStatusSchema.nullable(),
  }).strict()),
  stage: z.enum(['exported', 'imported', 'checked', 'posted', 'reconciled']),
  observations: z.array(EditorObservationSchema),
  reconciled_counts: z.object({
    expected: z.number().int().nonnegative(),
    added: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    unchanged: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    error: z.number().int().nonnegative(),
    unknown: z.number().int().nonnegative(),
  }).strict(),
  remaining_work: z.array(z.string()),
}).strict();

export type CampaignSpecBody = z.infer<typeof CampaignSpecBodySchema>;
export type RsaAssetLine = z.infer<typeof RsaAssetLineSchema>;
export type ValidationFinding = z.infer<typeof ValidationFindingSchema>;
export type EditorObservation = z.infer<typeof EditorObservationSchema>;
export type EditorDeliveryBody = z.infer<typeof EditorDeliveryBodySchema>;
