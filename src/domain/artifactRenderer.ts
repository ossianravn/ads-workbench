import type { RecordEnvelope } from '../contracts/common.ts';

export type RenderTemplate =
  | 'decision_brief'
  | 'evidence_appendix'
  | 'opportunity_table'
  | 'campaign_review'
  | 'change_review'
  | 'execution_receipt'
  | 'outcome_review'
  | 'site_brief';

export type RenderFormat = 'markdown' | 'json' | 'csv';

// Spreadsheet formula-injection guard for human CSV reports (RT-06)
export function sanitizeSpreadsheetCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[,"\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function renderArtifactDocument(params: {
  template: RenderTemplate;
  format: RenderFormat;
  records: Array<RecordEnvelope<unknown>>;
  narrative?: Array<{ heading: string; text: string; evidence_refs: unknown[] }>;
}): { content: string; mime_type: string; extension: string } {
  const sourceModes = Array.from(new Set(params.records.map((r) => r.source_mode)));

  if (params.format === 'json') {
    const payload = {
      template: params.template,
      generated_at: new Date().toISOString(),
      source_modes: sourceModes,
      narrative: params.narrative ?? [],
      records: params.records.map((r) => ({
        id: r.id,
        kind: r.kind,
        revision: r.revision,
        source_mode: r.source_mode,
        created_at: r.created_at,
        scope: r.scope ?? null,
        body: r.body,
      })),
    };
    return { content: JSON.stringify(payload, null, 2), mime_type: 'application/json', extension: 'json' };
  }

  if (params.format === 'csv') {
    const headers = ['record_id', 'kind', 'revision', 'source_mode', 'created_at', 'title_or_state', 'summary_json'];
    const lines = [headers.join(',')];
    for (const r of params.records) {
      const body = (r.body ?? {}) as Record<string, unknown>;
      const titleOrState = String(body.title ?? body.name ?? body.state ?? body.verdict ?? r.kind);
      const row = [
        r.id,
        r.kind,
        r.revision,
        r.source_mode,
        r.created_at,
        titleOrState,
        JSON.stringify(body),
      ].map(sanitizeSpreadsheetCell);
      lines.push(row.join(','));
    }
    return { content: `${lines.join('\n')}\n`, mime_type: 'text/csv', extension: 'csv' };
  }

  // Markdown rendering
  const md: string[] = [
    `# Ads Workbench — ${params.template.replaceAll('_', ' ')}`,
    '',
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Source mode(s):** ${sourceModes.join(', ') || 'unknown'}`,
    `- **Referenced records:** ${params.records.map((r) => `\`${r.kind}:${r.id}@r${r.revision}\``).join(', ')}`,
    '',
  ];

  if (params.narrative && params.narrative.length > 0) {
    for (const sec of params.narrative) {
      md.push(`## ${sec.heading}`, '', sec.text, '');
    }
  }

  md.push('## Saved Record Evidence', '');
  for (const r of params.records) {
    const body = (r.body ?? {}) as Record<string, unknown>;
    const label = String(body.title ?? body.name ?? body.verdict ?? body.state ?? r.id);
    md.push(`### ${r.kind}: ${label} (\`${r.id}\` rev ${r.revision})`, '');
    md.push(`- Mode: \`${r.source_mode}\` · Recorded: \`${r.created_at}\``);
    if (r.scope) {
      md.push(`- Scope: connection \`${r.scope.connection_id}\`, customer \`${r.scope.customer_id}\``);
    }
    md.push('', '```json', JSON.stringify(body, null, 2), '```', '');
  }

  return { content: md.join('\n'), mime_type: 'text/markdown', extension: 'md' };
}
