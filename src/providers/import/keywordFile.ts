import type { CccKeywordCandidate } from '../types.ts';
import { parseCsvText } from './parser.ts';

/** The fields worth copying when an answer from CCC has to be written out by hand, as the header of a table. */
export const CCC_TABLE_HEADER = 'id;keyword;kind;fit;fit_band;company_fit;brand;intent;search_volume;cpc;competition;sources';

/** A keyword from a file that is not a CCC answer: only what such files hold. */
export interface PlainKeyword {
  keyword: string;
  search_volume: number | null;
  cpc: number | null;
  competition: number | null;
  currency: string | null;
}

export type KeywordFile =
  | {
      kind: 'ccc';
      candidates: CccKeywordCandidate[];
      /** How many keywords CCC said there are, when the answers say so. */
      announced: number | null;
      /** Lines with more or fewer cells than the header. Their figures cannot be trusted, so they are left out. */
      broken_lines: number[];
    }
  | {
      kind: 'plain';
      keywords: PlainKeyword[];
      price_column: string | null;
      /** Values that are not one number, such as "1K – 10K". */
      unread: string[];
      ignored_columns: string[];
    }
  | { kind: 'unknown'; headers: string[] };

/** What a keyword file calls its columns, in lower case. Other names are given with mapping.columns. */
const COLUMNS: Record<keyof PlainKeyword, string[]> = {
  keyword: ['keyword', 'keywords', 'søgeord', 'search term', 'søgeterm', 'query'],
  search_volume: ['search_volume', 'avg. monthly searches', 'average monthly searches', 'monthly searches', 'search volume', 'volume', 'søgevolumen'],
  cpc: ['cpc', 'top of page bid (high range)', 'avg. cpc', 'average cpc'],
  competition: ['competition (indexed value)', 'competition index'],
  currency: ['currency', 'currency code', 'valuta'],
};

/** A whole number, however its thousands are grouped. A range such as "1K – 10K" is not a number. */
function wholeNumber(text: string): number | null {
  return /^(?:\d+|\d{1,3}(?:[.,\s]\d{3})+)$/.test(text) ? Number(text.replace(/\D/g, '')) : null;
}

/** A price with the last separator before one or two digits as the decimal sign. "1.234" could be either, so it is not read. */
function price(text: string): number | null {
  const parts = /^(\d[\d.,]*?)(?:[.,](\d{1,2}))?$/.exec(text.replace(/\s/g, ''));
  if (!parts) return null;
  const whole = parts[1]!;
  if (/[.,]/.test(whole) && parts[2] === undefined) return null;
  return Number(`${whole.replace(/[.,]/g, '')}.${parts[2] ?? '0'}`);
}

const numberOrNull = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const textOrNull = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | null => allowed.find((a) => a === v) ?? null;

/** One keyword as CCC's list_keywords returns it, or as a row of the same fields in a table. */
function candidateFrom(row: Record<string, unknown>, position: number): CccKeywordCandidate | null {
  const keyword = textOrNull(row.keyword)?.trim();
  if (!keyword) return null;
  return {
    id: numberOrNull(row.id) ?? position,
    keyword,
    kind: oneOf(row.kind, ['idea', 'question', 'entity']) ?? 'idea',
    fit: numberOrNull(row.fit),
    fit_band: oneOf(row.fit_band, ['strong', 'possible', 'filtered_out']),
    company_fit: numberOrNull(row.company_fit),
    same_page: textOrNull(row.same_page),
    brand: oneOf(row.brand, ['none', 'own', 'other']),
    match: numberOrNull(row.match),
    clarity: numberOrNull(row.clarity),
    intent: textOrNull(row.intent),
    kept: row.kept === true,
    search_volume: numberOrNull(row.search_volume),
    cpc: numberOrNull(row.cpc),
    competition: numberOrNull(row.competition),
    competitor_count: numberOrNull(row.competitor_count) ?? 0,
    sources: Array.isArray(row.sources) ? row.sources.map(String) : (textOrNull(row.sources)?.split(/[|,]/).map((s) => s.trim()).filter(Boolean) ?? []),
    saved: row.saved === true,
  };
}

function cccFile(rows: Array<Record<string, unknown>>, announced: number | null, broken_lines: number[] = []): KeywordFile {
  const byId = new Map<number, CccKeywordCandidate>();
  rows.forEach((row, i) => {
    const candidate = candidateFrom(row, i + 1);
    if (candidate) byId.set(candidate.id, candidate);
  });
  return { kind: 'ccc', candidates: [...byId.values()], announced, broken_lines };
}

