import { z } from 'zod';
import {
  DecimalSchema,
  EvidenceRefSchema,
  IdSchema,
  RefSchema,
  ScopeSchema,
  TimestampSchema,
} from './common.ts';

export const RuleKindSchema = z.enum([
  'platform_constraint',
  'technical_diagnostic',
  'business_preference',
  'heuristic',
]);

export const RuleOutcomeSchema = z.enum(['pass', 'fail', 'unknown', 'not_applicable']);

export const RuleResultSchema = z.object({
  rule_id: z.string().min(1),
  rule_version: z.string().min(1),
  kind: RuleKindSchema,
  outcome: RuleOutcomeSchema,
  prerequisites: z.array(z.string()),
  missing_prerequisites: z.array(z.string()).default([]),
  reason: z.string().min(1),
  next_observation: z.string().optional(),
  evidence_refs: z.array(EvidenceRefSchema).default([]),
  exception_id: IdSchema.optional(),
}).strict();

export const HypothesisSchema = z.object({
  id: IdSchema,
  explanation: z.string().min(1),
  supporting_refs: z.array(EvidenceRefSchema),
  contradicting_refs: z.array(EvidenceRefSchema).default([]),
  alternatives: z.array(z.string()).default([]),
  next_discriminating_observation: z.string().min(1),
  inference_strength: z.enum(['observed_association', 'plausible_mechanism', 'causal_estimate']).default('plausible_mechanism'),
}).strict();

export const FindingImpactSchema = z.object({
  historical_exposure: z.object({
    amount: DecimalSchema.nullable(),
    unit: z.string().min(1),
    currency: z.string().optional(),
    calculation_id: IdSchema.optional(),
    window_description: z.string(),
  }).strict().optional(),
  expected_benefit_scenario: z.object({
    low: DecimalSchema.nullable(),
    base: DecimalSchema.nullable(),
    high: DecimalSchema.nullable(),
    unit: z.string().min(1),
    currency: z.string().optional(),
    assumptions: z.array(z.string()),
  }).strict().optional(),
}).strict();

export const FindingStatusSchema = z.enum([
  'open',
  'planned',
  'applied',
  'evaluating',
  'resolved',
  'deferred',
  'dismissed',
]);

export const FindingBodySchema = z.object({
  type: z.string().min(1),
  title: z.string().min(1),
  business_goal_id: IdSchema,
  observation: z.string().min(1),
  rule_results: z.array(RuleResultSchema),
  hypotheses: z.array(HypothesisSchema),
  recommendation: z.object({
    action_type: z.enum(['change', 'retain', 'observe', 'measure', 'experiment', 'site_work', 'research']),
    summary: z.string().min(1),
    scope: ScopeSchema.optional(),
    mechanism: z.string().min(1),
    prerequisites: z.array(z.string()).default([]),
    delivery_path: z.enum(['direct_api', 'editor_export', 'reviewed_spec', 'manual_or_site', 'none']).default('reviewed_spec'),
  }).strict(),
  priority: z.object({
    tier: z.enum(['now', 'next', 'later']),
    business_relevance: z.string().min(1),
    plausible_effect: z.string().min(1),
    effort: z.enum(['low', 'medium', 'high']),
    information_value: z.string().min(1),
  }).strict(),
  impact: FindingImpactSchema,
  confidence_reason: z.string().min(1),
  status: FindingStatusSchema,
  revisit: z.object({
    revisit_at: TimestampSchema.optional(),
    condition: z.string().optional(),
    user_reason: z.string().optional(),
  }).strict().optional(),
  campaign_coverage_note: z.string().optional(),
  intent_classification: z.enum(['business_mismatch', 'relevant_underperforming', 'inconclusive', 'opportunity']).optional(),
}).strict();

export const AnalysisResultSchema = z.object({
  analysis_id: IdSchema,
  analysis_version: z.string().min(1),
  mode: z.enum(['audit', 'diagnose', 'intent', 'tracking', 'ai_max']),
  snapshot_id: IdSchema,
  comparison_snapshot_id: IdSchema.optional(),
  profile_ref: RefSchema,
  goal_id: IdSchema,
  question: z.string().min(1),
  calculations: z.array(z.object({
    calculation_id: IdSchema,
    algorithm: z.string().min(1),
    summary: z.string(),
    outputs: z.record(z.string(), z.unknown()),
    units: z.record(z.string(), z.string()),
  }).strict()),
  rule_results: z.array(RuleResultSchema),
  candidate_findings: z.array(FindingBodySchema),
  missing_prerequisites: z.array(z.string()),
  domain_coverage: z.record(z.string(), z.enum(['covered', 'partial', 'unknown', 'inventory_only', 'not_applicable'])),
  suggested_next_evidence: z.array(z.string()),
  campaign_type_inventory: z.array(z.object({
    campaign_type: z.string(),
    count: z.number().int().nonnegative(),
    analysis_depth: z.enum(['deep_search', 'inventory_only']),
  }).strict()),
}).strict();

export type RuleResult = z.infer<typeof RuleResultSchema>;
export type FindingBody = z.infer<typeof FindingBodySchema>;
export type FindingStatus = z.infer<typeof FindingStatusSchema>;
export type AnalysisResult = z.infer<typeof AnalysisResultSchema>;
