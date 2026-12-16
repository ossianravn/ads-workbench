import type { RuleResult } from '../contracts/analysis.ts';
import { microsToMajor } from './decimal.ts';
import { RESULT_MOVING_CHANGES, fewerThanExpected, isOn, list, num, resultMovingKinds, str, sumMetrics, type Row } from './controlMath.ts';
import { CHANGE_LIMIT } from './recipesConfig.ts';

type Outcome = { outcome: RuleResult['outcome']; reason: string; next?: string };

export interface ControlData {
  rows(recipeId: string): Row[];
  /** False for an answer that was cut short or not collected. */
  isWhole(recipeId: string): boolean;
  currency: string;
}

export interface DeliveryControl {
  id: string;
  kind: RuleResult['kind'];
  /** Datasets without which the control cannot judge anything. */
  requires: string[];
  check(data: ControlData): Outcome;
}

const money = (d: ControlData, micros: number) => `${microsToMajor(BigInt(Math.round(micros / 1e6)) * 1_000_000n)} ${d.currency}`;
const round1 = (n: number) => (Math.round(n * 10) / 10).toString();

/** Enabled Search campaigns by id. A campaign without a status column (an import) counts as enabled. */
function searchCampaigns(d: ControlData): Map<string, Row> {
  const out = new Map<string, Row>();
  for (const r of d.rows('campaign_configuration')) {
    if (str(r['campaign.advertising_channel_type']) === 'SEARCH' && isOn(r['campaign.status'])) out.set(str(r['campaign.id']), r);
  }
  return out;
}
const label = (camps: Map<string, Row>, id: string) => `'${str(camps.get(id)?.['campaign.name']) || id}'`;

/**
 * How many headlines and descriptions an ad holds, or null when the data does not say. The ad's own
 * lists come first; tools that return a flat table drop them, and then the rows with one text each
 * are counted, but only from a whole answer: a missing row would make an ad look thinner than it is.
 */
function countAdTexts(d: ControlData): (ad: Row) => { headlines: number; descriptions: number } | null {
  const size = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  const texts = new Map<string, Set<string>>();
  for (const r of d.isWhole('ad_text_performance') ? d.rows('ad_text_performance') : []) {
    const key = `${str(r['ad_group_ad.ad.id'])}/${str(r['ad_group_ad_asset_view.field_type'])}`;
    if (!texts.has(key)) texts.set(key, new Set());
    texts.get(key)!.add(str(r['asset.text_asset.text']));
  }
  return (ad) => {
    const id = str(ad['ad_group_ad.ad.id']);
    const headlines = size(ad['ad_group_ad.ad.responsive_search_ad.headlines']) || (texts.get(`${id}/HEADLINE`)?.size ?? 0);
    const descriptions = size(ad['ad_group_ad.ad.responsive_search_ad.descriptions']) || (texts.get(`${id}/DESCRIPTION`)?.size ?? 0);
    return headlines > 0 ? { headlines, descriptions } : null;
  };
}

const CONVERSION_BIDDING = new Set(['TARGET_CPA', 'MAXIMIZE_CONVERSIONS', 'TARGET_ROAS', 'MAXIMIZE_CONVERSION_VALUE']);
const VALUE_BIDDING = new Set(['TARGET_ROAS', 'MAXIMIZE_CONVERSION_VALUE']);
const DAYPARTS: Array<[string, (hour: number) => boolean]> = [
  ['at night (00-06)', (h) => h < 6],
  ['in the morning (06-12)', (h) => h >= 6 && h < 12],
  ['in the afternoon (12-18)', (h) => h >= 12 && h < 18],
  ['in the evening (18-24)', (h) => h >= 18],
];

