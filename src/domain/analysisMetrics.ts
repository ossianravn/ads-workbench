import { AppError } from '../contracts/errors.ts';
import {
  beforeAfterDelta,
  canonicalDecimal,
  decimalAbs,
  decimalCompare,
  decimalSub,
  microsToMajor,
  safeRatio,
  sumDecimals,
  sumIntegerStrings,
} from './decimal.ts';

export interface DeliveryTotals {
  currency: string;
  impressions: string;
  clicks: string;
  cost_micros: string;
  spend_major: string;
  conversions: string;
  conversions_value: string;
  ctr: string | null;
  avg_cpc: string | null;
  cvr: string | null;
  cpa: string | null;
  roas: string | null;
}

export function computeDeliveryTotals(
  rows: Record<string, unknown>[],
  opts: { currency: string; isConversionActionSegmented?: boolean }
): DeliveryTotals {
  if (opts.isConversionActionSegmented) {
    throw new AppError({
      code: 'INCOMPATIBLE_GRAIN',
      message: 'Refusing to sum delivery cost/clicks from a conversion-action segmented table to prevent duplicate spend.',
      retryable: false,
      operation: 'analysis.computeDeliveryTotals',
    });
  }

  const rowCurrencies = new Set(rows.map((r) => r.currency).filter((c): c is string => typeof c === 'string'));
  if (rowCurrencies.size > 1) {
    throw new AppError({
      code: 'INCOMPATIBLE_GRAIN',
      message: `Refusing to aggregate mixed currencies without explicit FX conversion: ${Array.from(rowCurrencies).join(', ')}`,
      retryable: false,
      operation: 'analysis.computeDeliveryTotals',
    });
  }

  const impressions = sumIntegerStrings(rows.map((r) => String(r['metrics.impressions'] ?? '0')));
  const clicks = sumIntegerStrings(rows.map((r) => String(r['metrics.clicks'] ?? '0')));
  const costMicros = sumIntegerStrings(rows.map((r) => String(r['metrics.cost_micros'] ?? '0')));
  const spendMajor = microsToMajor(costMicros);
  const conversions = sumDecimals(rows.map((r) => String(r['metrics.conversions'] ?? '0')));
  const convValue = sumDecimals(rows.map((r) => String(r['metrics.conversions_value'] ?? '0')));

  return {
    currency: opts.currency,
    impressions,
    clicks,
    cost_micros: costMicros,
    spend_major: spendMajor,
    conversions,
    conversions_value: convValue,
    ctr: safeRatio(clicks, impressions).value,
    avg_cpc: safeRatio(spendMajor, clicks).value,
    cvr: safeRatio(conversions, clicks).value,
    cpa: safeRatio(spendMajor, conversions).value,
    roas: safeRatio(convValue, spendMajor).value,
  };
}

export function computeVisibleQueryCoverage(params: {
  visibleSearchTermRows: Record<string, unknown>[];
  campaignDailyRows: Record<string, unknown>[];
  currency: string;
}): {
  visible_cost_micros: string;
  campaign_cost_micros: string;
  residual_cost_micros: string;
  visible_spend_major: string;
  campaign_spend_major: string;
  residual_spend_major: string;
  visible_share: string | null;
  status: 'reconciled' | 'residual_explained' | 'negative_residual_anomaly';
  explanation: string;
} {
  const visibleMicros = sumIntegerStrings(params.visibleSearchTermRows.map((r) => String(r['metrics.cost_micros'] ?? '0')));
  const campaignMicros = sumIntegerStrings(params.campaignDailyRows.map((r) => String(r['metrics.cost_micros'] ?? '0')));
  const residualMicros = (BigInt(campaignMicros) - BigInt(visibleMicros)).toString();
  const visibleShare = safeRatio(visibleMicros, campaignMicros).value;

  let status: 'reconciled' | 'residual_explained' | 'negative_residual_anomaly';
  let explanation: string;
  if (BigInt(residualMicros) < 0n) {
    status = 'negative_residual_anomaly';
    explanation = `Visible search-term spend exceeds campaign daily total by ${microsToMajor(decimalAbs(residualMicros))} ${params.currency}. Investigate grain or filter mismatch.`;
  } else if (BigInt(residualMicros) === 0n) {
    status = 'reconciled';
    explanation = 'Visible search-term spend matches compatible campaign totals exactly.';
  } else {
    status = 'residual_explained';
    explanation = `Residual ${microsToMajor(residualMicros)} ${params.currency} is unattributed to visible search terms (likely Google privacy/threshold withholding); kept separate rather than assigned to hidden queries.`;
  }

  return {
    visible_cost_micros: visibleMicros,
    campaign_cost_micros: campaignMicros,
    residual_cost_micros: residualMicros,
    visible_spend_major: microsToMajor(visibleMicros),
    campaign_spend_major: microsToMajor(campaignMicros),
    residual_spend_major: microsToMajor(residualMicros),
    visible_share: visibleShare,
    status,
    explanation,
  };
}

