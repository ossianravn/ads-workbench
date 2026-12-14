import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { resolve } from 'node:path';
import type { ChangeSetBody } from '../contracts/execution.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import { ConnectionDescriptorSchema } from '../contracts/profile.ts';
import type { AppContext } from '../app/context.ts';
import { grantLocalPlanAuthority, seedDemoWorkspace } from '../app/demoService.ts';
import { formatPlanReviewText, resolveTrustedAuthority } from '../app/executionAuthority.ts';
import { dispatchTool } from '../mcp/dispatcher.ts';
import type { StoredCredential } from '../providers/credentials.ts';

export interface ParsedCliArgs {
  /** null when neither --data-dir nor the host's PLUGIN_DATA variable names one. */
  dataDir: string | null;
  json: boolean;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const envDataDir = process.env.PLUGIN_DATA ?? process.env.CLAUDE_PLUGIN_DATA;
  let dataDir: string | null = envDataDir ? resolve(envDataDir) : null;
  let json = false;
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === '--json') {
      json = true;
    } else if (tok === '--data-dir' && argv[i + 1]) {
      dataDir = resolve(argv[++i]!);
    } else if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(tok);
    }
  }
  return { dataDir, json, positionals, flags };
}

function reqFlag(flags: Record<string, string | boolean>, name: string): string {
  const v = flags[name];
  if (typeof v !== 'string' || !v.trim()) {
    throw new AppError({ code: 'INVALID_INPUT', message: `Missing required flag --${name}`, retryable: false, operation: 'cli' });
  }
  return v.trim();
}

