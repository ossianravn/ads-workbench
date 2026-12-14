import type { CccKeywordCandidate, CccKeywordResearchRecord, CccProvider } from '../types.ts';
import { validateCccStartInput } from './client.ts';

export class SyntheticCccProvider implements CccProvider {
  readonly mode = 'synthetic' as const;
  private nextId = 4001;
  private runsById = new Map<number, CccKeywordResearchRecord>();
  private runIdByRequestId = new Map<string, number>();
  private pollCounts = new Map<number, number>();
  private candidatesByRun = new Map<number, CccKeywordCandidate[]>();
  startCallCount = 0;

  async start_keyword_research(input: Parameters<CccProvider['start_keyword_research']>[0]) {
    validateCccStartInput(input);
    const existingId = this.runIdByRequestId.get(input.request_id);
    if (existingId !== undefined) {
      return { keyword_research: this.runsById.get(existingId)! };
    }

    this.startCallCount += 1;
    const id = this.nextId++;
    const now = new Date().toISOString();
    const record: CccKeywordResearchRecord = {
      id,
      topic: input.topic,
      country_name: input.country_name,
      language_code: input.language_code,
      status: 'running',
      step: 'fetching_candidates',
      error: null,
      settings: {
        autocomplete: input.autocomplete,
        questions: input.questions,
        entities: input.entities,
        related_searches: input.related_searches,
        competitor_keywords: input.competitor_keywords,
        fit_filter: input.fit_filter,
        minimum_topic_fit: input.fit_filter ? (input.minimum_topic_fit ?? 80) : null,
        knowledge_base_document_id: input.knowledge_base_document_id ?? null,
      },
      created_at: now,
      completed_at: null,
      request_id: input.request_id,
      cost_credits: 1,
    };

    this.runsById.set(id, record);
    this.runIdByRequestId.set(input.request_id, id);
    this.pollCounts.set(id, 0);
    this.candidatesByRun.set(id, buildSyntheticCandidates(id, input.topic, input.language_code));
    return { keyword_research: record };
  }

  async get_keyword_research(keywordResearchId: number, waitSeconds = 0) {
    const run = this.runsById.get(keywordResearchId);
    if (!run) {
      throw new Error(`Synthetic CCC run not found: ${keywordResearchId}`);
    }
    const polls = (this.pollCounts.get(keywordResearchId) ?? 0) + 1;
    this.pollCounts.set(keywordResearchId, polls);
    if (run.status !== 'completed' && (polls >= 1 || waitSeconds > 0)) {
      const cands = this.candidatesByRun.get(keywordResearchId) ?? [];
      run.status = 'completed';
      run.step = 'done';
      run.completed_at = new Date().toISOString();
      run.counts = {
        ideas: cands.filter((c) => c.fit_band !== 'filtered_out' && c.kind === 'idea').length,
        questions: cands.filter((c) => c.fit_band !== 'filtered_out' && c.kind === 'question').length,
        entities: cands.filter((c) => c.fit_band !== 'filtered_out' && c.kind === 'entity').length,
        filtered_out: cands.filter((c) => c.fit_band === 'filtered_out').length,
      };
    }
    return { keyword_research: { ...run } };
  }

  async list_keyword_research(cursor?: string) {
    const all = Array.from(this.runsById.values()).reverse();
    const start = cursor ? Number(Buffer.from(cursor, 'base64url').toString('utf8')) : 0;
    const page = all.slice(start, start + 50);
    const nextCursor = start + 50 < all.length ? Buffer.from(String(start + 50)).toString('base64url') : null;
    return { keyword_research: page, next_cursor: nextCursor };
  }