export const DELIVERY_CONTROLS: DeliveryControl[] = [
  {
    id: 'STR-01',
    kind: 'heuristic',
    requires: ['campaign_configuration', 'ad_group_keyword_configuration'],
    check(d) {
      const camps = searchCampaigns(d);
      const active = d.rows('ad_group_keyword_configuration').filter(
        (k) => !k['ad_group_criterion.negative'] && isOn(k['ad_group_criterion.status']) && isOn(k['ad_group.status']) && camps.has(str(k['campaign.id']))
      );
      if (active.length === 0) return { outcome: 'not_applicable', reason: 'No active keywords in enabled Search campaigns.' };
      const adGroupsByKeyword = new Map<string, Set<string>>();
      for (const k of active) {
        const key = `'${str(k['ad_group_criterion.keyword.text']).toLocaleLowerCase()}' (${str(k['ad_group_criterion.keyword.match_type'])})`;
        if (!adGroupsByKeyword.has(key)) adGroupsByKeyword.set(key, new Set());
        adGroupsByKeyword.get(key)!.add(`${str(k['campaign.id'])}/${str(k['ad_group.id'])}`);
      }
      const duplicated = [...adGroupsByKeyword].filter(([, groups]) => groups.size > 1).sort((a, b) => b[1].size - a[1].size);
      const adGroupCount = new Set(active.map((k) => `${str(k['campaign.id'])}/${str(k['ad_group.id'])}`)).size;
      if (duplicated.length === 0) {
        return { outcome: 'pass', reason: `No keyword is active in more than one ad group with the same match type (${active.length} active keyword(s) in ${adGroupCount} ad group(s)).` };
      }
      return {
        outcome: 'fail',
        reason: `${duplicated.length} keyword(s) are active in more than one ad group with the same match type, so those ad groups compete for the same searches: ${list(duplicated.map(([kw, groups]) => `${kw} in ${groups.size} ad groups`))}.`,
        next: 'Decide which ad group should own each duplicated keyword, or confirm the duplicates target different locations or schedules.',
      };
    },
  },
  {
    id: 'NET-01',
    kind: 'technical_diagnostic',
    requires: ['delivery_mix'],
    check(d) {
      const rows = d.rows('delivery_mix');
      const google = sumMetrics(rows.filter((r) => str(r['segments.ad_network_type']) === 'SEARCH'));
      const others: Array<[string, ReturnType<typeof sumMetrics>]> = [
        ['Search Partners', sumMetrics(rows.filter((r) => str(r['segments.ad_network_type']) === 'SEARCH_PARTNERS'))],
        ['the Display Network', sumMetrics(rows.filter((r) => str(r['segments.ad_network_type']) === 'CONTENT'))],
      ];
      const used = others.filter(([, t]) => t.cost > 0);
      if (used.length === 0) return { outcome: 'pass', reason: 'Search campaigns delivered on Google Search only.' };
      if (google.conv <= 0) {
        return { outcome: 'unknown', reason: `${list(used.map(([name, t]) => `${name} took ${money(d, t.cost)}`))}, but Google Search recorded no conversions in the window to compare against.`, next: 'Use a longer window with conversions.' };
      }
      const described = used.map(([name, t]) => {
        const cmp = fewerThanExpected(t, google)!;
        return { flagged: cmp.flagged, text: `${name} took ${money(d, t.cost)} for ${round1(t.conv)} conversion(s); the same spend on Google Search brought about ${round1(cmp.expected)}` };
      });
      const flagged = described.filter((x) => x.flagged);
      return flagged.length > 0
        ? { outcome: 'fail', reason: `${list(flagged.map((x) => x.text))}. That is fewer than chance explains.`, next: 'Check lead quality from that network, then decide whether to keep it.' }
        : { outcome: 'pass', reason: `${list(described.map((x) => x.text))}. The difference is within what chance explains.` };
    },
  },
  {
    id: 'SCHED-01',
    kind: 'technical_diagnostic',
    requires: ['schedule_performance'],
    check(d) {
      const perf = d.rows('schedule_performance');
      const schedule = d.rows('schedule_configuration').filter((s) => isOn(s['campaign_criterion.status']));
      const scheduled = new Set(schedule.map((s) => str(s['campaign.id'])));
      const inSchedule = (r: Row) =>
        schedule.some(
          (s) =>
            str(s['campaign.id']) === str(r['campaign.id']) &&
            str(s['campaign_criterion.ad_schedule.day_of_week']) === str(r['segments.day_of_week']) &&
            num(r['segments.hour']) >= num(s['campaign_criterion.ad_schedule.start_hour']) &&
            num(r['segments.hour']) < (num(s['campaign_criterion.ad_schedule.end_hour']) || 24)
        );
      const outside = sumMetrics(perf.filter((r) => scheduled.has(str(r['campaign.id'])) && !inSchedule(r)));
      const total = sumMetrics(perf);
      const weak: string[] = [];
      const segments: Array<[string, (r: Row) => boolean]> = [
        ...DAYPARTS.map(([name, test]): [string, (r: Row) => boolean] => [name, (r) => test(num(r['segments.hour']))]),
        ['at weekends', (r) => ['SATURDAY', 'SUNDAY'].includes(str(r['segments.day_of_week']))],
      ];
      for (const [name, test] of segments) {
        const part = sumMetrics(perf.filter(test));
        const cmp = fewerThanExpected(part, { cost: total.cost - part.cost, conv: total.conv - part.conv });
        if (cmp?.flagged) weak.push(`${money(d, part.cost)} spent ${name} brought ${round1(part.conv)} conversion(s) where the rest of the week brought about ${round1(cmp.expected)} for the same spend`);
      }
      const problems = [
        ...(outside.cost > 0 ? [`${money(d, outside.cost)} was spent outside the ad schedule now configured, so the schedule changed during the window or does not cover what was intended`] : []),
        ...weak,
      ];
      if (problems.length > 0) return { outcome: 'fail', reason: `${list(problems)}.`, next: 'Compare with when the business can answer enquiries before changing the schedule.' };
      if (total.conv <= 0) return { outcome: 'unknown', reason: 'No conversions were recorded in the window, so parts of the day and week cannot be compared.', next: 'Use a longer window with conversions.' };
      return { outcome: 'pass', reason: `${scheduled.size > 0 ? 'Spend stayed inside the configured ad schedule, and no' : 'No ad schedule is configured, and no'} part of the day or week converted worse than chance explains.` };
    },
  },
  {
    id: 'BID-01',
    kind: 'technical_diagnostic',
    requires: ['campaign_configuration', 'campaign_daily'],
    check(d) {
      const camps = searchCampaigns(d);
      const daily = d.rows('campaign_daily');
      const problems: string[] = [];
      let fewest: { id: string; conv: number } | null = null;
      let conversionBased = 0;
      for (const [id, c] of camps) {
        const strategy = str(c['campaign.bidding_strategy_type']);
        const t = sumMetrics(daily.filter((r) => str(r['campaign.id']) === id));
        if (!CONVERSION_BIDDING.has(strategy) || t.cost <= 0) continue;
        conversionBased += 1;
        if (t.conv <= 0) problems.push(`${label(camps, id)} bids for conversions (${strategy}) but recorded none on ${money(d, t.cost)}`);
        else if (VALUE_BIDDING.has(strategy) && t.value <= 0) problems.push(`${label(camps, id)} bids for conversion value (${strategy}) but its ${round1(t.conv)} conversion(s) carry no value`);
        else if (!fewest || t.conv < fewest.conv) fewest = { id, conv: t.conv };
      }
      if (problems.length > 0) return { outcome: 'fail', reason: `${list(problems)}.`, next: 'Check conversion tracking for those campaigns before judging the bid strategy.' };
      if (conversionBased === 0) return { outcome: 'pass', reason: 'No Search campaign with spend uses conversion-based bidding, so no strategy depends on conversion data.' };
      return { outcome: 'pass', reason: `Each of the ${conversionBased} Search campaign(s) on conversion-based bidding recorded conversions to learn from. The fewest: ${label(camps, fewest!.id)} with ${round1(fewest!.conv)} in the window.` };
    },
  },
  {
    id: 'BUD-01',
    kind: 'technical_diagnostic',
    requires: ['campaign_configuration', 'campaign_daily'],
    check(d) {
      const camps = searchCampaigns(d);
      const daily = d.rows('campaign_daily');
      const budgets = new Map<string, { daily: number; campaignIds: string[] }>();
      for (const [id, c] of camps) {
        const key = str(c['campaign_budget.resource_name']) || `campaign:${id}`;
        if (!budgets.has(key)) budgets.set(key, { daily: num(c['campaign_budget.amount_micros']), campaignIds: [] });
        budgets.get(key)!.campaignIds.push(id);
      }
      const limited: string[] = [];
      let closest: { name: string; share: number } | null = null;
      for (const b of budgets.values()) {
        if (b.daily <= 0) continue;
        const costByDate = new Map<string, number>();
        for (const r of daily) {
          if (b.campaignIds.includes(str(r['campaign.id']))) costByDate.set(str(r['segments.date']), (costByDate.get(str(r['segments.date'])) ?? 0) + num(r['metrics.cost_micros']));
        }
        const days = [...costByDate.values()].filter((c) => c > 0);
        if (days.length === 0) continue;
        const atLimit = days.filter((c) => c >= 0.95 * b.daily).length;
        const name = b.campaignIds.length > 1 ? `the budget shared by ${b.campaignIds.length} campaigns` : label(camps, b.campaignIds[0]!);
        const share = days.reduce((a, c) => a + c, 0) / days.length / b.daily;
        if (atLimit * 2 >= days.length) limited.push(`${name} reached its daily budget of ${money(d, b.daily)} on ${atLimit} of ${days.length} day(s) with spend`);
        else if (!closest || share > closest.share) closest = { name, share };
      }
      if (limited.length > 0) return { outcome: 'fail', reason: `${list(limited)}. The budget, not demand, decided how much these campaigns delivered.`, next: 'Compare their cost per lead with the others before moving or adding budget.' };
      if (!closest) return { outcome: 'unknown', reason: 'No Search campaign with a daily budget had spend in the window.', next: 'Use a window in which the campaigns ran.' };
      return { outcome: 'pass', reason: `No budget was the limit on most days. The closest, ${closest.name}, averaged ${Math.round(closest.share * 100)}% of its daily budget.` };
    },
  },
  {
    id: 'AD-01',
    kind: 'technical_diagnostic',
    requires: ['creative_configuration'],
    check(d) {
      const camps = searchCampaigns(d);
      const known = camps.size > 0;
      const ads = d.rows('creative_configuration').filter((a) => isOn(a['ad_group_ad.status']) && (!known || camps.has(str(a['campaign.id']))));
      const groupOf = (r: Row) => `${str(r['campaign.id'])}/${str(r['ad_group.id'])}`;
      const disapproved = ads.filter((a) => str(a['ad_group_ad.policy_summary.approval_status']) === 'DISAPPROVED');
      const limited = ads.filter((a) => ['APPROVED_LIMITED', 'AREA_OF_INTEREST_ONLY'].includes(str(a['ad_group_ad.policy_summary.approval_status'])));
      const textCounts = countAdTexts(d);
      const responsive = ads.filter((a) => str(a['ad_group_ad.ad.type']) === 'RESPONSIVE_SEARCH_AD').map(textCounts);
      const minimal = responsive.filter((t) => t !== null && t.headlines <= 3 && t.descriptions <= 2);
      const withAds = new Set(ads.map(groupOf));
      const keywordGroups = new Set(
        d.rows('ad_group_keyword_configuration')
          .filter((k) => !k['ad_group_criterion.negative'] && isOn(k['ad_group_criterion.status']) && isOn(k['ad_group.status']) && (!known || camps.has(str(k['campaign.id']))))
          .map(groupOf)
      );
      const withoutAds = [...keywordGroups].filter((g) => !withAds.has(g));
      const problems = [
        ...(disapproved.length > 0 ? [`${disapproved.length} enabled ad(s) are disapproved and cannot show`] : []),
        ...(withoutAds.length > 0 ? [`${withoutAds.length} ad group(s) have active keywords but no enabled ad`] : []),
        ...(minimal.length > 0 ? [`${minimal.length} responsive search ad(s) hold only the minimum of 3 headlines and 2 descriptions, so Google has nothing to test against each other`] : []),
      ];
      const unread = responsive.filter((t) => t === null).length;
      const note = `${limited.length > 0 ? ` ${limited.length} ad(s) are approved with limits.` : ''}${unread > 0 ? ` The text of ${unread} responsive search ad(s) was not in the data, so their headline count is unchecked; a whole answer to 'ad_text_performance' holds it.` : ''}`;
      if (problems.length > 0) return { outcome: 'fail', reason: `${list(problems)}.${note}`, next: 'Fix disapprovals first, then give thin ads more headlines backed by the business profile.' };
      if (ads.length === 0) return { outcome: 'unknown', reason: 'No enabled ads were collected for Search campaigns.', next: "Collect 'creative_configuration' for the Search campaigns." };
      return { outcome: 'pass', reason: `${ads.length} enabled ad(s): none disapproved${unread < ads.length ? ', none at the bare minimum of text' : ''}, and every ad group with active keywords has an ad.${note}` };
    },
  },
  {
    id: 'PAGE-01',
    kind: 'technical_diagnostic',
    requires: ['landing_page_performance'],
    check(d) {
      const byUrl = new Map<string, Row[]>();
      for (const r of d.rows('landing_page_performance')) {
        const url = str(r['landing_page_view.unexpanded_final_url']);
        if (!byUrl.has(url)) byUrl.set(url, []);
        byUrl.get(url)!.push(r);
      }
      const pages = [...byUrl].map(([url, rows]) => ({ url, ...sumMetrics(rows) })).filter((p) => p.cost > 0).sort((a, b) => b.cost - a.cost);
      if (pages.length === 0) return { outcome: 'unknown', reason: 'No landing page had spend in the window.', next: 'Use a window in which the campaigns ran.' };
      const total = sumMetrics(d.rows('landing_page_performance'));
      const insecure = pages.filter((p) => p.url.startsWith('http://'));
      const weak = pages.flatMap((p) => {
        const cmp = fewerThanExpected(p, { cost: total.cost - p.cost, conv: total.conv - p.conv });
        return cmp?.flagged ? [`${p.url} took ${money(d, p.cost)} for ${round1(p.conv)} conversion(s) where the other pages brought about ${round1(cmp.expected)} for the same spend`] : [];
      });
      const problems = [...(insecure.length > 0 ? [`${insecure.length} landing page(s) are served over http, not https: ${list(insecure.map((p) => p.url), 2)}`] : []), ...weak];
      if (problems.length > 0) return { outcome: 'fail', reason: `${list(problems)}.`, next: 'Open the page as a visitor would and compare its message with the ads that lead to it.' };
      if (total.conv <= 0) return { outcome: 'unknown', reason: `${pages.length} landing page(s) with spend, all over https, but no conversions were recorded in the window, so the pages cannot be judged.`, next: 'Use a longer window with conversions.' };
      return pages.length === 1
        ? { outcome: 'pass', reason: `All spend went to one page over https (${pages[0]!.url}), so there is no other page to compare it with.` }
        : { outcome: 'pass', reason: `${pages.length} landing pages with spend, all over https; none converted worse than chance explains against the others.` };
    },
  },
  {
    id: 'CHANGE-01',
    kind: 'technical_diagnostic',
    requires: ['recent_changes'],
    check(d) {
      const rows = d.rows('recent_changes');
      const touched = rows.flatMap((r) => resultMovingKinds(str(r['change_event.change_resource_type']), str(r['change_event.changed_fields'])));
      const counts = RESULT_MOVING_CHANGES.map(([name]) => ({ name, n: touched.filter((k) => k === name).length })).filter((k) => k.n > 0);
      const dates = rows.map((r) => str(r['change_event.change_date_time']).slice(0, 10)).filter(Boolean).sort();
      const history = 'Google keeps change history readable for 30 days; for older periods import the Change history report.';
      if (counts.length > 0) {
        return { outcome: 'fail', reason: `Settings that move results changed inside the window: ${counts.map((k) => `${k.n} ${k.name} change(s)`).join(', ')}. Figures from before and after are not comparable as one period.`, next: `Compare the periods on each side of the changes separately. ${history}` };
      }
      if (rows.length >= CHANGE_LIMIT) {
        return { outcome: 'unknown', reason: `Only the newest ${CHANGE_LIMIT} changes were read, back to ${dates[0]}. None of them touches budgets, bidding or campaign status, but older changes in the window are unseen.`, next: 'Review fewer campaigns at a time, or use a shorter window.' };
      }
      return { outcome: 'pass', reason: rows.length > 0 ? `${rows.length} change(s) between ${dates[0]} and ${dates[dates.length - 1]}, none to budgets, bidding or campaign status.` : 'No changes to campaigns, budgets, ad groups, ads or keywords were recorded in the window.', next: history };
    },
  },
];
