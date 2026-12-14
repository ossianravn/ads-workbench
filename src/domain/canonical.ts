import { createHash } from 'node:crypto';
import canonicalizeImport from 'canonicalize';
import { AppError } from '../contracts/errors.ts';

const canonicalizeFn = (
  typeof canonicalizeImport === 'function'
    ? canonicalizeImport
    : (canonicalizeImport as unknown as { default: (input: unknown) => string | undefined }).default
);

export function canonicalJson(value: unknown): string {
  const result = canonicalizeFn(value);
  if (typeof result !== 'string') {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: 'Value could not be canonicalized to RFC 8785 JSON',
      retryable: false,
      operation: 'canonical.json',
    });
  }
  return result;
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function canonicalDigest(value: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(value))}`;
}

export function computeChangeSetDigest(planContent: {
  scope: unknown;
  plan_revision: number;
  finding_refs: unknown;
  profile_ref: unknown;
  source_snapshot_id: string;
  ordered_operations: unknown;
  before_state_fingerprint: string;
  pinned_validation_rule_versions: Record<string, string>;
  evaluation_spec: unknown;
}): string {
  return canonicalDigest(planContent);
}
