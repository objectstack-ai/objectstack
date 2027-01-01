/**
 * useRecordApprovals
 *
 * Resolves the approval state for a single record — the READ half only: the
 * status badge, the record lock (`lock_record`), and the request rows the
 * record page's approvals panel renders.
 *
 * Since ADR-0019 an approval is a **flow node** (`type: 'approval'`), not a
 * standalone process: the flow opens the request when it reaches the node,
 * and a decision resumes the run down its `approve` / `reject` edge.
 *
 * ⛔ This hook does NOT decide (objectui#3055). It used to own a second,
 * hand-written decision path — an `approve()` / `reject()` pair plus a
 * CLIENT-side `canDecide` (`pending_approvers.includes(currentUserId)`) — that
 * the record page injected as two hard-coded header buttons. That fork covered
 * two of the nine approval routes: reassign / send-back / request-info had zero
 * entry point on a business record, decision attachments were impossible, and
 * the copy was maintained separately from the approvals list's. Decisions now
 * go through the SAME server-declared `sys_approval_request` actions the
 * approvals list runs (`DeclaredActionsBar`), gated by the server-computed
 * `viewer` block rather than by a second client-side opinion — so a new
 * decision action is metadata, not console code.
 *
 * Talks directly to the framework REST endpoints under
 * `/api/v1/approvals/*`. Fails open: if the approvals route is absent
 * (404 / 501) or the user has no identity, returns inert state so the detail
 * view continues to render normally. A framework composition WITHOUT the
 * approvals service still mounts the list route and answers it
 * `200 { data: [] }`: that is an answered read with no request, not an absent
 * route, and the result's `answered` says which one happened (objectui#12220).
 *
 * That list serves a request only to its participants (slate, submitter,
 * override actor), so for anyone else an answered empty read cannot tell "no
 * approval is running" from "one is running that you may not see". When the
 * list finds no pending request, the hook also asks the server whether the
 * record is held by a locking approval (`GET /approvals/records/:object/:recordId/lock`,
 * answered to every caller who can read the record — objectstack#25934 ruling
 * A) and hands the answer back as `recordLock`. That door has no empty answer:
 * a composition without the approvals service answers it 501, the designed
 * "no lock service", which is read silently and never asked again
 * (objectstack#26632); any other failure still logs.
 *
 * Beside the approvals answer, the hook hands back the data layer's ONE lock
 * read (ADR-0162 D9) as `dataLock`: whether the record is locked, by which
 * lock (`lockReason`: `closed_state` or `approval`) and whose (`lockSource`).
 * That answer, not the approvals-family lock, is what the record page's Edit
 * and Delete and the console's edit dialog read ({@link openApprovalOf},
 * {@link recordClosedByLock}); the approvals-family `recordLock` stays the
 * approvals panel's and the approval tag's.
 *
 * Where it comes from keeps a record page open at ONE request
 * (objectstack#27627): on the read the record page's payload seeds
 * (`seedRecordApprovals`), it is the payload's own `dataLock` part
 * (`POST /data/:object/:id/page` with `dataLock: true`), and nothing more is
 * sent. Only a read the hook sends itself — a consumer with no page payload
 * behind it (the console's edit dialog opened over a list), or `refresh()`
 * after a change to the record — asks `GET /data/:object/:recordId/lock`
 * beside its approvals reads.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createQuietHttpLogger } from '@object-ui/data-objectstack';
import { useAdapter } from '../providers/AdapterProvider.js';
import { bearerAuthHeaders } from '../utils/authToken.js';
import type { DecisionOutputDef } from '../utils/decisionOutputParams.js';
import { createAuthenticatedFetch } from '@object-ui/auth';
import type { RecordLockReason } from '@objectstack/spec/api';
import type { ApprovalActionRow } from '@objectstack/spec/contracts';

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

export interface ApprovalRequestLite {
  id: string;
  process_name: string;
  object_name: string;
  record_id: string;
  status: 'pending' | 'approved' | 'rejected' | 'recalled' | string;
  submitter_id?: string | null;
  current_step?: string | null;
  pending_approvers?: string[] | null;
  submitted_at?: string;
  completed_at?: string | null;
  /**
   * Whether THIS pending node locks the record from edits (objectui#2902).
   * The approval node's `lockRecord` policy, surfaced by the server from the
   * same `node_config_json` snapshot its record-lock `beforeUpdate` hook reads
   * — so the badge we render and the rule the server applies agree.
   *
   * `undefined` on a pre-framework#3814 backend, which never sent the flag.
   * Callers must fail CLOSED there (treat as locked): offering an edit the
   * server then rejects with `RECORD_LOCKED` is worse than hiding one it would
   * have allowed. See {@link recordLockedByApproval}.
   */
  lock_record?: boolean;
  /**
   * `true` while this pending request waits only on the organization's
   * administrators because its step's approvers named no one (a position
   * nobody holds, for one), as `ApprovalRequestRow.admin_rescue` serves it.
   * Absent on every other request, and on a backend that predates the flag:
   * absent says nothing, so nothing is drawn. Read it through
   * `waitsOnAdministratorsOnly` (`views/RecordApprovalsPanel.tsx`), which the
   * record header and the approvals panel share. Why the approvers named no one is the
   * request's timeline note, which the server writes in the reader's language.
   */
  admin_rescue?: true;
  /**
   * Structured data THIS pending node asks the approver to submit with their
   * decision (framework#3447 P2) — the flow reads it back as
   * `vars.<nodeId>.<key>`, typically to route the next node's approvers.
   *
   * `decision_output_defs` carries the typed declaration (`type` /`multiple`),
   * `decision_outputs` the bare key list a pre-typed backend sends; both are
   * absent on a backend that predates the feature. The record header collects
   * them exactly like the Approval Center does — a decision that silently
   * skipped them left the next node reading a missing key (objectui#2955).
   */
  decision_outputs?: string[] | null;
  decision_output_defs?: DecisionOutputDef[] | null;
  /**
   * Server-computed decision tally of THIS pending node (framework#3266),
   * present only for behaviors that aggregate more than one decision:
   * `unanimous` / `quorum` (`got` / `need` approvals) and `per_group` (satisfied
   * groups, plus `groups[]` detail). `first_response` nodes carry none — one
   * decision finalizes them, so there is nothing to count.
   *
   * The server derives it from the node's own `node_config_json` snapshot
   * (`behavior`, `minApprovals`, the `__approverGroups` slate), so the count
   * the record header shows is the one the engine will enforce. See
   * {@link fetchProgressEnrichment} for why it takes a second request.
   */
  decision_progress?: ApprovalDecisionProgress;
  /**
   * Group membership of each still-pending approver on a `per_group` (会签)
   * node — approver id → the named group(s) the slot fills. Lets a surface that
   * lists pending approvers label each one; absent for other behaviors.
   */
  pending_approver_groups?: Record<string, string[]> | null;
  /**
   * The approver each still-pending slot was expanded from, when a `queue` or
   * `position` approver opened it — slot → approver reference(s)
   * (`queue:<name>` / `position:<name>`), as `ApprovalRequestRow` declares it.
   * Lets a surface say which queue or position each listed person stands for;
   * absent when no pending slot has one.
   */
  pending_approver_origins?: Record<string, string[]> | null;
  /**
   * The label of each `queue:<name>` origin above, resolved by the server for
   * the queue the step addressed in its own package (ADR-0150 D3). A reference
   * with no entry has no label the server could vouch for; read the name.
   */
  pending_approver_origin_labels?: Record<string, string> | null;
  /** Display names for the ids in `pending_approvers` (id → name). */
  pending_approver_names?: Record<string, string> | null;
  /** Human label of the originating flow (e.g. "Project Budget Approval"). */
  process_label?: string;
  /** Human label of the pending approval step (e.g. "Manager Review"). */
  step_label?: string;
  /** Display name of the submitter (`sys_user.name`), when resolvable. */
  submitter_name?: string;
  /**
   * Owning flow's approval steps in graph order (single reads only). ⚠️ The
   * server walks one trunk of the graph, so this is NOT the route the request
   * takes past a decision, and no surface draws it (objectstack#26563): a step
   * line draws `flow_route`.
   */
  flow_steps?: Array<{ id: string; label: string; state: 'done' | 'current' | 'upcoming' }>;
  /**
   * This request's own route, as the server serves it on single reads
   * (objectstack#26668): the steps its run passed (from the run's own request
   * rows), its own step, and, while it is pending, the steps ahead that the
   * flow's graph alone decides. `ahead` says what lies past the last step:
   * `end` (nothing more), `undecided` (a branch not yet decided, steps past it
   * not listed) or `decided` (the request is decided, nothing walked past it).
   * Every step line draws this, and never re-derives it.
   */
  flow_route?: {
    steps: Array<{ id: string; label: string; state: 'done' | 'current' | 'upcoming' }>;
    ahead: 'end' | 'undecided' | 'decided';
    /**
     * On a decided route only (objectstack#35863): where the record's
     * approval stands now. `step` is the run's latest request when it is a
     * later one (absent: the approval stands at this request), `status` that
     * request's status (`pending`: waiting on that step), `ended` whether the
     * record's approval is known to have stopped (`false`: not known, never
     * "still going"). Absent when the server knows nothing past this request.
     */
    outcome?: {
      step?: { id: string; label: string };
      /** A request status, typed as this row's own `status`. */
      status: ApprovalRequestLite['status'];
      ended: boolean;
    };
  };
  /** The flow run that opened this request; every request of one run shares it. */
  flow_run_id?: string;
  /** The approval node of the run this request was opened for. */
  flow_node_id?: string;
  /**
   * Server-computed capability of the current viewer (framework#3310), attached
   * by `getRequest`. `is_submitter` gates the record page's remind affordance
   * the same way the Approval Center gates its submitter levers — the server
   * resolved the identity, so the panel never re-derives it client-side.
   */
  viewer?: {
    can_act: boolean;
    is_submitter: boolean;
    can_override?: boolean;
    /** objectstack#46496: the viewer may take the request back because they may edit the record. */
    can_recall_as_editor?: boolean;
    /** objectstack#47665: the request waits on a step left to its named approvers: nobody else may decide, reassign or recall it. */
    named_approvers_only?: boolean;
    /** objectstack#47665: on a step left to its named approvers, an administrator may hand the request on: none of them can decide it. */
    can_override_reassign?: boolean;
    /** objectstack#47725: the viewer is a stand-by approver of the step: they may approve and reject, and nothing else. */
    can_decide_as_standby?: boolean;
  };
  /** ADR-0044 revision round on this (run, node): absent/1 = first round. */
  round?: number;
}

