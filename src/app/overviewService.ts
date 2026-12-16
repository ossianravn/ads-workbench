import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RecordEnvelope } from '../contracts/common.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import type { AdsOverviewInput } from '../contracts/mcpOverview.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { overviewCharts } from '../domain/overviewCharts.ts';
import { overviewFacts } from '../domain/overviewFacts.ts';
import { costPerConversion, overviewInsights } from '../domain/overviewInsights.ts';
import { overviewPage } from '../domain/overviewPage.ts';
import { overviewWords } from '../domain/overviewText.ts';
import { OVERVIEW_RECIPE_IDS } from '../domain/recipesOverview.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import type { AppContext } from './context.ts';

const round = (n: number): number => Math.round(n * 100) / 100;
const cents = (n: number | null): number | null => (n === null ? null : round(n));

/** The account's name and currency. Every amount on a page carries the currency, so a page is never drawn without it. */
export function accountOnPage(ws: WorkspaceDb, snap: RecordEnvelope<SnapshotBody>, given: { account_name?: string; currency?: string }, operation: string): { name: string; currency: string } {
  const account = ws.listAccounts(snap.body.scope.connection_id).find((a) => a.customer_id === snap.body.scope.customer_id);
  const currency = given.currency ?? snap.body.currency ?? account?.currency;
  if (!currency) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Nothing in snapshot ${snap.id} says which currency account ${snap.body.scope.customer_id} uses, and every amount on the page carries it. Look it up (customer.currency_code) or ask the user, and pass it as currency.`,
      retryable: false,
      operation,
    });
  }
  // Another tool's answers carry no account name, but the profile made for the client does.
  const saved = ws.records.listHeads<AccountProfileBody>({ kind: 'profile' }).items.find((p) => p.body.account?.customer_id === snap.body.scope.customer_id);
  return { name: given.account_name ?? account?.name ?? saved?.body.account?.name ?? snap.body.scope.customer_id, currency };
}

/** Computes the overview of one snapshot, draws it as a page in the workspace and returns the figures behind it. */
export async function handleOverview(ctx: AppContext, input: AdsOverviewInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const digest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_overview', input.request_id, digest);
  if (cached) return cached;

  const snap = ws.records.getRevision<SnapshotBody>('snapshot', input.snapshot_id);
  if (!snap) throw new AppError({ code: 'NOT_FOUND', message: `Snapshot not found: ${input.snapshot_id}`, retryable: false, operation: 'ads_overview' });

  // A cut answer would show as a total that is too low, so only whole datasets are drawn.
  const whole = new Map(snap.body.datasets.filter((d) => d.collector_status === 'complete').map((d) => [d.recipe_id, d]));
  const missing = OVERVIEW_RECIPE_IDS.filter((id) => !whole.has(id));
  const window = snap.body.windows[0];
  if (!window || missing.includes('overview_campaigns')) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Snapshot ${snap.id} has no complete overview_campaigns answer${window ? '' : ' and no period'}. Collect ${OVERVIEW_RECIPE_IDS.join(', ')} with ads_collect for the period first.`,
      retryable: false,
      operation: 'ads_overview',
    });
  }
  const rowsOf = (recipeId: string): Record<string, unknown>[] | null => {
    const artifact = whole.get(recipeId)?.artifacts.find((a) => a.role === 'normalized');
    return artifact ? ws.artifacts.readJsonlRows<Record<string, unknown>>(artifact.artifact_id) : null;
  };

  // A snapshot collected for some campaigns holds daily figures for those alone, so the page shows those.
  const campaign_ids = input.focus?.campaign_ids ?? snap.body.scope.campaign_ids;
  const facts = overviewFacts(rowsOf, window, { ...input.focus, campaign_ids, brand_campaign_ids: input.brand_campaign_ids });
  if (facts.campaigns.length === 0) {
    return okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: 'needs_input',
      summary: `No campaign${input.focus ? ' in this focus' : ''} was shown from ${window.start} to ${window.end}, so there is nothing to draw. No page was made.`,
      source_modes: [snap.source_mode],
      data: { window, focus: input.focus ?? null },
    });
  }

  const { name, currency } = accountOnPage(ws, snap, input, 'ads_overview');
  const words = overviewWords(input.language, currency);
  const charts = overviewCharts(facts, words);
  const insights = overviewInsights(facts, words, input.language);
  const page = overviewPage({
    facts,
    charts,
    words,
    language: input.language,
    account: name,
    headline: input.headline ?? insights.headline,
    points: insights.points,
    source_mode: snap.source_mode,
  });
  const art = ws.artifacts.writeArtifact({
    subdir: 'artifacts',
    group_id: `overview_${Date.now()}`,
    file_name: 'overview.html',
    content: page,
    mime_type: 'text/html',
    source_mode: snap.source_mode,
    creator: 'ads_overview',
    related_record_refs: [{ id: snap.id, revision: snap.revision }],
    template: 'overview',
    format: 'html',
  });
  if (input.output_path) writeFileSync(resolve(input.output_path), page, 'utf8');
  const path = input.output_path ? resolve(input.output_path) : art.absolute_path;

  const limitations = missing.map((id) => `${id} is missing or was cut short, so its part of the page is left out.`);
  const accountLevelOnly = input.focus && ((whole.has('overview_daily') && !facts.daily) || (whole.has('overview_conversions') && !facts.conversions));
  if (accountLevelOnly) limitations.push('The daily figures and conversion actions in this snapshot cover the whole account, so they are left out of this narrower overview.');

  const response = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    status: limitations.length > 0 ? 'partial' : 'completed',
    summary: `Overview of ${facts.campaigns.length} campaign(s), ${window.start} to ${window.end}, saved as a page: ${path}`,
    source_modes: [snap.source_mode],
    data: {
      page_path: path,
      page_url: pathToFileURL(path).href,
      artifact_id: art.artifact_id,
      headline: insights.headline,
      points: insights.points,
      window: facts.window,
      window_before: facts.window_before,
      total: facts.total,
      before: facts.before,
      cost_per_conversion: { now: cents(costPerConversion(facts.total)), before: cents(costPerConversion(facts.before)) },
      campaigns: facts.campaigns.map((c) => ({
        id: c.id, name: c.name, channel: c.channel, brand: c.brand, verdict: c.verdict, limits: c.limits,
        cost: round(c.cost), conversions: round(c.conversions), expected: c.expected === null ? null : round(c.expected),
        cost_before: c.before && round(c.before.cost), conversions_before: c.before && round(c.before.conversions),
      })),
      conversions: facts.conversions,
      changes: facts.changes,
      charts: charts.map((c) => ({ id: c.id, title: c.title, mermaid: c.mermaid })),
    },
    refs: [{ snapshot_id: snap.id }, { artifact_id: art.artifact_id }],
    limitations,
    next_actions: accountLevelOnly
      ? [{ action: `ads_collect(recipe_ids=overview_*, scope.campaign_ids=${JSON.stringify(facts.campaigns.slice(0, 50).map((c) => c.id))})`, reason: 'Get daily figures and conversion actions for these campaigns alone.' }]
      : [],
  });
  ws.jobs.saveIdempotency('ads_overview', input.request_id, digest, response);
  return response;
}
