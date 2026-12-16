import type { DataMode } from '../contracts/common.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { ResearchRequest } from '../contracts/planning.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { SYNTHETIC_CUSTOMER_ID } from '../providers/synthetic/configFixtures.ts';
import type { CccProvider } from '../providers/types.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import type { AppContext } from './context.ts';

export interface KeywordSource {
  provider: CccProvider;
  source_mode: DataMode;
}

/** The built-in example is the one business that exists only in this plugin, so only it may get made-up keywords. */
const isExample = (profile: AccountProfileBody): boolean =>
  profile.account?.customer_id === SYNTHETIC_CUSTOMER_ID && profile.account.connection_id === 'synthetic-default';

/** Where this research can run, or null when the plugin has nowhere to get real keywords from by itself. */
export function keywordSourceFor(ctx: AppContext, ws: WorkspaceDb, req: ResearchRequest): KeywordSource | null {
  const profile = ws.records.getRevision<AccountProfileBody>('profile', req.profile_id, req.profile_revision);
  if (!profile) {
    throw new AppError({ code: 'NOT_FOUND', message: `Profile not found: ${req.profile_id} revision ${req.profile_revision}.`, retryable: false, operation: 'ads_research.start' });
  }
  if (req.connection_id) return { provider: ctx.resolveCccProvider(req.connection_id), source_mode: 'live' };
  return isExample(profile.body) ? { provider: ctx.syntheticCcc, source_mode: 'synthetic' } : null;
}

/** What to do instead when the plugin cannot look keywords up itself. Nothing is started and nothing is made up. */
export function otherKeywordSources(ws: WorkspaceDb, requestId: string): ResultEnvelope<unknown> {
  return okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: requestId,
    status: 'needs_input',
    summary: 'No keywords were looked up: this workspace has no keyword source of its own. Get them in one of the ways in data.ways, and never fill the gap with keywords or search volumes of your own.',
    data: {
      ways: [
        { source: "The account's own searches", gives: 'What people typed, with clicks, cost and conversions. The best source when the account has run Search campaigns.', how: "ads_collect with recipe_ids ['search_terms'], then ads_query on its dataset." },
        { source: 'A keyword file', gives: 'Keywords with monthly searches and price, for example from Keyword Planner.', how: "Ask the user for the file, then ads_import with kind 'research' and its path." },
      ],
    },
    next_actions: [{ action: 'Choose a way in data.ways', reason: 'Research needs keywords people really search for.' }],
  });
}