/**
 * A file attached to a decision action. The server resolves the
 * `sys_approval_action.attachments` file field into rich descriptors, so a
 * consumer has the display name without any `sys_file` lookup; opening one
 * still goes through the signed-URL storage route.
 */
export interface ApprovalActionAttachmentLite {
  id: string;
  name?: string;
  url?: string;
  mimeType?: string;
  size?: number;
}

/**
 * One `sys_approval_action` row — a submit/approve/reject/… event on a
 * request's thread, as `GET /approvals/requests/:id/actions` sends it.
 * The approval timeline the Approval Center draws is made of these; the
 * record page's approval panel reads the same rows (objectui#3461).
 */
export interface ApprovalActionLite {
  id: string;
  request_id: string;
  step_index?: number | null;
  step_name?: string | null;
  actor_id?: string | null;
  /** Display name of the actor, resolved server-side. */
  actor_name?: string;
  action: 'submit' | 'approve' | 'reject' | 'recall' | string;
  comment?: string | null;
  attachments?: ApprovalActionAttachmentLite[] | null;
  created_at?: string;
  /** Structured reassign hand-off parties (framework#4365), reassign rows only. */
  reassign_from?: string;
  reassign_to?: string;
  reassign_from_name?: string;
  reassign_to_name?: string;
  /**
   * Whether the actor was admitted to this action ONLY by the privileged
   * admin-override path (framework#3424) — they held no slot in the request's
   * pending-approver slate (framework#4466).
   *
   * The server has written this since framework#4466 and `rowFromAction` puts
   * it on the wire, but no console surface declared or read it, so every
   * timeline rendered an override byte-for-byte like an ordinary approval —
   * objectui#5178, the unlanded half of framework#4466's own *Expected*.
   *
   * Tri-state, mirroring the column: `true` = override, `false` = checked and
   * NOT an override, `undefined` = a row written before the column existed.
   * Read it through {@link isViaOverrideRow}, which marks only an explicit
   * `true` — "not recorded" is not the same claim as "not an override".
   */
  via_override?: boolean;
  /** objectstack#47725: the decision was a stand-by approver's. Tri-state, like `via_override`. */
  via_standby?: boolean;
  /**
   * On a `restore` row: whether the restore put back no field (every field was
   * skipped, or the write was refused); `false` = at least one was put back.
   * The server derives it from the whole stored outcome (`ApprovalActionRow.
   * restore_unchanged`). `undefined` = not served: any other kind, or a restore
   * whose outcome the server could not read.
   */
  restore_unchanged?: boolean;
  /**
   * On a refused `restore` row: why the write was refused (`ApprovalActionRow.
   * restore_refused_cause`), read by the server off the row's own sentence.
   * `undefined` = not served: any other kind, or a restore not refused.
   */
  restore_refused_cause?: ApprovalActionRow['restore_refused_cause'];
  /**
   * On a restore refused by the app: the rule that refused it
   * (`ApprovalActionRow.restore_refused_rule`), where the refusal names one.
   */
  restore_refused_rule?: ApprovalActionRow['restore_refused_rule'];
}

