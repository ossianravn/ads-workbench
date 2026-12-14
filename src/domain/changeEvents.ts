import type { SnapshotBody } from '../contracts/evidence.ts';

/** The change-history rows of a snapshot, in the shape an outcome evaluation reads them. */
export function changeEventsFromRows(rows: Record<string, unknown>[]): SnapshotBody['concurrent_changes'] {
  return rows.map((r, i) => ({
    event_id: String(r['change_event.resource_name'] ?? `chg_${i}`),
    occurred_at: `${String(r['change_event.change_date_time'] ?? new Date().toISOString()).slice(0, 19).replace(' ', 'T')}Z`,
    resource: String(r['change_event.change_resource_type'] ?? 'UNKNOWN'),
    client_type: r['change_event.client_type'] ? String(r['change_event.client_type']) : undefined,
    summary: `${String(r['change_event.resource_change_operation'] ?? 'CHANGE')} ${String(r['change_event.changed_fields'] ?? '')}`.trim(),
  }));
}
