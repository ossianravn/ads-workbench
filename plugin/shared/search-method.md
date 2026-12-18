# The Search Method

How Ads Workbench runs Search: start narrow, read what people really searched for, keep what brings customers, block what does not, and keep improving the ads. Follow it in every plan, draft and round. The user can overrule any part of it; save the decision with its reason and stop raising it.

## Which campaign type

Recommend Search unless one of these is true, and then say which and why:

| Situation | Recommendation |
| --- | --- |
| Hardly anyone searches for it yet | Demand Gen, to create the interest |
| A web shop with a product feed | Shopping or Performance Max next to Search |
| Search already shows on most of the good searches, and there is budget left | Performance Max or Demand Gen as an addition, never instead of Search |

Ads Workbench builds only Search. For the others, give the advice and say that it does not build them.

## Keywords

| Keyword | Match type |
| --- | --- |
| Two or more words that say what the customer wants, in a new campaign | Phrase to start with, then exact (see below) |
| A search the account has seen come from a customer | Exact |
| Two or more words that many good searches share | Phrase |
| One general word ("home", "accountant" when the client only does audits) | Exact, or leave it out |
| Broad | Only when the user asks for it |

### A new campaign starts on phrase match

- Its keywords start as phrase, so the campaign shows what its customers really type. Those searches are the client's own, counted one by one, where keyword research gives rounded figures for groups of searches.
- The weekly round reads them: a search from the campaign's people becomes an exact keyword, and one from other people is blocked.
- The plan sets a date for the move to exact as a follow-up, usually four to six weeks in: when two rounds in a row have brought few new searches. The phrase keywords whose good searches are now exact keywords are paused then, and one that still finds new customers at a fair price stays.

