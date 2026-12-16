import { AppError } from '../../contracts/errors.ts';
import { CCC_COUNTRIES, CCC_LANGUAGES, type KeywordEvidence } from '../../contracts/planning.ts';
import { canonicalDecimal } from '../../domain/decimal.ts';
import type { PluginDataStore } from '../../store/dataDir.ts';
import type { LocalCredentialStore } from '../credentials.ts';
import type { CccKeywordCandidate, CccKeywordResearchRecord, CccProvider } from '../types.ts';

const LEGACY_INTENT_MAP: Record<string, KeywordEvidence['canonical_intent']> = {
  buy: 'buy',
  learn: 'learn',
  compare: 'compare',
  other: 'other',
  local: 'buy',
  company: 'compare',
  job: 'other',
  unclear: 'unknown',
};

export function normalizeCccIntent(raw: string | null): KeywordEvidence['canonical_intent'] {
  if (!raw) return 'unknown';
  return LEGACY_INTENT_MAP[raw.toLowerCase()] ?? 'other';
}

export function validateCccStartInput(input: {
  topic: string;
  country_name: string;
  language_code: string;
  fit_filter: boolean;
  minimum_topic_fit?: number;
  knowledge_base_document_id?: number;
}): void {
  if (!(CCC_COUNTRIES as readonly string[]).includes(input.country_name)) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Unsupported CCC country_name '${input.country_name}'. Supported: ${CCC_COUNTRIES.join(', ')}`,
      retryable: false,
      operation: 'ccc.start_keyword_research',
    });
  }
  if (!(CCC_LANGUAGES as readonly string[]).includes(input.language_code)) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Unsupported CCC language_code '${input.language_code}'. Supported: ${CCC_LANGUAGES.join(', ')}`,
      retryable: false,
      operation: 'ccc.start_keyword_research',
    });
  }
  if (input.fit_filter === false && input.minimum_topic_fit !== undefined) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: 'CCC forbids minimum_topic_fit when fit_filter is false',
      retryable: false,
      operation: 'ccc.start_keyword_research',
    });
  }
  if (input.fit_filter === false && input.knowledge_base_document_id !== undefined) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: 'CCC forbids knowledge_base_document_id when fit_filter is false',
      retryable: false,
      operation: 'ccc.start_keyword_research',
    });
  }
}

export function normalizeCccCandidate(params: {
  candidate: CccKeywordCandidate;
  run: CccKeywordResearchRecord;
  acquiredAt: string;
  evidenceArtifactId: string;
}): KeywordEvidence {
  const { candidate, run } = params;
  const observedFields = ['original_text', 'kind', 'sources', 'country', 'language', 'network'];
  const inferredFields: string[] = [];
  if (candidate.search_volume !== null) observedFields.push('monthly_search_volume');
  if (candidate.cpc !== null) observedFields.push('cpc');
  if (candidate.competition !== null) observedFields.push('competition');
  if (candidate.intent !== null) observedFields.push('raw_intent');

  const isLegacySchema = candidate.match !== null || candidate.clarity !== null;

  return {
    candidate_id: `ccc_${run.id}_${candidate.id}`,
    original_text: candidate.keyword,
    normalized_text: candidate.keyword.trim().toLowerCase().replace(/\s+/g, ' '),
    provider_run_id: String(run.id),
    seed_topic: run.topic,
    kind: candidate.kind,
    raw_intent: candidate.intent,
    canonical_intent: normalizeCccIntent(candidate.intent),
    brand_classification: candidate.brand ?? 'unknown',
    fit_score: candidate.fit,
    fit_band: candidate.fit_band,
    company_fit: candidate.company_fit,
    source_families: candidate.sources,
    endpoint: 'ccc26:list_keywords',
    monthly_search_volume: candidate.search_volume !== null ? canonicalDecimal(candidate.search_volume) : null,
    cpc: candidate.cpc !== null ? canonicalDecimal(candidate.cpc) : null,
    competition: candidate.competition !== null ? canonicalDecimal(candidate.competition) : null,
    // CCC gives Google Ads prices in US dollars, whatever the country.
    currency: candidate.currency ?? 'USD',
    country: run.country_name,
    language: run.language_code,
    location: null,
    network: 'google_search_and_partners',
    metric_period: candidate.metric_period ?? null,
    acquired_at: params.acquiredAt,
    close_variant_group_id: candidate.close_variant_group ?? null,
    provenance_schema_version: isLegacySchema ? 'ccc-pre-2026-12-07' : 'ccc-keyword-fit-v2',
    observed_fields: observedFields,
    inferred_fields: inferredFields,
    evidence_refs: [{ artifact_id: params.evidenceArtifactId }],
  };
}

