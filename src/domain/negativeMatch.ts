import { RULE_VERSIONS } from '../version.ts';
import { sha256Hex } from './canonical.ts';

export const NEGATIVE_MATCHER_VERSION = RULE_VERSIONS.negative_matcher!;

export interface NormalizedTerm {
  original: string;
  normalized: string;
  tokens: string[];
  accentFolded: string;
  version: string;
}

export interface NegativeCollision {
  conflict_id: string;
  severity: 'confirmed_collision' | 'potential_collision';
  target_kind: 'positive_keyword' | 'converting_query' | 'existing_negative';
  candidate_text: string;
  matched_text: string;
  match_type?: string;
  reason: string;
  examples: string[];
  limitation: string;
}

export function normalizeNegativeExactText(text: string): NormalizedTerm {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  // Preserve accents and meaningful punctuation; only normalize casing and repeated spaces
  const normalized = trimmed.toLocaleLowerCase('da-DK');
  const tokens = normalized.split(' ').filter(Boolean);
  const accentFolded = normalized.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return {
    original: text,
    normalized,
    tokens,
    accentFolded,
    version: NEGATIVE_MATCHER_VERSION,
  };
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + cost);
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

export function compareExactNegativeToText(
  negativeText: string,
  targetText: string
): { status: 'confirmed_collision' | 'potential_collision' | 'no_known_collision'; reason: string } {
  const neg = normalizeNegativeExactText(negativeText);
  const tgt = normalizeNegativeExactText(targetText);

  if (neg.normalized === tgt.normalized) {
    return {
      status: 'confirmed_collision',
      reason: 'Exact token sequence and word count match (case-insensitive, accents and punctuation preserved).',
    };
  }

  if (neg.tokens.length === tgt.tokens.length) {
    if (neg.accentFolded === tgt.accentFolded) {
      return {
        status: 'potential_collision',
        reason: 'Strings differ only by diacritics/accents; preserved as distinct locally but requires review.',
      };
    }
    const punctStrippedNeg = neg.normalized.replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
    const punctStrippedTgt = tgt.normalized.replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
    if (punctStrippedNeg === punctStrippedTgt) {
      return {
        status: 'potential_collision',
        reason: 'Strings differ only by punctuation; verify whether Google Ads treats them as equivalent.',
      };
    }
    const perTokenDist = neg.tokens.map((t, i) => levenshtein(t, tgt.tokens[i]!));
    if (perTokenDist.every((d) => d <= 1) && perTokenDist.some((d) => d === 1)) {
      return {
        status: 'potential_collision',
        reason: 'Close 1-character spelling variant; Google exact negatives cover some misspellings not fully reproducible locally.',
      };
    }
  }

  return {
    status: 'no_known_collision',
    reason: 'Different word sequence or word count under known exact-negative semantics.',
  };
}

export function checkNegativeCollisions(params: {
  campaignId: string;
  candidateText: string;
  positiveKeywords: Array<{ text: string; match_type: string }>;
  convertingQueries: Array<{ search_term: string; conversions: string }>;
  existingNegatives: Array<{ text: string; match_type: string; scope_label: string }>;
}): {
  status: 'confirmed_collision' | 'potential_collision' | 'no_known_collision';
  collisions: NegativeCollision[];
  redundant_with_existing: boolean;
  existing_exact_match: boolean;
  limitation: string;
} {
  const limitation =
    'Local matcher preserves word order, accents and punctuation; Google platform misspelling expansion is not fully reproducible locally.';
  const collisions: NegativeCollision[] = [];
  let redundantWithExisting = false;
  let existingExactMatch = false;

  for (const kw of params.positiveKeywords) {
    const cmp = compareExactNegativeToText(params.candidateText, kw.text);
    if (cmp.status !== 'no_known_collision') {
      collisions.push({
        conflict_id: `conf_${sha256Hex(`${params.campaignId}:pos:${params.candidateText}:${kw.text}`).slice(0, 12)}`,
        severity: cmp.status,
        target_kind: 'positive_keyword',
        candidate_text: params.candidateText,
        matched_text: kw.text,
        match_type: kw.match_type,
        reason: cmp.reason,
        examples: [`Positive [${kw.match_type}] '${kw.text}' vs exact negative '${params.candidateText}'`],
        limitation,
      });
    }
  }

  for (const q of params.convertingQueries) {
    if (Number(q.conversions) <= 0) continue;
    const cmp = compareExactNegativeToText(params.candidateText, q.search_term);
    if (cmp.status !== 'no_known_collision') {
      collisions.push({
        conflict_id: `conf_${sha256Hex(`${params.campaignId}:conv:${params.candidateText}:${q.search_term}`).slice(0, 12)}`,
        severity: cmp.status,
        target_kind: 'converting_query',
        candidate_text: params.candidateText,
        matched_text: q.search_term,
        reason: `${cmp.reason} Query recorded ${q.conversions} conversion(s).`,
        examples: [`Converting query '${q.search_term}' (${q.conversions} conv)`],
        limitation,
      });
    }
  }

  const candNorm = normalizeNegativeExactText(params.candidateText);
  for (const neg of params.existingNegatives) {
    const negNorm = normalizeNegativeExactText(neg.text);
    if (neg.match_type === 'EXACT' && negNorm.normalized === candNorm.normalized) {
      existingExactMatch = true;
      redundantWithExisting = true;
    } else if (neg.match_type === 'PHRASE' && candNorm.normalized.includes(negNorm.normalized)) {
      redundantWithExisting = true;
    } else if (neg.match_type === 'BROAD' && negNorm.tokens.every((t) => candNorm.tokens.includes(t))) {
      redundantWithExisting = true;
    }
  }

  const hasConfirmed = collisions.some((c) => c.severity === 'confirmed_collision');
  const hasPotential = collisions.some((c) => c.severity === 'potential_collision');
  return {
    status: hasConfirmed ? 'confirmed_collision' : hasPotential ? 'potential_collision' : 'no_known_collision',
    collisions,
    redundant_with_existing: redundantWithExisting,
    existing_exact_match: existingExactMatch,
    limitation,
  };
}
