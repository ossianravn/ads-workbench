import type { JournalEntryBody } from '../contracts/outcomes.ts';
import { JournalEntryBodySchema } from '../contracts/outcomes.ts';
import { parseCsvText } from '../providers/import/parser.ts';
import { canonicalDigest } from './canonical.ts';
import { canonicalDecimal, safeRatio, sumDecimals } from './decimal.ts';

export const JOURNAL_CSV_REQUIRED_COLUMNS = [
  'source_record_id',
  'business_unit_id',
  'customer_id',
  'cohort_id',
  'cohort_basis',
  'period_start',
  'period_end',
  'observed_at',
  'metric',
  'metric_definition',
  'value',
  'unit',
  'currency',
  'attribution_scope',
  'completeness',
  'maturity',
  'supersedes_entry_id',
] as const;

export interface ParsedJournalCsvRow {
  row_number: number;
  valid: boolean;
  entry?: JournalEntryBody;
  error?: string;
}

export function parseJournalCsv(csvText: string, defaultSource = 'csv_import'): {
  rows: ParsedJournalCsvRow[];
  missing_columns: string[];
} {
  const matrix = parseCsvText(csvText, ',');
  if (matrix.length === 0) return { rows: [], missing_columns: [...JOURNAL_CSV_REQUIRED_COLUMNS] };
  const headers = matrix[0]!.map((h) => h.trim());
  const missing = JOURNAL_CSV_REQUIRED_COLUMNS.filter((c) => !headers.includes(c));
  if (missing.length > 0) return { rows: [], missing_columns: missing };

  const idx = (name: string) => headers.indexOf(name);
  const rows: ParsedJournalCsvRow[] = [];

  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i]!;
    const cell = (name: string) => {
      const k = idx(name);
      return k >= 0 ? (cells[k] ?? '').trim() : '';
    };
    const rawVal = cell('value');
    const candidate = {
      business_unit_id: cell('business_unit_id'),
      customer_id: cell('customer_id') || null,
      cohort_id: cell('cohort_id'),
      cohort_basis: cell('cohort_basis'),
      period_start: cell('period_start'),
      period_end: cell('period_end'),
      observed_at: cell('observed_at'),
      metric: cell('metric'),
      metric_definition: cell('metric_definition'),
      value: rawVal === '' ? null : rawVal,
      unit: cell('unit'),
      currency: cell('currency') || null,
      attribution_scope: cell('attribution_scope'),
      source: defaultSource,
      source_record_id: cell('source_record_id') || null,
      source_version: cell('source_version') || null,
      completeness: cell('completeness'),
      maturity: cell('maturity'),
      supersedes_entry_id: cell('supersedes_entry_id') || null,
    };

    const parsed = JournalEntryBodySchema.safeParse(candidate);
    if (!parsed.success) {
      rows.push({
        row_number: i + 1,
        valid: false,
        error: parsed.error.issues.map((iss) => `${iss.path.join('.')}: ${iss.message}`).join('; '),
      });
    } else {
      rows.push({ row_number: i + 1, valid: true, entry: parsed.data });
    }
  }

  return { rows, missing_columns: [] };
}

export function journalDedupIdentity(entry: JournalEntryBody): string {
  return canonicalDigest({
    source: entry.source,
    source_record_id: entry.source_record_id ?? null,
    version_or_obs: entry.source_version ?? entry.observed_at,
    metric: entry.metric,
    metric_definition: entry.metric_definition,
    cohort_id: entry.cohort_id,
    business_unit_id: entry.business_unit_id,
    attribution_scope: entry.attribution_scope,
  });
}

export function journalPayloadDigest(entry: JournalEntryBody): string {
  return canonicalDigest({
    value: entry.value === null ? null : canonicalDecimal(entry.value),
    unit: entry.unit,
    currency: entry.currency ?? null,
    period_start: entry.period_start,
    period_end: entry.period_end,
    cohort_basis: entry.cohort_basis,
    completeness: entry.completeness,
    maturity: entry.maturity,
    supersedes_entry_id: entry.supersedes_entry_id ?? null,
  });
}

