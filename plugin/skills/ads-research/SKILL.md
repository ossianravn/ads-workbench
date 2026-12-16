---
name: ads-research
description: Run keyword and market research via CCC26, paid-search evidence, or imports, ideate commercial angles, model low/base/high economic scenarios, and save structured Opportunities ready for planning.
---

# Research and Ideation

## Workflow

1. Load `ads_profile` (`action: "get"`). Unbound profiles (`account: null`) are fully supported for new-business briefs; establish offer, audience, fulfilment geography, valuable conversion, and available proof.
2. Reuse existing paid search-term evidence (`ads_query`) and prior CCC runs before creating a new upstream paid job.
3. Call `ads_research` (`action: "start"`) with explicit `seed_topics`, validated CCC `country` and `language`, explicit `source_families`, and `fit_filter` settings (`fit_filter: false` forbids `minimum_topic_fit` and `ccc_knowledge_base_document_id`). `needs_input` means the plugin has no keyword source for this business: use one of the ways the answer lists. Never write keywords, search volumes or prices from memory instead.
4. Poll `ads_job` if needed, then inspect candidates with `ads_query` on the returned `dataset_id`. Both default candidates (including `fit_band: null` unclassified records) and `filtered_out` competitor terms are preserved.
5. Group candidates by customer need, intent, brand classification, and fulfilment fit. Keep semantic themes distinct from close-variant groups; do not sum close-variant volumes as independent incremental demand.
6. Build low/base/high economic scenarios (break-even ROAS, lead value, contribution after ads, CAC) using supplied or explicitly labeled scenario assumptions. Keep unknown margins, volumes, or close rates explicitly unknown rather than inventing industry averages.
7. Develop original messaging angles grounded in the client's approved proof (`ideate` alias), flagging where a new or improved landing page is needed.
8. Persist ranked opportunities with `ads_research` (`action: "save_opportunity"`) and optionally render `opportunity_table` via `ads_artifact`.

## Completion Criteria

- Provenance notes disclose source scope (including CCC Search Partners volume coverage) and acquisition time.
- Every saved Opportunity connects customer need → intent → offer/proof → keyword/theme group → ad promise → destination/SiteBrief → valuable conversion → next test.
- Missing live Google Ads access or missing economics still yields a clear testable brief with reversal parameters.
