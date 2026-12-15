import { microsToMajor } from './decimal.ts';
import { isOn, isTrue, list, num, str, type Row } from './controlMath.ts';

export interface Verdict {
  outcome: 'pass' | 'fail' | 'unknown' | 'not_applicable';
  reason: string;
  next?: string;
  /** Datasets the verdict needed and did not have. */
  missing: string[];
  /** What the failure names, for the finding's text. */
  names: string[];
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : str(v).split(',').map((s) => s.trim())).filter(Boolean);

/**
 * MEAS-01. Which conversion actions bidding counts, per enabled Search campaign. On a custom goal:
 * every action in that goal, primary or secondary. Otherwise: the primary actions whose goal
 * (category and origin) the campaign bids on. A primary action in another goal does not count.
 */
export function checkGoalMembership(data: { config: Row[]; campaigns: Row[]; campaignGoals: Row[] | null; goals: Row[] | null; actions: Row[] | null }): Verdict {
  const known = new Map(data.campaigns.map((c) => [str(c['campaign.id']), c]));
  const label = (r: Row) => `'${str(known.get(str(r['campaign.id']))?.['campaign.name']) || str(r['campaign.id'])}'`;
  const config = data.config.filter((r) => {
    const campaign = known.get(str(r['campaign.id']));
    return !campaign || (['', 'SEARCH'].includes(str(campaign['campaign.advertising_channel_type'])) && isOn(campaign['campaign.status']));
  });
  if (config.length === 0) return { outcome: 'not_applicable', reason: 'No enabled Search campaign in scope.', missing: [], names: [] };

  const customGoalOf = (r: Row) => str(r['conversion_goal_campaign_config.custom_conversion_goal']);
  const onCustom = config.filter((r) => customGoalOf(r) !== '');
  const onStandard = config.filter((r) => customGoalOf(r) === '');
  const enabled = (data.actions ?? []).filter((a) => isOn(a['conversion_action.status']));
  const primary = enabled.filter((a) => isTrue(a['conversion_action.primary_for_goal']));
  const nameOf = (a: Row) => str(a['conversion_action.name']) || str(a['conversion_action.resource_name']);

  const missing = [
    ...(onCustom.length > 0 && !data.goals ? ['custom_conversion_goals'] : []),
    ...(data.actions ? [] : ['conversion_actions']),
    ...(onStandard.length > 0 && !data.campaignGoals && !(data.actions && primary.length === 0) ? ['campaign_conversion_goals'] : []),
  ];
  const problems: string[] = [];
  const unclear: string[] = [];
  const counted: string[] = [];
  const secondary = new Set<string>();

  if (onCustom.length > 0 && data.goals && data.actions) {
    const actionByName = new Map(enabled.map((a) => [str(a['conversion_action.resource_name']), a]));
    const unresolved = new Set<string>();
    for (const row of onCustom) {
      const goal = data.goals.find((g) => str(g['custom_conversion_goal.resource_name']) === customGoalOf(row));
      if (!goal) { unresolved.add(label(row)); continue; }
      for (const member of asList(goal['custom_conversion_goal.conversion_actions'])) {
        const action = actionByName.get(member);
        if (action && str(action['conversion_action.primary_for_goal']).toLowerCase() === 'false') secondary.add(nameOf(action));
      }
    }
    if (secondary.size > 0) problems.push(`Secondary conversion action(s) count toward bidding through a campaign's custom goal: ${[...secondary].join(', ')}.`);
    else if (unresolved.size === 0) counted.push(`${onCustom.length} campaign(s) bid on a custom goal, and every action in it is a primary action.`);
    if (unresolved.size > 0) unclear.push(`${list([...unresolved])} bid(s) on a custom goal that is not among the goals collected.`);
  }

  if (onStandard.length > 0 && data.actions && primary.length === 0) {
    problems.push(`No enabled conversion action is primary, so bidding has nothing to count in ${onStandard.length} campaign(s).`);
  } else if (onStandard.length > 0 && data.actions && data.campaignGoals) {
    const bidsOn = new Set(data.campaignGoals.filter((g) => isTrue(g['campaign_conversion_goal.biddable'])).map((g) => `${str(g['campaign.id'])}/${str(g['campaign_conversion_goal.category'])}/${str(g['campaign_conversion_goal.origin'])}`));
    const campaignsByActions = new Map<string, number>();
    const idle: string[] = [];
    const used = new Set<Row>();
    for (const row of onStandard) {
      const actions = primary.filter((a) => bidsOn.has(`${str(row['campaign.id'])}/${str(a['conversion_action.category'])}/${str(a['conversion_action.origin'])}`));
      if (actions.length === 0) { idle.push(label(row)); continue; }
      actions.forEach((a) => used.add(a));
      const names = list(actions.map(nameOf), 10);
      campaignsByActions.set(names, (campaignsByActions.get(names) ?? 0) + 1);
    }
    if (idle.length > 0) problems.push(`Bidding has nothing to count in ${list(idle)}: no enabled primary conversion action belongs to a goal the campaign bids on.`);
    const groups = [...campaignsByActions].sort((a, b) => b[1] - a[1]);
    counted.push(...groups.slice(0, 3).map(([names, n]) => `In ${n} campaign(s), bidding counts only: ${names}.`));
    if (groups.length > 3) counted.push(`${groups.slice(3).reduce((sum, [, n]) => sum + n, 0)} more campaign(s) count other combinations.`);
    const unused = primary.filter((a) => !used.has(a)).map(nameOf);
    if (unused.length > 0) counted.push(`Primary, but not counted because none of these campaigns bids on their goal: ${list(unused, 10)}.`);
  }

  if (problems.length > 0) return { outcome: 'fail', reason: [...problems, ...unclear, ...counted].join(' '), missing, names: [...secondary] };
  if (missing.length > 0) {
    return { outcome: 'unknown', reason: ['Which conversion actions bidding counts is not known for every campaign, because part of the goal data was not collected.', ...unclear, ...counted].join(' '), next: `Collect ${missing.join(' and ')}.`, missing, names: [] };
  }
  if (unclear.length > 0) return { outcome: 'unknown', reason: [...unclear, ...counted].join(' '), next: 'Check the custom goal in Google Ads.', missing, names: [] };
  return { outcome: 'pass', reason: counted.join(' '), missing, names: [] };
}