export async function fetchAllCccCandidates(
  provider: CccProvider,
  keywordResearchId: number
): Promise<{ candidates: CccKeywordCandidate[]; pages_fetched: number }> {
  const byId = new Map<number, CccKeywordCandidate>();
  let pagesFetched = 0;

  // Pass 1: default listing (returns strong, possible, AND fit_band:null unclassified records)
  let cursor: string | undefined;
  do {
    const res = await provider.list_keywords(keywordResearchId, cursor ? { cursor } : undefined);
    pagesFetched += 1;
    for (const kw of res.keywords) byId.set(kw.id, kw);
    cursor = res.next_cursor ?? undefined;
  } while (cursor);

  // Pass 2: explicit filtered_out listing (retains competitor/filtered candidates for paid search)
  cursor = undefined;
  do {
    const res = await provider.list_keywords(keywordResearchId, {
      fit: ['filtered_out'],
      ...(cursor ? { cursor } : {}),
    });
    pagesFetched += 1;
    for (const kw of res.keywords) byId.set(kw.id, kw);
    cursor = res.next_cursor ?? undefined;
  } while (cursor);

  return { candidates: Array.from(byId.values()), pages_fetched: pagesFetched };
}

export class LiveCccProvider implements CccProvider {
  readonly mode = 'live' as const;
  private readonly dataStore: PluginDataStore;
  private readonly credentials: LocalCredentialStore;
  private readonly connectionId: string;
  private readonly fetchImpl?: typeof fetch;

  constructor(opts: {
    dataStore: PluginDataStore;
    credentials: LocalCredentialStore;
    connectionId: string;
    fetchImpl?: typeof fetch;
  }) {
    this.dataStore = opts.dataStore;
    this.credentials = opts.credentials;
    this.connectionId = opts.connectionId;
    this.fetchImpl = opts.fetchImpl;
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const desc = this.dataStore.getConnection(this.connectionId);
    if (!desc || desc.provider !== 'ccc') {
      throw new AppError({
        code: 'AUTH_REQUIRED',
        message: `CCC connection '${this.connectionId}' is not configured.`,
        retryable: false,
        operation: 'ccc.request',
      });
    }
    const token = await this.credentials.getAccessToken(this.connectionId, desc.credential_ref);
    const url = `${desc.endpoint_url.replace(/\/$/, '')}${path}`;
    const fetchFn = this.fetchImpl ?? fetch;
    const res = await fetchFn(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'x-organization-id': desc.organization_id,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new AppError({
        code: res.status === 401 ? 'AUTH_REQUIRED' : res.status === 429 ? 'RATE_LIMITED' : 'TRANSIENT_PROVIDER_ERROR',
        message: `CCC API error (${res.status}): ${text.slice(0, 300)}`,
        retryable: res.status >= 500 || res.status === 429,
        operation: `ccc.${path}`,
        provider_code: `HTTP_${res.status}`,
      });
    }
    return (await res.json()) as T;
  }

  async start_keyword_research(input: Parameters<CccProvider['start_keyword_research']>[0]) {
    validateCccStartInput(input);
    return this.request<{ keyword_research: CccKeywordResearchRecord }>('POST', '/keyword-research', input);
  }

  async get_keyword_research(keywordResearchId: number, waitSeconds = 0) {
    const qs = waitSeconds > 0 ? `?wait=${Math.min(50, Math.floor(waitSeconds))}` : '';
    return this.request<{ keyword_research: CccKeywordResearchRecord }>('GET', `/keyword-research/${keywordResearchId}${qs}`);
  }

  async list_keyword_research(cursor?: string) {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.request<{ keyword_research: CccKeywordResearchRecord[]; next_cursor: string | null }>('GET', `/keyword-research${qs}`);
  }

  async list_keywords(keywordResearchId: number, opts?: { fit?: Array<'strong' | 'possible' | 'filtered_out'>; cursor?: string }) {
    const params = new URLSearchParams();
    if (opts?.fit) {
      for (const f of opts.fit) params.append('fit', f);
    }
    if (opts?.cursor) params.set('cursor', opts.cursor);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request<{ keywords: CccKeywordCandidate[]; total: number; next_cursor: string | null }>(
      'GET',
      `/keyword-research/${keywordResearchId}/keywords${qs}`
    );
  }
}
