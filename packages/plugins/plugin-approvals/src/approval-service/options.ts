// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The collaborator surfaces `ApprovalService` is constructed with, and its
// options bag: the storage engine, the clock, the automation surface a decision
// resumes a run through, the messaging surface, and the late-bound sources the
// plugin attaches. A leaf module: it imports nothing from `../approval-service.ts`,
// which re-exports every name here that it exported before.

import type { StrandedDecisionDetails } from '@objectstack/types';
import {
  RESUME_AUTHORITY_SERVICE,
  type IOwnershipQueueService,
  type ISecurityService,
  type IWorkCalendarService,
} from '@objectstack/spec/contracts';
import type { ValidationMessageTranslator } from '@objectstack/spec/system';
import type { ReaderLabelI18n } from '../reader-locale-labels.js';
import type { FieldVisibilitySource } from '../payload-redaction.js';
import type { ConsolePageComposer } from '../public-base-url.js';
import type { ApprovalKeyedText } from '../approval-notification-text.js';

/**
 * Node-era approval runtime (ADR-0019).
 *
 * Approval is no longer a standalone engine — it is a **flow node**. A flow's
 * Approval node opens a request via {@link ApprovalService.openNodeRequest} and
 * the run suspends; a human decision via {@link ApprovalService.decide}
 * finalises the request and resumes the owning run down the matching
 * `approve` / `reject` edge.
 *
 * This service owns the durable approval *state* — `sys_approval_request` /
 * `sys_approval_action`, approver resolution (team / department / position /
 * role / manager graph), and the optional status-field mirror — plus the decision
 * API. It does not author processes, submit, or walk multi-step machinery
 * anymore; that orchestration lives on the one automation engine.
 */
export interface ApprovalEngine {
  find(object: string, options?: any): Promise<any[]>;
  insert(object: string, data: any, options?: any): Promise<any>;
  update(object: string, idOrData: any, dataOrOptions?: any, options?: any): Promise<any>;
  delete(object: string, options?: any): Promise<any>;
  /**
   * [#10101] Registered object definition for a name — what the shared
   * platform-row organization resolver (`@objectstack/metadata-core`) reads to
   * answer "which column carries this object's own organization". Optional so
   * an in-memory test double without it degrades to the acting-context
   * fallback rather than failing the write (the same best-effort posture the
   * resolver itself takes).
   */
  getSchema?(objectName: string): unknown;
  /** An `internal: true` column by record id, which no `find` serves (`ObjectQL#resolveInternalField`). */
  resolveInternalField?(object: string, recordIds: readonly string[], field: string): Promise<Map<string, unknown>>;
  /**
   * The package registry, read by the `platform_admin` approver's origin gate
   * ({@link ApprovalService.platformAdminApproverRefusal}): the row the
   * registering door wrote for a package, with its `source`. Optional so a
   * double without it answers "origin unknown", and the gate refuses.
   */
  registry?: {
    getPackage?(id: string): { source?: unknown } | undefined;
    /**
     * [ADR-0162 Execution item 7] Every registered object, read by the check
     * when an approval opens ({@link ApprovalService.judgeOpening}) to learn
     * whether any object declares `closedStates`: in an application where
     * none does, nothing is read and no approval is refused. Optional: absent,
     * the check reads the approval whenever its own record's object declares
     * the key.
     */
    getAllObjects?(): unknown[];
  };
  /**
   * `ObjectQL.residualOwnerSource`: the registering door's statement for an
   * artifact residual's owner id, which has no registry row. Read by the same
   * gate; absent, a residual owner's origin is unknown and the gate refuses.
   */
  residualOwnerSource?(ownerId: string): 'code' | 'marketplace' | undefined;
}

/**
 * The members of the security service's contract this service asks:
 *
 * - [#23637] `canReadObject`, consulted before a lookup target is read as the
 *   reader for its title: the OBJECT-level read admission (the engine
 *   middleware's own object-level read gate, arm for arm). Optional on the
 *   contract, so its absence is handled by construction.
 * - [#46496] `explain`, asked whether a person may edit a request's record
 *   where the step says `recallBy: 'record_editors'`
 *   (`record-editor-recall.ts`). Optional here: a host that attaches a surface
 *   without it opens that rule to nobody.
 */
