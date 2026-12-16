import type { Window } from '../contracts/common.ts';
import type { Verdict } from './overviewFacts.ts';

export type OverviewLanguage = 'da' | 'en';

const DA = {
  locale: 'da-DK',
  overview: 'Google Ads-overblik',
  against: 'mod',
  example: 'Eksempeldata',
  imported: 'Importerede data',
  spend: 'Forbrug',
  conversions: 'Konverteringer',
  cost_per_conversion: 'Pris pr. konvertering',
  clicks: 'Klik',
  unchanged: 'uændret',
  flow: 'Hvor pengene går hen, og hvad de giver',
  movers: 'Hvad der har flyttet sig',
  shares: 'Andel af forbrug og konverteringer',
  share_spend: 'Andel af forbrug',
  share_conversions: 'Andel af konverteringer',
  by_day: 'Dag for dag',
  now: 'Denne periode',
  earlier: 'Perioden før',
  counted: 'Hvad der tæller som en konvertering',
  counts: 'Tæller med',
  not_counted: 'Måles, men tæller ikke med',
  changes: 'Ændringer i kontoen',
  no_changes: 'Ingen registrerede ændringer i perioden',
  all_campaigns: 'Alle kampagner',
  campaign: 'Kampagne',
  type: 'Type',
  result: 'Resultat',
  expected: 'Forventet',
  lost_budget: 'Tabt på budget',
  lost_rank: 'Tabt på placering',
  brand: 'Brand',
  non_brand: 'Ikke-brand',
  others: (n: number) => `${n} mindre kampagner`,
  verdicts: { cheaper: 'Billigere end ventet', in_line: 'Som ventet', dearer: 'Dyrere end ventet', too_early: 'For tidligt at sige', unclear: 'Intet klart svar', alone: 'Intet at sammenligne med' } as Record<Verdict, string>,
  verdict_basis: 'Forventet er det antal konverteringer, samme forbrug giver i kontoens øvrige kampagner af samme slags: brand mod brand, resten mod resten.',
  unclear_basis: '”Intet klart svar” betyder, at en enkelt af de øvrige kampagner afgør sammenligningen.',
  late: 'De seneste dages konverteringer kan stadig stige, fordi nogle først registreres flere dage efter klikket.',
  clients: { GOOGLE_ADS_SCRIPTS: 'Script', GOOGLE_ADS_WEB_CLIENT: 'Google Ads', GOOGLE_ADS_AUTOMATED_RULE: 'Automatisk regel', GOOGLE_ADS_API: 'API', GOOGLE_ADS_EDITOR: 'Google Ads Editor', GOOGLE_ADS_RECOMMENDATIONS: 'Anbefaling', GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION: 'Automatisk anbefaling', GOOGLE_ADS_MOBILE_APP: 'Mobilapp' } as Record<string, string>,
  kinds: { budget: 'budget', bidding: 'budgivning', 'conversion setting': 'konverteringsindstilling', 'campaign status, network or location setting': 'status, netværk eller geografi', campaign: 'kampagne', ad_group: 'annoncegruppe', ad_group_ad: 'annonce', ad_group_criterion: 'søgeord', ad: 'annonce', asset: 'aktiv', campaign_asset: 'aktiv' } as Record<string, string>,
  // Assets and other account-wide changes belong to no campaign.
  changed: (n: number, campaigns: number) => `${n === 1 ? '1 ændring' : `${n} ændringer`}${campaigns === 0 ? '' : ` i ${campaigns === 1 ? '1 kampagne' : `${campaigns} kampagner`}`}`,
  more_changes: (n: number, from: string) => `${n === 1 ? '1 ændring mere' : `${n} ændringer mere`}, tilbage til ${from}`,
};

