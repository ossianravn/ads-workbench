import type { Scope } from '../../contracts/common.ts';
import type { NegativeMutationOp, NegativeMutationReceipt, ReadNegativeStateResult } from '../types.ts';
import { googleAdsFetchJson } from './http.ts';
import { normalizeCustomerId } from './normalize.ts';

export async function readLiveNegativeState(params: {
  scope: Scope;
  campaignIds: string[];
  searchPage: (query: string) => Promise<{ normalized_rows: Record<string, unknown>[]; request_id: string | null; observed_at: string }>;
}): Promise<ReadNegativeStateResult> {
  const idList = params.campaignIds.map((id) => normalizeCustomerId(id)).join(', ');
  const campPage = await params.searchPage(
    `SELECT campaign.id, campaign.resource_name, campaign.name, campaign.advertising_channel_type, campaign.status FROM campaign WHERE campaign.id IN (${idList})`
  );
  const critPage = await params.searchPage(
    `SELECT campaign.id, campaign.resource_name, campaign.advertising_channel_type, campaign.status, campaign_criterion.resource_name, campaign_criterion.criterion_id, campaign_criterion.keyword.text, campaign_criterion.keyword.match_type, campaign_criterion.negative, campaign_criterion.status FROM campaign_criterion WHERE campaign.id IN (${idList}) AND campaign_criterion.negative = TRUE AND campaign_criterion.type = 'KEYWORD'`
  );

  return {
    campaigns: campPage.normalized_rows.map((r) => ({
      campaign_id: String(r['campaign.id']),
      campaign_resource: String(r['campaign.resource_name']),
      name: String(r['campaign.name'] ?? ''),
      channel_type: String(r['campaign.advertising_channel_type'] ?? 'UNKNOWN'),
      status: String(r['campaign.status'] ?? 'UNKNOWN'),
    })),
    negatives: critPage.normalized_rows.map((r) => ({
      campaign_id: String(r['campaign.id']),
      campaign_resource: String(r['campaign.resource_name']),
      campaign_channel_type: String(r['campaign.advertising_channel_type'] ?? 'SEARCH'),
      campaign_status: String(r['campaign.status'] ?? 'ENABLED'),
      criterion_resource: String(r['campaign_criterion.resource_name']),
      criterion_id: String(r['campaign_criterion.criterion_id']),
      text: String(r['campaign_criterion.keyword.text'] ?? ''),
      match_type: String(r['campaign_criterion.keyword.match_type'] ?? 'EXACT'),
      negative: Boolean(r['campaign_criterion.negative']),
      status: String(r['campaign_criterion.status'] ?? 'ENABLED'),
    })),
    request_id: critPage.request_id,
    observed_at: critPage.observed_at,
    source_mode: 'live',
  };
}

export async function submitLiveNegativeMutations(params: {
  apiVersion: string;
  accessToken: string;
  scope: Scope;
  loginCustomerId?: string;
  operations: NegativeMutationOp[];
  validateOnly: boolean;
  fetchImpl?: typeof fetch;
}): Promise<NegativeMutationReceipt> {
  const customerId = normalizeCustomerId(params.scope.customer_id);
  const apiOperations = params.operations.map((op) => {
    if (op.type === 'campaign_negative_exact_add') {
      return {
        create: {
          campaign: op.campaign_resource,
          negative: true,
          keyword: { text: op.text, matchType: 'EXACT' },
        },
      };
    }
    return { remove: op.criterion_resource };
  });

  const res = await googleAdsFetchJson<{
    results?: Array<{ resourceName?: string }>;
    partialFailureError?: {
      message?: string;
      details?: Array<{
        errors?: Array<{
          errorCode?: Record<string, string>;
          message?: string;
          location?: { fieldPathElements?: Array<{ index?: number }> };
        }>;
      }>;
    };
  }>({
    apiVersion: params.apiVersion,
    accessToken: params.accessToken,
    method: 'POST',
    path: `customers/${customerId}/campaignCriteria:mutate`,
    loginCustomerId: params.loginCustomerId,
    body: {
      operations: apiOperations,
      partialFailure: true,
      validateOnly: params.validateOnly,
    },
    isWrite: !params.validateOnly,
    scope: params.scope,
    operation: params.validateOnly ? 'google_ads.validate_negative_operations' : 'google_ads.mutate_negative_operations',
    fetchImpl: params.fetchImpl,
  });

  const errorByIndex = new Map<number, { code: string; message: string }>();
  for (const detail of res.data.partialFailureError?.details ?? []) {
    for (const e of detail.errors ?? []) {
      const idx = e.location?.fieldPathElements?.[0]?.index;
      if (typeof idx === 'number') {
        errorByIndex.set(idx, {
          code: Object.values(e.errorCode ?? {})[0] ?? 'MUTATE_ERROR',
          message: e.message ?? 'Operation failed',
        });
      }
    }
  }

  const results = params.operations.map((op, index) => {
    const err = errorByIndex.get(index);
    const resourceName = res.data.results?.[index]?.resourceName ?? null;
    if (err) {
      return { operation_index: index, operation_id: op.operation_id, ok: false, criterion_resource: null, error: err };
    }
    return { operation_index: index, operation_id: op.operation_id, ok: true, criterion_resource: resourceName };
  });

  return {
    validate_only: params.validateOnly,
    request_id: res.request_id,
    observed_at: new Date().toISOString(),
    source_mode: 'live',
    results,
    partial_failure_error: res.data.partialFailureError?.message,
  };
}
