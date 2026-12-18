---
name: ads-plan
description: Plan a new Google Ads Search campaign or ad group as a business case, from what the account does today and what the plan adds, through keywords, match types, finished ads, budget and bidding, to how the result is judged. Follows the plugin's Search method. Also advises on campaign type and designs experiments.
---

# Campaign and Experiment Planning

A campaign proposal is a **business case**. The client decides about money from it, and a specialist builds from it. Plan as the client's advisor: the request names a campaign, and the job is the result the client wants from it.

## Workflow

1. **Know what a result is worth.** Load the business profile (`ads_profile`) and the saved `opportunity` or `finding` records the plan builds on. The case needs what the client sells, which conversion counts, and what one is worth or may cost. Ask for what is missing before you plan. When the client cannot say, the account's present cost per conversion is the yardstick, named as that.
2. **Establish today.** Read what the account already does for this demand: the campaigns and keywords that catch it, the searches people typed (`search_terms`), what they cost and brought per month, and how much of the demand the ads reach (`metrics.search_impression_share` and `metrics.search_rank_lost_impression_share` per keyword in `keyword_view`). Read what holds the present figures back: the bid strategy and its target, and whether the daily budget runs out (`metrics.search_budget_lost_impression_share`). This is the baseline every gain is held against.
3. **Read the page the ads lead to:** what it offers, what it promises and what the visitor does there. The ads and every claim in them come from the page and the profile's proof. When the page will not open, ask the user for its text and wait for it.
4. **Get the keywords** through `ads-research`, and save the research in the workspace with `ads_research`, so the draft check and the weekly round can use it. The account's own searches show what converts, and keyword research shows what is missing; use both. Every keyword in the plan ends with two figures for searches a month, kept apart and named by their source, and its price in the account's currency.
   - **From keyword research:** Google's own estimate, rounded and given for groups of similar searches.
   - **From the account:** the impressions the client's own ads got on the search a month, and for a keyword with an impression share, the searches that share implies (impressions divided by the share). Say which period it covers and when the keyword ran only part of it.
5. **Weigh the case** before you design further. Split the expected result into demand the account reaches today and demand that is new, and set conversions and cost per month beside the baseline, as a range with what it rests on and what stays unknown until the campaign runs, such as the quality score in a new ad group. Your recommendation is the course those figures support.
   - When they show a larger gain somewhere else, such as one keyword that takes much of a campaign's spend at a worse price, that finding leads the proposal, also when it differs from what was asked for.
   - When the campaign that was asked for adds little to what the account already gets, the proposal says what it adds and recommends the course that adds more.
   - **Follow a figure that looks wrong to its source** before it reaches the page, such as conversions on searches from people the client cannot serve. Read which conversion action was counted (`segments.conversion_action_name`), which page those clicks landed on, and what the site's analytics recorded for the same visits when a tool in the session can read it. The page states what you found and where the reader can see it: the report, the period and the filter, with a link. The client is asked for the part only their own records hold.
     - Google Ads: `https://ads.google.com/aw/keywords/searchterms?ocid=<number>` opens the search terms report. The number stands after `ocid=` in the address bar when the account is open in Google Ads; the customer id leads to the account picker. Ask the user for it once and keep it with the account's notes. The link opens the report with the reader's last period, so the page names the period and the filter to set.
     - Google Analytics: `https://analytics.google.com/analytics/web/#/p<property id>/reports/intelligenthome` opens the property.
