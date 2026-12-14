import type { Scope } from '../../contracts/common.ts';
import { AppError } from '../../contracts/errors.ts';
import { GOOGLE_ADS_API_VERSION } from '../../version.ts';
import { normalizeCustomerId, normalizeGoogleAdsRow } from '../google-ads/normalize.ts';
import type {
  AccessibleCustomersResult,
  DiscoverAccountsResult,
  FieldMetadataResult,
  FreshnessMode,
  GoogleAdsProvider,
  NegativeCriterionState,
  NegativeMutationItemResult,
  NegativeMutationOp,
  NegativeMutationReceipt,
  ProbeConnectionResult,
  ReadNegativeStateResult,
  SearchPageResult,
} from '../types.ts';
import {
  SYNTHETIC_CAMPAIGN_AIMAX_ID,
  SYNTHETIC_CAMPAIGN_PMAX_ID,
  SYNTHETIC_CAMPAIGN_SEARCH_ID,
  SYNTHETIC_CUSTOMER_ID,
  SYNTHETIC_DENIED_CUSTOMER_ID,
  SYNTHETIC_MANAGER_ID,
} from './configFixtures.ts';
import { buildSyntheticDatasets, type SyntheticDatasetSet } from './metricFixtures.ts';
import { routeSyntheticQuery } from './queryRouter.ts';

export interface SyntheticFaultConfig {
  failSearchPageOnceAtToken?: string;
  timeoutAfterRemoteSuccessForTerms?: Set<string>;
  partialFailForTerms?: Set<string>;
  unsupportedRecommendationSubscription?: boolean;
}

export class SyntheticGoogleAdsProvider implements GoogleAdsProvider {
  readonly mode = 'synthetic' as const;
  readonly apiVersion = GOOGLE_ADS_API_VERSION;
  private datasets: SyntheticDatasetSet;
  private negatives = new Map<string, NegativeCriterionState>();
  private nextCriterionId = 90001;
  private failedTokensOnce = new Set<string>();
  readonly faults: SyntheticFaultConfig;
  mutateCallCount = 0;

  constructor(opts: { largeSearchTermCount?: number; faults?: SyntheticFaultConfig } = {}) {
    this.datasets = buildSyntheticDatasets({ largeSearchTermCount: opts.largeSearchTermCount });
    this.faults = opts.faults ?? {};
    for (const row of this.datasets.negatives) {
      const camp = row.campaign as Record<string, unknown>;
      const crit = row.campaignCriterion as Record<string, unknown>;
      const kw = crit.keyword as Record<string, unknown>;
      const resName = String(crit.resourceName);
      this.negatives.set(resName, {
        campaign_id: String(camp.id),
        campaign_resource: String(camp.resourceName),
        campaign_channel_type: String(camp.advertisingChannelType),
        campaign_status: String(camp.status),
        criterion_resource: resName,
        criterion_id: String(crit.criterionId),
        text: String(kw.text),
        match_type: String(kw.matchType),
        negative: Boolean(crit.negative),
        status: String(crit.status),
      });
    }
  }

  addPreExistingNegative(campaignId: string, text: string, matchType = 'EXACT'): NegativeCriterionState {
    const id = String(this.nextCriterionId++);
    const campaignResource = `customers/${SYNTHETIC_CUSTOMER_ID}/campaigns/${campaignId}`;
    const criterionResource = `customers/${SYNTHETIC_CUSTOMER_ID}/campaignCriteria/${campaignId}~${id}`;
    const state: NegativeCriterionState = {
      campaign_id: campaignId,
      campaign_resource: campaignResource,
      campaign_channel_type: 'SEARCH',
      campaign_status: 'ENABLED',
      criterion_resource: criterionResource,
      criterion_id: id,
      text,
      match_type: matchType,
      negative: true,
      status: 'ENABLED',
    };
    this.negatives.set(criterionResource, state);
    return state;
  }

