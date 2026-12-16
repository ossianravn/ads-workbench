---
name: ads-round
description: Run the weekly round of a Google Ads account's Search campaigns. Sorts what people searched for into keywords to add, searches to block and keywords that catch too much, finds good searches without ads, compares the ads and replaces the worst one, and turns the user's yes or no into files for Google Ads Editor. Use for "weekly round", "go through the search terms", "which keywords should we add or block", "which ads do badly", "ugens runde", "gennemgå søgeordene", "hvilke annoncer klarer sig dårligt".
---

# Weekly Round

`ads_round` counts and sorts. You judge whether a search fits what the client sells, and you write the new ads. The user decides, by number, and puts the changes in the account. Load [references/search-method.md](references/search-method.md) for the rules behind the suggestions before you judge or write.

## Workflow

1. Open the workspace (`ads_workspace`, `action: "open"`) and read the business profile (`ads_profile`, `action: "get"`). The round stands on knowing what the client sells. If the profile does not say, ask before you go on.
2. Collect `overview_campaigns`, `searches_by_cost`, `searches_by_conversions`, `wide_keywords`, `round_ads` and `new_ads` with `ads_collect`, for the 28 days that end yesterday.
   - With a Google Ads connection: `freshness: "live"`.
   - Without one, when another tool in the session can query the account: `freshness: "queries_only"`, and follow the steps in the answer. The queries limit themselves.
3. Start with `ads_round` (`action: "start"`). Name the account's keyword research in `keyword_datasets` if the workspace has any; it is remembered.
4. Do what the answer asks for, in its order, and call `ads_round` (`action: "judge"`) after each:
   - `follow_up_check`: what became of last week's changes.
   - `to_judge` and `keywords_to_judge`: which searches fit. Use `words` for what many searches share. A search that fits belongs where its intention is: give the `ad_group_id` when that is not the ad group that showed the ad. The client's own name belongs in a brand campaign.
   - `account_check`: which suggestions clash with keywords the account has.
   - `ads.ad_check`, then `new_ads` for every ad group in `ads.to_write`.
5. Read the suggestions yourself before the user does. Put the ids of those that make no sense in `leave_out`.
6. Draw the page (`action: "page"`) in the user's language and link to `page_url`. Say in three to five sentences what matters most, starting with what happened since the last round, and ask for a yes or no by number. Draw it again if you judge or write anything afterwards, because the numbers can change.
7. Save the answer (`action: "answer"`) with `accept`, `decline` and the user's own reasons, or `accept_all`. Ask about the numbers in `ask_first` one at a time, with their figures.
8. Hand over the files and what is in `by_hand`. The user pauses the old ads first, then imports the files in Google Ads Editor, looks them over and posts them. Never post them yourself.

## Keywords That Catch Too Much

These are the decisions with the most money in them, so give the user both sides:

- **What it buys:** `spend_on` in `wide_keywords` and the worst searches. `not_seen` is money on searches outside the list. Say how much that is, and do not call it waste.
- **What it brings:** its conversions, its share of them, and its cost per conversion against `keyword.rest_of_search`: everything else on Search, with brand held against brand and the rest against the rest. Look at which searches the conversions came from. When they come from people who seem to want something else, hold them against a second conversion action that counts the same thing, if the account has one, and ask the user to look some of them up in the customer system before the keyword is paused or kept.

When such a keyword brings many of the conversions at a normal price, pausing it can cost real customers. Say so, and suggest adding the good searches as keywords this week and pausing it in a later round.

## Reading It

- `unclear` about an ad means it cannot be told yet, never that the ads are equal.
- A conversion does not make a search fit, and a missing one does not make it bad.
- Figures under `since` on last week's changes cover only the days since then. Judge a new keyword or ad after four weeks.
- Say what the round did not see. `not_checked` and the last part of the page list it.

## Every Week

Offer to repeat it. If this host can schedule tasks, propose a weekly one whose prompt names the workspace and this skill. It can do everything up to the page; the answers are the user's. Without scheduling, `ads_next` reminds about the round when a week has passed.

## Where To Go Next

- A good search has no ad group that fits → `ads-create`.
- The user wants to know why results moved → `ads-diagnose`.
- The account has no keyword research → `ads-research`.
