import type { CampaignSpecBody, EditorDeliveryBody, EditorObservation } from '../contracts/campaign.ts';
import { AppError } from '../contracts/errors.ts';
import { decimalMul, microsToMajor } from './decimal.ts';

export const DEFAULT_EXPORT_PROFILE_ID = 'google-ads-editor-tsv-utf16le-v1';
export const TARGET_EDITOR_VERSION = '2.8-baseline-unverified-live';

export interface ExportedEditorFile {
  file_name: string;
  family: string;
  import_context: string;
  content_utf16le_bom: Buffer;
  preview_utf8: string;
  row_mappings: Array<{
    row_number: number;
    entity_id: string;
    entity_family: string;
    expected_action: 'add' | 'update' | 'remove';
    intended_status: 'ENABLED' | 'PAUSED' | null;
  }>;
}

function escapeTsvCell(val: string): string {
  if (/[\t\r\n"]/.test(val)) {
    return `"${val.replaceAll('"', '""')}"`;
  }
  return val;
}

function encodeUtf16LeWithBom(tsvText: string): Buffer {
  const bom = Buffer.from([0xff, 0xfe]);
  const body = Buffer.from(tsvText, 'utf16le');
  return Buffer.concat([bom, body]);
}

function buildTsv(headers: string[], rows: string[][]): { preview: string; buffer: Buffer } {
  const lines = [
    headers.map(escapeTsvCell).join('\t'),
    ...rows.map((r) => r.map(escapeTsvCell).join('\t')),
  ];
  const text = `${lines.join('\r\n')}\r\n`;
  return { preview: text, buffer: encodeUtf16LeWithBom(text) };
}

function statusToEditor(s: 'ENABLED' | 'PAUSED'): string {
  return s === 'ENABLED' ? 'Enabled' : 'Paused';
}

function bidStrategyToEditor(s: string): string {
  switch (s) {
    case 'MANUAL_CPC': return 'Manual CPC';
    case 'MAXIMIZE_CLICKS': return 'Maximize clicks';
    case 'MAXIMIZE_CONVERSIONS': return 'Maximize conversions';
    case 'MAXIMIZE_CONVERSION_VALUE': return 'Maximize conversion value';
    default: return '';
  }
}

export function buildEditorExportFiles(params: {
  spec: CampaignSpecBody;
  exportProfileId: string;
  selectedEntityIds?: Set<string>;
}): {
  files: ExportedEditorFile[];
  mapping_doc: Record<string, unknown>;
  manual_setup_steps: string[];
  unsupported_planning_fields: string[];
} {
  if (params.exportProfileId !== DEFAULT_EXPORT_PROFILE_ID) {
    throw new AppError({
      code: 'UNSUPPORTED_CAPABILITY',
      message: `Unsupported export profile '${params.exportProfileId}'. Supported: ${DEFAULT_EXPORT_PROFILE_ID}`,
      retryable: false,
      operation: 'editor.export',
    });
  }

  const { spec, selectedEntityIds } = params;
  const include = (id: string) => !selectedEntityIds || selectedEntityIds.has(id);
  const campById = new Map(spec.entities.campaigns.map((c) => [c.entity_id, c]));
  const agById = new Map(spec.entities.ad_groups.map((ag) => [ag.entity_id, ag]));
  const files: ExportedEditorFile[] = [];
  const manualSteps: string[] = [];
  const unsupportedFields: string[] = [];

  // 1. Campaigns
  const campRows: string[][] = [];
  const campMap: ExportedEditorFile['row_mappings'] = [];
  const campHeaders = ['Campaign', 'Campaign type', 'Budget', 'Networks', 'Bid Strategy Type', 'Target CPA', 'Target ROAS', 'Maximum CPC bid limit', 'Campaign status', 'Language'];
  for (const c of spec.entities.campaigns) {
    if (!include(c.entity_id)) continue;
    if (c.budget.type !== 'average_daily') unsupportedFields.push(`${c.entity_id}:budget.type=${c.budget.type}`);
    if (c.bidding.strategy_type === 'OTHER_PLANNING_ONLY') {
      unsupportedFields.push(`${c.entity_id}:bidding.strategy_type=OTHER_PLANNING_ONLY`);
      manualSteps.push(`Configure bidding strategy manually for campaign '${c.name}'.`);
    }
    if (c.goal_ids.length > 0) {
      manualSteps.push(`Verify conversion goal assignment (${c.goal_ids.join(', ')}) for campaign '${c.name}' before posting.`);
    }
    const networks = c.networks.search_partners ? 'Google Search;Search Partners' : 'Google Search';
    const targetRoasPct = c.bidding.target_roas_ratio ? `${decimalMul(c.bidding.target_roas_ratio, '100', 2)}%` : '';
    campRows.push([
      c.name,
      'Search',
      microsToMajor(c.budget.amount.micros),
      networks,
      bidStrategyToEditor(c.bidding.strategy_type),
      c.bidding.target_cpa ? microsToMajor(c.bidding.target_cpa.micros) : '',
      targetRoasPct,
      c.bidding.max_cpc_bid_limit ? microsToMajor(c.bidding.max_cpc_bid_limit.micros) : '',
      statusToEditor(c.intended_status),
      c.languages.join(';'),
    ]);
    campMap.push({ row_number: campRows.length + 1, entity_id: c.entity_id, entity_family: 'campaign', expected_action: c.existing_resource_name ? 'update' : 'add', intended_status: c.intended_status });
  }
  if (campRows.length > 0) {
    const tsv = buildTsv(campHeaders, campRows);
    files.push({ file_name: '01-campaigns.tsv', family: 'campaigns', import_context: 'Account > Import > From file (Campaigns)', content_utf16le_bom: tsv.buffer, preview_utf8: tsv.preview, row_mappings: campMap });
  }

  // 2. Locations (one Location ID per row)
  const locRows: string[][] = [];
  const locMap: ExportedEditorFile['row_mappings'] = [];
  for (const c of spec.entities.campaigns) {
    if (!include(c.entity_id)) continue;
    for (const locId of c.geography.location_ids) {
      locRows.push([c.name, locId]);
      locMap.push({ row_number: locRows.length + 1, entity_id: c.entity_id, entity_family: 'location', expected_action: 'add', intended_status: null });
    }
    manualSteps.push(`Verify location option '${c.geography.location_option}' on campaign '${c.name}'.`);
  }
  if (locRows.length > 0) {
    const tsv = buildTsv(['Campaign', 'Location ID'], locRows);
    files.push({ file_name: '02-locations.tsv', family: 'locations', import_context: 'Locations > Make multiple changes', content_utf16le_bom: tsv.buffer, preview_utf8: tsv.preview, row_mappings: locMap });
  }

  // 3. Ad groups
  const agRows: string[][] = [];
  const agMap: ExportedEditorFile['row_mappings'] = [];
  for (const ag of spec.entities.ad_groups) {
    if (!include(ag.entity_id)) continue;
    const camp = campById.get(ag.campaign_entity_id);
    if (!camp) continue;
    agRows.push([camp.name, ag.name, ag.default_max_cpc ? microsToMajor(ag.default_max_cpc.micros) : '', statusToEditor(ag.intended_status)]);
    agMap.push({ row_number: agRows.length + 1, entity_id: ag.entity_id, entity_family: 'ad_group', expected_action: ag.existing_resource_name ? 'update' : 'add', intended_status: ag.intended_status });
  }
  if (agRows.length > 0) {
    const tsv = buildTsv(['Campaign', 'Ad group', 'Max CPC', 'Ad group status'], agRows);
    files.push({ file_name: '03-ad-groups.tsv', family: 'ad_groups', import_context: 'Ad groups > Make multiple changes', content_utf16le_bom: tsv.buffer, preview_utf8: tsv.preview, row_mappings: agMap });
  }

  // 4. Positive keywords
  const kwRows: string[][] = [];
  const kwMap: ExportedEditorFile['row_mappings'] = [];
  const matchMap = { BROAD: 'Broad', PHRASE: 'Phrase', EXACT: 'Exact' } as const;
  for (const kw of spec.entities.positive_keywords) {
    if (!include(kw.entity_id)) continue;
    const ag = agById.get(kw.ad_group_entity_id);
    const camp = ag ? campById.get(ag.campaign_entity_id) : undefined;
    if (!ag || !camp) continue;
    kwRows.push([camp.name, ag.name, kw.text, matchMap[kw.match_type], kw.max_cpc ? microsToMajor(kw.max_cpc.micros) : '', kw.final_url ?? '', statusToEditor(kw.intended_status)]);
    kwMap.push({ row_number: kwRows.length + 1, entity_id: kw.entity_id, entity_family: 'positive_keyword', expected_action: kw.existing_resource_name ? 'update' : 'add', intended_status: kw.intended_status });
  }
  if (kwRows.length > 0) {
    const tsv = buildTsv(['Campaign', 'Ad group', 'Keyword', 'Type', 'Max CPC', 'Final URL', 'Status'], kwRows);
    files.push({ file_name: '04-positive-keywords.tsv', family: 'positive_keywords', import_context: 'Keywords > Make multiple changes', content_utf16le_bom: tsv.buffer, preview_utf8: tsv.preview, row_mappings: kwMap });
  }

  // 5. Campaign exact negatives (per-campaign destination context per BUILD-09)
  const negRows: string[][] = [];
  const negMap: ExportedEditorFile['row_mappings'] = [];
  for (const neg of spec.entities.campaign_exact_negatives) {
    if (!include(neg.entity_id)) continue;
    const camp = campById.get(neg.campaign_entity_id);
    if (!camp) continue;
    negRows.push([camp.name, neg.text, 'Negative exact']);
    negMap.push({ row_number: negRows.length + 1, entity_id: neg.entity_id, entity_family: 'campaign_exact_negative', expected_action: neg.operation, intended_status: null });
  }
  if (negRows.length > 0) {
    const tsv = buildTsv(['Campaign', 'Keyword', 'Type'], negRows);
    files.push({ file_name: '05-campaign-negatives.tsv', family: 'campaign_exact_negatives', import_context: 'Keywords, Negative > Make multiple changes (Campaign-level destination)', content_utf16le_bom: tsv.buffer, preview_utf8: tsv.preview, row_mappings: negMap });
  }

  // 6. RSAs (Responsive search ads import context, with #Original support for existing-ad edits)
  const rsaHeaders: string[] = ['Campaign', 'Ad group'];
  const hasEdits = spec.entities.rsas.some((r) => Boolean(r.original_headlines_for_edit?.length));
  if (hasEdits) {
    rsaHeaders.push('Headline 1#Original', 'Headline 2#Original', 'Headline 3#Original');
  }
  for (let i = 1; i <= 15; i++) rsaHeaders.push(`Headline ${i}`, `Headline ${i} position`);
  for (let i = 1; i <= 4; i++) rsaHeaders.push(`Description ${i}`, `Description ${i} position`);
  rsaHeaders.push('Path 1', 'Path 2', 'Final URL', 'Status');

  const rsaRows: string[][] = [];
  const rsaMap: ExportedEditorFile['row_mappings'] = [];
  for (const rsa of spec.entities.rsas) {
    if (!include(rsa.entity_id)) continue;
    const ag = agById.get(rsa.ad_group_entity_id);
    const camp = ag ? campById.get(ag.campaign_entity_id) : undefined;
    if (!ag || !camp) continue;
    const row: string[] = [camp.name, ag.name];
    if (hasEdits) {
      row.push(rsa.original_headlines_for_edit?.[0] ?? '', rsa.original_headlines_for_edit?.[1] ?? '', rsa.original_headlines_for_edit?.[2] ?? '');
    }
    for (let i = 0; i < 15; i++) {
      const h = rsa.headlines[i];
      row.push(h?.text ?? '', h?.pin_position ? String(h.pin_position) : '');
    }
    for (let i = 0; i < 4; i++) {
      const d = rsa.descriptions[i];
      row.push(d?.text ?? '', d?.pin_position ? String(d.pin_position) : '');
    }
    row.push(rsa.path_1 ?? '', rsa.path_2 ?? '', rsa.final_urls[0] ?? '', statusToEditor(rsa.intended_status));
    rsaRows.push(row);
    rsaMap.push({ row_number: rsaRows.length + 1, entity_id: rsa.entity_id, entity_family: 'rsa', expected_action: rsa.existing_resource_name ? 'update' : 'add', intended_status: rsa.intended_status });
  }
  if (rsaRows.length > 0) {
    const tsv = buildTsv(rsaHeaders, rsaRows);
    files.push({ file_name: '06-responsive-search-ads.tsv', family: 'rsas', import_context: 'Ads > Responsive search ads > Make multiple changes', content_utf16le_bom: tsv.buffer, preview_utf8: tsv.preview, row_mappings: rsaMap });
  }

  return {
    files,
    mapping_doc: {
      export_profile_id: params.exportProfileId,
      encoding: 'UTF-16LE-BOM',
      delimiter: 'TAB',
      decimal_separator: '.',
      thousands_separator: 'none',
      currency: spec.currency,
      target_editor_version: TARGET_EDITOR_VERSION,
      live_editor_import_verified: false,
      files: files.map((f) => ({ file_name: f.file_name, family: f.family, import_context: f.import_context, row_count: f.row_mappings.length })),
    },
    manual_setup_steps: Array.from(new Set(manualSteps)),
    unsupported_planning_fields: unsupportedFields,
  };
}

export function reconcileEditorDelivery(
  current: EditorDeliveryBody,
  newObservations: EditorObservation[]
): EditorDeliveryBody {
  const allObservations = [...current.observations, ...newObservations];
  const latestByEntity = new Map<string, EditorObservation['row_outcomes'][number]>();
  for (const obs of allObservations) {
    for (const ro of obs.row_outcomes) {
      latestByEntity.set(`${ro.file_name}:${ro.row_number}:${ro.entity_id}`, ro);
    }
  }

  const counts = { expected: current.row_entity_map.length, added: 0, updated: 0, unchanged: 0, skipped: 0, error: 0, unknown: 0 };
  const remaining: string[] = [...current.manual_setup_steps];

  for (const expected of current.row_entity_map) {
    const hit = latestByEntity.get(`${expected.file_name}:${expected.row_number}:${expected.entity_id}`);
    if (!hit) {
      counts.unknown += 1;
      remaining.push(`Unobserved row ${expected.file_name}#${expected.row_number} (${expected.entity_id})`);
      continue;
    }
    counts[hit.outcome] += 1;
    if (hit.outcome === 'error' || hit.outcome === 'skipped') {
      remaining.push(`${hit.outcome.toUpperCase()} on ${expected.entity_id}: ${hit.diagnostic ?? 'review Editor diagnostic'}`);
    }
    if (expected.intended_status && hit.observed_status && expected.intended_status !== hit.observed_status) {
      remaining.push(`Status mismatch on ${expected.entity_id}: intended ${expected.intended_status}, observed ${hit.observed_status}`);
    }
  }

  const stageOrder = ['exported', 'imported', 'checked', 'posted', 'reconciled'] as const;
  let highestStage = current.stage;
  for (const obs of newObservations) {
    if (stageOrder.indexOf(obs.stage) > stageOrder.indexOf(highestStage)) {
      highestStage = obs.stage;
    }
  }

  return {
    ...current,
    stage: highestStage,
    observations: allObservations,
    reconciled_counts: counts,
    remaining_work: Array.from(new Set(remaining)),
  };
}
