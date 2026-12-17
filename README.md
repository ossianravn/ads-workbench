<p align="center">
  <img src="assets/header.jpg" alt="A workbench seen from above with four steps laid out from left to right. 1 Ask: a note that says 'Where is our ad budget being wasted?'. 2 Review: a magnifying glass over a long list of search terms, with one line highlighted: 'free tax advice, 2,400 kr, 0 leads'. 3 Approve: a card stamped 'Approved'. 4 Follow up: a calendar with a circled date and a rising chart." width="100%">
</p>

<h1 align="center">Ads Workbench</h1>

<p align="center">
  <strong>Lets your AI assistant review your Google Ads account, prepare the fixes,<br>and check a few weeks later whether they worked.</strong>
</p>

<p align="center">
  <a href="#what-works-today"><img src="https://img.shields.io/badge/status-early%20version%200.1-D97706?style=flat-square" alt="Status: early version 0.1"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/price-free%20%C2%B7%20open%20source-059669?style=flat-square" alt="Free and open source"></a>
</p>

---

Ads Workbench is a free add-on for an AI assistant. You ask about your Google Ads account in plain language. The assistant answers from the whole account, shows the figures each answer rests on, and changes nothing until you have approved it.

It is made for people responsible for Google Ads results, in a company or at an agency. An overview covers every campaign type. Reviews, new campaigns and changes cover Search campaigns today, including those that use AI Max, the Google setting that lets Google show your ads on more searches than your keywords cover.

It runs in three assistants: **Claude Code** from Anthropic, **Codex** from OpenAI and **Antigravity** from Google. Claude Code is also the Code tab of the Claude desktop app, so it runs there too. These are the assistants that are installed on your own computer and can work with files and programs there. The chat versions in a web browser, such as ChatGPT or Gemini on the web, cannot run it.

