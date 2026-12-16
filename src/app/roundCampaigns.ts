import type { RecordEnvelope } from '../contracts/common.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import type { CampaignPurpose } from '../contracts/round.ts';
import { num, str, type Row } from '../domain/controlMath.ts';
import { getRecipe } from '../domain/recipes.ts';
import { plainAddress } from '../domain/roundItems.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import { answerTo } from './accountKeywords.ts';
import type { AppContext } from './context.ts';
import { compileRecipeQuery } from './recipeCollector.ts';

/** A page, or the start of an address, stands for a campaign when this much of its traffic goes there. */
const MOST_OF_THE_CLICKS = 0.7;

export interface RoundCampaign {
  campaign_id: string;
  campaign: string;
  /** Null until somebody has said who it is meant to reach. */
  reaches: string | null;
  /** Whether the user has said so, or it is still a guess. */
  confirmed: boolean;
  /** Where its ads send people. Null when that was not looked up. */
  leads_to: string | null;
}

export interface CampaignsView {
  campaigns: RoundCampaign[];
  check: { collect: string } | { queries: unknown[]; steps: string } | null;
}

/** The page most of a campaign's visitors land on, or what the addresses of most of its pages have in common. */
export function mainPage(rows: Row[], campaignId: string): string | null {
  const pages = rows.filter((r) => str(r['campaign.id']) === campaignId).map((r) => {
    return { parts: plainAddress(str(r['landing_page_view.unexpanded_final_url'])).split('/'), clicks: num(r['metrics.clicks']) };
  });
  const all = pages.reduce((n, p) => n + p.clicks, 0);
  if (all === 0) return null;
  for (let depth = Math.max(...pages.map((p) => p.parts.length)); depth > 0; depth--) {
    const starts = [...Map.groupBy(pages, (p) => p.parts.slice(0, depth).join('/'))].map(([start, list]) => ({ start, longer: list.some((p) => p.parts.length > depth), clicks: list.reduce((n, p) => n + p.clicks, 0) }));
    const main = starts.sort((a, b) => b.clicks - a.clicks)[0]!;
    if (main.clicks >= MOST_OF_THE_CLICKS * all) return main.longer ? `${main.start}/…` : main.start;
  }
  return null;
}

/**
 * The pages the campaigns send people to, as far as they have been looked up, and the campaigns still to ask about.
 * A campaign with a page per local office can fill a whole answer, so the ones it crowded out are asked about next.
 */
function pagesOf(ws: WorkspaceDb, { scope, windows }: SnapshotBody, ids: string[]): { rows: Row[]; left: string[] } {
  const queryFor = (campaign_ids: string[] | undefined) => compileRecipeQuery('campaign_pages', { ...scope, campaign_ids }, windows[0]!);
  const rows: Row[] = [];
  let left = ids;
  while (left.length > 0) {
    const answer = answerTo(ws, scope.customer_id, 'campaign_pages', [queryFor(left), ...(left === ids ? [queryFor(scope.campaign_ids)] : [])]);
    if (!answer) return { rows, left };
    rows.push(...answer.rows);
    const found = new Set(answer.rows.map((r) => str(r['campaign.id'])));
    const crowdedOut = left.filter((id) => !found.has(id));
    if (answer.rows.length < getRecipe('campaign_pages').imposed_limit! || crowdedOut.length === left.length) break;
    left = crowdedOut;
  }
  return { rows, left: [] };
}

/** The campaigns that searches came in through or are sent to, and who each is meant to reach. Names and pages are only signs of it, so the user has the last word. */
export function viewCampaigns(ctx: AppContext, ws: WorkspaceDb, snap: RecordEnvelope<SnapshotBody>, names: Map<string, string>, campaignIds: string[], purposes: CampaignPurpose[]): CampaignsView {
  const { scope, windows } = snap.body;
  const ids = [...new Set(campaignIds)].sort();
  const said = new Map(purposes.map((p) => [p.campaign_id, p]));
  const pages = pagesOf(ws, snap.body, ids);
  const campaigns = ids.map((id): RoundCampaign => ({ campaign_id: id, campaign: names.get(id) ?? id, reaches: said.get(id)?.reaches ?? null, confirmed: said.get(id)?.confirmed ?? false, leads_to: mainPage(pages.rows, id) }));
  if (pages.left.every((id) => said.get(id)?.confirmed)) return { campaigns, check: null };
  const campaign_ids = pages.left;
  const query = compileRecipeQuery('campaign_pages', { ...scope, campaign_ids }, windows[0]!);
  const provider = ctx.dataStore.getConnection(scope.connection_id)?.provider;
  return {
    campaigns,
    check: provider === 'google_ads' || provider === 'synthetic'
      ? { collect: `ads_collect with recipe_ids ['campaign_pages'] and scope.campaign_ids [${campaign_ids.map((id) => `'${id}'`).join(', ')}] for the same period, then make this call again.` }
      : {
          queries: [{ query, import: { kind: 'ads_export', scope, mapping: { recipe_id: 'campaign_pages' }, manifest: { query, window: windows[0] } } }],
          steps: 'The pages each campaign sends people to. Run the query with the tool that reads this account, and import the answer with ads_import and the arguments in import ([] when there are no rows). Then make this call again: it asks once more when some campaigns did not fit in the answer.',
        },
  };
}
