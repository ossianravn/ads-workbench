---
name: ads-evaluate
description: Log or import business outcomes in the journal, evaluate executed interventions against baselines and concurrent confounders, save reasoned Outcome verdicts, and review the prioritized next-action queue.
---

# Business Journal, Evaluation, and Next Queue

## Business Outcomes (`outcomes` alias)

1. Capture conversational observations via `ads_journal` (`action: "append"`) or CSV v1 files via `ads_journal` (`action: "import"`, default `commit_mode: "all_valid"`).
2. Preserve `null` (unknown) versus literal `"0"` (observed zero), explicit `cohort_id`, `cohort_basis`, `observed_at`, `completeness`, and `maturity`.
3. Use `ads_journal` (`action: "correct"`) to supersede a prior entry while retaining audit history.
4. Call `ads_journal` (`action: "list"`) to review active observations, surface `overlap_warnings`, and check whether lead and customer cohorts are compatible for close-rate calculations.

## Intervention Evaluation

1. Run `ads_evaluate` (`action: "compute"`) with the saved `intervention_ref` (plan or execution), `followup_snapshot_ids`, relevant `journal_entry_refs`, and optional `control_snapshot_ids`.
2. Review the deterministic `EvaluationDraft`: before/after deltas, journal cohort close rate, maturity status, `concurrent_changes`, and `permissible_inference_classes`. A concurrent change is marked as confounding when it touches a budget, the bid strategy or its target, a conversion setting, or a campaign's status, networks or location rule. Not marked, so ask the user about them: ad group, ad and keyword changes; campaign targeting changes (locations, schedules, negatives), which the change history does not read; and conversion-action edits, which Google's API does not report.
3. Save a reasoned verdict via `ads_evaluate` (`action: "save"`): `maintain`, `expand`, `revise`, `reverse`, `observe`, or `inconclusive`. Respect `permissible_inference_classes` (never upgrade a descriptive before/after comparison to `experimental`).
4. A `reverse` verdict proposes preparing a deliberate compensation plan; it does not execute any removal automatically.
5. Render an `outcome_review` artifact with `ads_artifact` when reporting to stakeholders.

## Next-Action Queue (`next` alias)

- Call `ads_next` (`as_of`, `limit`) to surface uncertain reconciliations, due evaluations, open high-priority findings, and deferred items whose revisit condition is now met. Explain priority reasons clearly.
