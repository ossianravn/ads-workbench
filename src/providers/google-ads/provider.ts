import type { Scope } from '../../contracts/common.ts';
import { AppError } from '../../contracts/errors.ts';
import { canonicalDigest } from '../../domain/canonical.ts';
import type { PluginDataStore } from '../../store/dataDir.ts';
import { GOOGLE_ADS_API_VERSION } from '../../version.ts';
import type { LocalCredentialStore } from '../credentials.ts';
import type {
  AccessibleCustomersResult,
  DiscoverAccountsResult,
  FieldMetadataResult,
  FreshnessMode,
  GoogleAdsProvider,
  NegativeMutationOp,
  NegativeMutationReceipt,
  ProbeConnectionResult,
  ReadNegativeStateResult,
  SearchPageResult,
} from '../types.ts';
import { discoverLiveAccounts, listLiveAccessibleCustomers, probeLiveConnection } from './discovery.ts';
import { googleAdsFetchJson } from './http.ts';
import { readLiveNegativeState, submitLiveNegativeMutations } from './mutations.ts';
import { normalizeCustomerId, normalizeGoogleAdsRow } from './normalize.ts';

export class LiveGoogleAdsProvider implements GoogleAdsProvider {
  readonly mode = 'live' as const;
  readonly apiVersion: string;
  private readonly dataStore: PluginDataStore;
  private readonly credentials: LocalCredentialStore;
  private readonly fetchImpl?: typeof fetch;

  constructor(opts: {
    dataStore: PluginDataStore;
    credentials: LocalCredentialStore;
    apiVersion?: string;
    fetchImpl?: typeof fetch;
  }) {
    this.dataStore = opts.dataStore;
    this.credentials = opts.credentials;
    this.apiVersion = opts.apiVersion ?? GOOGLE_ADS_API_VERSION;
    this.fetchImpl = opts.fetchImpl;
  }

  private requireDescriptor(connectionId: string) {
    const desc = this.dataStore.getConnection(connectionId);
    if (!desc || desc.provider !== 'google_ads') {
      throw new AppError({
        code: 'AUTH_REQUIRED',
        message: `Google Ads connection '${connectionId}' is not configured.`,
        retryable: false,
        operation: 'google_ads.connection',
      });
    }
    return desc;
  }

  async probe_connection(connectionId: string): Promise<ProbeConnectionResult> {
    return probeLiveConnection({
      connectionId,
      apiVersion: this.apiVersion,
      dataStore: this.dataStore,
      credentials: this.credentials,
      listAccessible: () => this.list_accessible_customers(connectionId),
    });
  }

  async list_accessible_customers(connectionId: string): Promise<AccessibleCustomersResult> {
    const desc = this.requireDescriptor(connectionId);
    const accessToken = await this.credentials.getAccessToken(connectionId, desc.credential_ref);
    return listLiveAccessibleCustomers({ apiVersion: desc.api_version, accessToken, fetchImpl: this.fetchImpl });
  }

  async discover_accounts(connectionId: string, rootCustomerIds?: string[]): Promise<DiscoverAccountsResult> {
    this.requireDescriptor(connectionId);
    const roots = rootCustomerIds && rootCustomerIds.length > 0
      ? rootCustomerIds.map(normalizeCustomerId)
      : (await this.list_accessible_customers(connectionId)).customer_ids;
    return discoverLiveAccounts({
      connectionId,
      roots,
      searchPage: (rootId, query) =>
        this.search_page({
          scope: { connection_id: connectionId, customer_id: rootId, login_customer_id: rootId },
          query,
          freshness: 'bypass_cache',
        }),
    });
  }

  async get_field_metadata(apiVersion: string, names: string[]): Promise<FieldMetadataResult> {
    const cached = this.dataStore.readFieldMetadataCache(apiVersion);
    const now = new Date().toISOString();
    return {
      api_version: apiVersion,
      acquired_at: cached?.acquired_at ?? now,
      source_mode: 'live',
      fields: names.map((name) => {
        const hit = cached?.fields[name];
        return {
          name,
          category: String(hit?.category ?? 'ATTRIBUTE'),
          data_type: String(hit?.dataType ?? 'STRING'),
          is_repeated: Boolean(hit?.isRepeated ?? false),
          selectable: Boolean(hit?.selectable ?? true),
          filterable: Boolean(hit?.filterable ?? true),
          sortable: Boolean(hit?.sortable ?? true),
          selectable_with: Array.isArray(hit?.selectableWith) ? (hit.selectableWith as string[]) : [],
          metrics: Array.isArray(hit?.metrics) ? (hit.metrics as string[]) : [],
          segments: Array.isArray(hit?.segments) ? (hit.segments as string[]) : [],
        };
      }),
    };
  }

