---
name: ads-diagnose
description: Diagnose a specific Google Ads performance shift, CPA/CPL rise, conversion drop, or tracking/measurement issue using matched periods, mathematical decomposition, competing hypotheses, and conversion maturity checks.
---

# Performance and Tracking Diagnosis

## Workflow

1. Translate the user's question into a testable comparison with matching goals, date bases (`interaction` vs `conversion`), currency, and windows. If the user asks about today, preserve incomplete-day status.
2. Collect only the prerequisite recipes needed to distinguish competing causes via `ads_collect` (typically `campaign_daily`, `conversion_configuration`, `campaign_conversion_goals`, `conversion_actions`, `conversion_action_daily`, `conversion_lag`, `search_terms`, `delivery_mix`, `search_delivery_constraints`, `recent_changes`). Without a Google Ads connection, use `freshness: "queries_only"` and import the answers another tool gives, as the `ads_collect` answer describes.
3. Run `ads_analyze` with `mode: "diagnose"` (or `mode: "tracking"` for measurement/tracking investigations).
4. Inspect segment shifts and query mix via `ads_query`. Check `ads_journal` (`action: "list"`) for business-side changes in lead quality, close rate, or cohort maturity.
5. Construct an explicit competing-hypotheses table covering:
   - Explanation and mechanism
   - Supporting evidence references (`calculation_id`, `dataset_id`)
   - Counterevidence or alternative causes (especially concurrent goal/tracking changes or conversion lag)
   - Unknowns (e.g., dynamic browser consent state unavailable in core without live browser instrumentation)
   - Next discriminating observation
6. Save the finding via `ads_findings` (`action: "save"`). Recommend `retain`, `observe`, or `measure` when data is immature or confounded rather than forcing a premature account edit.

## Completion Criteria

- Distinguishes observed mathematical decomposition (CPC × CVR, mix shifts) from causal attribution.
- Explicitly checks conversion lag maturity and concurrent `recent_changes` before crediting or blaming traffic quality.
- An inconclusive diagnosis is complete when it identifies the unresolved factor and exact next observation.
