import { z } from 'zod';
import {
  DecimalSchema,
  EvidenceRefSchema,
  IdSchema,
  LocalDateSchema,
  RefSchema,
  ScopeSchema,
  TimestampSchema,
} from './common.ts';

export const CCC_COUNTRIES = [
  'United States',
  'United Kingdom',
  'Canada',
  'Australia',
  'Germany',
  'France',
  'Denmark',
  'Sweden',
  'Norway',
  'Finland',
] as const;

export const CCC_LANGUAGES = ['en', 'de', 'fr', 'es', 'da', 'sv', 'no', 'fi'] as const;

export const ResearchSourceFamilySchema = z.enum([
  'autocomplete',
  'questions',
  'entities',
  'related_searches',
  'competitor_keywords',
]);

export const ResearchRequestSchema = z.object({
  profile_id: IdSchema,
  profile_revision: z.number().int().positive(),
  scope: ScopeSchema.optional(),
  question: z.string().min(1),
  seed_topics: z.array(z.string().trim().min(1).max(500)).min(1),
  seed_urls: z.array(z.string().url()).default([]),
  country: z.string().min(1),
  language: z.string().min(2).max(10),
  locations: z.array(z.string()).optional(),
  provider: z.enum(['ccc', 'account', 'import']),
  connection_id: IdSchema.optional(),
  source_families: z.array(ResearchSourceFamilySchema).min(1),
  network: z.enum(['google_search', 'google_search_and_partners', 'unknown']).optional(),
  existing_research_ids: z.array(IdSchema).optional(),
  force_new: z.boolean().default(false),
  ccc_knowledge_base_document_id: z.number().int().positive().optional(),
  fit_filter: z.boolean().default(true),
  minimum_topic_fit: z.number().int().min(50).max(100).optional(),
}).strict();

export const KeywordEvidenceSchema = z.object({
  candidate_id: IdSchema,
  original_text: z.string().min(1),
  normalized_text: z.string().min(1),
  provider_run_id: IdSchema,
  seed_topic: z.string().min(1),
  kind: z.enum(['idea', 'question', 'entity']).default('idea'),
  raw_intent: z.string().nullable(),
  canonical_intent: z.enum(['learn', 'compare', 'buy', 'other', 'unknown']),
  brand_classification: z.enum(['none', 'own', 'other', 'unknown']),
  fit_score: z.number().int().min(0).max(100).nullable(),
  fit_band: z.enum(['strong', 'possible', 'filtered_out']).nullable(),
  company_fit: z.number().int().min(0).max(100).nullable().optional(),
  source_families: z.array(z.string()),
  endpoint: z.string().min(1),
  monthly_search_volume: DecimalSchema.nullable(),
  cpc: DecimalSchema.nullable(),
  competition: DecimalSchema.nullable(),
  currency: z.string().nullable(),
  country: z.string().min(1),
  language: z.string().min(1),
  location: z.string().nullable(),
  network: z.enum(['google_search', 'google_search_and_partners', 'unknown']),
  metric_period: z.string().nullable(),
  acquired_at: TimestampSchema,
  close_variant_group_id: IdSchema.nullable().optional(),
  provenance_schema_version: z.string().min(1),
  observed_fields: z.array(z.string()),
  inferred_fields: z.array(z.string()),
  evidence_refs: z.array(EvidenceRefSchema),
}).strict();

export const ForecastAnnotationSchema = z.object({
  forecast_kind: z.enum(['historical_metric', 'provider_forecast', 'business_scenario']),
  input_scope: z.string().min(1),
  date_range: z.string().nullable(),
  network: z.string().nullable(),
  currency: z.string().nullable(),
  assumptions: z.array(z.string()),
  low: DecimalSchema.nullable().optional(),
  base: DecimalSchema.nullable().optional(),
  high: DecimalSchema.nullable().optional(),
  unit: z.string().min(1),
  reversal_parameter: z.string().optional(),
}).strict();

