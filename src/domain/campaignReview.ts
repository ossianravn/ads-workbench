import type { CampaignSpecBody } from '../contracts/campaign.ts';
import { microsToMajor } from './decimal.ts';
import { isPausedByDraft, keywordKey, type KeywordFact, type MethodReview } from './searchMethod.ts';

export interface ProposedKeyword {
  ad_group: string;
  keyword: string;
  match_type: string;
  monthly_searches: number | null;
  price: string | null;
  reason: string | null;
  /** It runs today, and the draft pauses it. */
  pauses?: true;
}

/** Every keyword of the draft with what is known about it, in the order of the draft. */
export function proposedKeywords(spec: CampaignSpecBody, facts: Map<string, KeywordFact>): ProposedKeyword[] {
  const groups = new Map(spec.entities.ad_groups.map((g) => [g.entity_id, g.name]));
  return spec.entities.positive_keywords.map((k) => {
    const fact = facts.get(keywordKey(k.text));
    return {
      ad_group: groups.get(k.ad_group_entity_id) ?? k.ad_group_entity_id,
      keyword: k.text,
      match_type: k.match_type.toLowerCase(),
      monthly_searches: fact?.monthly_searches ?? null,
      price: fact?.price ? `${fact.price} ${fact.currency ?? ''}`.trim() : null,
      reason: k.reason ?? null,
      ...(isPausedByDraft(k) ? { pauses: true as const } : {}),
    };
  });
}

const cell = (v: string | number | null): string => (v === null || v === '' ? '–' : String(v).replaceAll('|', '\\|').replace(/\s+/g, ' '));
const table = (headers: string[], rows: Array<Array<string | number | null>>): string[] => [
  `| ${headers.join(' | ')} |`,
  `|${headers.map(() => '---').join('|')}|`,
  ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`),
  '',
];
const sentence = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
const strategy = (type: string): string => sentence(type.toLowerCase().replaceAll('_', ' '));

/**
 * The proposal a person reads before the files are imported: what would go live, why, and what it departs from.
 * `named` are the entities asked for by id: only then do the files change the settings of a campaign that already runs.
 */
export function renderCampaignReview(spec: CampaignSpecBody, keywords: ProposedKeyword[], review: MethodReview, named: string[] = []): string {
  const md: string[] = [`# ${spec.name}`, '', 'A proposal. Nothing is in Google Ads until you import the files in Google Ads Editor and post them.', ''];
  const { campaigns, ad_groups: adGroups, rsas, campaign_exact_negatives: negatives } = spec.entities;

  // What the reader has to decide comes before what they only have to read.
  if (review.findings.length > 0) md.push('## To decide before this goes live', '', ...review.findings.map((f) => `- ${f.explanation} ${f.proposed_correction ?? ''}`.trimEnd()), '');

  for (const c of campaigns) {
    const limits = [
      c.bidding.target_cpa ? `target cost per conversion ${microsToMajor(c.bidding.target_cpa.micros)} ${c.bidding.target_cpa.currency}` : '',
      c.bidding.target_roas_ratio ? `target return ${c.bidding.target_roas_ratio} times the spend` : '',
      c.bidding.max_cpc_bid_limit ? `at most ${microsToMajor(c.bidding.max_cpc_bid_limit.micros)} ${c.bidding.max_cpc_bid_limit.currency} per click` : '',
    ].filter(Boolean);
    md.push(`## Campaign: ${c.name}`, '');
    if (c.existing_resource_name && !named.includes(c.entity_id)) md.push('Already in the account. The files leave its budget, bidding and other settings as they are.', '');
    else md.push(...table(['Setting', 'Value'], [
      ['Budget', `${microsToMajor(c.budget.amount.micros)} ${c.budget.amount.currency} a day`],
      ['Bidding', [strategy(c.bidding.strategy_type), ...limits].join(', ')],
      ['Where it shows', c.networks.search_partners ? 'Google Search and search partners' : 'Google Search'],
      ['Languages', c.languages.join(', ')],
      ['AI Max', c.ai_max === true ? 'On' : c.ai_max === false || !c.existing_resource_name ? 'Off' : 'Left as it is in the account'],
      ['Starts as', c.intended_status.toLowerCase()],
    ]));

    for (const g of adGroups.filter((x) => x.campaign_entity_id === c.entity_id)) {
      md.push(`### Ad group: ${g.name}`, '', `${sentence(g.intent_summary)}. Page: <${g.landing_page_url}>`.replace('..', '.'), '');
      const inGroup = keywords.filter((_, i) => spec.entities.positive_keywords[i]!.ad_group_entity_id === g.entity_id);
      const [own, paused] = [inGroup.filter((k) => !k.pauses), inGroup.filter((k) => k.pauses)];
      if (own.length > 0) {
        md.push(...table(['Keyword', 'Match type', 'Searches a month', 'Price per click', 'Why'], own.map((k) => [k.keyword, k.match_type, k.monthly_searches, k.price, k.reason])));
      }
      if (paused.length > 0) md.push(`Paused here: ${paused.map((k) => `${k.keyword} (${k.match_type})`).join(', ')}.`, '');
      rsas.filter((r) => r.ad_group_entity_id === g.entity_id).forEach((ad, i) => {
        md.push(`**Ad ${i + 1}${ad.angle ? `: ${ad.angle}` : ''}**`, '');
        md.push(`- Headlines: ${ad.headlines.map((h) => h.text + (h.pin_position ? ` (position ${h.pin_position})` : '')).join(' · ')}`);
        md.push(`- Descriptions: ${ad.descriptions.map((d) => d.text).join(' · ')}`, '');
      });
    }

    const blocked = negatives.filter((n) => n.campaign_entity_id === c.entity_id && n.operation === 'add');
    if (blocked.length > 0) md.push('### Searches blocked from day one', '', ...table(['Search', 'Why'], blocked.map((n) => [n.text, n.rationale])));
  }

  if (review.overruled.length > 0) md.push('## Departures you have decided on', '', ...review.overruled.map((f) => `- ${f.explanation} Reason: ${f.reason}`), '');
  if (review.not_checked.length > 0) md.push('## Not checked', '', ...review.not_checked.map((n) => `- ${n}`), '');
  return md.join('\n');
}