  async probe_connection(connectionId: string): Promise<ProbeConnectionResult> {
    return {
      connection_id: connectionId,
      provider: 'synthetic',
      source_mode: 'synthetic',
      api_version: this.apiVersion,
      ok: true,
      cloud_project_id: 'synthetic-demo-project',
      credential_present: true,
      oauth_valid: true,
      configured_access_level: 'synthetic_demo',
      reason: 'Deterministic synthetic provider is ready. Synthetic mode never establishes live Google Ads capability.',
    };
  }

  async list_accessible_customers(): Promise<AccessibleCustomersResult> {
    return {
      resource_names: [`customers/${SYNTHETIC_MANAGER_ID}`, `customers/${SYNTHETIC_CUSTOMER_ID}`],
      customer_ids: [SYNTHETIC_MANAGER_ID, SYNTHETIC_CUSTOMER_ID],
      request_id: 'syn_req_list_customers',
      source_mode: 'synthetic',
      observed_at: new Date().toISOString(),
    };
  }

  async discover_accounts(_connectionId: string, rootCustomerIds?: string[]): Promise<DiscoverAccountsResult> {
    const roots = rootCustomerIds && rootCustomerIds.length > 0 ? rootCustomerIds : [SYNTHETIC_MANAGER_ID];
    const perRootErrors: DiscoverAccountsResult['per_root_errors'] = [];
    const accounts: DiscoverAccountsResult['accounts'] = [];
    for (const root of roots) {
      if (normalizeCustomerId(root) === SYNTHETIC_DENIED_CUSTOMER_ID) {
        perRootErrors.push({
          root_customer_id: SYNTHETIC_DENIED_CUSTOMER_ID,
          error: { code: 'ACCESS_DENIED', message: `Synthetic child account ${SYNTHETIC_DENIED_CUSTOMER_ID} is access denied`, retryable: false, operation: 'synthetic.discover_accounts' },
        });
        continue;
      }
      accounts.push(
        { customer_id: SYNTHETIC_MANAGER_ID, login_customer_id: null, name: 'Nordic Demo MCC (Synthetic)', timezone: 'Europe/Copenhagen', currency: 'DKK', manager: true, manager_path: [SYNTHETIC_MANAGER_ID], account_type: 'MANAGER', capability_state: 'available' },
        { customer_id: SYNTHETIC_CUSTOMER_ID, login_customer_id: SYNTHETIC_MANAGER_ID, name: 'Nordic Skat & Revision ApS (Synthetic)', timezone: 'Europe/Copenhagen', currency: 'DKK', manager: false, manager_path: [SYNTHETIC_MANAGER_ID, SYNTHETIC_CUSTOMER_ID], account_type: 'ADVERTISER', capability_state: 'available' }
      );
    }
    return { accounts, per_root_errors: perRootErrors, source_mode: 'synthetic', observed_at: new Date().toISOString() };
  }

  async get_field_metadata(apiVersion: string, names: string[]): Promise<FieldMetadataResult> {
    return {
      api_version: apiVersion,
      acquired_at: new Date().toISOString(),
      source_mode: 'synthetic',
      fields: names.map((name) => ({
        name,
        category: name.startsWith('metrics.') ? 'METRIC' : name.startsWith('segments.') ? 'SEGMENT' : 'ATTRIBUTE',
        data_type: name.endsWith('_micros') ? 'INT64' : 'STRING',
        is_repeated: name.includes('headlines') || name.includes('descriptions'),
        selectable: true,
        filterable: true,
        sortable: true,
        selectable_with: [],
        metrics: [],
        segments: ['segments.date'],
      })),
    };
  }

