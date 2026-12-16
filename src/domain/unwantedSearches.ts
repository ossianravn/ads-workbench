import { AppError, type FieldError } from '../contracts/errors.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import type { RuleResult } from '../contracts/analysis.ts';
import { containsPhrase, list, type SearchTermTotal } from './controlMath.ts';

/** A search contains the saved words in the same order, so a longer text hardly ever turns up inside one. */
const MOST_WORDS = 4;

const wordsIn = (text: string): string[] => text.trim().split(/\s+/).filter(Boolean);

/**
 * Why a saved "unwanted search" can never match what people type, or null when it can.
 * A description ("Competitor estate agents: A, B") reads well in a profile and matches nothing,
 * which would make the check for unwanted searches pass without checking anything.
 */
export function whyNotASearch(text: string): string | null {
  if (/[:;,!?()"\n\r]|\p{L}\/\p{L}|\.(?:\s|$)/u.test(text.trim())) {
    const items = (text.split(/:\s*/).pop() ?? '')
      .split(/[,;/\n]|\s(?:og|and|eller|or)\s/iu)
      .map((item) => item.replace(/[.!?()"]/g, '').trim().toLocaleLowerCase('da-DK'))
      .filter((item) => item && wordsIn(item).length <= MOST_WORDS);
    const example = items.length > 1 ? ` Save each one as an entry of its own: ${items.slice(0, 6).map((item) => `"${item}"`).join(', ')}.` : ' Save only the words themselves, for example "gratis" or "bolig til leje".';
    return `"${text}" is a description or a list, not something people type in Google.${example}`;
  }
  const count = wordsIn(text).length;
  if (count > MOST_WORDS) {
    return `"${text}" has ${count} words, and a search has to contain all of them in that order to match. Save the one to ${MOST_WORDS} words that give an unwanted search away, for example "gratis" or "bolig til leje".`;
  }
  return null;
}

/** Refuses a business profile whose unwanted searches could never match, and says what to save instead. */
export function requireTypedSearches(profile: AccountProfileBody): void {
  const errors: FieldError[] = profile.offers.flatMap((offer, o) =>
    offer.excluded_demand.flatMap((text, i) => {
      const message = whyNotASearch(text);
      return message ? [{ path: `profile.body.offers.${o}.excluded_demand.${i}`, message }] : [];
    })
  );
  if (errors.length === 0) return;
  throw new AppError({
    code: 'INVALID_INPUT',
    message: `The profile was not saved. Unwanted searches must be the words people type, because the review looks for them in the account's searches. ${errors.map((e) => e.message).join(' ')}`,
    retryable: false,
    operation: 'ads_profile.upsert',
    field_errors: errors,
  });
}

export interface UnwantedSearchVerdict {
  outcome: RuleResult['outcome'];
  /** One sentence about the searches; the caller adds cost and coverage. */
  reason: string;
  matches: SearchTermTotal[];
}

/** Looks for the profile's unwanted searches in what people searched for. Never a pass when nothing could be checked. */
export function findUnwantedSearches(terms: SearchTermTotal[], profile: AccountProfileBody): UnwantedSearchVerdict {
  const saved = [...new Set(profile.offers.flatMap((o) => o.excluded_demand.map((s) => s.trim())).filter(Boolean))];
  if (saved.length === 0) {
    return { outcome: 'unknown', reason: 'The business profile lists no unwanted searches, so there was nothing to look for.', matches: [] };
  }
  const usable = saved.filter((s) => whyNotASearch(s) === null);
  const unusable = saved.filter((s) => whyNotASearch(s) !== null);
  const matches = terms.filter((t) => usable.some((s) => containsPhrase(t.term, s)));
  const skipped = unusable.length > 0 ? ` ${unusable.length} of the profile's ${saved.length} unwanted searches could not be checked, because they are descriptions and not words people type: ${list(unusable.map((s) => `"${s}"`))}.` : '';
  if (matches.length > 0) return { outcome: 'fail', reason: `${matches.length} search term(s) match demand the business profile excludes.${skipped}`, matches };
  if (unusable.length > 0) return { outcome: 'unknown', reason: `${usable.length > 0 ? `None of the searches contained ${list(usable.map((s) => `"${s}"`), 8)}.` : 'Nothing was checked.'}${skipped}`, matches };
  return { outcome: 'pass', reason: `None of the searches contained the profile's unwanted searches: ${list(usable.map((s) => `"${s}"`), 8)}.`, matches };
}
