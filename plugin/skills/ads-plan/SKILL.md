---
name: ads-plan
description: Convert saved opportunities or audit findings into a structured Google Ads Search campaign strategy, budget/bidding scenarios, native experiment specification, and pre-launch evaluation design.
---

# Campaign and Experiment Planning

## Workflow

1. Load the business profile (`ads_profile`), relevant saved `opportunity` or `finding` records (`ads_record`), and any account snapshot evidence.
2. Design campaign structure, targeting intent (location presence vs interest, languages, networks), offer-to-landing-page mapping, and creative direction aligned to the primary business goal.
3. Specify budget and bidding strategy:
   - Core Editor export supports average-daily Search budgets and `MANUAL_CPC`, `MAXIMIZE_CLICKS`, `MAXIMIZE_CONVERSIONS` (optional target CPA), and `MAXIMIZE_CONVERSION_VALUE` (optional target ROAS).
   - Keep historical metrics, provider forecasts, and business scenarios distinctly labeled.
   - Pair automated bidding proposals with conversion-goal mapping and tracking readiness.
4. When proposing a test, save a typed `ExperimentSpec` via `ads_research` (`action: "save_experiment"`):
   - Record baseline/treatment settings, shared conditions (e.g., AI Max brand inclusions/exclusions apply to both arms), required split (`50/50` for intra-campaign AI Max/broad-match experiments), eligibility observations, conversion maturity, and arm-level result requirement.
   - Disclose that direct Google experiment creation is an extension (`wider-mutations-data-manager`).
5. Define the `EvaluationSpec` upfront (goal, mechanism, primary/secondary metrics, baseline, inference class, maturity review condition, decision rules, confounders).

## Completion Criteria

- User can review commercial rationale, exact resource scope, explicit assumptions, measurement design, and supported delivery path (`reviewed_spec`, `editor_export`, or `direct_api`) before moving to `ads-create` or `ads-optimize`.
