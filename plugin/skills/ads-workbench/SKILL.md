---
name: ads-workbench
description: Route Google Ads requests across setup, doctor, synthetic demo, account overviews, weekly rounds, Search audits, diagnosis, tracking checks, keyword research, campaign planning, Ads Editor creation, exact-negative execution, business outcomes, next-action reviews, and portfolio capability reporting.
compatibility: Requires Node.js 24+ LTS and the bundled ads-workbench stdio MCP server. Works offline with synthetic demo or imported evidence before live credentials are configured.
---

# Ads Workbench

Connect Google Ads account evidence and business context to decisions, campaign deliverables, verified exact-negative changes, and later outcome reviews.

## Startup and Routing

1. Call `ads_workspace` (`action: "open"`) to open or resume the selected local workspace.
2. Call `ads_doctor` when capabilities are unknown or setup fails, then inspect the selected account and `ads_profile` (`action: "get"`).
3. Choose how account data comes in, taking the first that applies. The review is the same on all three; say which one was used.
   - **Own connection:** a Google Ads connection is configured and `ads_doctor` reads the account → `ads_collect` with `freshness: "live"`.
   - **Another tool:** no connection here, but another tool in this session can run Google Ads queries on the account → `ads_collect` with `freshness: "queries_only"`, run the queries it returns with that tool, and import the answers with `ads_import`. Follow the steps in [references/setup-and-modes.md](references/setup-and-modes.md).
   - **Report files:** neither → ask the user to export the reports named in that reference and import them. Fewer checks can run.
4. Route by requested outcome:
   - Built-in example (`demo`) → in a new workspace, call `ads_workspace` (`action: "seed_demo"`), then `ads_collect` with the `suggested_collect` it returns, then `ads_analyze` with its `profile_ref` and `goal_id`, or `ads_overview` for a page with charts. Label every figure as synthetic.
   - Overview, status, report or visualization of what runs, what it brings or what changed → follow `ads-overview`.
   - Weekly round, going through the search terms, which keywords to add or block, which ads do badly → follow `ads-round`.
   - Broad account review → follow `ads-audit`.
   - Performance shift, CPA spike, or tracking check (`tracking` alias) → follow `ads-diagnose`.
   - Keyword/market discovery or creative ideation (`ideate` alias) → follow `ads-research`.
   - Campaign/experiment strategy → follow `ads-plan`.
   - Campaign specification, RSA validation, SiteBrief, or Editor export → follow `ads-create`.
   - Prioritized actions, exact-negative plans, execution, or compensation → follow `ads-optimize`.
   - Business journal (`outcomes` alias), outcome evaluation, or due queue (`next` alias) → follow `ads-evaluate`.
   - Multi-account portfolio triage → list mapped accounts with `ads_accounts` / `ads_profile` and report that deeper multi-account triage is a separately released extension (`portfolio-triage`).
5. Load [references/setup-and-modes.md](references/setup-and-modes.md) when onboarding a new account, reading an account through another tool, importing offline files, or transferring portable workspace bundles.

## Core Operating Rules

- **One evidence owner per run:** Reuse one `snapshot_id` across reasoning steps; fetch additional recipes only when a decision depends on them.
- **Code computes, host interprets:** Rely on `ads_query`, `ads_analyze`, `ads_campaign(validate)`, and `ads_evaluate(compute)` for all totals, ratios, residuals, character counts, and deltas. Cite returned `calculation_id` and `evidence_refs`.
- **Decision brief first:** Lead with what the account does today, what is wrong with that, the recommended action (or retain/observe), what it gives compared with today, and the concrete next step. Label historical exposure separately from scenario benefits.
- **Preserve source mode:** Explicitly state `live`, `imported`, or `synthetic` mode and observation dates in every summary.
- **Match user language:** Support English and Danish prose, currency formatting, and copy rules while keeping stored canonical units and identifiers unchanged.
- **Ask only decision-relevant questions:** Infer routine defaults from saved context, mark assumptions, and ask only when an answer changes scope, recommendation, or execution.
