import { extname } from 'node:path';
import { AppError } from '../../contracts/errors.ts';
import { canonicalDecimal } from '../../domain/decimal.ts';
import { normalizeGoogleAdsRow } from '../google-ads/normalize.ts';
import { readImportText } from './readText.ts';
import { rowsInAnswer } from './toolAnswer.ts';

export type DetectedFormat = 'csv' | 'jsonl' | 'json_array' | 'google_ads_search_json' | 'google_ads_search_stream_json' | 'tool_answer_json';

export interface ParsedImportResult {
  format: DetectedFormat;
  headers: string[];
  raw_rows: Record<string, unknown>[];
  normalized_rows: Record<string, unknown>[];
  rejected_rows: Array<{ row_number: number; reason: string; raw: unknown }>;
  partial_coverage: boolean;
  partial_reasons: string[];
  envelopes_meta?: {
    next_page_tokens: string[];
    field_masks: string[];
    envelope_count: number;
  };
  ambiguous_locale?: {
    column: string;
    sample_values: string[];
    proposed_decimal_separator: '.' | ',';
    reason: string;
  };
}

export function parseCsvText(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

function normalizeNumberString(
  raw: string,
  decimalSep: '.' | ','
): { ok: true; value: string } | { ok: false } {
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: false };
  const groupingSep = decimalSep === ',' ? '.' : ',';
  const stripped = trimmed.split(groupingSep).join('').replace(decimalSep, '.');
  if (!/^-?\d+(?:\.\d+)?$/.test(stripped)) return { ok: false };
  return { ok: true, value: canonicalDecimal(stripped) };
}

function detectAmbiguousDecimal(headers: string[], rows: Record<string, string>[]): ParsedImportResult['ambiguous_locale'] {
  const ambiguousPattern = /^\d{1,3}[.,]\d{3}$/;
  for (const h of headers) {
    const vals = rows.map((r) => (r[h] ?? '').trim()).filter((v) => v.length > 0);
    if (vals.length === 0) continue;
    const hasCommaDec = vals.some((v) => /^\d+,\d{1,2}$/.test(v));
    const hasDotDec = vals.some((v) => /^\d+\.\d{1,2}$/.test(v));
    if (hasCommaDec && hasDotDec) {
      return {
        column: h,
        sample_values: vals.slice(0, 5),
        proposed_decimal_separator: '.',
        reason: `Column '${h}' mixes comma and period decimal separators; declare locale or decimal_separator in mapping.`,
      };
    }
    const allAmbiguousThreeDigit = vals.every((v) => ambiguousPattern.test(v));
    if (allAmbiguousThreeDigit && vals.length > 0) {
      return {
        column: h,
        sample_values: vals.slice(0, 5),
        proposed_decimal_separator: '.',
        reason: `Column '${h}' values like '${vals[0]}' are ambiguous between decimal and thousands grouping; declare decimal_separator explicitly.`,
      };
    }
  }
  return undefined;
}

