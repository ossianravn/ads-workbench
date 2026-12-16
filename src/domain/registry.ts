import { DECISION_DATE, GOOGLE_ADS_API_VERSION, RULE_VERSIONS } from '../version.ts';

export interface SourceRuleEntry {
  id: string;
  version: string;
  kind: 'platform_constraint' | 'technical_diagnostic' | 'business_preference' | 'heuristic' | 'migration';
  source_url: string;
  checked_at: string;
  effective_from: string | null;
  effective_to: string | null;
  api_versions: string[];
  affected_scope: string;
  implementation_module: string;
  scenario_ids: string[];
  notes: string;
}

export interface ExtensionDescriptor {
  id: string;
  version: string;
  title: string;
  providers: string[];
  campaign_types: string[];
  operations: Array<{ id: string; mode: 'read' | 'prepare' | 'execute' | 'verify' }>;
  required_configuration: string;
  state: 'available' | 'unavailable' | 'unknown';
  reason: string;
}

export const SOURCE_RULE_REGISTRY: SourceRuleEntry[] = [
  {
    id: 'MEAS-01',
    version: RULE_VERSIONS['MEAS-01']!,
    kind: 'technical_diagnostic',
    source_url: 'https://developers.google.com/google-ads/api/docs/conversions/goals/overview',
    checked_at: DECISION_DATE,
    effective_from: null,
    effective_to: null,
    api_versions: [GOOGLE_ADS_API_VERSION],
    affected_scope: 'SEARCH',
    implementation_module: 'src/domain/analysisControls.ts',
    scenario_ids: ['T2'],
    notes: 'Resolves customer defaults, campaign overrides, and custom-goal membership before performance judgments.',
  },
  {
    id: 'MEAS-03',
    version: RULE_VERSIONS['MEAS-03']!,
    kind: 'technical_diagnostic',
    source_url: 'https://developers.google.com/google-ads/api/docs/conversions/reporting',
    checked_at: DECISION_DATE,
    effective_from: null,
    effective_to: null,
    api_versions: [GOOGLE_ADS_API_VERSION],
    affected_scope: 'SEARCH',
    implementation_module: 'src/domain/analysisControls.ts',
    scenario_ids: ['T2'],
    notes: 'Separates interaction vs conversion date bases and evaluates lag maturity.',
  },
  {
    id: 'INT-02',
    version: RULE_VERSIONS['INT-02']!,
    kind: 'platform_constraint',
    source_url: 'https://support.google.com/google-ads/answer/2453972?hl=en',
    checked_at: DECISION_DATE,
    effective_from: null,
    effective_to: null,
    api_versions: [GOOGLE_ADS_API_VERSION],
    affected_scope: 'SEARCH',
    implementation_module: 'src/domain/negativeMatch.ts',
    scenario_ids: ['T2', 'T3'],
    notes: 'Exact negative matching preserves word order, accents, punctuation; local checks classify confirmed vs potential collisions.',
  },
  {
    id: 'AUTO-01',
    version: RULE_VERSIONS['AUTO-01']!,
    kind: 'technical_diagnostic',
    source_url: 'https://developers.google.com/google-ads/api/docs/recommendations?hl=en',
    checked_at: DECISION_DATE,
    effective_from: null,
    effective_to: null,
    api_versions: [GOOGLE_ADS_API_VERSION],
    affected_scope: 'SEARCH',
    implementation_module: 'src/domain/analysisControls.ts',
    scenario_ids: ['T1'],
    notes: 'Reads recommendation_subscription and attributable ChangeEvent entries without treating enablement as an automatic defect.',
  },
  {
    id: 'AI-01',
    version: RULE_VERSIONS['AI-01']!,
    kind: 'technical_diagnostic',
    source_url: 'https://developers.google.com/google-ads/api/docs/campaigns/ai-max-for-search-campaigns/ai-max-reporting?hl=en',
    checked_at: DECISION_DATE,
    effective_from: null,
    effective_to: null,
    api_versions: [GOOGLE_ADS_API_VERSION],
    affected_scope: 'SEARCH_AI_MAX',
    implementation_module: 'src/domain/analysisControls.ts',
    scenario_ids: ['T6'],
    notes: 'Evaluates independent AI Max sub-settings and preserves non-additive search-term vs combination report grains.',
  },
  {
    id: 'MIG-01',
    version: RULE_VERSIONS['MIG-01']!,
    kind: 'migration',
    source_url: 'https://developers.google.com/google-ads/api/docs/deprecations',
    checked_at: DECISION_DATE,
    effective_from: '2027-01-04',
    effective_to: '2027-02-28',
    api_versions: [GOOGLE_ADS_API_VERSION],
    affected_scope: 'SEARCH',
    implementation_module: 'src/domain/analysisControls.ts',
    scenario_ids: ['T2', 'T6'],
    notes: 'Tracks Search manual-language-targeting guidance (4 Jan 2027) and DSA/call-only February 2027 transition checks.',
  },
  {
    id: 'rsa_validator',
    version: RULE_VERSIONS.rsa_validator!,
    kind: 'platform_constraint',
    source_url: 'https://support.google.com/google-ads/answer/7684791?hl=en',
    checked_at: DECISION_DATE,
    effective_from: null,
    effective_to: null,
    api_versions: [GOOGLE_ADS_API_VERSION],
    affected_scope: 'SEARCH_RSA',
    implementation_module: 'src/domain/rsaValidation.ts',
    scenario_ids: ['T4'],
    notes: '3-15 headlines (<=30 double-width chars), 2-4 descriptions (<=90), 15-char paths, pinning semantics.',
  },
];

