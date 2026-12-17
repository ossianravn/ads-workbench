---
name: ads-round
description: Run the weekly round of a Google Ads account's Search campaigns. Asks who each campaign is meant to reach, sorts what people searched for into new keywords, negative keywords and keywords that reach too widely, finds good searches without ads, says which bids to raise or lower on manual bids, compares the ads and replaces the worst one, and turns the user's yes or no into files for Google Ads Editor. Use for "weekly round", "go through the search terms", "which keywords should we add or block", "which bids should we change", "which ads do badly", "ugens runde", "gennemgå søgeordene", "hvilke bud skal vi ændre", "hvilke annoncer klarer sig dårligt".
---

# Weekly Round

`ads_round` counts and sorts. You judge whether a search comes from someone its campaign is meant to reach, and you write the new ads. The user decides, by number, and puts the changes in the account. Load [references/search-method.md](references/search-method.md) for the rules behind the suggestions before you judge or write.

## Workflow

1. Open the workspace (`ads_workspace`, `action: "open"`) and read the business profile (`ads_profile`, `action: "get"`). The round stands on knowing what the client sells. If the profile does not say, ask before you go on.
2. Collect `overview_campaigns`, `searches_by_cost`, `searches_by_conversions`, `wide_keywords`, `keyword_bids`, `round_ads` and `new_ads` with `ads_collect`, for the 28 days that end yesterday.
   - With a Google Ads connection: `freshness: "live"`.
   - Without one, when another tool in the session can query the account: `freshness: "queries_only"`, and follow the steps in the answer. The queries limit themselves.
3. Start with `ads_round` (`action: "start"`). Name the account's keyword research in `keyword_datasets` if the workspace has any; it is remembered.
4. Do what the answer asks for, in its order, and call `ads_round` (`action: "judge"`) after each:
   - `follow_up_check`: what became of last week's changes.
   - `campaign_check`, then `campaign_purposes` for every campaign in `campaigns` without `reaches`: who it is meant to reach. See below.
   - `to_judge` and `keywords_to_judge`: which searches come from those people. Use `words` for what many searches share, and `campaign_ids` when a search is right in one campaign and wrong in another. A search that fits belongs where its intention is: give the `ad_group_id` when that is not the ad group that showed the ad. The client's own name belongs in a brand campaign.
   - `account_check`: which suggestions clash with keywords the account has.
   - `bid_targets`: what a conversion may cost in the campaigns on manual bids. See below.
   - `ads.ad_check`, then `new_ads` for every ad group in `ads.to_write`.
5. Read the suggestions yourself before the user does. Put the ids of those that make no sense in `leave_out`.
6. Draw the page (`action: "page"`) in the user's language and link to `page_url`. Open your message with what the page is and what you need from them: "Here are 38 suggested changes to your search ads. First I need to know whether the campaigns are for these people." While `confirm_campaigns` has anything in it, that is the first question, with each campaign's name and people written out. Then say in three to five sentences what matters most, starting with what happened since the last round, and ask for a yes or no by number. Draw the page again if you judge or write anything afterwards, because the numbers can change.
7. Save the answer (`action: "answer"`) with `accept`, `decline` and the user's own reasons, or `accept_all`. Ask about the numbers in `ask_first` one at a time, with their figures.
8. Hand over the files and what is in `by_hand`. The user pauses the old ads first, then imports the files in Google Ads Editor, looks them over and posts them. Never post them yourself.

## Who A Campaign Is For

A search is only right or wrong for the people its campaign is meant to reach, and one client can have campaigns for different people. A bicycle shop can have one campaign for people who want to buy a bicycle and another for repairs. "Used bicycle" is money wasted in the second and a good search in the first.

- **Find the signs.** `leads_to` is the page most visitors land on. Read it together with the keywords and the campaign's name. When the page can serve several kinds of people, such as a local office or a front page, read the campaign's ads too. What the account counts as a conversion says what is measured, never who is wanted.
- **Save it as a guess.** Write `reaches` as people and what they want, in the user's language, with `confirmed: false`. Judge the searches by it.
- **Ask once.** The user says whether it is right, and whether a campaign should reach others too. Save their answer with `confirmed: true`. It is remembered for every later round. Until then no keyword or block in that campaign is part of "yes to all".
- **Judge again what it changes.** When `reaches` changes, `judge_again` lists the searches that were judged for other people. Send a judgment with that campaign in `campaign_ids` for each one that is different now.

## The Reasons On The Page

`reason` is read by the cold reader of [Writing for the person who decides](references/writing.md): someone who has not seen the search and may not know the account. Say who searches and what they want, so the reader can agree or object: "Wants to buy a bicycle, not have one repaired". "Looking for a bicycle" leaves them asking why that is wrong, and "irrelevant" tells them nothing. Start with the verb, because the page also puts the reason after "Someone who searches for …". Use the same words for the people as in `reaches`.

Do not guess against the client. When the campaign's own people could just as well have typed the search, such as a service together with a town, a block shuts them out too. Put that suggestion in `leave_out` and look at the search again when it has more clicks.

## Keywords That Reach Too Widely

These are the decisions with the most money in them, so give the user both sides:

- **What it buys:** `spend_on` in `wide_keywords` and the worst searches. `not_seen` is money on searches outside the list. Say how much that is, and do not call it waste.
- **What it brings:** its conversions, its share of them, and its cost per conversion against `keyword.rest_of_search`: everything else on Search, with brand held against brand and the rest against the rest. Look at which searches the conversions came from. When they come from people who seem to want something else, hold them against a second conversion action that counts the same thing, if the account has one, and ask the user to look some of them up in the customer system before the keyword is paused or kept.

- **What is left alone:** `advice: "wait"` is a broad keyword whose conversions cost less than the rest. The round does not suggest narrowing it yet. Add the good searches behind it as keywords first, and look at it again in a later round.
- **When the user doubts:** `conversions_from_searches_that_do_not_fit` says how many of its conversions came from other people. If those were real customers, the audience is wider than you wrote, or the keyword should stay.

## Bids

In a campaign on manual bids the bid is the user's to set, and `ads_round` holds each keyword against the target: what a conversion may cost there.

- **Ask for the target once.** `bids.targets` with `from: "account"`, and `bids.without_target`, are campaigns where nobody has said it. Ask in the account's currency and save it in `bid_targets`; it is remembered. Until then the target is what a conversion cost on Search in the period, and the page says so.
- **Each suggestion carries its figures:** the bid today, the new one, the cost per conversion against the target, and the share of impressions lost on ad rank. A raise brings more clicks at a higher price each, so say what the keyword's conversions cost today when the user asks what it buys.
- **A campaign on automatic bidding gets none.** Say which bid strategy it runs when the user asks why.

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