type Page = { keywords: Array<Record<string, unknown>>; total?: unknown };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPage = (v: unknown): v is Page => isObject(v) && Array.isArray(v.keywords);

/** Some hosts save a tool's answer inside the envelope it came in: { type: 'text', text: '<the answer>' }. */
const unwrapped = (v: unknown): unknown => (isObject(v) && v.type === 'text' && typeof v.text === 'string' ? JSON.parse(v.text) : v);

function fromJson(value: unknown): KeywordFile | null {
  const items = (Array.isArray(value) ? value : [value]).map(unwrapped);
  if (items.length > 0 && items.every(isPage)) {
    // The two listings (what fits, and what was filtered out) each announce their own total on every page.
    const isFiltered = (page: Page) => page.keywords.length > 0 && page.keywords.every((k) => k.fit_band === 'filtered_out');
    const totals = [items.filter((p) => !isFiltered(p)), items.filter(isFiltered)].map((pages) => Math.max(0, ...pages.map((p) => numberOrNull(p.total) ?? 0)));
    return cccFile(items.flatMap((p) => p.keywords), totals[0]! + totals[1]! || null);
  }
  const rows = items.filter((v): v is Record<string, unknown> => isObject(v) && 'keyword' in v);
  return rows.length > 0 && rows.length === items.length ? cccFile(rows, null) : null;
}

/** Reads a file of keywords: CCC's own answers, a table with the same fields, or an export from Keyword Planner or another tool. */
export function readKeywordFile(text: string, columns: Record<string, string> = {}): KeywordFile {
  const trimmed = text.trim();
  if (/^[[{]/.test(trimmed)) {
    try {
      return fromJson(JSON.parse(trimmed)) ?? { kind: 'unknown', headers: [] };
    } catch {
      return { kind: 'unknown', headers: [] };
    }
  }

  const named = (header: string): string => (columns[header.trim()] ?? header).trim().toLowerCase();
  const separator = [...'\t;,'].map((d) => ({ d, n: trimmed.split('\n').slice(0, 5).join('').split(d).length })).sort((a, b) => b.n - a.n)[0]!.d;
  const table = parseCsvText(trimmed, separator);
  // Keyword Planner writes a title and a period above the header.
  const headerAt = table.slice(0, 10).findIndex((cells) => cells.some((cell) => COLUMNS.keyword.includes(named(cell))));
  if (headerAt === -1) return { kind: 'unknown', headers: table.reduce((widest, cells) => (cells.length > widest.length ? cells : widest), [] as string[]) };
  const headers = table[headerAt]!.map(named);
  const body = table.slice(headerAt + 1);

  if (headers.includes('fit_band') || headers.includes('fit')) {
    const broken = body.flatMap((cells, i) => (cells.length === headers.length ? [] : [headerAt + i + 2]));
    const whole = body.filter((cells) => cells.length === headers.length);
    return cccFile(whole.map((cells) => Object.fromEntries(headers.map((h, i) => [h, cells[i]!.trim()]))), null, broken);
  }

  const at = Object.fromEntries(Object.entries(COLUMNS).map(([field, names]) => [field, names.map((n) => headers.indexOf(n)).find((i) => i >= 0) ?? -1])) as Record<keyof PlainKeyword, number>;
  const unread = new Set<string>();
  const read = (cells: string[], field: 'search_volume' | 'cpc' | 'competition'): number | null => {
    const value = at[field] >= 0 ? (cells[at[field]] ?? '').trim() : '';
    if (!value || /^[-–—]+$/.test(value)) return null;
    const number = field === 'cpc' ? price(value) : wholeNumber(value);
    if (number === null) unread.add(`${table[headerAt]![at[field]]!.trim()}: ${value}`);
    return number;
  };
  const byText = new Map<string, PlainKeyword>();
  for (const cells of body) {
    const keyword = (cells[at.keyword] ?? '').trim();
    if (!keyword || byText.has(keyword.toLowerCase())) continue;
    byText.set(keyword.toLowerCase(), {
      keyword,
      search_volume: read(cells, 'search_volume'),
      cpc: read(cells, 'cpc'),
      competition: read(cells, 'competition'),
      currency: at.currency >= 0 ? textOrNull(cells[at.currency]?.trim()) : null,
    });
  }
  const used = new Set(Object.values(at));
  return {
    kind: 'plain',
    keywords: [...byText.values()],
    price_column: at.cpc >= 0 ? table[headerAt]![at.cpc]!.trim() : null,
    unread: [...unread],
    ignored_columns: table[headerAt]!.filter((h, i) => h.trim() && !used.has(i)),
  };
}
