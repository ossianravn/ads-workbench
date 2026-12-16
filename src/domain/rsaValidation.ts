import type { CampaignSpecBody, ValidationFinding } from '../contracts/campaign.ts';
import type { AccountProfileBody } from '../contracts/profile.ts';
import { RULE_VERSIONS } from '../version.ts';
import { sha256Hex } from './canonical.ts';
import { decimalCompare } from './decimal.ts';

const VALIDATOR_VERSION = RULE_VERSIONS.rsa_validator!;

// Google Ads double-width character counting (CJK, Hangul, Katakana, Hiragana, Fullwidth forms count as 2;
// Latin/Danish å/æ/ø and combining diacritics on NFC base chars count according to grapheme/codepoint rules).
export function googleAdsCharLength(text: string): number {
  // Of an inserted keyword or place, Google counts the text that stands in for it.
  const nfc = text.normalize('NFC').replace(/\{(?:keyword|location\([^)]*\)):([^}]*)\}/gi, '$1');
  let width = 0;
  for (const ch of nfc) {
    const cp = ch.codePointAt(0)!;
    // Combining marks attach to preceding character without consuming an extra column width
    if ((cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x1ab0 && cp <= 0x1aff) || (cp >= 0x20d0 && cp <= 0x20ff)) {
      continue;
    }
    const isDoubleWidth =
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0x303e) ||
      (cp >= 0x3041 && cp <= 0x33ff) ||
      (cp >= 0x3400 && cp <= 0x4dbf) ||
      (cp >= 0x4e00 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe6f) ||
      (cp >= 0xff01 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x20000 && cp <= 0x2fffd);
    width += isDoubleWidth ? 2 : 1;
  }
  return width;
}

