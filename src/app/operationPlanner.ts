import type { DataMode, Scope } from '../contracts/common.ts';
import type { SnapshotBody } from '../contracts/evidence.ts';
import type { OperationProposal, PlannedOperation } from '../contracts/execution.ts';
import { AppError } from '../contracts/errors.ts';
import { canonicalDigest, sha256Hex } from '../domain/canonical.ts';
import { checkNegativeCollisions, NEGATIVE_MATCHER_VERSION, normalizeNegativeExactText } from '../domain/negativeMatch.ts';
import { normalizeCustomerId } from '../providers/google-ads/normalize.ts';
import type { AppContext } from './context.ts';
import { buildRemoteEffectKey, validateAcceptedConflictAuthority } from './executionAuthority.ts';

function parseCampaignResource(res: string): { customerId: string; campaignId: string } {
  const m = res.match(/^customers\/(\d+)\/campaigns\/(\d+)$/);
  if (!m) {
    throw new AppError({ code: 'INVALID_INPUT', message: `Invalid campaign resource: ${res}`, retryable: false, operation: 'ads_changes' });
  }
  return { customerId: m[1]!, campaignId: m[2]! };
}

function parseCriterionResource(res: string): { customerId: string; campaignId: string; criterionId: string } {
  const m = res.match(/^customers\/(\d+)\/campaignCriteria\/(\d+)~(\d+)$/);
  if (!m) {
    throw new AppError({ code: 'INVALID_INPUT', message: `Invalid criterion resource: ${res}`, retryable: false, operation: 'ads_changes' });
  }
  return { customerId: m[1]!, campaignId: m[2]!, criterionId: m[3]! };
}