> **This is an early version.** An assistant has reviewed one real campaign with it in a chat, and drawn an overview of one real account. It comes with a made-up example company to try it on. [What works today](#what-works-today) has the details.

## What you can ask

| You ask | You get |
| --- | --- |
| "Give me an overview of everything we run in Google Ads." | A page with charts you can show at a meeting: what you spend, what it brings, which campaigns stand out, and what was changed. Also for one campaign type or the campaigns you name |
| "Where are we wasting money in our Search campaigns?" | The problems that cost the most, each with the amount and the figures behind it |
| "Do this week's round on our Search campaigns." | First a question: who is each campaign meant to reach? Then a page with numbered suggestions: new keywords, negative keywords for the campaigns where a search comes from the wrong people, keywords that reach too widely, and a new ad in place of the one that does worst. Each says what the problem is, what it costs and what you risk. You answer yes or no by number and get files for Google Ads Editor. The next round starts with what became of them |
| "Why did our cost per lead go up last month?" | The likely causes, kept apart: different searches, dearer clicks, leads that have not been counted yet, or a setting someone changed |
| "Which searches should we go after for our bookkeeping service?" | Keyword ideas grouped by what the searcher wants, matched to your services and pages, and the negative keywords to start with |
| "Plan a Search campaign for our new service." | A proposal with every keyword, how closely a search has to match it, how often people search for it, what a click costs and why it is there, plus three ads per group and a budget |
| "Write the ads and get the campaign ready." | Ads that fit Google's length limits and promise only what you can back up, as files ready for Google Ads Editor |
| "Block the searches that don't fit us." | A list of searches to block, which you approve before anything changes |
| "Did last month's changes work?" | A verdict on each change: keep it, do more of it, adjust it, undo it, give it more time, or cannot be judged |

The first time you use it on an account, the assistant asks you about the business: what you sell, who you do not want to reach, which enquiries count as real leads, and roughly what a customer is worth. It measures the account against those answers.

## What a review finds

Ads Workbench includes a made-up Danish accounting firm, Nordic Skat & Revision, so you can try it without connecting anything. A review of that firm's account reports this:

- **Money spent on the wrong searches.** DKK 2,400 went to people searching for "gratis rådgivning skat" (free tax advice) and DKK 950 to "studiejob bogholder" (student job as a bookkeeper). Neither search produced a lead. The firm sells paid accounting to companies.
- **A brochure download counted as a lead.** One campaign tells Google to chase PDF brochure downloads as well as real enquiries, so Google bids for people who only want the brochure.
- **Recent days that look worse than they are.** 62.5% of the firm's leads arrive more than two days after the click. The last few days of any report are therefore incomplete, and the review says so before anyone cuts a campaign because of them.
- **Spend that Google does not itemise.** DKK 500 of the Search spend cannot be traced to any search Google reports. It is shown on a line of its own.

Every finding names the figures it rests on. Where the data is missing, the finding says "unknown".

## It has an opinion on how to run Search

Most tools leave the choices to Google. Ads Workbench follows [a method of its own](plugin/shared/search-method.md):

- **Start narrow.** It proposes exact and phrase keywords, and no broad ones. Google recommends broad match with automatic bidding; Ads Workbench goes the other way so that you see each new search before you put money behind it.
- **A new campaign learns from its own searches.** Its keywords start as phrase, the weekly round turns the searches that fit into exact keywords, and the plan sets the date for moving to exact.
- **You set the bids.** A new campaign starts on manual bids from what the account already pays per click. The weekly round holds each bid against what a conversion may cost and says which to raise or lower, a fifth at a time. Automatic bidding is yours to choose.
- **One thing per ad group.** One intention, one page that answers it, and three ads that try different angles.
- **AI Max stays off.** Google turns it on by default in new campaigns.
- **A little every week.** The searches that bring customers become keywords, the ones that do not fit are blocked, and the weakest ad is replaced.

You can overrule any of it. It asks why, saves your reason, and does not bring it up again.

## Nothing changes without your approval

Reviewing an account never changes it. Changes happen in one of two ways, and both end with you.

**Blocking a search.** This is the only change Ads Workbench makes in Google Ads itself: it can add a search as a negative keyword (exact match) in one campaign, so your ads stop showing on it, and it can remove a negative keyword it added earlier. Before it does, the assistant shows you the plan and gives you a command. You run that command yourself in a command window (Terminal on a Mac, PowerShell on Windows) and type `APPROVE`. Saying yes in the chat is not enough, and the assistant cannot run the command for you. That way no change can happen because an assistant misread a message or approved its own plan. Afterwards it reads the account again and saves a receipt of what Google stored.

**Everything larger.** New campaigns, ad groups, keywords and ads are delivered as files for Google Ads Editor, Google's free desktop program. You import the files, look them over in Editor and publish them yourself.

Ads Workbench cannot change budgets, bids, campaign status or your existing ads.

## It comes back to see whether a change worked

Blocking a search does not by itself save money, because Google spends the budget on other searches instead. What counts is whether those searches bring better leads. So Ads Workbench saves each change together with what it was expected to do and a date to look again.

When that date has passed, the assistant brings the change up the next time you work on the account. You give it the results from your CRM or sales system for the period (leads, customers, revenue), typed into the chat or as a spreadsheet file. It checks whether something else in the account changed at the same time, and gives its verdict: keep it, do more of it, adjust it, undo it, give it more time, or cannot be judged.

## Where your data goes

- **No subscription and no Ads Workbench account.** It is free and open source. You need one of the three AI assistants, which have their own prices.
- **Stored on your computer.** Ads Workbench has no server. What it collects from Google Ads is saved in a folder on your computer, one folder per client. You can back the folder up, move it, or open it later in another of the three assistants.
- **Read by your assistant.** The figures the assistant uses to answer you pass through the company behind that assistant, like everything else you do in it.
- **Access to Google Ads is stored apart from the client folders.** Sharing a client folder does not share your access.

## What works today

Version 0.1 is an early release.

| Part | Where it stands |
| --- | --- |
| The built-in example company | Works when automated tests run it from review to follow-up. |
| The three AI assistants | Installs and starts in Claude Code and Codex, and passes Antigravity's check of the add-on. In Claude Code, it has held a conversation about the example company: the review, a plan to block two searches, and follow-up questions, with figures that matched the example's data. Nobody has yet held one in Codex, in Antigravity or in the Claude desktop app, so expect rough edges there. |
| The overview page | Works in Claude Code on the example company and on one real account, where the spend, clicks and conversions matched a separate check. The real account ran Search and Demand Gen; other campaign types have not been tried on real data. |
| The weekly round | Works on the example company and on one real account, read through a separate connector: an assistant in Claude Code ran it by itself, from the searches to the files for Google Ads Editor. The suggestions have not been carried out in a real account yet. Bid suggestions are tested on made-up figures only: no real account with a campaign on manual bids has been read. Ads in small ad groups are compared only when the whole account is read through a Google Ads connection or imported files. |
| Your own exported reports | Built, but it misreads some reports the way Google Ads exports them: title rows, total rows, and numbers written with a decimal comma. Not ready to base decisions on. |
| Your account read through another tool | Works on one real campaign: an assistant in Claude Code ran the full review by itself through a separate read-only connector, and the data it collected matched a separate check. Nobody has yet tried it in Codex or Antigravity. |
| A live connection to Google Ads | Built, but never run against a real account. Try it on an account where mistakes are cheap. |
| Files for Google Ads Editor | Produced and checked by automated tests. Not yet imported into Editor itself. |
| Campaign types | An overview shows all of them. A review covers Search and AI Max; it lists Performance Max, Shopping, Display and Video so their spend stays visible, but does not analyse them. |

## Try it with the example company

Installing takes a command window. If that is not for you, hand this section to a colleague who is used to one.

You need one of the three assistants, [Git](https://git-scm.com) and [Node.js](https://nodejs.org) version 24 or newer.

**1. Download and build**

```bash
git clone https://github.com/ossianravn/ads-workbench.git
cd ads-workbench
npm install
npm run build
```

**2. Add it to your assistant**

Claude Code and the Claude desktop app, once:

```bash
claude plugin marketplace add /path/to/ads-workbench
claude plugin install ads-workbench@ads-workbench-development
```

The two share what is installed, so these lines cover both. In the desktop app, Ads Workbench is there in a local session in the **Code** tab; the Chat and Cowork tabs keep their own add-ons and do not get it. If your command window does not know `claude`, install [Claude Code](https://claude.com/claude-code) first. Claude reads Ads Workbench from the folder you built, so leave that folder where it is.

Codex, once:

```bash
codex plugin marketplace add /path/to/ads-workbench
codex plugin add ads-workbench@ads-workbench-development
```

Antigravity, once:

```bash
agy plugin install ./dist/antigravity/ads-workbench
```

**3. Ask for the example**

> Create a folder called ads-workbench-demo in my home folder, open it as an Ads Workbench workspace, run the built-in example, and show me the top findings.

The assistant loads the example company, reviews its account and walks you through the findings, a change to approve and the follow-up. No Google Ads account is involved.

If the assistant cannot start Ads Workbench, the usual cause is an older Node.js. [Setup and reference](docs/setup-and-reference.md#if-the-assistant-cannot-start-ads-workbench) explains the fix.

### Get the latest version

In the `ads-workbench` folder:

```bash
git pull
npm install
npm run build
```

Claude Code and the Claude desktop app read the folder you just rebuilt, so they need nothing more. Codex and Antigravity keep their own copy, so run the `codex plugin add` or `agy plugin install` line from step 2 again. Then start a new conversation.

## Use it on your own account

There are three ways to bring in your own figures. All are described step by step in [Setup and reference](docs/setup-and-reference.md#use-your-own-account).

- **Export reports from Google Ads** and ask the assistant to import them. This needs no technical setup, and runs the search-term check only.
- **Let another tool read the account.** If your assistant already has a tool that can query your Google Ads account, ask it to review the account through that tool. Every check runs, with no Google setup in Ads Workbench.
- **Connect to Google Ads directly.** This needs a Google Cloud project and takes someone technical to set up once.

## For developers

[Setup and reference](docs/setup-and-reference.md) covers how Ads Workbench is built, every check a review runs, the command-line tool, connecting accounts, and what has and has not been verified.

To try a build in Claude Code without installing it, start it with `claude --plugin-dir dist/claude/ads-workbench`.

Ads Workbench is released under the [MIT License](LICENSE). The projects it builds on are listed in [NOTICE](NOTICE).
