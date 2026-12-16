import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AppContext } from '../src/app/context.ts';
import { grantLocalPlanAuthority } from '../src/app/demoService.ts';
import { SYNTHETIC_CAMPAIGN_SEARCH_ID, SYNTHETIC_CUSTOMER_ID } from '../src/providers/synthetic/configFixtures.ts';
import { DEMO_SCOPE, sampleEvaluationSpec } from './helpers.ts';

const ROOT = resolve(import.meta.dirname, '..');
const PORTABLE_PKG = join(ROOT, 'dist', 'portable', 'ads-workbench');
const CLAUDE_PKG = join(ROOT, 'dist', 'claude', 'ads-workbench');

async function callMcpTool(client: Client, name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  const structured = res.structuredContent as Record<string, unknown>;
  assert.ok(structured && structured.schema_version === '1.0', `Tool ${name} must return structuredContent ResultEnvelope`);
  return { raw: res, env: structured };
}

test('T8 + PKG-025 + MCP-03: Packaged stdio MCP launches from path with spaces, runs full demo lifecycle, and survives package update', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'ads wb space test '));
  const installDirV1 = join(tempRoot, 'Installed Plugins', 'Ads Workbench v1');
  const installDirV2 = join(tempRoot, 'Installed Plugins', 'Ads Workbench v2');
  const dataDir = join(tempRoot, 'Plugin Data Dir');
  const workspaceDir = join(tempRoot, 'Client Workspace Dir');

  cpSync(PORTABLE_PKG, installDirV1, { recursive: true });
  cpSync(PORTABLE_PKG, installDirV2, { recursive: true });

  // Mark packaged manifest & server read-only (PKG-025 step 2)
  chmodSync(join(installDirV1, 'plugin.json'), 0o444);
  chmodSync(join(installDirV1, 'runtime', 'server.mjs'), 0o444);

  try {
    // 1. Verify CLI works against the built bundle with zero credentials (RT-12)
    const openCli = JSON.parse(
      execFileSync(process.execPath, [join(installDirV1, 'runtime', 'cli.mjs'), '--data-dir', dataDir, '--json', 'workspace', 'open', '--path', workspaceDir], {
        encoding: 'utf8',
      })
    ) as { status: string; data: { workspace_id: string } };
    assert.equal(openCli.status, 'completed');
    const wsId = openCli.data.workspace_id;

    const demoCli = JSON.parse(
      execFileSync(process.execPath, [join(installDirV1, 'runtime', 'cli.mjs'), '--data-dir', dataDir, '--json', 'demo', '--workspace', wsId, '--scenario', 'search-v1'], {
        encoding: 'utf8',
      })
    ) as { status: string; source_modes: string[]; data: { profile_id: string; profile_revision: number } };
    assert.equal(demoCli.status, 'completed');
    assert.deepEqual(demoCli.source_modes, ['synthetic']);

    // 2. Connect real MCP Client over stdio to built runtime/server.mjs from path with spaces
    const transport1 = new StdioClientTransport({
      command: process.execPath,
      args: [join(installDirV1, 'runtime', 'server.mjs'), '--data-dir', dataDir],
      cwd: installDirV1,
    });
    const client1 = new Client({ name: 't8-test-host-1', version: '1.0.0' });
    await client1.connect(transport1);

    let savedFindingId = '';
    let savedExecId = '';
    try {
      const listed = await client1.listTools();
      assert.equal(listed.tools.length, 22, 'Must expose exactly 22 core MCP tools');
      for (const tool of listed.tools) {
        assert.equal(tool.inputSchema.type, 'object', `Tool ${tool.name} inputSchema must be top-level object`);
        assert.ok(tool.outputSchema, `Tool ${tool.name} must publish outputSchema`);
      }
      const execTool = listed.tools.find((t) => t.name === 'ads_execute')!;
      assert.equal(execTool.annotations?.destructiveHint, true);
      const queryTool = listed.tools.find((t) => t.name === 'ads_query')!;
      assert.equal(queryTool.annotations?.readOnlyHint, true);

      // Invalid input returns structured isError envelope (MCP-03)
      const badCall = await callMcpTool(client1, 'ads_workspace', { action: 'get' });
      assert.equal(badCall.raw.isError, true);
      assert.equal((badCall.env.error as { code: string }).code, 'INVALID_INPUT');

      // Full T8 synthetic flow over stdio MCP: open -> doctor -> collect -> analyze -> finding -> plan -> execute -> journal -> evaluate -> artifact -> next
      await callMcpTool(client1, 'ads_workspace', { action: 'open', path: workspaceDir });
      // Seeding from chat (the README demo prompt) gives the CLI's result without a new profile revision
      const seeded = await callMcpTool(client1, 'ads_workspace', { action: 'seed_demo', workspace_id: wsId });
      assert.deepEqual((seeded.env.data as { profile_ref: unknown }).profile_ref, { id: demoCli.data.profile_id, revision: demoCli.data.profile_revision });
      const doc = await callMcpTool(client1, 'ads_doctor', { workspace_id: wsId, scope: DEMO_SCOPE, probe: 'read' });
      assert.equal(doc.env.status, 'completed');
      assert.deepEqual(doc.env.source_modes, ['synthetic']);

      const col = await callMcpTool(client1, 'ads_collect', {
        workspace_id: wsId,
        request_id: 't8_col',
        scope: DEMO_SCOPE,
        windows: [{ start: '2026-11-01', end: '2026-11-28', date_basis: 'interaction' }],
        recipe_ids: [
          'campaign_configuration',
          'targeting_configuration',
          'schedule_configuration',
          'ad_group_keyword_configuration',
          'conversion_configuration', 'campaign_conversion_goals', 'custom_conversion_goals', 'conversion_actions',
          'negative_configuration',
          'creative_configuration',
          'recommendation_subscriptions',
          'campaign_daily',
          'search_terms',
          'conversion_lag',
          'delivery_mix',
          'schedule_performance',
          'search_delivery_constraints',
          'landing_page_performance',
          'recent_changes',
          'ai_max_combinations',
          'ai_max_expanded_urls',
        ],
        profile_ref: { id: demoCli.data.profile_id, revision: demoCli.data.profile_revision },
        freshness: 'live',
        question: 'T8 installed demo audit',
      });
      const snapshotId = (col.env.data as { snapshot_id: string }).snapshot_id;
      const jobId = (col.env.job as { id: string }).id;
      const jobStatus = await callMcpTool(client1, 'ads_job', { workspace_id: wsId, job_id: jobId, action: 'status' });
      assert.equal((jobStatus.env.job as { state: string }).state, 'completed');

      const ana = await callMcpTool(client1, 'ads_analyze', {
        workspace_id: wsId,
        request_id: 't8_ana',
        snapshot_id: snapshotId,
        profile_ref: { id: demoCli.data.profile_id, revision: demoCli.data.profile_revision },
        goal_id: 'goal_qualified_b2b',
        question: 'Find top Search issues',
        mode: 'audit',
      });
      assert.equal(ana.env.status, 'completed');

      const find = await callMcpTool(client1, 'ads_findings', {
        workspace_id: wsId,
        request_id: 't8_find',
        action: 'save',
        finding: {
          expected_revision: 0,
          scope: DEMO_SCOPE,
          source_mode: 'synthetic',
          evidence_refs: [{ snapshot_id: snapshotId }],
          body: {
            type: 'search_term_business_mismatch',
            title: 'Exclude gratis rådgivning skat (demo)',
            business_goal_id: 'goal_qualified_b2b',
            observation: 'Excluded demand with 2400 DKK exposure',
            rule_results: [],
            hypotheses: [],
            recommendation: { action_type: 'change', summary: 'Add exact negative', scope: DEMO_SCOPE, mechanism: 'Stop excluded clicks', prerequisites: [], delivery_path: 'direct_api' },
            priority: { tier: 'now', business_relevance: 'High', plausible_effect: 'High', effort: 'low', information_value: 'High' },
            impact: {},
            confidence_reason: 'Observed search term',
            status: 'open',
          },
        },
      });
      savedFindingId = (find.env.data as { id: string }).id;

      const prep = await callMcpTool(client1, 'ads_changes', {
        workspace_id: wsId,
        request_id: 't8_prep',
        action: 'prepare',
        scope: DEMO_SCOPE,
        profile_ref: { id: demoCli.data.profile_id, revision: demoCli.data.profile_revision },
        snapshot_id: snapshotId,
        finding_refs: [{ id: savedFindingId, revision: 1 }],
        operations: [{ type: 'campaign_negative_exact_add', campaign_resource: `customers/${SYNTHETIC_CUSTOMER_ID}/campaigns/${SYNTHETIC_CAMPAIGN_SEARCH_ID}`, text: 'gratis rådgivning skat', finding_ref: { id: savedFindingId, revision: 1 }, rationale: 'Demo exclusion' }],
        evaluation_spec: sampleEvaluationSpec(snapshotId),
      });
      const { plan_id: planId, revision: planRev, digest } = prep.env.data as { plan_id: string; revision: number; digest: string };

      // Without a grant, execution is refused with an approval command that works as printed: installed CLI + this data folder
      const unauth = await callMcpTool(client1, 'ads_execute', { workspace_id: wsId, request_id: 't8_exec_unauth', plan_ref: { id: planId, revision: planRev }, digest });
      const approveCmd = (unauth.env.error as { details: { local_authorize_command: string } }).details.local_authorize_command;
      const slashed = (p: string) => p.replaceAll('\\', '/');
      assert.ok(approveCmd.includes(`"${slashed(join(installDirV1, 'runtime', 'cli.mjs'))}" --data-dir "${slashed(dataDir)}" plan authorize`), approveCmd);
      // Piped non-TTY CLI plan authorize is rejected (RT-12)
      assert.throws(() => {
        execFileSync(
          process.execPath,
          [join(installDirV1, 'runtime', 'cli.mjs'), '--data-dir', dataDir, 'plan', 'authorize', '--workspace', wsId, '--plan', planId, '--revision', String(planRev), '--digest', digest],
          { input: 'APPROVE\n', stdio: ['pipe', 'pipe', 'pipe'] }
        );
      });

      // Trusted local grant allows simulated execution through MCP
      const helperCtx = new AppContext({ dataDir });
      helperCtx.openWorkspace(workspaceDir);
      const grant = grantLocalPlanAuthority({ ctx: helperCtx, workspaceId: wsId, planId, planRevision: planRev, planDigest: digest });
      helperCtx.closeAll();

      const execRes = await callMcpTool(client1, 'ads_execute', {
        workspace_id: wsId,
        request_id: 't8_exec',
        plan_ref: { id: planId, revision: planRev },
        digest,
        authority_ref: grant.authority_ref,
      });
      assert.equal(execRes.env.status, 'completed');
      assert.deepEqual(execRes.env.source_modes, ['synthetic']);
      savedExecId = (execRes.env.data as { execution_id: string }).execution_id;

      // Journal + evaluate over stdio MCP
      const jrnRes = await callMcpTool(client1, 'ads_journal', {
        workspace_id: wsId,
        request_id: 't8_jrn',
        action: 'append',
        entries: [{
          expected_revision: 0,
          scope: DEMO_SCOPE,
          source_mode: 'synthetic',
          evidence_refs: [{ record_id: savedExecId, revision: 1 }],
          body: {
            business_unit_id: 'bu_nordic_skat',
            customer_id: SYNTHETIC_CUSTOMER_ID,
            cohort_id: 'demo-2026-12',
            cohort_basis: 'lead_acquired',
            period_start: '2026-12-01',
            period_end: '2026-12-10',
            observed_at: '2026-12-11T12:00:00Z',
            metric: 'qualified_leads',
            metric_definition: 'Sales-accepted B2B leads',
            value: '8',
            unit: 'count',
            currency: null,
            attribution_scope: 'search_core',
            source: 'demo_journal',
            source_record_id: 'demo-1',
            completeness: 'complete',
            maturity: 'provisional',
          },
        }],
      });
      assert.equal(jrnRes.env.status, 'completed');
      const jrnEntry = (jrnRes.env.data as { accepted: Array<{ id: string; revision: number }> }).accepted[0]!;

      const evalComp = await callMcpTool(client1, 'ads_evaluate', {
        workspace_id: wsId,
        request_id: 't8_eval_comp',
        action: 'compute',
        intervention_ref: { id: planId, revision: planRev },
        followup_snapshot_ids: [snapshotId],
        journal_entry_refs: [jrnEntry],
      });
      assert.equal(evalComp.env.status, 'completed');

      const renderRes = await callMcpTool(client1, 'ads_artifact', {
        workspace_id: wsId,
        request_id: 't8_render',
        action: 'render',
        template: 'execution_receipt',
        record_refs: [{ id: savedExecId, revision: 1 }],
        format: 'markdown',
      });
      const artId = (renderRes.env.data as { artifact: { artifact_id: string } }).artifact.artifact_id;
      const readRes = await callMcpTool(client1, 'ads_artifact', { workspace_id: wsId, action: 'read', artifact_id: artId, offset: 0, length: 512 });
      assert.ok((readRes.env.data as { content: string }).content.includes('synthetic'));

      const nextRes = await callMcpTool(client1, 'ads_next', { workspace_id: wsId, as_of: '2026-12-11T16:00:00Z' });
      assert.ok((nextRes.env.data as { items: unknown[] }).items.length >= 1, 'Due review surfaced in ads_next');
    } finally {
      await client1.close();
    }

    // 3. Simulate package update to v2 + test Claude native runtime discovers identical 22 tools & recovers saved workspace records (PKG-025 steps 3-4)
    const transport2 = new StdioClientTransport({
      command: process.execPath,
      args: [join(CLAUDE_PKG, 'runtime', 'server.mjs'), '--data-dir', dataDir],
      cwd: installDirV2,
    });
    const client2 = new Client({ name: 't8-test-host-claude', version: '1.0.0' });
    await client2.connect(transport2);
    try {
      const listed2 = await client2.listTools();
      assert.equal(listed2.tools.length, 22);
      await callMcpTool(client2, 'ads_workspace', { action: 'open', path: workspaceDir });
      const reopened = await callMcpTool(client2, 'ads_record', { action: 'get', workspace_id: wsId, kind: 'finding', id: savedFindingId });
      assert.equal(reopened.env.status, 'completed');
      const reopenedExec = await callMcpTool(client2, 'ads_record', { action: 'get', workspace_id: wsId, kind: 'execution', id: savedExecId });
      assert.equal(reopenedExec.env.status, 'completed');
    } finally {
      await client2.close();
    }
  } finally {
    try {
      chmodSync(join(installDirV1, 'plugin.json'), 0o644);
      chmodSync(join(installDirV1, 'runtime', 'server.mjs'), 0o644);
    } catch {
      // ignore on cleanup
    }
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
