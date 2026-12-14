import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { createDemoHarness, DEMO_SCOPE } from './helpers.ts';

test('T5: Business journal preserves null vs 0, deduplicates sources, flags overlaps, supersedes corrections, and enforces cohort compatibility', async () => {
  const h = await createDemoHarness();
  try {
    // 1. Import CSV v1 with null (empty value) vs literal 0, plus mature cohort counts
    const csvPath = join(h.rootDir, 'journal.csv');
    writeFileSync(
      csvPath,
      [
        'source_record_id,business_unit_id,customer_id,cohort_id,cohort_basis,period_start,period_end,observed_at,metric,metric_definition,value,unit,currency,attribution_scope,completeness,maturity,supersedes_entry_id',
        'crm-101,bu_nordic_skat,9001002003,leads-2026-10,lead_acquired,2026-10-01,2026-10-31,2026-12-01T10:00:00Z,qualified_leads,Sales accepted enquiries,48,count,,search_core,complete,mature,',
        'crm-102,bu_nordic_skat,9001002003,leads-2026-10,lead_acquired,2026-10-01,2026-10-31,2026-12-01T10:00:00Z,customers,Signed B2B clients,10,count,,search_core,complete,mature,',
        'crm-103,bu_nordic_skat,9001002003,leads-2026-11,lead_acquired,2026-11-01,2026-11-30,2026-12-01T10:00:00Z,customers,Signed B2B clients,,count,,search_core,partial,provisional,',
        'crm-104,bu_nordic_skat,9001002003,leads-2026-11,lead_acquired,2026-11-01,2026-11-30,2026-12-01T10:00:00Z,cancellations,Cancelled retainers,0,count,,search_core,complete,mature,',
      ].join('\n'),
      'utf8'
    );

    const imp = await dispatchTool(h.ctx, 'ads_journal', {
      workspace_id: h.workspaceId,
      request_id: 't5_imp_1',
      action: 'import',
      source_path: csvPath,
      scope: DEMO_SCOPE,
      commit_mode: 'all_valid',
    });
    assert.equal(imp.status, 'completed');
    const impData = imp.data as { accepted: Array<{ id: string; revision: number }> };
    assert.equal(impData.accepted.length, 4);

    // Re-importing identical CSV produces 4 duplicate no-ops and 0 new rows
    const impDup = await dispatchTool(h.ctx, 'ads_journal', {
      workspace_id: h.workspaceId,
      request_id: 't5_imp_dup',
      action: 'import',
      source_path: csvPath,
      scope: DEMO_SCOPE,
      commit_mode: 'all_valid',
    });
    assert.equal((impDup.data as { accepted: unknown[]; duplicate_rows: unknown[] }).accepted.length, 0);
    assert.equal((impDup.data as { duplicate_rows: unknown[] }).duplicate_rows.length, 4);

    // Verify null vs literal '0' preserved
    const listNov = await dispatchTool(h.ctx, 'ads_journal', {
      workspace_id: h.workspaceId,
      action: 'list',
      cohort_id: 'leads-2026-11',
    });
    const novEntries = (listNov.data as { entries: Array<{ body: { metric: string; value: string | null } }> }).entries;
    assert.equal(novEntries.find((e) => e.body.metric === 'customers')?.body.value, null, 'Empty CSV cell must remain null');
    assert.equal(novEntries.find((e) => e.body.metric === 'cancellations')?.body.value, '0', 'Literal 0 must remain "0"');

    // Correct customers count for leads-2026-10 from 10 -> 12 (supersedes prior entry while retaining history)
    const octCustEntryId = impData.accepted[1]!.id;
    const corr = await dispatchTool(h.ctx, 'ads_journal', {
      workspace_id: h.workspaceId,
      request_id: 't5_corr_1',
      action: 'correct',
      entry_ref: { id: octCustEntryId, revision: 1 },
      expected_revision: 1,
      reason: 'Two late contracts confirmed in CRM',
      replacement: {
        business_unit_id: 'bu_nordic_skat',
        customer_id: '9001002003',
        cohort_id: 'leads-2026-10',
        cohort_basis: 'lead_acquired',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        observed_at: '2026-12-05T10:00:00Z',
        metric: 'customers',
        metric_definition: 'Signed B2B clients',
        value: '12',
        unit: 'count',
        currency: null,
        attribution_scope: 'search_core',
        source: 'crm_correction',
        source_record_id: 'crm-102',
        source_version: 'v2',
        completeness: 'complete',
        maturity: 'mature',
      },
    });
    assert.equal(corr.status, 'completed');

    // Compatible mature close rate for leads-2026-10 = 12 / 48 = 0.25 (prior value 10 excluded!)
    const listOct = await dispatchTool(h.ctx, 'ads_journal', {
      workspace_id: h.workspaceId,
      action: 'list',
      cohort_id: 'leads-2026-10',
    });
    const octData = listOct.data as {
      superseded_count: number;
      close_rate_check: { compatible: boolean; close_rate: string | null; leads_total: string | null; customers_total: string | null };
    };
    assert.equal(octData.superseded_count, 1);
    assert.equal(octData.close_rate_check.compatible, true);
    assert.equal(octData.close_rate_check.customers_total, '12');
    assert.equal(octData.close_rate_check.close_rate, '0.25');

    // Add an overlapping period entry with a distinct cohort_id -> triggers overlap warning AND incompatible cross-cohort close rate
    const overlapAppend = await dispatchTool(h.ctx, 'ads_journal', {
      workspace_id: h.workspaceId,
      request_id: 't5_overlap',
      action: 'append',
      entries: [{
        expected_revision: 0,
        scope: DEMO_SCOPE,
        source_mode: 'imported',
        evidence_refs: [],
        body: {
          business_unit_id: 'bu_nordic_skat',
          customer_id: '9001002003',
          cohort_id: 'closed-in-oct-2026',
          cohort_basis: 'customer_acquired',
          period_start: '2026-10-15',
          period_end: '2026-10-31',
          observed_at: '2026-12-01T10:00:00Z',
          metric: 'customers',
          metric_definition: 'Signed B2B clients',
          value: '7',
          unit: 'count',
          currency: null,
          attribution_scope: 'search_core',
          source: 'finance_report',
          source_record_id: 'fin-99',
          completeness: 'complete',
          maturity: 'mature',
        },
      }],
    });
    assert.ok((overlapAppend.data as { overlap_warnings: unknown[] }).overlap_warnings.length >= 1, 'Overlapping period across distinct cohorts must warn');

    // Listing all cohorts refuses pairing incompatible cohorts into one close rate
    const listAll = await dispatchTool(h.ctx, 'ads_journal', { workspace_id: h.workspaceId, action: 'list' });
    const allClose = (listAll.data as { close_rate_check: { compatible: boolean; close_rate: string | null } }).close_rate_check;
    assert.equal(allClose.compatible, false);
    assert.equal(allClose.close_rate, null);
  } finally {
    h.cleanup();
  }
});