/** The page a URL leads to, without tracking parameters: host and path. */
export function pageOf(url: string): string {
  const clean = url.replace(/\{[^}]*\}/g, '').trim();
  try {
    const u = new URL(clean);
    return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return clean.split(/[?#]/)[0]!.replace(/\/+$/, '').toLowerCase();
  }
}

/**
 * AI-01, the part about pages. With final URL expansion, AI Max may send a click to a page no ad
 * names. The landing pages that took clicks are compared with the campaign's ad URLs and the
 * profile's landing pages. The combination view tells which searches led to such a page: the same
 * clicks as in the search-term figures, so blocking the search also stops them.
 */
export function checkExpandedPages(data: { aiMaxCampaignIds: string[]; landed: Row[] | null; combinations: Row[]; ads: Row[]; profilePages: string[]; currency: string }): Verdict {
  if (!data.landed) return { outcome: 'unknown', reason: 'The landing pages AI Max used were not collected.', next: 'Collect ai_max_expanded_urls.', missing: ['ai_max_expanded_urls'], names: [] };
  const unexpected = new Map<string, bigint>();
  const searches = new Map<string, bigint>();
  const micros = (v: unknown) => (/^\d+$/.test(str(v)) ? BigInt(str(v)) : 0n);
  const add = (sums: Map<string, bigint>, key: string, cost: bigint) => sums.set(key, (sums.get(key) ?? 0n) + cost);
  const largest = (sums: Map<string, bigint>, show: (key: string) => string) => [...sums].sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)).map(([key, cost]) => `${show(key)} (${microsToMajor(cost)} ${data.currency})`);
  let compared = 0;
  for (const campaignId of data.aiMaxCampaignIds) {
    const known = new Set(data.profilePages.map(pageOf));
    for (const ad of data.ads) {
      if (str(ad['campaign.id']) === campaignId && isOn(ad['ad_group_ad.status'])) for (const url of asList(ad['ad_group_ad.ad.final_urls'])) known.add(pageOf(url));
    }
    if (known.size === 0) continue;
    compared += 1;
    for (const row of data.landed) {
      if (str(row['campaign.id']) !== campaignId || num(row['metrics.clicks']) <= 0) continue;
      const page = pageOf(str(row['expanded_landing_page_view.expanded_final_url']));
      if (page && !known.has(page)) add(unexpected, page, micros(row['metrics.cost_micros']));
    }
    for (const row of data.combinations) {
      const page = pageOf(str(row['ai_max_search_term_ad_combination_view.landing_page']));
      if (str(row['campaign.id']) === campaignId && num(row['metrics.clicks']) > 0 && !known.has(page) && unexpected.has(page)) add(searches, str(row['ai_max_search_term_ad_combination_view.search_term']), micros(row['metrics.cost_micros']));
    }
  }
  if (compared === 0) return { outcome: 'unknown', reason: 'No ad URL or profile landing page is known for the AI Max campaign(s), so the pages that took clicks cannot be compared.', next: 'Collect creative_configuration or add landing pages to the profile.', missing: [], names: [] };
  const names = largest(unexpected, (page) => page);
  const from = searches.size > 0 ? ` Searches that led there: ${list(largest(searches, (term) => `'${term}'`))}. Their clicks are already in the search-term figures, so do not add the two; blocking such a search also stops its clicks to the page.` : '';
  if (names.length > 0) return { outcome: 'fail', reason: `AI Max sent clicks to ${names.length} page(s) that no ad or profile landing page names: ${list(names)}.${from}`, missing: [], names };
  return { outcome: 'pass', reason: 'Every page that took clicks is an ad URL or a profile landing page.', missing: [], names: [] };
}
