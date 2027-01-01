// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/spec/contracts/approval-service
 *
 * Cross-package contract for the approval runtime. The default
 * implementation lives in `@objectstack/plugin-approvals` and is registered
 * as the `approvals` service.
 *
 * ADR-0019: approval is no longer a standalone engine. An approval is a
 * **flow node** (`type: 'approval'`) — the flow opens a request on the node
 * and suspends; a human decision finalises it and resumes the flow down the
 * matching `approve` / `reject` edge. This service owns the runtime state
 * (`sys_approval_request` / `sys_approval_action`, approver resolution, record
 * lock, status mirror) and the decision API. There is no standalone process
 * authoring type, submit, or step machinery anymore.
 */

// [Full-envelope default, commit aa4b90d9a] Every method below ADJUDICATES access, so each
// takes the complete `resolveAuthzContext` envelope rather than the six-field
// context shape this contract used to borrow from `sharing-service`
// (`SharingExecutionContext`, retired in #7218 once every implementation had
// been re-annotated). That narrow type omitted `accessible_org_ids` (the
// `group`-posture Layer 0 wall, ADR-0105 D2), `org_user_ids`, `posture`
// (ADR-0095 D2) and `tabPermissions` — see item 3 of the module doc in
// `./sharing-service.js` for the boundary and the measured consequence.
import type { ExecutionContext } from '../kernel/execution-context.zod.js';
import type { DeciderCredential } from './automation-service.js';
import type { ErrorCode } from '../api/error-code-ledger.zod.js';
import type { FlowInnerRefusal, ResumeFailureDetails } from '../api/automation-api.zod.js';
import type {
  WORK_CALENDAR_INVALID_CODE,
  WORK_CALENDAR_NOT_MAINTAINED_CODE,
  WORK_CALENDAR_UNRESOLVED_CODE,
  WorkCalendarUnresolvedReason,
} from '../data/work-calendar.js';

/**
 * [ADR-0165 D6] The mark a decision door puts on the context it hands
 * {@link IApprovalService.decide} or {@link IApprovalService.sendBack}: which
 * credential admitted the caller ({@link DeciderCredential}). The REST
 * approve, reject and revise (send-back) routes set it from the credential the
 * shared request resolver told them admitted the caller (`'session'` or
 * `'api_key'`); the action-link redemption sets `'action_link'` on the context
 * it decides as the link's approver (a link approves or rejects, so it reaches
 * `decide` only). On a decision the service passes it on beside the decider as
 * `ResumeSignal.deciderCredential`, where a session or a link ends the run's
 * agent chain and a key keeps it. On a send-back a session or a link ends the
 * chain too and is passed on as `ResumeSignal.chainEndedBy`; a key keeps the
 * chain and is passed on as neither (see {@link IApprovalService.sendBack}).
 *
 * A host that writes its own decision or send-back door marks the context it
 * hands the service the same way, from the credential that admitted its
 * caller. A door that does not mark it ends no chain: its decisions and
 * send-backs keep the run's agent chain, so a person who sends a draft back
 * through it does not free the run to start the agent that wrote the draft.
 *
 * Server-set, never read from a request: it is a symbol-keyed property, and no
 * transport produces a symbol key, so a body cannot name one. A context that
 * carries no mark tells the service nothing, and the chain is kept. The
 * service names no credential for a decider that is an AI service account or
 * acts through an OAuth-delegated agent: neither is a person's decision.
 */
export const APPROVAL_DECIDER_CREDENTIAL: unique symbol = Symbol.for('objectstack.approvals.decision.deciderCredential');

/** A decision context that may carry {@link APPROVAL_DECIDER_CREDENTIAL}. */
export type ApprovalDecisionContext = ExecutionContext & { [APPROVAL_DECIDER_CREDENTIAL]?: DeciderCredential };

/**
 * Lifecycle states of an approval request, in the order the
 * `sys_approval_request.status` select presents them.
 *
 * A VALUE, not only a type, so `plugin-approvals` can spread it into that select
 * rather than re-typing the list (#3786). It used to be a bare union under a
 * "keep in sync with the `sys_approval_request` status select" comment, with the
 * plugin holding the second copy. The two agreed — but nothing made them, and
 * both directions of drift fail quietly: a status the column accepts and the
 * contract omits is invisible to every consumer typed against the contract,
 * while one the contract declares and the column rejects surfaces only at write
 * time, on whichever tenant first reaches that transition.
 *
 * `returned` (ADR-0044): the approver sent the request back for revision —
 * terminal for THIS request/round; the flow walks the `revise` edge to a wait
 * point, and a later resubmit opens a fresh `pending` request (next round).
 * Distinct from `recalled` (submitter-initiated withdrawal).
 *
 * `cancelled` (#13568): the platform voided a pending request because the thing
 * it was about stopped existing — nobody decided it and nobody withdrew it.
 * Terminal, and deliberately its own state rather than a re-use of `recalled`:
 * a recall is an ACT by the submitter, and reporting a platform-initiated void
 * as one attributes a withdrawal to a person who never performed it. The
 * machine-readable cause rides {@link APPROVAL_CANCEL_REASONS} on the row, so
 * the vocabulary here does not have to grow a state per cause.
 */
export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'recalled',
  'returned',
  'cancelled',
] as const;

/** Lifecycle state of an approval request — derived from {@link APPROVAL_STATUSES}. */
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/**
 * The most record ids one {@link IApprovalService.getRecordLocks} call — and
 * one `POST {basePath}/approvals/records/:object/locks` request — carries. A
 * longer list is refused whole (`400 VALIDATION_ERROR`), never truncated; a
 * caller with more rows sends them in batches under it. The same cap as the
 * record-grained explain batch, so a list page that asks both questions splits
 * its rows the same way.
 */
export const APPROVAL_RECORD_LOCKS_MAX_RECORD_IDS = 200;

/**
 * Authored English display label for each {@link APPROVAL_STATUSES} entry —
 * what an English reader sees in the `sys_approval_request.status` select,
 * badges, and the Approvals Inbox (#8543).
 *
 * These five strings used to live ONLY in `plugin-approvals`' generated `en`
 * bundle (#7232 humanized them there), which made the bundle the sole home of
 * deliberately-authored English — exactly what broke the "`en` is a copy of
 * the source" invariant the i18n extractor's default-locale channel relies on.
 * Promoting them here puts English in one place: the column derives its option
 * labels from this map (never re-typed at the column — #3786's rule extended
 * to labels), and the `en` bundle is regenerated from it verbatim.
 *
 * `satisfies` is exhaustive in both directions: a status added to
 * {@link APPROVAL_STATUSES} without a label — or a label for a status the
 * vocabulary dropped — fails to compile.
 */
export const APPROVAL_STATUS_LABELS = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  recalled: 'Recalled',
  returned: 'Returned',
  cancelled: 'Cancelled',
} as const satisfies Record<ApprovalStatus, string>;

/**
 * Why a request reached {@link APPROVAL_STATUSES}' `cancelled` — the
 * machine-readable half of a platform-initiated void (#13568, maintainer
 * ruling 2026-08-31).
 *
 * A VALUE for the same reason as {@link APPROVAL_STATUSES}, and a VOCABULARY
 * rather than free text because the reason has a consumer that is not a human
 * reader: the inbox and the tombstone presentation branch on WHY a row is
 * cancelled, and `sys_approval_action.comment` — the only other place the
 * cause could have ridden — is submitter/approver prose that no client can
 * narrow. A free-text reason on a shipped audit row is the declared-≠-enforced
 * shape PD #10 exists to refuse.
 *
 * One entry today, and the vocabulary still earns its keep: the ruling asked
 * for a reason "class", so the next platform-initiated cancellation cause
 * extends THIS list instead of minting a second terminal status for itself.
 *
 * `record_deleted`: the record the request was about was deleted while the
 * request was still `pending`. The row is kept as audit evidence — it records
 * that an approval was opened and never decided — but it leaves the pending
 * count and the inbox's default view, because there is nothing left to decide.
 */
export const APPROVAL_CANCEL_REASONS = [
  'record_deleted',
] as const;

/** Why a request was cancelled — derived from {@link APPROVAL_CANCEL_REASONS}. */
export type ApprovalCancelReason = (typeof APPROVAL_CANCEL_REASONS)[number];

/**
 * Authored English display label per {@link APPROVAL_CANCEL_REASONS} entry —
 * same contract-first shape as {@link APPROVAL_STATUS_LABELS}: the
 * `sys_approval_request.cancel_reason` column derives its option labels from
 * this map and never re-types them, so the `en` bundle regenerates from the
 * contract's own text.
 *
 * `satisfies` is exhaustive in both directions.
 */
export const APPROVAL_CANCEL_REASON_LABELS = {
  record_deleted: 'Related record deleted',
} as const satisfies Record<ApprovalCancelReason, string>;

