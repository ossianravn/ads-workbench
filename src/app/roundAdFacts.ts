import type { RecordEnvelope } from '../contracts/common.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import type { NewAd, RoundChange } from '../contracts/round.ts';
import { sha256Hex } from '../domain/canonical.ts';
import { list, num, str, type Row } from '../domain/controlMath.ts';
import { forAdGroups } from '../domain/recipesMethod.ts';
import { MOST_NEW_ADS } from '../domain/recipesRound.ts';
import { contests, readAdGroups, readAdTexts, type AdGroupAds, type TextContest } from '../domain/roundAds.ts';
import type { FitOf, RoundSearch, RunningKeyword } from '../domain/roundSearches.ts';
import { checkRsa } from '../domain/rsaValidation.ts';
import { keywordKey, sharedHeadlines } from '../domain/searchMethod.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import { answerTo } from './accountKeywords.ts';
import type { AppContext } from './context.ts';
import { compileRecipeQuery } from './recipeCollector.ts';

/** New ads take time to write and approve, so a round asks for them in the most expensive ad groups only. */
const MOST_AD_GROUPS = 3;

export interface AdGroupToWrite extends AdGroupAds {
  /** Null until the texts have been read. */
  texts: TextContest[] | null;
  /** Searches that brought a conversion here and fit what the client sells. */
  converting_searches: string[];
  /** The ad group's own phrase and broad keywords, except those that do not fit. */
  keywords: string[];
  page: string | null;
  written: number;
}

export interface AdsView {
  /** Ad groups with enough traffic to compare ads in. Null when the ads were not collected. */
  compared: AdGroupAds[] | null;
  to_write: AdGroupToWrite[];
  /** Ad groups with too little traffic each. They are only judged together, by the texts they share. */
  small_compared: boolean;
  changes: RoundChange[];
  /** What is wrong with ads the host wrote, so they can be written again. */
  problems: Array<{ ad_group_id: string; angle: string; problem: string }>;
  ad_check: { collect: string } | { queries: unknown[]; steps: string } | null;
}

/** The newest answer that covers these ad groups: one for exactly them, or one for the whole account. */
function answerFor(ws: WorkspaceDb, snap: RecordEnvelope<SnapshotBody>, recipeId: string, adGroupIds: string[]): { rows: Row[] | null; whole: boolean; query: string } {
  const whole = compileRecipeQuery(recipeId, snap.body.scope, snap.body.windows[0]!);
  const query = forAdGroups(whole, [...adGroupIds].sort());
  const answer = answerTo(ws, snap.body.scope.customer_id, recipeId, [whole, query]);
  return { rows: answer?.rows ?? null, whole: answer?.query === whole, query };
}

/** Checks one new ad and turns it into a suggestion, or says why it cannot be used. */
function newAdChange(ad: NewAd, group: AdGroupToWrite, others: string[][], replaces: string | null, profile: AccountProfileBody): RoundChange | string {
  const final_url = ad.final_url ?? group.page;
  if (!final_url) return 'No page is known for this ad group. Give final_url.';
  const id = `ad:${group.ad_group_id}:${sha256Hex(JSON.stringify([ad.headlines, ad.descriptions])).slice(0, 8)}`;
  const findings = checkRsa({ entity_id: id, ad_group_entity_id: group.ad_group_id, intended_status: 'ENABLED', offer_id: 'round', message_refs: [], headlines: ad.headlines, descriptions: ad.descriptions, final_urls: [final_url], path_1: ad.path_1, path_2: ad.path_2 }, profile, 'complete');
  const errors = findings.filter((f) => f.severity === 'error');
  if (errors.length > 0) return errors.map((f) => f.explanation).join(' ');
  const shared = others.map((texts) => sharedHeadlines(ad.headlines.map((h) => h.text), texts)).find((n) => n !== null);
  if (shared) return `It shares ${shared} headlines with another ad in the ad group, so comparing them teaches little. Give it an angle of its own.`;
  const old = group.ads.find((a) => a.ad_id === replaces);
  const textAt = (field: string | undefined): string | undefined => [...ad.headlines.map((l, i) => [`headlines[${i}]`, l.text]), ...ad.descriptions.map((l, i) => [`descriptions[${i}]`, l.text])].find(([at]) => at === field)?.[1];
  const unproven = findings.filter((f) => f.rule_id === 'CLAIM_PROOF_REQUIRED').flatMap((f) => textAt(f.field) ?? []);
  return {
    id, kind: 'new_ad', text: ad.angle, reason: ad.reason,
    figures: { clicks: group.total.clicks, cost: group.total.cost, conversions: group.total.conversions },
    places: [{ campaign_id: group.campaign_id, campaign: group.campaign, ad_group_id: group.ad_group_id, ad_group: group.ad_group }],
    searches: [],
    // A claim without proof is the client's to settle, never part of "yes to all".
    ask_first: findings.some((f) => f.severity === 'review'),
    ad: {
      headlines: ad.headlines, descriptions: ad.descriptions, final_url, ...(ad.path_1 ? { path_1: ad.path_1 } : {}), ...(ad.path_2 ? { path_2: ad.path_2 } : {}),
      replaces: old ? { ad_id: old.ad_id, why: group.step.why === 'clearly_worse' ? 'clearly_worse' : 'weakest_after_four_weeks', figures: { clicks: old.clicks, cost: old.cost, conversions: old.conversions }, headlines: group.texts?.filter((c) => c.field === 'HEADLINE' && c.ad_ids.includes(old.ad_id)).flatMap((c) => c.texts.map((t) => t.text)).slice(0, 4) ?? [] } : null,
      remarks: findings.map((f) => f.explanation),
      ...(unproven.length > 0 ? { unproven } : {}),
    },
  };
}