export async function runCliCommand(ctx: AppContext, parsed: ParsedCliArgs): Promise<ResultEnvelope<unknown>> {
  const [cmd, sub] = parsed.positionals;
  const f = parsed.flags;

  if (cmd === 'workspace' && sub === 'open') {
    const target = typeof f.path === 'string' ? resolve(f.path) : undefined;
    return dispatchTool(ctx, 'ads_workspace', { action: 'open', ...(target ? { path: target } : {}) });
  }

  if (cmd === 'workspace' && sub === 'select-account') {
    return dispatchTool(ctx, 'ads_workspace', {
      action: 'select_account',
      workspace_id: reqFlag(f, 'workspace'),
      request_id: `cli_sel_${Date.now()}`,
      scope: {
        connection_id: reqFlag(f, 'connection'),
        customer_id: reqFlag(f, 'customer'),
        ...(typeof f['login-customer'] === 'string' ? { login_customer_id: f['login-customer'] } : {}),
      },
    });
  }

  if (cmd === 'workspace' && sub === 'export') {
    return dispatchTool(ctx, 'ads_workspace', {
      action: 'export',
      workspace_id: reqFlag(f, 'workspace'),
      request_id: `cli_exp_${Date.now()}`,
      output_path: resolve(reqFlag(f, 'output')),
    });
  }

  if (cmd === 'workspace' && sub === 'import') {
    return dispatchTool(ctx, 'ads_workspace', {
      action: 'import',
      workspace_id: reqFlag(f, 'workspace'),
      request_id: `cli_imp_${Date.now()}`,
      bundle_path: resolve(reqFlag(f, 'input')),
    });
  }

  if (cmd === 'connection' && sub === 'configure') {
    const provider = reqFlag(f, 'provider');
    const connectionId = reqFlag(f, 'connection');
    const configPath = resolve(reqFlag(f, 'config-file'));
    const raw = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>;
    if ('refresh_token' in raw || 'private_key' in raw || 'client_secret' in raw || 'access_token' in raw) {
      throw new AppError({
        code: 'INVALID_INPUT',
        message: 'Connection descriptor file must not contain embedded secrets or tokens; use credential_ref and connection authorize.',
        retryable: false,
        operation: 'cli.connection.configure',
      });
    }
    const descriptor = ConnectionDescriptorSchema.parse({ ...raw, provider, connection_id: connectionId });
    ctx.dataStore.upsertConnection(descriptor);
    return okEnvelope({
      summary: `Configured ${provider} connection '${connectionId}' in PLUGIN_DATA.`,
      data: { connection: descriptor },
    });
  }

  if (cmd === 'connection' && sub === 'authorize') {
    const connectionId = reqFlag(f, 'connection');
    const desc = ctx.dataStore.getConnection(connectionId);
    if (!desc) {
      throw new AppError({ code: 'NOT_FOUND', message: `Connection '${connectionId}' not configured.`, retryable: false, operation: 'cli.connection.authorize' });
    }
    const credFile = typeof f['credential-file'] === 'string' ? resolve(f['credential-file']) : null;
    if (!credFile) {
      return okEnvelope({
        status: 'needs_input',
        summary: `Supply --credential-file <path> pointing to your OAuth authorized_user, service_account, or bearer token JSON to store in the local credential store for '${connectionId}'.`,
        data: { connection_id: connectionId, provider: desc.provider },
      });
    }
    const cred = JSON.parse(readFileSync(credFile, 'utf8')) as StoredCredential;
    const ref = ctx.credentials.saveLocalCredential(connectionId, cred);
    return okEnvelope({
      summary: `Stored credentials for '${connectionId}' under '${ref}' (outside portable workspace exports).`,
      data: { connection_id: connectionId, credential_ref: ref },
    });
  }

  if (cmd === 'doctor') {
    const wsId = reqFlag(f, 'workspace');
    const connId = typeof f.connection === 'string' ? f.connection : undefined;
    const ws = ctx.requireWorkspace(wsId);
    const selected = ws.getSelectedScope();
    return dispatchTool(ctx, 'ads_doctor', {
      workspace_id: wsId,
      ...(connId && selected ? { scope: { ...selected, connection_id: connId } } : selected ? { scope: selected } : {}),
      probe: 'read',
    });
  }

  if (cmd === 'demo') {
    const wsId = reqFlag(f, 'workspace');
    const scenario = typeof f.scenario === 'string' ? f.scenario : 'search-v1';
    if (scenario !== 'search-v1') {
      throw new AppError({ code: 'INVALID_INPUT', message: `Unknown demo scenario '${scenario}'. Supported: search-v1`, retryable: false, operation: 'cli.demo' });
    }
    const seeded = await seedDemoWorkspace(ctx, wsId);
    return okEnvelope({
      workspace_id: wsId,
      summary: `Seeded synthetic demo scenario '${scenario}' for account ${seeded.scope.customer_id} (profile ${seeded.profile_id} rev ${seeded.profile_revision}).`,
      source_modes: ['synthetic'],
      data: seeded,
    });
  }

  if (cmd === 'plan' && sub === 'review') {
    const wsId = reqFlag(f, 'workspace');
    const planId = reqFlag(f, 'plan');
    const revision = Number(reqFlag(f, 'revision'));
    const ws = ctx.requireWorkspace(wsId);
    const plan = ws.records.getRevision<ChangeSetBody>('change_set', planId, revision);
    if (!plan) throw new AppError({ code: 'NOT_FOUND', message: `Plan not found: ${planId}@r${revision}`, retryable: false, operation: 'cli.plan.review' });
    const opTypes = Array.from(new Set(plan.body.ordered_operations.map((o) => o.type)));
    const auth = resolveTrustedAuthority({
      ctx,
      planId: plan.id,
      planRevision: plan.revision,
      planDigest: plan.body.canonical_digest,
      scope: plan.body.scope,
      operationTypes: opTypes,
    });
    return okEnvelope({
      workspace_id: wsId,
      summary: formatPlanReviewText(plan.id, plan.revision, plan.body),
      source_modes: [plan.source_mode],
      data: { plan_id: plan.id, revision: plan.revision, digest: plan.body.canonical_digest, existing_authority: auth, plan: plan.body },
    });
  }

  if (cmd === 'plan' && sub === 'authorize') {
    const wsId = reqFlag(f, 'workspace');
    const planId = reqFlag(f, 'plan');
    const revision = Number(reqFlag(f, 'revision'));
    const digest = reqFlag(f, 'digest');
    const ws = ctx.requireWorkspace(wsId);
    const plan = ws.records.getRevision<ChangeSetBody>('change_set', planId, revision);
    if (!plan) throw new AppError({ code: 'NOT_FOUND', message: `Plan not found: ${planId}@r${revision}`, retryable: false, operation: 'cli.plan.authorize' });

    // Require an actual interactive local TTY so piped model/JSON text cannot mint a local user grant (RT-12)
    if (!process.stdin.isTTY) {
      throw new AppError({
        code: 'AUTHORIZATION_REQUIRED',
        message: 'plan authorize must be run by a person in a terminal window (PowerShell, Windows Terminal, Terminal.app or similar), where it asks you to type APPROVE. It refuses piped input, so an agent cannot run it for you.',
        retryable: false,
        operation: 'cli.plan.authorize',
      });
    }

    process.stderr.write(`${formatPlanReviewText(plan.id, plan.revision, plan.body)}\n`);
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      const answer = (await rl.question('Type "APPROVE" to authorize this exact saved plan: ')).trim();
      if (answer !== 'APPROVE') {
        throw new AppError({ code: 'CANCELLED', message: 'Local plan authorization was not approved.', retryable: false, operation: 'cli.plan.authorize' });
      }
    } finally {
      rl.close();
    }

    const grant = grantLocalPlanAuthority({ ctx, workspaceId: wsId, planId, planRevision: revision, planDigest: digest });
    return okEnvelope({
      workspace_id: wsId,
      summary: `Granted local user authority ${grant.authority_ref} for plan ${planId}@r${revision}.`,
      source_modes: [plan.source_mode],
      data: { authority: grant },
    });
  }

  throw new AppError({
    code: 'INVALID_INPUT',
    message: `Unknown CLI command '${parsed.positionals.join(' ')}'. Supported: workspace open|select-account|export|import, connection configure|authorize, doctor, demo, plan review|authorize.`,
    retryable: false,
    operation: 'cli',
  });
}