export type ObjectReadAdmission = Pick<ISecurityService, 'canReadObject'> & Partial<Pick<ISecurityService, 'explain'>>;

/**
 * [#23637] Resolves the security service on every read: the security plugin
 * may register after the approvals plugin, and a resolver captured once would
 * pin "no service" for the life of the process.
 */
export type ObjectReadAdmissionSource = () => ObjectReadAdmission | null | undefined;

export interface ApprovalClock { now(): Date }

/**
 * Minimal automation surface the service uses to resume a suspended flow run
 * once a decision finalises a node-driven request. Optional — attached by the
 * plugin when an automation engine is present (see `approval-node.ts`).
 */
export interface ApprovalResumeSurface {
  resume?(runId: string, signal?: {
    output?: Record<string, unknown>;
    branchLabel?: string;
    /** The pause the signal answers (`ResumeSignal.correlation`): the engine takes no other. */
    correlation?: string;
    /**
     * The language of the person whose request sends this resume
     * (`ResumeSignal.locale`, `resume-sender.ts`): what the steps it runs
     * answer is in it. Absent when nobody waits for the answer.
     */
    locale?: string;
    /**
     * The person whose approve / reject decision this resume carries
     * (`ResumeSignal.resumedBy`, ruling A on `FlowSchema.runAs`): the same
     * person the verdict mirror writes as ({@link actingUserId}). The engine
     * runs a `runAs: 'user'` flow's nodes after the decision as them,
     * resolving their own grants, and a `runAs: 'system'` flow's with them as
     * the attribution user of its unchanged elevation; absent when no human
     * decided (the SLA sweep), and then the run keeps the identity it had.
     */
    resumedBy?: string;
    /**
     * The administrator impersonating {@link resumedBy} when the decision came
     * from an impersonation session (`ResumeSignal.impersonatedBy`), read off
     * the decision request's context ({@link impersonatorOf}); the engine
     * stamps it on the decider's segment. Absent when the decider acted in
     * their own name, and never sent without `resumedBy`.
     */
    impersonatedBy?: string;
    /**
     * [ADR-0090 D10] The delegation the decider named by {@link resumedBy}
     * decided through, read off the decision request's context
     * (`decisionDelegationOf`): a decision a delegated agent makes moves the
     * run to a segment bounded as that delegation. A recall or a resubmit a
     * delegated agent asks for carries it the same way, beside the requester
     * as `resumedBy` (`continuationDelegationOf`). Absent when the decider or
     * requester acted for themselves, and never sent without `resumedBy`.
     */
    onBehalfOf?: { userId: string };
    /** [ADR-0090 D10] The delegated agent's client, beside {@link onBehalfOf}. */
    performedBy?: { clientId: string };
    /** [ADR-0090 D10] The delegated agent's scope ceiling, beside {@link onBehalfOf}. */
    permissions?: string[];
    /**
     * #3801: the engine refuses a resume of an `approval` suspension unless
     * the signal carries this marker — the proof that the resume is the tail
     * of a decision THIS service already authorized and recorded, not a raw
     * `POST …/runs/:runId/resume` around it. Every resume below stamps it via
     * `ApprovalRuns.serviceResume`.
     */
    [RESUME_AUTHORITY_SERVICE]?: true;
  }): Promise<unknown>;
  /** Flow definition lookup, used to derive step-progress display data. */
  getFlow?(name: string): Promise<any | null>;
  /**
   * [ADR-0150 D3] The package whose OWN body the engine runs for the flow
   * `name` — the shipping package when the armed body is the loader's, and
   * `undefined` for a declared `.custom` override or any other
   * environment-authored body, and for a flow authored in this deployment.
   * Read by `ApprovalRuns.flowPackageOf`: an approval step is written
   * in the body that runs, so the queue an approver names is read from that
   * body's package, and an override's step from no package (ADR-0150 D3: a
   * reference in an overlay is the environment's).
   *
   * ⚠️ Declares a method `AutomationEngine` implements publicly
   * (`armedFlowPackage`, the reader its own subflow addressing reads); it
   * widens no engine surface. Optional: absent, every step reads its queue
   * names environment-wide, as before.
   */
  armedFlowPackage?(name: string): string | undefined;
  /**
   * [ADR-0150 D4, D8 row R7, #31696] A flow name's slots, each slot's key and
   * body, and the body filed under a run's key: how a request reads its flow
   * once two packages hold the name (`ApprovalRuns.requestFlow`).
   * ⚠️ Methods `AutomationEngine` implements publicly. Optional: absent, every
   * flow is read by its bare name.
   */
  getFlowSlots?(name: string): ReadonlyArray<{ packageId: string | null }>;
  /** Every flow the engine holds, by name, a shared name once per slot: what the look at the registered flows walks (`noticeRegisteredFlows`). */
  listFlows?(): Promise<string[]>;
  flowSlotKey?(packageId: string | null, name: string): string | undefined;
  getFlowSlot?(packageId: string | null, name: string): any | null;
  getRunFlow?(run: { flowName: string }): any | null;
  /**
   * [ADR-0162 Execution item 7] The action descriptor a node type publishes
   * (ADR-0018), or `undefined` where it publishes none: how the check when an
   * approval opens reads whether a node between two steps can pause the run
   * of itself (`supportsPause`), following `aliasOf` as the engine's own
   * pause gate does. ⚠️ Declares a method `AutomationEngine` ALREADY
   * implements publicly (`getActionDescriptor`); it widens no engine surface.
   * Optional: absent, every node type but the structural ones counts as one
   * that can pause.
   */
  getActionDescriptor?(type: string): { supportsPause?: unknown; aliasOf?: unknown } | undefined;
  /**
   * The content checksum of the body a run ran, off its durable row, and of
   * a body the engine holds now. Read by {@link ApprovalService.attachFlowRoute}
   * to tell whether a run ran the body armed now (`ranArmedBody`,
   * `./run-body-witness.ts`). Methods `AutomationEngine` implements publicly.
   * Optional: absent, no request is served "ended".
   */
  getRunFlowChecksum?(runId: string): Promise<string | undefined>;
  getFlowBodyChecksum?(flow: unknown): string | undefined;
  /**
   * The flow body a waiting run resumes on: the body it started on, whatever
   * is armed under the name now; `undefined` when no run is suspended under
   * `runId`. Read by {@link ApprovalService.attachFlowSteps} for the steps
   * ahead (`stepLineBody`, `./waiting-run-body.ts`), and by `ApprovalRuns` to
   * judge send-back and a restored resubmit (`resumedFlow`,
   * `./approval-runs.ts`). A method `AutomationEngine` implements publicly;
   * rejects when the store cannot be read. Optional: absent, each reads the
   * body armed now.
   */
  suspendedRunFlow?(runId: string): Promise<any | undefined>;
  /**
   * [#43126] {@link suspendedRunFlow} for many runs in one read: one entry per
   * run that waits, with the key its flow is filed under and the body it
   * resumes on, or the `error` that kept its flow version from being read.
   * Read by a list for the runs behind its rows (`./page-run-flows.ts`). A
   * method `AutomationEngine` implements publicly; rejects when the store
   * cannot be read. Optional: absent, a list asks {@link suspendedRunFlow}
   * once per row.
   */
  suspendedRunFlows?(runIds: readonly string[]): Promise<ReadonlyMap<string,
    { flowName: string; flow: any | undefined } | { flowName: string; error: unknown }>>;
  /**
   * Terminally cancel a suspended run (ADR-0044). Used when a recall lands
   * during a revision window — the run is paused at the revise-window node,
   * which has no reject edge to resume down.
   */
  cancelRun?(runId: string, reason?: string): Promise<unknown>;
  /**
   * Look up a run's recorded outcome (#3456). Used by the dead-run sweep to ask
   * "is the run behind this pending request still alive?".
   *
   * The contract that makes the sweep safe is the answer for a run that is
   * merely SUSPENDED (the normal state of a run waiting on an approval): the
   * engine writes no execution-log entry until a run reaches a terminal state,
   * so a suspended run resolves to `null`, never to a status. The sweep
   * therefore acts only on an explicit terminal-failure status and treats
   * `null` — unknown run, evicted log, no durable store, no automation engine —
   * as "still alive".
   *
   * [ADR-0162 Execution item 8] Its step log is read too
   * (`ExecutionLogEntry.steps`, which the engine already answers): the door
   * that judges an approval places where the run stopped, and a failure the
   * flow routed, against the set the approval's requests carry. A step inside
   * a region names its container (`parentNodeId`). A delegating step names
   * the child runs it started (`childRunIds`), which the door reads in turn,
   * and a run names the record it carries (`trigger`). The door reads with
   * `strict`: a store that does not answer throws, so that it is not taken
   * for a run with no row (an engine that does not know the option reads as
   * before).
   */
  getRun?(runId: string, options?: { strict?: boolean }): Promise<{
    status?: string;
    flowName?: string;
    startedAt?: string;
    completedAt?: string;
    trigger?: { object?: string; recordId?: string };
    steps?: ReadonlyArray<{
      nodeId?: string; nodeType?: string; status?: string; parentNodeId?: string; startedAt?: string;
      childRunIds?: readonly string[];
      /**
       * [seat ruling 7258590209 on #37767] The engine names at most 200 child
       * runs on a step, and sets this where the step's execution started
       * more. The door reads such a step as cannot tell ({@link stepLogCut}).
       */
      childRunIdsTruncated?: boolean;
    }>;
    /**
     * The run's summary (`ExecutionLog.summary`), folded from every step the
     * run logged before its history row bounds the step log: how the door
     * tells a step log its row cut short ({@link stepLogCut}).
     */
    summary?: { nodes?: ReadonlyArray<{ runs?: number; skipped?: number }>; detailOmitted?: boolean };
  } | null>;
  /**
   * Whether a suspension still exists for `runId` — the pre-flight that keeps
   * a decision from being recorded against a run that can never advance
   * (#4420). Read-only; it never consumes the suspension.
   *
   * Still distinct from {@link getRun}, but no longer on the axis this comment
   * used to name: since #8050 `getRun` also sees a run suspended by a PREVIOUS
   * process (it resolved `null` there before, unable to tell "waiting for a
   * human" from "dead"). The difference that remains is the one a pre-flight
   * turns on — this asks the suspension store and REJECTS when it cannot be
   * read, where `getRun` degrades an outage to `null`. A caller about to WRITE
   * must not accept a degraded read.
   *
   * Rejects when the durable store cannot be read — existence is then
   * unknown, and callers must not read an outage as a dead run. Optional: an
   * engine that does not implement it simply gets no pre-flight.
   */
  hasSuspendedRun?(runId: string): Promise<boolean>;
  /**
   * [#26477] Why a suspension that DOES exist can never be resumed — its flow
   * is no longer registered, or the node it parked on was edited away — as
   * the cause the engine's resume would answer `RUN_NOT_FOUND` with; or
   * `undefined` when it can continue (or when no suspension exists, which is
   * {@link hasSuspendedRun}'s answer). The second half of the pre-flight in
   * `ApprovalRuns.assertRunResumable`: a parked row outlives its
   * flow, so {@link hasSuspendedRun} alone answered `true` for a run whose
   * flow was deleted, and the decision was recorded before the resume failed.
   *
   * ⚠️ Declares a method `AutomationEngine` implements publicly
   * (`unresumableSuspensionCause`). Read-only, and rejects when the store
   * cannot be read, as {@link hasSuspendedRun} does. Optional: an engine
   * without it gets the existence check alone.
   */
  unresumableSuspensionCause?(runId: string): Promise<string | undefined>;
  /**
   * [#15389] Where each suspended run is currently parked, durable-first.
   *
   * ⚠️ Declares a method `AutomationEngine` ALREADY implements publicly
   * (`listSuspendedRunsDurable`); it widens no engine surface. [#28271]
   * {@link ApprovalService.continueRestoredRun} no longer reads it: on a
   * DB-backed store it is one capped page, and it now asks
   * {@link suspensionOf} for the one run instead.
   */
  listSuspendedRunsDurable?(): Promise<Array<{ runId: string; flowName: string; nodeId: string; correlation?: string }>>;
  /**
   * [#15389, #28271] Where the run `runId` is parked, or `undefined` when it
   * is not suspended. Read by {@link ApprovalService.continueRestoredRun} to
   * prove the pause it was asked to continue is the one THIS request's
   * recorded outcome was issued at, and not merely some live pause on the
   * same run — `hasSuspendedRun` answers a boolean and cannot tell the two
   * apart. Which node that is depends on the signal, not only on the row:
   * see `ApprovalRuns.expectedPauseNode`.
   *
   * ⚠️ Declares the method `AutomationEngine` implements publicly
   * (`suspensionOf`): one keyed read of the store, so it sees a pause parked
   * by another replica or before a restart however many runs are parked
   * ahead of it — where {@link listSuspendedRunsDurable}, which this proof
   * read until #28271, is one capped page of a DB-backed store. Read-only;
   * rejects when the store cannot be read.
   *
   * Optional, and its absence is FAIL-CLOSED: a caller that cannot prove node
   * identity refuses the continuation rather than proceeding on the weaker
   * check.
   *
   * [#37763] Also read by {@link ApprovalService.cancelForDeletedRecord}, one
   * hop at a time, to walk the chain of parked runs a voided request's run
   * sits at the bottom of (each parent's correlation names its child). Absent,
   * that door cancels the request's own run alone.
   */
  suspensionOf?(runId: string): Promise<{
    runId: string; flowName: string; nodeId: string; correlation?: string;
    /**
     * The run a nested run (a `subflow` child or a `map` item) wakes when it
     * ends, and the person the run belongs to (the person it acts for when it
     * runs as a delegation, else its own user). Read by the decide and recall
     * doors and the record-delete wake: rule, an agent never moves another
     * person's run (`decision-delegation.ts`). An engine that does not answer
     * them leaves a delegated agent's act refused where the request's row
     * names a root run other than its own run, and a delegated delete leaves
     * the batch parked. `clientId` is the agent client a run that runs as its
     * person's delegation acts through, and `impersonatedBy` the administrator
     * a run's own context names as impersonating its user; a batch another
     * person's agent's delete wakes keeps both.
     */
    parentRunId?: string;
    person?: string;
    clientId?: string;
    impersonatedBy?: string;
  } | undefined>;
  /**
   * [#28230] The run parked at a `map` node on the item run `itemRunId`, or
   * `undefined` when there is none. Read by
   * {@link ApprovalService.recall}'s revise-window branch BEFORE it cancels
   * the item, so it can wake the batch above it afterwards: the engine
   * answers from the item's own `$parentRunId` linkage with keyed reads,
   * where {@link listSuspendedRunsDurable} reads one capped page of a
   * DB-backed store and can miss the batch.
   *
   * ⚠️ Declares the method `AutomationEngine` implements publicly
   * (`suspendedMapParentOf`). Read-only; rejects when the store cannot be
   * read. Optional: without it no batch is woken, as before #28183.
   */
  suspendedMapParentOf?(itemRunId: string): Promise<BatchParent | undefined>;
  /**
   * [#15358] Whether the consumed suspension behind a `failed` run SURVIVES —
   * i.e. whether the engine's `restoreConsumedSuspension` would re-arm it.
   * Read by {@link ApprovalService.inspectStrandedRequests}, for `failed` rows
   * only, to tell a run whose consumed pause the engine still holds from one
   * whose it does not. ⚠️ [#15222] A cascade-failed ancestor is no longer
   * automatically the second of those: `failSuspendedRun` now journals the
   * pause it consumes whenever the descendant that cascaded into it is itself
   * repairable, and the restore verb re-arms that whole chain as one unit. So
   * this member is asked per run and its answer taken as given — ⛔ never
   * inferred from the run's position in a subflow tree. {@link getRun} answers
   * `status: 'failed'` for both: the discriminator is deliberately NOT on
   * `ExecutionLogEntry`, which `GET /automation/:name/runs/:runId` serves
   * verbatim. Ruled B′ on #15358 (2026-09-07): it is published as a dedicated
   * read-only engine member, never on the wire.
   *
   * ⚠️ Declares a method `AutomationEngine` ALREADY implements publicly
   * (`inspectConsumedSuspension`); it widens no engine surface. It answers
   * from the same two witnesses the restore verb reads — this process's hot
   * journal and the durable row — so what it calls repairable IS what that
   * verb restores. The three negatives are distinct on purpose (see
   * {@link StrandedRunState}); the middle one, `'SNAPSHOT_DROPPED'`, is a
   * strand the store could not persist, repairable only by the process that
   * stranded it while that process lives.
   *
   * Optional, and its absence is FAIL-CLOSED for a report: a `failed` row the
   * engine cannot be asked about is reported as today's undifferentiated
   * `'failed'` — ⛔ never as `'unrepairable'` (that calls the repairable row
   * dead: the #15555 false-negative harm, one surface over) and ⛔ never
   * skipped (that hides the row). Absence of the discriminator is not
   * evidence of anything. Rejects when a store cannot be read; the inspection
   * counts such a row `undetermined` — but ⛔ unlike a thrown
   * {@link hasSuspendedRun} it does NOT drop the row, because this oracle is
   * asked only WHICH shape a row already known to be stranded is (commit 8c7cca1ce).
   * A host that resolves a malformed verdict is treated the same way, and
   * costs no OTHER row its answer.
   */
  inspectConsumedSuspension?(runId: string): Promise<
    | { repairable: true }
    | { repairable: false; reason: 'RUN_SUSPENDED' | 'SNAPSHOT_DROPPED' | 'NO_CONSUMED_SUSPENSION' }
  >;
  /**
   * [#15556; the #16472 family ruling] The subflow PARENT strand that
   * `childRunId`'s own completion bubbled into, if the engine's up-bubble
   * hit the `'stranded'` exit — read, and CLEARED, by
   * `ApprovalRuns.resumeRecordedOutcome` (and, since #15970, by
   * {@link ApprovalService.recall}, which resumes directly) right after a
   * resume it issued reports success, so a decision or a withdrawal whose OWN
   * run advanced can still tell the caller a run further up the chain did not.
   *
   * ⚠️ Declares a method `AutomationEngine` ALREADY implements publicly
   * (`takeSubflowParentStrand`); it widens no wire surface — the engine's
   * generic `resume()` / `AutomationResult` answer is UNCHANGED by this
   * member's existence, which is exactly why a caller must ask for it by
   * name instead of finding it riding the resume result.
   *
   * `runId` here is the PARENT's — never `childRunId` itself, and never the
   * run a caller of `decide`/`resumeRecordedOutcome` was resuming. Optional:
   * an engine that predates this member simply never reports a bubbled
   * strand, exactly as before this card.
   *
   * [#34638] `innerRefusal` / `userMessage` are the refusal the PARENT's
   * downstream step met, when it met one — carried onto
   * {@link ResumeFailureReport} so the strand is told with its reason.
   */
  takeSubflowParentStrand?(childRunId: string): SubflowParentStrandReport | undefined;
}

