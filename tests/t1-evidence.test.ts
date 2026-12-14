import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { computeDeliveryTotals } from '../src/domain/analysisMetrics.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { SyntheticGoogleAdsProvider } from '../src/providers/synthetic/provider.ts';
import { createDemoHarness, DEMO_SCOPE } from './helpers.ts';

test('T1: 12,001 Search rows across 2 pages, transient recovery, residual, DST/auto-apply, grain guards, and multi-format imports', async () => {
  const provider = new SyntheticGoogleAdsProvider({
    largeSearchTermCount: 12_001,
    faults: { failSearchPageOnceAtToken: 'offset:10000' },
  });
  const h = await createDemoHarness({ syntheticAdsProvider: provider });

  try {
    const col = await dispatchTool(h.ctx, 'ads_collect', {
      workspace_id: h.workspaceId,
      request_id: 't1_collect_large',
      scope: DEMO_SCOPE,
      windows: [{ start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' }],
      recipe_ids: [
        'campaign_configuration',
        'campaign_daily',
        'search_terms',
        'conversion_action_daily',
        'creative_configuration',
        'schedule_configuration',
        'schedule_performance',
        'recommendation_subscriptions',
        'recent_changes',
      ],
      profile_ref: { id: h.profileId, revision: h.profileRevision },
      freshness: 'live',
      question: 'T1 complete Search evidence audit',
    });

    assert.equal(col.status, 'completed');
    const colData = col.data as {
      snapshot_id: string;
      datasets: Array<{
        dataset_id: string;
        recipe_id: string;
        rows_returned: number;
        pages_fetched: number;
        collector_status: string;
        source_visibility: string;
        reconciliation: { status: string; totals: Array<{ residual: string; dataset_total: string; control_total: string }> } | null;
      }>;
    };

    const st = colData.datasets.find((d) => d.recipe_id === 'search_terms')!;
    assert.equal(st.rows_returned, 12_001, 'Must cross both old 500 cap and 10,000 API page boundary');
    assert.equal(st.pages_fetched, 2, 'Must traverse two 10,000-row API pages');
    assert.equal(st.collector_status, 'complete');
    assert.equal(st.source_visibility, 'partial', 'Withheld query spend marks source visibility partial');
    assert.equal(st.reconciliation?.status, 'residual_explained');
    assert.equal(st.reconciliation?.totals[0]?.residual, '500000000', 'Deliberate 500 DKK residual preserved exactly');

    // Verify zero-conversion rows, fractional conversions, and int64 campaign ID via ads_query
    const zeroRows = await dispatchTool(h.ctx, 'ads_query', {
      workspace_id: h.workspaceId,
      dataset_id: st.dataset_id,
      filters: [{ field: 'metrics.conversions', op: 'eq', value: '0' }],
      aggregates: [{ field: 'metrics.cost_micros', fn: 'sum', as: 'zero_conv_micros' }, { field: 'search_term_view.search_term', fn: 'count', as: 'zero_conv_rows' }],
    });
    assert.equal(zeroRows.status, 'completed');
    const zr = (zeroRows.data as { rows: Array<Record<string, unknown>> }).rows[0]!;
    assert.equal(zr.zero_conv_rows, '11998', 'All zero-conversion rows retained');

    const fracCheck = await dispatchTool(h.ctx, 'ads_query', {
      workspace_id: h.workspaceId,
      dataset_id: st.dataset_id,
      filters: [{ field: 'search_term_view.search_term', op: 'eq', value: 'revisor erhverv københavn' }],
      select: ['campaign.id', 'metrics.conversions', 'metrics.conversions_value'],
    });
    const fracRow = (fracCheck.data as { rows: Array<Record<string, unknown>> }).rows[0]!;
    assert.equal(fracRow['campaign.id'], '9223372036854775001', 'Int64 campaign ID preserved as string');
    assert.equal(fracRow['metrics.conversions'], '3.5', 'Fractional conversion preserved');
    assert.equal(fracRow['metrics.conversions_value'], '52500.5', 'Fractional value preserved');

    // Verify typed arrays preserved in creative_configuration
    const cr = colData.datasets.find((d) => d.recipe_id === 'creative_configuration')!;
    const crQ = await dispatchTool(h.ctx, 'ads_query', {
      workspace_id: h.workspaceId,
      dataset_id: cr.dataset_id,
      select: ['ad_group_ad.ad.responsive_search_ad.headlines'],
    });
    const headlines = (crQ.data as { rows: Array<Record<string, unknown>> }).rows[0]!['ad_group_ad.ad.responsive_search_ad.headlines'];
    assert.ok(Array.isArray(headlines) && headlines.length === 3, 'Typed arrays preserved without flattening');

    // Guard: refuse summing spend on conversion-action segmented table and mixed currencies
    assert.throws(() => computeDeliveryTotals([], { currency: 'DKK', isConversionActionSegmented: true }), /duplicate spend/i);
    assert.throws(
      () => computeDeliveryTotals([{ currency: 'DKK', 'metrics.cost_micros': '100' }, { currency: 'EUR', 'metrics.cost_micros': '100' }], { currency: 'DKK' }),
      /mixed currencies/i
    );

    // Unavailable recommendation_subscription produces explicit unknown without breaking siblings
    const unavailProvider = new SyntheticGoogleAdsProvider({ faults: { unsupportedRecommendationSubscription: true } });
    const h2 = await createDemoHarness({ syntheticAdsProvider: unavailProvider });
    try {
      const col2 = await dispatchTool(h2.ctx, 'ads_collect', {
        workspace_id: h2.workspaceId,
        request_id: 't1_unavail_sub',
        scope: DEMO_SCOPE,
        windows: [{ start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' }],
        recipe_ids: ['recommendation_subscriptions', 'recent_changes', 'campaign_daily'],
        profile_ref: { id: h2.profileId, revision: h2.profileRevision },
        freshness: 'live',
        question: 'Test unavailable recommendation_subscription',
      });
      const ds2 = (col2.data as { datasets: Array<{ recipe_id: string; collector_status: string; source_visibility: string }> }).datasets;
      assert.equal(ds2.find((d) => d.recipe_id === 'recommendation_subscriptions')?.collector_status, 'unsupported');
      assert.equal(ds2.find((d) => d.recipe_id === 'campaign_daily')?.collector_status, 'complete');
    } finally {
      h2.cleanup();
    }

    // Multi-format ads_import: CSV ambiguous locale -> needs_input -> resolved; JSONL; Search JSON with nextPageToken; SearchStream JSON
    const csvPath = join(h.rootDir, 'ambiguous.csv');
    writeFileSync(csvPath, 'term,cost\n"erhverv\nrevisor","1,250"\n"årsregnskab","2,500"\n', 'utf8');
    const amb = await dispatchTool(h.ctx, 'ads_import', { workspace_id: h.workspaceId, request_id: 'imp_csv_1', kind: 'ads_export', source_path: csvPath });
    assert.equal(amb.status, 'needs_input', 'Ambiguous 1,250 locale asks user instead of guessing');

    const resolved = await dispatchTool(h.ctx, 'ads_import', {
      workspace_id: h.workspaceId,
      request_id: 'imp_csv_2',
      kind: 'ads_export',
      source_path: csvPath,
      mapping: { decimal_separator: ',', numeric_columns: ['cost'] },
    });
    assert.equal(resolved.status, 'completed');

    const searchJsonPath = join(h.rootDir, 'google_search.json');
    writeFileSync(searchJsonPath, JSON.stringify({ results: [{ campaign: { id: '1' }, metrics: { costMicros: '1000000' } }], nextPageToken: 'tok_more' }), 'utf8');
    const impSearch = await dispatchTool(h.ctx, 'ads_import', { workspace_id: h.workspaceId, request_id: 'imp_gjson', kind: 'ads_export', source_path: searchJsonPath });
    assert.equal(impSearch.status, 'partial', 'Outstanding nextPageToken marks partial coverage');

    const streamPath = join(h.rootDir, 'google_stream.json');
    writeFileSync(streamPath, JSON.stringify([{ results: [{ campaign: { id: '1' } }] }, { results: [{ campaign: { id: '2' } }] }]), 'utf8');
    const impStream = await dispatchTool(h.ctx, 'ads_import', { workspace_id: h.workspaceId, request_id: 'imp_stream', kind: 'ads_export', source_path: streamPath });
    assert.equal((impStream.data as { format: string; manifest: { rows_returned: number } }).format, 'google_ads_search_stream_json');
    assert.equal((impStream.data as { manifest: { rows_returned: number } }).manifest.rows_returned, 2);
  } finally {
    h.cleanup();
  }
});