  async search_page(params: { scope: Scope; query: string; page_token?: string; freshness: FreshnessMode }): Promise<SearchPageResult> {
    const cid = normalizeCustomerId(params.scope.customer_id);
    if (cid === SYNTHETIC_DENIED_CUSTOMER_ID) {
      throw new AppError({ code: 'ACCESS_DENIED', message: `Access denied for synthetic customer ${cid}`, retryable: false, operation: 'synthetic.search_page', scope: params.scope });
    }
    if (params.query.includes('ai_max_search_term_ad_combination_view') && /segments\.(device|ad_network_type|hour)/i.test(params.query)) {
      throw new AppError({ code: 'UNSUPPORTED_CAPABILITY', message: 'ai_max_search_term_ad_combination_view only supports direct segmentation by segments.date', retryable: false, operation: 'synthetic.search_page', scope: params.scope, provider_code: 'PROHIBITED_SEGMENT_WITH_METRIC_IN_SELECT_OR_WHERE_CLAUSE' });
    }
    if (params.query.includes('FROM recommendation_subscription') && this.faults.unsupportedRecommendationSubscription) {
      throw new AppError({ code: 'UNSUPPORTED_CAPABILITY', message: 'recommendation_subscription read unavailable for this account scope', retryable: false, operation: 'synthetic.search_page', scope: params.scope, provider_code: 'RESOURCE_NOT_SUPPORTED' });
    }
    if (this.faults.failSearchPageOnceAtToken && params.page_token === this.faults.failSearchPageOnceAtToken && !this.failedTokensOnce.has(params.page_token)) {
      this.failedTokensOnce.add(params.page_token);
      throw new AppError({ code: 'TRANSIENT_PROVIDER_ERROR', message: `Simulated transient failure at cursor ${params.page_token}`, retryable: true, operation: 'synthetic.search_page', scope: params.scope });
    }

    const rows = routeSyntheticQuery(params.query, this.datasets, this.negatives);
    const pageSize = 10_000;
    const offset = params.page_token ? Number(params.page_token.replace(/^offset:/, '')) : 0;
    const slice = rows.slice(offset, offset + pageSize);
    const nextToken = offset + slice.length < rows.length ? `offset:${offset + slice.length}` : null;
    const now = new Date().toISOString();

    return {
      raw_rows: slice,
      normalized_rows: slice.map(normalizeGoogleAdsRow),
      next_page_token: nextToken,
      field_mask: null,
      request_id: `syn_req_${offset}_${slice.length}`,
      observed_at: now,
      api_version: this.apiVersion,
      source_mode: 'synthetic',
      cache_hit: false,
      original_acquired_at: now,
    };
  }

  async read_negative_state(params: { scope: Scope; campaign_ids: string[] }): Promise<ReadNegativeStateResult> {
    const allowed = new Set(params.campaign_ids);
    const campaigns = [
      { campaign_id: SYNTHETIC_CAMPAIGN_SEARCH_ID, campaign_resource: `customers/${SYNTHETIC_CUSTOMER_ID}/campaigns/${SYNTHETIC_CAMPAIGN_SEARCH_ID}`, name: 'DK - Search - Erhvervsrådgivning', channel_type: 'SEARCH', status: 'ENABLED' },
      { campaign_id: SYNTHETIC_CAMPAIGN_AIMAX_ID, campaign_resource: `customers/${SYNTHETIC_CUSTOMER_ID}/campaigns/${SYNTHETIC_CAMPAIGN_AIMAX_ID}`, name: 'DK - Search - AI Max Skat', channel_type: 'SEARCH', status: 'ENABLED' },
      { campaign_id: SYNTHETIC_CAMPAIGN_PMAX_ID, campaign_resource: `customers/${SYNTHETIC_CUSTOMER_ID}/campaigns/${SYNTHETIC_CAMPAIGN_PMAX_ID}`, name: 'DK - PMax - Brand & Generisk', channel_type: 'PERFORMANCE_MAX', status: 'ENABLED' },
    ].filter((c) => allowed.size === 0 || allowed.has(c.campaign_id));

    return {
      campaigns,
      negatives: Array.from(this.negatives.values()).filter((n) => allowed.size === 0 || allowed.has(n.campaign_id)),
      request_id: 'syn_read_neg_state',
      observed_at: new Date().toISOString(),
      source_mode: 'synthetic',
    };
  }

