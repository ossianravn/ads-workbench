import { register, render } from 'pele/core';
import sankey from 'pele/diagrams/sankey';
import xychart from 'pele/diagrams/xychart';
import type { OverviewCampaign, OverviewFacts, Verdict } from './overviewFacts.ts';
import type { OverviewWords } from './overviewText.ts';

register(sankey, xychart);

export const CHART_FONT = '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif';

export interface OverviewChart {
  id: 'flow' | 'shares' | 'spend_by_day' | 'conversions_by_day';
  title: string;
  /** Mermaid text, so a host with its own diagram board can show the same chart. */
  mermaid: string;
  /** The same chart drawn for a wide page and for a phone, as markup. The page puts the legend above it. */
  wide: string;
  narrow: string;
  legend: string[];
}

/** Where a chart is shown. Only a board needs the legend inside the drawing. */
type Place = 'board' | 'wide' | 'phone';

/** The page sets these colours for light and dark. The fallbacks are for a diagram board that does not know them. */
const COLOR = {
  now: 'var(--series-1, #338ced)',
  good: 'var(--good, #0aac23)',
  critical: 'var(--critical, #dc3c3d)',
  quiet: 'var(--quiet, #8a8a8a)',
};

const VERDICT_COLOR: Record<Verdict, string> = { cheaper: COLOR.good, in_line: COLOR.now, dearer: COLOR.critical, too_early: COLOR.quiet, unclear: COLOR.quiet, alone: COLOR.quiet };

/** At most this many campaigns get their own band or bar; the rest share one. */
const NAMED = 8;
const WORTH_NAMING = 0.03;

export const escapeHtml = (v: unknown): string => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const oneLine = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
const shorten = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
/** Sankey rows are CSV, so a quote is written twice. */
const csv = (s: string): string => `"${s.replaceAll('"', '""')}"`;
/** An xychart label cannot hold a double quote at all. */
const label = (s: string): string => `"${s.replaceAll('"', '”')}"`;

/** A sankey joins nodes with equal names, and a campaign may be called "Brand" too. Invisible marks keep them apart. */
const apart = (name: string, n: number): string => name + '​'.repeat(n);

function frontmatter(config: Record<string, unknown>): string {
  // JSON is valid YAML, so names need no further escaping here.
  return `---\nconfig: ${JSON.stringify(config)}\n---\n`;
}

const draw = (id: string, source: string, fontSize = 14): string =>
  render(source, { fontFamily: CHART_FONT, fontSize, idPrefix: `${id}-`, responsive: true, links: false, images: false }).svg;

/** The renderer writes plain numbers. The page shows them the way the reader's language does. */
const numbers = (svg: string, show: (n: number) => string): string => svg.replace(/>(\d+(?:\.\d+)?)<\/text>/g, (_, n: string) => `>${escapeHtml(show(Number(n)))}</text>`);

/** A band thinner than its label runs through the words like a strike, so the page gives those labels a background. */
function markThinBands(svg: string): string {
  const nodes = [...svg.matchAll(/<rect class="pele-sankey-node" data-id="([^"]*)"[^>]* height="([\d.]+)"/g)];
  const thin = new Set(nodes.filter((m) => Number(m[2]) < 16).map((m) => m[1]));
  return svg.replace(/<g class="pele-label" data-id="([^"]*)">/g, (g, id: string) => (thin.has(id) ? g.replace('"pele-label"', '"pele-label thin"') : g));
}

/** The campaigns shown by name: the large ones, and any that stands out. */
export function namedCampaigns(facts: OverviewFacts, max = NAMED): Set<string> {
  const standsOut = (c: OverviewCampaign) => c.verdict === 'dearer' || c.verdict === 'cheaper';
  return new Set(
    facts.campaigns
      .filter((c) => standsOut(c) || c.cost >= facts.total.cost * WORTH_NAMING)
      .slice(0, max)
      .map((c) => c.id)
  );
}

