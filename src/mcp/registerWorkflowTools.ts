import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { EvidenceRefSchema, IdSchema, recordInputSchema, RefSchema, ScopeSchema, TimestampSchema } from '../contracts/common.ts';
import { FindingBodySchema, FindingStatusSchema } from '../contracts/analysis.ts';
import { CampaignSpecBodySchema, EditorObservationSchema } from '../contracts/campaign.ts';
import { OperationProposalSchema } from '../contracts/execution.ts';
import {
  AdsAnalyzeInputSchema,
  AdsExecuteInputSchema,
  AdsNextInputSchema,
  AdsReconcileInputSchema,
  ArtifactTemplateSchema,
  FindingRevisitSchema,
  NarrativeSectionSchema,
} from '../contracts/mcpWorkflows.ts';
import { AdsOverviewInputSchema } from '../contracts/mcpOverview.ts';
import { AdsRoundWireSchema } from '../contracts/round.ts';
import { EvaluationSpecSchema, JournalEntryBodySchema, OutcomeBodySchema } from '../contracts/outcomes.ts';
import {
  ExperimentSpecBodySchema,
  OpportunityBodySchema,
  ResearchRequestSchema,
  SiteBriefBodySchema,
} from '../contracts/planning.ts';
import type { AppContext } from '../app/context.ts';
import { registerWorkbenchTool } from './toolHelpers.ts';

// Flat wire schemas for the tools that switch on `action`; see the note in registerCoreTools.ts.
// Payloads are typed by the schemas the dispatcher validates against, so the advertised shape is
// the enforced shape. Records are saved as { expected_revision, source_mode, evidence_refs, body },
// with expected_revision 0 for a new record.

const AdsFindingsWireSchema = z.object({
  action: z.enum(['save', 'transition']),
  workspace_id: IdSchema,
  request_id: IdSchema,
  finding: recordInputSchema(FindingBodySchema).optional().describe('save: the finding to store (required). expected_revision (0 for a new finding), source_mode, scope, evidence_refs and body all go inside this object.'),
  finding_ref: RefSchema.optional().describe('transition: the finding to move (required).'),
  expected_revision: z.number().int().positive().optional().describe('transition only: the revision you read (required).'),
  status: FindingStatusSchema.optional().describe('transition: the new status (required).'),
  reason: z.string().optional().describe('transition: why (required).'),
  evidence_refs: z.array(EvidenceRefSchema).optional().describe('transition: evidence for the new status.'),
  revisit: FindingRevisitSchema.optional().describe('transition: when or on what condition to look again.'),
}).strict();

const AdsResearchWireSchema = z.object({
  action: z.enum(['start', 'save_opportunity', 'save_experiment', 'ad_groups']),
  workspace_id: IdSchema,
  request_id: IdSchema,
  request: ResearchRequestSchema.optional().describe('start: the research request (required).'),
  source_paths: z.array(z.string().min(1)).min(1).max(3).optional().describe('ad_groups: files that each hold one get_keyword_clusters answer of the same keyword research, saved as it came (required). The tightest grouping becomes the draft; give the wider ones too, so small clusters come with the ad groups nearest to them.'),
  opportunity: recordInputSchema(OpportunityBodySchema).optional().describe('save_opportunity: the opportunity to store (required).'),
  experiment: recordInputSchema(ExperimentSpecBodySchema).optional().describe('save_experiment: the experiment to store (required).'),
}).strict();

const AdsCampaignWireSchema = z.object({
  action: z.enum(['save', 'validate', 'export', 'record_delivery', 'save_site_brief']),
  workspace_id: IdSchema,
  request_id: IdSchema,
  spec: recordInputSchema(CampaignSpecBodySchema).optional().describe('save: the campaign spec to store (required).'),
  spec_ref: RefSchema.optional().describe('validate, export: the saved spec (required).'),
  export_profile_id: z.string().optional().describe('export: required. validate: optional.'),
  validation_scope: z.enum(['structure', 'complete']).optional().describe('validate: required.'),
  entity_ids: z.array(IdSchema).optional().describe('export: only these entities.'),
  output_path: z.string().optional().describe('export: folder to write the Editor files to.'),
  delivery_ref: RefSchema.optional().describe('record_delivery: the delivery to update (required).'),
  expected_revision: z.number().int().positive().optional().describe('record_delivery: the revision you read (required).'),
  observations: z.array(EditorObservationSchema).optional().describe('record_delivery: what was observed in Google Ads Editor (required, at least one).'),
  brief: recordInputSchema(SiteBriefBodySchema).optional().describe('save_site_brief: the brief to store (required).'),
}).strict();

