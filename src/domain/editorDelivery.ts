import type { EditorDeliveryBody, EditorObservation } from '../contracts/campaign.ts';

/** Compares what the user saw in Google Ads Editor with every row of the exported files. */
export function reconcileEditorDelivery(
  current: EditorDeliveryBody,
  newObservations: EditorObservation[]
): EditorDeliveryBody {
  const allObservations = [...current.observations, ...newObservations];
  const latestByEntity = new Map<string, EditorObservation['row_outcomes'][number]>();
  for (const obs of allObservations) {
    for (const ro of obs.row_outcomes) {
      latestByEntity.set(`${ro.file_name}:${ro.row_number}:${ro.entity_id}`, ro);
    }
  }

  const counts = { expected: current.row_entity_map.length, added: 0, updated: 0, unchanged: 0, skipped: 0, error: 0, unknown: 0 };
  const remaining: string[] = [...current.manual_setup_steps];

  for (const expected of current.row_entity_map) {
    const hit = latestByEntity.get(`${expected.file_name}:${expected.row_number}:${expected.entity_id}`);
    if (!hit) {
      counts.unknown += 1;
      remaining.push(`Unobserved row ${expected.file_name}#${expected.row_number} (${expected.entity_id})`);
      continue;
    }
    counts[hit.outcome] += 1;
    if (hit.outcome === 'error' || hit.outcome === 'skipped') {
      remaining.push(`${hit.outcome.toUpperCase()} on ${expected.entity_id}: ${hit.diagnostic ?? 'review Editor diagnostic'}`);
    }
    if (expected.intended_status && hit.observed_status && expected.intended_status !== hit.observed_status) {
      remaining.push(`Status mismatch on ${expected.entity_id}: intended ${expected.intended_status}, observed ${hit.observed_status}`);
    }
  }

  const stageOrder = ['exported', 'imported', 'checked', 'posted', 'reconciled'] as const;
  let highestStage = current.stage;
  for (const obs of newObservations) {
    if (stageOrder.indexOf(obs.stage) > stageOrder.indexOf(highestStage)) {
      highestStage = obs.stage;
    }
  }

  return {
    ...current,
    stage: highestStage,
    observations: allObservations,
    reconciled_counts: counts,
    remaining_work: Array.from(new Set(remaining)),
  };
}
