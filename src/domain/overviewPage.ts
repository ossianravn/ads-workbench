import type { DataMode } from '../contracts/common.ts';
import { escapeHtml as esc, type OverviewChart } from './overviewCharts.ts';
import type { OverviewCampaign, OverviewFacts } from './overviewFacts.ts';
import { costPerConversion, movers } from './overviewInsights.ts';
import { OVERVIEW_CSS } from './overviewStyle.ts';
import type { OverviewLanguage, OverviewWords } from './overviewText.ts';

/** Which way is good. Spend and clicks are neither: more of them is a choice, not a result. */
type Good = 'up' | 'down' | null;

function delta(words: OverviewWords, now: number | null, before: number | null | undefined, good: Good): string {
  const text = now === null ? null : words.change(now, before);
  if (!text) return '';
  const up = now! > before!;
  const flat = text === words.t.unchanged;
  const tone = flat || !good ? '' : (good === 'up') === up ? ' good' : ' bad';
  return `<span class="delta${tone}">${flat ? '' : `<span aria-hidden="true">${up ? '▲' : '▼'}</span> `}${esc(text)}</span>`;
}

function keyFigures(facts: OverviewFacts, words: OverviewWords): string {
  const { t, money, count } = words;
  const { total, before } = facts;
  const each = costPerConversion(total);
  const eachBefore = costPerConversion(before);
  const tile = (label: string, value: string, change: string, earlier: string | null) =>
    `<div class="tile"><dt>${esc(label)}</dt><dd><span class="value">${esc(value)}</span>${change}${earlier === null ? '' : `<span class="earlier">${esc(`${t.against} ${earlier}`)}</span>`}</dd></div>`;
  return `<dl class="tiles">${[
    tile(t.spend, money(total.cost), delta(words, total.cost, before?.cost, null), before && money(before.cost)),
    tile(t.conversions, count(total.conversions), delta(words, total.conversions, before?.conversions, 'up'), before && count(before.conversions)),
    tile(t.cost_per_conversion, each === null ? '–' : money(each), delta(words, each, eachBefore, 'down'), eachBefore === null ? null : money(eachBefore)),
    tile(t.clicks, count(total.clicks), delta(words, total.clicks, before?.clicks, null), before && count(before.clicks)),
  ].join('')}</dl>`;
}

const verdictMark = (c: OverviewCampaign, words: OverviewWords): string => `<span class="verdict ${c.verdict}">${esc(words.t.verdicts[c.verdict])}</span>`;

const figure = (chart: OverviewChart): string =>
  `<div class="chart wide" role="img" aria-label="${esc(chart.title)}">${chart.wide}</div><div class="chart narrow" role="img" aria-label="${esc(chart.title)}">${chart.narrow}</div>`;

const legend = (names: string[]): string => (names.length < 2 ? '' : `<p class="legend">${names.map((n, i) => `<span><i class="s${i + 1}"></i>${esc(n)}</span>`).join('')}</p>`);

export const section = (title: string, body: string, note = ''): string => `<section><h2>${esc(title)}</h2>${body}${note ? `<p class="note">${esc(note)}</p>` : ''}</section>`;

export interface Column {
  head: string;
  number?: boolean;
  /** Hidden when there is no room for every column: 'wide' from a small window down, 'result' on a phone. */
  hide?: 'wide-only' | 'result';
}