/** Live request row. */
export interface ApprovalRequestRow {
  id: string;
  /**
   * Tenancy placement stamp (#10331): the organization the request belongs
   * to. `plugin-approvals` writes it on the inserted `sys_approval_request`
   * row at submit time — resolved as
   * `context.organizationId ?? context.tenantId ?? input.organizationId ?? null`
   * — and its read mapping (`rowFromRequest`) returns it on every service
   * read. The field was always on the wire; this declaration types it so
   * consumers (and tests pinning org placement) read it without casting past
   * the contract.
   *
   * Optional-nullable: rows written before the stamp existed carry no value,
   * and a submit whose context resolves no org stamps `null` — "owned by no
   * organization", which org-scoped reads serve to a member of any
   * organization rather than of one.
   */
  organization_id?: string | null;
  /** Origin of the request — `flow:<flowName|nodeId>` for node-driven approvals. */
  process_name: string;
  object_name: string;
  record_id: string;
  submitter_id?: string;
  submitter_comment?: string;
  status: ApprovalStatus;
  /**
   * Why the request was cancelled (#13568) — present only on rows whose
   * {@link ApprovalRequestRow.status} is `cancelled`, absent everywhere else.
   *
   * Optional-nullable rather than required-on-cancelled because a TypeScript
   * optional cannot be conditioned on a sibling's value, and because a row
   * written before this column existed carries no value: absent reads as "not
   * recorded", never as "cancelled for no reason".
   */
  cancel_reason?: ApprovalCancelReason | null;
  /** The flow node id that opened the request (mirrors `flow_node_id`). */
  current_step?: string;
  current_step_index?: number;
  pending_approvers?: string[];
  /**
   * The request's record snapshot (`sys_approval_request.payload_json`): the
   * run's own copy of the record, taken when the run started and the same on
   * every request of the run. At a later step or a later round it is NOT what
   * the record held as that request opened; {@link ApprovalRequestRow.opening_reading}
   * is (ADR-0019 R3). Served under the reader's field-level redaction.
   * Absent as served, with {@link ApprovalRequestRow.payload_withheld}, where
   * the reader's field answer cannot be had for now; a system read is served
   * it whole.
   */
  payload?: unknown;
  /**
   * `true` when the values this request holds of its record are not served to
   * this reader for now: a field-visibility service is installed but cannot
   * say which fields of the record the reader may see. The snapshot
   * ({@link ApprovalRequestRow.payload}), every member derived from it
   * (`payload_display`, `payload_labels`, a title picked from it) and the
   * prior values and readings are then absent, and a client says the values
   * are unavailable rather than rendering an empty record. Also `true` on the row
   * alone, as a colleague who may recall the request but not read it is served
   * it (`viewer.can_recall_as_editor`). Absent whenever any
   * of them is served, and on a system read.
   */
  payload_withheld?: true;
  /**
   * The prior values the request holds (ADR-0019 R3,
   * `sys_approval_request.prior_values_json`): for each field the save that
   * started the approval's run changed, the value it held before that save,
   * grown by the fields a revision first changed (R8). Every request of the
   * approval carries the same originals, and a value once held never changes.
   *
   * Three readings, kept apart:
   *  - an object: the set; `{}` is an update that changed no field of the set's
   *    kind;
   *  - `null`: the request holds no prior values, a recorded fact. The run was
   *    not started by an update of this record: a create, a manual submit, an
   *    action, an API call or a schedule started it;
   *  - absent: not recorded. The request was opened before requests recorded
   *    them, or they could not be read as it opened.
   *
   * Served under the reader's field-level redaction, by the answer
   * {@link ApprovalRequestRow.payload} is narrowed by: as served, `{}` is also
   * a set every field of which is withheld from this reader. Withheld, absent
   * as served, whenever the reader's field answer is unavailable; a system
   * read is served it whole.
   */
  prior_values?: Record<string, unknown> | null;
  /**
   * Which of {@link ApprovalRequestRow.prior_values} were first read as a
   * request of the approval was sent back (ADR-0019 R8), as field names: the
   * save that started the run left such a field alone, and a revision changed
   * it. Its value before that save is the one {@link ApprovalRequestRow.payload}
   * holds, which can differ from its prior value where a step of the flow wrote
   * it in between. Every prior value not named here is the value before the save.
   *
   * `[]`: no prior value was read at a send-back, or, as served, every one
   * that was is withheld from this reader. Absent: not recorded, on a
   * request whose approval began before requests recorded the names, and where
   * `prior_values` is `null` or absent. Narrowed to the fields the reader may
   * read, and withheld, as `prior_values` is.
   */
  prior_values_from_send_back?: string[];
  /**
   * The record as this request opened (ADR-0019 R3): a reading of the stored
   * record taken at the opening, of the fields the prior values may hold.
   * Kept on every request, also one that holds no prior values. At a later
   * step or a later round it is what was submitted for this request, which
   * {@link ApprovalRequestRow.payload} is not. Absent on a request opened
   * before requests recorded it, and where the record could not be read as
   * the request opened. Served under the reader's field-level redaction, by
   * the answer {@link ApprovalRequestRow.payload} is narrowed by; withheld
   * whenever the reader's field answer is unavailable; a system read is
   * served it whole.
   */
  opening_reading?: Record<string, unknown>;
  /**
   * The record as this request was sent back for revision (ADR-0019 R8): the
   * reading taken as the revise window opened. Present only on a request that
   * was sent back. Served under the reader's field-level redaction, by the
   * answer {@link ApprovalRequestRow.payload} is narrowed by; withheld
   * whenever the reader's field answer is unavailable; a system read is
   * served it whole.
   */
  send_back_reading?: Record<string, unknown>;
  /** ADR-0019 correlation: the suspended flow run this request belongs to. */
  flow_run_id?: string;
  flow_node_id?: string;
  /**
   * #3447 P2: the node's author-declared decision-output keys
   * (`config.decisionOutputs`), surfaced from the config snapshot so a
   * decision UI can render one input per key and POST `outputs` with the
   * decision. Absent when the node declares none. Kept as the bare KEY list
   * for version skew — an older console renders these as text inputs.
   */
  decision_outputs?: string[];
  /**
   * #3447 P2 follow-up: the normalized TYPED declarations behind
   * `decision_outputs` — `{ key, label?, type?, multiple? }` — so a
   * picker-aware decision UI renders a sys_user / department / position /
   * team record picker (id values; `multiple` → id array) instead of free
   * text. Always parallel to `decision_outputs`; consumers prefer this and
   * fall back to the key list.
   */
  decision_output_defs?: Array<{
    key: string;
    label?: string;
    type?: 'text' | 'user' | 'department' | 'position' | 'team';
    multiple?: boolean;
    /**
     * The approver must supply this one to APPROVE (objectui#2955) — enforced
     * by `decide()`, so a decision UI should block the approve action on a
     * blank value rather than letting the server reject the round trip.
     * Never enforced on reject.
     */
    required?: boolean;
  }>;
  completed_at?: string;
  created_at?: string;
  updated_at?: string;
  /**
   * When the request was opened. Alias of `created_at` — the row is created
   * at submission time. Kept as its own field so inbox clients have a stable
   * name that survives any future split between row-creation and submission.
   */
  submitted_at?: string;
  // ── Display enrichment (inbox-facing; resolved by the service) ─────
  /**
   * Human label of the originating flow (e.g. "Project Budget Approval"), in
   * the READER's locale: the translation `flows.<flow>.label` picked through
   * the deployment's i18n service in the read's `ExecutionContext.locale`,
   * falling back to the stored snapshot, the flow's authored label as it stood
   * when the request opened (`sys_approval_request.process_label`, else the
   * humanized flow name when no label was authored). A read with no
   * locale, with no i18n service, or whose pack holds no entry is served the
   * snapshot. Picked on the rows this service returns (`listRequests`,
   * `getRequest`, and the request a decision or other write echoes); the
   * stored column is never rewritten, so the generic data door and the list
   * views over `sys_approval_request` serve the snapshot.
   */
  process_label?: string;
  /**
   * Human label of the approval step / node (e.g. "Manager Review"), in the
   * READER's locale: the translation `flows.<flow>.approvals.<node_id>.label`
   * picked the way {@link ApprovalRequestRow.process_label} is, falling back
   * to the stored snapshot, the Approval node's authored label as it stood
   * when the request reached the step (`sys_approval_request.current_step_label`).
   * Always the same value as {@link ApprovalRequestRow.current_step_label}.
   */
  step_label?: string;
  /**
   * The step's label under the declared column's own name,
   * `sys_approval_request.current_step_label`: the value
   * {@link ApprovalRequestRow.step_label} carries, in the reader's locale and
   * falling back to the column's stored snapshot (the Approval node's
   * authored label as it stood when the request reached the step). The column
   * itself is never rewritten by a read. Served so a page bound to
   * `sys_approval_request` can list the step by its label. Such a page names
   * the object's declared fields, and `step_label` is not one, so without this
   * member it can list only `current_step`, the node's machine id.
   *
   * Declared ahead of its producer: plugin-approvals' `rowFromRequest` serves
   * it from #24281 on, the card this declaration unblocks. `step_label` stays
   * for its existing readers.
   */
  current_step_label?: string;
  /** Display name of the target record (its name/title field), when resolvable. */
  record_title?: string;
  /** Display name of the submitter (`sys_user.name`), when resolvable. */
  submitter_name?: string;
  /**
   * Display name of the request's organization (`sys_organization.name`),
   * served only on a row OUTSIDE the reader's current organization — a
   * platform administrators' request another organization opened, which the
   * reader reaches through platform standing (ruling 7626577500, letter A on
   * objectstack#34409). Absent on every row of the reader's own organization,
   * and when the organization has no name to serve.
   */
  organization_name?: string;
  /**
   * Label of the target object (e.g. "Project" for `showcase_project`), in the
   * READER's locale: the translation `objects.<object>.label` picked the way
   * {@link ApprovalRequestRow.process_label} is, falling back to the object's
   * schema label.
   */
  object_label?: string;
  /**
   * Display names for user-id entries in `pending_approvers`
   * (id → `sys_user.name`). Emails and `role:<r>` entries are not mapped —
   * they are already human-readable.
   */
  pending_approver_names?: Record<string, string>;
  /**
   * Group membership of each STILL-PENDING approver, for `per_group` (会签)
   * requests only (objectui#2807). Maps an approver id in `pending_approvers`
   * to the group key(s) it fills — e.g. `{ "u_devadmin": ["finance", "legal"] }`
   * — so a client can label each "waiting on" chip with the group it represents
   * instead of showing duplicate, context-free names. Resolved from the same
   * open-time `__approverGroups` snapshot the `decision_progress` groups use, so
   * the two never disagree. Absent for non-`per_group` behaviors and for slots
   * whose group was synthetic (unnamed). Display-only.
   */
  pending_approver_groups?: Record<string, string[]>;
  /**
   * The approver each STILL-PENDING slot was expanded from, for a slot a
   * `queue` or `position` approver opened when the step opened. Maps an id in
   * `pending_approvers` to the approver reference(s) it came from — e.g.
   * `{ "u7": ["queue:billing"], "u9": ["position:sales_manager"] }` — so a
   * client can say which queue or position each listed person stands for.
   * Resolved from the open-time snapshot, the membership at node entry. Absent
   * when no pending slot has an origin: a person named outright, a literal
   * `position:<name>` slot (it names itself), a slot reassigned to someone the
   * step never expanded to, and a request opened before the snapshot existed.
   * Keyed by the slot's address, which for an expanded slot is the person's
   * id: a person holding two slots (named outright and also a queue member)
   * reads the queue on both, and a slot reassigned to a person the step did
   * expand to reads that person's open-time origin. A `queue` reference
   * carries the bare name the step wrote, read from the step's flow package
   * (ADR-0150 D3); its label is {@link ApprovalRequestRow.pending_approver_origin_labels}.
   * Display-only.
   */
  pending_approver_origins?: Record<string, string[]>;
  /**
   * The label of each `queue` reference in
   * {@link ApprovalRequestRow.pending_approver_origins}, as the queue service
   * resolved the name for the step when it opened — at the step's flow
   * package and directory organization (ADR-0150 D3), so a queue name two
   * packages ship labels as the queue the members came from. Maps a reference
   * to its label — e.g. `{ "queue:billing": "Billing Desk" }`. A reference
   * with no entry has no resolved label (no resolver, a failed read, or one
   * bare name resolving to two queues on one step); a client then reads the
   * name, never another queue's label. A declared queue's label is served in
   * the reader's language when the language pack carries `queues.<name>.label`
   * and one package declares the name; otherwise the recorded label stands.
   * Absent when no served reference has one. Display-only.
   */
  pending_approver_origin_labels?: Record<string, string>;
  /**
   * Display values for lookup fields in `payload` (field key → referenced
   * record's display name), so inbox summaries never show foreign-key ids.
   */
  payload_display?: Record<string, string>;
  /**
   * Display labels for `payload` fields (field key → target object's field
   * label), so inbox summaries show the human field name (e.g. "考核状态")
   * instead of a title-cased machine key ("Assessment Status"). Resolved from
   * the target object's schema — for a single-locale project the schema label
   * IS the localized string; symmetric with `payload_display` (which resolves
   * the values). Absent keys fall back to the client's prettified key.
   */
  payload_labels?: Record<string, string>;
  /**
   * SLA deadline, when the node config carries `escalation.timeoutHours`: the
   * instant the escalation sweep acts on, computed by the same function the
   * sweep uses. Under `escalation.clock: 'wall_clock'` it is `created_at +
   * timeoutHours` elapsed hours; under `'working_time'` it is `timeoutHours`
   * working hours after `created_at` on the escalation's working calendar,
   * recomputed on every read (ADR-0157 D12). Absent when the calendar cannot
   * count it; {@link ApprovalRequestRow.sla_due_refusal} then says why.
   */
  sla_due_at?: string;
  /**
   * [ADR-0157 D9] Why a `working_time` escalation has no `sla_due_at`: its
   * working calendar cannot count the deadline. The sweep does not escalate the
   * request and tries again on its next pass, so once an administrator fixes
   * the calendar the deadline returns with no other step. `code` is the
   * calendar refusal's ledger code; `reason` (on `ERR_WORK_CALENDAR_UNRESOLVED`)
   * says which resolution step failed; `date` (on
   * `ERR_WORK_CALENDAR_NOT_MAINTAINED`) is the day the calendar is not
   * maintained for; `message` is the refusal's own English sentence. Absent
   * whenever `sla_due_at` is present, and on every `wall_clock` escalation.
   */
  sla_due_refusal?: {
    code: typeof WORK_CALENDAR_UNRESOLVED_CODE | typeof WORK_CALENDAR_NOT_MAINTAINED_CODE | typeof WORK_CALENDAR_INVALID_CODE;
    reason?: WorkCalendarUnresolvedReason;
    calendar?: string;
    date?: string;
    message: string;
  };
  /**
   * The owning flow's approval steps in graph order, for progress display
   * (resolved on single-request reads when the automation engine is
   * attached). `state` is relative to this request's node.
   *
   * It is ONE trunk of the graph: the walk from the start node takes the
   * `approve` edge, else the `true` edge, else the first edge, at every node.
   * It is not the route this request takes past a decision: a request a
   * decision sent down another branch is not on it, and every entry then reads
   * `upcoming`. A step line draws {@link ApprovalRequestRow.flow_route}, never
   * this.
   */
  flow_steps?: Array<{ id: string; label: string; state: 'done' | 'current' | 'upcoming' }>;
  /**
   * This request's own route through its flow, for its step line (resolved on
   * single-request reads, beside {@link ApprovalRequestRow.flow_steps}, when
   * the request belongs to a flow run and the automation engine is attached).
   * No step on it is guessed:
   *
   * - `done` steps are the approval steps the request's flow run has already
   *   passed, read off the run's own request rows: an earlier request of the
   *   same `flow_run_id`, on another node, `approved`. They come in the order
   *   the run opened them; a step approved in several rounds is listed once,
   *   at its latest round.
   * - Then this request's own node: `done` once approved, else `current`
   *   (as `flow_steps` marks it).
   * - `upcoming` steps follow only for a PENDING request, and only as far as
   *   the flow's graph alone decides them when each step approves: from this
   *   node's `approve` edge on, through nodes with exactly one out-edge and no
   *   condition. The walk stops at the first branch it cannot decide without
   *   the run's data or a later decision: a `decision`, a conditioned edge,
   *   several out-edges, a loop back, or a node that runs other nodes
   *   (`subflow`, `map`, `loop`).
   *
   * `ahead` says what lies past the last step listed:
   *
   * - `end` — the walk reached the flow's end: nothing else is approved on
   *   this route.
   * - `undecided` — the walk stopped at a branch this request has not decided
   *   yet. Steps past it are not listed, and the trunk is never listed in
   *   their place.
   * - `decided` — the request is decided, so nothing past it is walked. The
   *   steps its run reached next are the later requests' own routes;
   *   `outcome` says where the record's approval stands now.
   */
  flow_route?: {
    steps: Array<{ id: string; label: string; state: 'done' | 'current' | 'upcoming' }>;
    ahead: 'end' | 'undecided' | 'decided';
    /**
     * Where the record's approval stands after this request, on a decided
     * request only (`ahead: 'decided'`), read off the request's flow run and
     * never guessed:
     *
     * - `step` — the run's latest request, when that is a later one than
     *   this request: a request of the same `flow_run_id` opened after this
     *   one was decided, on any node (a later round of this request's own node
     *   too). A request of the run opened while this one was still pending (a
     *   node that fans out to two approval steps) is not a later one. A
     *   pending one wins over a decided one. Absent when no later request was
     *   opened in that run, so the approval stands at this request as far as
     *   the run's own requests tell. A request a `subflow` body or a `map`
     *   item opens belongs to a child run (its own `flow_run_id`) and is not
     *   among them; see `ended`.
     * - `status` — that latest request's status (this request's own when
     *   `step` is absent). `pending` with a `step`: the approval went on to
     *   that step and waits on its decision.
     * - `ended` — `true` only when the record's approval is known to have
     *   stopped: the request's run is a root run (not a `subflow` body or a
     *   `map` item, whose end is not the approval's: the parent run goes on),
     *   the flow body the run ran holds no `subflow` or `map` node anywhere,
     *   its regions included (a child run started from it may have opened
     *   requests, after this one too, that the run's own requests do not
     *   show), and the run has stopped for good. The body the run ran is
     *   known only by its content: the run's durable record names the
     *   content checksum of the body it ran, and the body armed now has the
     *   same checksum. A restart, another server, or the same content
     *   registered again keeps the answer; a body armed now with other
     *   content (an edit, a rollback, an edit one server received before or
     *   after another) is never judged in the run's place, however its
     *   registration is timed. When `status` is not `pending`, it is then the
     *   last decision the record's approval took. `false` means "not known to
     *   have stopped": the run is still going, is a child run, ran a body that
     *   can start a child run, ran a body other than the one armed now,
     *   recorded no checksum (it finished before runs kept one, its body could
     *   not be hashed, it was parked before runs kept one and its pause pinned
     *   none, it resumed on another body when the one it started on could no
     *   longer be found, or it failed after a resume and its record keeps the
     *   pause that resume consumed: its own resume, or a stranded descendant's
     *   whose failure consumed this run's pause too, kept as a snapshot an
     *   operator can restore or as the notice that the snapshot was too large
     *   to keep), was opened before the platform recorded which runs are root
     *   runs, or cannot be read.
     *
     * Absent when nothing past this request is known: no later request was
     * opened and the approval is not known to have ended, or several later
     * requests are pending at once (parallel steps), which no single step
     * answers. With a later request it is served even when the run cannot be
     * read, with `ended: false`.
     *
     * Audience: every reader of this request, whether or not they can read
     * the later request. It says only where the same approval went: the later
     * step's node id and label, which the route already names for the steps
     * it lists, and that request's status. It never carries the later
     * request's id, its approvers, its comments or its field values; those
     * stay behind that request's own read gate (the read-visibility tier of
     * ruling record 5299823744).
     */
    outcome?: {
      step?: { id: string; label: string };
      status: ApprovalStatus;
      ended: boolean;
    };
  };
  /**
   * ADR-0044 revision round of this request on its (run, node): 1 (or absent)
   * for the first round, 2 after one send-back-and-resubmit, … Carried in the
   * `node_config_json` snapshot (`__round`), so no schema migration.
   */
  round?: number;
  /**
   * Whether THIS node's pending request locks the target record from edits
   * (objectui#2902). Mirrors the `lockRecord` policy the record-lock
   * `beforeUpdate` hook enforces, read from the same `node_config_json`
   * snapshot the hook reads — so a client never has to guess, and never
   * disagrees with the server.
   *
   * `lockRecord` defaults to `true` (see `ApprovalNodeConfigSchema`), so this
   * is `false` only when the node explicitly opted out. Always present on a
   * service read; a client that gets `undefined` is talking to a pre-#3814
   * backend and should fail closed (assume locked) rather than offer an edit
   * the server will reject with `RECORD_LOCKED`.
   *
   * Node-scoped, not request-scoped in spirit: a flow chaining several
   * approval nodes with different policies produces one request per node, and
   * each carries its own value.
   */
  lock_record?: boolean;
  /**
   * `true` while this request waits only on the organization's administrators
   * because its step's approvers named no one (`onEmptyApprovers:
   * 'admin_rescue'`, the default, or a `'fallback'` whose `fallbackApprovers`
   * named no one either): the request is pending, and every slot still pending
   * is one of the administrators it opened on. A client says so where it says
   * which step the request waits on, so the submitter and the administrators
   * learn at the time that the step's own approvers were not found (a position
   * nobody holds, for one), and the administrators can hand the request on.
   * Why the slate named no one is the request's timeline note, in the reader's
   * language.
   *
   * Absent everywhere else: on a request whose step named someone, on a
   * decided request, once a slot still pending is not one of those
   * administrators (the request was reassigned or escalated to someone else),
   * and on a request opened before requests recorded the administrators they
   * opened on, which is never judged by guesswork. The same for every reader:
   * it says only that the step named no one, which the timeline note already
   * says to every reader of the request.
   */
  admin_rescue?: true;
  /**
   * Server-computed decision aggregation progress (#3266, single-request reads
   * of PENDING requests only). Present when the node's behavior aggregates
   * multiple approvals: `unanimous` (got/need = approvals of total),
   * `quorum` (got/need = approvals of the M threshold), `per_group`
   * (got/need = satisfied groups of total groups, plus per-group detail).
   * A group's `label` is its name in the reader's locale, present when the
   * app's translations name it; `group` is the key `pending_approver_groups`
   * uses.
   * Absent for `first_response`. Display-only — the engine's finalization
   * tally in decideNode stays authoritative.
   */
  decision_progress?: {
    behavior: 'unanimous' | 'quorum' | 'per_group';
    got: number;
    need: number;
    groups?: Array<{ group: string; label?: string; got: number; need: number; satisfied: boolean }>;
  };