export function computeNgramUnionExposure(
  searchTermRows: Record<string, unknown>[],
  ngrams: string[]
): {
  unique_row_keys: string[];
  union_cost_micros: string;
  union_spend_major: string;
  union_conversions: string;
  per_ngram: Array<{ ngram: string; row_count: number; cost_micros: string }>;
} {
  const matchedKeys = new Set<string>();
  const matchedRows: Record<string, unknown>[] = [];
  const perNgram: Array<{ ngram: string; row_count: number; cost_micros: string }> = [];

  for (const ng of ngrams) {
    const needle = ng.toLocaleLowerCase('da-DK').trim();
    const hits: Record<string, unknown>[] = [];
    for (let i = 0; i < searchTermRows.length; i++) {
      const row = searchTermRows[i]!;
      const term = String(row['search_term_view.search_term'] ?? '').toLocaleLowerCase('da-DK');
      if (term.includes(needle)) {
        hits.push(row);
        const key = String(row['search_term_view.resource_name'] ?? `row_${i}`);
        if (!matchedKeys.has(key)) {
          matchedKeys.add(key);
          matchedRows.push(row);
        }
      }
    }
    perNgram.push({
      ngram: ng,
      row_count: hits.length,
      cost_micros: sumIntegerStrings(hits.map((h) => String(h['metrics.cost_micros'] ?? '0'))),
    });
  }

  const unionMicros = sumIntegerStrings(matchedRows.map((r) => String(r['metrics.cost_micros'] ?? '0')));
  return {
    unique_row_keys: Array.from(matchedKeys),
    union_cost_micros: unionMicros,
    union_spend_major: microsToMajor(unionMicros),
    union_conversions: sumDecimals(matchedRows.map((r) => String(r['metrics.conversions'] ?? '0'))),
    per_ngram: perNgram,
  };
}

export function computeConversionMaturity(lagRows: Record<string, unknown>[]): {
  status: 'mature' | 'provisional' | 'unknown';
  long_lag_share: string | null;
  total_conversions: string;
  estimated_maturity_days: number | null;
  reason: string;
} {
  if (lagRows.length === 0) {
    return { status: 'unknown', long_lag_share: null, total_conversions: '0', estimated_maturity_days: null, reason: 'No conversion_lag dataset available.' };
  }
  const total = sumDecimals(lagRows.map((r) => String(r['metrics.conversions'] ?? '0')));
  const longLagRows = lagRows.filter((r) => {
    const b = String(r['segments.conversion_lag_bucket'] ?? '');
    return !b.includes('LESS_THAN_ONE_DAY') && !b.includes('ONE_TO_TWO_DAYS');
  });
  const longLag = sumDecimals(longLagRows.map((r) => String(r['metrics.conversions'] ?? '0')));
  const share = safeRatio(longLag, total).value;
  if (share === null) {
    return { status: 'unknown', long_lag_share: null, total_conversions: total, estimated_maturity_days: null, reason: 'Zero conversions in lag distribution.' };
  }
  const hasSignificantLag = decimalCompare(share, '0.25') >= 0;
  return {
    status: hasSignificantLag ? 'provisional' : 'mature',
    long_lag_share: share,
    total_conversions: total,
    estimated_maturity_days: hasSignificantLag ? 14 : 3,
    reason: hasSignificantLag
      ? `${canonicalDecimal(Number(share) * 100)}% of conversions occur beyond 2 days; recent click dates are immature.`
      : 'Majority of observed conversions complete within 2 days.',
  };
}

export function decomposeCpaChange(before: DeliveryTotals, after: DeliveryTotals) {
  return {
    spend_delta: beforeAfterDelta(before.spend_major, after.spend_major),
    clicks_delta: beforeAfterDelta(before.clicks, after.clicks),
    conversions_delta: beforeAfterDelta(before.conversions, after.conversions),
    cpc_delta: before.avg_cpc && after.avg_cpc ? beforeAfterDelta(before.avg_cpc, after.avg_cpc) : null,
    cvr_delta: before.cvr && after.cvr ? beforeAfterDelta(before.cvr, after.cvr) : null,
    cpa_delta: before.cpa && after.cpa ? beforeAfterDelta(before.cpa, after.cpa) : null,
    residual_note: before.cpa && after.cpa ? `Delta CPA = ${decimalSub(after.cpa, before.cpa)} ${after.currency}` : 'CPA undefined on zero-conversion period',
  };
}
