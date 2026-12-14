import { decimalCompare, decimalMul, decimalSub, safeRatio } from './decimal.ts';

export interface EconomicScenarioInput {
  currency: string;
  contribution_margin_rate?: string | null;
  revenue?: string | null;
  ad_spend?: string | null;
  total_marketing_spend?: string | null;
  lead_to_customer_rate?: string | null;
  customer_contribution?: string | null;
  new_customers?: string | null;
  acquisition_cost?: string | null;
}

export interface EconomicScenarioResult {
  currency: string;
  break_even_roas: string | null;
  contribution_after_ads: string | null;
  lead_value: string | null;
  new_customer_cac: string | null;
  mer: string | null;
  missing_inputs: string[];
  assumptions: string[];
}

export function computeEconomicScenario(input: EconomicScenarioInput): EconomicScenarioResult {
  const missing: string[] = [];
  const assumptions: string[] = ['Scenario calculations are not measurements of causal lift; supplied inputs govern scope.'];

  let breakEvenRoas: string | null = null;
  if (input.contribution_margin_rate && decimalCompare(input.contribution_margin_rate, '0') > 0) {
    breakEvenRoas = safeRatio('1', input.contribution_margin_rate, 4).value;
  } else {
    missing.push('contribution_margin_rate (> 0)');
  }

  let contributionAfterAds: string | null = null;
  if (input.revenue && input.contribution_margin_rate && input.ad_spend) {
    const grossContribution = decimalMul(input.revenue, input.contribution_margin_rate, 6);
    contributionAfterAds = decimalSub(grossContribution, input.ad_spend);
  } else {
    missing.push('revenue / contribution_margin_rate / ad_spend for contribution_after_ads');
  }

  let leadValue: string | null = null;
  if (input.lead_to_customer_rate && input.customer_contribution) {
    leadValue = decimalMul(input.lead_to_customer_rate, input.customer_contribution, 4);
  } else {
    missing.push('lead_to_customer_rate / customer_contribution for lead_value');
  }

  let cac: string | null = null;
  if (input.acquisition_cost && input.new_customers) {
    cac = safeRatio(input.acquisition_cost, input.new_customers, 4).value;
  } else {
    missing.push('acquisition_cost / new_customers for new_customer_cac');
  }

  let mer: string | null = null;
  if (input.revenue && input.total_marketing_spend) {
    mer = safeRatio(input.revenue, input.total_marketing_spend, 4).value;
  } else {
    missing.push('revenue / total_marketing_spend for MER');
  }

  return {
    currency: input.currency,
    break_even_roas: breakEvenRoas,
    contribution_after_ads: contributionAfterAds,
    lead_value: leadValue,
    new_customer_cac: cac,
    mer,
    missing_inputs: missing,
    assumptions,
  };
}