const FACTUAL_CLAIM_REGEX =
  /(?:\b\d+(?:[.,]\d+)?\s*(?:%|kr\.?|dkk|eur|usd|\$|€|års|år|timer|dage|stjerner)\b|\bgaranti\b|\bcertificeret\b|\bstatsautoriseret\b|\bbedst i test\b|\b#1\b|\bguaranteed\b|\bcertified\b|\bfree\b|\bgratis\b|\buforpligtende\b|\buden binding\b|\bno obligation\b|\bnon-binding\b)/i;

type Finding = Omit<ValidationFinding, 'id' | 'rule_version'>;
const withId = (f: Finding): ValidationFinding => ({ ...f, id: `val_${sha256Hex(`${f.layer}:${f.entity_id}:${f.field}:${f.rule_id}:${f.explanation}`).slice(0, 12)}`, rule_version: VALIDATOR_VERSION });

/** One ad against Google's limits and, when complete, against the business profile: claims that need proof and words to avoid. */
export function checkRsa(rsa: CampaignSpecBody['entities']['rsas'][number], profile: AccountProfileBody, scope: 'structure' | 'complete'): ValidationFinding[] {
  const findings: ValidationFinding[] = [];
  const pushFinding = (f: Finding) => void findings.push(withId(f));
  if (rsa.headlines.length < 3 || rsa.headlines.length > 15) {
    pushFinding({ layer: 'structure', severity: 'error', entity_id: rsa.entity_id, field: 'headlines', rule_id: 'RSA_HEADLINE_COUNT', evidence_refs: [], explanation: `RSA has ${rsa.headlines.length} headlines; Google Ads requires 3 to 15.` });
  }
  if (rsa.descriptions.length < 2 || rsa.descriptions.length > 4) {
    pushFinding({ layer: 'structure', severity: 'error', entity_id: rsa.entity_id, field: 'descriptions', rule_id: 'RSA_DESC_COUNT', evidence_refs: [], explanation: `RSA has ${rsa.descriptions.length} descriptions; Google Ads requires 2 to 4.` });
  }

  rsa.headlines.forEach((h, i) => {
    const len = googleAdsCharLength(h.text);
    if (len > 30) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: rsa.entity_id, field: `headlines[${i}]`, rule_id: 'RSA_HEADLINE_LEN', evidence_refs: [], explanation: `Headline '${h.text}' has computed Google width ${len} (max 30).`, proposed_correction: 'Shorten headline within 30 double-width characters.' });
    }
    if (h.pin_position && ![1, 2, 3].includes(h.pin_position)) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: rsa.entity_id, field: `headlines[${i}].pin_position`, rule_id: 'RSA_PIN_RANGE', evidence_refs: [], explanation: 'Headline pin position must be 1, 2, or 3.' });
    }
  });

  rsa.descriptions.forEach((d, i) => {
    const len = googleAdsCharLength(d.text);
    if (len > 90) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: rsa.entity_id, field: `descriptions[${i}]`, rule_id: 'RSA_DESC_LEN', evidence_refs: [], explanation: `Description '${d.text}' has computed Google width ${len} (max 90).` });
    }
    if (d.pin_position && ![1, 2].includes(d.pin_position)) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: rsa.entity_id, field: `descriptions[${i}].pin_position`, rule_id: 'RSA_DESC_PIN_RANGE', evidence_refs: [], explanation: 'Description pin position must be 1 or 2.' });
    }
  });

  for (const [pf, val] of [['path_1', rsa.path_1], ['path_2', rsa.path_2]] as const) {
    if (val && googleAdsCharLength(val) > 15) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: rsa.entity_id, field: pf, rule_id: 'RSA_PATH_LEN', evidence_refs: [], explanation: `${pf} '${val}' has computed width ${googleAdsCharLength(val)} (max 15).` });
    }
  }

  if (scope === 'complete') {
    const approvedClaimMap = new Map(profile.brand.allowed_claims.map((c) => [c.id, c]));
    const allLines = [
      ...rsa.headlines.map((h, i) => ({ field: `headlines[${i}]`, ...h })),
      ...rsa.descriptions.map((d, i) => ({ field: `descriptions[${i}]`, ...d })),
    ];

    // Claims layer: factual claims must trace to current approved proof
    for (const line of allLines) {
      if (FACTUAL_CLAIM_REGEX.test(line.text)) {
        const validClaims = line.claim_ids
          .map((cid) => approvedClaimMap.get(cid))
          .filter((c) => c && c.evidence_refs.length > 0 && (!c.expires_at || c.expires_at > new Date().toISOString()));
        if (validClaims.length === 0) {
          pushFinding({
            layer: 'claims',
            severity: 'review',
            entity_id: rsa.entity_id,
            field: line.field,
            rule_id: 'CLAIM_PROOF_REQUIRED',
            evidence_refs: [],
            explanation: `Factual claim in '${line.text}' has no current, non-expired approved proof in business profile.`,
            proposed_correction: 'Attach an approved brand claim ID with evidence_refs or rephrase without unsubstantiated claims.',
          });
        }
      }
      if (line.requires_other_asset_text && !line.pin_position) {
        pushFinding({
          layer: 'commercial_fit',
          severity: 'review',
          entity_id: rsa.entity_id,
          field: line.field,
          rule_id: 'RSA_UNPINNED_DEPENDENCY',
          evidence_refs: [],
          explanation: `Asset '${line.text}' depends on '${line.requires_other_asset_text}' but is unpinned; Google may serve them separately.`,
        });
      }
    }

    // Client/editorial layer (never conflated with platform structure errors!)
    const avoided = profile.brand.avoided_terms ?? [];
    for (const line of allLines) {
      for (const term of avoided) {
        if (line.text.toLocaleLowerCase('da-DK').includes(term.toLocaleLowerCase('da-DK'))) {
          pushFinding({
            layer: 'client_editorial',
            severity: 'suggestion',
            entity_id: rsa.entity_id,
            field: line.field,
            rule_id: 'BRAND_AVOIDED_TERM',
            evidence_refs: [],
            explanation: `Client editorial preference: copy contains avoided term '${term}'.`,
            proposed_correction: `Replace '${term}' with client-preferred phrasing.`,
          });
        }
      }
    }
    const normalizedHeadlines = rsa.headlines.map((h) => h.text.trim().toLocaleLowerCase('da-DK'));
    if (new Set(normalizedHeadlines).size < normalizedHeadlines.length) {
      pushFinding({
        layer: 'client_editorial',
        severity: 'suggestion',
        entity_id: rsa.entity_id,
        field: 'headlines',
        rule_id: 'RSA_DUPLICATE_HEADLINE',
        evidence_refs: [],
        explanation: 'Duplicate headline text reduces RSA message diversity.',
      });
    }
  }
  return findings;
}

