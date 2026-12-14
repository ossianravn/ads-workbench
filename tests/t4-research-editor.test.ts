import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { EditorDeliveryBody, ValidationFinding } from '../src/contracts/campaign.ts';
import { computeEconomicScenario } from '../src/domain/economics.ts';
import { googleAdsCharLength } from '../src/domain/rsaValidation.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import { SyntheticCccProvider } from '../src/providers/ccc/syntheticCcc.ts';
import { createDemoHarness, sampleEvaluationSpec } from './helpers.ts';

test('T4: Async CCC reuse, null/filtered candidates, Danish/double-width RSA validation, SiteBrief, and UTF-16LE Editor export/reconcile', async () => {
  const ccc = new SyntheticCccProvider();
  const h = await createDemoHarness({ syntheticCccProvider: ccc });

  try {
    // 1. Reject invalid CCC combination (fit_filter=false + minimum_topic_fit)
    const badCcc = await dispatchTool(h.ctx, 'ads_research', {
      workspace_id: h.workspaceId,
      request_id: 't4_bad_ccc',
      action: 'start',
      request: {
        profile_id: h.profileId,
        profile_revision: h.profileRevision,
        question: 'Bad CCC flags',
        seed_topics: ['erhvervsrevisor'],
        seed_urls: [],
        country: 'Denmark',
        language: 'da',
        provider: 'ccc',
        source_families: ['autocomplete'],
        fit_filter: false,
        minimum_topic_fit: 80,
      },
    });
    assert.equal(badCcc.error?.code, 'INVALID_INPUT');

    // 2. Run async CCC research (duplicate seed deduplicated, dual listing retains fit_band:null + filtered_out)
    const res1 = await dispatchTool(h.ctx, 'ads_research', {
      workspace_id: h.workspaceId,
      request_id: 't4_res_1',
      action: 'start',
      request: {
        profile_id: h.profileId,
        profile_revision: h.profileRevision,
        question: 'Find Danish B2B accounting search opportunities',
        seed_topics: ['erhvervsrevisor', 'erhvervsrevisor'],
        seed_urls: ['https://example.dk/erhvervsraadgivning'],
        country: 'Denmark',
        language: 'da',
        provider: 'ccc',
        source_families: ['autocomplete', 'questions', 'related_searches', 'competitor_keywords'],
        fit_filter: true,
        minimum_topic_fit: 80,
      },
    });
    assert.equal(res1.status, 'completed');
    const rData = res1.data as { dataset_id: string; candidate_count: number; unclassified_count: number; filtered_out_count: number };
    assert.equal(ccc.startCallCount, 1, 'Duplicate seed collapsed to one upstream CCC run');
    assert.equal(rData.candidate_count, 5, 'All 5 candidates retrieved across paginated default + filtered_out passes');
    assert.equal(rData.unclassified_count, 1, 'fit_band:null record retained');
    assert.equal(rData.filtered_out_count, 1, 'filtered_out competitor candidate retained');

    // Repeating same request does NOT start a second paid CCC job
    const resRepeat = await dispatchTool(h.ctx, 'ads_research', {
      workspace_id: h.workspaceId,
      request_id: 't4_res_1',
      action: 'start',
      request: {
        profile_id: h.profileId,
        profile_revision: h.profileRevision,
        question: 'Find Danish B2B accounting search opportunities',
        seed_topics: ['erhvervsrevisor', 'erhvervsrevisor'],
        seed_urls: ['https://example.dk/erhvervsraadgivning'],
        country: 'Denmark',
        language: 'da',
        provider: 'ccc',
        source_families: ['autocomplete', 'questions', 'related_searches', 'competitor_keywords'],
        fit_filter: true,
        minimum_topic_fit: 80,
      },
    });
    assert.equal(resRepeat.status, 'completed');
    assert.equal(ccc.startCallCount, 1, 'Idempotent research request never duplicates upstream paid run');

    // Verify legacy intent mapped ('local' -> 'buy') & Search Partners provenance preserved
    const qCands = await dispatchTool(h.ctx, 'ads_query', { workspace_id: h.workspaceId, dataset_id: rData.dataset_id, limit: 20 });
    const rows = (qCands.data as { rows: Array<Record<string, unknown>> }).rows;
    const legacyRow = rows.find((r) => r.raw_intent === 'local')!;
    assert.equal(legacyRow.canonical_intent, 'buy');
    assert.equal(legacyRow.network, 'google_search_and_partners');

    // Unknown economics stay explicitly unknown
    const econ = computeEconomicScenario({ currency: 'DKK', lead_to_customer_rate: '0.25', customer_contribution: '36000' });
    assert.equal(econ.lead_value, '9000');
    assert.equal(econ.break_even_roas, null);

    // Double-width character counter test (CJK double-width + Danish NFC + combining mark)
    assert.equal(googleAdsCharLength('Årsregnskab æøå'), 15);
    assert.equal(googleAdsCharLength('e\u0301'), 1);
    assert.equal(googleAdsCharLength('日本語テスト'), 12);

    // Save CampaignSpec with Danish copy + claim gap + editorial preference + one double-width overflow -> validate 4 layers
    const saveSpec = await dispatchTool(h.ctx, 'ads_campaign', {
      workspace_id: h.workspaceId,
      request_id: 't4_spec_1',
      action: 'save',
      spec: {
        expected_revision: 0,
        source_mode: 'synthetic',
        evidence_refs: [{ dataset_id: rData.dataset_id }],
        body: {
          name: 'DK Erhvervsrevisor Launch',
          profile_id: h.profileId,
          profile_revision: h.profileRevision,
          opportunity_refs: [],
          currency: 'DKK',
          account_timezone: 'Europe/Copenhagen',
          target_customer_id: null,
          purpose: 'prepare',
          entities: {
            campaigns: [{
              entity_id: 'camp_1',
              channel_type: 'SEARCH',
              name: 'DK - Search - Erhvervsrevisor',
              intended_status: 'PAUSED',
              goal_ids: ['goal_qualified_b2b'],
              budget: { type: 'average_daily', amount: { micros: '1500000000', currency: 'DKK' } },
              bidding: { strategy_type: 'MAXIMIZE_CONVERSION_VALUE', target_roas_ratio: '4' },
              networks: { google_search: true, search_partners: false },
              geography: { location_ids: ['2208'], location_option: 'presence' },
              languages: ['da'],
            }],
            ad_groups: [{
              entity_id: 'ag_1',
              campaign_entity_id: 'camp_1',
              name: 'Årsregnskab Pris',
              intended_status: 'PAUSED',
              intent_summary: 'Commercial pricing intent for ApS annual accounts',
              offer_id: 'offer_erhverv',
              landing_page_url: 'https://example.dk/erhvervsraadgivning',
            }],
            positive_keywords: [{
              entity_id: 'kw_1',
              ad_group_entity_id: 'ag_1',
              text: 'erhvervsrevisor pris erhverv',
              match_type: 'EXACT',
              intended_status: 'PAUSED',
              source_refs: [{ dataset_id: rData.dataset_id }],
            }],
            campaign_exact_negatives: [{
              entity_id: 'neg_1',
              campaign_entity_id: 'camp_1',
              text: 'gratis rådgivning',
              match_type: 'EXACT',
              operation: 'add',
              rationale: 'Excluded free demand',
              collision_status: 'no_known_collision',
            }],
            rsas: [{
              entity_id: 'rsa_1',
              ad_group_entity_id: 'ag_1',
              intended_status: 'PAUSED',
              original_headlines_for_edit: ['Gammel Overskrift 1', 'Gammel Overskrift 2', 'Gammel Overskrift 3'],
              headlines: [
                { text: 'Fast pris på årsregnskab', pin_position: 1, claim_ids: ['claim_fast_pris'] },
                { text: 'Billigst revisor 100% garanti', pin_position: null, claim_ids: [] },
                { text: '日本語テスト広告タイトル長すぎる見出し', pin_position: null, claim_ids: [] },
              ],
              descriptions: [
                { text: 'Statsautoriseret rådgivning til danske virksomheder.', pin_position: null, claim_ids: ['claim_fast_pris'] },
                { text: 'Få svar inden for 24 timer på hverdage.', pin_position: null, claim_ids: ['claim_24h_svar'] },
              ],
              final_urls: ['https://example.dk/erhvervsraadgivning'],
              path_1: 'erhverv',
              path_2: 'pris',
              offer_id: 'offer_erhverv',
              message_refs: [],
            }],
            asset_briefs: [],
          },
          evaluation_spec: sampleEvaluationSpec(null),
          validation_findings: [],
          export_profile_id: 'google-ads-editor-tsv-utf16le-v1',
        },
      },
    });
    const specId = (saveSpec.data as { id: string }).id;

    const val1 = await dispatchTool(h.ctx, 'ads_campaign', {
      workspace_id: h.workspaceId,
      request_id: 't4_val_1',
      action: 'validate',
      spec_ref: { id: specId, revision: 1 },
      validation_scope: 'complete',
    });
    const byLayer = (val1.data as { findings_by_layer: Record<string, ValidationFinding[]> }).findings_by_layer;
    assert.ok(byLayer.structure!.some((f) => f.rule_id === 'RSA_HEADLINE_LEN'), 'Double-width overflow is a structure error');
    assert.ok(byLayer.claims!.some((f) => f.rule_id === 'CLAIM_PROOF_REQUIRED'), 'Unbacked 100% garanti is a claims review');
    assert.ok(byLayer.client_editorial!.some((f) => f.rule_id === 'BRAND_AVOIDED_TERM'), 'Avoided term billigst is client_editorial suggestion');

    // Fix structure error in rev 2, export UTF-16LE BOM TSV, and reconcile delivery observations
    const specBody = (saveSpec.data as { spec: { body: Record<string, unknown> } }).spec.body as {
      entities: { rsas: Array<{ headlines: Array<{ text: string; pin_position: number | null; claim_ids: string[] }> }> };
    };
    specBody.entities.rsas[0]!.headlines[2]!.text = 'Book uforpligtende møde';
    await dispatchTool(h.ctx, 'ads_campaign', {
      workspace_id: h.workspaceId,
      request_id: 't4_spec_2',
      action: 'save',
      spec: { id: specId, expected_revision: 1, source_mode: 'synthetic', evidence_refs: [{ dataset_id: rData.dataset_id }], body: specBody },
    });

    const outDir = join(h.rootDir, 'editor-export');
    const exp = await dispatchTool(h.ctx, 'ads_campaign', {
      workspace_id: h.workspaceId,
      request_id: 't4_exp_1',
      action: 'export',
      spec_ref: { id: specId, revision: 2 },
      export_profile_id: 'google-ads-editor-tsv-utf16le-v1',
      output_path: outDir,
    });
    assert.equal(exp.status, 'completed');
    const dlv = (exp.data as { delivery: EditorDeliveryBody; delivery_id: string }).delivery;
    assert.equal(dlv.stage, 'exported');
    assert.ok(existsSync(join(outDir, 'editor-mapping.json')));

    // Verify UTF-16LE BOM and Target ROAS 400% + Danish copy + #Original RSA columns
    const campBuf = readFileSync(join(outDir, '01-campaigns.tsv'));
    assert.equal(campBuf[0], 0xff);
    assert.equal(campBuf[1], 0xfe);
    const campText = campBuf.subarray(2).toString('utf16le');
    assert.ok(campText.includes('400%'), 'Target ROAS ratio 4 formats as 400%');
    assert.ok(campText.includes('1500'), 'Daily budget formatted in major DKK without thousands separators');

    const rsaText = readFileSync(join(outDir, '06-responsive-search-ads.tsv')).subarray(2).toString('utf16le');
    assert.ok(rsaText.includes('Headline 1#Original'));
    assert.ok(rsaText.includes('årsregnskab'));

    // Record Editor import observation and reconcile counts
    const recDlv = await dispatchTool(h.ctx, 'ads_campaign', {
      workspace_id: h.workspaceId,
      request_id: 't4_rec_dlv',
      action: 'record_delivery',
      delivery_ref: { id: dlv.delivery_id },
      expected_revision: 1,
      observations: [{
        stage: 'imported',
        observed_at: '2026-12-11T17:00:00Z',
        observer: 'user:manual-editor',
        editor_version: '2.8.1',
        file_digest: dlv.files[0]!.digest,
        row_outcomes: dlv.row_entity_map.map((rm) => ({
          file_name: rm.file_name,
          row_number: rm.row_number,
          entity_id: rm.entity_id,
          outcome: 'added' as const,
          ...(rm.intended_status ? { observed_status: rm.intended_status } : {}),
        })),
        evidence_refs: [],
      }],
    });
    const updatedDlv = (recDlv.data as { delivery: EditorDeliveryBody }).delivery;
    assert.equal(updatedDlv.stage, 'imported');
    assert.equal(updatedDlv.reconciled_counts.added, dlv.row_entity_map.length);
    assert.equal(updatedDlv.reconciled_counts.unknown, 0);

    // Save standalone SiteBrief
    const sb = await dispatchTool(h.ctx, 'ads_campaign', {
      workspace_id: h.workspaceId,
      request_id: 't4_sb',
      action: 'save_site_brief',
      brief: {
        expected_revision: 0,
        source_mode: 'synthetic',
        evidence_refs: [{ record_id: specId, revision: 2 }],
        body: {
          title: 'Align ApS pricing section with RSA promise',
          target_url: 'https://example.dk/erhvervsraadgivning',
          page_type: 'service_landing_page',
          affected_queries_and_intent: ['erhvervsrevisor pris erhverv (buy)'],
          ad_promise: 'Fast pris på årsregnskab og svar inden for 24 timer',
          offer_id: 'offer_erhverv',
          observed_problem: 'Pricing scope is below the fold on mobile',
          proposed_changes: [{ area: 'headline_message', description: 'Surface fixed-price ApS table above fold', expected_mechanism: 'Increases qualified B2B form starts' }],
          approved_claims: ['Fast pris på årsregnskab aftalt på forhånd'],
          mobile_form_consent_observations: ['Static inspection only; live browser consent check not run'],
          measurement_requirements: ['Track qualified B2B form submissions'],
          scope_boundaries: ['Copy and layout only; no backend billing changes'],
          acceptance_criteria: ['Above-the-fold fixed-price summary visible at 390px viewport', 'Form submits cleanly to thank-you state'],
        },
      },
    });
    assert.equal(sb.status, 'completed');
  } finally {
    h.cleanup();
  }
});
