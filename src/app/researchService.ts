import { randomUUID } from 'node:crypto';
import type { DataMode } from '../contracts/common.ts';
import type { DatasetManifest } from '../contracts/evidence.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsResearchInput } from '../contracts/mcpWorkflows.ts';
import type { KeywordEvidence, ResearchRequest } from '../contracts/planning.ts';
import { canonicalDigest, sha256Hex } from '../domain/canonical.ts';
import { fetchAllCccCandidates, normalizeCccCandidate, validateCccStartInput } from '../providers/ccc/client.ts';
import { currentVersions } from '../version.ts';
import type { AppContext } from './context.ts';
import { failJobOnThrow } from './jobSupport.ts';
import { keywordSourceFor, otherKeywordSources } from './keywordSources.ts';
import { saveResearchRecord } from './researchRecords.ts';

export async function handleResearch(ctx: AppContext, input: AdsResearchInput): Promise<ResultEnvelope<unknown>> {
  if (input.action !== 'start') {
    return saveResearchRecord(ctx, input);
  }

  const ws = ctx.requireWorkspace(input.workspace_id);
  const digest = canonicalDigest(input);
  const req = input.request;
  if (!keywordSourceFor(ctx, ws, req)) return otherKeywordSources(ws, input.request_id);
  const dedupedSeeds = Array.from(new Set(req.seed_topics.map((s) => s.trim()).filter(Boolean)));
  for (const seed of dedupedSeeds) {
    validateCccStartInput({
      topic: seed,
      country_name: req.country,
      language_code: req.language,
      fit_filter: req.fit_filter,
      minimum_topic_fit: req.minimum_topic_fit,
      knowledge_base_document_id: req.ccc_knowledge_base_document_id,
    });
  }

  const { job, existing } = ws.jobs.createOrGetJob({
    kind: 'research',
    scope: req.scope,
    request_id: input.request_id,
    input_digest: digest,
    owner_instance_id: ctx.instanceId,
    steps_total: dedupedSeeds.length,
    payload: {
      request: req,
      parent_request_id: input.request_id,
      seeds: dedupedSeeds,
      child_runs: {} as Record<string, { child_request_id: string; external_run_id?: number; status: string }>,
    },
  });

  if (existing && (job.state === 'completed' || job.state === 'partial')) {
    return okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: job.state === 'partial' ? 'partial' : 'completed',
      summary: `Reused existing research job ${job.id} (${job.state}); no duplicate upstream paid run created.`,
      data: job.result,
      refs: job.output_refs,
      job: { id: job.id, state: job.state, poll_after_ms: 0 },
    });
  }

  return runResearchJob(ctx, ws.workspaceId, job.id);
}

export async function runResearchJob(ctx: AppContext, workspaceId: string, jobId: string): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(workspaceId);
  return failJobOnThrow(ws, jobId, 'ads_research', () => runResearchJobBody(ctx, workspaceId, jobId));
}

