import { randomUUID } from 'node:crypto';
import type { AnalysisResult, FindingBody, FindingStatus } from '../contracts/analysis.ts';
import type { CalculationBody, SnapshotBody } from '../contracts/evidence.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsAnalyzeInput, AdsFindingsInput } from '../contracts/mcpWorkflows.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { evaluateSearchControls } from '../domain/analysisControls.ts';
import { computeConversionMaturity, computeDeliveryTotals, computeVisibleQueryCoverage } from '../domain/analysisMetrics.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { RECIPES } from '../domain/recipes.ts';
import { CORE_VERSION } from '../version.ts';
import type { AppContext } from './context.ts';

const VALID_TRANSITIONS: Record<FindingStatus, FindingStatus[]> = {
  open: ['planned', 'deferred', 'dismissed'],
  planned: ['applied', 'deferred', 'dismissed', 'open'],
  applied: ['evaluating', 'resolved', 'deferred'],
  evaluating: ['resolved', 'open', 'deferred'],
  resolved: ['open'],
  deferred: ['open', 'dismissed'],
  dismissed: ['open'],
};

export async function handleAnalyze(ctx: AppContext, input: AdsAnalyzeInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const digest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_analyze', input.request_id, digest);
  if (cached) return cached;

  const snapRec = ws.records.getRevision<SnapshotBody>('snapshot', input.snapshot_id);
  if (!snapRec) {
    throw new AppError({ code: 'NOT_FOUND', message: `Snapshot not found: ${input.snapshot_id}`, retryable: false, operation: 'ads_analyze' });
  }
  const profRec = ws.records.getRevision<AccountProfileBody>('profile', input.profile_ref.id, input.profile_ref.revision);
  if (!profRec) {
    throw new AppError({ code: 'NOT_FOUND', message: `Profile not found: ${input.profile_ref.id}`, retryable: false, operation: 'ads_analyze' });
  }
  if (profRec.scope) ctx.assertScopeMatchesWorkspace(snapRec.body.scope, profRec.scope);

  const datasetsByRecipe: Record<string, { dataset_id: string; rows: Record<string, unknown>[]; collector_status: string; error_summary?: string }> = {};
  for (const ds of snapRec.body.datasets) {
    const normArt = ds.artifacts.find((a) => a.role === 'normalized');
    const rows = normArt ? ws.artifacts.readJsonlRows<Record<string, unknown>>(normArt.artifact_id) : [];
    datasetsByRecipe[ds.recipe_id] = {
      dataset_id: ds.dataset_id,
      rows,
      collector_status: ds.collector_status,
      error_summary: ds.error_summary,
    };
  }

  const currency = snapRec.body.currency ?? profRec.body.account?.currency ?? 'DKK';
  const savedCalcs: AnalysisResult['calculations'] = [];
  const now = new Date().toISOString();

  const saveCalc = (algorithm: string, inputDatasetIds: string[], outputs: Record<string, unknown>, units: Record<string, string>, summary: string) => {
    const body: CalculationBody = {
      algorithm,
      algorithm_version: '1.0.0',
      input_refs: inputDatasetIds.map((id) => ({ snapshot_id: snapRec.id, dataset_id: id })),
      filters: {},
      grouping: [],
      parameters: { currency, mode: input.mode },
      outputs: outputs as CalculationBody['outputs'],
      units,
      assumptions: [],
      computed_at: now,
    };
    const rec = ws.records.saveRevision({
      kind: 'calculation',
      expected_revision: 0,
      created_by: 'service',
      scope: snapRec.body.scope,
      source_mode: snapRec.source_mode,
      evidence_refs: body.input_refs,
      body,
    });
    savedCalcs.push({ calculation_id: rec.envelope.id, algorithm, summary, outputs, units });
    return rec.envelope.id;
  };

  if (datasetsByRecipe.campaign_daily) {
    const totals = computeDeliveryTotals(datasetsByRecipe.campaign_daily.rows, { currency });
    saveCalc(
      'search_campaign_delivery_totals',
      [datasetsByRecipe.campaign_daily.dataset_id],
      totals as unknown as Record<string, unknown>,
      { spend_major: currency, cpa: currency, avg_cpc: currency, cost_micros: `micros:${currency}` },
      `Search campaign totals: ${totals.spend_major} ${currency} spend, ${totals.clicks} clicks, ${totals.conversions} conversions.`
    );
  }

  if (datasetsByRecipe.search_terms && datasetsByRecipe.campaign_daily) {
    const cov = computeVisibleQueryCoverage({
      visibleSearchTermRows: datasetsByRecipe.search_terms.rows,
      campaignDailyRows: datasetsByRecipe.campaign_daily.rows,
      currency,
    });
    saveCalc(
      'visible_query_coverage',
      [datasetsByRecipe.search_terms.dataset_id, datasetsByRecipe.campaign_daily.dataset_id],
      cov as unknown as Record<string, unknown>,
      { visible_spend_major: currency, residual_spend_major: currency, visible_share: 'ratio' },
      cov.explanation
    );
  }

  if (datasetsByRecipe.conversion_lag) {
    const lag = computeConversionMaturity(datasetsByRecipe.conversion_lag.rows);
    saveCalc(
      'conversion_lag_maturity',
      [datasetsByRecipe.conversion_lag.dataset_id],
      lag as unknown as Record<string, unknown>,
      { long_lag_share: 'ratio', total_conversions: 'count' },
      lag.reason
    );
  }

  // Keep AI Max combinations strictly separate from canonical search_terms (ANA-13)
  if (datasetsByRecipe.ai_max_combinations) {
    const aiTotals = computeDeliveryTotals(datasetsByRecipe.ai_max_combinations.rows, { currency });
    saveCalc(
      'ai_max_combinations_separate_totals',
      [datasetsByRecipe.ai_max_combinations.dataset_id],
      { ...aiTotals, non_additive_warning: 'Overlaps canonical search_terms; never add to search_terms totals.' },
      { spend_major: currency, conversions: 'count' },
      `AI Max combination view totals (separate grain): ${aiTotals.spend_major} ${currency}.`
    );
  }

  const modeRulesMap: Record<AdsAnalyzeInput['mode'], string[] | undefined> = {
    audit: undefined,
    diagnose: ['MEAS-01', 'MEAS-02', 'MEAS-03', 'INT-01', 'BID-01', 'BUD-01', 'IS-01', 'CHANGE-01', 'AUTO-01'],
    intent: ['INT-01', 'INT-02', 'AI-01'],
    tracking: ['MEAS-01', 'MEAS-02', 'MEAS-03', 'CHANGE-01'],
    ai_max: ['AI-01', 'INT-01', 'INT-02', 'MIG-01'],
  };

  const controlOut = evaluateSearchControls({
    snapshotId: snapRec.id,
    scope: snapRec.body.scope,
    profile: profRec.body,
    goalId: input.goal_id,
    currency,
    datasetsByRecipe,
    requestedRuleIds: input.rule_ids ?? modeRulesMap[input.mode],
  });

  const result: AnalysisResult = {
    analysis_id: `ana_${randomUUID().slice(0, 12)}`,
    analysis_version: CORE_VERSION,
    mode: input.mode,
    snapshot_id: snapRec.id,
    ...(input.comparison_snapshot_id ? { comparison_snapshot_id: input.comparison_snapshot_id } : {}),
    profile_ref: { id: profRec.id, revision: profRec.revision },
    goal_id: input.goal_id,
    question: input.question,
    calculations: savedCalcs,
    rule_results: controlOut.rule_results,
    candidate_findings: controlOut.candidate_findings,
    missing_prerequisites: controlOut.missing_prerequisites,
    domain_coverage: controlOut.domain_coverage,
    suggested_next_evidence: controlOut.missing_prerequisites.map((m) => `Collect '${m}' recipe to resolve unknown check.`),
    campaign_type_inventory: controlOut.campaign_type_inventory,
  };

  const tally = (['fail', 'pass', 'unknown', 'not_applicable'] as const)
    .map((outcome) => ({ outcome, n: result.rule_results.filter((r) => r.outcome === outcome).length }))
    .filter((t) => t.n > 0)
    .map((t) => `${t.n} ${t.outcome}`)
    .join(', ');
  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    status: controlOut.missing_prerequisites.length > 0 ? 'partial' : 'completed',
    summary: `Analysis (${input.mode}) evaluated ${result.rule_results.length} control(s) (${tally}), produced ${result.calculations.length} calculation(s) and ${result.candidate_findings.length} candidate finding(s).`,
    source_modes: [snapRec.source_mode],
    data: result,
    refs: [
      { snapshot_id: snapRec.id },
      ...savedCalcs.map((c) => ({ calculation_id: c.calculation_id })),
    ],
    limitations: [
      // Name the checks that read a cut-short answer. One that no check read (AI Max data without an AI Max campaign) limits nothing.
      ...snapRec.body.datasets.filter((d) => d.collector_status === 'partial').flatMap((d) => {
        const readBy = controlOut.rule_results.filter((r) => r.outcome !== 'not_applicable' && r.prerequisites.includes(d.recipe_id)).map((r) => r.rule_id);
        if (readBy.length === 0 && RECIPES[d.recipe_id]?.category === 'ai_max') return [];
        return [`'${d.recipe_id}' is incomplete, so ${readBy.length > 0 ? readBy.join(', ') : 'the checks that read it'} ran on part of the data.`];
      }),
      ...controlOut.campaign_type_inventory
        .filter((c) => c.analysis_depth === 'inventory_only')
        .map((c) => `${c.campaign_type} (${c.count} campaign(s)) has inventory-only coverage in core v0.1.`),
    ],
  });
  ws.jobs.saveIdempotency('ads_analyze', input.request_id, digest, resp);
  return resp;
}

