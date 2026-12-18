# Setup and reference

This page is for the person who installs Ads Workbench, connects it to an account or works on its code. The [README](../README.md) explains what Ads Workbench does in plain language.

- [How it is built](#how-it-is-built)
- [What a review checks](#what-a-review-checks)
- [How changes are made](#how-changes-are-made)
- [How follow-up works](#how-follow-up-works)
- [Where things are stored](#where-things-are-stored)
- [Skills and tools](#skills-and-tools)
- [If the assistant cannot start Ads Workbench](#if-the-assistant-cannot-start-ads-workbench)
- [The command-line tool](#the-command-line-tool)
- [Use your own account](#use-your-own-account)
- [What version 0.1 covers](#what-version-01-covers)
- [What has been verified](#what-has-been-verified)
- [Development and attribution](#development-and-attribution)

## How it is built

<p align="center">
  <img src="../assets/architecture-split.svg" alt="Architecture diagram. On the left a local TypeScript MCP engine that pages through data, does the money and conversion-lag arithmetic, runs the checks, validates ads and guards writes. In the centre a SQLite file holding six kinds of record: profile, capability, snapshot, finding, change set and outcome. On the right the AI agent with eight Google Ads skills, which judges business fit, diagnoses causes and explains trade-offs." width="100%">
</p>

Ads Workbench is an agent plugin: a local MCP server (TypeScript, stdio, 22 tools) plus 9 Agent Skills. It runs inside Claude Code, Codex or Antigravity, needs no AI API key of its own and has no hosted backend.

The work is split in two. Code does what must be exact: paging through every row of a report, adding up money, checking ad lengths, and guarding every write. The agent does what needs judgment: whether a search fits the business, which explanation is most likely, what to do first.

Raw data stays out of the conversation. It is saved as versioned records in `workbench.sqlite`: the business profile, capability checks, account snapshots, findings, change plans and outcome verdicts. The agent reads summaries and fetches detail when it needs it.

When a workspace is opened for an account, the agent interviews the user once to record the **business profile**: offers, demand to exclude, which conversion actions stand for real revenue, a rough close rate or margin, and which ad claims can be proven. The profile is updated in chat; nobody edits JSON by hand.

## What a review checks

<p align="center">
  <img src="../assets/audit-triage.svg" alt="Diagram of the built-in example, Nordic Skat and Revision. Complete account inputs (12,001 search terms over two pages, 500 DKK of spend Google does not itemise, 62.5 percent of conversions arriving late, a custom conversion goal, and AI Max URL data) lead to four different actions: exclude a search, observe a search during the conversion delay, clean up the conversion goal, and fix AI Max sending traffic to the careers page." width="100%">
</p>

A review compares complete account data with the business profile before it proposes anything.

- **Every page of search terms, and the spend Google does not itemise.** Search-term reports are paged past Google's 10,000-row boundary. Visible search-term cost is reconciled against campaign totals, and the difference (`500 DKK` in the example) is reported on its own line.
- **Conversion goals at campaign level.** The review names the conversion actions each campaign's bidding really counts. A primary action counts only when the campaign bids on its goal, so "primary" in the account is not enough. On a custom goal, every action in it counts. This catches secondary actions such as `PDF Brochure Download` left in the bidding goal beside `Kvalificeret B2B Forespørgsel` ("qualified B2B enquiry").
- **Conversion delay.** The review measures how many conversions arrive more than two days after the click (`62.5%` in the example) and marks recent days as immature.
- **Searches that do not fit the business.** Search terms are matched against the demand the profile excludes, such as `gratis rådgivning skat` ("free tax advice", `2,400 DKK`, `0` conversions).
- **AI Max kept apart.** Google's AI Max combination view is kept separate from the standard search-term totals, so clicks and spend are not counted twice.

Each control returns `pass`, `fail`, `unknown` or `not_applicable`, with its evidence and, when something is missing, which data it lacked.

<details>
<summary>The 18 controls and what makes each one fail</summary>

| Control | Fails when |
| --- | --- |
| `MEAS-01` | A secondary conversion action counts toward bidding through a campaign's custom goal, or an enabled Search campaign bids on no goal that holds an enabled primary action. Answers `unknown` when the conversion actions or the goals the campaign bids on were not collected |
| `MEAS-02` | An imported change history shows a conversion action edited during the period. Google's API does not report such edits, so on API data it answers `unknown` |
| `MEAS-03` | Many conversions arrive more than two days after the click, so recent days are incomplete |
| `INT-01` | Search terms contain one of the unwanted searches saved in the business profile. Answers `unknown` when none are saved |
| `INT-02` | Never in 0.1: it passes when negatives and keywords were collected |
| `STR-01` | The same keyword and match type is active in more than one ad group |
| `GEO-01` | Location targeting is set to "presence or interest" |
| `NET-01` | Search Partners or the Display Network brought fewer conversions than chance explains |
| `SCHED-01` | Money was spent outside the configured ad schedule, or a part of the day or week brought fewer conversions than chance explains |
| `AUTO-01` | Google applied one of its recommendations automatically |
| `BID-01` | A campaign bids for conversions but recorded none, or bids for conversion value but its conversions carry no value |
| `BUD-01` | A campaign reached its daily budget on at least half of the days it spent |
| `IS-01` | Over the period a campaign lost more than 15% of the impressions it was eligible for to budget, or more than 50% to ad rank |
| `AD-01` | An enabled ad is disapproved, an ad group with active keywords has no enabled ad, or a responsive search ad holds only the minimum of text |
| `PAGE-01` | A landing page is served over http, or brought fewer conversions than chance explains against the other pages |
| `CHANGE-01` | A budget, bid strategy or campaign status of a reviewed campaign changed during the period |
| `AI-01` | AI Max sent clicks to a page that no ad and no profile landing page names |
| `MIG-01` | Manual language targeting is in use ahead of Google's 2027 change |

"Fewer conversions than chance explains" has a fixed meaning. The control works out how many conversions the same spend brought in the rest of the account, and fails only when a result this low would happen less than 1 time in 20. The account's own cost per conversion is the yardstick; no fixed multiple is used.

</details>

<details>
<summary>A finding as it is saved</summary>

A finding cites the dataset it rests on, the competing explanations, and the next observation that would settle the question. It carries no invented confidence score.

```json
{
  "type": "goal_mapping_mismatch",
  "title": "Secondary conversion action participates in campaign custom bidding goal",
  "observation": "Campaign custom conversion goal includes non-primary action(s): PDF Brochure Download.",
  "rule_results": [
    {
      "rule_id": "MEAS-01",
      "outcome": "fail",
      "reason": "Secondary conversion action(s) participate in campaign custom goal bidding: PDF Brochure Download."
    }
  ],
  "hypotheses": [
    {
      "explanation": "Bidding optimizes toward micro-conversions alongside qualified leads through the campaign custom goal.",
      "alternatives": ["Intentional volume signal during ramp-up"],
      "next_discriminating_observation": "Compare conversion_action_daily split against CRM qualified leads."
    }
  ],
  "recommendation": {
    "action_type": "measure",
    "summary": "Verify whether secondary custom-goal actions should influence bidding or be separated from the primary lead objective.",
    "delivery_path": "reviewed_spec"
  },
  "confidence_reason": "Observed directly in conversion_goal_campaign_config and conversion_action."
}
```

</details>

## What an overview shows

Ask for an overview of the whole account, of one campaign type, of campaigns you name, or of what changed. The agent collects five small queries, and `ads_overview` computes every figure and draws one page with charts, in Danish or English. The page is a single HTML file in the workspace's `artifacts/` folder. It opens in any browser, runs no scripts and loads nothing from the internet. It holds the account's real figures, so treat it like any other client report.

From top to bottom, the page shows:

- the result in one line, and the key figures against the same number of days just before
- what stands out
- how the money flows from campaigns to what it brought
- which campaigns moved the spend
- each campaign's share of the spend beside its share of the conversions
- spend and conversions day by day
- what counts as a conversion, and what is measured without counting
- what was changed in the account, without naming who did it
- every campaign in a table

**How a campaign is judged.** Each campaign's conversions are compared with what the same spend brings in the other campaigns of its kind: brand campaigns against brand campaigns, the rest against the rest. It is called cheaper or dearer only when the difference is larger than chance explains, and only when that still holds with any one of the other campaigns left out. Otherwise one small campaign that converts unusually well could make a large one look dear. When the answer hangs on a single campaign, there is too little spend to tell, or there is no other campaign of its kind, the page says so. The comparison always uses the whole account, so a campaign keeps its verdict when the overview is narrowed. Brand campaigns are recognised by "brand" in the name; tell the agent if yours are named differently.

**What it does not tell.** It shows that a change and a shift fall together, not that one caused the other. Conversions recorded days after the click are still missing from the last days. Google keeps the change history for 30 days.

## How changes are made

<p align="center">
  <img src="../assets/write-guardrail.svg" alt="Diagram of two paths. Path A, direct API writes, is limited to campaign-level exact Search negatives and to undoing negatives the plugin created; it passes a plan fingerprint, Google's validate-only check, a keyword-conflict check, approval typed in a terminal, a lock on timeouts and a fresh readback. Path B, Google Ads Editor builds, goes from research through ad validation to six numbered Editor files, a landing-page brief and a row-by-row comparison after import." width="100%">
</p>

**Direct writes are narrow.** The only live write in 0.1 is adding a campaign-level exact Search negative, or removing a negative this plugin created. Bids, budgets, campaign status, ads, broad and phrase negatives, and negatives that already existed cannot be changed.

**Approval happens outside the chat.** When a plan is ready, `ads_execute` refuses to run and returns a command that already contains the path to this install's CLI, the data folder, the workspace, the plan, its revision and its SHA-256 digest:

```bash
node "<install folder>/runtime/cli.mjs" --data-dir "<data folder>" plan authorize \
  --workspace <workspace-id> --plan <plan-id> --revision 1 --digest <sha256-digest>
```

The user runs it in a terminal and types `APPROVE`. That saves an approval on this machine; it does not call Google Ads. Piped or automated input is refused, so an agent cannot approve its own plan. Back in chat the agent applies the plan: it runs Google's `validate_only` check and a live check for conflicts with active keywords, adds the negative, and reads the campaign back to save a receipt. After a network timeout, a lock blocks retries until a fresh readback shows what Google stored.

**Campaign builds go through Google Ads Editor.** New Search campaigns and restructures start from the account's own searches, keyword research in Creative Content Cloud, or a keyword file such as an export from Keyword Planner. Low-fit and competitor terms are kept to seed launch negatives. A draft is held against [the plugin's method for Search](../plugin/shared/search-method.md) (exact and phrase keywords, one intention and one page per ad group, three different ads, AI Max off) and against four checks of its ads (Google's responsive search ad limits, including double-width characters; claims backed by the business profile; landing-page fit; brand tone). The method is advice: the user can overrule any part of it, and the reason is saved with the draft. The draft is then shown as a proposal with every keyword, its match type, monthly searches, price and reason, and exported as six numbered UTF-16LE TSV files, `01-campaigns.tsv` to `06-responsive-search-ads.tsv`, plus a landing-page brief. After importing and again after posting, the user shares Editor's summary with the agent, which compares every `added`, `updated`, `skipped` and `error` row with the plan.

## How follow-up works

<p align="center">
  <img src="../assets/feedback-loop.svg" alt="Diagram of the follow-up loop. Day 0: a change receipt with the expected effect, target metric and review date. Weeks 1 to 4: CRM figures are logged, with missing values kept apart from zero. Review due: the agent checks for other changes in the same period. Verdict: maintain, expand, revise, reverse, continue or inconclusive, which feeds the next review." width="100%">
</p>

The user gives CRM totals per account or campaign and date range (qualified leads, appointments, customers, revenue or margin) in chat or as a CSV summary. No per-click upload is needed. A missing number stays `null`, a true zero stays zero, and each cohort is marked `provisional` or `mature`.

When the workspace is reopened after a review date, the due reviews come up. With a live connection or an imported Change history report, Ads Workbench checks whether a conversion goal or bid strategy also changed in the period before it records a verdict: `maintain`, `expand`, `revise`, `reverse`, `continue` or `inconclusive`. Without a change log, other changes are marked `unknown`.

## Where things are stored

```text
<your-workspace>/                 # One per client; opens in any of the three hosts
├── workbench.sqlite              # Versioned records, jobs, write locks
└── artifacts/                    # Snapshots, briefs, Editor files

<data folder>/                    # This machine only; never part of an exported bundle
├── config.json                   # Connections (no secrets) and known workspaces
├── credentials.local.json        # OAuth, service-account or bearer credentials
├── authorizations.json           # Approvals given in the terminal
└── cache/                        # Query and field-metadata caches
```

Each host passes its own data folder to the server. `ads_workspace` reports it as `data_dir`. In Claude Code, the installed plugin and one started with `--plugin-dir` get different data folders, so a connection or approval stored under one is not seen by the other. An exported bundle carries the workspace database and artifacts; credentials, approvals and caches stay behind.

## Skills and tools

Ten skills (`ads-workbench`, `ads-overview`, `ads-round`, `ads-audit`, `ads-diagnose`, `ads-research`, `ads-plan`, `ads-create`, `ads-optimize`, `ads-evaluate`) sit on top of 22 MCP tools.

| Skill | Example prompt | Output |
| --- | --- | --- |
| Setup and health | "Open workspace `./client-a` and run a health check." | Readiness report, connected account, guided business profile |
| Overview | "Give me an overview of everything we run, for a meeting." | One page with charts: spend, results, the campaigns that stand out, and what changed |
| Weekly round | "Do this week's round." | A numbered page: who each campaign is meant to reach, new keywords, negative keywords, keywords that reach too widely, bids to raise or lower in campaigns on manual bids, new ads for the ones that do worst, and what became of last week's changes. The same search can be blocked in one campaign and added in another. Approved changes as files for Google Ads Editor |
| Audit | "Audit our Search and AI Max campaigns. What deserves attention first?" | Decision brief across the controls, spend not itemised, inventory of other campaign types |
| Diagnose | "Why did cost per qualified lead jump over the last 30 days?" | Causes kept apart: traffic mix, click price, conversion delay, recent goal or bid changes |
| Research | "Analyse our search history and this keyword CSV for bookkeeping opportunities." | Hypotheses, mapping to offers and pages, low-fit terms kept as launch negatives |
| Plan | "Plan a Search launch for Denmark with our 25% close rate." | Budget and margin scenarios, targeting assumptions, measurement criteria |
| Create | "Build the ads, the landing-page brief and the Editor files." | Validated campaign spec, six Editor files, landing-page brief |
| Optimize | "Prepare exact negatives for the excluded searches and walk me through approval." | Fingerprinted plan, validate-only and conflict checks, approval command, readback receipt |
| Evaluate | "Log October's CRM leads and review last month's changes." | CRM entry, verdict checked for other changes, queue of what is due next |

## If the assistant cannot start Ads Workbench

Ads Workbench needs **Node.js 24 or newer**, because it uses Node's built-in `node:sqlite`. The host starts the server with whichever `node` comes first on its PATH. If you use a version manager (fnm, nvm, Volta), make 24 its default and restart the host.

On an older Node the server exits at once and says which version and which `node` binary started it. Look for that message in the host's MCP log.

In Codex, run `codex plugin add ads-workbench@ads-workbench-development` again after each rebuild; Codex runs its own copy of the plugin.

## The command-line tool

Every build (`dist/portable`, `dist/claude`, `dist/antigravity`) contains the same CLI, `runtime/cli.mjs`. It creates workspaces, stores credentials, runs health checks and takes plan approvals.

`--data-dir` is required and decides what the CLI can see, since workspaces, plans and connections live in that folder. The examples use a standalone folder. To act on work done in chat, pass the host's own data folder, which `ads_workspace` reports as `data_dir`.

```bash
# Create a workspace (prints workspace_id)
node dist/portable/ads-workbench/runtime/cli.mjs --data-dir ~/ads-workbench-data --json workspace open --path ~/ads-workbench-demo

# Load the example company
node dist/portable/ads-workbench/runtime/cli.mjs --data-dir ~/ads-workbench-data demo --workspace <workspace_id> --scenario search-v1

# Check what is ready
node dist/portable/ads-workbench/runtime/cli.mjs --data-dir ~/ads-workbench-data doctor --workspace <workspace_id>

# Review a saved plan, then approve it by typing APPROVE
node dist/portable/ads-workbench/runtime/cli.mjs --data-dir ~/ads-workbench-data plan review --workspace <workspace_id> --plan <plan_id> --revision 1
node dist/portable/ads-workbench/runtime/cli.mjs --data-dir ~/ads-workbench-data plan authorize --workspace <workspace_id> --plan <plan_id> --revision 1 --digest <digest>
```

Reviews, research, campaign builds and evaluations run through the agent, not the CLI.

## Use your own account

### Option 1: import files

Ask the agent to import your files and review them. No API setup is needed. The agent files each one under the part of the review it stands in for, and the review runs on all of them together. A check whose data is missing answers `unknown`.

- **From a Google Ads report export:** the search-term check (`INT-01`), which finds searches you pay for that match demand you have ruled out.
  - Export **Reports → Predefined reports → Basic → Search terms** with the columns Search term, Campaign ID, Cost and Conversions.
  - For the same date range, export **Campaign** by **Day** with Campaign ID, Clicks, Cost and Conversions. It shows how much of the spend the search terms report leaves out.
  - The other checks read settings and breakdowns whose export columns Ads Workbench does not recognise yet.
- **Through another tool that reads your account:** every check, with no Google setup in Ads Workbench. If the assistant already has a tool that can query your Google Ads account (a data connector, an API client), ask it to review the account through that tool.
  - The assistant asks Ads Workbench for the review's queries (`ads_collect` with `freshness: "queries_only"`), runs them with the other tool, saves each answer as a JSON file and imports it.
  - Field names may be spelled as the API or the tool spells them (`metrics.costMicros`, `metrics.cost_micros`, nested objects). A query that returned nothing is imported as an empty answer, which is how the review learns that nothing changed or that no conversion arrived late.
  - The other tool is only used to read. Ads Workbench cannot see whether it returned every row. Tools cut answers without saying so, by row count or by size, so the assistant sets the row limit itself and splits a query (by date, or by one more condition) until every part comes back whole. An answer that stays cut is marked as cut short, and the review names the checks that ran on part of the data. `ads_import` warns when an answer has exactly 100, 500 or another round number of rows.
  - The three AI Max queries are large and are only run when a campaign has AI Max on.
- **Without account data:** campaign builds, ad validation, Editor files and the CRM journal. A keyword list with the search text plus volume, click price or intent columns can be imported for a new campaign.
- **File format:** UTF-8 CSV or TSV with English Google Ads headers or API field names. A file that lacks a column its check reads is refused, and the agent is told which column is missing.

**Known problems in 0.1.** The export route has run on real account rows written out as a report file, not on a file downloaded from Google Ads itself, so a column may be named differently from what Ads Workbench expects. Remove the two-line title banner at the top of a Google Ads export and any `Total:` rows at the bottom; with them in place most rows are rejected. Numbers written with a decimal comma (`12,50`) are misread, so export with decimal points. Check the imported totals against Google Ads before relying on them.

### Option 2: connect to the Google Ads API

Ads Workbench follows the Google Ads REST API `v26` request model, with the `https://www.googleapis.com/auth/adwords` scope. Access is tied to a Google Cloud project and OAuth or service-account credentials. This connection has never been run against a real account, so start with one where mistakes are cheap. The review's queries have been run on a real account another way (see [What has been verified](#what-has-been-verified)).

First find the host's data folder: ask the agent to open a workspace and read `data_dir` in the answer. Use it as `--data-dir` below.

1. Write a connection file, `google-ads-connection.json`, with no secrets in it. The name after `local-store:` must match the `--connection` name in step 3:
   ```json
   {
     "api_version": "v26",
     "credential_type": "authorized_user",
     "credential_ref": "local-store:prod-ads",
     "default_login_customer_id": "1234567890"
   }
   ```
   Use `"service_account"` for a service-account key. Leave out `default_login_customer_id` unless you go through a manager account.

2. Prepare the credential file yourself. Ads Workbench stores credentials; it does not run a browser sign-in.
   - **OAuth (`authorized-user.json`):** enable the Google Ads API on your Google Cloud project, create an OAuth Desktop client, and mint a refresh token for the scope above as a user with access to the Google Ads account. Save `{ "type": "authorized_user", "client_id": "...", "client_secret": "...", "refresh_token": "..." }`.
   - **Service account (`service-account.json`):** a standard Google Cloud service-account key that has been given access to the Google Ads account.

3. Register the connection and store the credential, then delete your temporary credential file:
   ```bash
   node dist/portable/ads-workbench/runtime/cli.mjs --data-dir "<data folder>" connection configure \
     --provider google_ads \
     --connection prod-ads \
     --config-file ./google-ads-connection.json

   node dist/portable/ads-workbench/runtime/cli.mjs --data-dir "<data folder>" connection authorize \
     --connection prod-ads \
     --credential-file ./authorized-user.json
   ```

4. In chat, open the client's workspace and ask: "Discover accounts on `prod-ads` and select customer `<client_customer_id>`."

### Keyword research from Creative Content Cloud

Creative Content Cloud (CCC) is the author's own product, and its keyword research gives searches and questions with monthly volume, price and how well each one fits a topic. If your business has an organization in CCC and you have added its connector to your assistant, there is nothing to set up here: ask "Which searches should we go after for `<service>`?". The assistant looks for finished research on the topic and reuses it, which costs nothing. It asks you before it starts a new one, because that costs CCC credits. The keywords are then saved in the workspace, including the ones that don't fit, which a new campaign needs to block.

CCC can also group a research's keywords by meaning. The assistant reads those clusters and the plugin turns them into a first draft of ad groups: a cluster with at least 350 searches a month becomes an ad group, a smaller one is set aside with the ad groups nearest to it, and a keyword that a shorter one already covers as phrase is marked. The draft counts and judges nothing, so the assistant still decides what one ad can answer and which searches come from customers. Clusters cover one research at a time. Tried on a real research of 189 keywords (2026-12-18), outside a conversation.

Without CCC, research uses the account's own searches or a keyword file. An export from Keyword Planner can be imported as it is.

If you run a CCC server yourself, Ads Workbench can also call it directly. Save `ccc-connection.json` and a bearer-token file (`{ "type": "bearer_token", "token": "..." }`), then register them with `connection configure --provider ccc` and `connection authorize`:

```json
{
  "endpoint_url": "https://your-ccc26-host.example.com",
  "organization_id": "your-org-id",
  "credential_ref": "local-store:ccc-main",
  "transport": "http"
}
```

## What version 0.1 covers

| Area | In 0.1 | Planned as separate extensions |
| --- | --- | --- |
| **Channels** | Search and AI Max: reviews, research, builds and exact negatives. Other campaign types are inventoried, and shown in the overview. | Performance Max, Shopping, Display and Video |
| **Data sources** | Google Ads REST `v26`, CSV/TSV/JSON/JSONL import, keyword files (including Keyword Planner's), Creative Content Cloud, the built-in example | Search Console, GA4, Ads Transparency Center |
| **Live changes** | Campaign-level exact Search negatives, and removing negatives the plugin created | Wider campaign, ad, keyword, bid or budget changes |
| **Campaign builds** | Ad validation, landing-page briefs, six Editor files, comparison after import | Automating the browser or Google Ads Editor |
| **Follow-up** | CRM journal, provisional and mature cohorts, check for other changes, due reviews | CRM uploads to Google, multi-account triage, scheduled runs |

The health check (`ads_doctor`, or `doctor` in the CLI) reports what is ready for each operation.

## What has been verified

The record is in [`compatibility-receipt.json`](compatibility-receipt.json).

- **Verified locally on Node 24:** type check, the builds for all three hosts and the Codex and Claude marketplace catalogs, manifest validation (`claude plugin validate`, `agy plugin validate --strict`, Agent Plugins 1.0.0 schemas), and 19 automated end-to-end tests. The tests cover the example review, the overview page, the weekly round, the Search method in campaign drafts, keyword research, ad group drafts from keyword clusters, imports, Editor files, mocked execution with timeout handling, and reopening a workspace in another host. In Codex, adding the marketplace and the plugin registers the MCP server. In Claude Code, adding the marketplace from the folder and installing the plugin registers the MCP server too, read in place from `dist/claude` (2026-12-17, in an empty configuration folder; no conversation was held with it). Anthropic's documentation says the Claude desktop app's local Code sessions share that installation; no session has been run there.
- **Tried on a real account (2026-12-14, read-only):** Google accepts all 26 queries a review sends (the newest, `campaign_conversion_goals`, was tried on 2026-12-15). The full review ran on one live Search campaign, with the data read through a separate read-only connector and imported. A program made the tool calls; no assistant chose them.
- **Tried in a conversation (2026-12-15, the built-in example):** Claude Code, started from the command line with the built plugin and its tools allowed in advance, was given the README prompt and two follow-up questions. The assistant chose every tool call itself: the review, saving the findings, preparing and dry-running two exact negatives, and explaining what each campaign bids on. Its figures were checked against the example's data. It stopped where a person has to approve the plan in a terminal, so applying a plan and following it up have not been tried in chat.
- **Tried in a conversation about a real account (2026-12-15, read-only):** Claude Code, with its tools allowed in advance, reviewed one live Search campaign through a separate read-only connector. The assistant chose every tool call itself. It collected the 23 queries that applied and skipped the three AI Max ones, since the campaign does not use AI Max. Its rows were compared with answers fetched separately: 21 of the 23 datasets were identical, and the other two differed only in how `false` was written, which the review reads the same way. The sums the assistant worked out itself in its reply were not recomputed. Nothing was changed in the account.
- **The overview (2026-12-15):** Claude Code drew it in conversations, choosing every tool call itself: for the built-in example, whole and then narrowed to Search, and for all campaigns of one real account, read-only through the same connector. The rows it saved from the real account matched a separate fetch in spend, clicks, counted conversions and changes. Google also accepts the daily and conversion queries narrowed to chosen campaigns. The real account ran Search and Demand Gen only.
- **The weekly round (2026-12-16, read-only):** Claude Code ran it in a conversation about the same real account, choosing every tool call itself. It judged 96 searches, wrote six ads, drew the page, took the answers by number (41 yes, 1 no, 1 left open) and made the three files for Google Ads Editor. Nothing was changed in the account. The round a week later, which looks up what became of the changes, has run on that account's figures through a program, not in a conversation. So has the question about who each campaign is for, which was added afterwards: there, the same search became a negative keyword in one campaign and a keyword in another, because the two are for different people.
- **A new campaign (2026-12-16, read-only):** in a second conversation Claude Code proposed a Search campaign for the same account from a finished CCC research and the account's own searches, pointed out that a running campaign already did most of it, and after a yes built the draft and the Editor files, with 23 keywords to move. It read the research without saving it in the workspace, so the search volumes are missing from the proposal file. The skill now asks for it to be saved; that has not been tried again.
- **Imports, on the same rows:** written out as a report CSV, a saved API response and a JSON array, the rows gave the same results.
- **Only run on the example so far:** the custom-goal part of `MEAS-01` and the page check in `AI-01`.
- **What Google's API allows, and how the review handles it:**
  - Campaign goal settings, the goals a campaign bids on, custom goals and conversion actions are four reads (`conversion_configuration`, `campaign_conversion_goals`, `custom_conversion_goals`, `conversion_actions`), because Google rejects them in one.
  - `ai_max_expanded_urls` cannot filter on the AI Max setting, so the review picks out the AI Max campaigns' rows itself. It returns one row per click identifier, so it is large on a busy account.
  - `ai_max_expansion_assets` names one campaign with `=`, because Google rejects a list of campaigns in that query. With several campaigns in scope it reads every Search campaign in the account.
  - The change history returns at most 10,000 changes per query. The review reads only the reviewed campaigns, newest first, and leaves out campaign targeting changes (locations, schedules, campaign negatives, IP exclusions), which a tool that updates them automatically can write by the thousand.
  - The change history does not report edits to conversion actions or to shared bid strategies, so `MEAS-02` answers `unknown` on API data.
- **Not verified:** Ads Workbench's own connection to the Google Ads API (sign-in, paging and making changes), a report file downloaded from Google Ads itself, starting a new keyword research in CCC (reading a finished one is), a keyword file downloaded from Keyword Planner itself, importing the Editor files into Google Ads Editor, approving and applying a plan in a conversation, and any conversation in Codex or Antigravity.

## Development and attribution

Run type check, builds, package validation and all tests:

```bash
npm install
npm run verify
```

Ads Workbench uses pinned schemas and adapted patterns from:

- [Agent Plugins Specification 1.0.0](https://github.com/agentplugins/agent-plugins-spec): plugin and MCP manifest schemas
- The author's own unpublished projects: Google Ads `v26` request, account routing and cache patterns, and CCC26's keyword-research contracts and fit and intent semantics
- [Open Computer Use](https://github.com/ossianravn/open-computer-use): a capability contract for possible desktop automation later

Released under the [MIT License](../LICENSE). [NOTICE](../NOTICE) lists the pinned upstream commits and bundled libraries.
