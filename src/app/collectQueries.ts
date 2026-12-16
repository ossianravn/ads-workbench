import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsCollectInput } from '../contracts/mcpCore.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { getRecipe } from '../domain/recipes.ts';
import { OVERVIEW_RECIPE_IDS } from '../domain/recipesOverview.ts';
import { ROUND_RECIPE_IDS } from '../domain/recipesRound.ts';
import type { AppContext } from './context.ts';
import { compileRecipeQuery } from './recipeCollector.ts';

/** An overview reads its own few queries and the change history; anything more is for the review. */
const forOverviewOnly = (recipeIds: string[]): boolean => recipeIds.includes('overview_campaigns') && recipeIds.every((id) => OVERVIEW_RECIPE_IDS.includes(id));

/** The weekly round: its own few queries, which limit themselves. */
const forRoundOnly = (recipeIds: string[]): boolean => recipeIds.includes('searches_by_cost') && recipeIds.every((id) => ROUND_RECIPE_IDS.includes(id));

/** How the host turns the queries into a reviewable snapshot. Returned with them, so the route does not depend on a skill being loaded. */
const stepsFor = (recipeIds: string[]): string[] => [
  `Run each query with a tool that can read this Google Ads account, changing nothing in it but the row limit or paging that tool requires. Only read with it: never use it to change the account.${recipeIds.some((id) => getRecipe(id).category === 'ai_max') ? ' Run campaign_configuration first: a query with only_if is skipped unless that answer meets the condition.' : ''}`,
  `Get every row. ${recipeIds.some((id) => ROUND_RECIPE_IDS.includes(id) && getRecipe(id).imposed_limit) ? 'A query that ends in LIMIT stops there on purpose: page until you have that many rows or the answer runs out, with its order unchanged. ' : ''}Tools cut answers without saying so: an answer with exactly as many rows as the tool\'s limit (often 100, 500 or 10,000) is cut. Set the limit yourself, and page or split the query until every part comes back below the limit: by one more condition on a field such as campaign.id, or by date where the rows hold segments.date, so that the parts cover every row exactly once. If an answer cannot be made whole, import it with mapping.truncated: true.`,
  'When the session saves a long answer to a file by itself, give ads_import that file as it is: it finds the rows inside. Do not write the rows out again. Every further part of the same query goes in more_source_paths. Save only what has no file, as UTF-8 .json: an array of row objects keyed by Google Ads API field names (flat like "metrics.costMicros" or nested, camelCase or snake_case), or the raw search / searchStream response. Save a query that returned nothing as [].',
  'Call ads_import once per file with that query\'s import arguments plus workspace_id, request_id and source_path. Pass the snapshot_id the first import returns with every later one, so all answers share one snapshot.',
  forRoundOnly(recipeIds)
    ? 'Call ads_round(start) with that snapshot_id.'
    : forOverviewOnly(recipeIds)
    ? 'Call ads_overview with that snapshot_id. A part whose answer was not imported is left out of the page.'
    : 'Call ads_analyze with that snapshot_id. A check whose answer was not imported answers unknown; name it in the report.',
];

/** The AI Max queries return one row per page or search and are large; the review reads them only for campaigns with AI Max on. */
const AI_MAX_ONLY = 'Run this only when the campaign_configuration answer shows a campaign with campaign.ai_max_setting.enable_ai_max true. Otherwise skip it: the AI Max check answers not applicable without it.';

/**
 * The review's queries for another tool to run, for an account this plugin has no connection to.
 * Nothing is collected: the host runs the queries with the read access it has and imports the answers.
 */
export function handleCollectQueries(ctx: AppContext, input: AdsCollectInput): ResultEnvelope<unknown> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const profile = ws.records.getRevision<AccountProfileBody>('profile', input.profile_ref.id, input.profile_ref.revision);
  if (!profile) {
    throw new AppError({ code: 'NOT_FOUND', message: `Profile not found: ${input.profile_ref.id}`, retryable: false, operation: 'ads_collect' });
  }
  if (profile.scope) ctx.assertScopeMatchesWorkspace(input.scope, profile.scope);

  const window = input.windows[0]!;
  const currency = profile.body.account?.currency;
  const queries = input.recipe_ids.map((recipeId) => {
    const query = compileRecipeQuery(recipeId, input.scope, window);
    return {
      recipe_id: recipeId,
      query,
      row_limit: getRecipe(recipeId).imposed_limit,
      ...(getRecipe(recipeId).category === 'ai_max' ? { only_if: AI_MAX_ONLY } : {}),
      import: {
        kind: 'ads_export',
        scope: input.scope,
        mapping: { recipe_id: recipeId, ...(currency ? { currency } : {}) },
        manifest: { query, window },
      },
    };
  });

  return okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    summary: `Nothing was collected. ${queries.length} query(ies) for customer ${input.scope.customer_id}, ${window.start} to ${window.end}, to run with another tool that reads the account; import each answer with ads_import, then ${forRoundOnly(input.recipe_ids) ? 'start the round with ads_round' : forOverviewOnly(input.recipe_ids) ? 'draw the snapshot with ads_overview' : 'review the snapshot with ads_analyze'}.`,
    data: { scope: input.scope, window, queries, steps: stepsFor(input.recipe_ids) },
    next_actions: [
      { action: 'ads_import(kind=ads_export, mapping.recipe_id, manifest, snapshot_id)', reason: 'File each saved answer under its query, all in one snapshot.' },
      forRoundOnly(input.recipe_ids)
        ? { action: 'ads_round(start, snapshot_id, profile_ref)', reason: 'Start the weekly round on the imported answers.' }
        : forOverviewOnly(input.recipe_ids)
        ? { action: 'ads_overview(snapshot_id, language)', reason: 'Draw the overview from the imported answers.' }
        : { action: 'ads_analyze(snapshot_id)', reason: 'Run the review on the imported answers.' },
    ],
  });
}
