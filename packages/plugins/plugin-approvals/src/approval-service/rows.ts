// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The stored approval rows as the service serves them: a request row
// ({@link rowFromRequest}) and an action row ({@link rowFromAction}, each
// attachment through {@link normalizeActionAttachment}), with the pending slate
// as every door reads it ({@link pendingSlateOf}, {@link csvSplit}) and the
// snapshot key that records the platform administrators' slot was opened
// ({@link platformAdminSlotOpened}). A leaf module: it imports
// nothing from `../approval-service.ts`, which imports what it reads from here.

import { normalizeDecisionOutputs } from '@objectstack/spec/automation';
import type {
  ApprovalActionAttachment,
  ApprovalActionRow,
  ApprovalCancelReason,
  ApprovalRequestRow,
  ApprovalStatus,
} from '@objectstack/spec/contracts';
import { isFileIdToken } from '@objectstack/spec/data';
import { waitsOnAdministratorsOnly } from '../admin-rescue-note.js';
import { pendingSlateAsDoorsRead, readStoredSlate } from '../approver-address.js';
import { pendingApproverOriginLabelsOf, pendingApproverOriginsOf } from '../approver-origins.js';
import { requestDisplayLabels } from '../display-labels.js';
import { isFieldNameList } from './held-readings-store.js';
import { nodeConfigLocksRecord } from '../lifecycle-hooks.js';
import type { HeldReadingKey } from '../payload-redaction.js';
import { parseJson } from './parse-json.js';
import { slaDueAt } from './sla-due.js';

/**
 * Split a comma-joined text (or an array) into its trimmed, non-empty parts.
 * It is {@link readStoredSlate}, the one reading of a stored slate
 * (`pending_approvers`) every door takes, so a rule judged on a slate's
 * addresses there is judged on what these readers read.
 */
export const csvSplit: (raw: unknown) => string[] = readStoredSlate;

/**
 * [#34218] The record a request's config snapshot (`node_config_json`)
 * carries, `true`, when the step that opened it named the platform
 * administrators (approver type `platform_admin`, admitted at node entry) and
 * the slate it opened on holds their slot. Only the open path writes it, from
 * that judgement alone: a key of this name handed in with the step's config is
 * dropped, and `ApprovalNodeConfigSchema` declares no such key.
 */
export const PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY = '__platformAdminSlotOpened';

/**
 * Does a request's config snapshot (the stored `node_config_json`, or that
 * text parsed) record that a `platform_admin` approver opened its platform
 * administrators' slot ({@link PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY})?
 */
export function platformAdminSlotOpened(snapshot: unknown): boolean {
  const cfg = typeof snapshot === 'string' ? parseJson<unknown>(snapshot, undefined) : snapshot;
  return !!cfg && typeof cfg === 'object' && (cfg as Record<string, unknown>)[PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY] === true;
}

/**
 * [#34218] A stored request's pending slate as every door reads it: the
 * decision and override admissions, the per-viewer flags, the served request
 * and the approver index behind the inbox. Only the approver type that names
 * the platform administrators opens their slot, so the slot stands on it
 * only for a request that records a `platform_admin` step opened it
 * ({@link platformAdminSlotOpened}); on any other request no door reads it.
 */