/**
 * Decision aggregation progress of a pending approval node — the `2 of 3` the
 * approver needs in order to know whether their own decision closes the step.
 * Mirrors the framework's `decision_progress` enrichment verbatim.
 */
export interface ApprovalDecisionProgress {
  behavior: 'unanimous' | 'quorum' | 'per_group';
  /** Approvals recorded — satisfied GROUPS when `behavior` is `per_group`. */
  got: number;
  /** Approvals required — total GROUPS when `behavior` is `per_group`. */
  need: number;
  /** Per-group tally, `per_group` only. `label` is the group's name in the reader's locale, where the app names it. */
  groups?: Array<{ group: string; label?: string; got: number; need: number; satisfied: boolean }>;
}

/**
 * Does an open approval request lock its record from edits?
 *
 * A pending request is NOT the same thing as a locked record: an approval node
 * may declare `lockRecord: false`, and the server then lets the record be
 * edited while that node waits (a single-approver step where the approver is
 * meant to fill in the missing detail is the motivating case). Treating "has a
 * pending request" as "locked" mislabels those nodes and hides an edit the
 * server would have accepted — objectui#2902.
 *
 * Fails closed on both unknowns: no request at all is not a lock, but a request
 * from a backend too old to report the policy is.
 */
export function recordLockedByApproval(request: ApprovalRequestLite | null | undefined): boolean {
  if (!request) return false;
  return request.lock_record !== false;
}

/**
 * Which approval holds a locked record, as the lock doors answer it
 * (objectstack#37151, ruling 7148474531): its own (`'record'`), or — for a
 * master-detail line — its master's (`'master'`, which wins when both hold).
 */
export type ApprovalLockSource = 'record' | 'master';

/** A lock door's answer: `locked`, and on a locked record which approval holds it. */
export interface RecordLockAnswer {
  locked: boolean;
  lockSource?: ApprovalLockSource;
}

/**
 * The lock door's answer as it came off the wire (`readRecordLock`, read
 * untyped), kept to the two bits the doors serve:
 * `lockSource` only on a locked answer and only when it names a kind the doors
 * answer — the grid's `useRowApprovalLocks` reads its answers the same way.
 */
export function recordLockAnswerOf(answer: { locked?: unknown; lockSource?: unknown } | null | undefined): RecordLockAnswer {
  if (answer?.locked !== true) return { locked: false };
  const source = answer.lockSource;
  return source === 'record' || source === 'master' ? { locked: true, lockSource: source } : { locked: true };
}

/** Which lock holds a locked record, as the data layer's lock read names it (the spec's own type). */
export type { RecordLockReason };

/**
 * The data layer's lock read for one record (`GET /data/:object/:id/lock`,
 * ADR-0162 D9): `locked`, and on a locked record which lock holds it
 * (`lockReason`, `closed_state` winning when both hold) and whose
 * (`lockSource`). It answers every reader who can read the record, whether or
 * not field permissions let them read the state field.
 */
export interface DataRecordLock {
  locked: boolean;
  lockSource?: ApprovalLockSource;
  lockReason?: RecordLockReason;
}

/** The data lock read's answer off the wire, kept to the values the door serves (`RecordLockSchema`). */
export function dataRecordLockOf(answer: { locked?: unknown; lockSource?: unknown; lockReason?: unknown } | null | undefined): DataRecordLock {
  if (answer?.locked !== true) return { locked: false };
  const source = answer.lockSource === 'record' || answer.lockSource === 'master' ? answer.lockSource : undefined;
  const reason = answer.lockReason === 'closed_state' || answer.lockReason === 'approval' ? answer.lockReason : undefined;
  return { locked: true, ...(source ? { lockSource: source } : {}), ...(reason ? { lockReason: reason } : {}) };
}

