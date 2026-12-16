import type { CampaignSpecBody, ValidationFinding } from '../contracts/campaign.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { RULE_VERSIONS } from '../version.ts';
import { sha256Hex } from './canonical.ts';
import { containsPhrase, list } from './controlMath.ts';
import { whyNotASearch } from './unwantedSearches.ts';

/** An ad group with this much traffic in four weeks can show which of its ads does best. */
export const ENOUGH_CLICKS = 350;
export const ENOUGH_CONVERSIONS = 5;
/** Google shows at most three active responsive search ads per ad group. */
export const ADS_PER_AD_GROUP = 3;

export const keywordKey = (text: string): string => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('da-DK');
export const wordCount = (text: string): number => keywordKey(text).split(' ').filter(Boolean).length;

/** A search as a keyword: Google refuses these signs in a keyword and ignores them in a search. Null when it is too long to be one. */
export function asKeyword(search: string): string | null {
  const text = search.replace(/[!@%^(){}[\]=;~`<>?\\|,*"]/g, ' ').trim().replace(/\s+/g, ' ');
  return text !== '' && text.length <= 80 && wordCount(text) <= 10 ? text : null;
}

/** A keyword that can show ads in the account today. */
export interface AccountKeyword {
  text: string;
  match_type: string;
  campaign_id: string;
  campaign: string;
  ad_group_id: string;
  ad_group: string;
}

/** What is known about a keyword outside the draft. */
export interface KeywordFact {
  monthly_searches: number | null;
  price: string | null;
  currency: string | null;
  fit_band: string | null;
}

export interface MethodReview {
  findings: ValidationFinding[];
  /** Departures someone has decided on, with their reason. */
  overruled: Array<ValidationFinding & { reason: string }>;
  /** What could not be checked, so that silence is never read as approval. */
  not_checked: string[];
}

/** A keyword that runs today and is on its way out, for instance because the draft moves it to another ad group. */
export const isPausedByDraft = (kw: CampaignSpecBody['entities']['positive_keywords'][number]): boolean => kw.existing_resource_name !== undefined && kw.intended_status === 'PAUSED';

/** How many headlines two ads share, when that is more than half of the shorter list. Comparing such ads teaches little. */
export function sharedHeadlines(a: string[], b: string[]): number | null {
  const [own, texts] = [new Set(a.map(keywordKey)), new Set(b.map(keywordKey))];
  const shared = [...own].filter((t) => texts.has(t)).length;
  return shared * 2 > Math.min(own.size, texts.size) ? shared : null;
}

const pageOf = (url: string): string => url.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();

/** Which overrule covers a finding: one for that thing, for the ad group or campaign it sits in, or for the whole draft. */
function overruleFor(spec: CampaignSpecBody, profile: AccountProfileBody, ruleId: string, chain: string[]): string | null {
  const own = spec.method_overrides.find((o) => o.rule_id === ruleId && (o.entity_id === undefined || chain.includes(o.entity_id)));
  if (own) return own.reason;
  const now = new Date().toISOString();
  const standing = profile.exceptions.find((e) => e.scoped_rule_or_goal === ruleId && (!e.effective_from || e.effective_from <= now) && (!e.revisit_at || e.revisit_at > now));
  return standing ? standing.reason : null;
}

/**
 * Holds a draft against the plugin's method for Search: exact and phrase keywords, one intention and one page per
 * ad group, three different ads, AI Max off. Every finding is advice the user can overrule, never a blocked export.
 */
export function reviewAgainstMethod(params: {
  spec: CampaignSpecBody;
  profile: AccountProfileBody;
  /** Enabled keywords in the account with the same text as one in the draft. */
  accountKeywords: AccountKeyword[];
  facts: Map<string, KeywordFact>;
}): MethodReview {
  const { spec, profile, facts } = params;
  const review: MethodReview = { findings: [], overruled: [], not_checked: [] };
  const { campaigns, ad_groups: adGroups, positive_keywords: keywords, rsas } = spec.entities;
  const groupOf = new Map(adGroups.map((g) => [g.entity_id, g]));

  const add = (ruleId: string, entityId: string, parents: string[], field: string, explanation: string, proposed_correction: string) => {
    const finding: ValidationFinding = {
      id: `val_${sha256Hex(`method:${entityId}:${field}:${ruleId}:${explanation}`).slice(0, 12)}`,
      layer: 'method', severity: 'review', entity_id: entityId, field, rule_id: ruleId, rule_version: RULE_VERSIONS.search_method!, evidence_refs: [], explanation, proposed_correction,
    };
    const reason = overruleFor(spec, profile, ruleId, [entityId, ...parents]);
    if (reason) review.overruled.push({ ...finding, reason });
    else review.findings.push(finding);
  };

  for (const c of campaigns) {
    if (c.ai_max === true) {
      add('METHOD_AI_MAX', c.entity_id, [], 'ai_max', `Campaign '${c.name}' has AI Max on, so Google may show its ads on searches none of its keywords cover.`, 'Turn it off. New searches are found in the weekly round instead.');
    }
    if (c.ai_max === undefined && c.existing_resource_name) {
      review.not_checked.push(`Whether AI Max is on in '${c.name}', which is already in the account. The file leaves that setting alone.`);
    }
  }

  const unwanted = [...new Set(profile.offers.flatMap((o) => o.excluded_demand))].filter((s) => whyNotASearch(s) === null);
  const leaving = keywords.filter(isPausedByDraft);
  const leaves = (a: AccountKeyword): boolean => leaving.some((kw) => kw.existing_resource_name!.includes(`/${a.ad_group_id}~`) && keywordKey(kw.text) === keywordKey(a.text) && kw.match_type === a.match_type);
  const inDraft = new Map<string, string>();
  for (const kw of keywords) {
    if (leaving.includes(kw)) continue;
    const group = groupOf.get(kw.ad_group_entity_id);
    const parents = group ? [group.entity_id, group.campaign_entity_id] : [];
    const one = wordCount(kw.text) === 1;
    if (kw.match_type === 'BROAD') {
      add('METHOD_BROAD', kw.entity_id, parents, 'match_type', `'${kw.text}' is a broad keyword. Google may show it on any search it finds related.`, one ? 'Use exact, or leave it out.' : 'Use exact for a search that clearly comes from a customer, or phrase for words that many good searches share.');
    }
    if (kw.match_type === 'PHRASE' && one) {
      add('METHOD_ONE_WORD_PHRASE', kw.entity_id, parents, 'match_type', `'${kw.text}' is one word as a phrase keyword. Google shows a phrase keyword on every search that includes its meaning, so one general word reaches people who want something else.`, 'Use exact, or a phrase of two or more words. A word that names the service by itself can stay, with that as the reason.');
    }
    const hit = unwanted.find((s) => containsPhrase(kw.text, s));
    if (hit) {
      add('METHOD_UNWANTED_SEARCH', kw.entity_id, parents, 'text', `'${kw.text}' contains '${hit}', which the business profile lists as an unwanted search.`, 'Leave the keyword out, or correct the profile.');
    }
    const key = `${keywordKey(kw.text)} ${kw.match_type}`;
    const elsewhere = inDraft.get(key);
    if (elsewhere) {
      add('METHOD_KEYWORD_TWICE', kw.entity_id, parents, 'text', `'${kw.text}' is in the draft twice as ${kw.match_type.toLowerCase()}, also in ad group '${elsewhere}'. Two ad groups then compete for the same search.`, 'Keep it in the ad group whose ads and page fit it best.');
    } else {
      inDraft.set(key, group?.name ?? kw.ad_group_entity_id);
    }
    const there = kw.existing_resource_name ? undefined : params.accountKeywords.find((a) => keywordKey(a.text) === keywordKey(kw.text) && a.match_type === kw.match_type && !leaves(a));
    if (there) {
      add('METHOD_ALREADY_IN_ACCOUNT', kw.entity_id, parents, 'text', `'${kw.text}' is already an active ${kw.match_type.toLowerCase()} keyword in the account, in campaign '${there.campaign}', ad group '${there.ad_group}'.`, 'Leave it out here, or move it on purpose and pause the old one.');
    }
  }

  for (const g of adGroups) {
    const parents = [g.campaign_entity_id];
    const ads = rsas.filter((r) => r.ad_group_entity_id === g.entity_id);
    const ownKeywords = keywords.filter((k) => k.ad_group_entity_id === g.entity_id);

    // Exact keywords with this few searches cannot bring enough clicks to compare ads, even if everybody clicked.
    const searches = ownKeywords.map((k) => (k.match_type === 'EXACT' ? facts.get(keywordKey(k.text))?.monthly_searches ?? null : null));
    const tooSmall = searches.length > 0 && searches.every((s) => s !== null) && searches.reduce<number>((sum, s) => sum + s!, 0) < ENOUGH_CLICKS;
    if (g.existing_resource_name && ads.length < ADS_PER_AD_GROUP) {
      review.not_checked.push(`How many ads '${g.name}' has. It is already in the account; the weekly round compares its ads.`);
    } else if (ads.length < ADS_PER_AD_GROUP && !(tooSmall && ads.length > 0)) {
      add('METHOD_THREE_ADS', g.entity_id, parents, 'rsas', `Ad group '${g.name}' has ${ads.length === 0 ? 'no ads' : ads.length === 1 ? 'one ad' : 'two ads'}. With three different ads the weekly round can keep the best and replace the worst.`, `Write ${ADS_PER_AD_GROUP - ads.length} more, each with an angle of its own: the offer, the proof, or the customer's question.`);
    } else if (ads.length > ADS_PER_AD_GROUP) {
      add('METHOD_THREE_ADS', g.entity_id, parents, 'rsas', `Ad group '${g.name}' has ${ads.length} ads, and Google allows three active ones.`, 'Keep the three that differ the most.');
    }

    for (const [i, a] of ads.entries()) {
      for (const b of ads.slice(i + 1)) {
        const shared = sharedHeadlines(a.headlines.map((h) => h.text), b.headlines.map((h) => h.text));
        if (shared !== null) {
          add('METHOD_ADS_ALIKE', b.entity_id, [g.entity_id, ...parents], 'headlines', `Two ads in '${g.name}' share ${shared} of their headlines, so comparing them teaches little.`, 'Give each ad an angle of its own, and share only headlines every ad needs, such as the brand.');
        }
      }
    }

    const pages = [...new Set([g.landing_page_url, ...ads.flatMap((r) => r.final_urls), ...ownKeywords.flatMap((k) => (k.final_url ? [k.final_url] : []))].map(pageOf))];
    if (pages.length > 1) {
      add('METHOD_ONE_PAGE', g.entity_id, parents, 'landing_page_url', `Ad group '${g.name}' sends people to ${pages.length} pages: ${list(pages)}. It should cover one thing the customer wants, with one page that answers it.`, 'Use one page, or split the ad group.');
    }
  }
  return review;
}