/** The subflow-parent strand {@link ApprovalResumeSurface.takeSubflowParentStrand} hands back. */
export type SubflowParentStrandReport = { runId: string; repairable: boolean; error: string } & ResumeRefusal;

/** A run parked at a `map` node on one item, as {@link ApprovalResumeSurface.suspendedMapParentOf} answers it. */
type BatchParent = { runId: string; flowName: string; nodeId: string; correlation?: string };

/** What the revise-window recall read about the batch above its item before cancelling it. */
export type BatchLookup = { parent?: BatchParent } | { lookupFailure: unknown };

/** What {@link ApprovalResumeSurface.inspectConsumedSuspension} answers. */
export type ConsumedSuspensionVerdict =
  Awaited<ReturnType<NonNullable<ApprovalResumeSurface['inspectConsumedSuspension']>>>;

/**
 * Optional messaging surface (ADR-0012 `messaging` service). When attached,
 * thread interactions (reassign / remind / request-info / comment) notify the
 * affected users; without it they degrade to audit-only.
 */
export interface ApprovalMessagingSurface {
  emit(input: {
    topic: string;
    audience: string[];
    payload?: Record<string, unknown>;
    severity?: string;
    dedupKey?: string;
    source?: { object: string; id: string };
    actorId?: string;
    /**
     * [#23284] The organization the notification belongs to — the request's
     * (`EmitInput.organizationId` of the messaging service, which stamps it on
     * `sys_notification` and every row below it). Absent only for a request
     * stored with none.
     */
    organizationId?: string;
    /**
     * [#24978] The text as catalog keys (`EmitInput.keyedText` of the
     * messaging service), rendered per recipient at delivery in that
     * recipient's language. `payload.title` / `payload.body` stay the literal
     * fallback beside it.
     */
    keyedText?: ApprovalKeyedText;
    /**
     * [#30509] The channels to fan out to (`EmitInput.channels` of the
     * messaging service). Absent, messaging delivers to the in-app inbox only.
     */
    channels?: string[];
  }): Promise<unknown>;
  /**
   * [#30509] Declare code-level notification templates
   * (`MessagingService.registerBuiltinTemplates`): rendered beneath an
   * organization's own `sys_notification_template` row, never stored.
   * Optional — a messaging service without it renders the e-mail from the
   * notification's title and body alone.
   */
  registerBuiltinTemplates?(templates: readonly ApprovalBuiltinTemplate[]): void;
  /**
   * [#34730] The channel mounted under `id` right now
   * (`MessagingService.getChannel`), or `undefined`. [#41627] No longer read:
   * the chat channels a request goes to are {@link getChatChannels}'s. Kept
   * so a surface that spells it still matches this type.
   */
  getChannel?(id: string): unknown;
  /**
   * [#41627] The ids of the chat channels mounted right now
   * (`MessagingService.getChatChannels`: each channel that declares
   * `kind: 'chat'` on `MessagingChannel`). An `approval.requested` notice also
   * goes to each of them, so no vendor channel id is written here; a recipient
   * a chat channel cannot reach (no link) is skipped there, not failed.
   * Optional — a messaging service without it is asked for no chat channel:
   * the request goes to the inbox and by e-mail only.
   */
  getChatChannels?(): readonly string[];
}

