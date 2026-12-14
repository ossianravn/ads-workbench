import { microsToMajor } from './decimal.ts';
import { isOn, list, num, str, type Row } from './controlMath.ts';

export interface Verdict {
  outcome: 'pass' | 'fail' | 'unknown';
  reason: string;
  next?: string;
  /** Datasets the verdict needed and did not have. */
  missing: string[];
  /** What the failure names, for the finding's text. */
  names: string[];
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : str(v).split(',').map((s) => s.trim())).filter(Boolean);

/**
 * MEAS-01. A campaign that bids on a custom goal counts every action in that goal, whether the
 * action is primary or secondary. Google returns the three parts separately: the campaign's goal
 * setting, the custom goals with their actions, and the actions themselves.
 */
export function checkGoalMembership(data: { config: Row[]; goals: Row[] | null; actions: Row[] | null }): Verdict {
  const enabled = (data.actions ?? []).filter((a) => isOn(a['conversion_action.status']));
  const onCustom = data.config.filter((r) => str(r['conversion_goal_campaign_config.custom_conversion_goal']) !== '');
  if (onCustom.length === 0) {
    const base = `None of the ${data.config.length} campaign(s) bids on a custom goal; they use the account's goals.`;
    if (!data.actions) return { outcome: 'unknown', reason: `${base} The conversion actions were not collected, so which actions bidding counts is not known.`, next: 'Collect conversion_actions.', missing: ['conversion_actions'], names: [] };
    const primary = enabled.filter((a) => a['conversion_action.primary_for_goal'] === true).map((a) => str(a['conversion_action.name']));
    if (primary.length === 0) return { outcome: 'fail', reason: `${base} No enabled conversion action is primary, so bidding has nothing to count.`, missing: [], names: [] };
    return { outcome: 'pass', reason: `${base} Bidding counts the account's ${primary.length} primary conversion action(s): ${list(primary, 10)}.`, missing: [], names: [] };
  }
  const missing = [...(data.goals ? [] : ['custom_conversion_goals']), ...(data.actions ? [] : ['conversion_actions'])];
  if (missing.length > 0) {
    return { outcome: 'unknown', reason: `${onCustom.length} campaign(s) bid on a custom goal, but the goal's conversion actions were not collected.`, next: `Collect ${missing.join(' and ')}.`, missing, names: [] };
  }
  const actionByName = new Map(enabled.map((a) => [str(a['conversion_action.resource_name']), a]));
  const secondary = new Set<string>();
  const unresolved = new Set<string>();
  for (const row of onCustom) {
    const goalName = str(row['conversion_goal_campaign_config.custom_conversion_goal']);
    const goal = data.goals!.find((g) => str(g['custom_conversion_goal.resource_name']) === goalName);
    if (!goal) { unresolved.add(goalName); continue; }
    for (const member of asList(goal['custom_conversion_goal.conversion_actions'])) {
      const action = actionByName.get(member);
      if (action && action['conversion_action.primary_for_goal'] === false) secondary.add(str(action['conversion_action.name']) || member);
    }
  }
  const names = [...secondary];
  if (names.length > 0) return { outcome: 'fail', reason: `Secondary conversion action(s) count toward bidding through a campaign's custom goal: ${names.join(', ')}.`, missing: [], names };
  if (unresolved.size === onCustom.length) return { outcome: 'unknown', reason: `${onCustom.length} campaign(s) bid on a custom goal that is not among the goals collected.`, next: 'Check the custom goal in Google Ads.', missing: [], names: [] };
  return { outcome: 'pass', reason: `${onCustom.length} campaign(s) bid on a custom goal, and every action in it is a primary action.`, missing: [], names: [] };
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
 * profile's landing pages.
 */
export function checkExpandedPages(data: { aiMaxCampaignIds: string[]; landed: Row[] | null; ads: Row[]; profilePages: string[]; currency: string }): Verdict {
  if (!data.landed) return { outcome: 'unknown', reason: 'The landing pages AI Max used were not collected.', next: 'Collect ai_max_expanded_urls.', missing: ['ai_max_expanded_urls'], names: [] };
  const unexpected = new Map<string, bigint>();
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
      const cost = str(row['metrics.cost_micros']);
      if (page && !known.has(page)) unexpected.set(page, (unexpected.get(page) ?? 0n) + (/^\d+$/.test(cost) ? BigInt(cost) : 0n));
    }
  }
  if (compared === 0) return { outcome: 'unknown', reason: 'No ad URL or profile landing page is known for the AI Max campaign(s), so the pages that took clicks cannot be compared.', next: 'Collect creative_configuration or add landing pages to the profile.', missing: [], names: [] };
  const names = [...unexpected.entries()].sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)).map(([page, cost]) => `${page} (${microsToMajor(cost)} ${data.currency})`);
  if (names.length > 0) return { outcome: 'fail', reason: `AI Max sent clicks to ${names.length} page(s) that no ad or profile landing page names: ${list(names)}.`, missing: [], names };
  return { outcome: 'pass', reason: 'Every page that took clicks is an ad URL or a profile landing page.', missing: [], names: [] };
}