  async validate_negative_operations(params: { scope: Scope; operations: NegativeMutationOp[] }): Promise<NegativeMutationReceipt> {
    const results: NegativeMutationItemResult[] = params.operations.map((op, idx) => {
      if (op.type === 'campaign_negative_exact_add') {
        if (!op.text || op.text.trim().length === 0 || op.text.length > 80) {
          return { operation_index: idx, operation_id: op.operation_id, ok: false, criterion_resource: null, error: { code: 'INVALID_KEYWORD_TEXT', message: 'Keyword text must be 1..80 characters' } };
        }
        if (this.faults.partialFailForTerms?.has(op.text)) {
          return { operation_index: idx, operation_id: op.operation_id, ok: false, criterion_resource: null, error: { code: 'POLICY_VIOLATION', message: `Synthetic partial failure on '${op.text}'` } };
        }
        return { operation_index: idx, operation_id: op.operation_id, ok: true, criterion_resource: null };
      }
      if (!op.criterion_resource || !this.negatives.has(op.criterion_resource)) {
        return { operation_index: idx, operation_id: op.operation_id, ok: false, criterion_resource: null, error: { code: 'CRITERION_NOT_FOUND', message: `Criterion not found: ${op.criterion_resource}` } };
      }
      return { operation_index: idx, operation_id: op.operation_id, ok: true, criterion_resource: op.criterion_resource };
    });
    return { validate_only: true, request_id: 'syn_validate_req', observed_at: new Date().toISOString(), source_mode: 'synthetic', results };
  }

  async mutate_negative_operations(params: { scope: Scope; operations: NegativeMutationOp[]; attempt_id: string }): Promise<NegativeMutationReceipt> {
    this.mutateCallCount += 1;
    let shouldSimulateTimeout = false;
    const results: NegativeMutationItemResult[] = [];

    for (let idx = 0; idx < params.operations.length; idx++) {
      const op = params.operations[idx]!;
      if (op.type === 'campaign_negative_exact_add') {
        const text = op.text ?? '';
        if (this.faults.partialFailForTerms?.has(text)) {
          results.push({ operation_index: idx, operation_id: op.operation_id, ok: false, criterion_resource: null, error: { code: 'POLICY_VIOLATION', message: `Synthetic partial failure on '${text}'` } });
          continue;
        }
        const campaignId = op.campaign_resource.split('/').pop()!;
        const dup = Array.from(this.negatives.values()).find((n) => n.campaign_id === campaignId && n.match_type === 'EXACT' && n.text.toLowerCase() === text.toLowerCase());
        if (dup) {
          results.push({ operation_index: idx, operation_id: op.operation_id, ok: false, criterion_resource: null, error: { code: 'DUPLICATE_CRITERION', message: `Criterion already exists: ${dup.criterion_resource}` } });
          continue;
        }
        const created = this.addPreExistingNegative(campaignId, text, 'EXACT');
        if (this.faults.timeoutAfterRemoteSuccessForTerms?.has(text)) shouldSimulateTimeout = true;
        results.push({ operation_index: idx, operation_id: op.operation_id, ok: true, criterion_resource: created.criterion_resource });
      } else {
        const resName = op.criterion_resource ?? '';
        if (!this.negatives.has(resName)) {
          results.push({ operation_index: idx, operation_id: op.operation_id, ok: false, criterion_resource: null, error: { code: 'CRITERION_NOT_FOUND', message: `Criterion not found: ${resName}` } });
          continue;
        }
        this.negatives.delete(resName);
        results.push({ operation_index: idx, operation_id: op.operation_id, ok: true, criterion_resource: resName });
      }
    }

    if (shouldSimulateTimeout) {
      throw new AppError({
        code: 'UNKNOWN_WRITE_OUTCOME',
        message: 'Simulated network timeout AFTER remote negative creation succeeded. Reconcile before retrying.',
        retryable: false,
        operation: 'synthetic.mutate_negative_operations',
        scope: params.scope,
      });
    }

    return { validate_only: false, request_id: `syn_mut_${params.attempt_id}`, observed_at: new Date().toISOString(), source_mode: 'synthetic', results };
  }
}
