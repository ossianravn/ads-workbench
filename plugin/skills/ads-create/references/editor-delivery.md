# Google Ads Editor Delivery Reference

## Export Profile (`google-ads-editor-tsv-utf16le-v1`)

- Encoding: UTF-16LE with BOM, tab-delimited `.tsv`, English headers, period decimal separator, no thousands separators, Target ROAS formatted as percentage (`4` -> `400%`).
- Column names and values are the ones Google Ads Editor 14.14 lists in its own program. Importing the files has not been tried.
- Every export includes `editor-mapping.json`, `campaign-review.md` (the proposal in plain words), explicit `manual_setup_steps`, and any `unsupported_planning_fields`.
- New campaigns are written with `AI Max` as `Disabled`.
- A campaign or ad group that already runs is only named by the rows inside it. Its own row would carry a status and a budget and could pause it, so it is written only when its id is in `entity_ids`.

## Per-Family Import Order and Context

1. `01-campaigns.tsv` — **Account → Import → From file** (Campaigns)
2. `02-locations.tsv` — **Locations → Make multiple changes** (one `Location ID` per row)
3. `03-ad-groups.tsv` — **Ad groups → Make multiple changes**
4. `04-positive-keywords.tsv` — **Keywords → Make multiple changes**
5. `05-campaign-negatives.tsv` — **Keywords, Negative → Make multiple changes** (select campaign-level destination)
6. `06-responsive-search-ads.tsv` — **Ads → Responsive search ads → Make multiple changes** (`#Original` columns included for identity-preserving existing-ad edits)

## Stage Progression

- `exported`: TSV files and manifest written locally; nothing changed in Editor or Google Ads.
- `imported`: User or adapter imported files and reported per-row outcomes (`added`, `updated`, `unchanged`, `skipped`, `error`).
- `checked`: Google Ads Editor Check changes completed.
- `posted`: Changes posted in Editor (user-observed basis until live readback).
- `reconciled`: Fresh live account read verified identities and activation states against the `CampaignSpec`.
