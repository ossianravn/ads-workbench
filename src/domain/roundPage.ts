import type { DataMode, Window } from '../contracts/common.ts';
import type { Figures, RoundChange } from '../contracts/round.ts';
import { escapeHtml as esc } from './overviewCharts.ts';
import { namesBrand } from './overviewFacts.ts';
import { section, table, type Column } from './overviewPage.ts';
import { OVERVIEW_CSS } from './overviewStyle.ts';
import type { OverviewWords } from './overviewText.ts';
import type { AnsweredChange, AnswerState, FollowUp } from './roundAnswers.ts';
import type { ManualStep, RoundFile } from './roundExport.ts';
import type { Opportunity } from './roundPiles.ts';
import { ROUND_CSS } from './roundStyle.ts';
import type { RoundText } from './roundText.ts';
import type { WideKeyword } from './roundWide.ts';

export interface RoundPageInput {
  language: 'da' | 'en';
  account: string;
  source_mode: DataMode;
  window: Window;
  words: OverviewWords;
  text: RoundText;
  spend: { total: number; fits: number; does_not_fit: number; not_judged: number };
  answered: AnsweredChange[];
  follow_up: FollowUp[];
  wide: WideKeyword[];
  homeless: Opportunity[];
  /** Null before the user has answered. */
  delivery: { files: RoundFile[]; by_hand: ManualStep[] } | null;
  gaps: string[];
}

/** The most new keywords and ads whose figures are shown. The sentence above them counts them all. */
const MOST_FOLLOWED = 15;
/** The dots of the overview: green for a yes, blue for what is open. */
const MARKS: Record<AnswerState, string> = { accepted: 'cheaper', declined: '', open: 'in_line', waits: '', not_needed: '' };

const isBlock = (c: RoundChange): boolean => c.kind === 'block_exact' || c.kind === 'block_phrase';
const isAdd = (c: RoundChange): boolean => c.kind === 'add_exact' || c.kind === 'add_phrase';

