import type { Scope } from '../../contracts/common.ts';
import { AppError, type ErrorCode } from '../../contracts/errors.ts';

export interface GoogleAdsHttpOptions {
  apiVersion: string;
  accessToken: string;
  path: string;
  method: 'GET' | 'POST';
  loginCustomerId?: string;
  query?: Record<string, string>;
  body?: unknown;
  isWrite?: boolean;
  scope?: Scope;
  operation: string;
  maxReadAttempts?: number;
  fetchImpl?: typeof fetch;
}

export interface GoogleAdsHttpResponse<T> {
  data: T;
  request_id: string | null;
  status: number;
}

function classifyGoogleAdsError(status: number, responseJson: unknown, text: string): {
  code: ErrorCode;
  retryable: boolean;
  providerCode?: string;
} {
  const lowered = text.toLowerCase();
  const errObj = (responseJson as { error?: { status?: string; details?: unknown[] } } | null)?.error;
  const providerCode = errObj?.status ?? `HTTP_${status}`;

  if (status === 401 || lowered.includes('unauthenticated')) {
    return { code: 'AUTH_REQUIRED', retryable: false, providerCode };
  }
  if (status === 403 || lowered.includes('permission_denied') || lowered.includes('authorization_error')) {
    return { code: 'ACCESS_DENIED', retryable: false, providerCode };
  }
  if (status === 429 || lowered.includes('resource_exhausted') || lowered.includes('quota')) {
    return { code: 'RATE_LIMITED', retryable: true, providerCode };
  }
  if (status === 400) {
    if (lowered.includes('unrecognized') || lowered.includes('unsupported') || lowered.includes('prohibited_segment')) {
      return { code: 'UNSUPPORTED_CAPABILITY', retryable: false, providerCode };
    }
    return { code: 'INVALID_QUERY', retryable: false, providerCode };
  }
  if (status >= 500) {
    return { code: 'TRANSIENT_PROVIDER_ERROR', retryable: true, providerCode };
  }
  return { code: 'TRANSIENT_PROVIDER_ERROR', retryable: false, providerCode };
}

export async function googleAdsFetchJson<T>(opts: GoogleAdsHttpOptions): Promise<GoogleAdsHttpResponse<T>> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const url = new URL(`https://googleads.googleapis.com/${opts.apiVersion}/${opts.path.replace(/^\//, '')}`);
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) url.searchParams.set(k, v);
  }

  const maxAttempts = opts.isWrite ? 1 : (opts.maxReadAttempts ?? 3);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetchFn(url.toString(), {
        method: opts.method,
        headers: {
          authorization: `Bearer ${opts.accessToken}`,
          ...(opts.loginCustomerId ? { 'login-customer-id': opts.loginCustomerId } : {}),
          'content-type': 'application/json',
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
    } catch (err) {
      if (opts.isWrite) {
        throw new AppError({
          code: 'UNKNOWN_WRITE_OUTCOME',
          message: `Network or timeout error after write submission (${err instanceof Error ? err.message : String(err)}). Reconcile live state before any retry.`,
          retryable: false,
          operation: opts.operation,
          scope: opts.scope,
        });
      }
      if (attempt < maxAttempts) {
        await backoffDelay(attempt);
        continue;
      }
      throw new AppError({
        code: 'TRANSIENT_PROVIDER_ERROR',
        message: `Google Ads network error after ${attempt} attempts: ${err instanceof Error ? err.message : String(err)}`,
        retryable: true,
        operation: opts.operation,
        scope: opts.scope,
      });
    }

    const requestId = res.headers.get('request-id') ?? res.headers.get('x-request-id');

    if (res.ok) {
      const data = (await res.json()) as T;
      return { data, request_id: requestId, status: res.status };
    }

    const text = await res.text().catch(() => '');
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    const classified = classifyGoogleAdsError(res.status, parsed, text);
    const retryAfterSec = Number(res.headers.get('retry-after') ?? '0');
    const retryAfterMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 : undefined;

    if (!opts.isWrite && classified.retryable && attempt < maxAttempts) {
      await backoffDelay(attempt, retryAfterMs);
      continue;
    }

    throw new AppError({
      code: opts.isWrite && classified.retryable ? 'UNKNOWN_WRITE_OUTCOME' : classified.code,
      message: `Google Ads API error (${res.status}) on ${opts.operation}: ${text.slice(0, 400) || res.statusText}`,
      retryable: !opts.isWrite && classified.retryable,
      operation: opts.operation,
      scope: opts.scope,
      provider_code: classified.providerCode,
      provider_request_id: requestId ?? undefined,
      retry_after_ms: retryAfterMs,
    });
  }

  throw new AppError({
    code: 'TRANSIENT_PROVIDER_ERROR',
    message: `Exhausted Google Ads retry attempts on ${opts.operation}`,
    retryable: true,
    operation: opts.operation,
    scope: opts.scope,
  });
}

async function backoffDelay(attempt: number, hintMs?: number): Promise<void> {
  const base = hintMs ?? Math.min(2000, 200 * 2 ** (attempt - 1));
  const jitter = Math.floor(Math.random() * 100);
  await new Promise((resolve) => setTimeout(resolve, base + jitter));
}
