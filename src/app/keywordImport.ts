import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsImportInput } from '../contracts/mcpCore.ts';
import type { KeywordEvidence } from '../contracts/planning.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { canonicalDecimal } from '../domain/decimal.ts';
import { normalizeCccCandidate } from '../providers/ccc/client.ts';
import { CCC_TABLE_HEADER, readKeywordFile, type PlainKeyword } from '../providers/import/keywordFile.ts';
import { readImportText } from '../providers/import/readText.ts';
import type { CccKeywordResearchRecord } from '../providers/types.ts';
import type { AppContext } from './context.ts';
import { countKeywords, saveKeywordDataset } from './keywordDataset.ts';

/** What the caller knows and the file does not say. `run` is the keyword_research object CCC returned. */
interface KeywordManifest {
  run?: Partial<CccKeywordResearchRecord>;
  topic?: string;
  country?: string;
  language?: string;
  currency?: string;
}

const decimal = (n: number | null): string | null => (n === null ? null : canonicalDecimal(n));

function fromPlain(k: PlainKeyword, i: number, importId: string, about: { topic: string; country: string; language: string; currency: string | null; file: string; artifactId: string }): KeywordEvidence {
  const values = { monthly_search_volume: decimal(k.search_volume), cpc: decimal(k.cpc), competition: decimal(k.competition) };
  return {
    candidate_id: `${importId}_${i + 1}`,
    original_text: k.keyword,
    normalized_text: k.keyword.toLowerCase().replace(/\s+/g, ' '),
    provider_run_id: importId,
    seed_topic: about.topic,
    kind: 'idea',
    raw_intent: null,
    canonical_intent: 'unknown',
    brand_classification: 'unknown',
    fit_score: null,
    fit_band: null,
    company_fit: null,
    source_families: ['file'],
    endpoint: `file:${about.file}`,
    ...values,
    currency: k.currency ?? about.currency,
    country: about.country,
    language: about.language,
    location: null,
    network: 'unknown',
    metric_period: null,
    acquired_at: new Date().toISOString(),
    close_variant_group_id: null,
    provenance_schema_version: 'keyword-file-v1',
    observed_fields: ['original_text', ...Object.entries(values).filter(([, v]) => v !== null).map(([field]) => field)],
    inferred_fields: [],
    evidence_refs: [{ artifact_id: about.artifactId }],
  };
}

/**
 * ads_import with kind 'research': keywords CCC answered through its connector, or a keyword file.
 * Both end in the same kind of dataset as research the plugin ran itself.
 */