  /**
   * Server-computed capability for THE CURRENT VIEWER (#3310), attached by
   * `getRequest` / `listRequests` from the caller's context. Lets a client gate
   * decision actions precisely without re-deriving identity resolution:
   * declared approver actions use `record.viewer.can_act`, submitter actions use
   * `record.viewer.is_submitter`.
   *
   * - `can_act` — the caller is a *current pending approver* (their user id is in
   *   the request's resolved `pending_approvers` while it is still `pending`).
   *   This mirrors the exact check the service uses to authorize a decision, so
   *   it is strictly more accurate than a client-side identity guess (it already
   *   reflects position/team/manager resolution baked into `pending_approvers`).
   * - `can_send_back` — `can_act`, on a step whose flow lets an approver send
   *   the request back for revision: its approval node has a `revise` out-edge
   *   into an `approval_revise` node. A `revise` edge is optional; on a step
   *   with none the send-back door refuses with `VALIDATION_FAILED`, so the
   *   Send back action reads this leaf, not `can_act`. Optional only because a
   *   server that predates it does not send it.
   * - `is_submitter` — the caller submitted the request.
   * - `can_override` (#3424) — the caller is a platform/tenant admin who may act
   *   on a *pending* request (approve / reject / reassign / recall it) despite
   *   holding no approver slot. The in-product recovery path for an approval
   *   routed to an unstaffed position, or whose approvers have all since left,
   *   which would otherwise leave the request undecidable and the record locked
   *   forever. Clients OR it into the decision actions' `visible` gate; the
   *   service re-checks the same privilege before applying any override. The
   *   override never APPROVES a request the caller submitted, so the approve
   *   lever reads `can_override_approve` instead.
   * - `can_override_approve` — `can_override`, except on a request the caller
   *   submitted: the override never approves its actor's own request, and the
   *   approve door refuses one with `403 FORBIDDEN`. Added beside
   *   `can_override`, which keeps its meaning for reject / reassign / recall.
   *   Optional only because a server that predates it does not send it.
   * - `reassign_refused_user_id` — the user id the reassign door refuses as
   *   this caller's reassign target right now, or `null` when it refuses no
   *   one by that rule (maintainer ruling 7722908200,
   *   「D 服务端给出「不能转给谁」」). It is the request's submitter on a
   *   pending request when the current step sets `excludeSubmitter: true`, or
   *   when the caller may reassign only through the administrator override
   *   (`can_override` and not `can_act`) — the two rules by which the door
   *   refuses a reassign to the submitter. A user id is all a person picker
   *   can offer, so this is all it covers: the door also refuses a position
   *   only the submitter holds, the submitter's email, and — when the override
   *   actor IS the submitter — any position they hold, and none of those is a
   *   person the picker lists. Optional only because a server that predates
   *   it does not send it.
   * - `reassign_refused_user_ids` — every user id the reassign door refuses as
   *   this caller's target right now by a rule about the REQUEST, each once:
   *   `reassign_refused_user_id` when it names someone, and the people already
   *   on the pending slate, whom the door refuses as "already a pending
   *   approver" (the caller's own id included while they hold a slot by it).
   *   For a caller who may reassign (`can_act` or `can_override`) it also names
   *   the people the step's `excludeUsersInFields` keeps from approving, whom
   *   the door refuses too; any other caller is not told of them.
   *   Always a list: empty when it refuses no one, and on a request that is no
   *   longer pending. The Reassign action's picker filters `id notIn` it
   *   (`{ $record: 'viewer.reassign_refused_user_ids' }`), so an empty list
   *   leaves every user offered. A slate entry that is not a user id (an
   *   email, a `position:<name>`) is not in it: the picker lists people by id,
   *   and the door compares the target with the slate as written. Nor is a
   *   person the door refuses because they are not a current member of the
   *   request's organization: that is a rule about the directory. It does not
   *   cover the door's directory refusals (an unknown user, or one who belongs
   *   to other organizations only). The door judges every reassign again.
   *   Optional only because a server that predates it does not send it.
   * - `superseded` — true on a `returned` request when the newest request on
   *   its flow run by `created_at` is another one (the next round a resubmit
   *   opened, or a later step's request); `false` on every other row, of any
   *   status, even when a later request exists on its run. The recall and
   *   resubmit doors refuse such a request with `INVALID_STATE`, by the same
   *   read, so the Recall and Resubmit actions read it to hide themselves.
   *   Optional only because a server that predates it does not send it.
   * - `can_recall_as_editor` — true on a `pending` request whose step says
   *   `recallBy: 'record_editors'`, for a person who did not submit it and may
   *   edit its record: the recall door admits them. Computed by the door's own
   *   rule, on a request read by id and on a list of ONE record
   *   (`listRequests` with `object` and `recordId`); a list that names no
   *   record, the inbox, serves `false` without asking. Optional only because
   *   a server that predates it does not send it.
   * - `named_approvers_only` — true while the request waits at a step that sets
   *   `namedApproversOnly: true`. `can_override` and `can_override_approve` are
   *   `false` there, the reassign door refuses the approvers, and the recall
   *   door refuses everyone, the submitter included. `false` on a request that
   *   is not pending. Optional only because a server that predates it does not
   *   send it.
   * - `can_decide_as_standby` — the caller holds no place among the pending
   *   approvers, and the step names them in `standbyApprovers`: they may
   *   approve and reject the pending request, and nothing else. Optional only
   *   because a server that predates it does not send it.
   * - `can_override_reassign` — on a step with `namedApproversOnly`, the caller
   *   is an administrator and nobody the step names can decide the request any
   *   more, so the reassign door lets them hand it to another person, never to
   *   themselves. Also true for an administrator on the slate because the step
   *   found nobody: their `can_act` is `false`, they hand the request on.
   *   `false` wherever `can_override` already says so. Asked on a request read
   *   by id and on a list of ONE record (`listRequests` with `object` and
   *   `recordId`); a list that names no record, the inbox, serves `true` only
   *   to an administrator on the slate of a request with no stand-by approver,
   *   and asks for nobody else. Optional only because a server that predates
   *   it does not send it.
   *
   * A caller who sees a request only through that rule is served its row
   * alone: `payload`, the record's title and every value read from the record
   * are left out ({@link ApprovalRequestRow.payload_withheld} is `true`), its
   * history is served empty, and its files and every door but the recall
   * answer as for a request the caller may not read.
   *
   * Absent when the row is surfaced outside a service read with a user context
   * (e.g. a raw data-API grid); a `record.viewer.*` predicate then fails closed.
   */
  viewer?: {
    can_act: boolean;
    can_send_back?: boolean;
    is_submitter: boolean;
    can_override: boolean;
    can_override_approve?: boolean;
    reassign_refused_user_id?: string | null;
    reassign_refused_user_ids?: string[];
    superseded?: boolean;
    can_recall_as_editor?: boolean;
    named_approvers_only?: boolean;
    can_decide_as_standby?: boolean;
    can_override_reassign?: boolean;
  };
}

