# Execution Authority, Recovery, and Compensation

## Authority Boundary

- The plan `canonical_digest` proves content identity, not user consent.
- `ads_execute` resolves a trusted grant from installation `PLUGIN_DATA` (`delegated_policy`, `trusted_host_grant`, or `local_user_grant`).
- When `ads_execute` returns `AUTHORIZATION_REQUIRED`, show the user `error.details.plan_review` in full and `error.details.local_authorize_command` exactly as returned. The command already names the CLI file and the host's data folder; do not shorten it or rebuild it from memory, because the CLI only finds the plan in that data folder.
- The user runs that command in their own terminal window and types `APPROVE`. It refuses piped input, so never try to run it yourself. After they confirm, call `ads_execute` again with the same `plan_ref` and `digest`.
- Existing valid authority covering the unchanged plan digest is reused across retries and reconciliations without repetitive prompts.

## Uncertain Write Recovery

- Write transport retries are disabled so timeouts never blindly double-submit.
- On `UNKNOWN_WRITE_OUTCOME` or `needs_reconciliation`, run `ads_reconcile`.
- Reconcile performs a fresh cache-bypassing readback:
  - Present and attributable to our receipt → `verified_added` (`created_by_plugin: true`).
  - Present after timeout without returned resource identity → `already_satisfied` (`created_by_plugin: false`, uncertain creator).
  - Definitively absent → marked `failed` and returned in `retry_candidates` for an explicit new `ads_execute` call.

## Deliberate Compensation

- Removing a negative is a new `ads_changes(prepare)` plan with `type: "campaign_negative_created_remove"`, exact `criterion_resource`, and `original_receipt_id`.
- Only criteria with `verified_added` and `created_by_plugin: true` are eligible. Compensation restores the setting; it cannot recover prior spend or auction history.