/** The parts of the page. Each says nothing when it has nothing to show. */
function parts(input: RoundPageInput) {
  const { words, text: t, answered } = input;
  const { money, count, percent } = words;
  const showAnswers = input.delivery !== null;
  const where = (c: RoundChange): string => (isBlock(c) || c.kind === 'swap_text' ? (c.places.length > 1 ? t.campaigns(c.places.length) : c.places[0]!.campaign) : `${c.places[0]!.campaign} / ${c.places[0]!.ad_group}`);
  const matchOf = (c: RoundChange): string => (c.kind.endsWith('exact') ? t.match.EXACT! : c.kind.endsWith('phrase') ? t.match.PHRASE! : c.kind === 'pause_keyword' ? (t.match[c.keyword!.match_type] ?? '') : '');
  const converted = (n: number): string => `${count(n)} ${t.conversions.toLocaleLowerCase(words.t.locale)}`;
  const small = (value: string, more = ''): string => (value ? `<span class="small${more}">${esc(value)}</span>` : '');
  const named = (c: RoundChange): string => `${esc(c.text)}${matchOf(c) ? ` <span class="quiet">${esc(matchOf(c))}</span>` : ''}`;
  const nr = (a: AnsweredChange): string => `<span class="nr">${a.number}</span>`;
  // A search the business profile calls unwanted has no reason of its own, only the words that settled it.
  const reason = (c: RoundChange): string => c.reason.replace(/^"(.+)"$/, (_, unwanted: string) => t.unwanted(unwanted));
  const answer = (a: AnsweredChange): string => `<span class="verdict ${MARKS[a.state]}">${esc(t.states[a.state])}</span>${small(a.reason ?? '')}`;
  /** What the user has to settle before saying yes. A yes by number settles it. */
  const flag = (a: AnsweredChange, said: string): string => (a.change.ask_first && (a.state === 'open' || a.state === 'waits') ? `<span class="flag">${esc(said)}</span>` : '');
  const figures = (f: Figures): string[] => [esc(count(f.clicks)), esc(money(f.cost)), esc(count(f.conversions))];
  const FIGURES: Column[] = [{ head: t.clicks, number: true, hide: 'result' }, { head: t.spend, number: true }, { head: t.conversions, number: true }];

  /** A table of suggestions: number, what and where, its figures, and the answer once there is one. */
  const numbered = (head: string, list: AnsweredChange[], columns: Column[], cells: (c: RoundChange) => string[], under: (c: RoundChange, a: AnsweredChange) => string): string =>
    table(
      [{ head: '' }, { head }, { head: t.where, hide: 'wide-only' }, ...columns, ...(showAnswers ? [{ head: t.answer }] : [])],
      list.map((a) => [nr(a), `${under(a.change, a)}${small(where(a.change), ' at-narrow')}`, esc(where(a.change)), ...cells(a.change), ...(showAnswers ? [answer(a)] : [])])
    );
  const searches = (head: string, list: AnsweredChange[]): string =>
    numbered(head, list, FIGURES, (c) => figures(c.figures), (c, a) =>
      `${named(c)}${small(reason(c))}${c.searches.length > 0 ? small(`${t.covers(c.searches.length)} ${c.searches.slice(0, 5).join(', ')}${c.searches.length > 5 ? ' …' : ''}`) : ''}${flag(a, t.has_converted)}`);

  const wideItem = (a: AnsweredChange): string => {
    const c = a.change;
    const spent = input.wide.find((w) => w.id === c.id)?.spend_on;
    const { match_type, becomes, keeps, others } = c.keyword!;
    const effects = [becomes ? t.from_to(t.match[match_type] ?? '', t.match[becomes]!) : t.pause, ...(keeps ? [t.keeps(t.match[keeps]!)] : [])];
    // A conversion or less says nothing about the price of one.
    const each = c.figures.conversions > 1 ? [t.each(money(c.figures.cost / c.figures.conversions), others && others.conversions > 1 ? money(others.cost / others.conversions) : null)] : [];
    const shares = spent ? (['fits', 'does_not_fit', 'not_judged', 'not_seen'] as const).filter((p) => Math.round(spent[p]) > 0) : [];
    return `<article class="item"><h3>${nr(a)} ${named(c)}</h3>
<p>${esc(effects.length > 1 ? `${effects.join('. ')}.` : effects[0])}</p>${showAnswers ? `<p>${answer(a)}</p>` : ''}
<p class="quiet">${esc(where(c))}</p>
<p>${esc([money(c.figures.cost), converted(c.figures.conversions), ...each].join(' · '))}</p>${others && others.conversions > 0 ? `<p class="quiet">${esc(t.share_of(percent(c.figures.cost / (c.figures.cost + others.cost)), percent(c.figures.conversions / (c.figures.conversions + others.conversions)), namesBrand(c.places[0]!.campaign)))}</p>` : ''}
${shares.length > 1 ? `<div class="split" aria-hidden="true">${shares.map((p) => `<i class="${p}" style="flex:${Math.round(spent![p])} 0 0"></i>`).join('')}</div>` : ''}${shares.length > 0 ? `<p class="legend">${shares.map((p) => `<span><i class="${p}"></i>${esc(`${t.spend_on[p]} ${money(spent![p])}`)}</span>`).join('')}</p>` : ''}
${c.searches.length > 0 ? `<p class="quiet">${esc(`${t.for_example} ${c.searches.map((s) => `“${s}”`).join(', ')}`)}</p>` : ''}</article>`;
  };

  const adItem = (a: AnsweredChange): string => {
    const c = a.change;
    const ad = c.ad!;
    const url = new URL(ad.final_url);
    const path = [ad.path_1, ad.path_2].filter(Boolean).join('/');
    const lines = (title: string, list: Array<{ text: string }>) => list.length === 0 ? '' : `<div><h4 class="quiet">${esc(title)}</h4><ul class="lines">${list.map((l) => `<li>${esc(l.text)}</li>`).join('')}</ul></div>`;
    const old = ad.replaces;
    const instead = old ? `${t.replaces} ${old.headlines.length > 0 ? `“${old.headlines.slice(0, 3).join(' – ')}”` : old.ad_id}. ${t.ad_why[old.why]}: ${money(old.figures.cost)}, ${converted(old.figures.conversions)}` : t.next_to;
    return `<article class="item"><h3>${nr(a)} ${esc(c.text)}</h3>
<p class="quiet">${esc(where(c))}</p><p>${esc(c.reason)}</p><p class="quiet">${esc(instead)}</p>${flag(a, t.no_proof)}${showAnswers ? `<p>${answer(a)}</p>` : ''}
<div class="ad"><p class="url">${esc(`${url.host.replace(/^www\./, '')}${path ? `/${path}` : url.pathname === '/' ? '' : url.pathname}`)}</p><p class="title">${esc(ad.headlines.slice(0, 3).map((l) => l.text).join(' – '))}</p><p class="body">${esc(ad.descriptions.slice(0, 2).map((l) => l.text).join(' '))}</p></div>
<div class="pair">${lines(t.headlines, ad.headlines.slice(3))}${lines(t.descriptions, ad.descriptions.slice(2))}</div></article>`;
  };

  /** How many of the earlier changes the account has, what the new keywords and ads have brought, and old ads nobody paused. */
  const followUps = (): string => {
    const all = input.follow_up;
    if (all.length === 0) return '';
    const known = all.filter((f) => f.live !== null);
    const said = [...(known.length > 0 ? [t.live_count(known.filter((f) => f.live).length, known.length)] : []), ...(known.length < all.length ? [t.not_looked_up(all.length - known.length)] : [])];
    const shown = all.filter((f) => f.since || f.old_ad_runs).sort((a, b) => Number(b.old_ad_runs ?? false) - Number(a.old_ad_runs ?? false) || (b.since?.cost ?? 0) - (a.since?.cost ?? 0)).slice(0, MOST_FOLLOWED);
    const rows = shown.map((f) => [`${named(f.change)}${f.old_ad_runs ? `<span class="flag">${esc(t.old_ad_runs)}</span>` : ''}${small(where(f.change), ' at-narrow')}`, esc(where(f.change)), ...(f.since ? figures(f.since) : ['', '', ''])]);
    return section(t.since_last, `<p>${esc(said.join(' '))}</p>${rows.length > 0 ? table([{ head: t.new_in_account }, { head: t.where, hide: 'wide-only' }, ...FIGURES], rows) : ''}`);
  };

  const toDo = (): string => {
    const { files, by_hand } = input.delivery ?? { files: [], by_hand: [] };
    if (files.length === 0 && by_hand.length === 0) return '';
    const byHand = ({ kind, change: c }: ManualStep): string => {
      const old = c.ad?.replaces;
      if (kind === 'pause_ad') return t.pause_ad(`${old!.ad_id}${old!.headlines.length > 0 ? ` (“${old!.headlines.slice(0, 2).join(' – ')}”)` : ''}`, where(c));
      return kind === 'swap_text' ? t.swap(c.text, c.shared_text!.better, c.shared_text!.ads, where(c)) : t.by_hand(c.text);
    };
    const imports = files.length === 0 ? '' : `<li>${esc(t.import)}<ul>${files.map((f) => `<li>${esc(f.file_name)} <span class="quiet">${esc(`${t.holds[f.holds]}, ${t.rows(f.rows)}`)}</span></li>`).join('')}</ul></li><li>${esc(t.post)}</li>`;
    return section(t.to_do, `<ol class="steps">${by_hand.map((s) => `<li>${esc(byHand(s))}</li>`).join('')}${imports}</ol>`);
  };

  const blocks = (): string => {
    const list = answered.filter((a) => isBlock(a.change));
    const always = list.filter((a) => !a.change.only_if_kept);
    const keywordOf = (id: string) => answered.find((a) => a.change.id === id)?.change.text ?? input.wide.find((w) => w.id === id)?.text ?? id;
    const ifKept = [...Map.groupBy(list.filter((a) => a.change.only_if_kept), (a) => a.change.only_if_kept!)].map(([id, group]) => `<details><summary>${esc(t.if_kept(keywordOf(id)))} <span class="quiet">${group.length}</span></summary>${searches(t.search, group)}</details>`);
    return list.length === 0 ? '' : section(t.block, `${always.length > 0 ? searches(t.search, always) : ''}${ifKept.join('')}`);
  };

  const missed = (): string => {
    const month = (n: number | null | undefined) => (n === null || n === undefined ? '–' : esc(count(n)));
    const list = answered.filter((a) => isAdd(a.change) && a.change.monthly_searches !== undefined);
    const housed = list.length === 0 ? '' : numbered(t.keyword, list, [{ head: t.monthly, number: true }], (c) => [month(c.monthly_searches)], (c) => `${named(c)}${small(c.reason)}`);
    const homeless = input.homeless.length === 0 ? '' : `<h3 class="group">${esc(t.no_ad_group)}</h3>${table([{ head: t.keyword }, { head: t.monthly, number: true }], input.homeless.slice(0, 20).map((o) => [esc(o.keyword), month(o.monthly_searches)]))}`;
    return housed || homeless ? section(t.missed, housed + homeless) : '';
  };

  const whole = (title: string, pick: (c: RoundChange) => boolean, draw: (list: AnsweredChange[]) => string): string => {
    const list = answered.filter((a) => pick(a.change));
    return list.length === 0 ? '' : section(title, draw(list));
  };
  const items = (draw: (a: AnsweredChange) => string) => (list: AnsweredChange[]) => `<div class="items">${list.map(draw).join('')}</div>`;
  // In the order the suggestions are numbered.
  return [
    toDo(),
    followUps(),
    whole(t.wide, (c) => c.kind === 'pause_keyword', items(wideItem)),
    whole(t.add, (c) => isAdd(c) && c.monthly_searches === undefined, (list) => searches(t.keyword, list)),
    blocks(),
    missed(),
    whole(t.ads, (c) => c.kind === 'new_ad', items(adItem)),
    whole(t.texts, (c) => c.kind === 'swap_text', (list) => numbered(t.change, list, FIGURES, (c) => figures(c.figures), (c) => `${esc(t.text_to(c.text, c.shared_text!.better))}${small(t.in_ads(c.shared_text!.ads))}`)),
    input.gaps.length === 0 ? '' : section(t.unseen, `<ul class="gaps">${input.gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>`),
  ];
}