/**
 * Kinds of entries on a request's audit trail, in the order the
 * `sys_approval_action.action` select presents them.
 *
 * A VALUE for the same reason as {@link APPROVAL_STATUSES}: `plugin-approvals`
 * spreads it into that select instead of holding a twelfth-entry copy of it
 * (#3786). Twelve hand-matched strings across a package boundary is the widest
 * of the sweep's remaining copies, and an audit vocabulary is the worst place
 * for a silent gap — a kind the column accepts but the contract omits produces
 * rows no typed consumer can narrow, and the audit trail is exactly what gets
 * read back when someone asks what happened.
 *
 * Only some entries need explaining; the first five are self-describing:
 *   reassign       a pending approver handed their slot to someone else
 *   remind         the submitter nudged the pending approvers
 *   request_info   an approver asked for more information (request stays pending)
 *   comment        a free-form reply on the thread (submitter or approver)
 *   revise         ADR-0044: sent back for revision (request finalizes `returned`)
 *   resubmit       ADR-0044: resubmitted after rework (the next round opens with
 *                  its own `submit`)
 *   ooo_substitute #1322 M1: an out-of-office approver's slot was auto-rerouted
 *                  to their delegate at resolution time
 *   cancel         #13568: the PLATFORM voided a pending request — nobody
 *                  decided it and nobody withdrew it. The only kind with no
 *                  human actor (`actor_id` is null on it, by construction),
 *                  which is exactly why it must not be recorded as `recall`:
 *                  that would file a submitter withdrawal nobody performed.
 *                  The cause rides `sys_approval_request.cancel_reason`
 *                  ({@link APPROVAL_CANCEL_REASONS}).
 *   restore        ADR-0019 amendment R5: the platform put the record back to
 *                  its values before the save that started the approval, as a
 *                  request ended without its approval (a reject, a recall, an
 *                  abandonment). No actor (the row above it carries the person
 *                  who rejected or recalled); the fields put back and skipped
 *                  ride {@link ApprovalActionRow.restore}; on a refusal,
 *                  `comment` holds a fixed sentence for its cause (a rule or
 *                  a hook of the app, or one of the platform's three), with
 *                  the rule's name where the refusal names one.
 *
 * `reassign` / `remind` / `request_info` / `comment` / `ooo_substitute` are
 * thread interactions and never move the flow; `revise` / `resubmit` do.
 * `cancel` moves nothing either — it records that the request stopped being
 * decidable.
 */
export const APPROVAL_ACTION_KINDS = [
  'submit',
  'approve',
  'reject',
  'recall',
  'escalate',
  'reassign',
  'remind',
  'request_info',
  'comment',
  'revise',
  'resubmit',
  'ooo_substitute',
  'cancel',
  'restore',
] as const;

/** Kinds of entries on a request's audit trail — derived from {@link APPROVAL_ACTION_KINDS}. */
export type ApprovalActionKind = (typeof APPROVAL_ACTION_KINDS)[number];

/**
 * Authored English display label for each {@link APPROVAL_ACTION_KINDS} entry —
 * what an English reader sees in the `sys_approval_action.action` column of a
 * request's audit trail (#8580).
 *
 * The #7232 humanization pass covered `sys_approval_request.status` and missed
 * this sibling field, so the shipped `en` bundle rendered the raw machine
 * values (`submit`, `request_info`, …) — `fieldOptionLabel` in
 * `@object-ui/i18n` falls back to the option's own label with no humanization
 * step, so what is in the bundle is what renders. Same contract-first shape as
 * {@link APPROVAL_STATUS_LABELS}: the column derives its option labels from
 * this map, and the `en` bundle is regenerated from it verbatim.
 *
 * `satisfies` is exhaustive in both directions, same as the status map.
 */
export const APPROVAL_ACTION_KIND_LABELS = {
  submit: 'Submit',
  approve: 'Approve',
  reject: 'Reject',
  recall: 'Recall',
  escalate: 'Escalate',
  reassign: 'Reassign',
  remind: 'Remind',
  request_info: 'Request Info',
  comment: 'Comment',
  revise: 'Revise',
  resubmit: 'Resubmit',
  ooo_substitute: 'Out-of-Office Substitution',
  cancel: 'Cancel',
  restore: 'Restore',
} as const satisfies Record<ApprovalActionKind, string>;

/**
 * A file attached to a decision action (#3266) — the READ shape of one
 * `sys_approval_action.attachments` entry.
 *
 * The column **stores an opaque `sys_file` id** (ADR-0104 D3: that is the
 * stored form of every media field). The name, size, MIME type and URL are not
 * stored alongside it — the ObjectQL read path resolves the id into its
 * expanded `FileValueSchema` form on the way out, and this interface is that
 * form plus the id. So a consumer gets everything it needs to label and open an
 * attachment without read access to the system `sys_file` object, while the
 * write side stays a plain id (see `ApprovalDecisionInput.attachments`).
 *
 * Field names follow the expanded form — `mimeType`, not `mime_type`.
 */
export interface ApprovalActionAttachment {
  /** The `sys_file` id — pass to `GET /storage/files/:id/url` for a signed URL. */
  id: string;
  /** Original filename, for the chip label. */
  name?: string;
  /** Stable download URL (`/api/v1/storage/files/:id`); may be relative. */
  url?: string;
  mimeType?: string;
  size?: number;
}

/** Audit row. */
export interface ApprovalActionRow {
  id: string;
  request_id: string;
  /**
   * Tenancy placement stamp (#10331), same semantics as
   * {@link ApprovalRequestRow.organization_id}: every `sys_approval_action`
   * insert site in `plugin-approvals` stamps the owning request's org (or
   * `null` when none resolved), so the persisted row always carries it.
   *
   * Read-path caveat, measured at declaration time: the service's
   * `rowFromAction` mapping does not surface it, so rows returned by
   * `listActions` currently omit the field — it is populated when a persisted
   * row is read directly off the engine (the pattern org-placement tests
   * use). Declared optional-nullable for that gap as well as for pre-stamp
   * rows.
   */
  organization_id?: string | null;
  step_name?: string;
  step_index?: number;
  action: ApprovalActionKind;
  actor_id?: string;
  comment?: string;
  /** Files attached to this action (decision attachments, #3266). */
  attachments?: ApprovalActionAttachment[];
  created_at?: string;
  /** Display name of the actor (`sys_user.name`), when resolvable. */
  actor_name?: string;
  /**
   * Structured hand-off parties on a `reassign` action: the pending-approver
   * slot that was handed over, and the address it was handed to. A
   * reassignment moves a slot, not necessarily a person, so both hold a slot
   * address in its stored spelling — a user id, an email, or a position
   * address (`position:<name>`; any other `type:value` literal a slate kept
   * is stored the same way). Like `acted_as`, neither is a `sys_user`
   * reference, and neither makes a claim about who made the move: that
   * person is `actor_id`.
   *
   * Previously the pair existed only inside a default free-text `comment`
   * (`"<from> → <to>"`), which clients could neither parse nor render
   * readably. `comment` is now pure user input; consumers render the hand-off
   * from these fields — through the `*_name` companions below where one
   * resolved, and as the address itself where none did.
   */
  reassign_from?: string;
  /** See {@link ApprovalActionRow.reassign_from}. */
  reassign_to?: string;
  /**
   * Display name of `reassign_from` (`sys_user.name`). It resolves only when
   * the address names an account: a user id, or an email an account carries.
   * A position address never resolves, so absent means "render the address".
   */
  reassign_from_name?: string;
  /** Display name of `reassign_to`; resolves as {@link ApprovalActionRow.reassign_from_name} does. */
  reassign_to_name?: string;
  /**
   * Whether the actor was admitted to this action ONLY by the privileged
   * admin-override path (#3424) — they held no slot in the request's
   * pending-approver slate (#4466).
   *
   * Before this the two were indistinguishable in the audit trail: an admin
   * overriding a properly-staffed slate wrote byte-for-byte the same row as the
   * designated approver approving normally, and the bypassed approver's later
   * `409 INVALID_STATE` was the only trace — existing only if they happened to
   * try. The platform knows at decision time (it took the override branch to
   * admit the call), so this was dropped information, not unavailable
   * information. Consumers render the distinction; the whole point of an
   * approval record is to answer "who authorized this, and were they entitled
   * to?".
   *
   * `false` means checked and NOT an override. `undefined` means the row
   * predates the column — "not recorded", which is not the same claim.
   */
  via_override?: boolean;
  /**
   * `true` when the person who decided was not among the pending approvers and
   * was admitted because the step names them in `standbyApprovers`. Written on
   * decisions; `undefined` on any other action and on a row that predates the
   * column: "not recorded".
   */
  via_standby?: boolean;
  /**
   * The pending-approver slot this action was taken as: the slot's address in
   * its stored spelling, exactly as it stood in the request's
   * `pending_approvers` when the action was admitted — a `position:<name>`
   * address (or `role:<name>`, the deprecated pre-rename spelling), an email,
   * or a user id.
   *
   * "Who acted" and "as which slot" are two facts. One holder of a position
   * can act for it, and one person can hold several slots, so the slot is
   * recorded beside the person rather than in place of them. It is what a
   * timeline shows as the capacity an approver acted in.
   *
   * It is never a person. The person who acted is `actor_id` (a `sys_user` id
   * or nothing, ADR-0118 D1). A slot addressed by a user id carries that id
   * here as the slot's address, which makes no claim about who acted.
   *
   * Absent means one of two things, and this member alone does not tell them
   * apart: the action was not admitted through a slot (a submitter's own
   * action, a system action, or an admin override — see `via_override`), or
   * the row was written before the slot was recorded. So absent alone never
   * proves that no slot was involved: "not recorded" is not the same claim.
   */
  acted_as?: string;
  /**
   * On a `restore` row (ADR-0019 amendment R5): what became of each field the
   * request held a prior value for, by field name. `restored` — the record
   * holds its value from before the triggering save; otherwise why it was
   * skipped ({@link ApprovalRestoreSkipReason}). Served by the approvals door
   * alone, narrowed to the fields the reader may read, as the snapshot is: a
   * withheld field and a field never held are the same absent member. Absent
   * on every other kind.
   */
  restore?: Record<string, 'restored' | ApprovalRestoreSkipReason>;
  /**
   * On a `restore` row (ADR-0019 amendment R5): whether the restore put back
   * no field — every field it held a prior value for was skipped, or the
   * write was refused. `false` means checked: at least one field was put back.
   *
   * Derived from the whole stored outcome, never narrowed to the reader as
   * {@link ApprovalActionRow.restore} is: it names no field, and it is the
   * fact the record's activity feed already tells every approval reader as
   * the restore's `unchanged` entry. So a reader who may read none of the
   * fields put back still learns that something was. A refused restore is
   * told apart by its `comment` (the platform writes one only on a refusal).
   *
   * `undefined` on every other kind, and on a `restore` row whose outcome
   * could not be read — "not recorded", which is not the same claim as
   * either answer (the convention of {@link ApprovalActionRow.via_override}).
   */
  restore_unchanged?: boolean;
  /**
   * On a refused `restore` row (ADR-0019 amendment R5): why the write was
   * refused, so a reader can be told it in their own language. `app` — a
   * rule or a hook of the app refused it; the platform's own three causes:
   * `unreadable`, the record could not be read; `kept_changing`, it kept
   * changing through every attempt; `unguarded`, a value to put back is one
   * no write condition can name, so the record was not written unguarded.
   *
   * Read off the row's own `comment`, the fixed English sentence the platform
   * writes for that cause, which every reader of the row is already served:
   * it names no field and no value, so it is not narrowed to the reader.
   *
   * `undefined` on every other kind, and on a `restore` row that was not
   * refused.
   */
  restore_refused_cause?: 'app' | 'unreadable' | 'kept_changing' | 'unguarded';
  /**
   * On a `restore` row refused by the app (`restore_refused_cause: 'app'`):
   * the name of the rule that refused the write, where the refusal names one,
   * so a reader can be shown which rule to look at beside the cause.
   *
   * Read off the same `comment` sentence, which already names it to every
   * reader of the row, so it is not narrowed to the reader either.
   *
   * `undefined` on every other row, and on an app refusal that named no rule.
   */
  restore_refused_rule?: string;
}

/**
 * Why a restore did not put a field back (ADR-0019 amendment R4, R5, R7):
 *  - `moved`: the field no longer held what the record held as the request
 *    opened; someone changed it while the request was pending, and the
 *    restore does not discard a change no approval judged;
 *  - `closed_value`: its prior value is one the object declares closed for
 *    that field (`closedStates`), which a restore never writes;
 *  - `not_landed`: the write ran and the field still does not hold its prior
 *    value (a `readonlyWhen` that holds drops the value without refusing).
 *
 * Where a number's unit or currency has to go back, or somebody changed it while
 * the request was pending, the number, that field and the other numbers in it
 * are one group, which goes back whole or stays whole (R4's amendment). When it
 * stays, each field named for it carries the group's one reason, also a field
 * that could go back by itself:
 *  - `moved`: one of them was changed, or no request read a value to go back to
 *    in that unit;
 *  - `closed_value`: one would have to be written to a closed value, or the
 *    engine refuses the unit or currency;
 *  - `not_landed`: one of them is locked, and nothing of the group was written.
 *
 * Where the unit or currency holds its value, each number is decided by itself,
 * and is a `closed_value` too where the engine refuses its unit or currency.
 */
export const APPROVAL_RESTORE_SKIP_REASONS = ['moved', 'closed_value', 'not_landed'] as const;

/** One of {@link APPROVAL_RESTORE_SKIP_REASONS}. */
export type ApprovalRestoreSkipReason = (typeof APPROVAL_RESTORE_SKIP_REASONS)[number];

/**
 * Why a request's prior values are not recorded (ADR-0019 amendment R3), so
 * that a transition restores nothing from a guess:
 *  - `opened_before_recording`: the request, or an earlier request of its
 *    approval, was opened before requests recorded prior values;
 *  - `unreadable`: they could not be read as the request opened.
 */
export const APPROVAL_RESTORE_NOT_RECORDED_REASONS = ['opened_before_recording', 'unreadable'] as const;

