import type { Scope } from '../contracts/common.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import type { KeywordEvidence } from '../contracts/planning.ts';
import type { RoundPlace } from '../contracts/round.ts';
import { containsPhrase, str, type Row } from '../domain/controlMath.ts';
import { asksFor, compactAccountKeywordQueries, type KeywordQuestion } from '../domain/recipesMethod.ts';
import { keywordKey, type AccountKeyword, type KeywordFact } from '../domain/searchMethod.ts';
import type { StoredDatasetRow, WorkspaceDb } from '../store/workspaceDb.ts';
import type { AppContext } from './context.ts';
import { KEYWORD_RECIPE } from './keywordDataset.ts';

/** Keywords change; an older answer says little about today's account. */
const USABLE_DAYS = 30;

export const rowsOf = <T = Row>(ws: WorkspaceDb, ds: StoredDatasetRow): T[] => (ds.normalized_artifact_id ? ws.artifacts.readJsonlRows<T>(ds.normalized_artifact_id) : []);

export const newestFirst = (ws: WorkspaceDb, recipeId: string): StoredDatasetRow[] => ws.listDatasets().filter((d) => d.recipe_id === recipeId).reverse();

/** The newest whole answer to one of these queries about the account, since a moment when its age matters. */
export function answerTo(ws: WorkspaceDb, customerId: string, recipeId: string, queries: string[], since = ''): { rows: Row[]; query: string } | null {
  const ds = newestFirst(ws, recipeId).find((d) => queries.includes(d.manifest.query) && d.manifest.collector_status === 'complete' && d.created_at >= since && ws.records.getRevision<SnapshotBody>('snapshot', d.snapshot_id)?.body.scope.customer_id === customerId);
  return ds ? { rows: rowsOf(ws, ds), query: ds.manifest.query } : null;
}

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

export interface AccountKeywordLookup<Q extends KeywordQuestion> {
  found: AccountKeyword[];
  /** Questions no saved answer says anything about. */
  unchecked: Q[];
}

const answers = (k: AccountKeyword, q: KeywordQuestion): boolean => (typeof q === 'string' ? keywordKey(k.text) === keywordKey(q) : q.campaign_ids.includes(k.campaign_id) && containsPhrase(k.text, q.words));

/** Which of these keywords the account already has, from the answers to account_keywords saved in the workspace. */
export function lookUpAccountKeywords<Q extends KeywordQuestion>(ws: WorkspaceDb, customerId: string, questions: Q[], since = new Date(Date.now() - USABLE_DAYS * 86_400_000).toISOString()): AccountKeywordLookup<Q> {
  let open = [...new Map(questions.map((q) => [typeof q === 'string' ? keywordKey(q) : JSON.stringify(q), q])).values()];
  const found = new Set<AccountKeyword>();
  for (const ds of newestFirst(ws, 'account_keywords')) {
    if (open.length === 0) break;
    const scope = ws.records.getRevision<SnapshotBody>('snapshot', ds.snapshot_id)?.body.scope;
    if (ds.created_at < since || ds.manifest.collector_status !== 'complete' || (scope && scope.customer_id !== customerId) || scope?.campaign_ids?.length) continue;
    const settles = asksFor(ds.manifest.query);
    const now = open.filter(settles);
    if (now.length === 0) continue;
    for (const row of rowsOf(ws, ds)) {
      const keyword: AccountKeyword = { text: str(row['ad_group_criterion.keyword.text']), match_type: str(row['ad_group_criterion.keyword.match_type']), campaign_id: str(row['campaign.id']), campaign: str(row['campaign.name']), ad_group_id: str(row['ad_group.id']), ad_group: str(row['ad_group.name']) };
      if (now.some((q) => answers(keyword, q))) found.add(keyword);
    }
    open = open.filter((q) => !settles(q));
  }
  return { found: [...found], unchecked: open };
}

/** The ad groups the account's keywords are in, from every answer to account_keywords since then: where a search can be given a home. */
export function accountAdGroups(ws: WorkspaceDb, customerId: string, since: string): RoundPlace[] {
  const answers = newestFirst(ws, 'account_keywords').filter((ds) => ds.created_at >= since && ws.records.getRevision<SnapshotBody>('snapshot', ds.snapshot_id)?.body.scope.customer_id === customerId);
  const places = answers.flatMap((ds) => rowsOf(ws, ds)).map((r): RoundPlace => ({ campaign_id: str(r['campaign.id']), campaign: str(r['campaign.name']), ad_group_id: str(r['ad_group.id']), ad_group: str(r['ad_group.name']) }));
  return [...new Map(places.map((p) => [p.ad_group_id, p])).values()];
}

/**
 * How to find out which keywords the account has. The plugin's own connection collects them all; another tool
 * gets a small query with only the keywords in question, because its answer passes through the conversation.
 */
export function askForAccountKeywords(ctx: AppContext, scope: Scope, questions: KeywordQuestion[]) {
  const own = ctx.dataStore.getConnection(scope.connection_id);
  if (own && (own.provider === 'google_ads' || own.provider === 'synthetic')) {
    return { collect: "ads_collect with recipe_ids ['account_keywords'], then make this call again." };
  }
  return {
    queries: compactAccountKeywordQueries(questions).map((query) => ({ query, import: { kind: 'ads_export', scope, mapping: { recipe_id: 'account_keywords' }, manifest: { query } } })),
    steps: "Run each query with the tool that reads this account, at the highest row limit it allows. An answer with exactly that many rows is cut: split the query's keywords over two. Import the answer with ads_import and the arguments in import: the file the session saved it in, or the rows as a JSON file ([] when there are none). Then make this call again.",
  };
}