export function table(columns: Column[], rows: string[][]): string {
  const cls = (c: Column) => [c.number && 'number', c.hide].filter(Boolean).join(' ');
  const cell = (tag: 'th' | 'td', c: Column, html: string) => `<${tag}${cls(c) ? ` class="${cls(c)}"` : ''}${tag === 'th' ? ' scope="col"' : ''}>${html}</${tag}>`;
  return `<table><thead><tr>${columns.map((c) => cell('th', c, esc(c.head))).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((html, i) => cell('td', columns[i]!, html)).join('')}</tr>`).join('')}</tbody></table>`;
}

const signed = (text: string, value: number): string => esc(`${value > 0 ? '+' : value < 0 ? '−' : ''}${text}`);

function moversTable(facts: OverviewFacts, words: OverviewWords): string {
  const list = movers(facts);
  if (list.length === 0 || facts.campaigns.length < 2) return '';
  const { t, money, count } = words;
  return section(
    t.movers,
    table(
      [{ head: t.campaign }, { head: t.spend, number: true }, { head: t.conversions, number: true }],
      list.map((m) => [esc(m.campaign.name), signed(money(Math.abs(m.cost_change)), m.cost_change), signed(count(Math.abs(m.conversion_change)), Math.abs(m.conversion_change) < 0.05 ? 0 : m.conversion_change)])
    )
  );
}

function conversionsTable(facts: OverviewFacts, words: OverviewWords): string {
  if (!facts.conversions || facts.conversions.length === 0) return '';
  const { t, count } = words;
  const counted = facts.conversions.filter((c) => c.counted > 0);
  const measured = facts.conversions.filter((c) => c.counted <= 0).slice(0, 6);
  const block = (title: string, rows: string[][]) => (rows.length === 0 ? '' : `<div>${table([{ head: title }, { head: '', number: true }], rows)}</div>`);
  return section(
    t.counted,
    `<div class="pair">${block(t.counts, counted.map((c) => [esc(c.name), esc(count(c.counted))]))}${block(t.not_counted, measured.map((c) => [esc(c.name), esc(count(c.all))]))}</div>`
  );
}

function changesList(facts: OverviewFacts, words: OverviewWords): string {
  if (!facts.changes) return '';
  const { t, day } = words;
  if (facts.changes.length === 0) return section(t.changes, `<p class="quiet">${esc(t.no_changes)}</p>`);
  const shown = facts.changes.slice(0, 12);
  const rest = facts.changes.slice(shown.length);
  const rows = shown.map((c) => {
    const kind = t.kinds[c.kind] ?? c.kind.replaceAll('_', ' ');
    return [esc(day(c.date)), `${esc(kind.charAt(0).toLocaleUpperCase(t.locale) + kind.slice(1))} <span class="quiet">${esc(t.changed(c.count, c.campaigns))}</span>`, esc(t.clients[c.client] ?? c.client.toLowerCase().replaceAll('_', ' '))];
  });
  // The list is newest first, so what it leaves out is the oldest; say how much, and how far back it goes.
  const more = rest.length === 0 ? '' : `<p class="quiet">${esc(t.more_changes(rest.reduce((n, c) => n + c.count, 0), day(rest.at(-1)!.date)))}</p>`;
  return section(t.changes, `<table class="log"><tbody>${rows.map((r) => `<tr>${r.map((html) => `<td>${html}</td>`).join('')}</tr>`).join('')}</tbody></table>${more}`);
}

function campaignTable(facts: OverviewFacts, words: OverviewWords): string {
  const { t, money, count, percent, channel } = words;
  const share = (v: number | null) => (v === null ? '–' : percent(v));
  return section(
    t.all_campaigns,
    table(
      [
        { head: t.campaign }, { head: t.type, hide: 'wide-only' }, { head: t.spend, number: true }, { head: t.conversions, number: true },
        { head: t.expected, number: true, hide: 'wide-only' }, { head: t.cost_per_conversion, number: true, hide: 'wide-only' },
        { head: t.lost_budget, number: true, hide: 'wide-only' }, { head: t.lost_rank, number: true, hide: 'wide-only' }, { head: t.result, hide: 'result' },
      ],
      facts.campaigns.map((c) => {
        const each = costPerConversion(c);
        return [
          `${esc(c.name)}<div class="under">${verdictMark(c, words)}</div>`, esc(channel(c.channel)), esc(money(c.cost)), esc(count(c.conversions)),
          c.expected === null ? '–' : esc(count(c.expected)), each === null ? '–' : esc(money(each)),
          esc(share(c.lost_to_budget)), esc(share(c.lost_to_rank)), verdictMark(c, words),
        ];
      })
    ),
    // With no campaign to compare with, the Expected column is all dashes and needs no explaining.
    facts.campaigns.every((c) => c.verdict === 'alone') ? '' : facts.campaigns.some((c) => c.verdict === 'unclear') ? `${t.verdict_basis} ${t.unclear_basis}` : t.verdict_basis
  );
}

/** One self-contained page: no scripts, no network, readable on a phone, in light and dark, and on paper. */
export function overviewPage(params: {
  facts: OverviewFacts;
  charts: OverviewChart[];
  words: OverviewWords;
  language: OverviewLanguage;
  account: string;
  headline: string;
  points: string[];
  source_mode: DataMode;
}): string {
  const { facts, words } = params;
  const { t } = words;
  const chart = (id: OverviewChart['id']) => params.charts.find((c) => c.id === id);
  const flow = chart('flow');
  const shares = chart('shares');
  const days = [chart('spend_by_day'), chart('conversions_by_day')].filter((c) => c !== undefined);
  const mode = params.source_mode === 'synthetic' ? t.example : params.source_mode === 'imported' ? t.imported : '';
  return `<!DOCTYPE html>
<html lang="${params.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(`${params.account} · ${t.overview}`)}</title>
<style>${OVERVIEW_CSS}</style>
</head>
<body>
<main>
<header>
<p class="eyebrow">${esc(params.account)}${mode ? ` <span class="mode">${esc(mode)}</span>` : ''}</p>
<h1>${esc(params.headline)}</h1>
<p class="period">${esc(words.period(facts.window))} <span class="quiet">${esc(`${t.against} ${words.period(facts.window_before)}`)}</span></p>
</header>
${keyFigures(facts, words)}
${params.points.length > 0 ? `<ul class="points">${params.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
${flow ? section(t.flow, figure(flow)) : ''}
${moversTable(facts, words)}
${shares ? section(t.shares, legend(shares.legend) + figure(shares)) : ''}
${days.length > 0 ? section(t.by_day, `<div class="days">${legend(days[0]!.legend)}<div class="pair">${days.map((c) => `<div><h3>${esc(c.title)}</h3>${figure(c)}</div>`).join('')}</div></div>`, chart('conversions_by_day') ? t.late : '') : ''}
${conversionsTable(facts, words)}
${changesList(facts, words)}
${campaignTable(facts, words)}
</main>
</body>
</html>
`;
}
