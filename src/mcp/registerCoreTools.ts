import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { IdSchema, recordInputSchema, RecordKindSchema, RefSchema, ScopeSchema, WindowSchema } from '../contracts/common.ts';
import { AccountProfileBodySchema } from '../contracts/profile.ts';
import {
  AdsAccountsInputSchema,
  AdsCollectInputSchema,
  AdsDoctorInputSchema,
  AdsImportInputSchema,
  AdsJobInputSchema,
  AdsQueryInputSchema,
} from '../contracts/mcpCore.ts';
import type { AppContext } from '../app/context.ts';
import { RECIPES } from '../domain/recipes.ts';
import { registerWorkbenchTool } from './toolHelpers.ts';

// Wire schemas for the tools that switch on `action`.
//
// Hosts require the root of a tool's input schema to be one plain object, so the per-action
// contracts in contracts/mcpCore.ts (a union) cannot be advertised as they are. Each wire schema
// is the flat superset instead: every field of every action, with the payloads typed by the same
// schemas the dispatcher validates against, a note on which action uses the field, and unknown
// keys rejected. Which fields an action requires is still enforced by the dispatcher, which
// answers with a structured INVALID_INPUT envelope.

const AdsWorkspaceWireSchema = z.object({
  action: z.enum(['open', 'get', 'select_account', 'seed_demo', 'export', 'import']),
  workspace_id: IdSchema.optional().describe('Required for every action except open.'),
  request_id: IdSchema.optional().describe('Only for select_account, export and import, which require it; the other actions reject it. Your own id for this call; repeating it returns the first result.'),
  path: z.string().optional().describe('open: absolute folder of the workspace. Omit to reopen the last one used.'),
  create: z.boolean().optional().describe('open: false fails instead of creating a missing folder.'),
  scope: ScopeSchema.optional().describe('select_account: the account to bind (required). export: limit the bundle to this account.'),
  scenario: z.enum(['search-v1']).optional().describe('seed_demo: which demo to seed. Defaults to search-v1.'),
  record_refs: z.array(RefSchema).optional().describe('export: only these records.'),
  output_path: z.string().optional().describe('export: folder to write the bundle to.'),
  bundle_path: z.string().optional().describe('import: folder of a bundle written by export (required).'),
  connection_mapping: z.record(z.string(), z.string()).optional().describe('import: bundle connection id -> local connection id.'),
}).strict();

const AdsProfileWireSchema = z.object({
  action: z.enum(['get', 'upsert']),
  workspace_id: IdSchema,
  request_id: IdSchema.optional().describe('Required for upsert.'),
  profile_id: IdSchema.optional().describe('get: a specific profile. Omit for the most recent one.'),
  scope: ScopeSchema.optional().describe('get: only profiles saved for this account.'),
  revision: z.number().int().positive().optional().describe('get: an exact revision of profile_id.'),
  profile: recordInputSchema(AccountProfileBodySchema).optional().describe('upsert: the profile to save (required). expected_revision is 0 for a new profile, otherwise the revision you read.'),
}).strict();

const AdsRecordWireSchema = z.object({
  action: z.enum(['get', 'list']),
  workspace_id: IdSchema,
  kind: RecordKindSchema,
  id: IdSchema.optional().describe('get: the record id (required).'),
  revision: z.number().int().positive().optional().describe('get: an exact revision. Omit for the latest.'),
  fields: z.array(z.string().min(1)).optional().describe('get: return only these top-level body fields. Use it for large records such as snapshots.'),
  scope: ScopeSchema.optional().describe('list: only records saved for this account.'),
  status: z.array(z.string().min(1)).optional().describe('list: only records whose body.status is one of these.'),
  cursor: z.string().optional().describe('list: next_cursor from the previous page.'),
  limit: z.number().int().min(1).max(200).optional().describe('list: page size.'),
}).strict();

// Same contract as the dispatcher's, with the recipe ids spelled out so a caller can see which exist.
const AdsCollectWireSchema = AdsCollectInputSchema.extend({
  recipe_ids: z.array(z.enum(Object.keys(RECIPES) as [string, ...string[]])).min(1).describe('Which evidence recipes to collect.'),
  windows: z.array(WindowSchema).min(1).describe('Date windows. Only the first is collected today; run one collection per window.'),
  freshness: z.enum(['live', 'reuse_snapshot', 'queries_only']).describe('live: read the account through the configured connection. reuse_snapshot: use a saved complete snapshot. queries_only: collect nothing and return each recipe\'s query, for an account read through another tool.'),
});

export function registerCoreTools(server: McpServer, ctx: AppContext): void {
  registerWorkbenchTool(server, ctx, {
    name: 'ads_workspace',
    title: 'Workspace management',
    description: 'Open or inspect a local workspace, select an account scope, seed the synthetic demo account and its business profile (seed_demo), or export/import a portable evidence bundle.',
    inputSchema: AdsWorkspaceWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_doctor',
    title: 'Capability and setup doctor',
    description: 'Probe configured connections, account access, and available core vs extension capabilities.',
    inputSchema: AdsDoctorInputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_accounts',
    title: 'Discover and list Ads accounts',
    description: 'Discover accessible Google Ads or synthetic accounts and manager paths under a connection.',
    inputSchema: AdsAccountsInputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_profile',
    title: 'Account and business profile',
    description: 'Read or save versioned business context: offers, goals, economics, claims, landing pages, and accepted exceptions.',
    inputSchema: AdsProfileWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_collect',
    title: 'Collect complete Search evidence',
    description: 'Run full paginated Google Ads or synthetic recipes into an immutable snapshot with coverage and reconciliation. Without a Google Ads connection, freshness "queries_only" returns the queries and the steps for running them with another tool that reads the account and importing the answers with ads_import.',
    inputSchema: AdsCollectWireSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_import',
    title: 'Import offline evidence',
    description: 'Import CSV, JSONL, JSON arrays, saved Google Ads Search/SearchStream response JSON, or the file a session saved another tool\'s answer in, with provenance. To review imported reports with ads_analyze: pass the profile\'s scope, set mapping.recipe_id to the recipe each file stands in for (for example search_terms, campaign_daily), and pass the returned snapshot_id with every further file so they share one snapshot. mapping.columns names the file column for each API field ({"Search term": "search_term_view.search_term"}); English Google Ads export headers are recognised. A file without the fields its recipe\'s checks read is refused with the list of missing fields. Answers another tool gave to the queries from ads_collect (freshness queries_only) are imported the same way, as JSON rows keyed by API field names: [] for a query that returned nothing, and mapping.truncated: true when the tool cut the answer short. Keywords are imported with kind "research": the list_keywords answers from Creative Content Cloud as a JSON array, with the research in manifest.run, or a keyword file such as a Keyword Planner export.',
    inputSchema: AdsImportInputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_query',
    title: 'Query saved dataset',
    description: 'Run deterministic typed projections, filters, groupings, and exact decimal aggregations over a saved dataset.',
    inputSchema: AdsQueryInputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_job',
    title: 'Inspect, cancel, or resume jobs',
    description: 'Check nonblocking job progress, cancel unsent work, or resume recoverable reads/research/reconciliation.',
    inputSchema: AdsJobInputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  registerWorkbenchTool(server, ctx, {
    name: 'ads_record',
    title: 'Read or list saved records',
    description: 'Retrieve an exact immutable record revision (optionally only some body fields) or paginate compact record heads by kind, scope, and status. list returns large bodies as a preview; read them with get.',
    inputSchema: AdsRecordWireSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });

  void WindowSchema;
}
