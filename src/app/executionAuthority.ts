import type { DataMode, Scope } from '../contracts/common.ts';
import type { AuthorityGrant, ChangeSetBody, PlannedOperation } from '../contracts/execution.ts';
import { AppError } from '../contracts/errors.ts';
import { normalizeCustomerId } from '../providers/google-ads/normalize.ts';
import { normalizeNegativeExactText } from '../domain/negativeMatch.ts';
import type { AppContext } from './context.ts';

export function buildRemoteEffectKey(params: {
  sourceMode: DataMode;
  customerId: string;
  campaignId: string;
  type: PlannedOperation['type'];
  text?: string;
  criterionResource?: string;
}): string {
  const cid = normalizeCustomerId(params.customerId);
  if (params.type === 'campaign_negative_exact_add') {
    const norm = normalizeNegativeExactText(params.text ?? '').normalized;
    return `${params.sourceMode}:${cid}:${params.campaignId}:EXACT_ADD:${norm}`;
  }
  return `${params.sourceMode}:${cid}:${params.campaignId}:CREATED_REMOVE:${params.criterionResource ?? ''}`;
}

export function resolveTrustedAuthority(params: {
  ctx: AppContext;
  planId: string;
  planRevision: number;
  planDigest: string;
  scope: Scope;
  operationTypes: Array<PlannedOperation['type']>;
  requestedAuthorityRef?: string;
  requiredConflictIds?: string[];
}): AuthorityGrant | null {
  const cfg = params.ctx.dataStore.loadConfig();
  const trustedOrigins = new Set(cfg.trusted_authority_origins);
  const allGrants = params.ctx.dataStore.listAuthorityGrants();
  const nowIso = new Date().toISOString();

  const candidates = params.requestedAuthorityRef
    ? allGrants.filter((g) => g.authority_ref === params.requestedAuthorityRef)
    : allGrants;

  for (const grant of candidates) {
    if (!trustedOrigins.has(grant.origin)) continue;
    if (grant.expires_at && grant.expires_at < nowIso) continue;
    if (normalizeCustomerId(grant.scope.customer_id) !== normalizeCustomerId(params.scope.customer_id)) continue;
    if (grant.scope.connection_id !== params.scope.connection_id) continue;
    if (grant.plan_id && grant.plan_id !== params.planId) continue;
    if (grant.plan_revision !== undefined && grant.plan_revision !== params.planRevision) continue;
    if (grant.plan_digest && grant.plan_digest !== params.planDigest) continue;
    if (!params.operationTypes.every((t) => grant.operation_types.includes(t))) continue;

    if (params.requiredConflictIds && params.requiredConflictIds.length > 0) {
      const allowedConflicts = new Set(grant.allowed_conflict_ids ?? []);
      if (!params.requiredConflictIds.every((id) => allowedConflicts.has(id))) continue;
    }
    return grant;
  }

  return null;
}

export function validateAcceptedConflictAuthority(
  ctx: AppContext,
  scope: Scope,
  conflictId: string,
  authorityRef: string
): void {
  const grant = ctx.dataStore.findAuthorityGrant(authorityRef);
  if (!grant) {
    throw new AppError({
      code: 'AUTHORIZATION_REQUIRED',
      message: `Accepted conflict authority_ref '${authorityRef}' is not a registered trusted grant.`,
      retryable: false,
      operation: 'ads_changes.validate_conflict',
    });
  }
  const allowed = new Set(grant.allowed_conflict_ids ?? []);
  if (
    normalizeCustomerId(grant.scope.customer_id) !== normalizeCustomerId(scope.customer_id) ||
    !allowed.has(conflictId)
  ) {
    throw new AppError({
      code: 'AUTHORIZATION_REQUIRED',
      message: `Authority '${authorityRef}' does not cover conflict '${conflictId}' on customer ${scope.customer_id}.`,
      retryable: false,
      operation: 'ads_changes.validate_conflict',
    });
  }
}

/**
 * The command a person runs in their own terminal to approve one exact saved plan. It names the
 * CLI file and the data folder of this running server, so it works as printed: the CLI only finds
 * the plan when it reads the same data folder.
 */
export function buildLocalAuthorizeCommand(
  ctx: AppContext,
  plan: { workspaceId: string; planId: string; planRevision: number; planDigest: string }
): string {
  // Forward slashes work in PowerShell, cmd and POSIX shells alike; backslashes do not.
  const quoted = (p: string) => `"${process.platform === 'win32' ? p.replaceAll('\\', '/') : p}"`;
  const cli = ctx.cliEntryPath ? quoted(ctx.cliEntryPath) : '"<plugin folder>/runtime/cli.mjs"';
  return `node ${cli} --data-dir ${quoted(ctx.dataStore.rootDir)} plan authorize --workspace ${plan.workspaceId} --plan ${plan.planId} --revision ${plan.planRevision} --digest ${plan.planDigest}`;
}

export function formatPlanReviewText(planId: string, revision: number, body: ChangeSetBody): string {
  const lines = [
    `Plan: ${planId} (revision ${revision})`,
    `Digest: ${body.canonical_digest}`,
    `Scope: connection=${body.scope.connection_id} customer=${body.scope.customer_id}${body.scope.login_customer_id ? ` login=${body.scope.login_customer_id}` : ''}`,
    `Operations (${body.ordered_operations.length}):`,
  ];
  for (const op of body.ordered_operations) {
    if (op.type === 'campaign_negative_exact_add') {
      lines.push(`  - [${op.operation_id}] ADD EXACT negative "${op.payload.original_text}" -> ${op.target.campaign_resource}`);
    } else {
      lines.push(`  - [${op.operation_id}] REMOVE plugin-created negative ${op.target.criterion_resource} (receipt ${op.payload.original_receipt_id})`);
    }
    lines.push(`    Rationale: ${op.rationale}`);
    if (op.unresolved_conflicts.length > 0) {
      lines.push(`    Unresolved conflicts: ${op.unresolved_conflicts.map((c) => `${c.conflict_id} (${c.severity})`).join(', ')}`);
    }
  }
  return lines.join('\n');
}