/** One of {@link APPROVAL_RESTORE_NOT_RECORDED_REASONS}. */
export type ApprovalRestoreNotRecordedReason = (typeof APPROVAL_RESTORE_NOT_RECORDED_REASONS)[number];

/**
 * What a transition that ended a request without its approval did to the
 * record (ADR-0019 amendment R4, R5): the outcome a decision, a recall or a
 * send-back that auto-rejects answers with, so the person at the door can be
 * told in one message that the request ended and whether the values were put
 * back. Field names are narrowed to the fields the caller may read, as the
 * request's snapshot is: a withheld field and a field never held are the same
 * absent member.
 *
 * Absent from the answer where the transition restores nothing: an approve, a
 * send-back, and a request with nothing to put back, because its node switches
 * the restore off (`restorePriorValues: false`) or it holds no prior values (a
 * create, a manual submit, a schedule start) or an empty set.
 *
 * Where approvals overlap on one record, the one that ends last puts back the
 * fields of all of them (ADR-0019 amendment R8, the 2026-12-22 note). So a
 * request with nothing of its own to put back carries the member too when it
 * puts back a field another approval changed, and the member is absent while
 * another approval that opened on the record since is still open.
 */
export interface ApprovalRestoreOutcome {
  /**
   * - `restored`: the write landed, or every field already held its prior
   *   value; {@link skipped} may still name fields;
   * - `refused`: a rule or a hook of the app refused the write, or one of
   *   the platform's three causes held: the record could not be read, it kept
   *   changing through three attempts, or, on an object without the
   *   `updated_at` stamp, a value to put back is one no condition can name (a
   *   list or an object), so the write was not issued unguarded; no field was
   *   put back and the transition stands. {@link refusal} says why;
   * - `unchanged`: every field was skipped; nothing was put back;
   * - `not_recorded`: the request records no prior values, so nothing was put
   *   back; {@link notRecorded} says why.
   */
  status: 'restored' | 'refused' | 'unchanged' | 'not_recorded';
  /**
   * The fields that hold the value the restore puts back: the one from before
   * the triggering save, or, where approvals overlap on the record, that of the
   * last approved one, else the earliest.
   */
  restored: string[];
  /** The fields that were not put back, each with its reason. */
  skipped: Array<{ field: string; reason: ApprovalRestoreSkipReason }>;
  /** On `refused`: the refusing rule's or hook's own message, or the platform's sentence for each of its three causes. */
  refusal?: string;
  /** On `not_recorded`: why the prior values are not recorded. */
  notRecorded?: ApprovalRestoreNotRecordedReason;
}

/** Input for a decision on an approval request. */
export interface ApprovalDecisionInput {
  decision: 'approve' | 'reject';
  actorId: string;
  /**
   * The decision's comment, recorded on the `sys_approval_action` audit row.
   * A REJECT must carry it as a non-blank string — its reason; `decide()`
   * refuses a reject whose comment is missing, blank or not a string with
   * `400 VALIDATION_ERROR` before any write. An approve keeps it optional.
   */
  comment?: string;
  /**
   * File references (already stored via the storage service) to attach to this
   * decision — e.g. a signed contract or an evidence PDF (#3266). Recorded on
   * the `sys_approval_action` audit row's `attachments` field.
   */
  attachments?: string[];
  /**
   * #3447 P2: structured outputs the approver hands to the flow with their
   * decision. Keys MUST be declared on the node's `decisionOutputs` config —
   * the author declares keys, approvers only fill values (a `screen` node's
   * trust model); a decision carrying undeclared keys is rejected, and
   * `decision` / `requestId` are reserved. Accepted outputs resume the run as
   * `<nodeId>.<key>` flow variables, where a later approval node's
   * `expression` approver can read them (`vars.<nodeId>.picked_departments`).
   *
   * An output declared `required` must carry a non-blank value on an APPROVE
   * (objectui#2955); the decision is rejected before any write otherwise. A
   * reject never requires them.
   */
  outputs?: Record<string, unknown>;
}

/**
 * The verbs a decision admission is asked about
 * ({@link ApprovalDecisionAdmission}): what a caller does through the
 * decision doors ({@link IApprovalService.decide},
 * {@link IApprovalService.sendBack}) and the recall door
 * ({@link IApprovalService.recall}) — the approver's verdicts, an `approve`
 * (or, under a co-sign behaviour, a vote toward one), a `reject` and an
 * ADR-0044 send-back (`revise`), and the withdrawal, a `recall` (ruling record
 * 7447207335, letter A). A recall is no approver's verdict, but it ends the
 * step as surely as a rejection does, so the name covers it. Spelled as the
 * {@link ApprovalActionKind} each one records: a send-back past the step's
 * revision budget records a `reject` (and resumes the reject edge), so it is
 * asked as `reject`, never as `revise`.
 *
 * ⛔ Not every end of an open request is asked. The platform's own endings
 * call no door and ask no check. Among them: deleting the record cancels its
 * pending requests (audit kind `cancel`) and cancels their run; a request
 * whose run is already over is abandoned as `recalled` with an audit row of
 * kind `recall` and no actor; and an approval's first request is voided as
 * `cancelled` when the app's own rule or hook refuses its opening, failing
 * the run at that step. None of them runs an owning node, so none can leave a
 * request recorded and then refused by its flow.
 */
export type ApprovalDecisionVerb = Extract<ApprovalActionKind, 'approve' | 'reject' | 'revise' | 'recall'>;

/**
 * What a decision admission check is asked
 * ({@link ApprovalDecisionAdmission.check}): one decision, before the approvals
 * service records any of it. Every fact is read off the pending request as
 * stored and off the decider's context — nothing here is the caller's claim.
 */
export interface ApprovalDecisionAdmissionInput {
  /** The open request the decision is about: `pending`, or `returned` for a recall from the revision window. */
  requestId: string;
  /** The name of the flow the request's approval step belongs to — the name the admission was registered under. */
  flow: string;
  /** The package the request's flow is filed under, or `null` for a flow no package holds. */
  packageId: string | null;
  /** The approval step (flow node id) the request was opened on. */
  nodeId: string | null;
  /**
   * The suspended flow run the decision would resume — or, for a recall from
   * the revision window, cancel.
   */
  runId: string | null;
  /** The object and record the request is about. */
  object: string;
  recordId: string;
  /** The request's organization, or `null` for none. */
  organizationId: string | null;
  /** Who submitted the request, or `null` when its run named no user. */
  submitterId: string | null;
  /** The decision about to be recorded. */
  decision: ApprovalDecisionVerb;
  /**
   * The person the decision would be recorded against — the user the
   * context vouches for, the value written to `sys_approval_action.actor_id`
   * — or `null` for a machine decider (the SLA sweep's auto-decision, a
   * system-context recall).
   */
  actorId: string | null;
  /**
   * `true` when the decider holds no slot on the request, is no stand-by
   * approver of the step, and is admitted only by the administrator override — the fact `sys_approval_action.via_override`
   * records. Always `false` for a send-back, which the override does not reach.
   * On a `recall` it is `true` only when the override arm admitted the
   * caller under an address that is not the request's submitter — a system
   * context or an administrator naming another actor; always `false` on a
   * `returned` request, which the override does not reach. It is judged on
   * the address, not the person: a system context naming the submitter reads
   * `false`, and an administrator who submitted the request but names another
   * of their addresses reads `true`. `false` does not mean the submitter: a
   * colleague the step's `recallBy: 'record_editors'` admits reads `false`
   * too, with {@link actorId} naming them. A recall's audit row does not record it
   * (`via_override` is written on decide and reassign rows only).
   * It is an audit fact about the arm this decision took, ⛔ not the decider's
   * standing: an override actor who reassigned the request to themselves
   * decides as a slot holder, `false` here. Judge a rule about WHO decides on
   * {@link actorId} and {@link context}.
   */
  viaOverride: boolean;
  /** The decision's comment, when the decider wrote one. */
  comment?: string;
  /** The decider's resolved execution context. */
  context: ExecutionContext;
}

/**
 * A decision admission check's refusal ({@link ApprovalDecisionAdmission.check}).
 * The door that was asked answers `403 FORBIDDEN` and itself records nothing:
 * the request stays as it was, pending, or `returned` for a recall from the
 * revision window. What a route writes around the door is on
 * {@link ApprovalDecisionAdmission}.
 */
export interface ApprovalDecisionRefusal {
  /**
   * What the decider is told, in their language: carried on the refusal as
   * its `userMessage` (`ApiErrorSchema.userMessage`). A blank or non-string
   * value is no marking — the decision is still refused, without one.
   */
  userMessage: string;
  /**
   * The rule that refused, in English, for the refusal's `error` text and the
   * operator's log. Defaults to {@link userMessage}.
   */
  message?: string;
}

/**
 * **A declared check the service that owns an approval step runs before a
 * decision on it is recorded** (ruling record 7344644972, option A).
 *
 * The approvals service records a decision — the audit row, the request's
 * terminal status, the approver index, the status mirror — and only then
 * resumes the owning flow. A rule the owning flow enforces in a node after
 * the approval therefore met a decision already recorded: it could only fail
 * the resume, which answered `500 RESUME_FAILED`, left the request reading
 * decided and told the submitter nothing. A service that owns such a rule
 * registers it here instead, keyed by the flow's name, and every decision on
 * an approval step of that flow is asked of it first.
 *
 * - **When it runs:** on every decision verb ({@link ApprovalDecisionVerb}),
 *   through every door that decides (the REST routes, the action door, the
 *   action link, the SLA sweep's auto-decision), for a slot holder and for
 *   the administrator override alike — after the service's own refusals and
 *   before the first write. A send-back is asked as what it records: `revise`,
 *   or `reject` past the step's revision budget. {@link IApprovalService.recall}
 *   is asked too, as `recall` (ruling record 7447207335, letter A), for every
 *   caller the recall admits — the submitter, a system context and the
 *   administrator override on a `pending` request, the submitter alone on a
 *   `returned` one: a withdrawal ends the step as
 *   surely as a rejection does, so the service that owns the flow decides
 *   whether it may be withdrawn, and by whom. A check written for the other
 *   verbs reads {@link ApprovalDecisionAdmissionInput.decision} and admits a
 *   `recall` it does not mean to judge.
 * - **Refusal:** {@link check} answers an {@link ApprovalDecisionRefusal}. The
 *   door that was asked answers `403 FORBIDDEN` with its `userMessage` and
 *   itself records nothing: the request stays pending (a recall from the
 *   revision window: `returned`), its approvers and the approver index are
 *   unchanged, the run stays parked and the door notifies no one.
 * - **What the routes leave behind:** the holds above are the door's
 *   (ADR-0019, the 2026-12-20 addendum). Two routes write to the request's
 *   own trail or token around it. The action link consumes its single-use
 *   token before it asks the door. When the decision fails (a refusal, or a
 *   check that throws) and the request still waits on the link's slot, the
 *   link gives the token back and can be used again; a recorded decision
 *   keeps it spent (#42847). The SLA sweep
 *   writes its `escalate` row before it asks; when its auto-decision is
 *   refused, or the check throws, it writes a `comment` row that says the
 *   automatic decision was not applied and why, then takes the `notify`
 *   action: the pending approvers and any `escalateTo` holders are told the
 *   SLA lapsed, and so is the submitter unless the step sets
 *   `notifySubmitter: false`. The request stays pending. Apart from the
 *   request, where the host runs the audit plugin, the action door's
 *   invocation audit records a refused decision or recall as it records any
 *   action call that ran and failed: one `action_invocation` row.
 * - **Admission:** {@link check} answers `undefined` (or `null`). Any other
 *   answer refuses — fail closed: a value that is not a refusal object
 *   (`false`, a string) refuses with no `userMessage`.
 * - **Failure:** a check that throws fails closed. Its throw reaches the
 *   caller as thrown — a throw declaring its own `status` and `code` answers
 *   them, any other a 5xx — and the door records nothing.
 * - **Sync or async:** {@link check} may return its answer or a promise of it.
 */
export interface ApprovalDecisionAdmission {
  /**
   * The flow whose approval steps this check guards — its `name`, as the
   * owning service registered it. Every request opened by an approval node
   * of a flow so named is asked; the check reads
   * {@link ApprovalDecisionAdmissionInput.packageId} and
   * {@link ApprovalDecisionAdmissionInput.nodeId} to narrow further.
   */
  flow: string;
  /** Judge one decision: a refusal, or `undefined` to admit it. */
  check(
    input: ApprovalDecisionAdmissionInput,
  ): ApprovalDecisionRefusal | undefined | null | Promise<ApprovalDecisionRefusal | undefined | null>;
}

/** Input for recalling (withdrawing) an undecided request. */
export interface ApprovalRecallInput {
  /**
   * The actor the recall is recorded against. On a `pending` request: the
   * submitter, a system context, a #3424 override actor, or, where the step
   * says `recallBy: 'record_editors'`, a person who may edit the record. While the
   * request waits at a step with `namedApproversOnly: true`, a system context
   * alone: the submitter and an override actor are refused. On a `returned`
   * request the submitter alone — see {@link IApprovalService.recall} for why
   * the two sets differ.
   */
  actorId: string;
  comment?: string;
}

