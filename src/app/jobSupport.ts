import { AppError, type WorkbenchError } from '../contracts/errors.ts';
import type { StoredJob } from '../store/jobRepo.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';

/**
 * Runs the body of a job and, if it throws, records the job as failed before passing the error
 * on. Without this a job whose run threw stayed "running" forever, because nothing was working on
 * it any more and nothing said so.
 */
export async function failJobOnThrow<T>(
  ws: WorkspaceDb,
  jobId: string,
  operation: string,
  body: () => Promise<T>
): Promise<T> {
  try {
    return await body();
  } catch (err) {
    const error: WorkbenchError = err instanceof AppError
      ? err.workbenchError
      : { code: 'TRANSIENT_PROVIDER_ERROR', message: err instanceof Error ? err.message : String(err), retryable: false, operation };
    try {
      ws.jobs.updateJob(jobId, { state: 'failed', completed_at: new Date().toISOString(), error });
    } catch {
      // The original error is the one worth reporting.
    }
    throw err;
  }
}

/**
 * A job as tool responses show it: everything except its payload (the full request plus per-step
 * manifests, tens of kilobytes for a collection) and its result, which responses carry separately.
 */
export function jobSummary(job: StoredJob): Omit<StoredJob, 'payload' | 'result'> {
  const { payload: _payload, result: _result, ...summary } = job;
  return summary;
}