  async search_page(params: {
    scope: Scope;
    query: string;
    page_token?: string;
    freshness: FreshnessMode;
  }): Promise<SearchPageResult> {
    const desc = this.requireDescriptor(params.scope.connection_id);
    const customerId = normalizeCustomerId(params.scope.customer_id);
    const loginId = params.scope.login_customer_id
      ? normalizeCustomerId(params.scope.login_customer_id)
      : (desc.default_login_customer_id ?? undefined);

    const cacheKey = canonicalDigest({
      c: params.scope.connection_id,
      cust: customerId,
      login: loginId ?? null,
      v: desc.api_version,
      q: params.query,
      pt: params.page_token ?? null,
    }).replace('sha256:', '');

    if (params.freshness === 'reuse_if_suitable' && !params.page_token) {
      const hit = this.dataStore.readQueryCache(cacheKey);
      if (hit) {
        const rawRows = hit.rows as Record<string, unknown>[];
        return {
          raw_rows: rawRows,
          normalized_rows: rawRows.map(normalizeGoogleAdsRow),
          next_page_token: null,
          field_mask: null,
          request_id: null,
          observed_at: new Date().toISOString(),
          api_version: hit.api_version,
          source_mode: 'live',
          cache_hit: true,
          original_acquired_at: hit.acquired_at,
        };
      }
    }

    const token = await this.credentials.getAccessToken(params.scope.connection_id, desc.credential_ref);
    const res = await googleAdsFetchJson<{ results?: Record<string, unknown>[]; nextPageToken?: string; fieldMask?: string }>({
      apiVersion: desc.api_version,
      accessToken: token,
      method: 'POST',
      path: `customers/${customerId}/googleAds:search`,
      loginCustomerId: loginId,
      body: { query: params.query, ...(params.page_token ? { pageToken: params.page_token } : {}) },
      scope: params.scope,
      operation: 'google_ads.search_page',
      fetchImpl: this.fetchImpl,
    });

    const rawRows = res.data.results ?? [];
    const now = new Date().toISOString();
    if (!params.page_token && !res.data.nextPageToken) {
      this.dataStore.writeQueryCache({ cache_key: cacheKey, acquired_at: now, completeness: 'complete', api_version: desc.api_version, rows: rawRows });
    }

    return {
      raw_rows: rawRows,
      normalized_rows: rawRows.map(normalizeGoogleAdsRow),
      next_page_token: res.data.nextPageToken ?? null,
      field_mask: res.data.fieldMask ?? null,
      request_id: res.request_id,
      observed_at: now,
      api_version: desc.api_version,
      source_mode: 'live',
      cache_hit: false,
      original_acquired_at: now,
    };
  }

  async read_negative_state(params: { scope: Scope; campaign_ids: string[] }): Promise<ReadNegativeStateResult> {
    return readLiveNegativeState({
      scope: params.scope,
      campaignIds: params.campaign_ids,
      searchPage: (query) => this.search_page({ scope: params.scope, query, freshness: 'bypass_cache' }),
    });
  }

  async validate_negative_operations(params: { scope: Scope; operations: NegativeMutationOp[] }): Promise<NegativeMutationReceipt> {
    const desc = this.requireDescriptor(params.scope.connection_id);
    const token = await this.credentials.getAccessToken(params.scope.connection_id, desc.credential_ref);
    const loginId = params.scope.login_customer_id
      ? normalizeCustomerId(params.scope.login_customer_id)
      : (desc.default_login_customer_id ?? undefined);
    return submitLiveNegativeMutations({
      apiVersion: desc.api_version,
      accessToken: token,
      scope: params.scope,
      loginCustomerId: loginId,
      operations: params.operations,
      validateOnly: true,
      fetchImpl: this.fetchImpl,
    });
  }

  async mutate_negative_operations(params: { scope: Scope; operations: NegativeMutationOp[]; attempt_id: string }): Promise<NegativeMutationReceipt> {
    const desc = this.requireDescriptor(params.scope.connection_id);
    const token = await this.credentials.getAccessToken(params.scope.connection_id, desc.credential_ref);
    const loginId = params.scope.login_customer_id
      ? normalizeCustomerId(params.scope.login_customer_id)
      : (desc.default_login_customer_id ?? undefined);
    return submitLiveNegativeMutations({
      apiVersion: desc.api_version,
      accessToken: token,
      scope: params.scope,
      loginCustomerId: loginId,
      operations: params.operations,
      validateOnly: false,
      fetchImpl: this.fetchImpl,
    });
  }
}