const AdsChangesWireSchema = z.object({
  action: z.enum(['prepare', 'revise', 'validate', 'cancel']),
  workspace_id: IdSchema,
  request_id: IdSchema,
  scope: ScopeSchema.optional().describe('prepare: the account the plan changes (required).'),
  profile_ref: RefSchema.optional().describe('prepare: required.'),
  snapshot_id: IdSchema.optional().describe('prepare: the snapshot the plan is based on (required).'),
  finding_refs: z.array(RefSchema).optional().describe('prepare: the findings that justify the plan (required, at least one).'),
  operations: z.array(OperationProposalSchema).optional().describe('prepare, revise: the changes (required, at least one).'),
  evaluation_spec: EvaluationSpecSchema.optional().describe('prepare, revise: how the change will be judged later (required).'),
  plan_ref: RefSchema.optional().describe('revise, validate, cancel: the saved plan (required).'),
  expected_revision: z.number().int().positive().optional().describe('revise: the revision you read (required).'),
  digest: z.string().optional().describe('validate: the plan canonical_digest (required).'),
  reason: z.string().optional().describe('revise, cancel: why (required).'),
}).strict();

const AdsJournalWireSchema = z.object({
  action: z.enum(['append', 'correct', 'import', 'list']),
  workspace_id: IdSchema,
  request_id: IdSchema.optional().describe('Required for append, correct and import.'),
  entries: z.array(recordInputSchema(JournalEntryBodySchema)).optional().describe('append: the entries to add (required, at least one).'),
  entry_ref: RefSchema.optional().describe('correct: the entry to replace (required).'),
  expected_revision: z.number().int().positive().optional().describe('correct: the revision you read (required).'),
  replacement: JournalEntryBodySchema.optional().describe('correct: the corrected entry body (required).'),
  reason: z.string().optional().describe('correct: why (required).'),
  source_path: z.string().optional().describe('import: path of a journal CSV (required).'),
  scope: ScopeSchema.optional().describe('import, list: the account.'),
  commit_mode: z.enum(['all_valid', 'partial']).optional().describe('import: all_valid (default) commits nothing if any row is bad.'),
  cohort_id: IdSchema.optional().describe('list: only this cohort.'),
  metric: z.string().optional().describe('list: only this metric.'),
  as_of: TimestampSchema.optional().describe('list: the journal as it stood at this time.'),
  cursor: z.string().optional().describe('list: next_cursor from the previous page.'),
  limit: z.number().int().min(1).max(200).optional().describe('list: page size.'),
}).strict();

const AdsEvaluateWireSchema = z.object({
  action: z.enum(['compute', 'save']),
  workspace_id: IdSchema,
  request_id: IdSchema,
  intervention_ref: RefSchema.optional().describe('compute: the execution or delivery being evaluated (required).'),
  evaluation_spec: EvaluationSpecSchema.optional().describe('compute: overrides the spec saved with the plan.'),
  followup_snapshot_ids: z.array(IdSchema).optional().describe('compute: snapshots collected after the change (required).'),
  journal_entry_refs: z.array(RefSchema).optional().describe('compute: business outcomes to include.'),
  control_snapshot_ids: z.array(IdSchema).optional().describe('compute: snapshots of an untouched control group.'),
  draft_ref: RefSchema.optional().describe('save: the computed draft (required).'),
  outcome: recordInputSchema(OutcomeBodySchema).optional().describe('save: the verdict to store (required).'),
}).strict();

const AdsArtifactWireSchema = z.object({
  action: z.enum(['render', 'read']),
  workspace_id: IdSchema,
  request_id: IdSchema.optional().describe('Required for render.'),
  template: ArtifactTemplateSchema.optional().describe('render: required.'),
  record_refs: z.array(RefSchema).optional().describe('render: the records to render (required, at least one).'),
  format: z.enum(['markdown', 'json', 'csv']).optional().describe('render: required.'),
  narrative: z.array(NarrativeSectionSchema).optional().describe('render: your own sections to add.'),
  output_path: z.string().optional().describe('render: also write the result to this file. An existing file is overwritten.'),
  artifact_id: IdSchema.optional().describe('read: the artifact (required).'),
  offset: z.number().int().nonnegative().optional().describe('read: byte offset to start from.'),
  length: z.number().int().min(1).max(65536).optional().describe('read: number of bytes.'),
}).strict();