6. **Design it** by [the Search method](references/search-method.md), which decides campaign type, match types, bidding, ad groups and ads. A new campaign starts on phrase match and manual bids. The plan dates the move to exact as a follow-up, and says what a conversion may cost, which the weekly round holds each bid against.
   - Each keyword: does it fit what the client sells, which match type, which ad group, and why in one sentence (`reason`).
   - Start the ad groups from the draft `ads-research` made of the research's clusters (`ads_research`, `action: "ad_groups"`) when the research has clusters, and judge it as the method's "From keyword clusters to ad groups" says. The proposal's ad groups are yours: say for each what the customer wants and which page answers it. The account's own searches show what it catches today, and the draft shows the demand it does not. So hold the two against each other: an ad group of the draft with customers' searches that the plan leaves out is named in the proposal with the reason, such as a campaign that already covers it.
   - Each ad group has the traffic its ads need. Estimate its clicks a month from its keywords. Keywords with too little traffic for an ad group of their own join the nearest ad group whose ad and page answer them.
   - Write every ad in full, within Google's limits (headlines 30 characters, descriptions 90), together with the sitelinks and callouts the page supports. Save those as `asset_briefs`; they are added by hand in Google Ads.
7. **Set budget and bidding:**
   - Give each keyword its starting bid (`max_cpc`), or the ad group one for all of its keywords (`default_max_cpc`).
   - Core Editor export supports average-daily Search budgets and `MANUAL_CPC`, `MAXIMIZE_CLICKS`, `MAXIMIZE_CONVERSIONS` (optional target CPA), and `MAXIMIZE_CONVERSION_VALUE` (optional target ROAS).
   - Keep historical metrics, provider forecasts, and business scenarios distinctly labeled.
   - Pair automated bidding proposals with conversion-goal mapping and tracking readiness.
8. **Define how it is judged** as an `EvaluationSpec` (goal, mechanism, primary/secondary metrics, baseline, inference class, maturity review condition, decision rules, confounders). The proposal states it in plain words: the target, the date of the review, and what happens above and below the target.
   - A choice that waits for results, such as a higher budget in the high season, is a **follow-up** with its date and the condition that decides it. Save it with `ads_findings` as a finding with `status: "deferred"`, its `revisit` date and condition, and the snapshot or import its figures came from as `evidence_refs`, so `ads_next` brings it back on the date, and offer to put the date in the user's calendar when a tool in the session can.
9. **Write the proposal** as a file in the workspace, in the user's language, by [Writing for the person who decides](references/writing.md), and show it before building anything. Its parts, in the reader's order:

   | Part | Holds |
   | --- | --- |
   | Recommendation | Today, the problem, the proposal and the gain, in that order: what the account does for this demand now, what that costs or misses, what you propose, and what it gives per month compared with today, with its cost and what can go wrong |
   | From the client | What a yes sets in motion, and the questions only the client can answer, each as a task they can do. Many proposals need the yes alone |
   | Campaign | Type, budget, bidding, conversion that counts, location, language: each with what it means for the client |
   | Ad groups | For each: who searches and what they want, the page, expected clicks a month, every keyword with match type, starting bid, searches a month from keyword research and from the account, price per click, the account's own clicks and conversions, and the reason, and every ad as it would run |
   | Negative keywords | The account's lists the campaign reuses and the new ones, with what each keeps out |
   | How it is judged | From step 8, with each follow-up and its date |

10. When proposing a test, save a typed `ExperimentSpec` via `ads_research` (`action: "save_experiment"`):
    - Record baseline/treatment settings, shared conditions (e.g., AI Max brand inclusions/exclusions apply to both arms), required split (`50/50` for intra-campaign AI Max/broad-match experiments), eligibility observations, conversion maturity, and arm-level result requirement.
    - Disclose that direct Google experiment creation is an extension (`wider-mutations-data-manager`).

## Completion Criteria

- **The client can decide.** From the page alone, a reader can say what the account does today, what is wrong with that, what they get instead, what it costs and what can go wrong. A cold reader has confirmed it, as the writing reference describes.
- **You have checked what you can read.** Every figure the page doubts has been followed to its source, and every question to the client is one only their own records or priorities can answer.
- **A specialist can build.** Everything that would go live stands on the page as it would go live: every setting, every keyword with its figures, every ad's full text, every negative keyword. A yes is a yes to the real thing.
- The user has settled each departure from the method, and can see the supported delivery path (`reviewed_spec`, `editor_export`, or `direct_api`) before moving to `ads-create` or `ads-optimize`.
