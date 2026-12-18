---
name: ads-research
description: Run keyword and market research from Creative Content Cloud (CCC), the account's own searches, or keyword files, ideate commercial angles, model low/base/high economic scenarios, and save structured Opportunities ready for planning.
---

# Research and Ideation

## Workflow

1. Load `ads_profile` (`action: "get"`). Unbound profiles (`account: null`) are fully supported for new-business briefs; establish offer, audience, fulfilment geography, valuable conversion, and available proof.
2. Read what the account already knows first: the searches people typed (`search_terms`) and keyword datasets saved earlier in the workspace.
3. Call `ads_research` (`action: "start"`) with explicit `seed_topics`, `country` (in English, such as `Denmark`), `language`, `source_families`, and `fit_filter` settings (`fit_filter: false` forbids `minimum_topic_fit` and `ccc_knowledge_base_document_id`). `needs_input` is the normal answer for a client: it lists the ways to get real keywords.
   - **The CCC tools are in this conversation** (`list_keyword_research`, `list_keywords`): follow the steps of the first way. Reuse a finished research, since reading costs nothing. Start a new one only after the user has said yes to the topics and to spending CCC credits.
   - **They are not:** use the account's searches, or ask for a keyword file.
   - Never write keywords, search volumes or prices from memory instead.
4. Poll `ads_job` if needed, then inspect candidates with `ads_query` on the returned `dataset_id`, most searched first. CCC's prices are in US dollars; say so when you show them next to the account's own. Both default candidates (including `fit_band: null` unclassified records) and `filtered_out` competitor terms are preserved.
5. Group candidates by customer need, intent, brand classification, and fulfilment fit. Keep semantic themes distinct from close-variant groups; do not sum close-variant volumes as independent incremental demand.
   - **The CCC tools include `get_keyword_clusters`:** let the research group its own keywords by meaning, and build on that. Read the research's clusters at `tight`, `medium` and `loose`; reading costs nothing. When the status is `not_clustered`, `cluster_keywords` makes them and costs CCC credits, so ask the user first.
   - An answer this large is saved to a file by the app, which shows its path. Pass the three paths as they are, without reading the files, to `ads_research` (`action: "ad_groups"`, `source_paths`), once per research. A small answer you save as a file yourself. The answer is a first draft of ad groups, with the whole draft in `data.file`. It has counted and judged nothing; `ads-plan` judges it by the Search method.
   - Clusters cover one keyword research. Keywords from two researches on neighbouring topics are grouped apart, so look for the same keyword in both drafts.
6. Build low/base/high economic scenarios (break-even ROAS, lead value, contribution after ads, CAC) using supplied or explicitly labeled scenario assumptions. Keep unknown margins, volumes, or close rates explicitly unknown rather than inventing industry averages.
7. Develop original messaging angles grounded in the client's approved proof (`ideate` alias), flagging where a new or improved landing page is needed.
8. Persist ranked opportunities with `ads_research` (`action: "save_opportunity"`) and optionally render `opportunity_table` via `ads_artifact`.

## Completion Criteria

- Provenance notes disclose source scope (including CCC Search Partners volume coverage) and acquisition time.
- Every saved Opportunity connects customer need → intent → offer/proof → keyword/theme group → ad promise → destination/SiteBrief → valuable conversion → next test.
- Missing live Google Ads access or missing economics still yields a clear testable brief with reversal parameters.