export async function handleFindings(ctx: AppContext, input: AdsFindingsInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const digest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>(`ads_findings.${input.action}`, input.request_id, digest);
  if (cached) return cached;

  if (input.action === 'save') {
    if (input.finding.evidence_refs.length === 0) {
      throw new AppError({
        code: 'INVALID_INPUT',
        message: 'Findings must include at least one evidence_ref linking to a snapshot, dataset, calculation, or artifact.',
        retryable: false,
        operation: 'ads_findings.save',
      });
    }
    const saved = ws.records.saveRevision({
      kind: 'finding',
      id: input.finding.id,
      expected_revision: input.finding.expected_revision,
      created_by: 'host',
      scope: input.finding.scope,
      source_mode: input.finding.source_mode,
      evidence_refs: input.finding.evidence_refs,
      body: input.finding.body,
      status: input.finding.body.status,
    });
    const resp = okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      summary: `Saved finding ${saved.envelope.id} rev ${saved.envelope.revision} (${saved.envelope.body.status}).`,
      source_modes: [saved.envelope.source_mode],
      data: { id: saved.envelope.id, revision: saved.envelope.revision, finding: saved.envelope },
      refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
    });
    ws.jobs.saveIdempotency('ads_findings.save', input.request_id, digest, resp);
    return resp;
  }

  const current = ws.records.getRevision<FindingBody>('finding', input.finding_ref.id);
  if (!current) {
    throw new AppError({ code: 'NOT_FOUND', message: `Finding not found: ${input.finding_ref.id}`, retryable: false, operation: 'ads_findings.transition' });
  }
  const allowed = VALID_TRANSITIONS[current.body.status] ?? [];
  if (!allowed.includes(input.status)) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Invalid finding transition: ${current.body.status} -> ${input.status}. Allowed: ${allowed.join(', ')}`,
      retryable: false,
      operation: 'ads_findings.transition',
    });
  }
  if (input.status === 'applied' && (!input.evidence_refs || input.evidence_refs.length === 0)) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: 'Transitioning a finding to applied requires linked execution or delivery evidence_refs.',
      retryable: false,
      operation: 'ads_findings.transition',
    });
  }

  const updatedBody: FindingBody = {
    ...current.body,
    status: input.status,
    revisit: input.revisit ?? { ...current.body.revisit, user_reason: input.reason },
  };
  const saved = ws.records.saveRevision({
    kind: 'finding',
    id: current.id,
    expected_revision: input.expected_revision,
    created_by: 'host',
    scope: current.scope,
    source_mode: current.source_mode,
    evidence_refs: [...current.evidence_refs, ...(input.evidence_refs ?? [])],
    body: updatedBody,
    status: input.status,
  });

  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    summary: `Transitioned finding ${saved.envelope.id} to '${input.status}' (rev ${saved.envelope.revision}).`,
    source_modes: [saved.envelope.source_mode],
    data: { id: saved.envelope.id, revision: saved.envelope.revision, status: input.status, finding: saved.envelope },
    refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }],
  });
  ws.jobs.saveIdempotency('ads_findings.transition', input.request_id, digest, resp);
  return resp;
}
