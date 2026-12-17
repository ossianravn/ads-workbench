import type { DataMode, Window } from '../contracts/common.ts';
import type { Figures, RoundChange } from '../contracts/round.ts';
import { escapeHtml as esc } from './overviewCharts.ts';
import { section, table, type Column } from './overviewPage.ts';
import { OVERVIEW_CSS } from './overviewStyle.ts';
import type { OverviewWords } from './overviewText.ts';
import type { AnsweredChange, AnswerState, FollowUp } from './roundAnswers.ts';
import type { BidText } from './roundBidText.ts';
import type { ManualStep, RoundFile } from './roundExport.ts';
import { adPlace, adPreview, adQuestion, factList, range, reasonOf, wideFacts, wideTitle } from './roundItems.ts';
import type { Opportunity } from './roundPiles.ts';
import { sumFigures } from './roundSearches.ts';
import { ROUND_CSS } from './roundStyle.ts';
import { tidy, type RoundText } from './roundText.ts';
import type { WideKeyword } from './roundWide.ts';

/** Who a campaign is meant to reach, and the page that suggests it. */
export interface Audience {
  campaign: string;
  reaches: string | null;
  confirmed: boolean;
  leads_to: string | null;
}

export interface RoundPageInput {
  language: 'da' | 'en';
  account: string;
  source_mode: DataMode;
  window: Window;
  words: OverviewWords;
  text: RoundText;
  bid_text: BidText;
  /** A bid or the price of a click, which is told to the smallest coin. */
  price: (amount: number) => string;
  /** What the Search campaigns cost and brought. */
  total: Figures;
  /** How much of it went to searches the round has looked at. */
  seen: number;
  /** The campaigns whose searches the round would add as keywords or block. */
  audiences: Audience[];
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
/** So many campaigns are named before the rest are counted. */
const MOST_NAMED = 3;
/** The dots of the overview: green for a yes, blue for what is open. */
const MARKS: Record<AnswerState, string> = { accepted: 'cheaper', declined: '', open: 'in_line', waits: '', not_needed: '' };

const isBlock = (c: RoundChange): boolean => c.kind === 'block_exact' || c.kind === 'block_phrase';
const isAdd = (c: RoundChange): boolean => c.kind === 'add_exact' || c.kind === 'add_phrase';

/** The suggestions by the part of the page they are in, in the order they are numbered. */
const PARTS: Array<[keyof RoundText['sums'], (c: RoundChange) => boolean]> = [
  ['wide', (c) => c.kind === 'pause_keyword'],
  ['add', (c) => isAdd(c) && c.monthly_searches === undefined],
  ['block', (c) => isBlock(c) && !c.only_if_kept],
  ['missed', (c) => isAdd(c) && c.monthly_searches !== undefined],
  ['bids', (c) => c.bid !== undefined],
  ['ads', (c) => c.kind === 'new_ad'],
  ['texts', (c) => c.kind === 'swap_text'],
];
const inPart = (answered: AnsweredChange[], part: keyof RoundText['sums']): AnsweredChange[] => answered.filter((a) => PARTS.find(([name]) => name === part)![1](a.change));
const lead = (text: string): string => `<p class="lead">${esc(text)}</p>`;

/** Who the campaigns are for is asked about first while it is a guess, because every keyword and block stands on it. */
const isGuessed = ({ audiences, answered }: RoundPageInput): boolean =>
  audiences.some((c) => !c.confirmed) && answered.some((a) => a.change.purpose_open && (a.state === 'open' || a.state === 'waits'));

/** The parts of the page. Each says nothing when it has nothing to show. */
function parts(input: RoundPageInput) {
  const { words, text: t, answered } = input;
  const { money, count } = words;
  const showAnswers = input.delivery !== null;
  const named = (names: string[]): string[] => (names.length > MOST_NAMED + 1 ? [...names.slice(0, MOST_NAMED), t.and_more(names.length - MOST_NAMED)] : names);
  /** A keyword goes in an ad group, a block on campaigns. */
  const where = (c: RoundChange): string[] => (isBlock(c) || c.kind === 'swap_text' ? named(c.places.map((p) => p.campaign)) : [`${c.places[0]!.campaign} / ${c.places[0]!.ad_group}`]);
  const inGroup = (c: RoundChange): string => `<p class="quiet">${esc(t.in_group(c.places[0]!.campaign, c.places[0]!.ad_group))}</p>`;
  const onlyIfKept = (id: string): number[] => answered.filter((a) => a.change.only_if_kept === id).map((a) => a.number);
  const matchOf = (c: RoundChange): string => (c.bid ? t.match[c.bid.match_type] ?? '' : c.kind.endsWith('exact') ? t.match.EXACT! : c.kind.endsWith('phrase') ? t.match.PHRASE! : '');
  const small = (value: string, more = ''): string => (value ? `<span class="small${more}">${esc(value)}</span>` : '');
  const withMatch = (c: RoundChange): string => `${esc(c.text)}${matchOf(c) ? ` <span class="quiet">${esc(matchOf(c))}</span>` : ''}`;
  const nr = (a: AnsweredChange): string => `<span class="nr">${a.number}</span>`;
  const answer = (a: AnsweredChange): string => `<span class="verdict ${MARKS[a.state]}">${esc(t.states[a.state])}</span>${small(a.reason ?? '')}`;
  /** What the user has to settle before saying yes. A yes by number settles it. */
  const flag = (a: AnsweredChange, said: string): string => (a.change.ask_first && (a.state === 'open' || a.state === 'waits') ? `<span class="flag">${esc(said)}</span>` : '');
  const figures = (f: Figures): string[] => [esc(count(f.clicks)), esc(money(f.cost)), esc(count(f.conversions))];
  const FIGURES: Column[] = [{ head: t.clicks, number: true, hide: 'result' }, { head: t.spend, number: true }, { head: t.conversions, number: true }];

  /** A table of suggestions: number, what and where, its figures, and the answer once there is one. */
  const numbered = (heads: [what: string, place: string], list: AnsweredChange[], columns: Column[], cells: (c: RoundChange) => string[], under: (c: RoundChange, a: AnsweredChange) => string): string =>
    table(
      [{ head: t.number }, { head: heads[0] }, { head: heads[1], hide: 'wide-only' }, ...columns, ...(showAnswers ? [{ head: t.answer }] : [])],
      list.map((a) => [nr(a), `${under(a.change, a)}${small(where(a.change).join(', '), ' at-narrow')}`, where(a.change).map(esc).join('<br>'), ...cells(a.change), ...(showAnswers ? [answer(a)] : [])])
    );
  const searches = (heads: [string, string], list: AnsweredChange[]): string =>
    numbered(heads, list, FIGURES, (c) => figures(c.figures), (c, a) =>
      `${withMatch(c)}${small(reasonOf(c, t))}${c.searches.length > 0 ? small(`${t.covers(c.searches.length)} ${c.searches.slice(0, 5).join(', ')}${c.searches.length > 5 ? ' …' : ''}`) : ''}${flag(a, t.has_converted(count(c.figures.conversions), c.figures.conversions === 1))}`);

  const wideItem = (a: AnsweredChange): string => `<article class="item"><h3>${nr(a)} ${esc(wideTitle(a.change, t))}</h3>
${inGroup(a.change)}${showAnswers ? `<p>${answer(a)}</p>` : ''}
${factList(wideFacts(a.change, input.wide.find((w) => w.id === a.change.id), onlyIfKept(a.change.id), input.total, words, t))}</article>`;

  const adItem = (a: AnsweredChange): string => `<article class="item"><h3>${nr(a)} ${esc(t.angle(a.change.text))}</h3>
${inGroup(a.change)}<p>${esc(a.change.reason)}</p>${adPlace(a.change, words, t) ? `<p>${esc(tidy(adPlace(a.change, words, t)!))}</p>` : ''}${flag(a, adQuestion(a.change, t, words.t.locale))}${showAnswers ? `<p>${answer(a)}</p>` : ''}
${adPreview(a.change, t)}</article>`;

  /** How many of the earlier changes the account has, what the new keywords and ads have brought, and old ads nobody paused. */
  const followUps = (): string => {
    const all = input.follow_up;
    if (all.length === 0) return '';
    const known = all.filter((f) => f.live !== null);
    const said = [...(known.length > 0 ? [t.live_count(known.filter((f) => f.live).length, known.length)] : []), ...(known.length < all.length ? [t.not_looked_up(all.length - known.length)] : [])];
    const shown = all.filter((f) => f.since || f.old_ad_runs).sort((a, b) => Number(b.old_ad_runs ?? false) - Number(a.old_ad_runs ?? false) || (b.since?.cost ?? 0) - (a.since?.cost ?? 0)).slice(0, MOST_FOLLOWED);
    const rows = shown.map((f) => [`${withMatch(f.change)}${f.old_ad_runs ? `<span class="flag">${esc(t.old_ad_runs)}</span>` : ''}${small(where(f.change).join(', '), ' at-narrow')}`, esc(where(f.change).join(', ')), ...(f.since ? figures(f.since) : ['', '', ''])]);
    return section(t.since_last, `<p>${esc(said.join(' '))}</p>${rows.length > 0 ? table([{ head: t.new_in_account }, { head: t.place, hide: 'wide-only' }, ...FIGURES], rows) : ''}`);
  };

  const toDo = (): string => {
    const { files, by_hand } = input.delivery ?? { files: [], by_hand: [] };
    if (files.length === 0 && by_hand.length === 0) return '';
    const byHand = ({ kind, change: c }: ManualStep): string => {
      const old = c.ad?.replaces;
      const at = where(c).join(', ');
      if (kind === 'pause_ad') return t.pause_ad(`${old!.ad_id}${old!.headlines.length > 0 ? ` (“${old!.headlines.slice(0, 2).join(' – ')}”)` : ''}`, at);
      return kind === 'swap_text' ? t.swap(c.text, c.shared_text!.better, c.shared_text!.ads, at) : t.by_hand(c.text);
    };
    const imports = files.length === 0 ? '' : `<li>${esc(t.import)}<ul>${files.map((f) => `<li>${esc(f.file_name)} <span class="quiet">${esc(`${t.holds[f.holds]}, ${t.rows(f.rows)}`)}</span></li>`).join('')}</ul></li><li>${esc(t.post)}</li>`;
    return section(t.to_do, `<ol class="steps">${by_hand.map((s) => `<li>${esc(byHand(s))}</li>`).join('')}${imports}</ol>`);
  };

  const guessed = isGuessed(input);
  const audiences = (): string => {
    const groups = [...Map.groupBy(input.audiences, (c) => `${c.reaches ?? ''}\u0000${c.leads_to ?? ''}`).values()];
    const pages = guessed && input.audiences.some((c) => c.leads_to);
    const rows = groups.map((list) => [named(list.map((c) => c.campaign)).map((name) => `<span class="name">${esc(name)}</span>`).join(''), `${esc(list[0]!.reaches ?? t.no_audience)}${pages ? small(list[0]!.leads_to ?? '', ' at-narrow') : ''}`, ...(pages ? [`<span class="address">${esc(list[0]!.leads_to ?? '–')}</span>`] : [])]);
    return rows.length === 0 ? '' : section(guessed ? t.audiences_ask : t.audiences_known, `${lead(guessed ? t.audiences_ask_lead : t.audiences_known_lead)}${table([{ head: t.campaign }, { head: t.audience }, ...(pages ? [{ head: t.leads_to, hide: 'wide-only' as const }] : [])], rows)}`);
  };

  const ifKept = (): string[] =>
    [...Map.groupBy(answered.filter((a) => a.change.only_if_kept), (a) => a.change.only_if_kept!)].map(([id, group]) => {
      const keyword = answered.find((a) => a.change.id === id);
      const isOpen = group.some((a) => a.state === 'open');
      const kept = keyword ? { text: keyword.change.text, match_type: keyword.change.keyword!.match_type } : input.wide.find((w) => w.id === id);
      return section(t.if_kept(kept?.text ?? id, t.match[kept?.match_type ?? ''] ?? ''), `${lead(t.if_kept_lead(keyword?.state === 'open' ? keyword.number : null, group.length, range(group.map((a) => a.number))))}<details${isOpen ? ' open' : ''}><summary>${esc(t.show_searches(group.length))}</summary>${searches([t.search, t.campaign], group)}</details>`);
    });

  const missed = (): string => {
    const month = (n: number | null | undefined) => (n === null || n === undefined ? '–' : esc(count(n)));
    const list = inPart(answered, 'missed');
    const housed = list.length === 0 ? '' : numbered([t.keyword, t.place], list, [{ head: t.monthly, number: true }], (c) => [month(c.monthly_searches)], (c) => `${withMatch(c)}${small(c.reason)}`);
    const homeless = input.homeless.length === 0 ? '' : `<h3 class="group">${esc(t.no_ad_group)}</h3>${table([{ head: t.keyword }, { head: t.monthly, number: true }], input.homeless.slice(0, 20).map((o) => [esc(o.keyword), month(o.monthly_searches)]))}`;
    return housed || homeless ? section(t.missed, lead(t.missed_lead) + housed + homeless) : '';
  };

  /** The bids to change, each with the bid it has, the one it gets, and the figures that say why. */
  const bids = (): string => {
    const { bid_text: b, price } = input;
    const list = inPart(answered, 'bids');
    if (list.length === 0) return '';
    const why = ({ figures: f, bid }: RoundChange): string =>
      b.why[bid!.why]({ each: f.conversions > 0 ? money(f.cost / f.conversions) : '', target: money(bid!.target), cost: money(f.cost), click: bid!.cost_per_click === null || bid!.cost_per_click > bid!.from ? '' : price(bid!.cost_per_click), lost: words.percent(bid!.rank_lost ?? 0) });
    const columns: Column[] = [{ head: b.now, number: true }, { head: b.next, number: true }, { head: t.spend, number: true, hide: 'result' }, { head: t.conversions, number: true, hide: 'result' }];
    const table_ = numbered([t.keyword, t.place], list, columns, (c) => [esc(price(c.bid!.from)), `<strong>${esc(price(c.bid!.to))}</strong>`, esc(money(c.figures.cost)), esc(count(c.figures.conversions))], (c) => `${withMatch(c)}${small(tidy(why(c)))}`);
    return section(b.title, lead(b.lead([...new Set(list.map((a) => a.change.places[0]!.campaign))], list.some((a) => a.change.bid!.target_from === 'account'))) + table_);
  };

  /** Broad keywords that do well for now. Said out loud, so nobody wonders whether they were overlooked. */
  const leftAlone = (): string => {
    const list = input.wide.filter((w) => w.advice === 'wait').slice(0, 5);
    return list.length === 0 ? '' : `<p class="note">${esc(t.left_alone(new Intl.ListFormat(words.t.locale).format(list.map((w) => `“${w.text}” (${w.campaign})`)), list.length))}</p>`;
  };

  const whole = (part: 'wide' | 'add' | 'block' | 'ads' | 'texts', said: string | null, draw: (list: AnsweredChange[]) => string): string => {
    const list = inPart(answered, part);
    return list.length === 0 ? '' : section(t[part], `${said ? lead(said) : ''}${draw(list)}`);
  };
  const items = (draw: (a: AnsweredChange) => string) => (list: AnsweredChange[]) => `<div class="items">${list.map(draw).join('')}</div>`;
  return [
    toDo(),
    followUps(),
    ...(guessed ? [audiences()] : []),
    whole('wide', t.wide_lead, (list) => `<p class="lead">${esc(t.match_types)}</p>${items(wideItem)(list)}${leftAlone()}`),
    whole('add', t.add_lead, (list) => searches([t.keyword, t.place], list)),
    whole('block', t.block_lead(inPart(answered, 'wide').length > 0), (list) => searches([t.search, t.campaign], list)),
    missed(),
    bids(),
    whole('ads', t.ads_lead(inPart(answered, 'ads').some((a) => a.change.ad!.replaces)), items(adItem)),
    whole('texts', null, (list) => numbered([t.change, t.campaign], list, FIGURES, (c) => figures(c.figures), (c) => `${esc(t.text_to(c.text, c.shared_text!.better))}${small(t.in_ads(c.shared_text!.ads))}`)),
    ...ifKept(),
    ...(guessed ? [] : [audiences()]),
    input.gaps.length === 0 ? '' : section(t.unseen, `<ul class="gaps">${input.gaps.map((g) => `<li>${esc(tidy(g))}</li>`).join('')}</ul>`),
  ];
}

/** What is suggested, in a line per part with its numbers, so the reader knows the whole before the details. */
function summary(input: RoundPageInput): string {
  const { answered, words, text: t } = input;
  const lines = PARTS.flatMap(([part]) => {
    const list = inPart(answered, part);
    if (list.length === 0) return [];
    return [`<li><span class="nr">${range(list.map((a) => a.number))}</span> ${esc(t.sums[part](list.length, words.money(sumFigures(list.map((a) => a.change.figures)).cost)))}</li>`];
  });
  const waiting = [...Map.groupBy(answered.filter((a) => a.change.only_if_kept), (a) => a.change.only_if_kept!)].flatMap(([id, group]) => {
    const keyword = answered.find((a) => a.change.id === id);
    return keyword ? [`<li class="quiet"><span class="nr">${range(group.map((a) => a.number))}</span> ${esc(t.sum_if_kept(keyword.number, group.length))}</li>`] : [];
  });
  return lines.length === 0 ? '' : `<ul class="points sums">${[...(isGuessed(input) ? [`<li class="first">${esc(t.sum_audiences)}</li>`] : []), ...lines, ...waiting].join('')}</ul>`;
}

/** The round as one page to read and answer by number: no scripts, no network, readable on a phone and on paper. */
export function roundPage(input: RoundPageInput): string {
  const { words, text: t, answered, total } = input;
  const tile = (label: string, value: string) => `<div class="tile"><dt>${esc(label)}</dt><dd><span class="value">${esc(value)}</span></dd></div>`;
  const open = answered.filter((a) => a.state === 'open').length;
  const accepted = answered.filter((a) => a.state === 'accepted').length;
  const mode = input.source_mode === 'synthetic' ? words.t.example : '';
  return `<!DOCTYPE html>
<html lang="${input.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(`${input.account} · ${t.title}`)}</title>
<style>${OVERVIEW_CSS}${ROUND_CSS}</style>
</head>
<body>
<main>
<header>
<p class="eyebrow">${esc(input.account)}${mode ? ` <span class="mode">${esc(mode)}</span>` : ''}</p>
<h1>${esc(input.delivery ? t.answered(accepted, open) : t.headline(open))}</h1>
<p class="quiet">${esc(tidy(t.based_on(words.period(input.window), total.cost > 0 ? words.percent(Math.min(1, input.seen / total.cost)) : null)))}</p>
</header>
<dl class="tiles">${tile(t.search_spend, words.money(total.cost))}${tile(t.conversions, words.count(Math.round(total.conversions)))}${total.conversions > 1 ? tile(t.each, words.money(total.cost / total.conversions)) : ''}</dl>
${input.delivery ? '' : summary(input)}${open > 0 ? `\n<p class="how">${esc(t.how_to_answer(open))}</p>\n<p class="quiet">${esc(t.yes_means)}</p>` : ''}
${parts(input).filter(Boolean).join('\n')}
</main>
</body>
</html>
`;
}
