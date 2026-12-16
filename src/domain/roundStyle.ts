/** What the round's page adds to the style of the overview. Green is what fits, red what does not. */
export const ROUND_CSS = `
.nr{color:var(--muted);font-variant-numeric:tabular-nums}
.small{display:block;color:var(--muted);font-size:.8125rem;max-width:60ch}
.small.at-narrow{display:none}
.flag{display:block;color:var(--critical-text);font-size:.8125rem}
.items{display:grid;gap:2.5rem;max-width:46rem}
.item h3{margin:0;font-size:1.0625rem}
.item h4{margin:0;font-size:.8125rem;font-weight:500}
.item>p{margin-top:.25rem}
.split{display:flex;gap:2px;height:.625rem;margin:.875rem 0 .5rem}
.item .legend{margin:.5rem 0}
.split i{display:block;min-width:2px;border-radius:2px}
.fits{background:var(--good)}
.does_not_fit{background:var(--critical)}
.not_judged{background:var(--quiet)}
.not_seen{background:var(--hairline)}
.ad{margin:1rem 0;padding:1rem 1.25rem;border:1px solid var(--hairline);border-radius:.75rem;max-width:40rem}
.ad .url{color:var(--muted);font-size:.8125rem;overflow-wrap:anywhere}
.ad .title{margin:.125rem 0 .25rem;color:var(--series-1);font-size:1.1875rem;line-height:1.3}
.ad .body{font-size:.9375rem}
.item .pair{grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:1rem 2rem}
.lines{margin:.25rem 0 0;padding:0;list-style:none;font-size:.9375rem}
.lines li{padding:.125rem 0}
.steps,.gaps{margin:0;padding-left:1.25rem;max-width:68ch}
.steps li{padding:.25rem 0}
.steps ul{padding-left:1.125rem}
.gaps{color:var(--muted)}
.gaps li{padding:.125rem 0}
h3.group{margin:2rem 0 .5rem}
details{margin-top:1.5rem}
summary{width:fit-content;padding:.25rem 0;font-weight:600;cursor:pointer}
summary:focus-visible{outline:2px solid var(--series-1);outline-offset:4px;border-radius:2px}
details table{margin-top:.5rem}
section>p{max-width:68ch}
section>p+table{margin-top:1rem}
@media screen and (max-width:64rem){.small.at-narrow{display:block}}
@media screen and (max-width:52rem){.ad{padding:.875rem 1rem}}
`;
