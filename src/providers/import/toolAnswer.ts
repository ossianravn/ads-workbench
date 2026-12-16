type Row = Record<string, unknown>;

const isRecord = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const isRows = (v: unknown): v is Row[] => Array.isArray(v) && v.every(isRecord);

/** The names tools give the list of rows in an answer. A list of columns or messages is also a list of objects, so the name decides. */
const ROW_LISTS = ['rows', 'results', 'data', 'items', 'records'];
const MORE = ['hasMore', 'has_more', 'nextPageToken', 'next_page_token', 'nextCursor', 'next_cursor'];

export interface ToolAnswer {
  rows: Row[];
  /** The tool says it has more rows than these. */
  more: boolean;
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * The rows in an answer as a tool gave it: the rows somewhere inside an object, or text parts that hold such an
 * object. Null when there are no rows to find. This lets a host pass on the file its own client saved, instead of
 * writing every row again.
 */
export function rowsInAnswer(value: unknown, depth = 0): ToolAnswer | null {
  if (depth > 6) return null;
  if (typeof value === 'string') return rowsInAnswer(parsed(value), depth + 1);
  if (Array.isArray(value)) {
    const texts = value.filter((v): v is { text: string } => isRecord(v) && v.type === 'text' && typeof v.text === 'string');
    const found = (texts.length > 0 ? texts.map((t) => t.text as unknown) : []).map((v) => rowsInAnswer(v, depth + 1)).filter((a) => a !== null);
    return found.length > 0 ? { rows: found.flatMap((a) => a.rows), more: found.at(-1)!.more } : null;
  }
  if (!isRecord(value)) return null;

  const own = MORE.some((name) => Boolean(value[name]));
  for (const name of ROW_LISTS) {
    const list = value[name];
    if (isRows(list)) return { rows: list, more: own || sibling(value) };
  }
  for (const [name, inner] of Object.entries(value)) {
    if (name === 'columns' || (typeof inner !== 'object' && name !== 'text')) continue;
    const found = rowsInAnswer(inner, depth + 1);
    if (found) return { rows: found.rows, more: found.more || own || sibling(value) };
  }
  return null;
}

/** Whether there is more often stands next to the rows, in an object such as "meta". */
const sibling = (value: Row): boolean => Object.values(value).some((v) => isRecord(v) && MORE.some((name) => Boolean(v[name])));