function flowSource(facts: OverviewFacts, words: OverviewWords, place: Place): string {
  const { t } = words;
  const phone = place === 'phone';
  const named = namedCampaigns(facts, phone ? 5 : NAMED);
  const colors: Record<string, string> = {};
  const links = new Map<string, number>();
  const link = (from: string, to: string, cost: number) => {
    const key = `${csv(from)},${csv(to)}`;
    links.set(key, (links.get(key) ?? 0) + cost);
  };
  const groups = new Map<string, OverviewCampaign[]>();
  facts.campaigns.forEach((c) => {
    const key = named.has(c.id) ? c.id : `rest ${c.brand}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  });
  let n = 1;
  for (const campaigns of groups.values()) {
    const first = campaigns[0]!;
    const name = named.has(first.id) || campaigns.length === 1 ? shorten(oneLine(first.name), phone ? 28 : 36) : t.others(campaigns.length);
    const amount = words.money(campaigns.reduce((s, c) => s + c.cost, 0));
    const node = apart(phone ? name : `${name} · ${amount}`, n++);
    colors[node] = COLOR.quiet;
    const kind = first.brand ? t.brand : t.non_brand;
    colors[kind] = COLOR.quiet;
    for (const c of campaigns) {
      if (c.cost <= 0) continue;
      if (!phone) link(kind, node, c.cost);
      link(node, t.verdicts[c.verdict], c.cost);
      colors[t.verdicts[c.verdict]] = VERDICT_COLOR[c.verdict];
    }
  }
  const size = phone ? { width: 340, height: 420, nodePadding: 26 } : { width: 1040, height: 440, nodePadding: 20 };
  const config = { sankey: { showValues: false, linkColor: 'target', nodeWidth: 10, nodeColors: colors, ...size } };
  return `${frontmatter(config)}sankey\n\n${[...links].map(([key, cost]) => `${key},${cost.toFixed(2)}`).join('\n')}\n`;
}

interface ShareBar {
  name: string;
  spend: number;
  conversions: number;
}

/** Each campaign's percentage of the spend and of the conversions, small campaigns together. */
function shareBars(facts: OverviewFacts, words: OverviewWords): ShareBar[] {
  const named = namedCampaigns(facts);
  const bars = facts.campaigns.filter((c) => named.has(c.id)).map((c) => ({ name: oneLine(c.name), cost: c.cost, conversions: c.conversions }));
  const rest = facts.campaigns.filter((c) => !named.has(c.id));
  if (rest.length > 0) {
    bars.push({ name: words.t.others(rest.length), cost: rest.reduce((s, c) => s + c.cost, 0), conversions: rest.reduce((s, c) => s + c.conversions, 0) });
  }
  return bars.map((b) => ({ name: b.name, spend: (100 * b.cost) / facts.total.cost, conversions: (100 * b.conversions) / facts.total.conversions }));
}

/** A share under 1% keeps a decimal, so a campaign that spent a little does not read as 0. */
const points = (n: number): string => n.toFixed(n > 0 && n < 1 ? 1 : 0);
const series = (place: Place, name: string): string => (place === 'board' ? ` ${label(name)}` : '');

function sharesSource(bars: ShareBar[], words: OverviewWords, place: Place): string {
  const top = Math.ceil((Math.max(...bars.flatMap((b) => [b.spend, b.conversions]), 10) * 1.1) / 10) * 10;
  const config = { xyChart: { width: 900, height: 60 + bars.length * 52, chartOrientation: 'horizontal', showDataLabel: true, showDataLabelOutsideBar: true } };
  // The invisible mark keeps a campaign named "2026" from being taken for a figure.
  return `${frontmatter(config)}xychart horizontal\n  x-axis [${bars.map((b) => label(apart(shorten(b.name, 32), 1))).join(', ')}]\n  y-axis ${place === 'board' ? '"%" ' : ''}0 --> ${top}\n  bar${series(place, words.t.share_spend)} [${bars.map((b) => points(b.spend)).join(', ')}]\n  bar${series(place, words.t.share_conversions)} [${bars.map((b) => points(b.conversions)).join(', ')}]\n`;
}

/** On a phone the names need the full width, so each campaign's bars sit under its name. */
function shareList(bars: ShareBar[], words: OverviewWords): string {
  const top = Math.max(...bars.flatMap((b) => [b.spend, b.conversions]), 1);
  const bar = (value: number, n: number) => `<span class="bar"><i class="s${n}" style="width:${((78 * value) / top).toFixed(1)}%"></i>${escapeHtml(words.percent(value / 100))}</span>`;
  return `<ul class="shares">${bars.map((b) => `<li>${escapeHtml(b.name)}${bar(b.spend, 1)}${bar(b.conversions, 2)}</li>`).join('')}</ul>`;
}

function byDaySource(facts: OverviewFacts, words: OverviewWords, field: 'cost' | 'conversions', place: Place): string {
  const days = facts.daily ?? [];
  const now = days.map((d) => d[field]);
  const before = days[0]?.before ? days.map((d) => d.before![field]) : null;
  const top = Math.max(...now, ...(before ?? []), 1) * 1.08;
  const config = { xyChart: { width: place === 'phone' ? 340 : 500, height: 240 } };
  const values = (list: number[]) => list.map((v) => v.toFixed(field === 'cost' ? 0 : 1)).join(', ');
  return `${frontmatter(config)}xychart\n  x-axis [${days.map((d) => label(words.day(d.date))).join(', ')}]\n  y-axis 0 --> ${top.toFixed(1)}\n  bar${series(place, words.t.now)} [${values(now)}]\n${before ? `  line${series(place, words.t.earlier)} [${values(before)}]\n` : ''}`;
}

/** The overview's charts. One that has nothing to show is left out. */
export function overviewCharts(facts: OverviewFacts, words: OverviewWords): OverviewChart[] {
  const { t } = words;
  const charts: OverviewChart[] = [];
  const chart = (id: OverviewChart['id'], title: string, legend: string[], source: (place: Place) => string, finish: (svg: string) => string, narrow?: string) => {
    charts.push({ id, title, legend, mermaid: source('board'), wide: finish(draw(`${id}-wide`, source('wide'))), narrow: narrow ?? finish(draw(`${id}-narrow`, source('phone'), 12)) });
  };
  // One campaign is one band from end to end: the chart would say nothing the figures above it do not.
  if (facts.campaigns.length > 1 && facts.total.cost > 0) chart('flow', t.flow, [], (place) => flowSource(facts, words, place), markThinBands);
  // One campaign always has all of both, so there is nothing to compare.
  if (facts.campaigns.length > 1 && facts.total.conversions > 0 && facts.total.cost > 0) {
    const bars = shareBars(facts, words);
    chart('shares', t.shares, [t.share_spend, t.share_conversions], (place) => sharesSource(bars, words, place), (svg) => numbers(svg, (n) => words.percent(n / 100)), shareList(bars, words));
  }
  if (facts.daily && facts.daily.length > 1) {
    const legend = facts.daily[0]!.before ? [t.now, t.earlier] : [];
    const counts = (svg: string) => numbers(svg, words.count);
    chart('spend_by_day', t.spend, legend, (place) => byDaySource(facts, words, 'cost', place), counts);
    // A flat line at zero in both periods only repeats the 0 in the key figures.
    if (facts.daily.some((d) => d.conversions > 0 || (d.before?.conversions ?? 0) > 0)) {
      chart('conversions_by_day', t.conversions, legend, (place) => byDaySource(facts, words, 'conversions', place), counts);
    }
  }
  return charts;
}
