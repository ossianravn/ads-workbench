import type { RecordEnvelope } from '../contracts/common.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import type { AcceptedChange } from '../contracts/round.ts';
import type { Row } from '../domain/controlMath.ts';
import { textPatterns } from '../domain/recipesMethod.ts';
import { followUp, type FollowUp } from '../domain/roundAnswers.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import { answerTo } from './accountKeywords.ts';
import type { AppContext } from './context.ts';
import { compileRecipeQuery } from './recipeCollector.ts';

export interface FollowUpView {
  changes: FollowUp[];
  check: { collect: string } | { queries: unknown[]; steps: string } | null;
}

const ids = (values: string[]): string => [...new Set(values)].sort().join(', ');
/** The same query for a few keywords only, ahead of its order if it has one. */
const narrowed = (query: string, condition: string): string => (query.includes(' ORDER BY ') ? query.replace(' ORDER BY ', ` AND ${condition} ORDER BY `) : `${query} AND ${condition}`);

/** Looks up what became of the changes the user said yes to in earlier rounds, or says how to look it up. */
export function viewFollowUp(ctx: AppContext, ws: WorkspaceDb, snap: RecordEnvelope<SnapshotBody>, accepted: AcceptedChange[], ads: { adRows: Row[] | null; newAdRows: Row[] | null; bidRows: Row[] | null }): FollowUpView {
  const keywords = accepted.map((a) => a.change).filter((c) => ['add_exact', 'add_phrase', 'pause_keyword'].includes(c.kind));
  const blocks = accepted.map((a) => a.change).filter((c) => c.kind === 'block_exact' || c.kind === 'block_phrase');
  const { scope, windows, started_at } = snap.body;
  const whole = { keywords: compileRecipeQuery('keyword_results', scope, windows[0]!), blocks: compileRecipeQuery('negative_configuration', scope, windows[0]!) };
  const asked = [
    { part: 'keywords' as const, recipe_id: 'keyword_results', whole: whole.keywords, query: narrowed(whole.keywords, `ad_group.id IN (${ids(keywords.map((c) => c.places[0]!.ad_group_id))}) AND ad_group_criterion.keyword.text REGEXP_MATCH ${textPatterns(keywords.map((c) => c.text))}`), needed: keywords.length > 0 },
    { part: 'blocks' as const, recipe_id: 'negative_configuration', whole: whole.blocks, query: narrowed(whole.blocks, `campaign.id IN (${ids(blocks.flatMap((c) => c.places.map((p) => p.campaign_id)))}) AND campaign_criterion.keyword.text REGEXP_MATCH ${textPatterns(blocks.map((c) => c.text))}`), needed: blocks.length > 0 },
  ].filter((q) => q.needed).map((q) => ({ ...q, rows: answerTo(ws, scope.customer_id, q.recipe_id, [q.whole, q.query], started_at)?.rows ?? null }));

  const rows = (part: 'keywords' | 'blocks') => asked.find((q) => q.part === part)?.rows ?? null;
  const changes = followUp(accepted, { keywords: rows('keywords'), blocks: rows('blocks'), bids: ads.bidRows, ads: ads.adRows, newAds: ads.newAdRows, adsUntil: windows[0]!.end });
  const missing = asked.filter((q) => q.rows === null);
  if (missing.length === 0) return { changes, check: null };
  const provider = ctx.dataStore.getConnection(scope.connection_id)?.provider;
  return {
    changes,
    check: provider === 'google_ads' || provider === 'synthetic'
      ? { collect: `ads_collect with recipe_ids ['${missing.map((q) => q.recipe_id).join("', '")}'] for the same period, then make this call again.` }
      : {
          queries: missing.map(({ recipe_id, query }) => ({ query, import: { kind: 'ads_export', scope, mapping: { recipe_id }, manifest: { query, window: windows[0] } } })),
          steps: 'Shows whether the changes from the last round are in the account, and what they have brought. Run each query with the tool that reads this account, get every row, and import the answer with ads_import and the arguments in import ([] when there are no rows). Then make this call again.',
        },
  };
}
