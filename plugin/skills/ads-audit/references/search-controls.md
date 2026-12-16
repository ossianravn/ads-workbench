# Core Search & AI Max Controls Reference

A control answers `unknown` and names the missing recipe when a recipe it needs was not collected or its collection failed.

| Control | Recipes it needs | What it judges |
|---|---|---|
| `MEAS-01` | `conversion_configuration`, `conversion_actions` and `campaign_conversion_goals`, and for campaigns on a custom goal `custom_conversion_goals`. Add `conversion_action_daily` to tell how many conversions each action brought | Which conversion actions bidding counts in each enabled Search campaign. Fails when a secondary action counts through a custom goal, or when no enabled primary action belongs to a goal the campaign bids on. A pass can still rest on one action with few conversions: read the names it lists together with `BID-01`. Without the goal data it answers `unknown` |
| `MEAS-02` | `recent_changes` | Conversion-action edits inside the window, to tell tracking changes from demand changes. Google's API change history has no such events, so it fails only on an imported change history and otherwise answers `unknown`: ask the user to check in Google Ads |
| `MEAS-03` | `conversion_lag` | Conversion delay: whether the recent days are still filling in |
| `INT-01` | `search_terms`, `campaign_daily` | Search terms that contain one of the profile's unwanted searches (`excluded_demand`), totalled per term, plus spend not visible as search terms. Answers `unknown` when the profile lists none: ask the user, save them, and run it again |
| `INT-02` | `ad_group_keyword_configuration`, `negative_configuration` | Confirmed and possible exact-negative collisions with active keywords |
| `STR-01` | `campaign_configuration`, `ad_group_keyword_configuration` | The same keyword and match type active in several ad groups |
| `GEO-01` | `campaign_configuration` | Presence against presence-or-interest location targeting |
| `NET-01` | `delivery_mix` | Search Partners and Display against Google Search (enabling a network alone is not a failure) |
| `SCHED-01` | `schedule_performance`, optionally `schedule_configuration` | Spend outside the configured schedule, and weak parts of the day or week |
| `AUTO-01` | `recommendation_subscriptions`, `recent_changes` | Auto-apply subscriptions and the changes they made |
| `BID-01` | `campaign_configuration`, `campaign_daily` | Conversion or value bidding with spend and nothing to bid on |
| `BUD-01` | `campaign_configuration`, `campaign_daily` | Daily budgets reached on most days, shared budgets summed |
| `IS-01` | `search_delivery_constraints` | Per campaign over the window: more than 15% of eligible impressions lost to budget, or more than 50% lost to ad rank. Rank loss is not fixed by budget |
| `AD-01` | `creative_configuration`, and `ad_text_performance` when the account is read through another tool: tools that return a flat table drop the lists of headlines and descriptions | Disapproved ads, ad groups with keywords and no enabled ad, ads at the minimum of text |
| `PAGE-01` | `landing_page_performance` | Pages over http, and pages that convert worse than chance explains |
| `CHANGE-01` | `recent_changes` | Budget, bidding and campaign-status changes to the reviewed campaigns inside the window. Campaign targeting changes (locations, schedules, campaign negatives, IP exclusions) are not read; `unknown` when the 10,000 newest changes do not reach back to the window's start |
| `AI-01` | `campaign_configuration`, `ad_group_keyword_configuration`, `ai_max_combinations`, `ai_max_expanded_urls`, `creative_configuration` | Clicks AI Max sent to pages that no ad and no profile landing page names, and the searches behind them (the same clicks as in `search_terms`); ad-group opt-outs; the combination view stays separate from search terms |
| `MIG-01` | `targeting_configuration` | Dated platform migrations (for example Search language targeting, January 2027) |

`ai_max_expansion_assets` is collected for your own questions and feeds no control. Google answers it for one campaign or for all Search campaigns in the account, never for a list, so with several campaigns in scope filter its rows on `campaign.id` yourself.