export function pendingSlateOf(row: { pending_approvers?: unknown; node_config_json?: unknown } | null | undefined): string[] {
  return pendingSlateAsDoorsRead(row?.pending_approvers, platformAdminSlotOpened(row?.node_config_json));
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * [ADR-0019 R3 / R8, #40399] What a stored request holds of its record beside
 * the snapshot (`prior_values_json`), as the served row's members
 * (`HELD_READING_KEYS` in `payload-redaction.ts`).
 *
 * A column that is empty — a request opened before requests recorded them —
 * serves none of the members: "not recorded". A member is served only in the
 * shape the contract declares: `prior_values` as an object or as `null` (the
 * request holds none, a recorded fact, kept apart from an empty set), each
 * reading as an object, and `prior_values_from_send_back` as a list of names
 * beside a served set. The values are served raw here; every door narrows
 * them per reader as it narrows the snapshot (`redactHeldReadings`).
 */
export function heldReadingsOf(raw: unknown): Pick<ApprovalRequestRow, HeldReadingKey> {
  const stored = parseJson<unknown>(raw, undefined);
  if (!isPlainObject(stored)) return {};
  const out: Pick<ApprovalRequestRow, HeldReadingKey> = {};
  if (stored.prior_values === null || isPlainObject(stored.prior_values)) out.prior_values = stored.prior_values;
  if (out.prior_values && isFieldNameList(stored.prior_values_from_send_back)) {
    out.prior_values_from_send_back = stored.prior_values_from_send_back;
  }
  if (isPlainObject(stored.opening_reading)) out.opening_reading = stored.opening_reading;
  if (isPlainObject(stored.send_back_reading)) out.send_back_reading = stored.send_back_reading;
  return out;
}

export function rowFromRequest(row: any): ApprovalRequestRow {
  // Display labels by the ONE chain (`display-labels.ts`, #23889) the open
  // write and the boot backfill use: the row's column, else the node-config
  // snapshot (`__flowLabel` / `__nodeLabel`), else the humanized machine name.
  const cfg = parseJson<any>(row.node_config_json, undefined);
  const labels = requestDisplayLabels(row);
  // [#34218] The slate as every door reads it ({@link pendingSlateOf}).
  const pending = pendingSlateAsDoorsRead(row.pending_approvers, platformAdminSlotOpened(cfg));
  const origins = pendingApproverOriginsOf(cfg, pending);
  const originLabels = pendingApproverOriginLabelsOf(cfg, origins);
  return {
    id: String(row.id),
    organization_id: row.organization_id ?? undefined,
    process_name: String(row.process_name ?? ''),
    object_name: String(row.object_name ?? ''),
    record_id: String(row.record_id ?? ''),
    submitter_id: row.submitter_id ?? undefined,
    submitter_comment: row.submitter_comment ?? undefined,
    status: (row.status as ApprovalStatus) ?? 'pending',
    // [#13568] Why a cancelled row was cancelled. Surfaced on every read for
    // the same reason `status` is: a client that can see the terminal state and
    // not the machine-readable cause is back to guessing from prose.
    cancel_reason: (row.cancel_reason as ApprovalCancelReason) ?? undefined,
    current_step: row.current_step ?? undefined,
    current_step_index: row.current_step_index ?? undefined,
    pending_approvers: pending,
    payload: parseJson(row.payload_json, undefined),
    // [ADR-0019 R3, #40399] The prior values and the readings of the record,
    // beside the snapshot; absent on a request that does not record them.
    ...heldReadingsOf(row.prior_values_json),
    flow_run_id: row.flow_run_id ?? undefined,
    flow_node_id: row.flow_node_id ?? undefined,
    completed_at: row.completed_at ?? undefined,
    created_at: row.created_at ?? undefined,
    updated_at: row.updated_at ?? undefined,
    // The row is created at submission time; expose the stable inbox-facing name.
    submitted_at: row.created_at ?? undefined,
    process_label: labels.process_label,
    step_label: labels.current_step_label,
    // [#24281] The same step label under the column's own name: a page bound
    // to `sys_approval_request` names the object's declared fields, and
    // `step_label` is not one, so the record page's step chip lists this.
    // `step_label` stays for the inbox and the action-link pages.
    current_step_label: labels.current_step_label,
    sla_due_at: slaDueAt(row.created_at, cfg),
    // ADR-0044 revision round (rides the config snapshot; absent ⇒ round 1).
    round: typeof cfg?.__round === 'number' ? cfg.__round : undefined,
    // objectui#2902: the node's record-lock policy. The lock is enforced
    // server-side in `lifecycle-hooks.ts` off THIS SAME snapshot by the SAME
    // judgement (`nodeConfigLocksRecord`, #26314), so the flag a client renders
    // and the rule the server applies can never drift. Without it a console can
    // only see "a pending request exists" and has to assume the record is
    // locked — which mislabels every `lockRecord: false` node as locked and
    // hides an edit the server would have accepted.
    lock_record: nodeConfigLocksRecord(cfg),
    // [#39801] Waiting only on the administrators an empty slate opened on, so
    // a client tells the submitter and the administrators at the time.
    ...(waitsOnAdministratorsOnly(cfg, row.status ?? 'pending', pending) ? { admin_rescue: true as const } : {}),
    // The queue or position each still-pending slot was expanded from at node
    // entry (`approver-origins.ts`), off the same open-time snapshot.
    ...(origins ? { pending_approver_origins: origins } : {}),
    ...(originLabels ? { pending_approver_origin_labels: originLabels } : {}),
    // #3447 P2: the node's author-declared decision outputs, surfaced so a
    // decision UI can render input fields for them and POST `outputs` on
    // approve/reject. Per-request (each node declares its own), which is why
    // this rides the row instead of the static action params. Two shapes for
    // version skew: `decision_outputs` stays the bare KEY list an older
    // console renders as text inputs; `decision_output_defs` carries the
    // normalized typed declarations a picker-aware console prefers.
    ...(() => {
      const defs = normalizeDecisionOutputs(cfg?.decisionOutputs);
      return defs.length
        ? { decision_outputs: defs.map(d => d.key), decision_output_defs: defs }
        : {};
    })(),
  } as any;
}

/**
 * Normalize one raw `attachments` entry into an {@link ApprovalActionAttachment}.
 *
 * `sys_approval_action.attachments` is a `Field.file` (multiple), so the column
 * **stores opaque `sys_file` ids** — that is the stored form of every media
 * field (ADR-0104 D3). What arrives here is whichever of three forms the read
 * path produced:
 *
 *  1. the **expanded** `{ id, name, size, mimeType, url }` the ObjectQL read
 *     path resolves a stored id into — the normal case;
 *  2. a **bare id**, when there was nothing to expand it into (storage service
 *     absent, file not committed);
 *  3. a **legacy inline blob** (`{ file_id, name, mime_type, url, … }`) written
 *     before file-as-reference, until the backfill converts it.
 *
 * The original mapping did `String(entry)`, which turned form 1 into the
 * literal `"[object Object]"` — so the inbox timeline showed a nameless,
 * un-openable attachment chip (#3266 follow-up; caught by browser verification).
 *
 * Note the casing: the expanded form carries `mimeType`, the legacy blob
 * `mime_type`. Both are accepted for the duration of the migration window.
 */
export function normalizeActionAttachment(entry: any): ApprovalActionAttachment | undefined {
  if (entry == null) return undefined;
  // Form 2 — a bare reference. `isFileIdToken` is the platform's single arbiter
  // of "is this string an opaque file id, or a URL?", shared with the engine's
  // read resolver, so the two cannot disagree about what counts as an id.
  if (typeof entry === 'string') {
    const id = entry.trim();
    if (!id) return undefined;
    return isFileIdToken(id) ? { id } : { id, url: id };
  }
  if (typeof entry === 'object') {
    // Forms 1 and 3 — `file_id` is the legacy blob's key for the same thing.
    const id = entry.id ?? entry.file_id;
    if (id == null || String(id) === '') return undefined;
    const mimeType = entry.mimeType ?? entry.mime_type;
    return {
      id: String(id),
      name: typeof entry.name === 'string' ? entry.name : undefined,
      url: typeof entry.url === 'string' ? entry.url : undefined,
      mimeType: typeof mimeType === 'string' ? mimeType : undefined,
      size: typeof entry.size === 'number' ? entry.size : undefined,
    };
  }
  return undefined;
}

export function rowFromAction(row: any): ApprovalActionRow {
  const attachments = Array.isArray(row.attachments)
    ? row.attachments.map(normalizeActionAttachment).filter((a: ApprovalActionAttachment | undefined): a is ApprovalActionAttachment => !!a)
    : [];
  return {
    id: String(row.id),
    request_id: String(row.request_id),
    step_name: row.step_name ?? undefined,
    step_index: row.step_index ?? undefined,
    action: row.action,
    actor_id: row.actor_id ?? undefined,
    comment: row.comment ?? undefined,
    // Structured reassign hand-off parties (#4365).
    reassign_from: row.reassign_from ?? undefined,
    reassign_to: row.reassign_to ?? undefined,
    // #4466 — surfaced so a timeline can SAY "overridden the approver slate"
    // rather than render an override identically to an ordinary approval.
    // `null` (a row written before the column existed) stays `undefined`:
    // "not recorded" is not the same claim as "not an override".
    via_override: row.via_override == null ? undefined : row.via_override === true,
    // [#47725] The same convention: absent on a row written before the column.
    via_standby: row.via_standby == null ? undefined : row.via_standby === true,
    // #21411 / #21458 — the slot the action was taken as, beside the person in
    // `actor_id`, so the action log shows both: "who" and "as which slot". A
    // row no slot admitted (the submitter's own actions, a system action, an
    // override) — or one recorded before the column, whose slot nothing kept —
    // omits it: the contract's "not recorded" case, never an empty string.
    acted_as: typeof row.acted_as === 'string' && row.acted_as !== '' ? row.acted_as : undefined,
    // Decision attachments (#3266): rich descriptors carrying the display name +
    // download URL, so consumers label/open them without reading `sys_file`.
    attachments: attachments.length ? attachments : undefined,
    created_at: row.created_at ?? undefined,
  };
}

/**
 * [#25573] Does the step a stored request is waiting on set
 * `excludeSubmitter: true`? Read off the request's config snapshot
 * (`node_config_json`), the one place the step's config is kept for the
 * request. The reassign door and the served `viewer` block ask it alike, so
 * the refusal and the picker that avoids it read one rule.
 */
export function stepExcludesSubmitter(row: { node_config_json?: unknown } | null | undefined): boolean {
  const cfg = typeof row?.node_config_json === 'string'
    ? parseJson<unknown>(row.node_config_json, null)
    : row?.node_config_json;
  return isPlainObject(cfg) && cfg.excludeSubmitter === true;
}

/**
 * [Maintainer ruling 7722908200, 「D 服务端给出「不能转给谁」」] The user id the
 * reassign door refuses as a reassign target for this caller right now, or
 * `null`: the served `viewer.reassign_refused_user_id`.
 *
 * The door (`ApprovalService.assertReassignTargetIsNotSubmitter`) refuses the
 * request's submitter on a pending request when the step sets
 * `excludeSubmitter: true` ({@link stepExcludesSubmitter}), or when the
 * reassign is admitted only through the administrator override — the caller
 * may override (`canOverride`) and holds no slot (`!canAct`), the door's
 * `viaOverride`. Both flags are the ones `attachViewers` already computed for
 * the row, so this costs one snapshot read per row and no query.
 *
 * Only a user id: the Reassign picker lists people, so a position only the
 * submitter holds, or the submitter's email, is never offered there and needs
 * no value here.
 */
export function reassignRefusedUserIdOf(
  raw: { status?: unknown; submitter_id?: unknown; node_config_json?: unknown } | null | undefined,
  flags: { canAct: boolean; canOverride: boolean },
): string | null {
  if (!raw || (raw.status ?? 'pending') !== 'pending') return null;
  if (raw.submitter_id == null || String(raw.submitter_id) === '') return null;
  const viaOverride = flags.canOverride && !flags.canAct;
  return viaOverride || stepExcludesSubmitter(raw) ? String(raw.submitter_id) : null;
}

/**
 * [#42083, maintainer ruling 7722908200, 「D 服务端给出「不能转给谁」」] Every
 * user id the reassign door refuses as a target for this caller right now by a
 * rule about the request, each once: the served
 * `viewer.reassign_refused_user_ids`.
 *
 * Two of the door's refusals name people a picker offers. The one about the
 * submitter is {@link reassignRefusedUserIdOf}'s answer, handed in as
 * `refusedUserId`. The other is `ApprovalService.reassign`'s first test: a
 * target already on the pending slate, whoever asks. `pending` is that slate
 * as the door reads it (`pendingSlateOf`), the one `can_act` was judged on.
 *
 * The door compares the target with the slate as written, so only an entry
 * that IS a user id refuses the person a picker would send. An email slot
 * (`a@b.c`) and a `type:value` slot are left out: the door takes the id of the
 * person behind either.
 *
 * [#46497] `excluded` are the people the step's `excludeUsersInFields` keeps
 * from approving, whom the door refuses as well: handed in only for a caller
 * who may reassign, since the ids are values of a field the others may not be
 * allowed to read.
 *
 * Empty on a request that is no longer pending: the door refuses every
 * reassign there, and no one by name.
 */
export function reassignRefusedUserIdsOf(
  status: unknown,
  pending: readonly string[],
  refusedUserId: string | null,
  excluded: readonly string[] = [],
): string[] {
  if (status !== 'pending') return [];
  const waiting = pending.filter((entry) => !entry.includes(':') && !entry.includes('@'));
  return [...new Set([...(refusedUserId === null ? [] : [refusedUserId]), ...excluded, ...waiting])];
}
