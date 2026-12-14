---
name: ads-create
description: Build a typed Search CampaignSpec, validate RSAs across structure, factual claims, commercial fit, and editorial preferences, produce standalone coding-agent SiteBriefs, export Google Ads Editor TSV files, and reconcile Editor delivery receipts.
---

# Campaign Creation, Creative Validation, and Editor Delivery

## Workflow

1. Translate the reviewed plan into a versioned `CampaignSpec` via `ads_campaign` (`action: "save"`). Default new campaigns, ad groups, positive keywords, and RSAs to `intended_status: "PAUSED"` unless the user explicitly requested a launch state. Negatives specify `operation: "add" | "remove"` (never paused).
2. Run `ads_campaign` (`action: "validate"`, `validation_scope: "complete"`). Present findings in four separate layers:
   - **Structure (`error`):** counts (3–15 headlines, 2–4 descriptions), double-width character lengths (30/90/15), URLs, pins, and currency/reference validity.
   - **Claims (`review`):** prices, guarantees, certifications, or numerical claims lacking current approved proof in `ads_profile`.
   - **Commercial fit (`review`):** offer/goal alignment and unpinned asset dependencies.
   - **Client/editorial (`suggestion`):** tone, avoided terms, and duplicate headlines.
3. Resolve blocking structural errors and review factual claims with the user, saving a new `CampaignSpec` revision (`expected_revision`).
4. When landing-page work is needed, save a standalone coding-agent brief via `ads_campaign` (`action: "save_site_brief"`) containing affected queries/intent, ad promise, observed issue, proposed changes, expected mechanism, and concrete acceptance criteria.
5. Export Ads Editor files via `ads_campaign` (`action: "export"`, `export_profile_id: "google-ads-editor-tsv-utf16le-v1"`). Load [references/editor-delivery.md](references/editor-delivery.md) for import order, manual setup steps, and delivery reconciliation.
6. After the user (or optional desktop adapter) imports/checks/posts in Google Ads Editor, record observed row outcomes via `ads_campaign` (`action: "record_delivery"`).

## Completion Criteria

- The same `CampaignSpec` revision generates review artifacts, Editor TSV exports, and `EditorDelivery` row mappings.
- File generation is reported strictly as stage `exported`; `imported`, `checked`, `posted`, and `reconciled` require explicit observations or fresh live readback.