/** Texts that do worse in several small ad groups at once. One ad group's own texts are settled by its new ads instead. */
function sharedTextChanges(found: TextContest[], campaignOf: Map<string, { campaign_id: string; campaign: string }>): RoundChange[] {
  return found.filter((c) => c.ad_ids.length > 1).flatMap((c) => {
    const best = [...c.texts].sort((a, b) => b.conversions / b.cost - a.conversions / a.cost)[0]!;
    return c.texts.filter((t) => t.verdict === 'worse').map((t): RoundChange => ({
      id: `text:${c.field}:${c.position}:${keywordKey(t.text)}`, kind: 'swap_text', text: t.text, reason: '', figures: { clicks: t.clicks, cost: t.cost, conversions: t.conversions },
      places: [...new Map(c.ad_ids.map((ad) => campaignOf.get(ad)!).map((p) => [p.campaign_id, { ...p, ad_group_id: '', ad_group: '' }])).values()],
      searches: [], ask_first: false, shared_text: { field: c.field, position: c.position, ads: c.ad_ids.length, better: best.text },
    }));
  });
}

/** What the round says about the ads: where one should be swapped or added, with what is known for writing the new one. */
export function viewAds(ctx: AppContext, ws: WorkspaceDb, snap: RecordEnvelope<SnapshotBody>, p: {
  profile: AccountProfileBody;
  adRows: Row[] | null;
  newAdRows: Row[] | null;
  campaigns: Map<string, string>;
  searches: RoundSearch[];
  keywords: RunningKeyword[];
  fitOf: FitOf;
  newAds: NewAd[];
  /** Ads the user has said yes to that are not in the account yet. They are suggested as they were, while there is room. */
  stillWanted: NewAd[];
  /** Ad groups whose new ads are on their way from an earlier round. */
  busy: Set<string>;
  silent: Set<string>;
}): AdsView {
  if (!p.adRows) return { compared: null, small_compared: false, to_write: [], changes: [], problems: [], ad_check: null };
  const made = new Set((p.newAdRows ?? []).map((r) => str(r['change_event.change_resource_name']).split('~').pop()!));
  const agesKnown = p.newAdRows !== null && p.newAdRows.length < MOST_NEW_ADS;
  const compared = readAdGroups(p.adRows, p.campaigns, (id) => (made.has(id) ? true : agesKnown ? false : null));
  const chosen = compared.filter((g) => g.step.action !== 'wait' && !p.busy.has(g.ad_group_id) && !p.silent.has(`ads:${g.ad_group_id}`)).slice(0, MOST_AD_GROUPS);

  const ids = chosen.map((g) => g.ad_group_id);
  const texts = answerFor(ws, snap, 'ad_text_performance', ids);
  const pages = answerFor(ws, snap, 'ad_pages', ids);
  const adTexts = texts.rows ? readAdTexts(texts.rows) : null;
  const changes: RoundChange[] = [];
  const problems: AdsView['problems'] = p.newAds.filter((a) => !ids.includes(a.ad_group_id)).map((a) => ({ ad_group_id: a.ad_group_id, angle: a.angle, problem: 'This round asks for no new ad in that ad group.' }));

  const to_write = chosen.map((g): AdGroupToWrite => {
    const own = adTexts?.filter((t) => t.ad_group_id === g.ad_group_id) ?? null;
    const visits = Map.groupBy((pages.rows ?? []).filter((r) => str(r['ad_group.id']) === g.ad_group_id), (r) => str(r['landing_page_view.unexpanded_final_url']));
    const page = [...visits].map(([url, rows]) => ({ url, clicks: rows.reduce((n, r) => n + num(r['metrics.clicks']), 0) })).sort((a, b) => b.clicks - a.clicks)[0]?.url ?? null;
    const group: AdGroupToWrite = {
      ...g, page, written: 0,
      texts: own ? contests(own) : null,
      converting_searches: p.searches.filter((s) => s.conversions > 0 && s.places.some((place) => place.ad_group_id === g.ad_group_id) && p.fitOf(s.search, g.campaign_id)?.fits).slice(0, 8).map((s) => s.search),
      keywords: p.keywords.filter((k) => k.ad_group_id === g.ad_group_id && p.fitOf(k.text, g.campaign_id)?.fits !== false).slice(0, 8).map((k) => k.text),
    };
    const headlinesOf = [...Map.groupBy((own ?? []).filter((t) => t.field === 'HEADLINE' && t.ad_id !== g.step.pause), (t) => t.ad_id).values()].map((ts) => ts.map((t) => t.text));
    const written = p.newAds.filter((a) => a.ad_group_id === g.ad_group_id);
    for (const ad of written.length > 0 ? written : p.stillWanted.filter((a) => a.ad_group_id === g.ad_group_id)) {
      const made = group.written >= g.step.write ? `This round asks for ${g.step.write} new ad(s) here.` : newAdChange(ad, group, headlinesOf, group.written === 0 ? g.step.pause : null, p.profile);
      if (typeof made === 'string') problems.push({ ad_group_id: ad.ad_group_id, angle: ad.angle, problem: made });
      else {
        changes.push(made);
        headlinesOf.push(ad.headlines.map((h) => h.text));
        group.written += 1;
      }
    }
    return group;
  });

  // Only an answer for the whole account holds the small ad groups. Reading all their texts through a conversation costs more than it tells.
  if (adTexts && texts.whole) {
    const big = new Set(compared.map((g) => g.ad_group_id));
    const small = adTexts.filter((t) => !big.has(t.ad_group_id));
    changes.push(...sharedTextChanges(contests(small), new Map(small.map((t) => [t.ad_id, { campaign_id: t.campaign_id, campaign: p.campaigns.get(t.campaign_id) ?? t.campaign_id }]))));
  }

  const missing = [{ recipe_id: 'ad_text_performance', ...texts }, { recipe_id: 'ad_pages', ...pages }].filter((q) => q.rows === null && chosen.length > 0);
  const provider = ctx.dataStore.getConnection(snap.body.scope.connection_id)?.provider;
  const ad_check = missing.length === 0 ? null : provider === 'google_ads' || provider === 'synthetic'
    ? { collect: `ads_collect with recipe_ids ['${missing.map((q) => q.recipe_id).join("', '")}'] for the same period, then make this call again.` }
    : {
        queries: missing.map(({ recipe_id, query }) => ({ query, import: { kind: 'ads_export', scope: snap.body.scope, mapping: { recipe_id }, manifest: { query, window: snap.body.windows[0] } } })),
        steps: `The texts and pages of ${list(chosen.map((g) => `'${g.ad_group}'`))}. Run each query with the tool that reads this account, get every row, and import the answer with ads_import and the arguments in import. Pass the file the session saved it in, or the rows as a JSON file. Then make this call again.`,
      };
  return { compared, small_compared: adTexts !== null && texts.whole, to_write, changes: changes.filter((c) => !p.silent.has(c.id)), problems, ad_check };
}
