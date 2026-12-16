import { ZodError, type z } from 'zod';
import { AppError, errorEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import {
  AdsAccountsInputSchema,
  AdsCollectInputSchema,
  AdsDoctorInputSchema,
  AdsImportInputSchema,
  AdsJobInputSchema,
  AdsProfileInputSchema,
  AdsQueryInputSchema,
  AdsRecordInputSchema,
  AdsWorkspaceInputSchema,
} from '../contracts/mcpCore.ts';
import { AdsOverviewInputSchema } from '../contracts/mcpOverview.ts';
import { AdsRoundInputSchema } from '../contracts/round.ts';
import {
  AdsAnalyzeInputSchema,
  AdsArtifactInputSchema,
  AdsCampaignInputSchema,
  AdsChangesInputSchema,
  AdsEvaluateInputSchema,
  AdsExecuteInputSchema,
  AdsFindingsInputSchema,
  AdsJournalInputSchema,
  AdsNextInputSchema,
  AdsReconcileInputSchema,
  AdsResearchInputSchema,
} from '../contracts/mcpWorkflows.ts';
import { handleAnalyze, handleFindings } from '../app/analysisService.ts';
import { handleCampaign } from '../app/campaignService.ts';
import { handleChanges } from '../app/changesService.ts';
import { handleCollect, runCollectionJob } from '../app/collectionService.ts';
import type { AppContext } from '../app/context.ts';
import { handleSeedDemo } from '../app/demoService.ts';
import { handleDoctor, handleJob } from '../app/doctorJobService.ts';
import { handleExecute, handleReconcile } from '../app/executionService.ts';
import { handleImport, handleQuery } from '../app/importQueryService.ts';
import { handleJournal } from '../app/journalService.ts';
import { handleArtifact, handleEvaluate, handleNext } from '../app/outcomeService.ts';
import { handleOverview } from '../app/overviewService.ts';
import { handleResearch, runResearchJob } from '../app/researchService.ts';
import { handleRound } from '../app/roundService.ts';
import { handleAccounts, handleProfile, handleRecord, handleWorkspace } from '../app/workspaceService.ts';

type ToolHandler = (ctx: AppContext, rawArgs: unknown) => Promise<ResultEnvelope<unknown>>;

function wrap<S extends z.ZodTypeAny>(
  operation: string,
  schema: S,
  fn: (ctx: AppContext, parsed: z.infer<S>) => Promise<ResultEnvelope<unknown>>
): ToolHandler {
  return async (ctx, rawArgs) => {
    const rawObj = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;
    const workspaceId = typeof rawObj.workspace_id === 'string' ? rawObj.workspace_id : undefined;
    const requestId = typeof rawObj.request_id === 'string' ? rawObj.request_id : undefined;
    try {
      const parsed = schema.parse(rawArgs);
      return await fn(ctx, parsed);
    } catch (err) {
      if (err instanceof ZodError) {
        return errorEnvelope({
          workspace_id: workspaceId,
          request_id: requestId,
          error: {
            code: 'INVALID_INPUT',
            message: `Invalid arguments for ${operation}`,
            retryable: false,
            operation,
            field_errors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          },
        });
      }
      if (err instanceof AppError) {
        return errorEnvelope({
          workspace_id: workspaceId,
          request_id: requestId,
          error: err.workbenchError,
        });
      }
      return errorEnvelope({
        workspace_id: workspaceId,
        request_id: requestId,
        error: {
          code: 'TRANSIENT_PROVIDER_ERROR',
          message: err instanceof Error ? err.message : String(err),
          retryable: false,
          operation,
        },
      });
    }
  };
}

export const TOOL_DISPATCHERS: Record<string, ToolHandler> = {
  ads_workspace: wrap('ads_workspace', AdsWorkspaceInputSchema, (ctx, input) =>
    input.action === 'seed_demo' ? handleSeedDemo(ctx, input) : handleWorkspace(ctx, input)
  ),
  ads_doctor: wrap('ads_doctor', AdsDoctorInputSchema, handleDoctor),
  ads_accounts: wrap('ads_accounts', AdsAccountsInputSchema, handleAccounts),
  ads_profile: wrap('ads_profile', AdsProfileInputSchema, handleProfile),
  ads_collect: wrap('ads_collect', AdsCollectInputSchema, handleCollect),
  ads_import: wrap('ads_import', AdsImportInputSchema, handleImport),
  ads_query: wrap('ads_query', AdsQueryInputSchema, handleQuery),
  ads_job: wrap('ads_job', AdsJobInputSchema, (ctx, input) =>
    handleJob(ctx, input, {
      resumeCollect: (wsId, jobId) => runCollectionJob(ctx, wsId, jobId),
      resumeResearch: (wsId, jobId) => runResearchJob(ctx, wsId, jobId),
      reconcileExecution: (wsId, execId) =>
        handleReconcile(ctx, { workspace_id: wsId, request_id: `resume_${execId}_${Date.now()}`, execution_id: execId }),
    })
  ),
  ads_record: wrap('ads_record', AdsRecordInputSchema, handleRecord),
  ads_analyze: wrap('ads_analyze', AdsAnalyzeInputSchema, handleAnalyze),
  ads_overview: wrap('ads_overview', AdsOverviewInputSchema, handleOverview),
  ads_round: wrap('ads_round', AdsRoundInputSchema, handleRound),
  ads_findings: wrap('ads_findings', AdsFindingsInputSchema, handleFindings),
  ads_research: wrap('ads_research', AdsResearchInputSchema, handleResearch),
  ads_campaign: wrap('ads_campaign', AdsCampaignInputSchema, handleCampaign),
  ads_changes: wrap('ads_changes', AdsChangesInputSchema, handleChanges),
  ads_execute: wrap('ads_execute', AdsExecuteInputSchema, handleExecute),
  ads_reconcile: wrap('ads_reconcile', AdsReconcileInputSchema, handleReconcile),
  ads_journal: wrap('ads_journal', AdsJournalInputSchema, handleJournal),
  ads_evaluate: wrap('ads_evaluate', AdsEvaluateInputSchema, handleEvaluate),
  ads_next: wrap('ads_next', AdsNextInputSchema, handleNext),
  ads_artifact: wrap('ads_artifact', AdsArtifactInputSchema, handleArtifact),
};

export async function dispatchTool(ctx: AppContext, name: string, args: unknown): Promise<ResultEnvelope<unknown>> {
  const handler = TOOL_DISPATCHERS[name];
  if (!handler) {
    return errorEnvelope({
      error: {
        code: 'NOT_FOUND',
        message: `Unknown tool: ${name}`,
        retryable: false,
        operation: 'mcp.dispatch',
      },
    });
  }
  return handler(ctx, args);
}
