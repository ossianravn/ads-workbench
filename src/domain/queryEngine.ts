import type { DatasetManifest } from '../contracts/evidence.ts';
import type { AdsQueryInput } from '../contracts/mcpCore.ts';
import { AppError } from '../contracts/errors.ts';
import { canonicalDigest } from './canonical.ts';
import { canonicalDecimal, decimalCompare, sumDecimals } from './decimal.ts';

const RATIO_UNIT_SET = new Set(['ratio', 'rate', 'percent']);

function matchesFilter(row: Record<string, unknown>, filter: NonNullable<AdsQueryInput['filters']>[number]): boolean {
  const val = row[filter.field];
  switch (filter.op) {
    case 'is_null':
      return val === null || val === undefined;
    case 'eq':
      return val === filter.value || (val !== null && val !== undefined && String(val) === String(filter.value));
    case 'in':
      return Array.isArray(filter.value) && filter.value.some((v) => v === val || String(v) === String(val));
    case 'contains':
      return typeof val === 'string' && typeof filter.value === 'string' && val.toLowerCase().includes(filter.value.toLowerCase());
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      if (val === null || val === undefined || filter.value === undefined || filter.value === null || Array.isArray(filter.value)) {
        return false;
      }
      const aStr = String(val);
      const bStr = String(filter.value);
      const cmp = /^-?\d+(?:\.\d+)?$/.test(aStr) && /^-?\d+(?:\.\d+)?$/.test(bStr)
        ? decimalCompare(aStr, bStr)
        : (aStr < bStr ? -1 : aStr > bStr ? 1 : 0);
      if (filter.op === 'gt') return cmp > 0;
      if (filter.op === 'gte') return cmp >= 0;
      if (filter.op === 'lt') return cmp < 0;
      return cmp <= 0;
    }
  }
}

type Order = NonNullable<AdsQueryInput['order_by']>;

/** Sorts by the given fields. A row without a value comes last whichever way the sort goes, so "most first" starts with the most. */
function sortRows(rows: Record<string, unknown>[], order: Order): Record<string, unknown>[] {
  const isNumber = (s: string) => /^-?\d+(?:\.\d+)?$/.test(s);
  return [...rows].sort((a, b) => {
    for (const ord of order) {
      const av = a[ord.field] ?? null;
      const bv = b[ord.field] ?? null;
      if (av === bv) continue;
      if (av === null) return 1;
      if (bv === null) return -1;
      const as = String(av);
      const bs = String(bv);
      const cmp = isNumber(as) && isNumber(bs) ? decimalCompare(as, bs) : (as < bs ? -1 : as > bs ? 1 : 0);
      if (cmp !== 0) return ord.direction === 'asc' ? cmp : -cmp;
    }
    return 0;
  });
}