/**
 * The machine-readable half of a resume failure, as a SUCCESS envelope tells
 * it (the #16472 family ruling — maintainer 2026-09-07, decision batch #76).
 *
 * The rule: when a resume failure is told to the caller, it is told in a
 * shape the caller can act on — a registered error code, the `runId` of the
 * run that is actually stranded, and `repairable` — and the door's status
 * code does not change because of it. A decision whose own run advanced still
 * answers success, with the failure behind it carried as an optional,
 * additive member of that success answer: {@link ApprovalRecallResult} and
 * {@link ApprovalDecisionResult} carry it as `resumeFailure`.
 *
 * Declared ONCE, by reuse. The members every carrier shares — `runId`,
 * `status`, `repairable` — ARE {@link ResumeFailureDetails}
 * (`api/automation-api.zod.ts`), the structure the automation resume door
 * already publishes inside its `400 FLOW_FAILED` `error.details` (#15221, the
 * ruling's third carrier). They are inherited here, never re-spelled, so the
 * two cannot drift. What this adds is what a success envelope
 * cannot leave to its envelope: on the resume door the registered code is the
 * answer's own `code`; on a success answer nothing else names the failure
 * class, so it rides here as {@link code}. The same holds for the refusal that stranded
 * the run (#34638): on the resume door `innerRefusal` rides beside these
 * members in `error.details` (`FlowFailureDetailsSchema`) and `userMessage`
 * at the envelope's top level, and on the decision doors' thrown
 * `RESUME_FAILED` both ride the error body (#34579); a success answer has no
 * envelope to carry either, so they ride here as {@link innerRefusal} and
 * {@link userMessage} — the same names and shapes, so a caller reads one
 * spelling on every channel.
 *
 * ⛔ Which is exactly why `ResumeFailureDetailsSchema` is NOT the reader for
 * this member. That schema declares the three shared members and none of
 * {@link code}, {@link innerRefusal} or {@link userMessage}, and it is a plain
 * non-strict `z.object`: parsing a report with it SILENTLY STRIPS all three —
 * the parse SUCCEEDS, raises no `unrecognized_keys` issue, logs nothing, and
 * hands back an object whose failure class and refusal are simply gone. The
 * one member the paragraph above calls indispensable, the code, is among
 * those the act of validating removes, and nothing in the result says so. On
 * the resume door that schema is the right reader, because there the
 * registered code rides on the `error` envelope it parses beside, and the
 * refusal pair on that envelope too; here there is no envelope, so read
 * {@link code}, {@link innerRefusal} and {@link userMessage} off the report
 * itself — the code is typed `ErrorCode`, required, and needs no parse at
 * all. Use that schema on this member to read the three shared facts if you
 * like, ⛔ never as a way to obtain the report. Both halves are measured in
 * `contracts/resume-failure-report.pin.test.ts`.
 *
 * ⛔ No new error code is minted under the ruling. `code` is typed as
 * `ErrorCode` — the ADR-0112 vocabulary `ApiErrorSchema.code` parses
 * against — so an unregistered spelling fails `tsc` instead of reaching the
 * wire; a consumer that needs a distinct code to branch is its own card, and
 * a new code is a ledger event (#16404).
 *
 * ⛔ Not `StrandedDecisionDetails` (`@objectstack/types`): that is the
 * ERROR-envelope carrier of the `decide` door's OWN strand (#13807 — the
 * thrown `RESUME_FAILED` whose `finalized` / `decision` say the decision
 * stands), and it stays exactly as it is. This structure is what a success
 * answer carries, and `finalized` / `decision` are already top-level members
 * of the results that carry it. The two share the `runId` / `repairable`
 * vocabulary through the spec declaration, on purpose — and the refusal pair
 * ({@link innerRefusal}, {@link userMessage}) by the same names and shapes.
 *
 * Two halves of ONE telling. The prose `resumeError` beside this member is
 * the human-readable half; this is the machine-readable half. A producer
 * that tells one tells both, about the same event — a strand, a lost run, a
 * composition with no engine to advance the run, or a tolerated concurrent
 * duplicate (`RESUME_IN_PROGRESS`, `repairable: false`) — so a caller
 * branches on {@link code} and {@link repairable}, never on the text.
 *
 * The absence rule, and it is load-bearing: the member is optional because
 * it is ADDITIVE, and an absent member means no report was made — a producer
 * that predates this field, a door that never resumes — never that no run is
 * stranded. A consumer may branch on presence to READ a failure; it must not
 * branch on absence to CONCLUDE health. Reading an absent discriminator as a
 * negative is #15555's false-negative class, the misreading #15358 measured.
 */
export interface ResumeFailureReport extends ResumeFailureDetails {
  /**
   * The registered error code the failure is told under (ADR-0112 ledger):
   * `RESUME_FAILED` for a run that could not be advanced,
   * `RESUME_TARGET_LOST` when the run behind the request no longer exists,
   * `RESUME_IN_PROGRESS` for the tolerated duplicate. Required here, on
   * purpose: a success answer has no envelope `code` to fall back on.
   */
  code: ErrorCode;
  /**
   * [#34638] The refusal the stranded run's next step met, when it met one —
   * the engine's own `AutomationResult.innerRefusal` (ruling B′ on #24914),
   * copied verbatim: `code` in its wire spelling, `message` the refusal's own
   * text without the node and operation prefixes. The value the decision
   * doors' thrown `RESUME_FAILED` carries since #34579 (`innerRefusal` on
   * `StrandedDecisionDetails`), told on the success channel for the strands
   * that channel reports: a recall whose own resume stranded, and a subflow
   * PARENT that stranded behind a resume that succeeded. Read the way the
   * thrown envelope reads it: a value outside the declared shape (a `code`
   * outside the closed ADR-0112 set, a `message` that is not a string) is
   * dropped, never relayed.
   *
   * Optional, and absent when the run stranded on a fault that met no refusal
   * (a crash, an unreachable store) — ⛔ never synthesised from the prose, and
   * never part of the failure class: {@link code} and {@link repairable} are
   * read the same way with or without it.
   */
  innerRefusal?: FlowInnerRefusal;
  /**
   * [#34638] The producer-marked end-user text of that refusal — the engine's
   * `AutomationResult.userMessage`, verbatim. For a record hook that declares
   * a `refusals` catalogue this is the declared sentence in the RUN's locale
   * (`AutomationContext.locale`, `contracts/automation-service.ts`), while
   * {@link innerRefusal}'s `message` keeps the diagnostic text. Every strand
   * this report tells is a resumed leg, and a resumed leg renders in the
   * language of whoever STARTED the run — usually the submitter, not this
   * report's caller: a resume carries no locale of its own, and the decider's
   * segment takes the decider's identity and grants and keeps the starter's
   * locale. A run no person started (a record-change, schedule or webhook
   * trigger) carries no locale, so there the sentence is the catalogue's
   * authored message.
   *
   * Same semantics as on every other channel that carries it (the record
   * save's error body, every flow door's `FLOW_FAILED`, the decision doors'
   * `RESUME_FAILED`): presence IS the marking, and a blank or non-string
   * value is no marking, so it is dropped. Absent when the run met no marked
   * refusal; it can ride without {@link innerRefusal} (a marked failure that
   * was no refusal).
   */
  userMessage?: string;
}

/** Result of a recall. */
export interface ApprovalRecallResult {
  request: ApprovalRequestRow;
  /** The suspended flow run this request gated, if any. */
  runId?: string | null;
  /**
   * True when the owning flow run was resumed (down the `reject` branch with
   * `output.decision = 'recall'`) so it doesn't stay suspended forever. The
   * engine has no run-cancel primitive yet; the reject edge is the closest
   * "did not pass" semantics.
   *
   * `true` says THIS door's own resume completed. It does not say every run
   * behind it advanced: a resume that completed and then stranded a run
   * further up (a subflow's parent, #15556) still answers `true`, with the
   * strand told on {@link resumeFailure}.
   */
  resumed?: boolean;
  /**
   * Why a run was not resumed, in prose — the human-readable half. A recall
   * abandons the request, so a lost run does not fail the call — but it must
   * not read as a clean resume either (#4420).
   *
   * ⛔ Not gated on `resumed` being false. Since the #16472 ruling a resume
   * failure can ride a `resumed: true` answer (the run this door resumed
   * advanced; one behind it did not), so presence is decided by whether a
   * failure was TOLD, never by `resumed`. The machine-readable half of the
   * same telling is {@link resumeFailure}; a caller branches on that, never
   * on this text.
   */
  resumeError?: string;
  /**
   * The machine-readable half of a resume failure this recall tolerated
   * (#15970; the #16472 ruling): the registered code, the `runId` of the run
   * that is actually stranded — which need not be {@link runId}, the run this
   * request gated — and whether the engine says it is repairable; and, when
   * the strand met a refusal, that refusal (`innerRefusal` / `userMessage`,
   * #34638).
   *
   * Optional and ADDITIVE. ⚠️ An absent member means no report was made,
   * never that no run is stranded: a producer that predates this field
   * answers exactly what it always did, so absence is not a reading of
   * health. Presence is the signal; absence is not its negation.
   */
  resumeFailure?: ResumeFailureReport;
  /**
   * What the recall did to the record (ADR-0019 amendment R5): additive,
   * absent where it restores nothing ({@link ApprovalRestoreOutcome}).
   */
  restore?: ApprovalRestoreOutcome;
}

/** Input for sending a pending request back for revision (ADR-0044). */
export interface ApprovalSendBackInput {
  /** Must be a pending approver on the request (or a system context). */
  actorId: string;
  /** Why the material needs rework — shown to the submitter. */
  comment?: string;
}

/** Result of a send-back (ADR-0044). */
export interface ApprovalSendBackResult {
  request: ApprovalRequestRow;
  /** The suspended flow run this request gated, if any. */
  runId?: string | null;
  /** True when the owning flow run was resumed (down `revise`, or `reject` on auto-reject). */
  resumed?: boolean;
  /**
   * Why the run was not resumed, on the paths that tolerate it (a concurrent
   * duplicate resume). A resume failure that strands the run throws instead —
   * see `RESUME_TARGET_LOST` / `RESUME_FAILED` (#4420).
   */
  resumeError?: string;
  /**
   * True when the send-back exceeded the node's `maxRevisions` budget and the
   * request was auto-rejected instead (resumed down `reject` with
   * `output.autoRejected = true`).
   */
  autoRejected?: boolean;
  /**
   * On an auto-reject, what the reject did to the record (ADR-0019 amendment
   * R5): additive, absent where it restores nothing ({@link ApprovalRestoreOutcome}).
   * A send-back itself never restores.
   */
  restore?: ApprovalRestoreOutcome;
}

/** Input for resubmitting a returned request after rework (ADR-0044). */
export interface ApprovalResubmitInput {
  /** Must be the request's submitter (or a system context). */
  actorId: string;
  comment?: string;
}

/** Result of a resubmit (ADR-0044). */
export interface ApprovalResubmitResult {
  /** The round-N request the resubmit was recorded on (stays `returned`). */
  request: ApprovalRequestRow;
  runId?: string | null;
  /** True when the owning flow run was resumed (it re-enters the approval node and opens round N+1). */
  resumed?: boolean;
  /**
   * Why the run was not resumed, on the paths that tolerate it (a concurrent
   * duplicate resume). A resume failure that strands the run throws instead —
   * see `RESUME_TARGET_LOST` / `RESUME_FAILED` (#4420).
   */
  resumeError?: string;
}