export function validateCampaignSpec(params: {
  spec: CampaignSpecBody;
  profile: AccountProfileBody;
  scope: 'structure' | 'complete';
}): {
  findings: ValidationFinding[];
  has_blocking_errors: boolean;
  supported_export_entity_ids: string[];
  unsupported_export_notes: string[];
} {
  const { spec, profile } = params;
  const findings: ValidationFinding[] = [];
  const unsupportedNotes: string[] = [];
  const supportedEntityIds: string[] = [];

  const pushFinding = (f: Finding) => void findings.push(withId(f));

  const campaignIds = new Set(spec.entities.campaigns.map((c) => c.entity_id));
  const adGroupMap = new Map(spec.entities.ad_groups.map((ag) => [ag.entity_id, ag]));
  const offerIds = new Set(profile.offers.map((o) => o.id));

  // 1. Campaigns
  for (const camp of spec.entities.campaigns) {
    if (camp.budget.amount.currency !== spec.currency) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: camp.entity_id, field: 'budget.amount.currency', rule_id: 'CAMP_CURRENCY', evidence_refs: [], explanation: `Campaign budget currency '${camp.budget.amount.currency}' does not match spec currency '${spec.currency}'.` });
    }
    if (decimalCompare(camp.budget.amount.micros, '0') <= 0) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: camp.entity_id, field: 'budget.amount.micros', rule_id: 'CAMP_BUDGET_POSITIVE', evidence_refs: [], explanation: 'Campaign budget must be positive.' });
    }
    if (camp.budget.type !== 'average_daily') {
      unsupportedNotes.push(`Campaign '${camp.name}' uses budget.type='${camp.budget.type}' which is planning-only in core Editor export.`);
    }
    if (camp.bidding.strategy_type === 'OTHER_PLANNING_ONLY') {
      unsupportedNotes.push(`Campaign '${camp.name}' uses OTHER_PLANNING_ONLY bidding strategy; manual setup required in Editor.`);
    } else {
      supportedEntityIds.push(camp.entity_id);
    }
  }

  // 2. Ad groups
  for (const ag of spec.entities.ad_groups) {
    if (!campaignIds.has(ag.campaign_entity_id)) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: ag.entity_id, field: 'campaign_entity_id', rule_id: 'REF_CAMPAIGN', evidence_refs: [], explanation: `Ad group '${ag.name}' references unknown campaign '${ag.campaign_entity_id}'.` });
    } else {
      supportedEntityIds.push(ag.entity_id);
    }
    if (params.scope === 'complete' && !offerIds.has(ag.offer_id)) {
      pushFinding({ layer: 'commercial_fit', severity: 'review', entity_id: ag.entity_id, field: 'offer_id', rule_id: 'FIT_OFFER', evidence_refs: [], explanation: `Ad group '${ag.name}' references offer '${ag.offer_id}' not found in business profile.` });
    }
  }

  // 3. Keywords & negatives
  for (const kw of spec.entities.positive_keywords) {
    if (!adGroupMap.has(kw.ad_group_entity_id)) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: kw.entity_id, field: 'ad_group_entity_id', rule_id: 'REF_AD_GROUP', evidence_refs: [], explanation: `Keyword '${kw.text}' references unknown ad group '${kw.ad_group_entity_id}'.` });
    } else {
      supportedEntityIds.push(kw.entity_id);
    }
    if (/[[\]"]/.test(kw.text)) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: kw.entity_id, field: 'text', rule_id: 'KEYWORD_SYMBOLS', evidence_refs: [], explanation: `Keyword '${kw.text}' has match type symbols in its text. The match type has a field of its own.`, proposed_correction: 'Save only the words, and set match_type.' });
    }
  }
  for (const neg of spec.entities.campaign_exact_negatives) {
    if (!campaignIds.has(neg.campaign_entity_id)) {
      pushFinding({ layer: 'structure', severity: 'error', entity_id: neg.entity_id, field: 'campaign_entity_id', rule_id: 'REF_CAMPAIGN', evidence_refs: [], explanation: `Negative '${neg.text}' references unknown campaign '${neg.campaign_entity_id}'.` });
    } else {
      supportedEntityIds.push(neg.entity_id);
    }
  }

  // 4. RSAs (Structure + Claims + Commercial fit + Client/Editorial)
  for (const rsa of spec.entities.rsas) {
    let rsaStructuralError = false;
    if (!adGroupMap.has(rsa.ad_group_entity_id)) {
      rsaStructuralError = true;
      pushFinding({ layer: 'structure', severity: 'error', entity_id: rsa.entity_id, field: 'ad_group_entity_id', rule_id: 'REF_AD_GROUP', evidence_refs: [], explanation: `RSA references unknown ad group '${rsa.ad_group_entity_id}'.` });
    }
    const own = checkRsa(rsa, profile, params.scope);
    findings.push(...own);
    rsaStructuralError ||= own.some((f) => f.severity === 'error');
    if (!rsaStructuralError) supportedEntityIds.push(rsa.entity_id);
  }

  return {
    findings,
    has_blocking_errors: findings.some((f) => f.severity === 'error'),
    supported_export_entity_ids: supportedEntityIds,
    unsupported_export_notes: unsupportedNotes,
  };
}