export async function buildPlannedOperations(params: {
  ctx: AppContext;
  workspaceId: string;
  scope: Scope;
  snapshotId: string;
  sourceMode: DataMode;
  proposals: OperationProposal[];
}): Promise<{ operations: PlannedOperation[]; beforeStateFingerprint: string }> {
  const ws = params.ctx.requireWorkspace(params.workspaceId);
  const { provider } = params.ctx.resolveGoogleAdsProvider(params.scope.connection_id);
  const campaignIds = Array.from(
    new Set(
      params.proposals.map((p) =>
        p.type === 'campaign_negative_exact_add'
          ? parseCampaignResource(p.campaign_resource).campaignId
          : parseCriterionResource(p.criterion_resource).campaignId
      )
    )
  );
  const freshState = await provider.read_negative_state({ scope: params.scope, campaign_ids: campaignIds });
  const campMap = new Map(freshState.campaigns.map((c) => [c.campaign_id, c]));

  const snapRec = ws.records.getRevision<SnapshotBody>('snapshot', params.snapshotId);
  const kwDs = snapRec?.body.datasets.find((d) => d.recipe_id === 'ad_group_keyword_configuration');
  const stDs = snapRec?.body.datasets.find((d) => d.recipe_id === 'search_terms');
  const kwRows = kwDs?.artifacts.find((a) => a.role === 'normalized')
    ? ws.artifacts.readJsonlRows<Record<string, unknown>>(kwDs.artifacts.find((a) => a.role === 'normalized')!.artifact_id)
    : [];
  const stRows = stDs?.artifacts.find((a) => a.role === 'normalized')
    ? ws.artifacts.readJsonlRows<Record<string, unknown>>(stDs.artifacts.find((a) => a.role === 'normalized')!.artifact_id)
    : [];

  const operations: PlannedOperation[] = [];
  for (let i = 0; i < params.proposals.length; i++) {
    const prop = params.proposals[i]!;
    if (prop.type === 'campaign_negative_exact_add') {
      const { customerId, campaignId } = parseCampaignResource(prop.campaign_resource);
      if (normalizeCustomerId(customerId) !== normalizeCustomerId(params.scope.customer_id)) {
        throw new AppError({ code: 'INVALID_INPUT', message: `Operation campaign customer ${customerId} does not match plan scope ${params.scope.customer_id}.`, retryable: false, operation: 'ads_changes.prepare' });
      }
      const camp = campMap.get(campaignId);
      if (!camp || camp.channel_type !== 'SEARCH') {
        throw new AppError({ code: 'UNSUPPORTED_CAPABILITY', message: `Campaign ${campaignId} is not an eligible SEARCH campaign for exact-negative execution.`, retryable: false, operation: 'ads_changes.prepare' });
      }
      const norm = normalizeNegativeExactText(prop.text);
      const campNegs = freshState.negatives.filter((n) => n.campaign_id === campaignId);
      const col = checkNegativeCollisions({
        campaignId,
        candidateText: prop.text,
        positiveKeywords: kwRows.filter((k) => String(k['campaign.id']) === campaignId && !k['ad_group_criterion.negative']).map((k) => ({ text: String(k['ad_group_criterion.keyword.text'] ?? ''), match_type: String(k['ad_group_criterion.keyword.match_type'] ?? 'BROAD') })),
        convertingQueries: stRows.filter((r) => String(r['campaign.id']) === campaignId).map((r) => ({ search_term: String(r['search_term_view.search_term'] ?? ''), conversions: String(r['metrics.conversions'] ?? '0') })),
        existingNegatives: campNegs.map((n) => ({ text: n.text, match_type: n.match_type, scope_label: 'campaign' })),
      });

      const acceptedMap = new Map((prop.accepted_conflicts ?? []).map((ac) => [ac.conflict_id, ac]));
      for (const ac of prop.accepted_conflicts ?? []) {
        validateAcceptedConflictAuthority(params.ctx, params.scope, ac.conflict_id, ac.authority_ref);
      }
      const unresolved = col.collisions
        .filter((c) => !acceptedMap.has(c.conflict_id))
        .map((c) => ({ conflict_id: c.conflict_id, severity: c.severity, reason: c.reason, examples: c.examples }));

      const remoteEffectKey = buildRemoteEffectKey({
        sourceMode: params.sourceMode,
        customerId,
        campaignId,
        type: prop.type,
        text: prop.text,
      });

      operations.push({
        operation_id: `op_${i + 1}_${sha256Hex(remoteEffectKey).slice(0, 8)}`,
        operation_key: `key_${sha256Hex(`${prop.type}:${prop.campaign_resource}:${norm.normalized}`).slice(0, 16)}`,
        remote_effect_key: remoteEffectKey,
        type: prop.type,
        target: { customer_id: customerId, campaign_id: campaignId, campaign_resource: prop.campaign_resource },
        payload: {
          original_text: prop.text,
          normalized_text: norm.normalized,
          normalization_version: NEGATIVE_MATCHER_VERSION,
          match_type: 'EXACT',
          negative: true,
        },
        before_state: { campaign_status: camp.status, campaign_channel_type: camp.channel_type, existing_exact_match: col.existing_exact_match, redundant_with_existing: col.redundant_with_existing },
        expected_after_state: { negative_exact_present: true, text: prop.text },
        rationale: prop.rationale,
        finding_ref: prop.finding_ref,
        source_refs: [{ snapshot_id: params.snapshotId }, { record_id: prop.finding_ref.id, ...(prop.finding_ref.revision ? { revision: prop.finding_ref.revision } : {}) }],
        accepted_conflicts: prop.accepted_conflicts ?? [],
        unresolved_conflicts: unresolved,
      });
    } else {
      const { customerId, campaignId } = parseCriterionResource(prop.criterion_resource);
      if (normalizeCustomerId(customerId) !== normalizeCustomerId(params.scope.customer_id)) {
        throw new AppError({ code: 'INVALID_INPUT', message: `Criterion customer ${customerId} does not match plan scope ${params.scope.customer_id}.`, retryable: false, operation: 'ads_changes.prepare' });
      }
      const origReceipt = ws.executions.getReceipt(prop.original_receipt_id);
      if (!origReceipt || !origReceipt.created_by_plugin || origReceipt.state !== 'verified_added' || origReceipt.criterion_resource !== prop.criterion_resource) {
        throw new AppError({
          code: 'UNSUPPORTED_CAPABILITY',
          message: `Compensation refused: criterion '${prop.criterion_resource}' has no verified_added plugin-created receipt '${prop.original_receipt_id}'. Core never removes pre-existing or creator-uncertain negatives automatically.`,
          retryable: false,
          operation: 'ads_changes.prepare',
          scope: params.scope,
        });
      }
      const existingNeg = freshState.negatives.find((n) => n.criterion_resource === prop.criterion_resource);
      const remoteEffectKey = buildRemoteEffectKey({
        sourceMode: params.sourceMode,
        customerId,
        campaignId,
        type: prop.type,
        criterionResource: prop.criterion_resource,
      });
      operations.push({
        operation_id: `op_${i + 1}_${sha256Hex(remoteEffectKey).slice(0, 8)}`,
        operation_key: `key_${sha256Hex(`${prop.type}:${prop.criterion_resource}:${prop.original_receipt_id}`).slice(0, 16)}`,
        remote_effect_key: remoteEffectKey,
        type: prop.type,
        target: { customer_id: customerId, campaign_id: campaignId, campaign_resource: `customers/${customerId}/campaigns/${campaignId}`, criterion_resource: prop.criterion_resource },
        payload: { criterion_resource: prop.criterion_resource, original_receipt_id: prop.original_receipt_id },
        before_state: { criterion_present: Boolean(existingNeg), text: existingNeg?.text ?? null },
        expected_after_state: { criterion_present: false },
        rationale: prop.rationale,
        finding_ref: prop.finding_ref,
        source_refs: [{ snapshot_id: params.snapshotId }, { record_id: prop.finding_ref.id }],
        accepted_conflicts: [],
        unresolved_conflicts: [],
      });
    }
  }

  return {
    operations,
    beforeStateFingerprint: canonicalDigest({
      campaigns: freshState.campaigns.map((c) => ({ id: c.campaign_id, channel: c.channel_type, status: c.status })),
      negatives: freshState.negatives.map((n) => ({ c: n.campaign_id, r: n.criterion_resource, t: n.text, m: n.match_type })),
    }),
  };
}