export const EXTENSION_REGISTRY: ExtensionDescriptor[] = [
  {
    id: 'portfolio-triage',
    version: '0.1.0-ext',
    title: 'Portfolio and branch triage',
    providers: ['google_ads'],
    campaign_types: ['SEARCH'],
    operations: [{ id: 'portfolio.triage', mode: 'read' }],
    required_configuration: 'Separately released portfolio-triage module',
    state: 'unavailable',
    reason: 'Core v0.1 stores the account/business-unit registry; multi-account portfolio triage is a separately released extension (EXT-02).',
  },
  {
    id: 'pmax-shopping-diagnostics',
    version: '0.1.0-ext',
    title: 'Performance Max, Shopping, Demand Gen, Display and Video modules',
    providers: ['google_ads', 'merchant_center'],
    campaign_types: ['PERFORMANCE_MAX', 'SHOPPING', 'DEMAND_GEN', 'DISPLAY', 'VIDEO'],
    operations: [{ id: 'non_search.diagnose', mode: 'read' }],
    required_configuration: 'Separately released campaign-type diagnostic module',
    state: 'unavailable',
    reason: 'Core v0.1 provides inventory coverage for non-Search campaign types; deeper diagnostic modules are extensions (EXT-03..05).',
  },
  {
    id: 'browser-measurement-cu',
    version: '0.1.0-ext',
    title: 'Open Computer Use & live browser/consent measurement',
    providers: ['open_cu', 'browser_instrumentation'],
    campaign_types: ['SEARCH'],
    operations: [
      { id: 'cu.desktop_observe', mode: 'read' },
      { id: 'cu.editor_automate', mode: 'execute' },
      { id: 'browser.consent_network_diagnose', mode: 'read' },
    ],
    required_configuration: 'Optional open-cu companion and separate browser/network instrumentation',
    state: 'unavailable',
    reason: 'Optional companion not configured in core v0.1; manual Editor import and static/account tracking checks remain available (EXT-06..07).',
  },
  {
    id: 'gsc-ga4-competitors-planner',
    version: '0.1.0-ext',
    title: 'GSC, GA4, Ads Transparency archive and Keyword Planner connectors',
    providers: ['gsc', 'ga4', 'ads_transparency_eea', 'google_ads_planner'],
    campaign_types: ['SEARCH'],
    operations: [{ id: 'context.connectors', mode: 'read' }],
    required_configuration: 'Optional context provider connectors',
    state: 'unavailable',
    reason: 'Core v0.1 supports Creative Content Cloud, paid-search evidence, keyword files and structured imports (EXT-08..10).',
  },
  {
    id: 'wider-mutations-data-manager',
    version: '0.1.0-ext',
    title: 'Wider mutations, native experiment creation, CRM Data Manager and hosted scheduling',
    providers: ['google_ads', 'data_manager'],
    campaign_types: ['SEARCH'],
    operations: [
      { id: 'ads.wider_mutate', mode: 'execute' },
      { id: 'data_manager.ingest', mode: 'execute' },
    ],
    required_configuration: 'Separately released mutation/connector modules',
    state: 'unavailable',
    reason: 'Core v0.1 executes only campaign-scoped exact Search negatives and receipt-owned compensation (EXT-11..16).',
  },
];
