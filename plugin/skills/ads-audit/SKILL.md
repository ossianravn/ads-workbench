---
name: ads-audit
description: Run a structured Google Ads Search and AI Max account audit with complete paginated evidence, reconciled visibility residuals, effective goal hierarchy, 18 deterministic Search controls, and prioritized evidence-linked findings.
---

# Search Account Audit

## Workflow

1. Confirm workspace, selected scope, and current `ads_profile` (`action: "get"`). Establish the primary business goal (`goal_id`) and date window (default: last 28 complete account-local days vs preceding 28 days, excluding the current incomplete day).
2. Collect complete evidence via `ads_collect` (prefer `freshness: "reuse_snapshot"` if an adequate complete snapshot exists; otherwise `freshness: "live"`). Request the configuration, metric, and AI Max recipes required for the selected controls. Load [references/search-controls.md](references/search-controls.md) for the exact recipe-to-control map.
   - Without a Google Ads connection, when another tool in the session can query the account: call `ads_collect` with `freshness: "queries_only"`, run the returned queries with that tool, import each answer with `ads_import` into one snapshot, and continue at step 4 with that snapshot. The answer of `ads_collect` lists the steps.
3. Poll `ads_job` until `completed` or `partial`. Preserve and report incomplete recipes, withheld search-term residuals, and non-Search campaign inventory depth (`inventory_only`).
4. Run `ads_analyze` (`mode: "audit"`, or `"ai_max"` for focused AI Max audits).
5. Drill into decisive query or asset details with `ads_query` on saved `dataset_id`s. Never sum overlapping `ai_max_combinations` with canonical `search_terms`, and never sum delivery spend from `conversion_action_daily`.
6. Interpret the business relevance of candidate findings, separating urgent measurement/tracking issues, clear business mismatches, relevant underperforming demand, accepted exceptions, and items needing more observation.
7. Persist supported findings with `ads_findings` (`action: "save"`), citing exact `snapshot_id`, `dataset_id`, and `calculation_id` references.
8. Render a decision brief via `ads_artifact` (`action: "render"`, `template: "decision_brief"`) when a shareable report is helpful.

## Completion Criteria

- Decision brief states exact account scope, source mode, date windows, campaign-type coverage (deep Search vs non-Search inventory), and visible-query spend residual.
- Every numerical figure traces to a stored calculation or dataset query.
- Recommendations about keywords, match types and ads follow [the Search method](references/search-method.md). Keywords to add or block and ads to swap are the weekly round's work: point to `ads-round`.
- Findings distinguish clear exclusions from relevant weak performance, respect saved `profile.exceptions`, and propose concrete next steps (`change`, `retain`, `observe`, `measure`, `site_work`, or `experiment`).
