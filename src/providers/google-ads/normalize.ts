import { canonicalDecimal } from '../../domain/decimal.ts';

export function camelToSnakeKey(key: string): string {
  return key.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`);
}

const STRING_NUMERIC_KEYS = new Set([
  'id',
  'cost_micros',
  'amount_micros',
  'cpc_bid_micros',
  'target_cpa_micros',
  'conversions',
  'all_conversions',
  'conversions_value',
  'all_conversions_value',
  'conversions_by_conversion_date',
  'conversions_value_by_conversion_date',
  'impressions',
  'clicks',
  'search_impression_share',
  'search_budget_lost_impression_share',
  'search_rank_lost_impression_share',
]);

export function normalizeValue(key: string, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.map((item) => normalizeValue(key, item));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const snake = camelToSnakeKey(k);
      out[snake] = normalizeValue(snake, v);
    }
    return out;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'number') {
    if (STRING_NUMERIC_KEYS.has(key) || key.endsWith('_micros') || key.endsWith('_id')) {
      return canonicalDecimal(value);
    }
    return value;
  }
  return value;
}

export function normalizeGoogleAdsRow(rawRow: Record<string, unknown>): Record<string, unknown> {
  const flat: Record<string, unknown> = {};

  function walk(prefix: string, obj: Record<string, unknown>): void {
    for (const [k, v] of Object.entries(obj)) {
      const snake = camelToSnakeKey(k);
      const dotted = prefix ? `${prefix}.${snake}` : snake;
      // Other tools hand rows back already flattened ("metrics.costMicros"): the field is the last part.
      const field = snake.slice(snake.lastIndexOf('.') + 1);
      if (v === null || v === undefined) {
        flat[dotted] = null;
      } else if (Array.isArray(v)) {
        flat[dotted] = v.map((item) => normalizeValue(field, item));
      } else if (typeof v === 'object') {
        walk(dotted, v as Record<string, unknown>);
      } else {
        flat[dotted] = normalizeValue(field, v);
      }
    }
  }

  walk('', rawRow);
  return flat;
}

export function normalizeCustomerId(id: string): string {
  return id.replaceAll('-', '').trim();
}
