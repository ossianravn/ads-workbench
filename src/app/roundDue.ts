import type { Scope } from '../contracts/common.ts';
import type { NextActionItem } from '../contracts/outcomes.ts';
import type { RoundBody } from '../contracts/round.ts';
import { withAnswers } from '../domain/roundAnswers.ts';
import type { WorkspaceDb } from '../store/workspaceDb.ts';

const WEEK = 7 * 86_400_000;

/** The newest round of each account, when it still waits for answers or a week has passed since it was last touched. */
export function roundsDue(ws: WorkspaceDb, scope: Scope | undefined, asOf: string): NextActionItem[] {
  const rounds = ws.records.listHeads<RoundBody>({ kind: 'round', scope, limit: 100 }).items.sort((a, b) => a.created_at.localeCompare(b.created_at));
  const newest = [...new Map(rounds.map((r) => [r.scope?.customer_id, r])).values()];
  return newest.flatMap((r): NextActionItem[] => {
    const open = withAnswers(r.body.changes, r.body.answers).filter((a) => a.state === 'open').length;
    const old = Date.parse(asOf) - Date.parse(r.created_at) >= WEEK;
    if (!old && open === 0) return [];
    return [{
      id: `next_round_${r.id}`,
      source_kind: 'round',
      source_ref: { id: r.id, revision: r.revision },
      scope: r.scope,
      reason_it_matters_now: old ? `The last weekly round of account ${r.scope?.customer_id} is from ${r.created_at.slice(0, 10)}.` : `${open} suggestion(s) of the weekly round wait for a yes or no.`,
      priority_reasons: { business_relevance: 'Stops money going to searches that do not fit', evidence_strength: 'The searches and ads of the last 28 days', plausible_effect: 'Fewer unfit searches and better ads, a little every week', effort: 'low', information_gained: 'What became of the changes from the last round' },
      supporting_evidence: [{ record_id: r.id, revision: r.revision }],
      prerequisites: old ? ['Collect the round recipes for the 28 days that end yesterday'] : [],
      suggested_action: old ? 'Start a new round with ads_round(start).' : 'Show the page with ads_round(page) and save the answers with ads_round(answer).',
      recommended_workflow: 'ads-round',
      status: old ? 'due' : 'ready',
    }];
  });
}
