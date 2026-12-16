import { AppError } from '../../contracts/errors.ts';
import { parseImportFile, type ParsedImportResult } from './parser.ts';

/** One answer in one or several files: a tool that gives a page at a time leaves a file per page. */
export function parseImportFiles(sourcePaths: string[], opts: Parameters<typeof parseImportFile>[1]): ParsedImportResult {
  const parts = sourcePaths.map((path) => parseImportFile(path, opts));
  const first = parts[0]!;
  if (parts.length === 1) return first;
  const csv = parts.filter((p) => p.format === 'csv');
  if (csv.length > 0 && (csv.length < parts.length || csv.some((p) => p.headers.join('|') !== first.headers.join('|')))) {
    throw new AppError({ code: 'INVALID_INPUT', message: 'The files do not have the same columns, so they are not parts of one answer. Import them one by one.', retryable: false, operation: 'ads_import' });
  }
  const rejected_rows = parts.flatMap((p) => p.rejected_rows);
  // Every page but the last says that there is more.
  const cut = parts.every((p) => p.partial_reasons.includes('collector_limit'));
  const partial_reasons = [...(cut ? ['collector_limit'] : []), ...(rejected_rows.length > 0 ? ['unknown'] : [])];
  const ambiguous = parts.find((p) => p.ambiguous_locale)?.ambiguous_locale;
  return {
    format: first.format,
    headers: [...new Set(parts.flatMap((p) => p.headers))],
    raw_rows: parts.flatMap((p) => p.raw_rows),
    normalized_rows: parts.flatMap((p) => p.normalized_rows),
    rejected_rows,
    partial_coverage: partial_reasons.length > 0,
    partial_reasons,
    ...(ambiguous ? { ambiguous_locale: ambiguous } : {}),
  };
}
