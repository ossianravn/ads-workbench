import type { RoundChange } from '../contracts/round.ts';
import { BID_STEP } from './roundBids.ts';

type Why = NonNullable<RoundChange['bid']>['why'];
/** The figures a reason is told with, each already written as the reader sees it. */
export interface BidFigures {
  each: string;
  target: string;
  cost: string;
  /** What a click cost, when the new bid is a step under that. Empty when the step is taken from the bid itself. */
  click: string;
  lost: string;
}

const STEP = `${Math.round(BID_STEP * 100)} %`;
const lowerDa = (f: BidFigures) => (f.click ? `Et klik kostede ${f.click}, og det nye bud ligger ${STEP} under.` : `Det nye bud ligger ${STEP} under buddet i dag.`);
const lowerEn = (f: BidFigures) => (f.click ? `A click cost ${f.click}, and the new bid is ${STEP} below that.` : `The new bid is ${STEP} below the bid today.`);

/** The same reader as the rest of the page: they know what a bid is, and were not there when the figures were read. */
const DA = {
  title: 'Bud',
  lead: (campaigns: string[], fromAccount: boolean) =>
    `${new Intl.ListFormat('da').format(campaigns)} kører med manuelle bud, hvor I selv sætter buddet: det højeste, I betaler for et klik på søgeordet. Hvert søgeord holdes op mod målet: det, en konvertering må koste. Et bud hæves højst ${STEP} ad gangen og sænkes til ${STEP} under det, et klik koster i dag. Et søgeord med nyt bud får fire uger, før vi ser på det igen.${fromAccount ? ' Hvor I ikke har sagt, hvad en konvertering må koste, er målet det, den kostede på søgeannoncerne i perioden.' : ''}`,
  now: 'Bud i dag',
  next: 'Nyt bud',
  why: {
    cheap: (f: BidFigures) => `En konvertering kostede ${f.each}, og målet er ${f.target}. Annoncen gik glip af ${f.lost} af visningerne på grund af annoncerangeringen, så et højere bud kan give flere til den pris.`,
    unseen: (f: BidFigures) => `Annoncen gik glip af ${f.lost} af visningerne på grund af annoncerangeringen, så søgeordet har fået for få klik til at blive bedømt. Det nye bud holder sig under, hvad et klik må koste med målet på ${f.target}.`,
    dear: (f: BidFigures) => `En konvertering kostede ${f.each}, og målet er ${f.target}. ${lowerDa(f)}`,
    none: (f: BidFigures) => `Søgeordet kostede ${f.cost} og gav ingen konvertering. Målet er ${f.target} pr. konvertering. ${lowerDa(f)}`,
  } as Record<Why, (f: BidFigures) => string>,
};

const EN: typeof DA = {
  title: 'Bids',
  lead: (campaigns, fromAccount) =>
    `${new Intl.ListFormat('en').format(campaigns)} ${campaigns.length === 1 ? 'runs' : 'run'} on manual bids, where you set the bid yourself: the most you pay for a click on the keyword. Each keyword is held against the target: what a conversion may cost. A bid is raised by at most ${STEP} at a time, and lowered to ${STEP} under what a click costs today. A keyword with a new bid gets four weeks before we look at it again.${fromAccount ? ' Where you have not said what a conversion may cost, the target is what one cost on the search ads in the period.' : ''}`,
  now: 'Bid today',
  next: 'New bid',
  why: {
    cheap: (f) => `A conversion cost ${f.each}, and the target is ${f.target}. The ad missed ${f.lost} of its impressions because of ad rank, so a higher bid can bring more at that price.`,
    unseen: (f) => `The ad missed ${f.lost} of its impressions because of ad rank, so the keyword has had too few clicks to be judged. The new bid stays under what a click may cost with the target of ${f.target}.`,
    dear: (f) => `A conversion cost ${f.each}, and the target is ${f.target}. ${lowerEn(f)}`,
    none: (f) => `The keyword cost ${f.cost} and brought no conversion. The target is ${f.target} per conversion. ${lowerEn(f)}`,
  },
};

export type BidText = typeof DA;
export const bidText = (language: 'da' | 'en'): BidText => (language === 'da' ? DA : EN);
