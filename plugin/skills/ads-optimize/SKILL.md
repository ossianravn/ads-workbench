---
name: ads-optimize
description: Prioritize Search interventions, prepare immutable exact-negative change sets with collision checks and SHA-256 digests, run validate_only preflight, execute authorized changes with fresh readback, reconcile uncertain writes, and prepare deliberate compensation.
---

# Search Optimization and Verified Execution

## Workflow

1. Review open findings (`ads_record`) and rank interventions by business relevance, evidence strength, plausible effect, effort, and information gained.
2. Check supported delivery route:
   - **Direct API (core v0.1):** `campaign_negative_exact_add` (campaign-scoped exact Search negatives) and `campaign_negative_created_remove` (deliberate compensation of a criterion with a `verified_added` plugin-created receipt).
   - **Weekly round (`ads-round`):** keywords to add, searches to block, keywords that catch too much and ads to swap, approved by number and delivered as files for Google Ads Editor. The rules behind it are in [the Search method](references/search-method.md).
   - **Editor export or reviewed spec:** broader budget, bid, match-type, shared-list, or campaign edits.
3. Prepare an immutable plan via `ads_changes` (`action: "prepare"`) linking `scope`, `profile_ref`, `snapshot_id`, `finding_refs`, exact `operations`, and an `evaluation_spec`.
4. Validate via `ads_changes` (`action: "validate"`) using the exact `plan_ref` and `canonical_digest`. Inspect `validate_only` API errors, `already_satisfied` items, and any unresolved negative collisions. Revise with `ads_changes` (`action: "revise"`) if changes are needed.
5. Execute via `ads_execute` with exact `plan_ref` and `digest` (and `authority_ref` when referencing a specific grant). Load [references/execution-and-authority.md](references/execution-and-authority.md) when handling `AUTHORIZATION_REQUIRED`, `UNKNOWN_WRITE_OUTCOME`, or deliberate compensation.
6. If `state` is `needs_reconciliation`, call `ads_reconcile` to inspect fresh live state before attempting any new submission.
7. Transition linked findings (`ads_findings` `action: "transition"` to `applied` with execution receipt refs) and render an `execution_receipt` artifact if helpful.

## Completion Criteria

- Exact counts distinguish `verified_added`, `verified_removed`, `already_satisfied`, `failed`, `stale`, `cancelled`, and `unresolved`.
- Operational completion is reported separately from future advertising benefit.
- Pre-existing or creator-uncertain criteria are never removed automatically.