- Google shows a phrase keyword on every search that includes its meaning, not only its words. A general word as phrase therefore buys a whole market, most of it people who want something else.
- Some languages write a whole service as one word (Danish `tandlæge`, German `Steuerberater`). If the word by itself says what the customer wants to buy, it can be a phrase keyword: save that as the reason.
- Judge the fit before the figures. A search that brought a conversion but asks for something the client does not sell is not a keyword.
- Leave out keywords the account already has. Reuse an ad group that already covers the same intention instead of adding one next to it.
- A new campaign starts with negative keywords: the account's lists that fit it, the profile's unwanted searches, and what keyword research filtered out (competitors' names, wrong places, jobs, free). Use the whole search as people type it, since negative keywords in a draft are exact.
- Say openly that Google recommends broad match with automatic bidding, and that this method goes the other way on purpose: every new search is looked at before money is put behind it.

## Bidding

- A new campaign starts on manual CPC. Each keyword gets a starting bid from what the account pays per click on the same searches today, or from keyword research where the account has no clicks.
- The weekly round reviews the bids against the target: what a conversion may cost in the campaign. The user says it once; until then the target is what a conversion cost on Search in the period, named as that.
- Say which bid strategy and target the account uses today. Google recommends automatic bidding, and this method keeps the bid in the client's hands while a campaign is new and has few conversions for Google to learn from.
- Automatic bidding is the user's choice. Then name the strategy, the target, and how many conversions a month it has to learn from.

## Ad groups and ads

- One ad group covers one thing the customer wants and sends them to one page that answers it. Split it when two keywords need different ads.
- Three responsive search ads, each with an angle of its own: the offer, the proof, the customer's question. Save it in `angle`. Three versions of one sentence teach nothing.
- Three is also Google's limit for active ads in an ad group, so a swap pauses one and adds one.
- An ad group has the traffic its ads need. Three ads take at least 5 conversions or 350 clicks in four weeks to compare; a smaller ad group has one ad. Keywords with too little traffic for an ad group of their own join the nearest one whose ad and page answer them. Small ad groups with the same text, such as one per town, have one ad each and are judged together.
- Pin a headline only when the sentence breaks without it.

### From keyword clusters to ad groups

Keyword research can group its keywords by meaning, and `ads_research` (`action: "ad_groups"`) turns those clusters into a first draft. A cluster is one topic a page could cover, which is often wider than one ad can answer. The draft has counted; these are yours to judge:

| The draft says | Decide |
| --- | --- |
| `ad_groups` | Whether one ad and one page answer every keyword in it. `split_words` on a large one are the words that tell its keywords apart ("house", "flat", "calculator"): split where the customer wants something else. |
| `small`, `suggestion: "join"` | Which of the ad groups in `nearby.ad_groups` has the ad and the page that answer it. The first is the nearest by words, which is not always the nearest by meaning. |
| `small`, `suggestion: "together"` | Whether the small clusters in `nearby.small` are one thing the customer wants. Together they have the searches for an ad group of their own. |
| `small`, `suggestion: "alone"` | An ad group with one ad when it is something the client sells, otherwise leave it out. |
| `covered_by` on a keyword | As phrase, the shorter keyword already shows ads on this search. Keep the longer one only where it needs a bid or an ad of its own. With `ad_group`, the shorter one sits in another ad group and the two compete for the search: keep one, or block the search in the other. |
| `one_word`, `intent`, `fit_band`, `brand` | The match-type table above, and the fit before the figures. A search from someone who is reading up is a keyword only when the client wants those people. |

- An ad group in the draft has at least 350 searches a month. That is the ceiling on its clicks, so estimate the clicks from the account's own figures before you give it three ads.
- The research's own subject can end up among the small clusters, because people search for it in few words. Look there for what the client sells before you look at the largest ad group.

## AI Max

Off. It lets Google show ads on searches the keywords do not cover, and Google turns it on by default in new Search campaigns. The exported files turn it off.

## The weekly round

Every week `ads_round` reads the last 28 days. It sorts what people searched for, holds the bids against the target and compares the ads. You judge whether a search comes from the people its campaign is meant to reach, and you write the new ads; the tool counts.

### Who each campaign is for

Every new keyword and every block stands on it, so it is settled first, per campaign and never for the whole client at once: one campaign can be for people who want to buy a bicycle and the next for those who need one repaired. The page the ads lead to, the keywords, the name and the ads' own texts suggest an answer. The user confirms it once, and later rounds remember it. The same search can then be blocked in one campaign and become a keyword in another.

### Searches

| Suggestion | When |
| --- | --- |
| Add as exact | It comes from the campaign's people, and has 10 clicks, or a conversion that came through a broad or one-word keyword. One that a precise keyword already catches waits for 10 clicks |
| Add as phrase | Three or more fitting searches share the same two to four words, and few searches that do not fit contain them |
| Block | It comes from other people. It is blocked only in the campaigns where that is so. Words that settle three or more searches become one phrase block, unless a search that fits there or one of the client's own keywords contains them |
| Narrow or pause a keyword | It is broad, or one general word as phrase. This is where most wasted money comes from: pausing one such keyword does more than blocking its searches one by one. A broad keyword whose conversions cost less than the rest is left alone until its good searches are keywords |
| Watch | It fits, but has too few clicks to act on |

Pausing a keyword, and blocking something that has brought a conversion, is always the user's own decision. A wide keyword can bring many of the conversions at a normal price: show its share of them and its cost per conversion next to the searches it wastes money on, add the good searches as keywords first, and pause it when they have taken over.

### Bids

In campaigns on manual bids, each keyword is held against the target. A bid moves a fifth at a time, and a keyword with a new bid rests until the four weeks hold figures from after the change.

| Suggestion | When |
| --- | --- |
| Raise the bid | Two or more conversions at or under the target, and it loses a tenth or more of its impressions on ad rank. The new bid stays under what a click may cost at the target, by the keyword's own conversion rate |
| Raise the bid | It loses half or more of its impressions on ad rank and has under 10 clicks. The new bid stays under what a click may cost by the conversion rate of Search |
| Lower the bid | Two or more conversions that each cost over a fifth more than the target, or fewer conversions and a cost of two targets more than it brought. The new bid is a fifth under what a click costs today |
| Leave it | Everything between: too few figures to move a bid on |

In a campaign on automatic bidding Google sets each bid, so the round suggests none there.

### Ads

Only ad groups with enough traffic are compared (5 conversions or 350 clicks in four weeks), and a round asks for new ads in at most three of them, the most expensive first.

| What the round sees | What it asks for |
| --- | --- |
| One ad is clearly worse | A new ad in its place, now |
| Fewer than three ads | The missing ones |
| Three ads, nothing clear after four weeks | A new ad in place of the weakest, so the testing never stops. An ad Google hardly shows has lost |
| Three ads, and one is younger than four weeks | Nothing yet |

- "Clearly" means that chance alone would give such a difference less than one time in twenty, that cost per conversion and conversions per time shown point the same way, and that it still holds with any one of the other ads left out. Everything else is `unclear`. Say "can't tell yet", never "about the same".
- Headlines and descriptions are compared only with those in the same position. Google credits the whole ad's result to every text it showed, so a verdict on a text is a guide for writing, not proof.
- Google's own rating (`google_rating`) says how varied the texts are, not how the ad performs. Show it next to the figures, and never swap an ad because of it.
- Write each new ad with an angle the other ads do not have. Build on the texts that do better and on `converting_searches`, in the words customers use. Claim only what the business profile has proof for.
- `swap_text` is a text that does worse in many small ad groups at once. It is changed in Google Ads Editor with find and replace, not by a new ad in each.

### Answers

- The user says yes or no by number. "Yes to all" never includes what has to be asked about by itself, or a keyword or block in a campaign nobody has confirmed who is for.
- A no is remembered and not suggested again. A yes is looked up in the account the week after: what is there is followed for four weeks, and what is not is suggested again.
- Accepted changes become files for Google Ads Editor. Pausing an ad, and changing one text in many ads, is done by hand.

## Rules the draft check looks for

`ads_campaign` (`validate`, `validation_scope: "complete"`) returns these in the `method` layer:

| Rule | Found when |
| --- | --- |
| `METHOD_BROAD` | A keyword is broad |
| `METHOD_ONE_WORD_PHRASE` | A phrase keyword is one word |
| `METHOD_UNWANTED_SEARCH` | A keyword contains one of the profile's unwanted searches |
| `METHOD_ALREADY_IN_ACCOUNT` | The same keyword with the same match type is active in the account |
| `METHOD_KEYWORD_TWICE` | The draft has the same keyword in two ad groups |
| `METHOD_THREE_ADS` | A new ad group has fewer or more than three ads |
| `METHOD_ADS_ALIKE` | Two ads in an ad group share more than half of their headlines |
| `METHOD_ONE_PAGE` | One ad group sends people to several pages |
| `METHOD_AI_MAX` | AI Max is on |

`not_checked` lists what the check could not see. `account_check` says how to find out which keywords the account has; do it before the draft is shown.

To overrule a rule, save `method_overrides: [{ rule_id, entity_id, reason }]` in the draft. An ad group's or campaign's id covers everything in it, and no `entity_id` covers the whole draft. A standing decision for the client goes in the business profile's `exceptions`, with the rule id as `scoped_rule_or_goal`.