async function runResearchJobBody(ctx: AppContext, workspaceId: string, jobId: string): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(workspaceId);
  const job = ws.jobs.getJob(jobId);
  if (!job) {
    throw new AppError({ code: 'NOT_FOUND', message: `Research job not found: ${jobId}`, retryable: false, operation: 'ads_research.resume' });
  }

  const req = job.payload.request as ResearchRequest;
  const seeds = job.payload.seeds as string[];
  const parentRequestId = String(job.payload.parent_request_id);
  const childRuns = (job.payload.child_runs as Record<string, { child_request_id: string; external_run_id?: number; status: string }>) ?? {};
  ws.jobs.updateJob(jobId, { state: 'running', owner_instance_id: ctx.instanceId, started_at: job.started_at ?? new Date().toISOString() });

  const source = keywordSourceFor(ctx, ws, req);
  if (!source) {
    throw new AppError({ code: 'AUTH_REQUIRED', message: 'This research has no keyword source to continue with. Start it again with ads_research to see where keywords can come from.', retryable: false, operation: 'ads_research.resume' });
  }
  const { provider, source_mode } = source;
  const sourceSet = new Set(req.source_families);
  const allCandidates: KeywordEvidence[] = [];
  const rawPayloads: unknown[] = [];
  const failedSeeds: Array<{ seed: string; error: string }> = [];
  const runSummaries: Array<{ seed: string; external_run_id: number; child_request_id: string; candidate_count: number; reused: boolean }> = [];
  let totalCredits = 0;

  const existingUpstream = req.force_new ? [] : (await provider.list_keyword_research()).keyword_research;

  for (const seed of seeds) {
    const childKey = seed.toLowerCase();
    const childReqId = childRuns[childKey]?.child_request_id
      ?? `${parentRequestId}_${sha256Hex(`${seed}|${req.country}|${req.language}|${req.source_families.join(',')}`).slice(0, 12)}`;

    try {
      let runId = childRuns[childKey]?.external_run_id;
      let reused = false;

      if (runId === undefined && !req.force_new) {
        const match = existingUpstream.find(
          (r) => r.topic.toLowerCase() === seed.toLowerCase() && r.country_name === req.country && r.language_code === req.language && r.status === 'completed'
        );
        if (match) {
          runId = match.id;
          reused = true;
        }
      }

      if (runId === undefined) {
        const started = await provider.start_keyword_research({
          topic: seed,
          country_name: req.country,
          language_code: req.language,
          ...(req.ccc_knowledge_base_document_id ? { knowledge_base_document_id: req.ccc_knowledge_base_document_id } : {}),
          autocomplete: sourceSet.has('autocomplete'),
          questions: sourceSet.has('questions'),
          entities: sourceSet.has('entities'),
          related_searches: sourceSet.has('related_searches'),
          competitor_keywords: sourceSet.has('competitor_keywords'),
          fit_filter: req.fit_filter,
          ...(req.fit_filter && req.minimum_topic_fit !== undefined ? { minimum_topic_fit: req.minimum_topic_fit } : {}),
          request_id: childReqId,
        });
        runId = started.keyword_research.id;
        totalCredits += started.keyword_research.cost_credits ?? 0;
        childRuns[childKey] = { child_request_id: childReqId, external_run_id: runId, status: started.keyword_research.status };
        ws.jobs.updateJob(jobId, { payload: { ...job.payload, child_runs: childRuns } });
      }

      let runState = (await provider.get_keyword_research(runId, 2)).keyword_research;
      let polls = 0;
      while ((runState.status === 'queued' || runState.status === 'running') && polls < 5) {
        polls += 1;
        runState = (await provider.get_keyword_research(runId, 2)).keyword_research;
      }

      if (runState.status !== 'completed') {
        failedSeeds.push({ seed, error: runState.error ?? `Upstream CCC run ${runId} ended in status '${runState.status}'` });
        continue;
      }

      const fetched = await fetchAllCccCandidates(provider, runId);
      rawPayloads.push({ run: runState, candidates: fetched.candidates });
      const rawSeedArt = ws.artifacts.writeJsonlArtifact({
        subdir: 'evidence',
        group_id: jobId,
        file_name: `ccc_run_${runId}_raw.jsonl`,
        rows: fetched.candidates,
        source_mode: source_mode as DataMode,
        creator: 'ads_research',
      });

      const acquiredAt = new Date().toISOString();
      const normalized = fetched.candidates.map((c) =>
        normalizeCccCandidate({ candidate: c, run: runState, acquiredAt, evidenceArtifactId: rawSeedArt.artifact_id })
      );
      allCandidates.push(...normalized);
      childRuns[childKey] = { child_request_id: childReqId, external_run_id: runId, status: 'completed' };
      runSummaries.push({ seed, external_run_id: runId, child_request_id: childReqId, candidate_count: normalized.length, reused });
    } catch (err) {
      failedSeeds.push({ seed, error: err instanceof Error ? err.message : String(err) });
    }
  }

  const datasetId = `ds_res_${randomUUID().slice(0, 10)}`;
  const rawArt = ws.artifacts.writeJsonlArtifact({ subdir: 'evidence', group_id: jobId, file_name: 'research_raw.jsonl', rows: rawPayloads, source_mode, creator: 'ads_research' });
  const normArt = ws.artifacts.writeJsonlArtifact({ subdir: 'evidence', group_id: jobId, file_name: 'research_candidates.jsonl', rows: allCandidates, source_mode, creator: 'ads_research' });

  const now = new Date().toISOString();
  const manifest: DatasetManifest = {
    dataset_id: datasetId,
    snapshot_id: jobId,
    recipe_id: 'ccc_keyword_research',
    recipe_version: '1.0.0',
    query: `ccc:${seeds.join('|')}`,
    query_digest: canonicalDigest({ seeds, country: req.country, language: req.language, sources: req.source_families }),
    resource: 'ccc26:keyword_research',
    parameters: { country: req.country, language: req.language, fit_filter: req.fit_filter, minimum_topic_fit: req.minimum_topic_fit ?? null },
    dimensions: ['candidate_id', 'original_text', 'normalized_text', 'fit_band', 'brand_classification', 'canonical_intent', 'network'],
    metrics: [{ name: 'monthly_search_volume', unit: 'count' }, { name: 'cpc', unit: 'major_currency' }, { name: 'competition', unit: 'index_0_100' }],
    grain_keys: ['candidate_id'],
    date_basis: null,
    acquired_from: job.started_at ?? now,
    acquired_to: now,
    data_through: null,
    cache: { hit: runSummaries.every((r) => r.reused), original_acquired_at: now },
    collector_status: failedSeeds.length > 0 ? (runSummaries.length > 0 ? 'partial' : 'failed') : 'complete',
    pages_fetched: runSummaries.length * 2,
    cursor_exhausted: failedSeeds.length === 0,
    imposed_limit: null,
    rows_returned: allCandidates.length,
    source_visibility: 'complete',
    visibility_reasons: [],
    reconciliation: null,
    artifacts: [
      { artifact_id: rawArt.artifact_id, role: 'raw', encoding: 'utf8-jsonl', digest: rawArt.digest, size_bytes: rawArt.size_bytes },
      { artifact_id: normArt.artifact_id, role: 'normalized', encoding: 'utf8-jsonl', digest: normArt.digest, size_bytes: normArt.size_bytes },
    ],
    digest: normArt.digest,
    source: { provider: 'ccc26', endpoint_or_document: 'keywordResearchOperations', acquired_at: now, source_mode, limitations: ['CCC keyword search volumes include Google Search Partners.'] },
    versions: currentVersions('ccc26'),
  };
  ws.saveDataset(manifest, rawArt.artifact_id, normArt.artifact_id);

  const jobState = failedSeeds.length > 0 ? (runSummaries.length > 0 ? 'partial' : 'failed') : 'completed';
  const resultData = {
    dataset_id: datasetId,
    runs: runSummaries,
    candidate_count: allCandidates.length,
    unclassified_count: allCandidates.filter((c) => c.fit_band === null).length,
    filtered_out_count: allCandidates.filter((c) => c.fit_band === 'filtered_out').length,
    billable_credits_recorded: totalCredits,
    failed_seeds: failedSeeds,
    source_scope: { country: req.country, language: req.language, network: 'google_search_and_partners' },
  };
  const outputRefs = [{ dataset_id: datasetId, artifact_id: normArt.artifact_id }];
  ws.jobs.updateJob(jobId, { state: jobState, completed_at: now, steps_completed: runSummaries.length, output_refs: outputRefs, payload: { ...job.payload, child_runs: childRuns }, result: resultData });

  return okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: parentRequestId,
    status: jobState === 'partial' ? 'partial' : 'completed',
    summary: `Research ${jobState}: collected ${allCandidates.length} candidate(s) across ${runSummaries.length} seed run(s) (${resultData.unclassified_count} unclassified, ${resultData.filtered_out_count} filtered_out retained).`,
    source_modes: [source_mode],
    data: resultData,
    refs: outputRefs,
    limitations: ['CCC keyword search volume metrics include Google Search Partners; sub-country targeting is unavailable in CCC.'],
    job: { id: jobId, state: jobState, poll_after_ms: 0 },
  });
}
