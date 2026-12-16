---
name: ads-overview
description: Show what runs in a Google Ads account and how it is going, as a finished page with charts. Use when the user asks for an overview, status, report, summary or visualization of the account, of one campaign type, of some campaigns or of recent changes ("giv mig et overblik", "hvad kører vi", "how are our ads doing", "what changed").
---

# Account Overview

One tool, `ads_overview`, computes every figure and draws the page. Your part is choosing what to show and saying what it means.

## Workflow

1. Open the workspace (`ads_workspace`, `action: "open"`), and take the selected account and its saved profile (`ads_profile`, `action: "get"`). If there is no profile yet, save a short one with the account's id, name, currency and time zone. An overview needs no interview about the business.
2. Choose the period. Use the one the user names. Otherwise take the last 28 full days, ending yesterday. The page compares with the same number of days just before. Google keeps the change history for 30 days only, so leave `recent_changes` out for a period that starts earlier.
3. Collect with `ads_collect` and these `recipe_ids`: `overview_campaigns`, `overview_campaigns_before`, `overview_daily`, `overview_conversions`, `recent_changes`.
   - With a Google Ads connection: `freshness: "live"`.
   - Without one, when another tool in the session can query the account: `freshness: "queries_only"`, run the five queries with that tool, and import each answer as the result describes. Each query answers with few rows, usually under 100.
4. Call `ads_overview` with the `snapshot_id` and the user's language.
   - Everything: leave `focus` out.
   - A part: `focus.channels` for campaign types, `focus.name_contains` for a name, `focus.campaign_ids` for chosen campaigns. When the answer says daily figures were left out, collect once more with the `scope.campaign_ids` it names, and call it again.
   - Brand campaigns are recognized by "brand" in the name. If the account names them differently, pass `brand_campaign_ids`. This matters: brand searches convert far cheaper, so a wrong split gives wrong verdicts.
5. Show the page: link to `page_url`, or open it if this host can show a local file. If a diagram board tool such as `show_diagram` is available, also put the returned `charts` on it, one per chart, with its `title` and `mermaid` unchanged. If the board refuses a chart, leave that one out; the page has them all.
6. Say in three to five sentences what matters, then the one next step you would take.

## Reading It

- **Lead with the result, then its cause.** "Spend rose 12% and conversions fell 7%; nearly all the extra money went to one campaign" is an overview. A list of every campaign is the table on the page.
- **Verdicts compare like with like.** `dearer` and `cheaper` mean the campaign brought clearly fewer or more conversions than the same spend brings in the other campaigns of its kind. `too_early` means too little spend to tell, `unclear` that the answer changes when a single one of those other campaigns is left out, and `alone` that it is the only one of its kind. None of the three is bad news, and none supports calling the campaign cheap or dear.
- **Check what counts as a conversion before praising or blaming.** If one action makes up nearly all of them, or valuable actions are measured and not counted, say so.
- **The last days are not finished.** Some conversions are recorded days after the click, so a drop at the end of the period may be no drop.
- **A change near a shift is a lead, not a cause.** Say that they coincide, and use `ads-diagnose` to find out.
- Use only figures from the tool's answer. If you replace the `headline`, keep to them too.

## Where To Go Next

- One campaign stands out → `ads-diagnose`.
- The user wants to know what to fix → `ads-audit`.
- The page holds the account's real figures. Save it elsewhere (`output_path`) or send it only when the user asks.
