export type Row = Record<string, unknown>;

export const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

/** Settings whose change moves results, tested on a change event's resource type and its changed fields (lowercase, no underscores). */
export const RESULT_MOVING_CHANGES: Array<[string, (type: string, fields: string) => boolean]> = [
  ['budget', (t) => t === 'CAMPAIGN_BUDGET'],
  ['bidding', (t, f) => t === 'BIDDING_STRATEGY' || (t === 'CAMPAIGN' && /bidding|targetcpa|targetroas|maximize|manualcpc|targetspend/.test(f))],
  ['conversion setting', (t) => t === 'CONVERSION_ACTION' || t === 'CUSTOM_CONVERSION_GOAL' || t === 'CONVERSION_GOAL_CAMPAIGN_CONFIG'],
  ['campaign status, network or location setting', (t, f) => t === 'CAMPAIGN' && /status|networksettings|geotargettype/.test(f)],
];

/** Which of those settings one change event touches. Google writes changed fields in camelCase (targetCpa.targetCpaMicros); exports may use snake_case. */
export function resultMovingKinds(resourceType: string, changedFields: string): string[] {
  const fields = changedFields.toLowerCase().replace(/_/g, '');
  return RESULT_MOVING_CHANGES.filter(([, test]) => test(resourceType.toUpperCase(), fields)).map(([name]) => name);
}

/** A status column that is missing (an import without it) counts as enabled. */
export const isOn = (status: unknown): boolean => status === undefined || status === null || status === 'ENABLED';

/** A yes/no field. An imported CSV holds it as text. */
export const isTrue = (v: unknown): boolean => v === true || str(v).toLowerCase() === 'true';

/** Joins the first few items and says how many were left out. */
export const list = (items: string[], max = 3): string =>
  items.length <= max ? items.join('; ') : `${items.slice(0, max).join('; ')}; and ${items.length - max} more`;

/** A text as its words in lower case with one space between, so two spellings of the same search compare equal. */
export const wordsOf = (s: string): string => s.toLocaleLowerCase('da-DK').split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');

/** True when the phrase appears in the text as whole words, so 'gratis' does not match 'gratisbil'. */
export function containsPhrase(text: string, phrase: string): boolean {
  const p = wordsOf(phrase);
  return p.length > 0 && ` ${wordsOf(text)} `.includes(` ${p} `);
}

export interface SearchTermTotal {
  campaignId: string;
  term: string;
  costMicros: bigint;
  conversions: number;
}

/** Search-term rows arrive one per day and ad group. A term is judged on its total, largest spend first. */
export function totalsBySearchTerm(rows: Row[]): SearchTermTotal[] {
  const byKey = new Map<string, SearchTermTotal>();
  for (const r of rows) {
    const campaignId = str(r['campaign.id']);
    const term = str(r['search_term_view.search_term']);
    const key = `${campaignId}\u0000${term.toLocaleLowerCase('da-DK')}`;
    const total = byKey.get(key) ?? { campaignId, term, costMicros: 0n, conversions: 0 };
    const cost = str(r['metrics.cost_micros']);
    total.costMicros += /^\d+$/.test(cost) ? BigInt(cost) : 0n;
    total.conversions += num(r['metrics.conversions']);
    byKey.set(key, total);
  }
  return [...byKey.values()].sort((a, b) => (a.costMicros === b.costMicros ? 0 : a.costMicros < b.costMicros ? 1 : -1));
}

export interface MetricTotals {
  cost: number;
  conv: number;
  value: number;
  clicks: number;
}

/** Cost is in micros. These totals feed comparisons and rounded text, never stored money amounts. */
export function sumMetrics(rows: Row[]): MetricTotals {
  const t: MetricTotals = { cost: 0, conv: 0, value: 0, clicks: 0 };
  for (const r of rows) {
    t.cost += num(r['metrics.cost_micros']);
    t.conv += num(r['metrics.conversions']);
    t.value += num(r['metrics.conversions_value']);
    t.clicks += num(r['metrics.clicks']);
  }
  return t;
}

/** Probability of k or fewer events when `expected` were expected (Poisson). */
function chanceOfAtMost(k: number, expected: number): number {
  if (expected > 200) {
    // Normal approximation with continuity correction; the exact sum underflows for large means.
    const z = (k + 0.5 - expected) / Math.sqrt(expected);
    return 0.5 * (1 + erf(z / Math.SQRT2));
  }
  let term = Math.exp(-expected);
  let sum = term;
  for (let i = 1; i <= k; i++) {
    term *= expected / i;
    sum += term;
  }
  return sum;
}

function erf(x: number): number {
  // Abramowitz and Stegun 7.1.26, accurate to about 1e-7.
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

/**
 * Did a segment bring fewer conversions than chance explains, given what the same spend brought
 * elsewhere in the account? The account's own conversion cost is the yardstick, so there is no
 * fixed multiple of cost per conversion. A segment is flagged when a result this low would
 * happen less than 1 time in 20 at the comparison rate. Returns null when there is nothing to
 * compare against.
 */
export function fewerThanExpected(
  segment: { cost: number; conv: number },
  comparison: { cost: number; conv: number }
): { expected: number; flagged: boolean } | null {
  if (segment.cost <= 0 || comparison.cost <= 0 || comparison.conv <= 0) return null;
  const expected = segment.cost * (comparison.conv / comparison.cost);
  return { expected, flagged: chanceOfAtMost(Math.ceil(segment.conv), expected) < 0.05 };
}

/** With `total` conversions that each fall on this part with the chance `share`: how likely is it to get at most, or at least, k? */
export function chanceInShare(side: 'at most' | 'at least', k: number, total: number, share: number): number {
  const n = Math.max(k, Math.round(total));
  const top = side === 'at most' ? k : k - 1;
  let logTerm = n * Math.log(1 - share);
  let sum = 0;
  for (let i = 0; i <= top; i++) {
    sum += Math.exp(logTerm);
    logTerm += Math.log((n - i) / (i + 1)) + Math.log(share / (1 - share));
  }
  return side === 'at most' ? sum : 1 - sum;
}

/** The other direction: would a result this high happen less than 1 time in 20 when `expected` were expected? */
export function moreThanExpected(conv: number, expected: number): boolean {
  const k = Math.floor(conv);
  return k > 0 && 1 - chanceOfAtMost(k - 1, expected) < 0.05;
}
