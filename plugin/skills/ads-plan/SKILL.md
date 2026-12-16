---
name: ads-plan
description: Plan a new Google Ads Search campaign or ad group, from the keywords and match types to ads, budget and bidding, following the plugin's Search method. Also advises on campaign type, designs experiments, and defines how the result is judged.
---

# Campaign and Experiment Planning

## Workflow

1. Load the business profile (`ads_profile`) and the saved `opportunity` or `finding` records the plan builds on. Read [the Search method](references/search-method.md); it decides campaign type, match types, ad groups and ads.
2. Check what the account already does for this demand: the searches people typed (`search_terms`), and whether an existing ad group covers the same intention. If one does, propose adding to it instead.
3. Get the keywords through `ads-research`, and save the research in the workspace with `ads_research` instead of only reading it: then every keyword has its searches and price, also those far down the list, and the draft check and the weekly round can use them. Use the account's own searches and keyword research together when both exist: the first shows what converts, the second what is missing.
4. Choose the keywords. For each one: does it fit what the client sells, which match type, which ad group, and why in one sentence (`reason`).
5. Set budget and bidding:
   - Core Editor export supports average-daily Search budgets and `MANUAL_CPC`, `MAXIMIZE_CLICKS`, `MAXIMIZE_CONVERSIONS` (optional target CPA), and `MAXIMIZE_CONVERSION_VALUE` (optional target ROAS).
   - Keep historical metrics, provider forecasts, and business scenarios distinctly labeled.
   - Pair automated bidding proposals with conversion-goal mapping and tracking readiness.
6. Show the proposal before building anything. Open with what it is, what the user gets out of it and the one or two decisions you need, each with your recommendation. Someone who was not in this conversation has to be able to follow it: use Google's own terms in their language, explain a match type or a column the first time it appears, and leave the details to the tables. It covers:
   - the campaign type and why, the daily budget, and how you will know it works
   - one table per ad group: keyword, match type, searches a month, price per click, why. Name the currency of the price.
   - the page each ad group uses, the three ad angles, and the searches blocked from day one
   - where the plan departs from the method, as a question with your recommendation
7. When proposing a test, save a typed `ExperimentSpec` via `ads_research` (`action: "save_experiment"`):
   - Record baseline/treatment settings, shared conditions (e.g., AI Max brand inclusions/exclusions apply to both arms), required split (`50/50` for intra-campaign AI Max/broad-match experiments), eligibility observations, conversion maturity, and arm-level result requirement.
   - Disclose that direct Google experiment creation is an extension (`wider-mutations-data-manager`).
8. Define the `EvaluationSpec` upfront (goal, mechanism, primary/secondary metrics, baseline, inference class, maturity review condition, decision rules, confounders).

## Completion Criteria

- The user has seen every keyword with its match type and reason, and has settled each departure from the method.
- User can review commercial rationale, exact resource scope, explicit assumptions, measurement design, and supported delivery path (`reviewed_spec`, `editor_export`, or `direct_api`) before moving to `ads-create` or `ads-optimize`.