/**
 * Is the record closed (ADR-0162), as the data lock read answered it: its own
 * declared closed state, or its master's for a master-detail line. Only an
 * answer says so; no answer is not closed (fail open: the server still refuses
 * a write to a closed record). A record both closed and held answers closed.
 */
export function recordClosedByLock(approvals: Pick<UseRecordApprovalsResult, 'dataLock'>): boolean {
  return approvals.dataLock?.locked === true && approvals.dataLock.lockReason === 'closed_state';
}

/**
 * The open approval on the record, reduced to its lock policy —
 * `resolveApprovalLock`'s `openApproval` input (`@object-ui/react`). A pending
 * request the viewer can read decides with its own node's `lock_record`;
 * without one, the data layer's lock read answering `lockReason: 'approval'`
 * stands in for a reader outside the slate (objectstack#25934): it is answered
 * to every reader, and also says when an approval holds the record between its
 * steps (ADR-0162 D5). `null` when neither shows an open approval. The
 * approvals-family `recordLock` is not read here: it is the approvals panel's.
 *
 * The record page and the console's edit dialog (objectstack#27138) both read
 * the lock through this, so the dialog cannot offer an edit the page locks.
 */
export function openApprovalOf(
  approvals: Pick<UseRecordApprovalsResult, 'pendingRequest' | 'dataLock'>,
): { locked: boolean } | null {
  if (approvals.pendingRequest) return { locked: recordLockedByApproval(approvals.pendingRequest) };
  return approvals.dataLock?.locked === true && approvals.dataLock.lockReason === 'approval' ? { locked: true } : null;
}

/**
 * Did the current viewer submit this approval request?
 *
 * The submitter's levers — Remind on the approvals panel, Recall on the record
 * band (`830ed5803`) — are the ones the server authorizes on submitter
 * identity and refuses to anyone else. This is the ONE place that answer is
 * derived, so the two surfaces cannot drift into disagreeing about who the
 * submitter is (the identical hazard `utils/approverIdentity` exists for on the
 * display side).
 *
 * Source order, and it matters: the server-resolved `viewer.is_submitter`
 * (framework#3310) wins, because the server already did the resolution the
 * recall endpoint will enforce. The id comparison is the FALLBACK for backends
 * that predate the `viewer` block — `??` and not `||`, so a server that
 * resolved `false` is believed rather than being re-litigated client-side.
 *
 * Returns `undefined` — "unknown", not "no" — when there is no request to
 * consult. A caller feeding a feedback gate must keep its prior behaviour on
 * `undefined` rather than reading it as a denial; a caller that needs a plain
 * boolean coerces explicitly. With a request in hand, an unresolvable viewer is
 * a definite `false`: the authoritative row is present and nothing in it
 * identifies this viewer as the submitter.
 *
 * ⚠️ FEEDBACK ONLY — this decides which affordances are SHOWN, never who MAY
 * act. Every lever it gates is authorized server-side independently.
 */
export function isSubmitterOf(
  request: ApprovalRequestLite | null | undefined,
  currentUserId: string | null | undefined,
): boolean | undefined {
  if (!request) return undefined;
  return (
    request.viewer?.is_submitter
    ?? (!!currentUserId && request.submitter_id === currentUserId)
  );
}

interface UseRecordApprovalsResult {
  loading: boolean;
  /**
   * `false` once the approvals route answered 404 / 501 (no approvals API on
   * this backend). ⚠️ It starts `true` and keeps its last value on any other
   * failure, so `true` does NOT mean a read answered: read {@link answered}
   * for that.
   */
  available: boolean;
  /**
   * Whether the approvals read ANSWERED (a 2xx) for the current
   * object + record (objectui#12220). `false` before the first read lands,
   * after a 404 / 501, when the first read failed any other way, and again
   * while the read for a newly opened record is in flight. Once a read has
   * answered, a later transient failure keeps it `true`, with the last rows.
   *
   * This is the input the record page's approval-lock rule
   * (`resolveApprovalLock` in `@object-ui/react`) keys its fallback on: an
   * answered read with no pending request means no approval is running, and
   * the record's `approval_status` column only stands in while no read has
   * answered.
   */
  answered: boolean;
  /**
   * Every approval request on the record, newest first — one per approval
   * node the flow has reached (and per ADR-0044 revision round), so a
   * multi-level flow accumulates several. The record page's approval panel
   * renders them all (objectui#3461); `pendingRequest` / `latestRequest`
   * remain the derived single-row reads the status badge and the decision
   * bar's record consume.
   */
  requests: ApprovalRequestLite[];
  /**
   * The one still-`pending` request, enriched by `getRequest` — so it carries
   * the server-computed `viewer` block the declared decision actions gate on
   * (objectui#3055) as well as the `decision_progress` tally.
   */
  pendingRequest: ApprovalRequestLite | null;
  latestRequest: ApprovalRequestLite | null;
  /**
   * The server's record lock (`GET /approvals/records/:object/:recordId/lock`,
   * objectstack#25934), read only when the list found no pending request:
   * `{ locked: true }` means a pending approval whose node locks the record is
   * running, though this viewer cannot see its request. `null` when there is
   * no answer to give: a pending request was found (it decides, with its own
   * `lock_record`), no adapter is mounted, or the read has never answered — a
   * composition without the approvals service answers it 501, so there the
   * record is not locked by this signal, and the read is not sent again. A
   * later failed read keeps the last answer, as the list read does. A locked
   * answer carries `lockSource` when the door named it (objectstack#37195).
   */
  recordLock: RecordLockAnswer | null;
  /**
   * Which approval holds the record, whenever a lock answer said so — also
   * beside a pending request the viewer can see, where `recordLock` is `null`:
   * the record page's one read answers the lock either way, and a read of the
   * hook's own (`refresh()`), which does not ask the door beside a pending
   * request, keeps the kind the last answer named (objectstack#38841). `null`
   * when no answer named a kind (not read, unlocked, or a service that names
   * none). The record page's Delete reads the data lock's kind instead
   * (`dataLock`, `recordDeleteRefusedByLock`, objectstack#37773), which every
   * read asks.
   */
  lockSource: ApprovalLockSource | null;
  /**
   * The data layer's lock read for the record (ADR-0162 D9), the answer the
   * record page's Edit and Delete read. `null` when there is no answer to
   * give: no adapter is mounted, the read has not answered, the record is not
   * one the reader can read (404), or the data engine has no lock read (501,
   * latched). A later failed read keeps the last answer.
   */
  dataLock: DataRecordLock | null;
  refresh: () => Promise<void>;
}