const EN: typeof DA = {
  locale: 'en-GB',
  overview: 'Google Ads overview',
  against: 'against',
  example: 'Example data',
  imported: 'Imported data',
  spend: 'Spend',
  conversions: 'Conversions',
  cost_per_conversion: 'Cost per conversion',
  clicks: 'Clicks',
  unchanged: 'unchanged',
  flow: 'Where the money goes, and what it brings',
  movers: 'What moved',
  shares: 'Share of spend and conversions',
  share_spend: 'Share of spend',
  share_conversions: 'Share of conversions',
  by_day: 'Day by day',
  now: 'This period',
  earlier: 'Period before',
  counted: 'What counts as a conversion',
  counts: 'Counted',
  not_counted: 'Measured, not counted',
  changes: 'Changes in the account',
  no_changes: 'No recorded changes in the period',
  all_campaigns: 'All campaigns',
  campaign: 'Campaign',
  type: 'Type',
  result: 'Result',
  expected: 'Expected',
  lost_budget: 'Lost to budget',
  lost_rank: 'Lost to rank',
  brand: 'Brand',
  non_brand: 'Non-brand',
  others: (n) => `${n} smaller campaigns`,
  verdicts: { cheaper: 'Cheaper than expected', in_line: 'As expected', dearer: 'Dearer than expected', too_early: 'Too early to tell', unclear: 'No clear answer', alone: 'Nothing to compare with' },
  verdict_basis: 'Expected is the number of conversions the same spend brings in the account\'s other campaigns of the same kind: brand against brand, the rest against the rest.',
  unclear_basis: '“No clear answer” means that a single one of the other campaigns decides the comparison.',
  late: 'Conversions for the last days can still rise, because some are recorded days after the click.',
  clients: { ...DA.clients, GOOGLE_ADS_AUTOMATED_RULE: 'Automated rule', GOOGLE_ADS_RECOMMENDATIONS: 'Recommendation', GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION: 'Automatic recommendation', GOOGLE_ADS_MOBILE_APP: 'Mobile app' },
  kinds: { budget: 'budget', bidding: 'bidding', 'conversion setting': 'conversion setting', 'campaign status, network or location setting': 'status, network or location', campaign: 'campaign', ad_group: 'ad group', ad_group_ad: 'ad', ad_group_criterion: 'keyword', ad: 'ad', asset: 'asset', campaign_asset: 'asset' },
  changed: (n, campaigns) => `${n === 1 ? '1 change' : `${n} changes`}${campaigns === 0 ? '' : ` in ${campaigns === 1 ? '1 campaign' : `${campaigns} campaigns`}`}`,
  more_changes: (n, from) => `${n === 1 ? '1 more change' : `${n} more changes`}, back to ${from}`,
};

const CHANNELS: Record<string, string> = {
  SEARCH: 'Search', PERFORMANCE_MAX: 'Performance Max', DEMAND_GEN: 'Demand Gen', DISPLAY: 'Display', SHOPPING: 'Shopping', VIDEO: 'Video', MULTI_CHANNEL: 'App', LOCAL: 'Local', SMART: 'Smart', HOTEL: 'Hotel', TRAVEL: 'Travel',
};

export interface OverviewWords {
  t: typeof DA;
  money: (amount: number) => string;
  count: (n: number) => string;
  percent: (ratio: number) => string;
  /** The change from before to now: "+12 %", or null when there is nothing to compare with. */
  change: (now: number, before: number | null | undefined) => string | null;
  day: (date: string) => string;
  period: (window: Window) => string;
  channel: (type: string) => string;
}

export function overviewWords(language: OverviewLanguage, currency: string): OverviewWords {
  const t = language === 'da' ? DA : EN;
  const whole = new Intl.NumberFormat(t.locale, { maximumFractionDigits: 0 });
  const one = new Intl.NumberFormat(t.locale, { maximumFractionDigits: 1 });
  const currencyFormat = new Intl.NumberFormat(t.locale, { style: 'currency', currency, maximumFractionDigits: 0 });
  const percent = new Intl.NumberFormat(t.locale, { style: 'percent', maximumFractionDigits: 0 });
  const small = new Intl.NumberFormat(t.locale, { style: 'percent', maximumFractionDigits: 1 });
  const signed = new Intl.NumberFormat(t.locale, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' });
  const at = (date: string) => new Date(`${date}T00:00:00Z`);
  const dayMonth = new Intl.DateTimeFormat(t.locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const full = new Intl.DateTimeFormat(t.locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return {
    t,
    money: (amount) => currencyFormat.format(amount),
    // Google splits a conversion between campaigns, so small counts keep a decimal.
    count: (n) => (Math.abs(n) < 100 && !Number.isInteger(n) ? one : whole).format(n),
    // Under 1% a decimal shows that it is not nothing.
    percent: (ratio) => (ratio > 0 && ratio < 0.01 ? small : percent).format(ratio),
    change: (now, before) => (before ? (Math.round((now / before - 1) * 100) === 0 ? t.unchanged : signed.format(now / before - 1).replace('-', '−')) : null),
    day: (date) => dayMonth.format(at(date)),
    period: (w) => `${dayMonth.format(at(w.start))} – ${full.format(at(w.end))}`,
    channel: (type) => CHANNELS[type] ?? type.toLowerCase().replaceAll('_', ' '),
  };
}