export function registerWorkflowTools(server: McpServer, ctx: AppContext): void {
  registerWorkbenchTool(server, ctx, {
    name: 'ads_analyze',
    title: 'Analyze Search and AI Max snapshot',
    description: 'Run deterministic calculations and 18 Search/AI Max/migration controls against a saved snapshot and profile.',
    inputSchema: AdsAnalyzeInputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_findings',
    title: 'Save or transition findings',
    description: 'Persist evidence-linked findings (save: the whole record goes inside `finding`) and enforce valid lifecycle status transitions.',
    inputSchema: AdsFindingsWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_research',
    title: 'Research keywords, opportunities, and experiments',
    description: 'Look up keywords for seed topics, draft ad groups from the clusters of a keyword research (ad_groups), or save opportunities and experiments. Without a keyword source of its own the plugin answers needs_input with the ways to get real keywords: the steps and arguments for Creative Content Cloud\'s own connector, the account\'s searches, or a keyword file.',
    inputSchema: AdsResearchWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_campaign',
    title: 'Plan, validate, and export Search campaigns',
    description: 'Save CampaignSpec, check it against the Search method and its ads for structure, claims and editorial rules, export UTF-16LE Ads Editor TSV files, record delivery, or save a SiteBrief.',
    inputSchema: AdsCampaignWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_changes',
    title: 'Prepare, revise, validate, or cancel change plans',
    description: 'Create immutable exact-negative ChangeSets with RFC 8785 SHA-256 digests and validate_only preflight checks.',
    inputSchema: AdsChangesWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_execute',
    title: 'Execute authorized exact-negative plan',
    description: 'Execute a saved exact-negative ChangeSet after resolving trusted authority, SQLite leases, preflight, and fresh readback.',
    inputSchema: AdsExecuteInputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_reconcile',
    title: 'Reconcile uncertain execution receipts',
    description: 'Inspect fresh live negative state to resolve unknown write outcomes without automatically submitting new writes.',
    inputSchema: AdsReconcileInputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_journal',
    title: 'Business outcome journal',
    description: 'Append, correct, import (CSV v1), or list business outcome observations with cohort, null/zero, and overlap semantics.',
    inputSchema: AdsJournalWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_evaluate',
    title: 'Evaluate intervention outcomes',
    description: 'Compute deterministic EvaluationDrafts with confounder checks and save reasoned Outcome verdicts.',
    inputSchema: AdsEvaluateWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_overview',
    title: 'Overview page with charts',
    description: 'Draw what runs in the account, or a part of it, as a finished page with charts: spend, results, what moved, what changed, every campaign type. Computes all figures from a snapshot of the overview_* recipes and recent_changes, and returns them with the page path.',
    inputSchema: AdsOverviewInputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_round',
    title: 'Weekly round of the Search campaigns',
    description: 'Sort what people searched for into searches to add as keywords, searches to block in the campaigns they do not belong in and searches to watch, list good keywords the account does not have, compare the ads in each ad group to say which one to swap, and say which bids to raise or lower in campaigns on manual bids. Needs a snapshot of overview_campaigns, searches_by_cost, searches_by_conversions, wide_keywords, keyword_bids, round_ads and new_ads. You say who each campaign is meant to reach, which searches come from those people, and write the new ads; the tool does the counting. page draws the suggestions as a numbered page, answer saves the user\'s yes and no and writes files for Google Ads Editor, and the next round says what became of them.',
    inputSchema: AdsRoundWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_next',
    title: 'Prioritized next-action queue',
    description: 'Derive due evaluations, uncertain reconciliations, open findings, weekly rounds that are due or wait for answers, and revisited deferrals on demand.',
    inputSchema: AdsNextInputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_artifact',
    title: 'Render or read artifacts',
    description: 'Render saved records into markdown/json/csv deliverables or read bounded slices of saved artifacts.',
    inputSchema: AdsArtifactWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });
}
