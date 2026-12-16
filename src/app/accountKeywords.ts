import type { Scope } from '../contracts/common.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import type { KeywordEvidence } from '../contracts/planning.ts';
import { str, type Row } from '../domain/controlMath.ts';
import { asksFor, compactAccountKeywordQueries } from '../domain/recipesMethod.ts';
import { keywordKey, type AccountKeyword, type KeywordFact } from '../domain/searchMethod.ts';
import type { StoredDatasetRow, WorkspaceDb } from '../store/workspaceDb.ts';
import type { AppContext } from './context.ts';
import { KEYWORD_RECIPE } from './keywordDataset.ts';

/** Keywords change; an older answer says little about today's account. */
const USABLE_DAYS = 30;

const rowsOf = <T = Row>(ws: WorkspaceDb, ds: StoredDatasetRow): T[] => (ds.normalized_artifact_id ? ws.artifacts.readJsonlRows<T>(ds.normalized_artifact_id) : []);

const newestFirst = (ws: WorkspaceDb, recipeId: string): StoredDatasetRow[] => ws.listDatasets().filter((d) => d.recipe_id === recipeId).reverse();

/** Monthly searches, price and fit for keywords, from the researches and files saved in the workspace. The newest wins. */
export function keywordFacts(ws: WorkspaceDb, texts: string[]): Map<string, KeywordFact> {
  const wanted = new Set(texts.map(keywordKey));
  const facts = new Map<string, KeywordFact>();
  for (const ds of newestFirst(ws, KEYWORD_RECIPE)) {
    if (facts.size === wanted.size) break;
    for (const row of rowsOf<KeywordEvidence>(ws, ds)) {
      const key = keywordKey(row.original_text);
      if (!wanted.has(key) || facts.has(key)) continue;
      facts.set(key, { monthly_searches: row.monthly_search_volume === null ? null : Number(row.monthly_search_volume), price: row.cpc, currency: row.cpc === null ? null : row.currency, fit_band: row.fit_band });
    }
  }
  return facts;
}

export interface AccountKeywordLookup {
  found: AccountKeyword[];
  /** Keywords no saved answer says anything about. */
  unchecked: string[];
}

/** Which of these keywords the account already has, from the answers to account_keywords saved in the workspace. */
export function lookUpAccountKeywords(ws: WorkspaceDb, customerId: string, texts: string[]): AccountKeywordLookup {
  const open = new Set(texts.map(keywordKey));
  const found: AccountKeyword[] = [];
  const since = new Date(Date.now() - USABLE_DAYS * 86_400_000).toISOString();
  for (const ds of newestFirst(ws, 'account_keywords')) {
    if (open.size === 0) break;
    const scope = ws.records.getRevision<SnapshotBody>('snapshot', ds.snapshot_id)?.body.scope;
    if (ds.created_at < since || ds.manifest.collector_status !== 'complete' || (scope && scope.customer_id !== customerId) || scope?.campaign_ids?.length) continue;
    const now = new Set([...open].filter(asksFor(ds.manifest.query)));
    for (const row of rowsOf(ws, ds)) {
      const text = str(row['ad_group_criterion.keyword.text']);
      if (now.has(keywordKey(text))) {
        found.push({ text, match_type: str(row['ad_group_criterion.keyword.match_type']), campaign: str(row['campaign.name']), ad_group: str(row['ad_group.name']) });
      }
    }
    for (const key of now) open.delete(key);
  }
  return { found, unchecked: texts.filter((t, i) => open.has(keywordKey(t)) && texts.findIndex((o) => keywordKey(o) === keywordKey(t)) === i) };
}

/**
 * How to find out which keywords the account has. The plugin's own connection collects them all; another tool
 * gets a small query with only the keywords in question, because its answer passes through the conversation.
 */
export function askForAccountKeywords(ctx: AppContext, scope: Scope, texts: string[]) {
  const own = ctx.dataStore.getConnection(scope.connection_id);
  if (own && (own.provider === 'google_ads' || own.provider === 'synthetic')) {
    return { collect: "ads_collect with recipe_ids ['account_keywords'], then validate again." };
  }
  return {
    queries: compactAccountKeywordQueries(texts).map((query) => ({ query, import: { kind: 'ads_export', scope, mapping: { recipe_id: 'account_keywords' }, manifest: { query } } })),
    steps: "Run each query with the tool that reads this account, at the highest row limit it allows. An answer with exactly that many rows is cut: split the query's keywords over two. Save the rows as a JSON file ([] when there are none) and import it with ads_import and the arguments in import. Then validate again.",
  };
}
