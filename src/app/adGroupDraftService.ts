import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsResearchInput } from '../contracts/mcpWorkflows.ts';
import { draftAdGroups, GROUPINGS, MANY_KEYWORDS, type Cluster, type Clustering, type DraftGroup, type Grouping } from '../domain/adGroupDraft.ts';
import { readImportText } from '../providers/import/readText.ts';
import type { AppContext } from './context.ts';

/** The answer shows this many keywords per ad group; the file holds all of them. */
const SHOWN_PER_GROUP = 25;
const SHOWN_PER_SMALL = 5;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numberOrNull = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** One saved get_keyword_clusters answer, or why it cannot be used. Some hosts save the answer inside [{ type: 'text', text }]. */
function readClustering(sourcePath: string): Clustering & { research_id: number | null } | string {
  let value: unknown;
  try {
    value = JSON.parse(readImportText(sourcePath).trim());
    if (Array.isArray(value) && value.length === 1) value = value[0];
    if (isObject(value) && value.type === 'text' && typeof value.text === 'string') value = JSON.parse(value.text);
  } catch {
    return 'is not JSON';
  }
  const answer = isObject(value) && isObject(value.keyword_clusters) ? value.keyword_clusters : value;
  if (!isObject(answer) || !Array.isArray(answer.clusters)) return 'holds no clusters';
  if (answer.status !== undefined && answer.status !== 'completed') return `has status '${String(answer.status)}': wait until the clustering is completed`;
  const grouping = GROUPINGS.find((g) => g === answer.grouping);
  if (!grouping) return 'does not say which grouping it is (tight, medium or loose)';
  const clusters: Cluster[] = answer.clusters.filter(isObject).map((c) => {
    const keywords = (Array.isArray(c.keywords) ? c.keywords : []).filter(isObject).flatMap((k) => {
      const keyword = textOrNull(k.keyword);
      return keyword ? [{ keyword, search_volume: numberOrNull(k.search_volume), cpc: numberOrNull(k.cpc), intent: textOrNull(k.intent), fit_band: textOrNull(k.fit_band), brand: textOrNull(k.brand) }] : [];
    });
    return { name: textOrNull(c.name), main_keyword: textOrNull(c.main_keyword) ?? keywords[0]?.keyword ?? '', keywords };
  });
  return { grouping, clusters, research_id: numberOrNull(answer.keyword_research_id) };
}

const shown = (most: number) => <G extends DraftGroup>(g: G): G & { more_keywords?: number } =>
  g.keywords.length > most ? { ...g, keywords: g.keywords.slice(0, most), more_keywords: g.keywords.length - most } : g;

/**
 * ads_research with action 'ad_groups': the clusters keyword research made become a first draft of ad groups.
 * The plugin cannot call the research tool itself, so the assistant saves its answers as files and names them here.
 */
export function draftAdGroupsFromClusters(ctx: AppContext, input: Extract<AdsResearchInput, { action: 'ad_groups' }>): ResultEnvelope<unknown> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const ask = (summary: string, reason: string) =>
    okEnvelope({ workspace_id: ws.workspaceId, request_id: input.request_id, status: 'needs_input', summary, source_modes: ['imported'], data: null, next_actions: [{ action: 'ads_research(action: "ad_groups", source_paths)', reason }] });

  const read = new Map<Grouping, Clustering & { research_id: number | null }>();
  for (const path of input.source_paths) {
    const clustering = readClustering(path);
    if (typeof clustering === 'string') {
      return ask(`No ad groups were drafted: ${basename(path)} ${clustering}.`, 'Save each get_keyword_clusters answer as it is, one file per grouping.');
    }
    if (read.has(clustering.grouping)) return ask(`No ad groups were drafted: two files hold the ${clustering.grouping} grouping.`, 'Name one file per grouping.');
    read.set(clustering.grouping, clustering);
  }
  const researches = new Set([...read.values()].map((c) => c.research_id));
  if (researches.size > 1) return ask('No ad groups were drafted: the files come from different keyword researches.', 'Name the groupings of one research.');

  const draft = draftAdGroups([...read.values()]);
  const researchId = [...researches][0] ?? null;
  const groupId = `adg_${randomUUID().slice(0, 12)}`;
  const file = ws.artifacts.writeArtifact({ subdir: 'artifacts', group_id: groupId, file_name: 'ad-group-draft.json', content: JSON.stringify({ research_id: researchId, ...draft }, null, 2), mime_type: 'application/json', source_mode: 'imported', creator: 'ads_research' });

  const count = (s: string) => draft.small.filter((g) => g.suggestion === s).length;
  const large = draft.ad_groups.filter((g) => g.keyword_count > MANY_KEYWORDS).length;
  const limitations = [
    'This is a count, not a judgment. Whether one ad and one page answer every keyword of an ad group, and which searches come from customers, is yours to judge.',
    `A cluster became an ad group when its keywords have ${draft.enough_monthly_searches} searches a month or more, which is the clicks three ads need in four weeks to be compared. That is the most it could get if every search became a click, so say what share you expect from the account's own figures.`,
    'Keyword research gives one rounded figure to searches that mean the same, so the sum of an ad group counts some demand more than once.',
    ...(draft.wider_groupings.length === 0 && draft.small.length > 0 ? [`Only the ${draft.grouping} grouping was given, so the small clusters come without the ad groups nearest to them. Read the wider groupings too and call again with all of them: reading costs nothing.`] : []),
  ];
  return okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    summary: `Drafted ${draft.ad_groups.length} ad groups from ${draft.keyword_count} keywords in the ${draft.grouping} grouping. ${draft.small.length} smaller clusters are set aside: ${count('join')} can join an ad group nearby, ${count('together')} add up to one with others, ${count('alone')} stand alone.${large > 0 ? ` ${large} ad group(s) have more than ${MANY_KEYWORDS} keywords.` : ''}`,
    source_modes: ['imported'],
    data: { research_id: researchId, ...draft, ad_groups: draft.ad_groups.map(shown(SHOWN_PER_GROUP)), small: draft.small.map(shown(SHOWN_PER_SMALL)), file: file.absolute_path },
    refs: [{ artifact_id: file.artifact_id }],
    limitations,
    next_actions: [{ action: 'Judge the draft by the Search method', reason: 'Split an ad group whose keywords need different ads, decide where each small cluster goes, and leave out what does not come from customers.' }],
  });
}
