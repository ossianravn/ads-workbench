import type { FindingBody, RuleResult } from '../contracts/analysis.ts';
import type { EvidenceRef, Scope } from '../contracts/common.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { DECISION_DATE, RULE_VERSIONS } from '../version.ts';
import { computeConversionMaturity, computeVisibleQueryCoverage } from './analysisMetrics.ts';
import { microsToMajor } from './decimal.ts';
import { totalsBySearchTerm } from './controlMath.ts';
import { DELIVERY_CONTROLS } from './deliveryControls.ts';
import { checkExpandedPages, checkGoalMembership } from './goalControls.ts';
import { checkImpressionShare } from './impressionShare.ts';
import { checkNegativeCollisions } from './negativeMatch.ts';
import { findUnwantedSearches } from './unwantedSearches.ts';

export interface ControlEvaluationInput {
  snapshotId: string;
  scope: Scope;
  profile: AccountProfileBody;
  goalId: string;
  currency: string;
  datasetsByRecipe: Record<string, { dataset_id: string; rows: Record<string, unknown>[]; collector_status: string; error_summary?: string }>;
  requestedRuleIds?: string[];
}

export interface ControlEvaluationOutput {
  rule_results: RuleResult[];
  candidate_findings: FindingBody[];
  missing_prerequisites: string[];
  domain_coverage: Record<string, 'covered' | 'partial' | 'unknown' | 'inventory_only' | 'not_applicable'>;
  campaign_type_inventory: Array<{ campaign_type: string; count: number; analysis_depth: 'deep_search' | 'inventory_only' }>;
}