export function importKeywords(ctx: AppContext, input: AdsImportInput): ResultEnvelope<unknown> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const digest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>('ads_import', input.request_id, digest);
  if (cached) return cached;

  const about = (input.manifest ?? {}) as KeywordManifest;
  const mapping = (input.mapping ?? {}) as { columns?: Record<string, string>; truncated?: boolean };
  const file = basename(input.source_path);
  const startedAt = new Date().toISOString();
  const parsed = readKeywordFile(readImportText(input.source_path), mapping.columns);
  const ask = (summary: string, data: Record<string, unknown>, action: string, reason: string) =>
    okEnvelope({ workspace_id: ws.workspaceId, request_id: input.request_id, status: 'needs_input', summary, source_modes: ['imported'], data, next_actions: [{ action, reason }] });

  if (parsed.kind === 'unknown') {
    return ask(
      `Not imported: no column of keywords was found in ${file}.`,
      { headers: parsed.headers },
      "ads_import(mapping={columns: {'<file column>': 'keyword'}})",
      `Name the file's columns as keyword, search_volume, cpc and currency. Answers from CCC are a JSON array of the list_keywords answers, or a table with the header ${CCC_TABLE_HEADER}.`
    );
  }
  const run = about.run;
  if (parsed.kind === 'ccc' && (typeof run?.id !== 'number' || !run.topic || !run.country_name || !run.language_code)) {
    return ask(
      'Not imported: manifest.run is missing, so these keywords could not be traced to a research, a country or a language.',
      { keywords_in_file: parsed.candidates.length },
      'ads_import(manifest={run})',
      'Pass the keyword_research object that get_keyword_research returned as manifest.run.'
    );
  }

  const importId = `imp_${randomUUID().slice(0, 12)}`;
  const raw = ws.artifacts.writeJsonlArtifact({ subdir: 'evidence', group_id: importId, file_name: 'keywords_raw.jsonl', rows: parsed.kind === 'ccc' ? parsed.candidates : parsed.keywords, source_mode: 'imported', creator: 'ads_import' });

  const notes: string[] = [];
  let rows: KeywordEvidence[];
  let missing = 0;
  if (parsed.kind === 'ccc') {
    const research = run as CccKeywordResearchRecord;
    rows = parsed.candidates.map((candidate) => normalizeCccCandidate({ candidate, run: research, acquiredAt: startedAt, evidenceArtifactId: raw.artifact_id }));
    if (parsed.broken_lines.length > 0) notes.push(`${parsed.broken_lines.length} line(s) do not have as many cells as the header and were left out: line ${parsed.broken_lines.slice(0, 10).join(', ')}. Put quotes around a cell that holds the separator.`);
    const counted = research.counts ? research.counts.ideas + research.counts.questions + research.counts.entities + research.counts.filtered_out : 0;
    missing = Math.max(0, Math.max(counted, parsed.announced ?? 0) - rows.length);
    if (missing > 0) notes.push(`${missing} of the research's ${missing + rows.length} keywords are missing from the file. List every page until next_cursor is null, and list once more with fit ["filtered_out"].`);
    notes.push("CCC's search volumes include Google Search Partners, and its prices are in US dollars.");
  } else {
    const base = { topic: about.topic ?? file, country: about.country ?? 'unknown', language: about.language ?? 'unknown', currency: about.currency ?? null, file, artifactId: raw.artifact_id };
    rows = parsed.keywords.map((k, i) => fromPlain(k, i, importId, base));
    notes.push('The file does not say how well a keyword fits the business. Judge that before using one.');
    if (parsed.price_column) notes.push(`The price is the file's column '${parsed.price_column}'.`);
    if (parsed.unread.length > 0) notes.push(`${parsed.unread.length} value(s) are not one number and were left empty, for example ${parsed.unread.slice(0, 3).join('; ')}.`);
    if (parsed.ignored_columns.length > 0) notes.push(`Columns not read: ${parsed.ignored_columns.slice(0, 12).join(', ')}.`);
  }

  const partial = missing > 0 || mapping.truncated === true || (parsed.kind === 'ccc' && parsed.broken_lines.length > 0);
  const saved = saveKeywordDataset(ws, {
    group_id: importId,
    creator: 'ads_import',
    source_mode: 'imported',
    provider: parsed.kind === 'ccc' ? 'ccc26' : 'import',
    document: input.source_path,
    raw,
    rows,
    topics: [parsed.kind === 'ccc' ? run!.topic! : (about.topic ?? file)],
    parameters: { country: rows[0]?.country ?? null, language: rows[0]?.language ?? null, ...(parsed.kind === 'ccc' ? { research_id: run!.id, completed_at: run!.completed_at ?? null } : {}) },
    status: partial ? 'partial' : 'complete',
    pages_fetched: 1,
    acquired_from: startedAt,
    reused: false,
    limitations: notes,
  });

  const counts = countKeywords(rows);
  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    status: partial ? 'partial' : 'completed',
    summary: parsed.kind === 'ccc'
      ? `Imported ${rows.length} keywords from CCC research ${run!.id} ('${run!.topic}') into dataset ${saved.dataset_id}: ${counts.strong_count} fit well, ${counts.possible_count} possibly, ${counts.filtered_out_count} were filtered out${counts.unclassified_count > 0 ? `, ${counts.unclassified_count} were not judged` : ''}.`
      : `Imported ${rows.length} keywords from ${file} into dataset ${saved.dataset_id}; ${rows.length - counts.without_search_volume} have a monthly search volume.`,
    source_modes: ['imported'],
    data: { dataset_id: saved.dataset_id, ...counts, currency: rows.find((r) => r.currency)?.currency ?? null },
    refs: [{ dataset_id: saved.dataset_id, artifact_id: saved.artifact_id }],
    limitations: notes,
    next_actions: [{ action: "ads_query(dataset_id, order_by monthly_search_volume desc, select original_text, fit_band, monthly_search_volume, cpc, canonical_intent, brand_classification)", reason: 'Read the keywords before choosing any.' }],
  });
  ws.jobs.saveIdempotency('ads_import', input.request_id, digest, resp);
  return resp;
}
