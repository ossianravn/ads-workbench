import { randomUUID } from 'node:crypto';
import type { Scope } from '../contracts/common.ts';
import type { AuthorityGrant, ChangeSetBody } from '../contracts/execution.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import {
  SYNTHETIC_CAMPAIGN_AIMAX_ID,
  SYNTHETIC_CAMPAIGN_SEARCH_ID,
  SYNTHETIC_CUSTOMER_ID,
  SYNTHETIC_MANAGER_ID,
} from '../providers/synthetic/configFixtures.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import { METHOD_RECIPES } from '../domain/recipesMethod.ts';
import { OVERVIEW_RECIPES } from '../domain/recipesOverview.ts';
import { ROUND_RECIPES } from '../domain/recipesRound.ts';
import type { AppContext } from './context.ts';
import { handleAccounts, handleProfile, handleWorkspace } from './workspaceService.ts';

/** The window the synthetic scenario has data for, and the recipes it answers. */
export const DEMO_WINDOW = { start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' } as const;
export const DEMO_GOAL_ID = 'goal_qualified_b2b';
export const DEMO_RECIPE_IDS = [
  'campaign_configuration',
  'targeting_configuration',
  'schedule_configuration',
  'ad_group_keyword_configuration',
  'conversion_configuration', 'campaign_conversion_goals', 'custom_conversion_goals', 'conversion_actions',
  'negative_configuration',
  'creative_configuration',
  'recommendation_subscriptions',
  'campaign_daily',
  'conversion_action_daily',
  'search_terms',
  'conversion_lag',
  'delivery_mix',
  'schedule_performance',
  'search_delivery_constraints',
  'landing_page_performance',
  'recent_changes',
  'ai_max_combinations',
  'ai_max_expanded_urls',
  ...Object.keys(OVERVIEW_RECIPES),
  ...Object.keys(METHOD_RECIPES),
  ...Object.keys(ROUND_RECIPES),
];

export const DEMO_SCOPE: Scope = {
  connection_id: 'synthetic-default',
  customer_id: SYNTHETIC_CUSTOMER_ID,
  login_customer_id: SYNTHETIC_MANAGER_ID,
  business_unit_id: 'bu_nordic_skat',
};

export function buildDemoProfileBody(): AccountProfileBody {
  return {
    account: {
      customer_id: SYNTHETIC_CUSTOMER_ID,
      name: 'Nordic Skat & Revision ApS (Synthetic)',
      timezone: 'Europe/Copenhagen',
      currency: 'DKK',
      manager_path: [SYNTHETIC_MANAGER_ID, SYNTHETIC_CUSTOMER_ID],
      connection_id: 'synthetic-default',
      login_customer_id: SYNTHETIC_MANAGER_ID,
    },
    business_unit: {
      id: 'bu_nordic_skat',
      name: 'Nordic Skat & Revision ApS',
      type: 'lead_gen',
      account_ids: [SYNTHETIC_CUSTOMER_ID],
      campaign_ids: [SYNTHETIC_CAMPAIGN_SEARCH_ID, SYNTHETIC_CAMPAIGN_AIMAX_ID],
    },
    offers: [
      {
        id: 'offer_erhverv',
        name: 'Erhvervsrevision & Årsregnskab for ApS',
        audience: 'Danske ApS-virksomheder med 2–50 ansatte',
        customer_need: 'Pålideligt årsregnskab og skatterådgivning til fast pris',
        fulfilment_geography: ['Denmark'],
        excluded_demand: ['gratis', 'studiejob', 'jobansøgning'],
        proof_refs: [],
      },
    ],
    goals: [
      {
        goal_id: 'goal_qualified_b2b',
        name: 'Kvalificerede B2B-forespørgsler',
        business_metric: 'qualified_leads',
        unit: 'count',
        ads_action_resources: [`customers/${SYNTHETIC_CUSTOMER_ID}/conversionActions/101`],
        custom_goal_resources: [`customers/${SYNTHETIC_CUSTOMER_ID}/customConversionGoals/901`],
        owner_customer_id: SYNTHETIC_CUSTOMER_ID,
        primary_objective: true,
      },
    ],
    economics: {
      close_rate: { value: '0.25', origin: 'user', evidence_refs: [], reason: 'Historical B2B close rate supplied by owner' },
      customer_value: { value: { micros: '36000000000', currency: 'DKK' }, origin: 'user', evidence_refs: [], reason: '12-month recurring accounting retainer' },
      customer_horizon_months: { value: 12, origin: 'user', evidence_refs: [] },
    },
    constraints: {
      monthly_budget: { micros: '45000000000', currency: 'DKK' },
      locations: ['Denmark'],
      languages: ['da'],
    },
    brand: {
      language: 'da',
      tone: 'Faglig, rolig og konkret',
      mandatory_disclosures: [],
      allowed_claims: [
        {
          id: 'claim_fast_pris',
          statement: 'Fast pris på årsregnskab aftalt på forhånd',
          evidence_refs: [{ record_id: 'profile_demo' }],
        },
        {
          id: 'claim_24h_svar',
          statement: 'Svar inden for 24 timer på hverdage',
          evidence_refs: [{ record_id: 'profile_demo' }],
        },
      ],
      preferred_terms: ['fast pris', 'erhvervsrevisor'],
      avoided_terms: ['billigst', 'garanteret succes'],
    },
    landing_pages: [
      {
        url: 'https://example.dk/erhvervsraadgivning',
        offer_ids: ['offer_erhverv'],
        goal_ids: ['goal_qualified_b2b'],
        known_limitations: [],
        source_observations: [],
      },
    ],
    exceptions: [],
  };
}

export async function seedDemoWorkspace(ctx: AppContext, workspaceId: string): Promise<{
  workspace_id: string;
  scope: Scope;
  profile_id: string;
  profile_revision: number;
  scenario: string;
}> {
  await handleAccounts(ctx, { workspace_id: workspaceId, connection_id: 'synthetic-default', refresh: true });
  await handleWorkspace(ctx, {
    action: 'select_account',
    workspace_id: workspaceId,
    request_id: `demo_select_${Date.now()}`,
    scope: DEMO_SCOPE,
  });

  const ws = ctx.requireWorkspace(workspaceId);
  const existingProfile = ws.records.getRevision('profile', 'profile_demo');
  if (existingProfile && canonicalDigest(existingProfile.body) === canonicalDigest(buildDemoProfileBody())) {
    // Seeding again changes nothing: reuse the saved profile instead of stacking identical revisions.
    return {
      workspace_id: workspaceId,
      scope: DEMO_SCOPE,
      profile_id: existingProfile.id,
      profile_revision: existingProfile.revision,
      scenario: 'search-v1',
    };
  }
  const profRes = await handleProfile(ctx, {
    action: 'upsert',
    workspace_id: workspaceId,
    request_id: `demo_profile_${Date.now()}`,
    profile: {
      id: 'profile_demo',
      expected_revision: existingProfile?.revision ?? 0,
      scope: DEMO_SCOPE,
      source_mode: 'synthetic',
      evidence_refs: [],
      body: buildDemoProfileBody(),
    },
  });
  const data = profRes.data as { id: string; revision: number };
  return {
    workspace_id: workspaceId,
    scope: DEMO_SCOPE,
    profile_id: data.id,
    profile_revision: data.revision,
    scenario: 'search-v1',
  };
}

/** ads_workspace(action: "seed_demo"): the chat-side way to set up the synthetic account. */
export async function handleSeedDemo(
  ctx: AppContext,
  input: { workspace_id: string; scenario?: 'search-v1' }
): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);
  const selected = ws.getSelectedScope();
  if (selected && selected.connection_id !== DEMO_SCOPE.connection_id) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Workspace ${ws.workspaceId} has account ${selected.customer_id} selected on connection '${selected.connection_id}'. Seeding the demo would switch it to the synthetic account, so open a separate scratch workspace for the demo with ads_workspace(open, path).`,
      retryable: false,
      operation: 'ads_workspace.seed_demo',
      scope: selected,
    });
  }

  const seeded = await seedDemoWorkspace(ctx, ws.workspaceId);
  const profileRef = { id: seeded.profile_id, revision: seeded.profile_revision };
  return okEnvelope({
    workspace_id: ws.workspaceId,
    summary: `Seeded synthetic demo '${seeded.scenario}': account ${seeded.scope.customer_id} (Nordic Skat & Revision ApS) is selected and business profile ${profileRef.id} rev ${profileRef.revision} is saved.`,
    source_modes: ['synthetic'],
    data: {
      scenario: seeded.scenario,
      scope: seeded.scope,
      profile_ref: profileRef,
      goal_id: DEMO_GOAL_ID,
      suggested_collect: {
        scope: seeded.scope,
        profile_ref: profileRef,
        windows: [DEMO_WINDOW],
        recipe_ids: DEMO_RECIPE_IDS,
        freshness: 'live',
      },
    },
    refs: [{ record_id: profileRef.id, revision: profileRef.revision }],
    limitations: ['Synthetic data: every figure, finding and execution receipt in this workspace is simulated.'],
    next_actions: [
      { action: 'ads_collect', reason: 'Collect the demo evidence with data.suggested_collect (add request_id and question).' },
      { action: 'ads_analyze', reason: `Then audit the snapshot with profile_ref and goal_id '${DEMO_GOAL_ID}'.` },
      { action: 'ads_overview', reason: 'Or draw the snapshot as an overview page with charts.' },
    ],
  });
}

export function grantLocalPlanAuthority(params: {
  ctx: AppContext;
  workspaceId: string;
  planId: string;
  planRevision: number;
  planDigest: string;
  origin?: AuthorityGrant['origin'];
  issuer?: string;
  allowedConflictIds?: string[];
}): AuthorityGrant {
  const ws = params.ctx.requireWorkspace(params.workspaceId);
  const planRec = ws.records.getRevision<ChangeSetBody>('change_set', params.planId, params.planRevision);
  if (!planRec) {
    throw new Error(`Plan not found: ${params.planId}@r${params.planRevision}`);
  }
  if (planRec.body.canonical_digest !== params.planDigest) {
    throw new Error(`Digest mismatch: expected ${planRec.body.canonical_digest}, got ${params.planDigest}`);
  }
  const opTypes = Array.from(new Set(planRec.body.ordered_operations.map((o) => o.type)));
  const grant: AuthorityGrant = {
    authority_ref: `auth_${randomUUID().slice(0, 12)}`,
    origin: params.origin ?? 'local_user_grant',
    issuer: params.issuer ?? 'cli:plan-authorize',
    task_or_grant_ref: `plan:${planRec.id}@r${planRec.revision}`,
    scope: planRec.body.scope,
    operation_types: opTypes,
    plan_id: planRec.id,
    plan_revision: planRec.revision,
    plan_digest: planRec.body.canonical_digest,
    ...(params.allowedConflictIds ? { allowed_conflict_ids: params.allowedConflictIds } : {}),
    granted_at: new Date().toISOString(),
  };
  return params.ctx.dataStore.saveAuthorityGrant(grant);
}