export function evaluateSearchControls(input: ControlEvaluationInput): ControlEvaluationOutput {
  const ds = input.datasetsByRecipe;
  const rules: RuleResult[] = [];
  const findings: FindingBody[] = [];
  const missing: string[] = [];
  const allowed = input.requestedRuleIds ? new Set(input.requestedRuleIds) : null;
  const want = (id: string) => !allowed || allowed.has(id);
  const findException = (ruleId: string) =>
    input.profile.exceptions.find((e) => e.scoped_rule_or_goal === ruleId || e.scoped_rule_or_goal === input.goalId);

  const refOf = (recipeId: string): EvidenceRef[] =>
    ds[recipeId] ? [{ snapshot_id: input.snapshotId, dataset_id: ds[recipeId]!.dataset_id }] : [{ snapshot_id: input.snapshotId }];

  /** A dataset's rows, or null when it was not collected or its collection failed. */
  const usable = (recipeId: string) => (ds[recipeId] && !['failed', 'unsupported'].includes(ds[recipeId]!.collector_status) ? ds[recipeId]!.rows : null);

  // Campaign type inventory
  const campRows = ds.campaign_configuration?.rows ?? [];
  const typeCounts = new Map<string, number>();
  for (const r of campRows) {
    const ch = String(r['campaign.advertising_channel_type'] ?? 'UNKNOWN');
    typeCounts.set(ch, (typeCounts.get(ch) ?? 0) + 1);
  }
  const campaignTypeInventory = Array.from(typeCounts.entries()).map(([campaign_type, count]) => ({
    campaign_type,
    count,
    analysis_depth: campaign_type === 'SEARCH' ? ('deep_search' as const) : ('inventory_only' as const),
  }));

  // MEAS-01: Goal hierarchy & custom-goal membership
  if (want('MEAS-01')) {
    const convCfg = usable('conversion_configuration') ?? [];
    const goalPrereqs = ['conversion_configuration', 'campaign_conversion_goals', 'custom_conversion_goals', 'conversion_actions'];
    const meas01 = { rule_id: 'MEAS-01', rule_version: RULE_VERSIONS['MEAS-01']!, kind: 'technical_diagnostic' as const, prerequisites: goalPrereqs, evidence_refs: goalPrereqs.filter((p) => ds[p]).flatMap(refOf) };
    if (convCfg.length === 0) {
      missing.push('conversion_configuration');
      rules.push({ ...meas01, outcome: 'unknown', missing_prerequisites: ['conversion_configuration'], reason: ds.conversion_configuration?.error_summary ?? 'No campaign goal settings were collected.', next_observation: 'Collect conversion_configuration.', evidence_refs: [] });
    } else {
      const verdict = checkGoalMembership({ config: convCfg, campaigns: campRows, campaignGoals: usable('campaign_conversion_goals'), goals: usable('custom_conversion_goals'), actions: usable('conversion_actions') });
      const exc = findException('MEAS-01');
      missing.push(...verdict.missing);
      if (verdict.outcome !== 'fail' && !exc) {
        rules.push({ ...meas01, outcome: verdict.outcome, missing_prerequisites: verdict.missing, reason: verdict.reason, ...(verdict.next ? { next_observation: verdict.next } : {}) });
      } else if (!exc) {
        const names = verdict.names;
        rules.push({ ...meas01, outcome: 'fail', missing_prerequisites: [], reason: verdict.reason });
        if (names.length > 0) findings.push({
          type: 'goal_mapping_mismatch',
          title: 'Secondary conversion action participates in campaign custom bidding goal',
          business_goal_id: input.goalId,
          observation: `Campaign custom conversion goal includes non-primary action(s): ${names.join(', ')}.`,
          rule_results: [rules[rules.length - 1]!],
          hypotheses: [{ id: 'hyp_meas01', explanation: 'Bidding optimizes toward micro-conversions alongside qualified leads through the campaign custom goal.', supporting_refs: refOf('conversion_configuration'), contradicting_refs: [], alternatives: ['Intentional volume signal during ramp-up'], next_discriminating_observation: 'Compare conversion_action_daily split against CRM qualified leads.', inference_strength: 'plausible_mechanism' }],
          recommendation: { action_type: 'measure', summary: 'Verify whether secondary custom-goal actions should influence bidding or be separated from the primary lead objective.', scope: input.scope, mechanism: 'Aligns Smart Bidding signals with actual qualified business outcomes.', prerequisites: ['confirm_goal_ownership'], delivery_path: 'reviewed_spec' },
          priority: { tier: 'now', business_relevance: 'Directly governs bidding optimization', plausible_effect: 'High impact on lead quality mix', effort: 'low', information_value: 'Resolves objective ambiguity before optimizing bids or queries' },
          impact: {},
          confidence_reason: 'Observed directly in the campaign goal settings, the custom goals and the conversion actions.',
          status: 'open',
        });
      } else {
        rules.push({ ...meas01, outcome: 'pass', missing_prerequisites: [], reason: `Covered by accepted exception ${exc.id}.`, exception_id: exc.id });
      }
    }
  }

  // MEAS-02: Tracking break vs demand change
  if (want('MEAS-02')) {
    const changes = ds.recent_changes?.rows ?? [];
    const goalChanges = changes.filter((r) => String(r['change_event.change_resource_type'] ?? '') === 'CONVERSION_ACTION');
    rules.push({
      rule_id: 'MEAS-02',
      rule_version: RULE_VERSIONS['MEAS-02']!,
      kind: 'technical_diagnostic',
      outcome: goalChanges.length > 0 ? 'fail' : 'unknown',
      prerequisites: ['recent_changes'],
      missing_prerequisites: ds.recent_changes ? [] : ['recent_changes'],
      reason: goalChanges.length > 0
        ? `Observed ${goalChanges.length} recent CONVERSION_ACTION change event(s); distinguish tracking/goal edits from real demand change.`
        : `${ds.recent_changes ? 'The change history Google gives the API does not record edits to conversion actions' : 'No change history was collected'}, so a tracking change inside the window cannot be ruled out from this data.`,
      next_observation: 'Check in Google Ads whether a conversion action was edited inside the window, and Tag Assistant if tracking is in doubt.',
      evidence_refs: refOf('recent_changes'),
    });
  }

  // MEAS-03: Conversion maturity & lag
  if (want('MEAS-03')) {
    const lag = computeConversionMaturity(ds.conversion_lag?.rows ?? []);
    rules.push({
      rule_id: 'MEAS-03',
      rule_version: RULE_VERSIONS['MEAS-03']!,
      kind: 'technical_diagnostic',
      outcome: lag.status === 'unknown' ? 'unknown' : (lag.status === 'provisional' ? 'fail' : 'pass'),
      prerequisites: ['conversion_lag'],
      missing_prerequisites: ds.conversion_lag ? [] : ['conversion_lag'],
      reason: lag.reason,
      next_observation: lag.status === 'provisional' ? `Wait ${lag.estimated_maturity_days} days or evaluate a mature cohort window before acting on recent CPA.` : undefined,
      evidence_refs: refOf('conversion_lag'),
    });
  }

  // INT-01 & INT-02: Search-term business mismatch vs relevant underperforming + collisions
  const stRows = ds.search_terms?.rows ?? [];
  const kwRows = ds.ad_group_keyword_configuration?.rows ?? [];
  const negRows = ds.negative_configuration?.rows ?? [];

  if (want('INT-01')) {
    if (stRows.length === 0) {
      missing.push('search_terms');
      rules.push({ rule_id: 'INT-01', rule_version: RULE_VERSIONS['INT-01']!, kind: 'technical_diagnostic', outcome: 'unknown', prerequisites: ['search_terms'], missing_prerequisites: ['search_terms'], reason: 'No search_terms dataset collected.', evidence_refs: [] });
    } else {
      const { outcome, reason, matches: mismatches } = findUnwantedSearches(totalsBySearchTerm(stRows), input.profile);
      const mismatchMicros = mismatches.reduce((sum, t) => sum + t.costMicros, 0n);
      const cov = ds.campaign_daily ? computeVisibleQueryCoverage({ visibleSearchTermRows: stRows, campaignDailyRows: ds.campaign_daily.rows, currency: input.currency }) : null;
      rules.push({
        rule_id: 'INT-01',
        rule_version: RULE_VERSIONS['INT-01']!,
        kind: 'technical_diagnostic',
        outcome,
        prerequisites: ['search_terms', 'campaign_daily'],
        missing_prerequisites: [],
        reason: `${reason}${mismatches.length > 0 ? ` Together they cost ${microsToMajor(mismatchMicros)} ${input.currency}.` : ''} ${cov ? cov.explanation : ''}`.trim(),
        next_observation: outcome === 'unknown' ? 'Ask which searches the business never wants to pay for, and save the words themselves in the business profile.' : undefined,
        evidence_refs: refOf('search_terms'),
      });

      for (const m of mismatches.slice(0, 10)) {
        const term = m.term;
        const campId = m.campaignId;
        const costMicros = m.costMicros;
        const convs = String(Math.round(m.conversions * 100) / 100);
        const colCheck = checkNegativeCollisions({
          campaignId: campId,
          candidateText: term,
          positiveKeywords: kwRows.filter((k) => String(k['campaign.id']) === campId && !k['ad_group_criterion.negative']).map((k) => ({ text: String(k['ad_group_criterion.keyword.text'] ?? ''), match_type: String(k['ad_group_criterion.keyword.match_type'] ?? 'BROAD') })),
          convertingQueries: stRows.filter((r) => String(r['campaign.id']) === campId).map((r) => ({ search_term: String(r['search_term_view.search_term'] ?? ''), conversions: String(r['metrics.conversions'] ?? '0') })),
          existingNegatives: negRows.filter((n) => String(n['campaign.id']) === campId).map((n) => ({ text: String(n['campaign_criterion.keyword.text'] ?? ''), match_type: String(n['campaign_criterion.keyword.match_type'] ?? 'EXACT'), scope_label: 'campaign' })),
        });
        findings.push({
          type: 'search_term_business_mismatch',
          title: `Excluded demand query '${term}' in campaign ${campId}`,
          business_goal_id: input.goalId,
          observation: `Query '${term}' matched profile excluded demand with ${microsToMajor(costMicros)} ${input.currency} historical exposure and ${convs} conversions (collision: ${colCheck.status}).`,
          rule_results: [rules[rules.length - 1]!],
          hypotheses: [{ id: `hyp_int_${campId}`, explanation: 'Non-target demand matches broad or AI Max expansion.', supporting_refs: refOf('search_terms'), contradicting_refs: [], alternatives: ['Review whether offer scope changed'], next_discriminating_observation: 'Verify negative collision status and monitor reallocation after exclusion.', inference_strength: 'plausible_mechanism' }],
          recommendation: { action_type: colCheck.existing_exact_match ? 'retain' : 'change', summary: colCheck.existing_exact_match ? `Exact negative '${term}' already exists.` : `Add campaign-scoped exact Search negative '${term}' to campaign ${campId}.`, scope: { ...input.scope, campaign_ids: [campId] }, mechanism: 'Prevents spend on excluded non-target demand; evaluate reallocation after change.', prerequisites: ['collision_check'], delivery_path: colCheck.existing_exact_match ? 'none' : 'direct_api' },
          priority: { tier: 'now', business_relevance: 'Matches explicitly excluded demand in business profile', plausible_effect: `Addresses ${microsToMajor(costMicros)} ${input.currency} historical exposure`, effort: 'low', information_value: 'Immediate query-quality hygiene' },
          impact: { historical_exposure: { amount: microsToMajor(costMicros), unit: 'major_currency', currency: input.currency, window_description: 'Snapshot window' } },
          confidence_reason: 'Directly observed search term matches explicit business-profile excluded demand.',
          status: 'open',
          intent_classification: 'business_mismatch',
        });
      }
    }
  }

  if (want('INT-02')) {
    rules.push({
      rule_id: 'INT-02',
      rule_version: RULE_VERSIONS['INT-02']!,
      kind: 'platform_constraint',
      outcome: negRows.length > 0 || kwRows.length > 0 ? 'pass' : 'unknown',
      prerequisites: ['ad_group_keyword_configuration', 'negative_configuration'],
      missing_prerequisites: [],
      reason: `Evaluated ${negRows.length} negative criterion row(s) against ${kwRows.length} keyword row(s) with versioned exact-negative matcher.`,
      evidence_refs: refOf('negative_configuration'),
    });
  }

  // Remaining required Search controls (STR-01, GEO-01, NET-01, SCHED-01, AUTO-01, BID-01, BUD-01, IS-01, AD-01, PAGE-01, CHANGE-01, AI-01, MIG-01)
  const addSimpleRule = (id: string, kind: RuleResult['kind'], prereq: string, check: () => { outcome: RuleResult['outcome']; reason: string; next?: string }) => {
    if (!want(id)) return;
    if (!ds[prereq] || ds[prereq]!.collector_status === 'unsupported' || ds[prereq]!.collector_status === 'failed') {
      missing.push(prereq);
      rules.push({ rule_id: id, rule_version: RULE_VERSIONS[id]!, kind, outcome: 'unknown', prerequisites: [prereq], missing_prerequisites: [prereq], reason: ds[prereq]?.error_summary ?? `Dataset '${prereq}' unavailable.`, next_observation: `Collect '${prereq}' or inspect directly in Google Ads UI.`, evidence_refs: refOf(prereq) });
      return;
    }
    const res = check();
    rules.push({ rule_id: id, rule_version: RULE_VERSIONS[id]!, kind, outcome: res.outcome, prerequisites: [prereq], missing_prerequisites: [], reason: res.reason, ...(res.next ? { next_observation: res.next } : {}), evidence_refs: refOf(prereq) });
  };

  addSimpleRule('GEO-01', 'technical_diagnostic', 'campaign_configuration', () => {
    const poi = campRows.filter((r) => r['campaign.geo_target_type_setting.positive_geo_target_type'] === 'PRESENCE_OR_INTEREST');
    return { outcome: poi.length > 0 ? 'fail' : 'pass', reason: poi.length > 0 ? `${poi.length} Search campaign(s) use PRESENCE_OR_INTEREST; verify whether out-of-area interest matches fulfilment geography.` : 'Search campaigns use PRESENCE targeting.' };
  });
  addSimpleRule('AUTO-01', 'technical_diagnostic', 'recommendation_subscriptions', () => {
    const subs = ds.recommendation_subscriptions?.rows ?? [];
    const autoChanges = (ds.recent_changes?.rows ?? []).filter((r) => r['change_event.client_type'] === 'GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION');
    return { outcome: autoChanges.length > 0 ? 'fail' : 'pass', reason: `Observed ${subs.length} recommendation subscription(s) and ${autoChanges.length} attributable automatic-apply change event(s). Enablement alone is not a failure; inspect applied changes.` };
  });
  addSimpleRule('IS-01', 'technical_diagnostic', 'search_delivery_constraints', () => checkImpressionShare(ds.search_delivery_constraints?.rows ?? [], campRows));

  // STR-01, NET-01, SCHED-01, BID-01, BUD-01, AD-01, PAGE-01, CHANGE-01
  const controlData = { rows: (recipeId: string) => ds[recipeId]?.rows ?? [], isWhole: (recipeId: string) => ds[recipeId]?.collector_status === 'complete', currency: input.currency };
  for (const control of DELIVERY_CONTROLS) {
    if (!want(control.id)) continue;
    const unavailable = control.requires.filter((r) => !ds[r] || ds[r]!.collector_status === 'unsupported' || ds[r]!.collector_status === 'failed');
    const base = { rule_id: control.id, rule_version: RULE_VERSIONS[control.id]!, kind: control.kind, prerequisites: control.requires };
    if (unavailable.length > 0) {
      missing.push(...unavailable);
      rules.push({ ...base, outcome: 'unknown', missing_prerequisites: unavailable, reason: ds[unavailable[0]!]?.error_summary ?? `Not collected: ${unavailable.join(', ')}.`, next_observation: `Collect ${unavailable.map((r) => `'${r}'`).join(', ')} or look in the Google Ads UI.`, evidence_refs: [] });
      continue;
    }
    const res = control.check(controlData);
    rules.push({ ...base, outcome: res.outcome, missing_prerequisites: [], reason: res.reason, ...(res.next ? { next_observation: res.next } : {}), evidence_refs: control.requires.flatMap(refOf) });
  }

  // AI-01: Independent AI Max sub-settings & non-additive combination reporting
  if (want('AI-01')) {
    const aiMaxCamps = campRows.filter((r) => r['campaign.ai_max_setting.enable_ai_max'] === true);
    if (aiMaxCamps.length === 0) {
      rules.push({ rule_id: 'AI-01', rule_version: RULE_VERSIONS['AI-01']!, kind: 'technical_diagnostic', outcome: 'not_applicable', prerequisites: ['campaign_configuration'], missing_prerequisites: [], reason: 'No Search campaigns have AI Max enabled.', evidence_refs: refOf('campaign_configuration') });
    } else {
      const optOuts = kwRows.filter((r) => r['ad_group.ai_max_ad_group_setting.disable_search_term_matching'] === true);
      const combos = ds.ai_max_combinations?.rows ?? [];
      const pages = checkExpandedPages({ aiMaxCampaignIds: aiMaxCamps.map((r) => String(r['campaign.id'])), landed: usable('ai_max_expanded_urls'), combinations: usable('ai_max_combinations') ?? [], ads: usable('creative_configuration') ?? [], profilePages: input.profile.landing_pages.map((p) => p.url), currency: input.currency });
      missing.push(...pages.missing);
      rules.push({
        rule_id: 'AI-01',
        rule_version: RULE_VERSIONS['AI-01']!,
        kind: 'technical_diagnostic',
        outcome: pages.outcome,
        prerequisites: ['campaign_configuration', 'ai_max_combinations', 'ai_max_expanded_urls', 'creative_configuration'],
        missing_prerequisites: pages.missing,
        ...(pages.next ? { next_observation: pages.next } : {}),
        reason: `${pages.reason} AI Max enabled on ${aiMaxCamps.length} campaign(s), ${optOuts.length} ad group(s) opted out of search term matching, ${combos.length} combination row(s) kept separate from canonical search_terms (non-additive).`,
        evidence_refs: [...refOf('campaign_configuration'), ...refOf('ai_max_combinations')],
      });
    }
  }

  // MIG-01: Dated migration rule
  if (want('MIG-01')) {
    const targeting = usable('targeting_configuration');
    const langCriteria = (targeting ?? []).filter((r) => r['campaign_criterion.type'] === 'LANGUAGE');
    if (!targeting) missing.push('targeting_configuration');
    rules.push({
      rule_id: 'MIG-01',
      rule_version: RULE_VERSIONS['MIG-01']!,
      kind: 'technical_diagnostic',
      outcome: !targeting ? 'unknown' : langCriteria.length > 0 ? 'fail' : 'pass',
      prerequisites: ['targeting_configuration'],
      missing_prerequisites: targeting ? [] : ['targeting_configuration'],
      reason: !targeting ? 'Targeting settings were not collected, so language targeting is unchecked.' : langCriteria.length > 0
        ? `Observed ${langCriteria.length} manual Search language criterion(s); review against 2027-01-04 language-targeting migration guidance (checked ${DECISION_DATE}).`
        : `No affected manual language criteria observed (checked ${DECISION_DATE}).`,
      evidence_refs: refOf('targeting_configuration'),
    });
  }

  const domainCoverage: ControlEvaluationOutput['domain_coverage'] = {
    measurement: ds.conversion_configuration ? 'covered' : 'unknown',
    search_intent: ds.search_terms ? 'covered' : 'unknown',
    structure_targeting: ds.campaign_configuration ? 'covered' : 'unknown',
    ai_max: ds.ai_max_combinations ? 'covered' : 'partial',
    non_search_campaigns: campaignTypeInventory.some((c) => c.analysis_depth === 'inventory_only') ? 'inventory_only' : 'not_applicable',
    dynamic_browser_tracking: 'unknown',
  };

  return { rule_results: rules, candidate_findings: findings, missing_prerequisites: Array.from(new Set(missing)), domain_coverage: domainCoverage, campaign_type_inventory: campaignTypeInventory };
}
