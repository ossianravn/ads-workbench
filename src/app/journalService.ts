import { readFileSync } from 'node:fs';
import type { JournalEntryBody } from '../contracts/outcomes.ts';
import { AppError, okEnvelope, type ResultEnvelope } from '../contracts/errors.ts';
import type { AdsJournalInput } from '../contracts/mcpWorkflows.ts';
import { canonicalDigest } from '../domain/canonical.ts';
import {
  computeCompatibleCloseRate,
  detectJournalOverlaps,
  journalDedupIdentity,
  journalPayloadDigest,
  parseJournalCsv,
} from '../domain/journalRules.ts';
import type { AppContext } from './context.ts';

export async function handleJournal(ctx: AppContext, input: AdsJournalInput): Promise<ResultEnvelope<unknown>> {
  const ws = ctx.requireWorkspace(input.workspace_id);

  if (input.action === 'list') {
    const allHeads = ws.records.listHeads<JournalEntryBody>({ kind: 'journal', scope: input.scope, limit: 200 }).items;
    const supersededIds = new Set<string>();
    for (const h of allHeads) {
      if (h.body.supersedes_entry_id) supersededIds.add(h.body.supersedes_entry_id);
    }

    const active = allHeads.filter((h) => {
      if (supersededIds.has(h.id)) return false;
      if (input.cohort_id && h.body.cohort_id !== input.cohort_id) return false;
      if (input.metric && h.body.metric !== input.metric) return false;
      if (input.as_of && h.body.observed_at > input.as_of) return false;
      return true;
    });

    const overlaps = detectJournalOverlaps(active.map((a) => ({ id: a.id, body: a.body })));
    const leadEntries = active.filter((a) => a.body.metric === 'qualified_leads' || a.body.metric === 'leads');
    const customerEntries = active.filter((a) => a.body.metric === 'customers');
    const closeRateCheck = leadEntries.length > 0 && customerEntries.length > 0
      ? computeCompatibleCloseRate({ leadEntries, customerEntries })
      : null;

    return okEnvelope({
      workspace_id: ws.workspaceId,
      summary: `Listed ${active.length} active journal observation(s) (${supersededIds.size} superseded excluded, ${overlaps.length} overlap warning(s)).`,
      source_modes: Array.from(new Set(active.map((a) => a.source_mode))),
      data: {
        entries: active.map((a) => ({ id: a.id, revision: a.revision, source_mode: a.source_mode, body: a.body })),
        superseded_count: supersededIds.size,
        overlap_warnings: overlaps,
        close_rate_check: closeRateCheck,
      },
      limitations: overlaps.map((o) => o.reason),
    });
  }

  const reqDigest = canonicalDigest(input);
  const cached = ws.jobs.checkIdempotency<ResultEnvelope<unknown>>(`ads_journal.${input.action}`, input.request_id, reqDigest);
  if (cached) return cached;

  const existingActive = ws.records.listHeads<JournalEntryBody>({ kind: 'journal', limit: 200 }).items;
  const dedupMap = new Map<string, { id: string; payloadDigest: string }>();
  for (const e of existingActive) {
    dedupMap.set(journalDedupIdentity(e.body), { id: e.id, payloadDigest: journalPayloadDigest(e.body) });
  }

  if (input.action === 'append') {
    const accepted: Array<{ id: string; revision: number }> = [];
    const duplicates: Array<{ index: number; existing_id: string }> = [];
    const conflicts: Array<{ index: number; existing_id: string; reason: string }> = [];

    for (let i = 0; i < input.entries.length; i++) {
      const item = input.entries[i]!;
      const idKey = journalDedupIdentity(item.body);
      const pDigest = journalPayloadDigest(item.body);
      const hit = dedupMap.get(idKey);
      if (hit) {
        if (hit.payloadDigest === pDigest) {
          duplicates.push({ index: i, existing_id: hit.id });
          continue;
        }
        conflicts.push({ index: i, existing_id: hit.id, reason: 'Same source/cohort/metric identity has a different payload; use ads_journal(correct) instead.' });
        continue;
      }

      const saved = ws.records.saveRevision({
        kind: 'journal',
        id: item.id,
        expected_revision: item.expected_revision,
        created_by: 'host',
        scope: item.scope,
        source_mode: item.source_mode,
        evidence_refs: item.evidence_refs,
        body: item.body,
      });
      indexJournalEntry(ws.db, ws.workspaceId, saved.envelope.id, saved.envelope.revision, item.body, pDigest);
      dedupMap.set(idKey, { id: saved.envelope.id, payloadDigest: pDigest });
      accepted.push({ id: saved.envelope.id, revision: saved.envelope.revision });
    }

    const latestActive = ws.records.listHeads<JournalEntryBody>({ kind: 'journal', limit: 200 }).items;
    const overlaps = detectJournalOverlaps(latestActive.map((a) => ({ id: a.id, body: a.body })));
    const resp = okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: conflicts.length > 0 ? 'partial' : 'completed',
      summary: `Appended ${accepted.length} journal entry/entries (${duplicates.length} duplicate no-op, ${conflicts.length} conflict(s), ${overlaps.length} overlap warning(s)).`,
      source_modes: Array.from(new Set(input.entries.map((e) => e.source_mode))),
      data: { accepted, duplicates, conflicts, overlap_warnings: overlaps },
      refs: accepted.map((a) => ({ record_id: a.id, revision: a.revision })),
      limitations: overlaps.map((o) => o.reason),
    });
    ws.jobs.saveIdempotency('ads_journal.append', input.request_id, reqDigest, resp);
    return resp;
  }

  if (input.action === 'correct') {
    const prior = ws.records.getRevision<JournalEntryBody>('journal', input.entry_ref.id, input.entry_ref.revision);
    if (!prior) {
      throw new AppError({ code: 'NOT_FOUND', message: `Journal entry not found: ${input.entry_ref.id}`, retryable: false, operation: 'ads_journal.correct' });
    }
    const replacementBody: JournalEntryBody = {
      ...input.replacement,
      supersedes_entry_id: prior.id,
      correction_reason: input.reason,
    };
    const saved = ws.records.saveRevision({
      kind: 'journal',
      expected_revision: 0,
      created_by: 'host',
      scope: prior.scope,
      source_mode: prior.source_mode,
      evidence_refs: [...prior.evidence_refs, { record_id: prior.id, revision: prior.revision }],
      body: replacementBody,
    });
    ws.db.run(
      'UPDATE journal_index SET is_active = 0, superseded_by_id = ? WHERE workspace_id = ? AND record_id = ?',
      [saved.envelope.id, ws.workspaceId, prior.id]
    );
    indexJournalEntry(ws.db, ws.workspaceId, saved.envelope.id, saved.envelope.revision, replacementBody, journalPayloadDigest(replacementBody));

    const resp = okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      summary: `Created superseding journal entry ${saved.envelope.id} replacing ${prior.id} (prior history preserved).`,
      source_modes: [saved.envelope.source_mode],
      data: { new_entry_id: saved.envelope.id, revision: saved.envelope.revision, supersedes_entry_id: prior.id, body: replacementBody },
      refs: [{ record_id: saved.envelope.id, revision: saved.envelope.revision }, { record_id: prior.id, revision: prior.revision }],
    });
    ws.jobs.saveIdempotency('ads_journal.correct', input.request_id, reqDigest, resp);
    return resp;
  }

  // action === 'import' (CSV v1)
  const csvText = readFileSync(input.source_path, 'utf8');
  const rawArt = ws.artifacts.writeArtifact({
    subdir: 'artifacts',
    group_id: `jrn_${Date.now()}`,
    file_name: 'journal_import_source.csv',
    content: csvText,
    mime_type: 'text/csv',
    source_mode: 'imported',
    creator: 'ads_journal.import',
  });
  const parsed = parseJournalCsv(csvText, 'csv_import');
  if (parsed.missing_columns.length > 0) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Journal CSV missing required columns: ${parsed.missing_columns.join(', ')}`,
      retryable: false,
      operation: 'ads_journal.import',
    });
  }

  const invalidRows = parsed.rows.filter((r) => !r.valid).map((r) => ({ row_number: r.row_number, error: r.error }));
  const duplicateRows: Array<{ row_number: number; existing_id: string }> = [];
  const conflictRows: Array<{ row_number: number; existing_id: string; reason: string }> = [];
  const validToCommit: Array<{ row_number: number; entry: JournalEntryBody; idKey: string; pDigest: string }> = [];

  for (const r of parsed.rows) {
    if (!r.valid || !r.entry) continue;
    const idKey = journalDedupIdentity(r.entry);
    const pDigest = journalPayloadDigest(r.entry);
    const hit = dedupMap.get(idKey);
    if (hit) {
      if (hit.payloadDigest === pDigest) {
        duplicateRows.push({ row_number: r.row_number, existing_id: hit.id });
      } else {
        conflictRows.push({ row_number: r.row_number, existing_id: hit.id, reason: 'Conflicting payload for existing source/cohort/metric identity.' });
      }
      continue;
    }
    validToCommit.push({ row_number: r.row_number, entry: r.entry, idKey, pDigest });
    dedupMap.set(idKey, { id: `pending_row_${r.row_number}`, payloadDigest: pDigest });
  }

  if (input.commit_mode === 'all_valid' && (invalidRows.length > 0 || conflictRows.length > 0)) {
    return okEnvelope({
      workspace_id: ws.workspaceId,
      request_id: input.request_id,
      status: 'needs_input',
      summary: `Journal CSV validation failed in all_valid mode (${invalidRows.length} invalid, ${conflictRows.length} conflicting). Zero rows committed.`,
      source_modes: ['imported'],
      data: { committed: 0, invalid_rows: invalidRows, conflict_rows: conflictRows, duplicate_rows: duplicateRows, source_artifact_id: rawArt.artifact_id },
      refs: [{ artifact_id: rawArt.artifact_id }],
    });
  }

  const savedRefs: Array<{ id: string; revision: number }> = [];
  for (const item of validToCommit) {
    const saved = ws.records.saveRevision({
      kind: 'journal',
      expected_revision: 0,
      created_by: 'import',
      scope: input.scope,
      source_mode: 'imported',
      evidence_refs: [{ artifact_id: rawArt.artifact_id }],
      body: item.entry,
    });
    if (item.entry.supersedes_entry_id) {
      ws.db.run('UPDATE journal_index SET is_active = 0, superseded_by_id = ? WHERE workspace_id = ? AND record_id = ?', [saved.envelope.id, ws.workspaceId, item.entry.supersedes_entry_id]);
    }
    indexJournalEntry(ws.db, ws.workspaceId, saved.envelope.id, saved.envelope.revision, item.entry, item.pDigest);
    savedRefs.push({ id: saved.envelope.id, revision: saved.envelope.revision });
  }

  const allNow = ws.records.listHeads<JournalEntryBody>({ kind: 'journal', limit: 200 }).items;
  const overlaps = detectJournalOverlaps(allNow.map((a) => ({ id: a.id, body: a.body })));
  const resp = okEnvelope({
    workspace_id: ws.workspaceId,
    request_id: input.request_id,
    status: invalidRows.length > 0 || conflictRows.length > 0 ? 'partial' : 'completed',
    summary: `Imported ${savedRefs.length} journal row(s) (${duplicateRows.length} duplicates, ${conflictRows.length} conflicts, ${invalidRows.length} invalid).`,
    source_modes: ['imported'],
    data: { accepted: savedRefs, duplicate_rows: duplicateRows, conflict_rows: conflictRows, invalid_rows: invalidRows, overlap_warnings: overlaps, source_artifact_id: rawArt.artifact_id },
    refs: [{ artifact_id: rawArt.artifact_id }, ...savedRefs.map((s) => ({ record_id: s.id, revision: s.revision }))],
  });
  ws.jobs.saveIdempotency('ads_journal.import', input.request_id, reqDigest, resp);
  return resp;
}

function indexJournalEntry(
  db: import('../store/sqlite.ts').SqliteDb,
  workspaceId: string,
  recordId: string,
  revision: number,
  body: JournalEntryBody,
  payloadDigest: string
): void {
  db.run(
    `INSERT OR REPLACE INTO journal_index
     (workspace_id, record_id, revision, business_unit_id, customer_id, cohort_id, cohort_basis, period_start, period_end, observed_at, metric, attribution_scope, source, source_record_id, source_version, supersedes_entry_id, superseded_by_id, payload_digest, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1)`,
    [
      workspaceId, recordId, revision, body.business_unit_id, body.customer_id ?? null, body.cohort_id, body.cohort_basis,
      body.period_start, body.period_end, body.observed_at, body.metric, body.attribution_scope, body.source,
      body.source_record_id ?? null, body.source_version ?? null, body.supersedes_entry_id ?? null, payloadDigest,
    ]
  );
}