export interface OverlapWarning {
  metric: string;
  business_unit_id: string;
  attribution_scope: string;
  entry_a_id: string;
  entry_b_id: string;
  cohort_a: string;
  cohort_b: string;
  reason: string;
}

export function detectJournalOverlaps(
  activeEntries: Array<{ id: string; body: JournalEntryBody }>
): OverlapWarning[] {
  const warnings: OverlapWarning[] = [];
  for (let i = 0; i < activeEntries.length; i++) {
    for (let j = i + 1; j < activeEntries.length; j++) {
      const a = activeEntries[i]!;
      const b = activeEntries[j]!;
      if (
        a.body.business_unit_id !== b.body.business_unit_id ||
        a.body.metric !== b.body.metric ||
        a.body.attribution_scope !== b.body.attribution_scope
      ) {
        continue;
      }
      const periodsOverlap = a.body.period_start <= b.body.period_end && b.body.period_start <= a.body.period_end;
      if (periodsOverlap && a.body.cohort_id !== b.body.cohort_id) {
        warnings.push({
          metric: a.body.metric,
          business_unit_id: a.body.business_unit_id,
          attribution_scope: a.body.attribution_scope,
          entry_a_id: a.id,
          entry_b_id: b.id,
          cohort_a: a.body.cohort_id,
          cohort_b: b.body.cohort_id,
          reason: `Overlapping periods (${a.body.period_start}..${a.body.period_end} vs ${b.body.period_start}..${b.body.period_end}) for distinct cohorts without disjoint-population confirmation; do not sum naively.`,
        });
      }
    }
  }
  return warnings;
}

export function computeCompatibleCloseRate(params: {
  leadEntries: Array<{ id: string; revision: number; body: JournalEntryBody }>;
  customerEntries: Array<{ id: string; revision: number; body: JournalEntryBody }>;
}): {
  compatible: boolean;
  close_rate: string | null;
  leads_total: string | null;
  customers_total: string | null;
  selected_revisions: Array<{ id: string; revision: number }>;
  reason: string;
} {
  if (params.leadEntries.length === 0 || params.customerEntries.length === 0) {
    return {
      compatible: false,
      close_rate: null,
      leads_total: null,
      customers_total: null,
      selected_revisions: [],
      reason: 'Both lead and customer journal observations are required.',
    };
  }

  const leadCohorts = new Set(params.leadEntries.map((e) => `${e.body.cohort_id}|${e.body.cohort_basis}|${e.body.maturity}`));
  const custCohorts = new Set(params.customerEntries.map((e) => `${e.body.cohort_id}|${e.body.cohort_basis}|${e.body.maturity}`));
  const cohortsMatch = leadCohorts.size === 1 && custCohorts.size === 1 && Array.from(leadCohorts)[0] === Array.from(custCohorts)[0];

  const leadValues = params.leadEntries.map((e) => e.body.value);
  const custValues = params.customerEntries.map((e) => e.body.value);
  const leadsTotal = leadValues.some((v) => v === null) ? null : sumDecimals(leadValues as string[]);
  const custTotal = custValues.some((v) => v === null) ? null : sumDecimals(custValues as string[]);
  const selected = [...params.leadEntries, ...params.customerEntries].map((e) => ({ id: e.id, revision: e.revision }));

  if (!cohortsMatch) {
    return {
      compatible: false,
      close_rate: null,
      leads_total: leadsTotal,
      customers_total: custTotal,
      selected_revisions: selected,
      reason: 'Incompatible cohort_id, cohort_basis, or maturity between lead and customer observations; counts shown separately.',
    };
  }
  if (leadsTotal === null || custTotal === null) {
    return {
      compatible: false,
      close_rate: null,
      leads_total: leadsTotal,
      customers_total: custTotal,
      selected_revisions: selected,
      reason: 'Null (unknown) observation cannot be coerced to zero for close-rate calculation.',
    };
  }

  const ratio = safeRatio(custTotal, leadsTotal);
  return {
    compatible: true,
    close_rate: ratio.value,
    leads_total: leadsTotal,
    customers_total: custTotal,
    selected_revisions: selected,
    reason: ratio.value === null ? 'Zero leads denominator; close rate is null.' : 'Compatible cohort close rate computed deterministically.',
  };
}