/** Test seam: forget every record's shared approvals state (objectui#12701). */
export function __resetRecordApprovalsStore(): void {
  entries.clear();
  inFlight.clear();
  listeners.clear();
  latestSeq.clear();
  recordLockAbsent = false;
  dataLockAbsent = false;
}

function apiBase() {
  const url = (import.meta as any).env?.VITE_SERVER_URL || '';
  return `${String(url).replace(/\/$/, '')}/api/v1`;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authFetch(`${apiBase()}${path}`, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      // Bearer too — cookie-only auth loses this surface on split-origin
      // deployments where the SameSite cookie doesn't flow (#2548).
      ...bearerAuthHeaders(),
      ...(init?.headers || {}),
    },
    ...init,
  });
  let payload: any = null;
  try { payload = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const err: any = new Error(payload?.error || `HTTP ${res.status}`);
    err.code = payload?.code ?? `HTTP_${res.status}`;
    err.status = res.status;
    // The refusal's end-user text in the caller's language, when the server marked one.
    if (typeof payload?.userMessage === 'string' && payload.userMessage.trim()) err.userMessage = payload.userMessage;
    throw err;
  }
  return payload as T;
}

/**
 * Pull the pending request's single-read enrichment and fold it onto the row.
 *
 * `decision_progress` (and the `pending_approver_groups` that ride with it) are
 * attached by the framework's `getRequest` ONLY — `listRequests` deliberately
 * skips them, because each one costs a `sys_approval_action` tally per row and
 * a list read may return hundreds. So `GET /approvals/requests?object=…` — the
 * call this hook makes — never carries the quorum data, and the record header
 * had nothing to render even though the node's config had it all along
 * (objectstack#4478: `minApprovals: 2` over a 3-approver slate showed no
 * progress at all). One extra request for the ONE pending row is the shape the
 * server contract asks for.
 *
 * Best-effort and non-fatal: a failure, or a payload that isn't the row we
 * asked for, leaves the list row exactly as it came. Never invent a tally —
 * a wrong "1 of 2" is worse than none.
 */
async function fetchProgressEnrichment(
  request: ApprovalRequestLite,
): Promise<ApprovalRequestLite> {
  try {
    // `getRequest` answers with the row itself, not `{ data: row }`.
    const row = await fetchJson<ApprovalRequestLite>(
      `/approvals/requests/${encodeURIComponent(request.id)}`,
    );
    if (!row || row.id !== request.id) return request;
    return { ...request, ...row };
  } catch {
    return request;
  }
}

/**
 * Read a request's action thread (`sys_approval_action`) — who decided what,
 * when, with which comment/attachments. Same rows the Approval Center's
 * timeline draws; the record page's approval panel merges them across the
 * record's requests (objectui#3461). Empty array on any shape mismatch.
 */
export async function listApprovalActions(requestId: string): Promise<ApprovalActionLite[]> {
  const out = await fetchJson<{ data: ApprovalActionLite[] }>(
    `/approvals/requests/${encodeURIComponent(requestId)}/actions`,
  );
  return Array.isArray(out?.data) ? out.data : [];
}

/**
 * Submitter nudge — notifies the pending approvers (throttled server-side,
 * 429/THROTTLED when sent too recently). `notified` is how many were pinged.
 */