/** The round as one page to read and answer by number: no scripts, no network, readable on a phone and on paper. */
export function roundPage(input: RoundPageInput): string {
  const { words, text: t, answered, spend } = input;
  const tile = (label: string, value: number, share: boolean) => `<div class="tile"><dt>${esc(label)}</dt><dd><span class="value">${esc(words.money(value))}</span>${share && spend.total > 0 ? `<span class="earlier">${esc(t.of_spend(words.percent(value / spend.total)))}</span>` : ''}</dd></div>`;
  const open = answered.filter((a) => a.state === 'open').length;
  const accepted = answered.filter((a) => a.state === 'accepted').length;
  const mode = input.source_mode === 'synthetic' ? words.t.example : '';
  return `<!DOCTYPE html>
<html lang="${input.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(`${input.account} · ${t.round}`)}</title>
<style>${OVERVIEW_CSS}${ROUND_CSS}</style>
</head>
<body>
<main>
<header>
<p class="eyebrow">${esc(input.account)}${mode ? ` <span class="mode">${esc(mode)}</span>` : ''}</p>
<h1>${esc(input.delivery ? t.answered(accepted, open) : t.headline(open))}</h1>
<p class="period">${esc(words.period(input.window))}</p>
</header>
<dl class="tiles">${tile(t.search_spend, spend.total, false)}${tile(t.spent_on_fits, spend.fits, true)}${tile(t.spent_on_unfit, spend.does_not_fit, true)}${Math.round(spend.not_judged) > 0 ? tile(t.spent_on_open, spend.not_judged, true) : ''}${tile(t.spent_outside, Math.max(0, spend.total - spend.fits - spend.does_not_fit - spend.not_judged), true)}</dl>
${parts(input).filter(Boolean).join('\n')}
</main>
</body>
</html>
`;
}