  async list_keywords(
    keywordResearchId: number,
    opts?: { fit?: Array<'strong' | 'possible' | 'filtered_out'>; cursor?: string }
  ) {
    const all = this.candidatesByRun.get(keywordResearchId) ?? [];
    const filtered = all.filter((kw) =>
      opts?.fit ? (kw.fit_band !== null && opts.fit.includes(kw.fit_band)) : kw.fit_band !== 'filtered_out'
    );
    const pageSize = 2; // small page size in synthetic mode to exercise multi-page pagination
    const start = opts?.cursor ? Number(Buffer.from(opts.cursor, 'base64url').toString('utf8')) : 0;
    const page = filtered.slice(start, start + pageSize);
    const nextCursor = start + pageSize < filtered.length ? Buffer.from(String(start + pageSize)).toString('base64url') : null;
    return { keywords: page, total: filtered.length, next_cursor: nextCursor };
  }
}

function buildSyntheticCandidates(runId: number, topic: string, language: string): CccKeywordCandidate[] {
  const isDa = language === 'da';
  const baseId = runId * 100;
  return [
    {
      id: baseId + 1,
      keyword: isDa ? `${topic} pris erhverv` : `${topic} business pricing`,
      kind: 'idea',
      fit: 92,
      fit_band: 'strong',
      company_fit: 88,
      same_page: 'same_search',
      brand: 'none',
      match: null,
      clarity: null,
      intent: 'buy',
      kept: false,
      search_volume: 480,
      cpc: 32.5,
      competition: 64,
      competitor_count: 5,
      sources: ['autocomplete', 'competitor_keywords'],
      saved: false,
      close_variant_group: 'cvg_pricing',
      currency: isDa ? 'DKK' : 'USD',
      metric_period: '2026-11',
    },
    {
      id: baseId + 2,
      keyword: isDa ? `pris på ${topic} til erhverv` : `business pricing for ${topic}`,
      kind: 'idea',
      fit: 89,
      fit_band: 'strong',
      company_fit: 86,
      same_page: 'same_search',
      brand: 'none',
      match: null,
      clarity: null,
      intent: 'buy',
      kept: false,
      search_volume: 480,
      cpc: 31.0,
      competition: 62,
      competitor_count: 4,
      sources: ['related_searches'],
      saved: false,
      close_variant_group: 'cvg_pricing',
      currency: isDa ? 'DKK' : 'USD',
      metric_period: '2026-11',
    },
    {
      id: baseId + 3,
      keyword: isDa ? `hvad koster ${topic} for aps` : `how much does ${topic} cost`,
      kind: 'question',
      fit: null,
      fit_band: null,
      company_fit: null,
      same_page: null,
      brand: 'none',
      match: 78,
      clarity: 84,
      intent: 'local', // pre-Dec-7 legacy intent test
      kept: false,
      search_volume: 210,
      cpc: 24.0,
      competition: 45,
      competitor_count: 3,
      sources: ['questions'],
      saved: false,
      close_variant_group: null,
      currency: isDa ? 'DKK' : 'USD',
      metric_period: '2026-11',
    },
    {
      id: baseId + 4,
      keyword: isDa ? `konkurrent revision alternativ ${topic}` : `competitor alternative ${topic}`,
      kind: 'idea',
      fit: 81,
      fit_band: 'filtered_out',
      company_fit: 72,
      same_page: 'own_page',
      brand: 'other',
      match: null,
      clarity: null,
      intent: 'compare',
      kept: false,
      search_volume: 170,
      cpc: 28.0,
      competition: 70,
      competitor_count: 6,
      sources: ['competitor_keywords'],
      saved: false,
      close_variant_group: 'cvg_competitor',
      currency: isDa ? 'DKK' : 'USD',
      metric_period: '2026-11',
    },
    {
      id: baseId + 5,
      keyword: isDa ? `${topic} særskilt niche` : `${topic} specialist niche`,
      kind: 'idea',
      fit: 65,
      fit_band: 'possible',
      company_fit: 70,
      same_page: 'own_page',
      brand: 'none',
      match: null,
      clarity: null,
      intent: 'compare',
      kept: false,
      search_volume: null,
      cpc: null,
      competition: null,
      competitor_count: 1,
      sources: ['autocomplete'],
      saved: false,
      close_variant_group: null,
      currency: null,
      metric_period: null,
    },
  ];
}