export async function remindApprovalRequest(
  requestId: string,
): Promise<{ notified?: number }> {
  const out = await fetchJson<{ notified?: number }>(
    `/approvals/requests/${encodeURIComponent(requestId)}/remind`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  return out ?? {};
}

// ─── One read per record, however many consumers mount (objectui#12701) ───
//
// A record page has more than one reader of this state: the page host
// (`RecordDetailView`: status band, edit lock, the declared decision bar), the
// `record:approvals` block an authored page places, and the fallback panel.
// Each used to own its own `useState` + effect, so each mount was its own
// `GET /approvals/requests?object=…&recordId=…`. React's StrictMode, which the
// console renders under, replays every mount effect once in development, and
// that doubled each of them; one HotCRM lead open measured three identical
// reads.
//
// So the read and its answer live here, keyed by object + record, rather than
// in each hook instance — the same structural choice as `sharedUserFeeds.ts`
// (a module-scoped store needs no provider above every call site, so no
// consumer can opt out by mounting somewhere unexpected), without that
// module's polling: this read has no cadence, only mounts and refreshes.
//
//   - A record's entry exists while at least one consumer has it mounted. The
//     first mount reads; a consumer that mounts later (a tab opened after the
//     page settled) is served the entry's answer and reads nothing.
//   - The last consumer unmounting drops the entry, so opening the record
//     again reads it again: the answer is shared across one open, never cached
//     across opens.
//   - A read in flight is shared by key, outside the entry, so StrictMode's
//     replayed mount (unmount, then mount again, in one commit) joins the read
//     its first mount started instead of sending a second.
//   - `refresh()` always reads. It is what a write (a decision, a saved edit
//     that may start a flow) calls, and a read that began before the write
//     must not answer for after it. Every consumer of the record sees the
//     refreshed answer.

interface ApprovalsSnapshot {
  loading: boolean;
  /** `false` once the route answered 404 / 501 for this record's reads. */
  available: boolean;
  /** Whether a read for this record answered (a 2xx). */
  answered: boolean;
  /** Rows as the server sent them, the pending one enriched. Unsorted. */
  rows: ApprovalRequestLite[];
  /** The server's record lock, when the rows hold no pending request. */
  recordLock: RecordLockAnswer | null;
  /** Which approval holds the record, whenever a lock answer named it. */
  lockSource: ApprovalLockSource | null;
  /** The data layer's lock read (ADR-0162 D9), when it answered. */
  dataLock: DataRecordLock | null;
}

const EMPTY_ROWS: ApprovalRequestLite[] = [];
const INITIAL_SNAPSHOT: ApprovalsSnapshot = Object.freeze({
  loading: false,
  available: true,
  answered: false,
  rows: EMPTY_ROWS,
  recordLock: null,
  lockSource: null,
  dataLock: null,
}) as ApprovalsSnapshot;

interface ApprovalsEntry {
  snapshot: ApprovalsSnapshot;
  /** Mounted consumers holding this record's entry. */
  holders: number;
  /** A read was started for this entry, so a later mount reads nothing. */
  read: boolean;
}

/** One entry per record, while a consumer holds it. */
const entries = new Map<string, ApprovalsEntry>();
/** The read on the wire per record, shared by every caller that joins it. */
const inFlight = new Map<string, { seq: number; promise: Promise<void> }>();
/** Listeners per record; kept apart from the entry so a re-mount keeps them. */
const listeners = new Map<string, Set<() => void>>();
/** Read sequence, so a slower older read never overwrites a newer answer. */
let readSeq = 0;
const latestSeq = new Map<string, number>();

function publish(key: string, patch: Partial<ApprovalsSnapshot>): void {
  const entry = entries.get(key);
  if (!entry) return;
  entry.snapshot = { ...entry.snapshot, ...patch };
  listeners.get(key)?.forEach((l) => l());
}

function holdEntry(key: string): () => void {
  let entry = entries.get(key);
  if (!entry) {
    entry = { snapshot: INITIAL_SNAPSHOT, holders: 0, read: false };
    entries.set(key, entry);
  }
  entry.holders += 1;
  const held = entry;
  return () => {
    held.holders -= 1;
    if (held.holders <= 0 && entries.get(key) === held) {
      entries.delete(key);
      if (!inFlight.has(key)) latestSeq.delete(key);
    }
  };
}

/**
 * Set once the record-lock read answered 501: this deployment has no approvals
 * service, so no record is held by a locking approval and the read is not sent
 * again (objectstack#26632). Module-scoped, not per record: the answer is the
 * deployment's, and the read goes to the one base every read here goes to.
 */
let recordLockAbsent = false;

/** Logs a failed lock read exactly as the console's SDK client logs one. */
const lockReadLogger = createQuietHttpLogger();

/**
 * The server's record lock (`IApprovalService.getRecordLock`, objectstack#25934).
 *
 * Read through `fetchJson`, not `client.approvals.getRecordLock`: the client
 * logs every non-2xx as an error before its caller sees the answer, and the
 * 501 of a composition without the approvals service is this read's designed
 * answer, not a failure (objectstack#26632). So the 501 is read silently and
 * latched, and every other failure is logged here, through the same logger
 * the client would have used.
 */
async function readRecordLock(objectName: string, recordId: string): Promise<RecordLockAnswer> {
  const path = `/approvals/records/${encodeURIComponent(objectName)}/${encodeURIComponent(recordId)}/lock`;
  try {
    const body = await fetchJson<any>(path);
    // `{ success: true, data: { locked, lockSource? } }`, the declared envelope.
    return body && typeof body.success === 'boolean' && 'data' in body ? body.data : body;
  } catch (err: any) {
    if (err?.status === 501) {
      recordLockAbsent = true;
    } else {
      lockReadLogger.error('HTTP request failed', undefined, {
        method: 'GET',
        url: `${apiBase()}${path}`,
        status: err?.status,
        error: { code: err?.code, message: err?.message },
      });
    }
    throw err;
  }
}

/** Set once the data lock read answered 501 (no lock read on this engine): not asked again. */
let dataLockAbsent = false;

/**
 * The data layer's lock read (`GET /data/:object/:id/lock`, ADR-0162 D9), read
 * as `readRecordLock` reads the approvals one: `null` for a record the reader
 * cannot read (its by-id 404) and for a 501, which is latched silently; every
 * other failure is logged and rejects, so the caller keeps its last answer.
 */
async function readDataRecordLock(objectName: string, recordId: string): Promise<DataRecordLock | null> {
  const path = `/data/${encodeURIComponent(objectName)}/${encodeURIComponent(recordId)}/lock`;
  try {
    const body = await fetchJson<any>(path);
    return dataRecordLockOf(body && typeof body.success === 'boolean' && 'data' in body ? body.data : body);
  } catch (err: any) {
    if (err?.status === 404) return null;
    if (err?.status === 501) {
      dataLockAbsent = true;
      return null;
    }
    lockReadLogger.error('HTTP request failed', undefined, {
      method: 'GET',
      url: `${apiBase()}${path}`,
      status: err?.status,
      error: { code: err?.code, message: err?.message },
    });
    throw err;
  }
}

/** The data lock read did not answer: the last answer stands. */
const KEEP_DATA_LOCK = Symbol('keep');

/**
 * The page payload's `dataLock` part, settled as {@link readDataRecordLock}
 * settles its GET: a 404 or 501 refusal is no answer (the 501 latched, so a
 * later `refresh()` does not ask the door either), and any other refusal keeps
 * the last answer. Sends nothing.
 */
function settleSeededDataLock(answer: Promise<DataRecordLock | null>): Promise<DataRecordLock | null | typeof KEEP_DATA_LOCK> {
  return answer.then(
    (lock) => lock,
    (err: any) => {
      if (err?.status === 404) return null;
      if (err?.status === 501) {
        dataLockAbsent = true;
        return null;
      }
      return KEEP_DATA_LOCK;
    },
  );
}

/** Send the data lock read; a failure, or a latched 501 before it, keeps the last answer. */
async function readDataLock(objectName: string, recordId: string): Promise<DataRecordLock | null | typeof KEEP_DATA_LOCK> {
  if (dataLockAbsent) return KEEP_DATA_LOCK;
  try {
    return await readDataRecordLock(objectName, recordId);
  } catch {
    // Logged by the read.
    return KEEP_DATA_LOCK;
  }
}

/**
 * What the record page's ONE read answered for this record's approvals
 * (objectstack#27627): the request rows, the pending one already enriched by
 * `getRequest`, and the record lock (`null` when the deployment answers no
 * lock). A refused part rejects with the refusal's `status`, as `fetchJson`
 * throws a refused read.
 */
export interface SeededRecordApprovals {
  requests: ApprovalRequestLite[];
  lock: RecordLockAnswer | null;
}

/**
 * Hand the record's approvals read to the payload the record page asked
 * before any consumer mounted (objectstack#27627): it becomes the read on the
 * wire for this record, which every consumer that mounts while it is out
 * joins, and its answer is published exactly as a read's. A read already on
 * the wire for the record is left as it is. `refresh()` still reads.
 *
 * `dataLock` is the same payload's data lock part (objectstack#37773): the
 * seeded read publishes it as `dataLock` in the same publish as the approvals
 * answer, and sends no lock read of its own. A rejection carries the part's
 * refusal `status`. Left out, the seeded read leaves `dataLock` as it was.
 */
export function seedRecordApprovals(
  objectName: string,
  recordId: string,
  answer: Promise<SeededRecordApprovals>,
  dataLock?: Promise<DataRecordLock | null>,
): void {
  const key = JSON.stringify([objectName, recordId]);
  if (inFlight.has(key)) return;
  void startRead(key, objectName, recordId, true, { answer, ...(dataLock ? { dataLock } : {}) });
}

/** Send the record's read and publish its answer to every consumer of the key. */
function startRead(
  key: string,
  objectName: string,
  recordId: string,
  readsLock: boolean,
  seededBy?: { answer: Promise<SeededRecordApprovals>; dataLock?: Promise<DataRecordLock | null> },
  approvalsOff = false,
): Promise<void> {
  const seeded = seededBy?.answer;
  const seq = ++readSeq;
  latestSeq.set(key, seq);
  const entry = entries.get(key);
  if (entry) entry.read = true;
  publish(key, { loading: true });
  // A seeded read takes the data lock from the record page's payload and sends
  // nothing (the open stays one request, objectstack#27627). A read of the
  // hook's own sends the data lock read beside the approvals reads wherever an
  // adapter is mounted, approvals routes served or not (ADR-0162 D9).
  const dataLockRead: Promise<DataRecordLock | null | typeof KEEP_DATA_LOCK> = seededBy
    ? (seededBy.dataLock ? settleSeededDataLock(seededBy.dataLock) : Promise.resolve(KEEP_DATA_LOCK))
    : readsLock ? readDataLock(objectName, recordId) : Promise.resolve(KEEP_DATA_LOCK);
  // The data lock's patch, for the approvals answer to carry: both land in one
  // publish, so a closed record never draws an Edit between the two answers.
  let dataLockPublished = false;
  const dataLockPatch = async (): Promise<Partial<ApprovalsSnapshot>> => {
    const dataLock = await dataLockRead;
    dataLockPublished = true;
    return dataLock === KEEP_DATA_LOCK ? {} : { dataLock };
  };
  const promise = (async () => {
    try {
      if (approvalsOff) return;
      if (seeded) {
        // The payload asked the list, the pending row's `getRequest` and the
        // lock as one read; the rows come enriched and the lock is answered
        // whether or not a pending row decides it, so it is read as below.
        const answer = await seeded;
        const rows = answer.requests ?? [];
        const pending = rows.find((r) => r.status === 'pending');
        if (!answer.lock) recordLockAbsent = true;
        const dataLockAnswer = await dataLockPatch();
        if (latestSeq.get(key) !== seq) return;
        // Typed by the payload (`RecordPagePayload.approvals.lock`, the spec's
        // `RecordPageApprovalsSchema`): the kind rides a locked answer only.
        const lock = answer.lock;
        publish(key, {
          rows,
          available: true,
          answered: true,
          recordLock: !pending ? lock : null,
          lockSource: lock?.locked === true ? lock.lockSource ?? null : null,
          ...dataLockAnswer,
        });
        return;
      }
      const reqResp = await fetchJson<{ data: ApprovalRequestLite[] }>(
        `/approvals/requests?object=${encodeURIComponent(objectName)}&recordId=${encodeURIComponent(recordId)}`,
      );
      const rows = reqResp?.data ?? [];
      // Only the pending row can have a live tally, and only it drives the
      // header — so exactly one follow-up read, never one per row.
      const pending = rows.find((r) => r.status === 'pending');
      const full = pending ? await fetchProgressEnrichment(pending) : null;
      // A pending row the viewer can see decides the lock with its own node's
      // `lock_record`. Without one, ask the record itself (objectstack#25934):
      // the list hides a request from a non-participant, the lock does not.
      let recordLock: RecordLockAnswer | null = null;
      if (!pending && readsLock && !recordLockAbsent) {
        recordLock = entries.get(key)?.snapshot.recordLock ?? null;
        try {
          const lock = await readRecordLock(objectName, recordId);
          recordLock = recordLockAnswerOf(lock);
        } catch {
          // A read that never answered (501 without the approvals service)
          // leaves none; a failure after an answer keeps it, as the rows are.
        }
      }
      const dataLockAnswer = await dataLockPatch();
      if (latestSeq.get(key) !== seq) return;
      publish(key, {
        ...dataLockAnswer,
        rows: full ? rows.map((r) => (r === pending ? full : r)) : rows,
        available: true,
        answered: true,
        recordLock,
        // Read only when no visible pending request decides the lock. Beside
        // one, this read does not ask the door, and the kind the last answer
        // named is kept (objectstack#38841): a `refresh()` after a decision
        // that leaves the request pending does not drop a master's hold the
        // record page's read reported. The next answer that names a kind, or
        // a read with no pending request, replaces it.
        lockSource: pending
          ? entries.get(key)?.snapshot.lockSource ?? null
          : recordLock?.lockSource ?? null,
      });
    } catch (err: any) {
      if (latestSeq.get(key) !== seq) return;
      if (err?.status === 404 || err?.status === 501) {
        publish(key, { available: false, answered: false });
      }
      // Other errors are transient — silently keep last state.
    } finally {
      // Not carried by an approvals answer (none came): published on its own.
      if (!dataLockPublished) {
        const dataLock = await dataLockRead;
        if (dataLock !== KEEP_DATA_LOCK && latestSeq.get(key) === seq) publish(key, { dataLock });
      }
      if (inFlight.get(key)?.seq === seq) inFlight.delete(key);
      if (latestSeq.get(key) === seq) publish(key, { loading: false });
      if (!entries.has(key) && !inFlight.has(key)) latestSeq.delete(key);
    }
  })();
  inFlight.set(key, { seq, promise });
  return promise;
}

function subscribeKey(key: string | null, listener: () => void): () => void {
  if (key === null) return () => {};
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => {
    const current = listeners.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) listeners.delete(key);
  };
}

