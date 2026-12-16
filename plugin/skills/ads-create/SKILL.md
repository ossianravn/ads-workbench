---
name: ads-create
description: Build a typed Search CampaignSpec, check it against the Search method and its ads for structure, factual claims, commercial fit, and editorial preferences, produce standalone coding-agent SiteBriefs, export Google Ads Editor TSV files, and reconcile Editor delivery receipts.
---

# Campaign Creation, Creative Validation, and Editor Delivery

## Workflow

1. Translate the reviewed plan into a versioned `CampaignSpec` via `ads_campaign` (`action: "save"`), following [the Search method](references/search-method.md). Give each keyword its `reason` and each ad its `angle`. Ask the user whether the campaign has EU political ads and save the answer in `eu_political_ads`; it is their statement to Google. A campaign or ad group that already runs is included with its `existing_resource_name`, so new ad groups, keywords and ads can point at it. To move a keyword, add it to its new ad group and include the old one with its `existing_resource_name` and `intended_status: "PAUSED"`. Default new campaigns, ad groups, positive keywords, and RSAs to `intended_status: "PAUSED"` unless the user explicitly requested a launch state. Negatives specify `operation: "add" | "remove"` (never paused).
2. Run `ads_campaign` (`action: "validate"`, `validation_scope: "complete"`). When it returns `account_check`, follow it and validate again, so keywords the account already has are left out. Present findings in five separate layers:
   - **Method (`review`):** broad keywords, one-word phrase keywords, too few or too similar ads, and the other rules in the method. Ask about each one with your recommendation. What the user decides to keep goes in `method_overrides` with the reason.
   - **Structure (`error`):** counts (3–15 headlines, 2–4 descriptions), double-width character lengths (30/90/15), URLs, pins, and currency/reference validity.
   - **Claims (`review`):** prices, guarantees, certifications, or numerical claims lacking current approved proof in `ads_profile`.
   - **Commercial fit (`review`):** offer/goal alignment and unpinned asset dependencies.
   - **Client/editorial (`suggestion`):** tone, avoided terms, and duplicate headlines.
3. Resolve blocking structural errors and review factual claims with the user, saving a new `CampaignSpec` revision (`expected_revision`).
4. When landing-page work is needed, save a standalone coding-agent brief via `ads_campaign` (`action: "save_site_brief"`) containing affected queries/intent, ad promise, observed issue, proposed changes, expected mechanism, and concrete acceptance criteria.
5. Show the proposal (`ads_artifact`, template `campaign_review`, with only the draft in `record_refs`) and wait for the user's go-ahead. What you write around it follows [Writing for the person who decides](references/writing.md). Then export Ads Editor files via `ads_campaign` (`action: "export"`, `export_profile_id: "google-ads-editor-tsv-utf16le-v1"`). Load [references/editor-delivery.md](references/editor-delivery.md) for import order, manual setup steps, and delivery reconciliation.
6. After the user (or optional desktop adapter) imports/checks/posts in Google Ads Editor, record observed row outcomes via `ads_campaign` (`action: "record_delivery"`).

## Completion Criteria

- The same `CampaignSpec` revision generates review artifacts, Editor TSV exports, and `EditorDelivery` row mappings.
- File generation is reported strictly as stage `exported`; `imported`, `checked`, `posted`, and `reconciled` require explicit observations or fresh live readback.
