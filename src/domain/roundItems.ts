import type { Figures, RoundChange } from '../contracts/round.ts';
import { escapeHtml as esc } from './overviewCharts.ts';
import { namesBrand } from './overviewFacts.ts';
import type { OverviewWords } from './overviewText.ts';
import { tidy, type Rest, type RoundText } from './roundText.ts';
import type { WideKeyword } from './roundWide.ts';

const quoted = (texts: string[]): string[] => texts.map((t) => `“${t}”`);
/** "a", "b" og "c" */
const listed = (texts: string[], locale: string): string => new Intl.ListFormat(locale, { type: 'conjunction' }).format(texts);

/** An address as a reader would write it: without the protocol, and without what Google fills in or the tracking adds. */
export const plainAddress = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, '').replace(/[{?#].*$/, '').replace(/\/+$/, '');

/** A search the business profile calls unwanted has no reason of its own, only the words that settled it. */
export const reasonOf = (c: RoundChange, t: RoundText): string => c.reason.replace(/^"(.+)"$/, (_, unwanted: string) => t.unwanted(unwanted));
/** The same reason in the middle of a sentence. A name in capitals keeps them. */
const inSentence = (text: string): string => text.replace(/^\p{Lu}(?=\p{Ll}|\s)/u, (first) => first.toLowerCase()).replace(/\.$/, '');

/** So many conversions from people the ad is not meant for that the client has to look into them before a yes. */
const MANY_OUTSIDE = 3;

/** Google can split a conversion between several clicks. In a sentence the whole number says enough. */
const inWords = (n: number, words: OverviewWords): string => words.count(Math.max(1, Math.round(n)));

/** Numbers that follow on each other, as the reader would type them. */
export const range = (numbers: number[]): string => (numbers.length === 1 ? `${numbers[0]}` : `${numbers[0]}–${numbers.at(-1)}`);

/** What a suggestion to pause or narrow a keyword is called: the keyword has to be told from its twin in another match type. */
export function wideTitle(c: RoundChange, t: RoundText): string {
  const { match_type, becomes } = c.keyword!;
  return becomes ? t.from_to(c.text, t.match[match_type] ?? '', t.match[becomes]!) : t.pause(c.text, t.match[match_type] ?? '');
}

/** The problem, its price, what it can cost to act, and what is left: everything a yes or no to a wide keyword takes. */
export function wideFacts(c: RoundChange, seen: WideKeyword | undefined, onlyIfKept: number[], total: Figures, words: OverviewWords, t: RoundText): Array<[string, string]> {
  const { money, percent } = words;
  const { match_type, becomes, keeps, others } = c.keyword!;
  const { cost, conversions } = c.figures;
  // The rest is every other Search campaign, unless the account has some on its own brand and some not.
  const rest: Rest = others && Math.abs(others.cost + cost - total.cost) < 1 ? 'all' : namesBrand(c.places[0]!.campaign) ? 'brand' : 'other';
  const each = conversions > 1 ? cost / conversions : null;
  const othersEach = others && others.conversions > 1 ? others.cost / others.conversions : null;
  const price = each === null ? (conversions === 0 ? t.no_conversions : null) : othersEach === null ? t.one_costs(money(each)) : t.one_costs_against(money(each), rest, money(othersEach));
  const unfit = seen?.spend_on.does_not_fit ?? 0;
  const judged = unfit + (seen?.spend_on.fits ?? 0);
  const outside = seen?.conversions_outside ?? 0;
  const part = others && others.conversions > 0 ? conversions / (conversions + others.conversions) : 0;
  const list = (texts: string[]) => listed(quoted(texts), words.t.locale);
  const worst = c.searches.length > 0 ? list(c.searches.filter((s) => s !== c.text).slice(0, 4)) : null;
  return [
    [t.facts.why, c.reason ? [c.reason.startsWith('"') ? `${reasonOf(c, t)}.` : t.why_itself(c.text, inSentence(c.reason)), worst ? t.why_also(worst) : null].filter(Boolean).join(' ') : worst ? t.why_seen(worst) : t.why_broad],
    [t.facts.price, [t.cost(money(cost)), price].filter(Boolean).join(' ')],
    [t.facts.seen, judged < 1 ? t.seen.none : Math.round(unfit) > 0 ? t.seen.some_unfit(money(judged), money(cost), money(unfit), percent(unfit / judged)) : t.seen.all_fit(money(judged), money(cost))],
    ...(conversions > 0.5 ? [[t.facts.risk, [t.risk(inWords(conversions, words), Math.round(conversions) <= 1, part >= 0.1 ? percent(part) : null, rest), outside >= MANY_OUTSIDE ? t.risk_outside(inWords(outside, words), list(seen!.outside_examples)) : null].filter(Boolean).join(' ')] as [string, string]] : []),
    [t.facts.after, becomes === 'PHRASE' || keeps === 'PHRASE' ? t.after.phrase(c.text) : becomes === 'EXACT' ? t.after.exact(c.text) : keeps === 'EXACT' ? t.after.still_exact(c.text) : t.after.gone],
    [t.facts.no, onlyIfKept.length > 0 ? t.no_means(onlyIfKept.length, range(onlyIfKept)) : t.stays],
  ];
}

export const factList = (facts: Array<[string, string]>): string => `<dl class="facts">${facts.map(([name, text]) => `<dt>${esc(name)}</dt><dd>${esc(tidy(text))}</dd>`).join('')}</dl>`;

/** What becomes of the old ad, if there is one. */
export function adPlace(c: RoundChange, words: OverviewWords, t: RoundText): string | null {
  const old = c.ad!.replaces;
  if (!old) return null;
  return t.replaces(old.headlines.length > 0 ? `“${old.headlines.slice(0, 3).join(' – ')}”` : t.ad_called(old.ad_id), t.ad_why[old.why], words.money(old.figures.cost), words.count(old.figures.conversions), old.figures.conversions === 1);
}

/** What the client has to be able to stand behind before saying yes to an ad. */
export const adQuestion = (c: RoundChange, t: RoundText, locale: string): string => (c.ad!.unproven?.length ? t.no_proof(listed(quoted(c.ad!.unproven), locale)) : t.check_ad);

/** The ad as Google could show it, and the texts it takes turns with. */
export function adPreview(c: RoundChange, t: RoundText): string {
  const ad = c.ad!;
  const url = new URL(ad.final_url);
  const path = [ad.path_1, ad.path_2].filter(Boolean).join('/');
  const lines = (title: string, list: Array<{ text: string }>) => (list.length === 0 ? '' : `<div><h4 class="quiet">${esc(title)}</h4><ul class="lines">${list.map((l) => `<li>${esc(l.text)}</li>`).join('')}</ul></div>`);
  return `<div class="ad"><p class="url">${esc(`${url.host.replace(/^www\./, '')}${path ? `/${path}` : url.pathname === '/' ? '' : url.pathname}`)}</p><p class="title">${esc(ad.headlines.slice(0, 3).map((l) => l.text).join(' – '))}</p><p class="body">${esc(ad.descriptions.slice(0, 2).map((l) => l.text).join(' '))}</p></div>
<div class="pair">${lines(t.headlines, ad.headlines.slice(3))}${lines(t.descriptions, ad.descriptions.slice(2))}</div>
<p class="quiet">${esc(t.goes_to(plainAddress(ad.final_url)))}</p>`;
}