export function parseImportFile(
  sourcePath: string,
  opts: {
    format?: DetectedFormat;
    decimal_separator?: '.' | ',';
    delimiter?: string;
    numeric_columns?: string[];
  } = {}
): ParsedImportResult {
  const text = readImportText(sourcePath);
  const ext = extname(sourcePath).toLowerCase();
  const trimmed = text.trim();

  if (!trimmed) {
    return { format: opts.format ?? 'csv', headers: [], raw_rows: [], normalized_rows: [], rejected_rows: [], partial_coverage: false, partial_reasons: [] };
  }

  // Detect JSON vs JSONL vs CSV
  const tryJson = opts.format?.includes('json') || ext === '.json' || trimmed.startsWith('{') || trimmed.startsWith('[');
  if (tryJson && opts.format !== 'jsonl' && ext !== '.jsonl') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = undefined;
    }

    if (parsed !== undefined) {
      if (!Array.isArray(parsed) && typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as Record<string, unknown>).results)) {
        const env = parsed as { results: Record<string, unknown>[]; nextPageToken?: string; fieldMask?: string };
        const hasMore = Boolean(env.nextPageToken);
        return {
          format: 'google_ads_search_json',
          headers: collectKeys(env.results.map(normalizeGoogleAdsRow)),
          raw_rows: env.results,
          normalized_rows: env.results.map(normalizeGoogleAdsRow),
          rejected_rows: [],
          partial_coverage: hasMore,
          partial_reasons: hasMore ? ['collector_limit'] : [],
          envelopes_meta: {
            next_page_tokens: env.nextPageToken ? [env.nextPageToken] : [],
            field_masks: env.fieldMask ? [env.fieldMask] : [],
            envelope_count: 1,
          },
        };
      }

      const answer = rowsInAnswer(parsed);
      if (answer) {
        const rows = answer.rows.map(normalizeGoogleAdsRow);
        return { format: 'tool_answer_json', headers: collectKeys(rows), raw_rows: answer.rows, normalized_rows: rows, rejected_rows: [], partial_coverage: answer.more, partial_reasons: answer.more ? ['collector_limit'] : [] };
      }

      if (Array.isArray(parsed)) {
        const isSearchStream = parsed.length > 0 && parsed.every(
          (item) => typeof item === 'object' && item !== null && Array.isArray((item as Record<string, unknown>).results)
        );
        if (isSearchStream) {
          const allRaw: Record<string, unknown>[] = [];
          const tokens: string[] = [];
          const masks: string[] = [];
          for (const env of parsed as Array<{ results: Record<string, unknown>[]; nextPageToken?: string; fieldMask?: string }>) {
            allRaw.push(...env.results);
            if (env.nextPageToken) tokens.push(env.nextPageToken);
            if (env.fieldMask) masks.push(env.fieldMask);
          }
          const normalized = allRaw.map(normalizeGoogleAdsRow);
          return {
            format: 'google_ads_search_stream_json',
            headers: collectKeys(normalized),
            raw_rows: allRaw,
            normalized_rows: normalized,
            rejected_rows: [],
            partial_coverage: tokens.length > 0,
            partial_reasons: tokens.length > 0 ? ['collector_limit'] : [],
            envelopes_meta: { next_page_tokens: tokens, field_masks: masks, envelope_count: parsed.length },
          };
        }

        const rawRows = parsed.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
        return {
          format: 'json_array',
          headers: collectKeys(rawRows),
          raw_rows: rawRows,
          normalized_rows: rawRows,
          rejected_rows: [],
          partial_coverage: false,
          partial_reasons: [],
        };
      }
    }
  }

  if (opts.format === 'jsonl' || ext === '.jsonl' || ext === '.ndjson') {
    const lines = trimmed.split(/\r?\n/);
    const rawRows: Record<string, unknown>[] = [];
    const rejected: ParsedImportResult['rejected_rows'] = [];
    lines.forEach((line, idx) => {
      if (!line.trim()) return;
      try {
        const obj = JSON.parse(line) as unknown;
        if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
          rawRows.push(obj as Record<string, unknown>);
        } else {
          rejected.push({ row_number: idx + 1, reason: 'JSONL line is not an object', raw: line });
        }
      } catch (err) {
        rejected.push({ row_number: idx + 1, reason: `Malformed JSON: ${err instanceof Error ? err.message : String(err)}`, raw: line });
      }
    });
    return {
      format: 'jsonl',
      headers: collectKeys(rawRows),
      raw_rows: rawRows,
      normalized_rows: rawRows,
      rejected_rows: rejected,
      partial_coverage: rejected.length > 0,
      partial_reasons: rejected.length > 0 ? ['unknown'] : [],
    };
  }

  // CSV fallback
  const delimiter = opts.delimiter ?? (trimmed.split('\n')[0]?.includes('\t') ? '\t' : ',');
  const matrix = parseCsvText(trimmed, delimiter);
  if (matrix.length === 0) {
    throw new AppError({ code: 'INVALID_INPUT', message: 'Empty CSV import file', retryable: false, operation: 'import.parse' });
  }
  const headers = matrix[0]!.map((h) => h.trim());
  const rawObjects: Record<string, string>[] = [];
  const rejected: ParsedImportResult['rejected_rows'] = [];

  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i]!;
    if (cells.length !== headers.length) {
      rejected.push({ row_number: i + 1, reason: `Expected ${headers.length} columns, found ${cells.length}`, raw: cells });
      continue;
    }
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? '';
    });
    rawObjects.push(obj);
  }

  const ambiguous = opts.decimal_separator ? undefined : detectAmbiguousDecimal(headers, rawObjects);
  const decimalSep: '.' | ',' = opts.decimal_separator ?? (ambiguous ? ambiguous.proposed_decimal_separator : '.');
  const numericCols = new Set(opts.numeric_columns ?? []);

  const normalizedRows = rawObjects.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (v === '') {
        out[k] = null;
      } else if (numericCols.has(k)) {
        const num = normalizeNumberString(v, decimalSep);
        out[k] = num.ok ? num.value : v;
      } else {
        out[k] = v;
      }
    }
    return out;
  });

  return {
    format: 'csv',
    headers,
    raw_rows: rawObjects,
    normalized_rows: normalizedRows,
    rejected_rows: rejected,
    partial_coverage: rejected.length > 0,
    partial_reasons: rejected.length > 0 ? ['unknown'] : [],
    ...(ambiguous ? { ambiguous_locale: ambiguous } : {}),
  };
}

function collectKeys(rows: Record<string, unknown>[]): string[] {
  const keys = new Set<string>();
  for (const r of rows) {
    for (const k of Object.keys(r)) keys.add(k);
  }
  return Array.from(keys);
}
