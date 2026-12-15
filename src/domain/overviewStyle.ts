import { CHART_FONT } from './overviewCharts.ts';

/** Colours carry meaning only: blue is this period and "as expected", green and red are outcomes, the rest is neutral. */
const LIGHT = '--bg:#ffffff;--fg:#1a1a1a;--muted:#676767;--hairline:#e4e4e4;--quiet:#b4b4b4;--series-1:#257de0;--series-2:#f47230;--good:#008a17;--critical:#dc3c3d;--good-text:#0b6b1b;--critical-text:#b3261e';
const DARK = '--bg:#191919;--fg:#f2f2f2;--muted:#a3a3a3;--hairline:#333333;--quiet:#6e6e6e;--series-1:#338ced;--series-2:#e76624;--good:#0aac23;--critical:#eb6263;--good-text:#4fce62;--critical-text:#ff8a87';

export const OVERVIEW_CSS = `
:root{color-scheme:light dark;${LIGHT}}
@media (prefers-color-scheme:dark){:root{${DARK}}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 ${CHART_FONT};-webkit-text-size-adjust:100%}
main{max-width:68rem;margin:0 auto;padding:3.5rem 1.5rem 5rem}
h1{margin:.25rem 0 .5rem;font-size:clamp(1.75rem,1.2rem + 2.4vw,2.75rem);line-height:1.12;letter-spacing:-.02em;font-weight:650;text-wrap:balance}
h2{margin:0 0 1rem;font-size:1.25rem;line-height:1.3;letter-spacing:-.01em;font-weight:650}
h3{margin:0 0 .5rem;font-size:.9375rem;font-weight:600}
p{margin:0}
section{margin-top:3.5rem}
.eyebrow{display:flex;flex-wrap:wrap;align-items:center;gap:.25rem .75rem;font-weight:600}
.under{display:none;color:var(--muted);font-size:.8125rem}
.mode{padding:.125rem .5rem;border:1px solid var(--hairline);border-radius:99px;color:var(--muted);font-size:.8125rem;font-weight:500}
.quiet,.note,.earlier{color:var(--muted)}
.note{margin-top:1rem;max-width:68ch;font-size:.875rem}
.tiles{display:flex;flex-wrap:wrap;gap:1.5rem 3.5rem;margin:2.5rem 0 0}
.tile dt{color:var(--muted);font-size:.875rem}
.tile dd{margin:0;display:grid;grid-template-columns:auto auto;justify-content:start;align-items:baseline;column-gap:.625rem}
.value{font-size:1.75rem;line-height:1.3;letter-spacing:-.015em;font-weight:600}
.delta{font-size:.9375rem;font-weight:600;white-space:nowrap}
.delta span{font-size:.75em}
.good{color:var(--good-text)}
.bad{color:var(--critical-text)}
.earlier{grid-column:1/-1;font-size:.875rem}
.points{margin:2.5rem 0 0;padding:0;list-style:none;max-width:68ch}
.points li{padding:.625rem 0;border-top:1px solid var(--hairline)}
.points li:last-child{border-bottom:1px solid var(--hairline)}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr));gap:2rem 3rem;align-items:start}
.chart svg{display:block;max-width:100%;height:auto}
.narrow{display:none}
.legend{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;margin-bottom:.75rem;color:var(--muted);font-size:.875rem}
.legend i{display:inline-block;width:.625rem;height:.625rem;margin-right:.5rem;border-radius:2px}
.s1{background:var(--series-1)}
.s2{background:var(--series-2)}
.days{--series-2:var(--muted)}
.shares{margin:0;padding:0;list-style:none;font-size:.9375rem}
.shares li{padding:.5rem 0}
.bar{display:flex;align-items:center;gap:.5rem;margin-top:.25rem;color:var(--muted);font-size:.8125rem;font-variant-numeric:tabular-nums}
.bar i{display:block;height:.625rem;min-width:2px;border-radius:0 3px 3px 0}
table{border-collapse:collapse;font-size:.9375rem;font-variant-numeric:tabular-nums}
th,td{padding:.5rem 0 .5rem 1.25rem;border-bottom:1px solid var(--hairline);text-align:left;vertical-align:baseline}
th{color:var(--muted);font-size:.8125rem;font-weight:500}
th:first-child,td:first-child{padding-left:0}
.number{text-align:right;white-space:nowrap}
th{vertical-align:bottom}
th.number{white-space:normal}
.log td:first-child{white-space:nowrap;color:var(--muted)}
.verdict{white-space:nowrap}
.verdict::before{content:"";display:inline-block;width:.5rem;height:.5rem;margin-right:.5rem;border-radius:50%;background:var(--quiet)}
.verdict.in_line::before{background:var(--series-1)}
.verdict.cheaper::before{background:var(--good)}
.verdict.dearer::before{background:var(--critical)}
.pele{--pele-bg:var(--bg);--pele-fg:var(--fg);--pele-muted:var(--muted);--pele-line:var(--muted);--pele-border:var(--hairline);--pele-surface:var(--bg);--pele-surface-alt:var(--hairline);--pele-critical:var(--critical);--pele-accent:var(--series-1);--pele-series-1:var(--series-1);--pele-series-2:var(--series-2);--pele-font:${CHART_FONT}}
.thin text{paint-order:stroke;stroke:var(--bg);stroke-width:5px;stroke-linejoin:round}
td.wide-only{white-space:nowrap}
@media screen and (max-width:64rem){.wide-only{display:none}}
@media screen and (max-width:52rem){
main{padding:2rem 1rem 3rem}
section{margin-top:2.5rem}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:1.25rem 1rem}
.value{font-size:1.375rem}
.wide,.result{display:none}
.under{display:block}
.narrow{display:block}
table{width:100%}
th,td{padding-left:.75rem}
}
@media print{:root{${LIGHT};print-color-adjust:exact;-webkit-print-color-adjust:exact}main{max-width:none;padding:0}section{break-inside:avoid}.wide-only{display:none}}
`;
