import type { DataMode, Scope } from '../contracts/common.ts';
import type { WorkbenchError } from '../contracts/errors.ts';

export type FreshnessMode = 'bypass_cache' | 'reuse_if_suitable';

export interface ProbeConnectionResult {
  connection_id: string;
  provider: string;
  source_mode: DataMode;
  api_version: string;
  ok: boolean;
  cloud_project_id: string | null;
  credential_present: boolean;
  oauth_valid: boolean | null;
  configured_access_level: string;
  reason: string;
  next_action?: string;
  error?: WorkbenchError;
}

export interface AccessibleCustomersResult {
  resource_names: string[];
  customer_ids: string[];
  request_id: string | null;
  source_mode: DataMode;
  observed_at: string;
}

export interface DiscoveredAccount {
  customer_id: string;
  login_customer_id: string | null;
  name: string;
  timezone: string;
  currency: string;
  manager: boolean;
  manager_path: string[];
  account_type: string;
  capability_state: 'available' | 'access_denied' | 'unknown';
}

export interface DiscoverAccountsResult {
  accounts: DiscoveredAccount[];
  per_root_errors: Array<{ root_customer_id: string; error: WorkbenchError }>;
  source_mode: DataMode;
  observed_at: string;
}

export interface FieldMetadataResult {
  api_version: string;
  acquired_at: string;
  fields: Array<{
    name: string;
    category: string;
    data_type: string;
    is_repeated: boolean;
    selectable: boolean;
    filterable: boolean;
    sortable: boolean;
    selectable_with: string[];
    metrics: string[];
    segments: string[];
  }>;
  source_mode: DataMode;
}

export interface SearchPageResult {
  raw_rows: Record<string, unknown>[];
  normalized_rows: Record<string, unknown>[];
  next_page_token: string | null;
  field_mask: string | null;
  request_id: string | null;
  observed_at: string;
  api_version: string;
  source_mode: DataMode;
  cache_hit: boolean;
  original_acquired_at: string;
}

export interface NegativeCriterionState {
  campaign_id: string;
  campaign_resource: string;
  campaign_channel_type: string;
  campaign_status: string;
  criterion_resource: string;
  criterion_id: string;
  text: string;
  match_type: string;
  negative: boolean;
  status: string;
}

export interface ReadNegativeStateResult {
  campaigns: Array<{
    campaign_id: string;
    campaign_resource: string;
    name: string;
    channel_type: string;
    status: string;
  }>;
  negatives: NegativeCriterionState[];
  request_id: string | null;
  observed_at: string;
  source_mode: DataMode;
}

export interface NegativeMutationOp {
  operation_id: string;
  type: 'campaign_negative_exact_add' | 'campaign_negative_created_remove';
  campaign_resource: string;
  text?: string;
  criterion_resource?: string;
}

export interface NegativeMutationItemResult {
  operation_index: number;
  operation_id: string;
  ok: boolean;
  criterion_resource: string | null;
  error?: { code: string; message: string; trigger?: string };
}

export interface NegativeMutationReceipt {
  validate_only: boolean;
  request_id: string | null;
  observed_at: string;
  source_mode: DataMode;
  results: NegativeMutationItemResult[];
  partial_failure_error?: string;
}

export interface GoogleAdsProvider {
  readonly mode: 'live' | 'synthetic';
  readonly apiVersion: string;
  probe_connection(connectionId: string): Promise<ProbeConnectionResult>;
  list_accessible_customers(connectionId: string): Promise<AccessibleCustomersResult>;
  discover_accounts(connectionId: string, rootCustomerIds?: string[]): Promise<DiscoverAccountsResult>;
  get_field_metadata(apiVersion: string, names: string[]): Promise<FieldMetadataResult>;
  search_page(params: {
    scope: Scope;
    query: string;
    page_token?: string;
    freshness: FreshnessMode;
  }): Promise<SearchPageResult>;
  read_negative_state(params: {
    scope: Scope;
    campaign_ids: string[];
    criterion_resource_names?: string[];
  }): Promise<ReadNegativeStateResult>;
  validate_negative_operations(params: {
    scope: Scope;
    operations: NegativeMutationOp[];
  }): Promise<NegativeMutationReceipt>;
  mutate_negative_operations(params: {
    scope: Scope;
    operations: NegativeMutationOp[];
    attempt_id: string;
  }): Promise<NegativeMutationReceipt>;
}

export interface CccKeywordResearchRecord {
  id: number;
  topic: string;
  country_name: string;
  language_code: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  step: string | null;
  error: string | null;
  settings: {
    autocomplete: boolean;
    questions: boolean;
    entities: boolean;
    related_searches: boolean;
    competitor_keywords: boolean;
    fit_filter: boolean;
    minimum_topic_fit: number | null;
    knowledge_base_document_id: number | null;
  };
  counts?: { ideas: number; questions: number; entities: number; filtered_out: number };
  created_at: string;
  completed_at: string | null;
  request_id?: string | null;
  cost_credits?: number | null;
}

export interface CccKeywordCandidate {
  id: number;
  keyword: string;
  kind: 'idea' | 'question' | 'entity';
  fit: number | null;
  fit_band: 'strong' | 'possible' | 'filtered_out' | null;
  company_fit: number | null;
  same_page: string | null;
  brand: 'none' | 'own' | 'other' | null;
  match: number | null;
  clarity: number | null;
  intent: string | null;
  kept: boolean;
  search_volume: number | null;
  cpc: number | null;
  competition: number | null;
  competitor_count: number;
  sources: string[];
  saved: boolean;
  close_variant_group?: string | null;
  currency?: string | null;
  metric_period?: string | null;
}

export interface CccProvider {
  readonly mode: 'live' | 'synthetic';
  start_keyword_research(input: {
    topic: string;
    country_name: string;
    language_code: string;
    knowledge_base_document_id?: number;
    autocomplete: boolean;
    questions: boolean;
    entities: boolean;
    related_searches: boolean;
    competitor_keywords: boolean;
    fit_filter: boolean;
    minimum_topic_fit?: number;
    request_id: string;
  }): Promise<{ keyword_research: CccKeywordResearchRecord }>;
  get_keyword_research(keywordResearchId: number, waitSeconds?: number): Promise<{ keyword_research: CccKeywordResearchRecord }>;
  list_keyword_research(cursor?: string): Promise<{ keyword_research: CccKeywordResearchRecord[]; next_cursor: string | null }>;
  list_keywords(
    keywordResearchId: number,
    opts?: { fit?: Array<'strong' | 'possible' | 'filtered_out'>; cursor?: string }
  ): Promise<{ keywords: CccKeywordCandidate[]; total: number; next_cursor: string | null }>;
}
