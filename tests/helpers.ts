import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppContext, type AppContextOptions } from '../src/app/context.ts';
import { DEMO_SCOPE, seedDemoWorkspace } from '../src/app/demoService.ts';
import { dispatchTool } from '../src/mcp/dispatcher.ts';
import type { EvaluationSpec } from '../src/contracts/outcomes.ts';

export interface TempWorkspaceHarness {
  rootDir: string;
  dataDir: string;
  workspaceDir: string;
  ctx: AppContext;
  workspaceId: string;
  profileId: string;
  profileRevision: number;
  cleanup: () => void;
}

export async function createDemoHarness(opts: Partial<AppContextOptions> = {}): Promise<TempWorkspaceHarness> {
  const rootDir = mkdtempSync(join(tmpdir(), 'ads-wb-test-'));
  const dataDir = join(rootDir, 'plugin-data');
  const workspaceDir = join(rootDir, 'workspace');
  const ctx = new AppContext({ dataDir, ...opts });
  const openRes = await dispatchTool(ctx, 'ads_workspace', { action: 'open', path: workspaceDir });
  const workspaceId = (openRes.data as { workspace_id: string }).workspace_id;
  const seeded = await seedDemoWorkspace(ctx, workspaceId);

  return {
    rootDir,
    dataDir,
    workspaceDir,
    ctx,
    workspaceId,
    profileId: seeded.profile_id,
    profileRevision: seeded.profile_revision,
    cleanup: () => {
      ctx.closeAll();
      rmSync(rootDir, { recursive: true, force: true });
    },
  };
}

export function sampleEvaluationSpec(snapshotId: string | null = null): EvaluationSpec {
  return {
    goal_id: 'goal_qualified_b2b',
    mechanism: 'Exclude non-target queries so budget reallocates to qualified B2B accounting demand.',
    primary_metric: {
      name: 'qualified_leads',
      unit: 'count',
      definition: 'Sales-accepted B2B enquiries',
      required_source: 'business_journal',
    },
    secondary_metrics: [
      { name: 'spend_major', unit: 'DKK', definition: 'Compatible Search spend', required_source: 'campaign_daily' },
    ],
    baseline: {
      snapshot_id: snapshotId,
      window_description: '2026-11-01..2026-11-28',
      current_state_summary: 'Baseline before exact-negative exclusion',
    },
    method: 'descriptive',
    assumptions: ['Evaluate reallocation rather than assuming historical exposure equals realized savings.'],
    review_condition: {
      earliest_review_at: '2026-12-01T00:00:00Z',
      maturity_condition: 'Wait 14 days for B2B conversion lag maturity',
    },
    comparison: '28-day pre vs post compatible Search window + matched journal cohort',
    decision_conditions: {
      maintain: 'Excluded demand stays blocked and qualified CPL holds or improves',
      reverse: 'Qualified lead volume drops materially without confounding change',
    },
    confounders: ['Concurrent conversion goal changes', 'Seasonality'],
    required_evidence: ['followup_snapshot', 'journal_qualified_leads'],
  };
}

export { DEMO_SCOPE };