/** Result of a decision that resumes the owning flow when finalised. */
export interface ApprovalDecisionResult {
  request: ApprovalRequestRow;
  /** True when this call moved the request to a terminal state. */
  finalized: boolean;
  decision: 'approve' | 'reject';
  /** The suspended flow run that was (or will be) resumed, if any. */
  runId?: string | null;
  /**
   * True when the owning flow run was resumed as a result of this decision.
   *
   * A decision that finalises a flow-bound request and CANNOT resume its OWN
   * run throws rather than returning `resumed: false` — a recorded decision
   * whose flow never advances is the zombie half-state of #4420. `false` here
   * means either there was nothing to resume (no run, not finalised, no
   * automation attached) or a benign duplicate, in which case see
   * {@link resumeError} and {@link resumeFailure}.
   *
   * `true` says this door's own resume completed. It does not say every run
   * behind it advanced: a decision inside a subflow whose child resumed and
   * whose parent then stranded (#15556) still answers `true`, and the
   * parent's strand is told on {@link resumeFailure} — carried on the
   * success answer per the #16472 ruling, never thrown.
   *
   * What that throw carries is published, not prose only (#13807, maintainer
   * ruling 2026-09-04, decision batch #37). The status code does not move — a
   * durable decision over a run that will not advance is still a failure —
   * but the 500-class `RESUME_FAILED` it raises names, on its ERROR body, the
   * four facts a caller needs: `finalized` (the decision stands), `decision`,
   * `runId`, and `repairable` — the engine's own `'stranded'` discriminator
   * carried through, never inferred from the message text. That envelope is
   * `StrandedDecisionDetails` (`@objectstack/types`), attached by
   * `strandedDecisionFailure` and read back by `strandedDecisionDetails`; the
   * REST approvals door merges it into the `RESUME_FAILED` response body.
   * Those four facts are the published way to read the posture this member
   * declares — a caller holding only the status code reads a bare 500 as "the
   * decision did not happen", and the row IS terminal.
   *
   * When the run stranded because the step after the decision was REFUSED —
   * a record hook's declared refusal, a validation rule, a permission — the
   * same body also carries that refusal (#34579): `innerRefusal`
   * (`{ code, message }`, the engine's `AutomationResult.innerRefusal`,
   * ruling B′ on #24914) and the refusal's marked `userMessage`, the text an
   * approver can read. Both are absent when the run met no refusal (a fault),
   * and neither moves the status code or the four facts. A flow author who
   * wants such a refusal handled rather than stranded draws a `fault` edge
   * from that step: the engine routes the refusal down it like any run-time
   * failure, and the decision then answers normally.
   *
   * ⛔ They are not top-level members of this result and must never be
   * added to it: they ride the ERROR, so declaring them here would declare a
   * success shape that never carries them. The other event of the #16472
   * ruling — a resume failure behind an answer that still succeeded — is told
   * on {@link resumeFailure}, which carries the same pair under the same
   * names when THAT strand met a refusal (#34638).
   */
  resumed?: boolean;
  /**
   * Why a run was not resumed, in prose — the human-readable half.
   *
   * Before the #16472 ruling this was set on exactly one path, the tolerated
   * concurrent duplicate (`RESUME_IN_PROGRESS` — the other caller is already
   * advancing the run, so this decision is complete and correct), and only
   * beside `resumed: false`. ⛔ Not gated on `resumed` being false any more:
   * a failure behind a `resumed: true` answer is told here too, so presence
   * is decided by whether a failure was TOLD, never by `resumed`. The
   * machine-readable half of the same telling is {@link resumeFailure}; a
   * caller branches on that, never on this text.
   */
  resumeError?: string;
  /**
   * The machine-readable half of a resume failure told on this success
   * answer (#15556; the #16472 ruling): the registered code, the `runId` of
   * the run that is actually stranded — the PARENT's when the strand is a
   * subflow's bubble-up, never the healthy child's that {@link runId} names —
   * and whether the engine says it is repairable; and, when the strand met a
   * refusal, that refusal (`innerRefusal` / `userMessage`, #34638).
   *
   * Optional and ADDITIVE. ⚠️ An absent member means no report was made,
   * never that no run is stranded: a producer that predates this field
   * answers exactly what it always did, so absence is not a reading of
   * health. Presence is the signal; absence is not its negation.
   */
  resumeFailure?: ResumeFailureReport;
  /**
   * On a finalising reject, what it did to the record (ADR-0019 amendment
   * R5): additive, absent where it restores nothing ({@link ApprovalRestoreOutcome}).
   * An approve never restores.
   */
  restore?: ApprovalRestoreOutcome;
}

/**
 * Public contract — the node-era approval runtime.
 *
 * Every mutation echoes the row it just changed. A mutation whose post-write
 * read-back is filtered out by the caller's organization scope throws
 * `READ_BACK_FAILED` (HTTP 500 over REST, registered in the ADR-0112 ledger):
 * the write is recorded and NOT rolled back — read the request back with a
 * system or matching-organization context.
 */
export interface IApprovalService {
  /**
   * "My approvals" inbox. Supports filtering by status, target object,
   * record id, or by the user expected to act next.
   */
  listRequests(
    filter: {
      object?: string;
      recordId?: string;
      status?: ApprovalStatus | ApprovalStatus[];
      /**
       * Match requests where ANY of these identities is a pending approver.
       * Accepts a single id or a list (a user typically has several
       * identities: their user id, email, and `role:<r>` entries). Passing
       * the list lets a caller resolve "my pending approvals" in ONE request
       * instead of one request per identity.
       */
      approverId?: string | string[];
      submitterId?: string;
      /**
       * Free-text search, pushed into the engine query: matches the source
       * name, object, record id, submitter, and the payload snapshot (which
       * carries record titles), case behavior per the underlying driver.
       */
      q?: string;
      /**
       * Page window, applied by the engine for every filter; a status array
       * pushes down as `$in`. `approverId` first resolves to a bounded set of
       * request ids through the approver index, within the implementation's
       * id window (`APPROVER_INDEX_CAP`, 10,000 in
       * `@objectstack/plugin-approvals`, which warns when a probe reaches
       * it). The window then applies engine-side to the rows in that set.
       */
      limit?: number;
      offset?: number;
    } | undefined,
    context: ExecutionContext,
  ): Promise<ApprovalRequestRow[]>;

  /**
   * Total rows matching a {@link listRequests} filter (ignoring
   * `limit`/`offset`) — the pagination companion.
   */
  countRequests(
    filter: Parameters<IApprovalService['listRequests']>[0],
    context: ExecutionContext,
  ): Promise<number>;

  getRequest(requestId: string, context: ExecutionContext): Promise<ApprovalRequestRow | null>;

