import { AppError } from '../../contracts/errors.ts';
import type { PluginDataStore } from '../../store/dataDir.ts';
import type { LocalCredentialStore } from '../credentials.ts';
import type { AccessibleCustomersResult, DiscoverAccountsResult, ProbeConnectionResult, SearchPageResult } from '../types.ts';
import { googleAdsFetchJson } from './http.ts';
import { normalizeCustomerId } from './normalize.ts';

export async function probeLiveConnection(opts: {
  connectionId: string;
  apiVersion: string;
  dataStore: PluginDataStore;
  credentials: LocalCredentialStore;
  listAccessible: () => Promise<AccessibleCustomersResult>;
}): Promise<ProbeConnectionResult> {
  const desc = opts.dataStore.getConnection(opts.connectionId);
  if (!desc || desc.provider !== 'google_ads') {
    return {
      connection_id: opts.connectionId,
      provider: 'google_ads',
      source_mode: 'live',
      api_version: opts.apiVersion,
      ok: false,
      cloud_project_id: null,
      credential_present: false,
      oauth_valid: null,
      configured_access_level: 'unknown',
      reason: `Google Ads connection '${opts.connectionId}' is not configured.`,
      next_action: 'Configure a Google Ads connection descriptor and credentials via CLI.',
    };
  }
  if (!opts.credentials.hasCredential(desc.credential_ref)) {
    return {
      connection_id: opts.connectionId,
      provider: 'google_ads',
      source_mode: 'live',
      api_version: desc.api_version,
      ok: false,
      cloud_project_id: desc.cloud_project_id ?? null,
      credential_present: false,
      oauth_valid: false,
      configured_access_level: desc.configured_access_level ?? 'unknown',
      reason: `Credential reference '${desc.credential_ref}' has no stored credential material.`,
      next_action: 'Authorize the connection or supply service account credentials at credential_ref.',
    };
  }
  try {
    await opts.listAccessible();
    return {
      connection_id: opts.connectionId,
      provider: 'google_ads',
      source_mode: 'live',
      api_version: desc.api_version,
      ok: true,
      cloud_project_id: desc.cloud_project_id ?? null,
      credential_present: true,
      oauth_valid: true,
      configured_access_level: desc.configured_access_level ?? 'unknown',
      reason: 'OAuth token acquired and listAccessibleCustomers succeeded.',
    };
  } catch (err) {
    const wbErr = err instanceof AppError ? err.workbenchError : undefined;
    return {
      connection_id: opts.connectionId,
      provider: 'google_ads',
      source_mode: 'live',
      api_version: desc.api_version,
      ok: false,
      cloud_project_id: desc.cloud_project_id ?? null,
      credential_present: true,
      oauth_valid: wbErr?.code === 'AUTH_REQUIRED' ? false : null,
      configured_access_level: desc.configured_access_level ?? 'unknown',
      reason: err instanceof Error ? err.message : String(err),
      next_action: 'Verify OAuth credentials, Cloud project Google Ads API enablement, and account access.',
      error: wbErr,
    };
  }
}

export async function listLiveAccessibleCustomers(opts: {
  apiVersion: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<AccessibleCustomersResult> {
  const res = await googleAdsFetchJson<{ resourceNames?: string[] }>({
    apiVersion: opts.apiVersion,
    accessToken: opts.accessToken,
    method: 'GET',
    path: 'customers:listAccessibleCustomers',
    operation: 'google_ads.list_accessible_customers',
    fetchImpl: opts.fetchImpl,
  });
  const resourceNames = res.data.resourceNames ?? [];
  return {
    resource_names: resourceNames,
    customer_ids: resourceNames.map((rn) => normalizeCustomerId(rn.replace(/^customers\//, ''))),
    request_id: res.request_id,
    source_mode: 'live',
    observed_at: new Date().toISOString(),
  };
}

export async function discoverLiveAccounts(opts: {
  connectionId: string;
  roots: string[];
  searchPage: (rootId: string, query: string) => Promise<SearchPageResult>;
}): Promise<DiscoverAccountsResult> {
  const accounts: DiscoverAccountsResult['accounts'] = [];
  const perRootErrors: DiscoverAccountsResult['per_root_errors'] = [];
  const query = [
    'SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code,',
    'customer_client.time_zone, customer_client.manager, customer_client.level, customer_client.status',
    'FROM customer_client',
  ].join(' ');

  for (const rootId of opts.roots) {
    try {
      const page = await opts.searchPage(rootId, query);
      for (const row of page.normalized_rows) {
        const cid = normalizeCustomerId(String(row['customer_client.id'] ?? rootId));
        const isManager = Boolean(row['customer_client.manager']);
        accounts.push({
          customer_id: cid,
          login_customer_id: cid === rootId ? null : rootId,
          name: String(row['customer_client.descriptive_name'] ?? `Customer ${cid}`),
          timezone: String(row['customer_client.time_zone'] ?? 'UTC'),
          currency: String(row['customer_client.currency_code'] ?? 'USD'),
          manager: isManager,
          manager_path: cid === rootId ? [rootId] : [rootId, cid],
          account_type: isManager ? 'MANAGER' : 'ADVERTISER',
          capability_state: 'available',
        });
      }
    } catch (err) {
      perRootErrors.push({
        root_customer_id: rootId,
        error: err instanceof AppError
          ? err.workbenchError
          : { code: 'TRANSIENT_PROVIDER_ERROR', message: String(err), retryable: true, operation: 'google_ads.discover_accounts' },
      });
    }
  }
  return { accounts, per_root_errors: perRootErrors, source_mode: 'live', observed_at: new Date().toISOString() };
}
