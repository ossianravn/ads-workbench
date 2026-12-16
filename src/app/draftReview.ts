import type { CampaignSpecBody } from '../contracts/campaign.ts';
import type { RecordEnvelope } from '../contracts/common.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { proposedKeywords, type ProposedKeyword } from '../domain/campaignReview.ts';
import { list } from '../domain/controlMath.ts';
import { reviewAgainstMethod, type MethodReview } from '../domain/searchMethod.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';
import { askForAccountKeywords, keywordFacts, lookUpAccountKeywords } from './accountKeywords.ts';
import type { AppContext } from './context.ts';

export interface DraftReview {
  method: MethodReview;
  keywords: ProposedKeyword[];
  /** How to find out which keywords the account already has, when no saved answer says. */
  account_check: ReturnType<typeof askForAccountKeywords> | null;
}

/** Holds a saved draft against the Search method, with what the workspace knows about its keywords. */
export function reviewDraft(ctx: AppContext, ws: WorkspaceDb, spec: RecordEnvelope<CampaignSpecBody>, profile: RecordEnvelope<AccountProfileBody>): DraftReview {
  const texts = spec.body.entities.positive_keywords.filter((k) => !k.existing_resource_name).map((k) => k.text);
  const facts = keywordFacts(ws, spec.body.entities.positive_keywords.map((k) => k.text));
  const scope = spec.scope ?? profile.scope;
  const customerId = spec.body.target_customer_id ?? scope?.customer_id;
  const lookup = customerId ? lookUpAccountKeywords(ws, customerId, texts) : { found: [], unchecked: texts };
  const method = reviewAgainstMethod({ spec: spec.body, profile: profile.body, accountKeywords: lookup.found, facts });

  if (lookup.unchecked.length > 0) {
    method.not_checked.push(`Whether the account already has ${lookup.unchecked.length === texts.length ? 'these keywords' : `${lookup.unchecked.length} of the keywords: ${list(lookup.unchecked, 8)}`}.${customerId ? '' : ' The draft names no account.'}`);
  }
  return {
    method,
    keywords: proposedKeywords(spec.body, facts),
    account_check: lookup.unchecked.length > 0 && scope && scope.customer_id === customerId ? askForAccountKeywords(ctx, scope, lookup.unchecked) : null,
  };
}