/**
 * ⛔ No `currentUserId` parameter (objectui#3055). It existed only to feed the
 * retired client-side `canDecide`; every remaining question about the viewer —
 * may they act, are they the submitter, may they override — is answered by the
 * server on the row itself (`viewer`, framework#3310 / objectstack-ai/objectstack#3424). A surface that
 * still needs the signed-in id for a pre-`viewer` fallback (the panel's remind)
 * reads it from `useAuth()` where it renders.
 *
 * Every instance mounted for the same object + record shares ONE read and one
 * answer (objectui#12701, see the store above).
 */
export function useRecordApprovals(
  objectName: string | undefined,
  recordId: string | undefined,
): UseRecordApprovalsResult {
  const readKey = objectName && recordId ? JSON.stringify([objectName, recordId]) : null;
  // Once this instance has seen the approvals route absent (404 / 501), it
  // asks no more, for this record or the next one it is handed: sticky state
  // for the render, mirrored into a ref the mount effect and `refresh` read.
  const [unavailable, setUnavailable] = useState(false);
  const unavailableRef = useRef(false);
  // The record lock is read only where an adapter is mounted — the console's
  // connection to an ObjectStack server; a host with none never asked it.
  const readsLock = !!useAdapter();

  const subscribe = useCallback((l: () => void) => subscribeKey(readKey, l), [readKey]);
  const getSnapshot = useCallback(
    () => (readKey === null ? INITIAL_SNAPSHOT : entries.get(readKey)?.snapshot ?? INITIAL_SNAPSHOT),
    [readKey],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  // Adjusting state while rendering, on a value the render just read — React's
  // documented alternative to an effect that only copies one value to state.
  if (!snapshot.available && !unavailable) setUnavailable(true);
  useEffect(() => {
    unavailableRef.current = unavailable;
  }, [unavailable]);

  useEffect(() => {
    if (!readKey || !objectName || !recordId) return;
    const release = holdEntry(readKey);
    const entry = entries.get(readKey);
    // Join the read on the wire, or the answer another consumer already has;
    // read only when neither exists. The entry may be new while a read is in
    // flight (StrictMode's replayed mount): that read publishes into it.
    // With the approvals routes absent, the data lock is still read.
    if (entry && !entry.read && !inFlight.has(readKey) && (!unavailableRef.current || readsLock)) {
      void startRead(readKey, objectName, recordId, readsLock, undefined, unavailableRef.current);
    } else if (entry && inFlight.has(readKey)) {
      entry.read = true;
      if (!entry.snapshot.loading) publish(readKey, { loading: true });
    }
    return release;
  }, [readKey, objectName, recordId, readsLock]);

  const refresh = useCallback(async () => {
    if (!objectName || !recordId || !readKey) return;
    if (unavailableRef.current && !readsLock) return;
    await startRead(readKey, objectName, recordId, readsLock, undefined, unavailableRef.current);
  }, [objectName, recordId, readKey, readsLock]);

  const requests = readKey === null ? EMPTY_ROWS : snapshot.rows;
  const loading = snapshot.loading;
  const available = !unavailable && snapshot.available;

  const pendingRequest = useMemo(
    () => requests.find((r) => r.status === 'pending') ?? null,
    [requests],
  );

  const sortedRequests = useMemo(
    () =>
      [...requests].sort((a, b) => {
        const at = a.submitted_at || a.completed_at || '';
        const bt = b.submitted_at || b.completed_at || '';
        return bt.localeCompare(at);
      }),
    [requests],
  );

  const latestRequest = sortedRequests[0] ?? null;

  // ⛔ No `canDecide` / `approve` / `reject` here (objectui#3055). Whether the
  // viewer may act is the SERVER's answer (`pendingRequest.viewer`), read by
  // the declared actions' own `visible` gate; recording the decision is the
  // declared `type:'api'` action's POST. A client-side second opinion on the
  // same question is what let the record page and the approvals list disagree.

  return {
    loading,
    available,
    answered: readKey !== null && snapshot.answered,
    requests: sortedRequests,
    pendingRequest,
    latestRequest,
    recordLock: readKey === null ? null : snapshot.recordLock,
    lockSource: readKey === null ? null : snapshot.lockSource,
    dataLock: readKey === null ? null : snapshot.dataLock,
    refresh,
  };
}
