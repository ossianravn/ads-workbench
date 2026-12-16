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
| A search that clearly comes from a customer | Exact |
| Two or more words that many good searches share | Phrase |
| One general word ("home", "accountant" when the client only does audits) | Exact, or leave it out |
| Broad | Only when the user asks for it |

- Google shows a phrase keyword on every search that includes its meaning, not only its words. A general word as phrase therefore buys a whole market, most of it people who want something else.
- Some languages write a whole service as one word (Danish `tandlæge`, German `Steuerberater`). If the word by itself says what the customer wants to buy, it can be a phrase keyword: save that as the reason.
- Judge the fit before the figures. A search that brought a conversion but asks for something the client does not sell is not a keyword.
- Leave out keywords the account already has. Reuse an ad group that already covers the same intention instead of adding one next to it.
- Block from day one: the profile's unwanted searches, and what keyword research filtered out (competitors' names, wrong places, jobs, free). Use the whole search as people type it, since blocks are exact.
- Say openly that Google recommends broad match with automatic bidding, and that this method goes the other way on purpose: every new search is looked at before money is put behind it.

## Ad groups and ads

- One ad group covers one thing the customer wants and sends them to one page that answers it. Split it when two keywords need different ads.
- Three responsive search ads, each with an angle of its own: the offer, the proof, the customer's question. Save it in `angle`. Three versions of one sentence teach nothing.
- Three is also Google's limit for active ads in an ad group, so a swap pauses one and adds one.
- Three ads are needed where there is traffic to compare them: at least 5 conversions or 350 clicks in four weeks. Small ad groups with the same text, such as one per town, can have one ad each and are judged together.
- Pin a headline only when the sentence breaks without it.

## AI Max

Off. It lets Google show ads on searches the keywords do not cover, and Google turns it on by default in new Search campaigns. The exported files turn it off.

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