  /**
   * **Is this record held by a locking approval?** — the record-anchored half
   * of {@link ApprovalRequestRow.lock_record}, for a caller who sees no request
   * row (the #25934 ruling A, 2026-10-26).
   *
   * `lock_record` rides the request row, and a caller who is not a participant
   * is rightly served no request row (#8652: request content is visible to
   * record readers only behind the object's `approvalsVisibleToReaders`). So
   * that promise — a client never has to guess, and never offers an edit the
   * server will refuse with `RECORD_LOCKED` — had no carrier for them. This is
   * the carrier.
   *
   * - **Who is answered:** every caller who can READ the record, judged by
   *   reading it AS THE CALLER (object read, then row-level access). A caller
   *   who cannot read it gets `null` — exactly the answer for a record id that
   *   does not exist, ⛔ never one that tells the two apart. A caller refused
   *   the object's read outright is refused the same way for every id.
   * - **What is answered:** `locked`, and — only when `locked` is `true` —
   *   `lockSource`, which approval holds the record (ruling 7148480184, option
   *   A, revising the #25934 ruling A text "`locked` only"). `locked` is `true`
   *   when a pending request on the record comes from a node whose
   *   `lockRecord` is not `false` — the same judgement, off the same snapshot,
   *   the record-lock `beforeUpdate` hook enforces — and then `lockSource` is
   *   `'record'`. Asked of a master-detail line, it also answers `true` while
   *   a record the line belongs to is so held — the detail-row lock's
   *   judgement, which refuses the line's writes — and then `lockSource` is
   *   `'master'`. When both hold (a line held by its own request under a held
   *   master) `lockSource` is `'master'`: the stricter of the two delete rules.
   *   A record held by its own request may still be deleted, which cancels
   *   the request; a line of a held master refuses insert, update and delete.
   *   An unlocked record answers `{ locked: false }`, with no `lockSource`.
   *   An implementation may omit `lockSource` on a locked answer; the REST
   *   doors then serve `{ locked: true }` alone, never a guessed kind.
   *   ⛔ No request id, node, participants or `pending` flag: whether
   *   the caller may see the request is still `approvalsVisibleToReaders`'
   *   question, and this member does not answer it. `lockSource` is one kind
   *   bit, never which request or who decides it.
   *
   * **Optional, and its absence is loud:** an approvals implementation without
   * it still satisfies this contract, so a door probes for presence and answers
   * `501`, never a guess in either direction.
   *
   * @param object - The target object's name
   * @param recordId - The target record's id
   * @returns `{ locked, lockSource }` for a locked record, `{ locked: false }`
   *   for an unlocked one, or `null` when the caller cannot read that record
   * @deprecated Read the data layer's lock instead: `client.data.getRecordLock`,
   *   `GET /api/v1/data/{object}/{id}/lock`. It answers for closed states and
   *   approvals alike and says which in `lockReason`; this member answers for a
   *   pending request only. It answers as published until the next protocol
   *   major (20) removes it.
   */
  getRecordLock?(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<{ locked: boolean; lockSource?: 'record' | 'master' } | null>;

  /**
   * **Are these records held by a locking approval?** — {@link getRecordLock}
   * for a page of rows of one object, in one call, so a list that must know
   * the lock before it opens a cell editor asks once per page and never once
   * per row.
   *
   * Entry `i` of the answer answers `recordIds[i]` with exactly what
   * {@link getRecordLock} answers for that id, spelled as the engine spells it: `{ locked, lockSource }` for a
   * locked record and `{ locked: false }` for an unlocked one when the caller
   * can read the record, `null` when it cannot or when it does not exist,
   * ⛔ never an entry that tells the two apart. The same judgement, off the
   * same snapshot, the record-lock `beforeUpdate` hook enforces — and, for a
   * master-detail line, the detail-row lock's: a line answers `true` while a
   * record it belongs to is so held, with `lockSource: 'master'` (which wins
   * when the line is held by a request of its own too). A row counts as
   * readable only when the read hands back the row whose id IS the asked id;
   * {@link getRecordLock} counts any row its read hands back, so an id the
   * engine matches under another spelling answers `null` here and is judged
   * there — but not wholly on the row found: the line-of-a-held-master half
   * reads the row the engine found, so such a line answers `'master'`, while
   * the row's own request is looked up by the id as asked, so a record held by
   * its own request may answer `{ locked: false }` there. The two doors keep
   * different readability anchors on purpose: aligning them would narrow a
   * published answer (seat ruling 7152650156 on #37151).
   * A repeated id
   * is answered at each of its positions. A caller refused the object's read
   * outright is refused the same way for every id.
   *
   * At most {@link APPROVAL_RECORD_LOCKS_MAX_RECORD_IDS} ids per call; a caller
   * with more pages under the cap.
   *
   * **Optional, and its absence is loud:** a door probes for presence and
   * answers `501`, never a guess and never one {@link getRecordLock} per id.
   *
   * @param object - The target object's name
   * @param recordIds - The target records' ids, at least one
   * @returns One entry per id, in order
   * @deprecated Read the data layer's locks instead:
   *   `client.data.getRecordLocks`, `POST /api/v1/data/{object}/locks`. Entry
   *   `i` answers for closed states and approvals alike and says which in
   *   `lockReason`; this member answers for pending requests only. It answers
   *   as published until the next protocol major (20) removes it.
   */
  getRecordLocks?(
    object: string,
    recordIds: readonly string[],
    context: ExecutionContext,
  ): Promise<Array<{ locked: boolean; lockSource?: 'record' | 'master' } | null>>;

  /**
   * Record a decision on a node-driven request. Honours the node's
   * `unanimous` behaviour, finalises the request when satisfied, and resumes
   * the owning flow run down the matching `approve` / `reject` edge.
   *
   * A reject carries its reason: one whose `comment` is missing, blank or not
   * a string is refused with `400 VALIDATION_ERROR` before anything is read
   * or written ({@link ApprovalDecisionInput.comment}). An approve keeps its
   * comment optional.
   */
  decide(requestId: string, input: ApprovalDecisionInput, context: ExecutionContext): Promise<ApprovalDecisionResult>;

  /**
   * Attach a decision admission ({@link ApprovalDecisionAdmission}): the check
   * the service that owns an approval step's flow runs before any decision on
   * that step is recorded — {@link decide}, {@link sendBack} and
   * {@link recall} alike.
   *
   * One owner per flow: registering a second admission for a flow name that
   * already holds one throws, and nothing is replaced. Returns the function
   * that removes this registration.
   *
   * **Optional, and its absence is loud:** an implementation without it still
   * satisfies this contract, so a service whose rule must hold probes for
   * presence and refuses to start its flow without it — never assumes the
   * check ran.
   */
  registerDecisionAdmission?(admission: ApprovalDecisionAdmission): () => void;

  /**
   * Withdraw a request that has not been decided. Finalises it as `recalled`
   * and resumes the owning flow run down the `reject` branch with
   * `output.decision = 'recall'`.
   *
   * Who may recall is scoped BY STATUS, and the two sets are not the same —
   * the ADR-0044 widening below is the submitter's alone, never a widening of
   * who may act:
   *
   * - `pending` — the submitter, a system context, or a #3424 override actor
   *   (the stuck-request recovery path: the same privilege carried by
   *   {@link ApprovalRequestRow}'s `viewer.can_override`, and scoped to
   *   `pending` for the same reason). Where the request's step says
   *   `recallBy: 'record_editors'`, also a person of the organization who may
   *   edit the record at that moment, by the security service's judgement of
   *   an update of it (`viewer.can_recall_as_editor`): never an agent, a
   *   service principal, a guest or an external member. The submitter is then
   *   told who took it back. Where the step says `namedApproversOnly: true`
   *   (`viewer.named_approvers_only`), a system context ALONE: the submitter
   *   and an override actor are answered `403 FORBIDDEN`, and the schema
   *   refuses `recallBy: 'record_editors'` beside it.
   * - `returned` (ADR-0044) — the submitter ALONE, and only on the LATEST
   *   `returned` request of its (run, node): they abandon the revision window
   *   instead of resubmitting, the request flips `returned → recalled`, and
   *   the run is cancelled (the revise window has no `reject` edge to resume
   *   down). Neither the override nor the
   *   system arm reaches a `returned` request (#12775); an override actor is
   *   refused there exactly as any other non-submitter.
   *
   * A request with no submitter (its run's trigger resolved no user) has no
   * one on the `returned` arm. Its way out of `returned` is a system-context
   * {@link resubmit}, which opens the next round `pending`, again with no
   * submitter, where the `pending` arm's system context or override actor may
   * recall it (the system context alone under `namedApproversOnly`).
   *
   * Every recall is asked of the decision admission the owning flow's
   * service registered ({@link registerDecisionAdmission}), as `recall`,
   * after the refusals above and before anything is written: a refusal
   * answers `403 FORBIDDEN` and the request stays as it was (ruling record
   * 7447207335, letter A).
   */
  recall(requestId: string, input: ApprovalRecallInput, context: ExecutionContext): Promise<ApprovalRecallResult>;

  /**
   * ADR-0044 send back for revision. Finalises the pending request as
   * `returned` and resumes the owning flow run down its `revise` edge to a
   * wait point (record unlocks; the submitter reworks the data and
   * {@link resubmit}s). Requires the approval node to declare a `revise`
   * out-edge; past the node's `maxRevisions` budget the request auto-rejects
   * instead. Audited as `revise`.
   *
   * A request with no submitter is sent back the same way, but only a
   * system-context {@link resubmit} moves it on from `returned` (see
   * {@link recall}): a flow whose trigger never carries a user (schedule,
   * time-relative, api) declares the `revise` edge only when server-side code
   * will make that call. A record-change flow has no submitter only when a
   * system write fired it; that round, sent back, waits for the call, or an
   * operator's `cancelRun` discards the run and leaves the request `returned`.
   *
   * [ADR-0165 D6] Reads the {@link APPROVAL_DECIDER_CREDENTIAL} mark on
   * `context`, the same mark {@link decide} reads; the door that admitted the
   * sender puts it there, never the request body. A send-back by a person in a
   * signed-in session (`'session'`) or through an action link
   * (`'action_link'`), acting for nobody else and not an AI service account,
   * ends the run's agent chain: the `returned` status mirror carries no chain,
   * a request that kept the run's chain records that it ended, and the revise
   * resume names the credential as `ResumeSignal.chainEndedBy` and no
   * `resumedBy`, so the revise segment keeps the run's identity. Marked
   * `'api_key'`, not marked, or sent by an AI service account, the chain is
   * kept and the resume names neither.
   *
   * Past the revision limit the auto-reject reads as a reject: from a session
   * or a link sender it names the sender as `resumedBy`, with that credential
   * as `deciderCredential` and the impersonating administrator, if any, as
   * `impersonatedBy`, so the reject segment runs as the sender and ends the
   * chain as a decision does. The sender is named whether or not the run
   * carries an agent chain. From any other sender it names no decider, and the
   * reject segment runs as the run's own user.
   */
  sendBack(
    requestId: string,
    input: ApprovalSendBackInput,
    context: ExecutionContext,
  ): Promise<ApprovalSendBackResult>;

  /**
   * ADR-0044 resubmit after rework. Valid on the LATEST `returned` request of
   * its (run, node), by the submitter or a system context (the system context
   * alone on a request with no submitter). Resumes the suspended run from the wait
   * point; traversal re-enters the approval node via the declared back-edge
   * and opens the next round's request (fresh approver slate, record
   * re-locks). Audited as `resubmit` on the returned request.
   */
  resubmit(
    requestId: string,
    input: ApprovalResubmitInput,
    context: ExecutionContext,
  ): Promise<ApprovalResubmitResult>;

  /**
   * Hand a pending-approver slot to someone else. The actor must currently
   * be a pending approver (or system); `from` defaults to the actor's own
   * matching identity. Audits a `reassign` action and notifies the new
   * approver when a messaging service is attached.
   */
  reassign(
    requestId: string,
    input: { actorId: string; to: string; from?: string; comment?: string },
    context: ExecutionContext,
  ): Promise<{ request: ApprovalRequestRow }>;

  /**
   * Submitter nudge: notify every pending approver. Throttled — repeat
   * reminders inside the cool-down window are rejected (`THROTTLED`).
   * Audits a `remind` action.
   */
  remind(
    requestId: string,
    input: { actorId: string; comment?: string },
    context: ExecutionContext,
  ): Promise<{ request: ApprovalRequestRow; notified: number }>;

  /**
   * Approver asks the submitter for more information. The request STAYS
   * pending (no flow movement) — this is a thread interaction, audited as
   * `request_info`, with the submitter notified when messaging is attached.
   */
  requestInfo(
    requestId: string,
    input: { actorId: string; comment: string },
    context: ExecutionContext,
  ): Promise<{ request: ApprovalRequestRow }>;

  /**
   * Free-form reply on the request thread (submitter or any pending
   * approver). Audited as `comment`.
   */
  comment(
    requestId: string,
    input: { actorId: string; comment: string },
    context: ExecutionContext,
  ): Promise<{ request: ApprovalRequestRow }>;

  /** Audit trail for a request. */
  listActions(requestId: string, context: ExecutionContext): Promise<ApprovalActionRow[]>;

  /**
   * **Operator verb — re-issue the continuation for a run an operator has
   * re-armed** (#15389; the maintainer ruling of 2026-09-09, decision batch
   * #106 item 3, declared here exactly as the automation-service contract declared
   * `IAutomationService.cancelRun` / `restoreConsumedSuspension`).
   *
   * The missing half of `IAutomationService.restoreConsumedSuspension`, for
   * approvals. That verb re-arms the pause a failed resume consumed and, by
   * its own contract, deliberately does NOT replay the resume signal — the
   * continuation must be re-issued. For an `approval` suspension there was
   * then nobody who could: {@link decide}, {@link recall}, {@link sendBack}
   * and {@link resubmit} each guard on a LIVE request — `pending` for
   * {@link decide} and {@link sendBack}, `returned` for {@link resubmit},
   * and `pending` or the revise window for {@link recall} — and the stranding
   * call left the row where none of them can issue the continuation it owes.
   * ⚠️ Not because the row is never `returned`: a stranded send-back leaves
   * it exactly there, and {@link resubmit} is still no way back — it is
   * by the submitter or a system context only, and it owes the `resubmit`
   * edge where the stranded continuation was the `revise` one. Meanwhile a generic engine resume is
   * refused at a node declaring `resumeAuthority: 'service'`. The only verb
   * left was cancel, which discards the branch's downstream work. This is the
   * issuer that exits that dead end.
   *
   * What it does, exactly, and what it does not:
   *  - it replays the outcome the request ALREADY recorded onto the pause that
   *    was put back, and replays nothing else;
   *  - ⛔ it does not re-open, re-decide or rewrite the request row — no
   *    status, no mirror field and no audit row is written, and a decided
   *    request still cannot be decided again through the front door;
   *  - ⛔ it does not relax the node's `resumeAuthority: 'service'`: the resume
   *    is the implementation's own, through the same single call site that
   *    stamps that marker;
   *  - it never answers a silent `false` — a resume that fails again throws
   *    the same `RESUME_FAILED` envelope the original decision did,
   *    `repairable` and all, so a second restore-and-continue is possible.
   *
   * **Why it takes no {@link ExecutionContext}** — deliberately shaped like
   * the engine verb it completes. The decision it replays was authorized and
   * recorded when it was made; re-authorizing it here against a present-day
   * actor would be a different and wrong question, because the original
   * approver may be long gone. `requestedBy` / `reason` ride the
   * implementation's log for the reason they do on the restore: an operator
   * repair records who asked, and why.
   *
   * **No door is declared here, and none is ruled** — the 2026-09-09 ruling
   * refused a REST/CLI route for this verb. It is an in-process operator
   * repair, reachable from a host or a console script; a route for it is a new
   * card, never a widening at a call site.
   *
   * **Optional, deliberately** — for the reason `cancelRun` and
   * `restoreConsumedSuspension` are. Re-issuing a consumed continuation is a
   * capability of an approvals implementation that can identify the pause it
   * was refused on; a service that does not declare this member has NO
   * operator door for it, and a door MUST probe for presence and refuse
   * fail-closed when it is absent — never answer success for a verb it could
   * not dispatch, because promising a repair verb that will refuse is worse
   * than promising nothing.
   *
   * @param requestId - The terminal request whose recorded outcome is to be
   *   re-issued; the run is the one that request has always named
   * @param options.requestedBy - Who asked; logged
   * @param options.reason - Why; logged the same way
   * @returns what was replayed, and whether the run moved
   */
  continueRestoredRun?(
    requestId: string,
    options?: { requestedBy?: string; reason?: string },
  ): Promise<{
    /** True when the restored pause was consumed and the flow moved on. */
    resumed: boolean;
    /** The run this continued — the one the request has always named. */
    runId: string;
    /**
     * The outcome that was replayed, exactly as it was first recorded.
     * Free-form by design, as it is on `StrandedDecisionDetails`: the
     * vocabulary belongs to the producing service, not to this contract.
     */
    decision: string;
    /** The edge it walked, when the replayed signal names one. */
    branchLabel?: string;
    /**
     * Whether the replayed signal was the literal one the failing door sent
     * (`journal`), or was rebuilt from the row's recorded outcome
     * (`reconstructed`) — so a caller can tell an EXACT replay from an
     * inferred one before it trusts what moved.
     *
     * ⚠️ Enumerated here, unlike `restoreConsumedSuspension`'s `refusal`
     * (#16495 route (i)), and the difference is the point: that one is the
     * implementation's own open refusal vocabulary, which this contract would
     * have to keep in step with; this is a closed, binary property of the
     * replay itself and the caller's branch point. A third provenance is a
     * spec card, never a widening at a call site.
     */
    source: 'journal' | 'reconstructed';
    /** Set only on the tolerated non-failure: a concurrent resume already had it. */
    resumeError?: string;
  }>;

  /**
   * **The ADR-0043 action page, served transport-neutrally** — the
   * session-less page an approver reaches from the approve / reject link in an
   * e-mail or IM message (#22438; the maintainer's ruling A, 2026-10-09,
   * declared here as its first segment).
   *
   * What it serves, exactly as the plugin's self-hosted pages serve it today:
   *  - `GET` renders. It reads the raw token from the `token` query parameter
   *    and answers the confirm page — the request summary and a form that
   *    `POST`s the token back (a reject link's form also carries a required
   *    reason field, named `comment`) — or, for a token that is invalid,
   *    expired, consumed or no longer live, the explanatory result page. ⛔ A `GET`
   *    never decides: mail gateways prefetch every link in a message, and a
   *    `GET` that executes gets requests approved by robots.
   *  - `POST` redeems. It reads the token from the `token` field of the form
   *    body and, for a reject link, the reason from its `comment` field (the
   *    last of each when a field repeats). It runs ADR-0043's whole redemption
   *    chain (hash lookup, not consumed, not expired, request still `pending`,
   *    approver still holding the slot, consume, then decide AS that approver,
   *    a reject recording that reason as its comment), and answers the result
   *    page. An approve link reads no `comment` and records the fixed comment
   *    "Via action link".
   *  - A reject whose `comment` is missing, blank or not a string — judged by
   *    the same rule every reject door applies — is refused before the token
   *    is consumed: it answers the same confirm page again, carrying the
   *    refusal, with status `400` (the redemption outcome `reason_required`).
   *    Nothing is decided and the link stays live, so the approver can type a
   *    reason and send the same link again. A dead link is judged first and
   *    is still told on its result page.
   *  - Both answer an HTML page. A dead link is told on the page, never as an
   *    error status: ADR-0043 answers "this link is no longer valid", not an
   *    error code. The `400` above refuses the input, not the link.
   *
   * **The token is the only credential.** This member takes no
   * {@link ExecutionContext} and reads no session, cookie or `Authorization`
   * header: the holder of an action link has no session by design, and the
   * token carries the whole authorization, which ADR-0043 narrows on every
   * axis — one request, one action, one approver, single use, a TTL. The one
   * thing asked beside it is whether that approver is a current member of the
   * request's organization (ADR-0093 D8.1): if not, the answer is the page of
   * a request that is not there, and it names nothing of the request. The
   * decision is audited as the approver the token binds, never as a system
   * actor.
   *
   * **Transport-neutral, deliberately**: a web-standard `Request` in, a
   * `Response` out — no Hono context, no raw app, no `http.server` type. A
   * hosted tenant kernel owns no socket, so it has no raw app to mount pages
   * on; the dispatcher reaches it, and this signature is the one a dispatcher
   * can call.
   *
   * **Its one caller** is the runtime `HttpDispatcher`'s `/approvals/act`
   * domain (#22438, segment 2). That domain forwards `GET` and `POST` to the
   * request kernel's `approvals` service and returns this member's `Response`
   * as it is; it forwards the `POST` body unread, because the token rides in
   * it. The plugin's self-hosted raw-app mount is not a caller: it stays as it
   * is, and the path is never mounted twice.
   *
   * **Optional — and its absence is loud.** An approvals implementation with
   * no action pages still satisfies this contract, so the caller probes for
   * presence: an absent `approvals` slot or an absent member answers a typed
   * 404 or 501, ⛔ never `ROUTE_NOT_FOUND`, which would tell the holder of a
   * live link that the URL is wrong when what is missing is the service
   * behind it.
   *
   * @param request - The forwarded request: on `GET` the token is in its query
   *   string, on `POST` in its form body, beside a reject's `comment`
   * @returns The page to show the approver: on `POST`, the result page, or
   *   for a reject with no reason the confirm page again with status `400`
   */
  handleActionPage?(request: Request): Promise<Response>;
}