/** [#30509] One code-declared notification template, as the messaging service takes it. */
export interface ApprovalBuiltinTemplate {
  readonly topic: string;
  readonly channel: string;
  readonly locale: string;
  readonly subject?: string;
  readonly body?: string;
  readonly format?: 'markdown' | 'html' | 'text' | 'mjml';
}

export interface ApprovalServiceOptions {
  engine: ApprovalEngine;
  clock?: ApprovalClock;
  logger?: { info?: (msg: any, ...rest: any[]) => void; warn: (msg: any, ...rest: any[]) => void; error?: (msg: any, ...rest: any[]) => void; debug?: (msg: any, ...rest: any[]) => void };
  /**
   * Optional automation surface used to resume a suspended flow run when a
   * decision finalises a request. Usually attached after construction via
   * {@link ApprovalService.attachAutomation} once the automation engine is
   * available.
   */
  automation?: ApprovalResumeSurface;
  /** Optional messaging service for thread notifications. */
  messaging?: ApprovalMessagingSurface;
  /**
   * Absolute origin the approval e-mail's link to the request and the
   * ADR-0043 action pages' inbox link are built under, e.g.
   * `https://app.example.com`. Defaults to relative URLs, which work inside
   * the Console and IM webviews; outbound email needs the absolute form.
   */
  publicBaseUrl?: string;
  /**
   * [#34862] The auth service's Console page composer (`getConsoleUrl`,
   * `${origin}${uiBasePath}${path}`), read for the Console's MOUNT only: the
   * approval e-mail's link and the action-link pages' inbox link open a
   * Console page under {@link publicBaseUrl} plus that mount
   * (`consolePageLink`). Absent, or answering nothing, they carry no mount.
   */
  getConsoleUrl?: ConsolePageComposer;
  /**
   * The tenancy posture in force: whether a wall stands between organizations,
   * and so which organization a caller's claim is taken for. Absent (a stack
   * booted with no tenancy service) reads as "unknown".
   */
  tenancyPosture?: () => string | undefined;
  /**
   * [#10749] Field-visibility authority used to redact the payload snapshot at
   * serve time. Usually attached after construction via
   * {@link ApprovalService.attachFieldVisibility}, because the security plugin
   * may register after this one. Absent ⇒ snapshots are served unredacted,
   * exactly as before this seam landed. A resolver is asked on every read;
   * its `undefined` means no source is installed.
   */
  fieldVisibility?: FieldVisibilitySource | (() => FieldVisibilitySource | undefined);
  /**
   * [#8652] Objects on which a user holding READ access to the target business
   * record may also see that record's approval requests and action history —
   * read-only. This is the HOST's half of the opt-in; the other half is the
   * object's own declaration, `enable.approvalsVisibleToReaders: true`, which
   * the service reads from the live registry on every call (#22560). Either
   * source turns the tier on for an object. Empty or absent here, with no
   * object declaring the flag (the default), leaves visibility exactly as it
   * was. See {@link ApprovalService.addRecordReaderVisibleIds} for the rule and
   * its boundaries.
   */
  recordReaderVisibleObjects?: string[];
  /**
   * [#11993] Deployment i18n lookup for user-facing refusal copy — an
   * `II18nService.t`-compatible function, resolved LAZILY per refusal for the
   * same reason {@link ApprovalServiceOptions.tenancyPosture} is: the i18n
   * service is registered by another plugin (ADR-0029 D8) which may start
   * after this one, and a lookup captured at construction would pin
   * `undefined` for the life of the process.
   *
   * Absent (or resolving to `undefined`) is a supported stack, not a
   * degraded one: the built-in catalog still renders the caller's locale.
   * What it adds is the override address the catalog documents —
   * `errors.approval_recall_not_submitter` — so a deployment's own
   * `translation` metadata wins over the built-in sentence.
   */
  messageTranslator?: () => ValidationMessageTranslator | undefined;
  /**
   * [#24863] The deployment's `i18n` service, through which the approvals door
   * serves a request's flow, step and object labels in the READER's locale
   * (`reader-locale-labels.ts`). Resolved LAZILY per read, for the reason
   * {@link ApprovalServiceOptions.messageTranslator} is: the provider is
   * another plugin's and may start after this one.
   *
   * Absent (or resolving to `undefined`) serves the labels as stored, the
   * authored text the request snapshotted when it opened.
   */
  i18nServiceSource?: () => ReaderLabelI18n | undefined;
  /**
   * [#35418] A position's declared `label`, by its name: what a timeline note
   * names an unheld position by when the reader's language pack holds no
   * `positions.<name>.label`. The plugin answers it from the `metadata`
   * service (`get('position', name)`), read per call for the reason
   * {@link ApprovalServiceOptions.i18nServiceSource} is.
   *
   * Absent, or answering `undefined`, the note names the position by its
   * name, as before.
   */
  positionLabelSource?: (positionName: string) => Promise<string | undefined>;
  /**
   * [ADR-0142 D6] The `ownership-queue` service, through which a `queue`
   * approver expands to the queue's members at node entry. Resolved LAZILY
   * per expansion, for the reason {@link ApprovalServiceOptions.tenancyPosture}
   * is: plugin-sharing registers it and may start after this plugin.
   *
   * Absent (or resolving to `undefined`), a `queue` approver expands to nobody
   * and says so — it contributes no slot, and the node's `onEmptyApprovers`
   * decides a slate it leaves empty.
   */
  ownershipQueues?: () => ApproverQueueSource | undefined;
  /**
   * [ADR-0157 D5] The working-calendar service (`WORK_CALENDAR_SERVICE`) a
   * `clock: 'working_time'` escalation counts its hours through. Resolved
   * LAZILY per deadline, for the reason {@link ApprovalServiceOptions.tenancyPosture}
   * is: `@objectstack/objectql` registers it and may start after this plugin.
   *
   * Absent (or resolving to `undefined`), a `working_time` deadline is refused
   * as an unresolved calendar, exactly as a kernel without the calendar object
   * refuses it: the request does not escalate and its read says why (D9) —
   * never a wall-clock answer (D2).
   */
  workCalendar?: () => Pick<IWorkCalendarService, 'addWorkingHours'> | undefined;
}

/** [ADR-0142 D6] The slice of the queue service a `queue` approver reads. */
export type ApproverQueueSource = Pick<IOwnershipQueueService, 'expandMembers'>;

/**
 * [#34579] The refusal half of a failed resume, as {@link ApprovalService}
 * carries it from the engine's answer to the stranded-decision envelope.
 */
export type ResumeRefusal = Pick<StrandedDecisionDetails, 'innerRefusal' | 'userMessage'>;
