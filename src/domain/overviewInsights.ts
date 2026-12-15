import type { OverviewCampaign, OverviewFacts } from './overviewFacts.ts';
import type { OverviewLanguage, OverviewWords } from './overviewText.ts';

export interface Mover {
  campaign: OverviewCampaign;
  cost_change: number;
  conversion_change: number;
}

/** The campaigns whose spend changed most. A change under 1% of the total is noise to a reader. */
export function movers(facts: OverviewFacts, max = 5): Mover[] {
  return facts.campaigns
    .filter((c) => c.before)
    .map((c) => ({ campaign: c, cost_change: c.cost - c.before!.cost, conversion_change: c.conversions - c.before!.conversions }))
    .filter((m) => Math.abs(m.cost_change) >= facts.total.cost * 0.01)
    .sort((a, b) => Math.abs(b.cost_change) - Math.abs(a.cost_change))
    .slice(0, max);
}

export const costPerConversion = (t: { cost: number; conversions: number } | null): number | null => (t && t.conversions >= 1 ? t.cost / t.conversions : null);

/** One action that stands for nearly every conversion: what the account really optimizes for. */
const DOMINANT = 0.8;

/** The page's headline and its few conclusions, worded from the computed figures alone. */
export function overviewInsights(facts: OverviewFacts, words: OverviewWords, language: OverviewLanguage): { headline: string; points: string[] } {
  const da = language === 'da';
  const { money, count, change, t } = words;
  const { total, before } = facts;
  const spend = change(total.cost, before?.cost);
  const conversions = change(total.conversions, before?.conversions);
  const headline =
    spend && conversions
      ? `${t.spend} ${spend}, ${t.conversions.toLocaleLowerCase(t.locale)} ${conversions}`
      : da
        ? `${money(total.cost)} gav ${count(total.conversions)} konverteringer`
        : `${money(total.cost)} brought ${count(total.conversions)} conversions`;

  const points: string[] = [];
  const costNow = costPerConversion(total);
  const costBefore = costPerConversion(before);
  if (costNow && costBefore) {
    points.push(da ? `En konvertering koster nu ${money(costNow)} mod ${money(costBefore)} i perioden før.` : `A conversion now costs ${money(costNow)}, against ${money(costBefore)} in the period before.`);
  }

  const top = facts.campaigns.length > 1 ? movers(facts, 1)[0] : undefined;
  if (top) {
    const name = top.campaign.name;
    const amount = money(Math.abs(top.cost_change));
    const diff = top.conversion_change;
    const more = top.cost_change > 0;
    if (Math.abs(diff) < 0.5) {
      points.push(da ? `${name} brugte ${amount} ${more ? 'mere' : 'mindre'} end før og gav lige så mange konverteringer.` : `${name} spent ${amount} ${more ? 'more' : 'less'} than before and brought as many conversions.`);
    } else {
      const n = count(Math.abs(diff));
      points.push(
        da
          ? `${name} brugte ${amount} ${more ? 'mere' : 'mindre'} end før og gav ${n} ${n === '1' ? 'konvertering' : 'konverteringer'} ${diff > 0 ? 'mere' : 'færre'}.`
          : `${name} spent ${amount} ${more ? 'more' : 'less'} than before and brought ${n} ${diff > 0 ? 'more' : 'fewer'} ${n === '1' ? 'conversion' : 'conversions'}.`
      );
    }
  }

  const dearer = facts.campaigns.filter((c) => c.verdict === 'dearer' && c.expected !== null).slice(0, 2);
  for (const c of dearer) {
    points.push(
      da
        ? `${c.name} gav ${count(c.conversions)} konverteringer, hvor samme forbrug i ${c.brand ? 'de øvrige brandkampagner' : 'de øvrige kampagner'} giver ${count(Math.round(c.expected!))}.`
        : `${c.name} brought ${count(c.conversions)} conversions, where the same spend in the other ${c.brand ? 'brand ' : ''}campaigns brings ${count(Math.round(c.expected!))}.`
    );
  }

  const main = facts.conversions?.[0];
  if (main && total.conversions >= 1 && main.counted / total.conversions >= DOMINANT && facts.conversions!.length > 1) {
    points.push(
      da
        ? `${count(Math.round(main.counted))} af ${count(Math.round(total.conversions))} konverteringer er én handling: ${main.name}.`
        : `${count(Math.round(main.counted))} of ${count(Math.round(total.conversions))} conversions are one action: ${main.name}.`
    );
  }

  const byBudget = facts.campaigns.filter((c) => c.limits.includes('BUDGET_CONSTRAINED'));
  if (byBudget.length > 0) {
    const names = byBudget.slice(0, 3).map((c) => c.name).join(', ');
    const rest = byBudget.length - 3;
    points.push(
      da
        ? `Budgettet holder ${names}${rest > 0 ? ` og ${rest} mere` : ''} tilbage.`
        : `Budget holds back ${names}${rest > 0 ? ` and ${rest} more` : ''}.`
    );
  }
  return { headline, points };
}
