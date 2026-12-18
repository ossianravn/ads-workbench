import type { DataMode } from '../contracts/common.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import { CCC_COUNTRIES, CCC_LANGUAGES, type ResearchRequest } from '../contracts/planning.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { CCC_TABLE_HEADER } from '../providers/import/keywordFile.ts';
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

function profileOf(ws: WorkspaceDb, req: ResearchRequest): AccountProfileBody {
  const profile = ws.records.getRevision<AccountProfileBody>('profile', req.profile_id, req.profile_revision);
  if (!profile) {
    throw new AppError({ code: 'NOT_FOUND', message: `Profile not found: ${req.profile_id} revision ${req.profile_revision}.`, retryable: false, operation: 'ads_research.start' });
  }
  return profile.body;
}

/** Where this research can run, or null when the plugin has nowhere to get real keywords from by itself. */
export function keywordSourceFor(ctx: AppContext, ws: WorkspaceDb, req: ResearchRequest): KeywordSource | null {
  const profile = profileOf(ws, req);
  if (req.connection_id) return { provider: ctx.resolveCccProvider(req.connection_id), source_mode: 'live' };
  return isExample(profile) ? { provider: ctx.syntheticCcc, source_mode: 'synthetic' } : null;
}

const oneOf = (values: readonly string[], value: string): boolean => values.includes(value);

/**
 * Keyword research through the CCC sign-in the person already has in their app. The plugin cannot call another
 * connection's tools, so the assistant does, with the arguments and the steps it gets here.
 */
function cccWay(profile: AccountProfileBody, req: ResearchRequest) {
  const own = profile.keyword_research;
  const families = new Set(req.source_families);
  const document = req.ccc_knowledge_base_document_id ?? own?.ccc_knowledge_base_document_id;
  const organization = own?.ccc_organization_id;
  return {
    source: 'Creative Content Cloud (CCC), through its own connection in this app',
    gives: 'Keywords and questions with monthly searches, price, and how well each one fits the topic.',
    needs: 'Tools named list_keyword_research, get_keyword_research, list_keywords and start_keyword_research. If this app has none, CCC is not connected here: take another way.',
    steps: [
      organization
        ? `Use organization_id ${organization}${own?.ccc_organization_name ? ` (${own.ccc_organization_name})` : ''}, saved in the business profile. Leave it out when the tools do not take it.`
        : 'When the tools take an organization_id, call list_organizations. If there is more than one, ask the user which is this business. Save the answer in the business profile as keyword_research.ccc_organization_id, so nobody is asked again.',
      'Call list_keyword_research and follow next_cursor. A completed research on the same topic, country and language is used as it is: reading it costs nothing.',
      'Only for a topic without one: tell the user which topics would be researched and that each costs CCC credits, and wait for a yes. Then call start_keyword_research with the arguments in start, and get_keyword_research with wait until status is completed.',
      'Call list_keywords until next_cursor is null. Then call it again with fit ["filtered_out"], also to the end: those are the competitors\' names and the searches that do not fit, which a campaign needs to block.',
      `Save each research as one UTF-8 file. If the answers can be saved as they are, make the file a JSON array of them. Otherwise write a table with one line per keyword and this header: ${CCC_TABLE_HEADER}. Copy every figure exactly, leave a null empty, and put | between sources.`,
      'Call ads_import once per file with the arguments in import plus workspace_id, request_id and source_path, and put the keyword_research object from get_keyword_research in manifest.run.',
      'When the tools include get_keyword_clusters, the research may have grouped its keywords by meaning. Call it three times per research, with grouping tight, medium and loose; that costs nothing. An answer this large is saved to a file by the app, which shows its path: neither read nor copy it. Call ads_research with action "ad_groups" and the three paths as source_paths, once per research, and start the ad groups from what it answers. A research with status not_clustered has no clusters: cluster_keywords makes them and costs CCC credits, so ask the user first, and go on without them when nobody can answer.',
    ],
    start: oneOf(CCC_COUNTRIES, req.country) && oneOf(CCC_LANGUAGES, req.language)
      ? req.seed_topics.map((topic) => ({
          ...(organization ? { organization_id: organization } : {}),
          topic,
          country_name: req.country,
          language_code: req.language,
          autocomplete: families.has('autocomplete'),
          questions: families.has('questions'),
          entities: families.has('entities'),
          related_searches: families.has('related_searches'),
          competitor_keywords: families.has('competitor_keywords'),
          fit_filter: req.fit_filter,
          ...(req.fit_filter && req.minimum_topic_fit !== undefined ? { minimum_topic_fit: req.minimum_topic_fit } : {}),
          ...(req.fit_filter && document ? { knowledge_base_document_id: document } : {}),
        }))
      : `CCC does not cover country '${req.country}' with language '${req.language}'. Countries: ${CCC_COUNTRIES.join(', ')}. Languages: ${CCC_LANGUAGES.join(', ')}.`,
    import: { kind: 'research', manifest: { run: '<the keyword_research object>' } },
  };
}

/** What to do instead when the plugin cannot look keywords up itself. Nothing is started and nothing is made up. */
export function otherKeywordSources(ws: WorkspaceDb, requestId: string, req: ResearchRequest): ResultEnvelope<unknown> {
  return okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: requestId,
    status: 'needs_input',
    summary: 'No keywords were looked up: this workspace has no keyword source of its own. Get them in one or more of the ways in data.ways, and never fill the gap with keywords or search volumes of your own.',
    data: {
      ways: [
        cccWay(profileOf(ws, req), req),
        { source: "The account's own searches", gives: 'What people typed, with clicks, cost and conversions. The best source when the account has run Search campaigns, and worth reading next to the others.', how: "ads_collect with recipe_ids ['search_terms'], then ads_query on its dataset." },
        { source: 'A keyword file', gives: 'Keywords with monthly searches and price, for example from Keyword Planner.', how: "Ask the user for the file, then ads_import with kind 'research', its path, and manifest { topic, country, language, currency }." },
      ],
    },
    next_actions: [{ action: 'Follow a way in data.ways', reason: 'Research needs keywords people really search for.' }],
  });
}