export function executeDatasetQuery(params: {
  workspaceId: string;
  manifest: DatasetManifest;
  rows: Record<string, unknown>[];
  input: AdsQueryInput;
}): {
  columns: string[];
  rows: Record<string, unknown>[];
  total_matching: number;
  next_cursor: string | null;
  units: Record<string, string>;
  query_ref: string;
} {
  const { manifest, rows, input } = params;
  const knownFields = new Set<string>([
    ...manifest.dimensions,
    ...manifest.metrics.map((m) => m.name),
    ...manifest.grain_keys,
  ]);
  for (const r of rows.slice(0, 50)) {
    for (const k of Object.keys(r)) knownFields.add(k);
  }

  const unitsByField: Record<string, string> = {};
  for (const m of manifest.metrics) {
    unitsByField[m.name] = m.currency ? `${m.unit}:${m.currency}` : m.unit;
  }

  const checkField = (f: string) => {
    if (knownFields.size > 0 && !knownFields.has(f)) {
      throw new AppError({
        code: 'INVALID_QUERY',
        message: `Field '${f}' does not exist in dataset '${manifest.dataset_id}'`,
        retryable: false,
        operation: 'ads_query',
      });
    }
  };

  for (const f of input.select ?? []) checkField(f);
  for (const f of input.group_by ?? []) checkField(f);
  for (const flt of input.filters ?? []) checkField(flt.field);
  for (const agg of input.aggregates ?? []) {
    checkField(agg.field);
    const meta = manifest.metrics.find((m) => m.name === agg.field);
    if (agg.fn === 'sum' && meta && RATIO_UNIT_SET.has(meta.unit)) {
      throw new AppError({
        code: 'INCOMPATIBLE_GRAIN',
        message: `Cannot SUM ratio field '${agg.field}'. Recompute ratios from numerators and denominators through ads_analyze.`,
        retryable: false,
        operation: 'ads_query',
      });
    }
  }

  const filtered = (input.filters && input.filters.length > 0)
    ? rows.filter((row) => input.filters!.every((f) => matchesFilter(row, f)))
    : rows;

  const order = input.order_by ?? [];
  let resultRows: Record<string, unknown>[];
  let columns: string[];
  const outputUnits: Record<string, string> = {};

  if ((input.group_by && input.group_by.length > 0) || (input.aggregates && input.aggregates.length > 0)) {
    const groupFields = input.group_by ?? [];
    const aggs = input.aggregates ?? [];

    // Guard mixed currency aggregation if rows carry currency field not in group_by
    if (!groupFields.includes('currency') && aggs.some((a) => a.fn === 'sum')) {
      const currencies = new Set(filtered.map((r) => r.currency).filter((c) => typeof c === 'string'));
      if (currencies.size > 1) {
        throw new AppError({
          code: 'INCOMPATIBLE_GRAIN',
          message: `Cannot aggregate across multiple currencies (${Array.from(currencies).join(', ')}) without grouping by currency.`,
          retryable: false,
          operation: 'ads_query',
        });
      }
    }

    const groups = new Map<string, Record<string, unknown>[]>();
    for (const r of filtered) {
      const key = JSON.stringify(groupFields.map((gf) => r[gf] ?? null));
      const arr = groups.get(key);
      if (arr) arr.push(r);
      else groups.set(key, [r]);
    }

    resultRows = [];
    for (const groupRows of groups.values()) {
      const out: Record<string, unknown> = {};
      const sample = groupRows[0]!;
      for (const gf of groupFields) out[gf] = sample[gf] ?? null;

      for (const agg of aggs) {
        if (agg.fn === 'count') {
          out[agg.as] = String(groupRows.length);
          outputUnits[agg.as] = 'count';
        } else {
          const vals = groupRows.map((r) => r[agg.field]).filter((v) => v !== null && v !== undefined);
          if (vals.length === 0) {
            out[agg.as] = null;
          } else if (agg.fn === 'sum') {
            out[agg.as] = sumDecimals(vals.map((v) => String(v)));
          } else {
            let best = String(vals[0]);
            for (const v of vals.slice(1)) {
              const s = String(v);
              const cmp = /^-?\d+(?:\.\d+)?$/.test(best) && /^-?\d+(?:\.\d+)?$/.test(s)
                ? decimalCompare(s, best)
                : (s < best ? -1 : s > best ? 1 : 0);
              if ((agg.fn === 'min' && cmp < 0) || (agg.fn === 'max' && cmp > 0)) best = s;
            }
            out[agg.as] = /^-?\d+(?:\.\d+)?$/.test(best) ? canonicalDecimal(best) : best;
          }
          if (unitsByField[agg.field]) outputUnits[agg.as] = unitsByField[agg.field]!;
        }
      }
      resultRows.push(out);
    }
    columns = [...groupFields, ...aggs.map((a) => a.as)];
    for (const ord of order) {
      if (!columns.includes(ord.field)) {
        throw new AppError({ code: 'INVALID_INPUT', message: `Cannot order by '${ord.field}': a grouped answer holds only ${columns.join(', ')}.`, retryable: false, operation: 'ads_query' });
      }
    }
    resultRows = sortRows(resultRows, order);
  } else {
    for (const ord of order) checkField(ord.field);
    columns = input.select && input.select.length > 0 ? input.select : Array.from(knownFields);
    for (const col of columns) {
      if (unitsByField[col]) outputUnits[col] = unitsByField[col]!;
    }
    resultRows = sortRows(filtered, order).map((r) => {
      const out: Record<string, unknown> = {};
      for (const col of columns) out[col] = r[col] ?? null;
      return out;
    });
  }

  const limit = Math.min(Math.max(1, input.limit ?? 50), 200);
  const queryDigest = canonicalDigest({
    dataset_id: manifest.dataset_id,
    digest: manifest.digest,
    select: input.select ?? null,
    group_by: input.group_by ?? null,
    aggregates: input.aggregates ?? null,
    filters: input.filters ?? null,
    order_by: input.order_by ?? null,
  });

  let offset = 0;
  if (input.cursor) {
    try {
      const dec = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')) as {
        workspace_id: string;
        dataset_id: string;
        query_digest: string;
        offset: number;
      };
      if (dec.workspace_id !== params.workspaceId || dec.dataset_id !== manifest.dataset_id || dec.query_digest !== queryDigest) {
        throw new Error('Cursor mismatch');
      }
      offset = dec.offset;
    } catch {
      throw new AppError({
        code: 'INVALID_INPUT',
        message: 'Pagination cursor does not match dataset or query filters',
        retryable: false,
        operation: 'ads_query',
      });
    }
  }

  const page = resultRows.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  const nextCursor = nextOffset < resultRows.length
    ? Buffer.from(
        JSON.stringify({
          workspace_id: params.workspaceId,
          dataset_id: manifest.dataset_id,
          query_digest: queryDigest,
          offset: nextOffset,
        }),
        'utf8'
      ).toString('base64url')
    : null;

  return {
    columns,
    rows: page,
    total_matching: resultRows.length,
    next_cursor: nextCursor,
    units: outputUnits,
    query_ref: queryDigest,
  };
}