export const OpportunityBodySchema = z.object({
  title: z.string().min(1),
  business_goal_id: IdSchema,
  customer_need: z.string().min(1),
  intent: z.enum(['learn', 'compare', 'buy', 'other', 'mixed']),
  audience: z.string().min(1),
  location: z.string().min(1),
  brand_classification: z.enum(['non_brand', 'own_brand', 'competitor_brand', 'mixed']),
  fulfilment_fit: z.enum(['strong', 'conditional', 'excluded']),
  offer: z.string().min(1),
  differentiator: z.string().min(1),
  supporting_proof_refs: z.array(EvidenceRefSchema),
  messaging_angles: z.array(z.string().min(1)),
  likely_objections: z.array(z.string()).default([]),
  keyword_theme_groups: z.array(z.object({
    group_id: IdSchema,
    theme: z.string().min(1),
    candidate_ids: z.array(IdSchema),
    overlap_notes: z.string().optional(),
    close_variant_notes: z.string().optional(),
  }).strict()),
  proposed_landing_page_url: z.string().url().nullable(),
  site_brief_ref: RefSchema.optional(),
  meaningful_conversion_goal_id: IdSchema,
  demand_evidence: z.array(ForecastAnnotationSchema),
  account_evidence_refs: z.array(EvidenceRefSchema).default([]),
  economic_scenarios: z.array(ForecastAnnotationSchema),
  constraints: z.array(z.string()).default([]),
  priority_reason: z.string().min(1),
  decisive_unknowns: z.array(z.object({
    question: z.string().min(1),
    next_observation: z.string().min(1),
  }).strict()),
  proposed_experiment: z.string().min(1),
  success_and_review_conditions: z.string().min(1),
  status: z.enum(['candidate', 'selected', 'promoted', 'excluded']).default('candidate'),
}).strict();

export const ExperimentSpecBodySchema = z.object({
  title: z.string().min(1),
  experiment_type: z.enum(['ai_max_intra_campaign', 'broad_match_intra_campaign', 'custom_campaign_experiment', 'geo_or_holdout', 'other']),
  account_customer_id: IdSchema.nullable(),
  campaign_ids: z.array(IdSchema),
  local_campaign_spec_ref: RefSchema.optional(),
  eligibility_observations: z.array(z.object({
    check: z.string().min(1),
    state: z.enum(['eligible', 'ineligible', 'unknown']),
    evidence_refs: z.array(EvidenceRefSchema).default([]),
    note: z.string(),
  }).strict()),
  baseline_settings: z.record(z.string(), z.unknown()),
  treatment_settings: z.record(z.string(), z.unknown()),
  shared_conditions: z.array(z.string()),
  assignment_unit: z.string().min(1),
  split_percent: z.object({
    control: z.number().int().min(1).max(99),
    treatment: z.number().int().min(1).max(99),
  }).strict(),
  start_date: LocalDateSchema.nullable(),
  end_date: LocalDateSchema.nullable(),
  goal_id: IdSchema,
  conversion_maturity_days: z.number().int().nonnegative().nullable(),
  expected_result_resource: z.string().min(1),
  analysis_method: z.string().min(1),
  arm_level_result_required: z.literal(true).default(true),
}).strict();

export const SiteBriefBodySchema = z.object({
  title: z.string().min(1),
  target_url: z.string().url(),
  page_type: z.string().min(1),
  affected_queries_and_intent: z.array(z.string().min(1)),
  ad_promise: z.string().min(1),
  offer_id: IdSchema,
  observed_problem: z.string().min(1),
  proposed_changes: z.array(z.object({
    area: z.enum(['headline_message', 'proof_trust', 'layout_hierarchy', 'form_conversion', 'consent_tracking', 'destination_routing', 'other']),
    description: z.string().min(1),
    expected_mechanism: z.string().min(1),
  }).strict()),
  approved_claims: z.array(z.string()).default([]),
  mobile_form_consent_observations: z.array(z.string()).default([]),
  dynamic_uncertainty_next_observation: z.string().optional(),
  measurement_requirements: z.array(z.string().min(1)),
  scope_boundaries: z.array(z.string().min(1)),
  acceptance_criteria: z.array(z.string().min(1)).min(1),
}).strict();

export type ResearchRequest = z.infer<typeof ResearchRequestSchema>;
export type KeywordEvidence = z.infer<typeof KeywordEvidenceSchema>;
export type OpportunityBody = z.infer<typeof OpportunityBodySchema>;
export type ExperimentSpecBody = z.infer<typeof ExperimentSpecBodySchema>;
export type SiteBriefBody = z.infer<typeof SiteBriefBodySchema>;
