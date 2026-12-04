// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { createHash, randomBytes } from 'node:crypto';
import {
  APPROVAL_BRANCH_LABELS,
  APPROVAL_REVISE_NODE_TYPE,
  approverTypeIsOrgScoped,
  canonicalApproverType,
  normalizeDecisionOutputs,
  type ApprovalNodeConfig,
  // [#16433] The canonical run-status vocabulary, imported for its TYPE so the
  // liveness classification below is checked against it member for member.
  type ExecutionStatus,
} from '@objectstack/spec/automation';
import {
  ExpressionEngine,
  WorkCalendarUnresolvedError,
  collectCelRootIdentifiers,
  isWorkCalendarRefusal,
} from '@objectstack/formula';
// [#10101] The SHARED platform-row organization resolver — the cloud#1395
// ruling ("A platform row's organization is the SUBJECT record's organization;
// actor context is the fallback, never the primary"), implemented once in
// `@objectstack/metadata-core` and consumed by all three sanctioned writers
// (audit stamping, this approval-row writer, the automation-run recorder). A
// writer-local re-derivation here was rejected by name (Option B): it would be
// a third answer to a question the codebase already answered two ways.
import {
  createRecordOrganizationResolver,
  type ObjectSchemaReadDelegate,
  type RecordOrganizationResolver,
} from '@objectstack/metadata-core';
import { declaredUserMessage, isObjectAbsentError, keysetWalk, strandedDecisionFailure, type StrandedDecisionDetails } from '@objectstack/types';
// [#15981 / #16166] Every built-in identity NAME is deliberately absent here:
// both arms of `isOverrideActor` read an ADR-0095 capability rung, never a name.
// `BUILTIN_IDENTITY_PLATFORM_ADMIN` went with the platform arm's name read and
// `BUILTIN_IDENTITY_ORG_OWNER` / `_ORG_ADMIN` with the tenant arm's — see that
// predicate's doc block.
import {
  ADMIN_FULL_ACCESS,
  ORGANIZATION_ADMIN_GRANTS,
} from '@objectstack/spec/identity';
import type {
  IApprovalService,
  ApprovalRequestRow,
  ApprovalActionRow,
  ApprovalActionAttachment,
  ApprovalDecisionAdmission,
  ApprovalDecisionInput,
  ApprovalDecisionResult,
  ApprovalRecallInput,
  ApprovalRecallResult,
  ApprovalSendBackInput,
  ApprovalSendBackResult,
  ApprovalResubmitInput,
  ApprovalResubmitResult,
  ApprovalStatus,
  ApprovalCancelReason,
  ResumeFailureReport,
  ISecurityService,
  SecurityContext,
} from '@objectstack/spec/contracts';
// [#7135] The full `resolveAuthzContext` envelope — what `IApprovalService`
// declares for every one of these context parameters since commit aa4b90d9a (the
// full-envelope ruling: enforcement adjudicates on the whole envelope, never a per-site
// subset). Annotating the implementation with the retired six-field shape is
// what forced this file to cast its way out of its own contract to read
// fields the caller had already supplied.
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { FlowInnerRefusalSchema } from '@objectstack/spec/api';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { DecisionAdmissions } from './decision-admission.js';
import type { IOwnershipQueueService } from '@objectstack/spec/contracts';
import type { IWorkCalendarService } from '@objectstack/spec/contracts';
import {
  canServeApiOperation, isFileIdToken, referenceTargetOf, SINGLE_OPTION_TYPES, MULTI_OPTION_TYPES,
} from '@objectstack/spec/data';
import type { EnableLike, EngineQueryOptions, ObjectCapabilitiesParsed } from '@objectstack/spec/data';
import { validateActionParams } from '@objectstack/spec/ui';
// [#11993] The SANCTIONED renderer for OPERATION-level refusal copy. The
// Operation Message Catalog is the ONE seat for these sentences — its own
// header bars both a package-local string table and a second rendering
// mechanism for a second producer, and commit aa5994e17 landed this service's key
// (`approval_recall_not_submitter`) into it ahead of this consumer half.
import { renderOperationMessage, type ValidationMessageTranslator } from '@objectstack/spec/system';
import {
  describePackageScopedHolder,
  hasPlatformAdminStanding,
  holdsPlatformPermissionSet,
  isGrantActive,
  omitInternalFieldsFromWriteResponse,
  PackageScopedNameRefusedError,
  resolveReadableParentIds,
  resolveUserAuthzGrants,
  vetOrganizationClaim,
  withoutOperationPrivateKeys,
} from '@objectstack/core';
import type { HeldPermissionSets, PackageScopedHolder, PackageScopedRefusal } from '@objectstack/core';
import type { TenancyPosture } from '@objectstack/spec/security';
import { normalizeTenancyPosture, postureEnforcesWall } from '@objectstack/spec/security';
import {
  filterApproversWhoCanRead,
  resolveApproverDirectoryOrg,
  type ApproverOrgScopeDeps,
  type ApproverOrgScopeEngine,
} from './approver-org-scope.js';
// The ONE equivalence between a slot address and the caller's identity — read
// by the acting path, the "My Pending" filter, the participant gate, the
// decision methods' slot test and `can_act` alike (`approver-address.ts`).
import {
  actingAddresses,
  actorAddresses,
  addressedPosition,
  equivalentApproverAddresses,
  heldSlot,
  isPlatformAdminAddress,
  pendingSlateAsDoorsRead,
  readStoredSlate,
  readsAsPlatformAdminAddress,
  slateHoldsPlatformAdminAddress,
  withoutPlatformAdminAddress,
  PLATFORM_ADMIN_ADDRESS,
  positionAddresses,
  slateNamesAPerson,
  type ActingCaller,
} from './approver-address.js';
import { labelOrMachineName, requestDisplayLabels, slateLabelOf } from './display-labels.js';
import { flowHostsChildRuns, flowRoute, type RouteFlowGraph } from './approval-route.js';
import { ranArmedBody as runRanArmedBody } from './run-body-witness.js';
import {
  ADMIN_RESCUE_NOTE_SNAPSHOT_KEY,
  adminRescueNoteOf,
  adminRescueNoteText,
  adminRescuePositions,
  adminRescueReason,
  slatePositions,
  type AdminRescueNote,
} from './admin-rescue-note.js';
import {
  SUBMITTER_EXCLUSION_NOTE_SNAPSHOT_KEY,
  submitterExclusionNoteOf,
  submitterExclusionNoteText,
  type SubmitterExclusionNote,
} from './submitter-exclusion-note.js';
import {
  NO_APPROVER_NOTE_SNAPSHOT_KEY,
  namesNoOneBut,
  noApproverNoteOf,
  noApproverNoteText,
  noApproverNotice,
  noApproverPositions,
  noApproverSlots,
  noApproverWho,
  submitterRefusalUserMessage,
  type NoApproverNote,
  type SubmitterApprovalRefusal,
} from './no-approver-note.js';
import { RECORD_DELETED_CANCEL_REASON, recordDeletedCancelNoteText } from './record-deleted-cancel-note.js';
import {
  flowNameOfProcess,
  localizeRequestLabels,
  negotiatedReaderLocale,
  readerLabelsFor,
  type ReaderLabelI18n,
  type ReaderLabels,
} from './reader-locale-labels.js';
import type { SlotLabelSource } from './display-label-backfill.js';
import { recordsHeldByLockingApproval } from './lifecycle-hooks.js';
import {
  redactSnapshot,
  resolveReadableSnapshotFields,
  type FieldVisibilitySource,
} from './payload-redaction.js';
import { APPROVAL_REQUEST_CHILD_OBJECTS, type RequestVisibilitySource } from './request-read-gate.js';
import {
  ABANDONED_SNAPSHOT_KEY, detailRowHeldByLockingApproval, detailRowsHeldByLockingApproval, nodeConfigLocksRecord,
  recordHeldByLockingApproval,
} from './lifecycle-hooks.js';
import { PendingApproverReadGrantSource, type PendingApproverReadGrants } from './pending-approver-read-grant.js';
// The ADR-0043 pages — the ONE copy of their text, rendered by the plugin's
// self-hosted mount and by `handleActionPage` alike.
import { APPROVALS_INBOX_PATH, renderConfirmPage, renderResultPage } from './action-link-pages.js';
import { consolePageLink, type ConsolePageComposer } from './public-base-url.js';
import { APPROVAL_EMAIL_CHANNELS, EMAILED_APPROVAL_TOPICS } from './approval-email-templates.js';
import { enMessages } from './translations/messages.js';
import { closedValuesOf, judgeApprovalOpening, type OpeningFlow } from './approval-opening-check.js';
import { approvalStepLabels, flowBodyReadable, openBranchAtEnd, openBranchWhy, runFlowBody } from './approval-fanout-judge.js';
import { gapsAreAboutTheField, openingRefusalText } from './approval-opening-refusal.js';
import { closeRequestForEndedRun, type EndedRunCloseAnswer, type EndedRunStatus } from './approval-ended-run-close.js';
import {
  APPROVER_ORIGINS_SNAPSHOT_KEY, approverOriginsOnSlate, pendingApproverOriginsOf, recordApproverOrigin,
} from './approver-origins.js';
import {
  approvalMessageKey,
  approvalNotificationText,
  subjectParams,
  type ApprovalKeyedText,
  type ApprovalNotificationText,
  type ApprovalSubjectParams,
} from './approval-notification-text.js';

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
 * [#23637] The single member of the security service's contract a lookup
 * target's title consults before the target is read as the reader: the
 * OBJECT-level read admission (`ISecurityService.canReadObject`, the engine
 * middleware's own object-level read gate, arm for arm). Optional on the
 * contract, so its absence is handled by construction.
 */
export type ObjectReadAdmission = Pick<ISecurityService, 'canReadObject'>;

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
     * #3801: the engine refuses a resume of an `approval` suspension unless
     * the signal carries this marker — the proof that the resume is the tail
     * of a decision THIS service already authorized and recorded, not a raw
     * `POST …/runs/:runId/resume` around it. Every resume below stamps it via
     * {@link ApprovalService.serviceResume}.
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
   * Read by {@link ApprovalService.flowPackageOf}: an approval step is written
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
   * once two packages hold the name ({@link ApprovalService.requestFlow}).
   * ⚠️ Methods `AutomationEngine` implements publicly. Optional: absent, every
   * flow is read by its bare name.
   */
  getFlowSlots?(name: string): ReadonlyArray<{ packageId: string | null }>;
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
   * {@link ApprovalService.assertRunResumable}: a parked row outlives its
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
   * see {@link ApprovalService.expectedPauseNode}.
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
  suspensionOf?(runId: string): Promise<{ runId: string; flowName: string; nodeId: string; correlation?: string } | undefined>;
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
   * {@link ApprovalService.resumeRecordedOutcome} (and, since #15970, by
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
type SubflowParentStrandReport = { runId: string; repairable: boolean; error: string } & ResumeRefusal;

/** A run parked at a `map` node on one item, as {@link ApprovalResumeSurface.suspendedMapParentOf} answers it. */
type BatchParent = { runId: string; flowName: string; nodeId: string; correlation?: string };

/** What the revise-window recall read about the batch above its item before cancelling it. */
type BatchLookup = { parent?: BatchParent } | { lookupFailure: unknown };

/** What {@link ApprovalResumeSurface.inspectConsumedSuspension} answers. */
type ConsumedSuspensionVerdict =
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
   * (`MessagingService.getChannel`), or `undefined`. Read to ask for `slack`
   * only while the composition mounts it. Optional — a messaging service
   * without it is never asked for `slack`.
   */
  getChannel?(id: string): unknown;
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

/**
 * What an approval notification hands to the messaging service: the
 * `EmitInput` payload fields the delivered notification is built from.
 *
 * `body` is the text the recipient reads under the title. Messaging builds the
 * inbox row's `body_md`, and each channel's fallback rendering, from
 * `payload.body` and no other field, so the text is declared here rather than
 * left to a free-form bag: a call site that spells it any other way does not
 * compile. Spelled `message`, it once reached every recipient as an empty body.
 *
 * ⛔ [#24564] No field carries a bearer credential: no ADR-0043 action link and
 * no raw action token, in any spelling. Messaging KEEPS this payload — verbatim
 * on the `sys_notification` event row, and snapshotted onto every
 * `sys_notification_delivery` row it enqueues — so anything in it is in the
 * database for as long as those rows live. ADR-0043's storage axis is that the
 * database holds no usable link (`sys_approval_token` stores digests only),
 * and a raw link here is a usable link at rest. The shape is closed so that a
 * call site handing one over does not compile; {@link ApprovalService.issueActionTokens}
 * says where a raw token may travel instead.
 */
type ApprovalNotificationPayload = {
  /** The headline. */
  readonly title: string;
  /** The text under the headline. */
  readonly body: string;
  /** Where opening it lands; `notify()` narrows the approvals inbox to the request. */
  readonly actionUrl: string;
  /**
   * [#30509] The same request page as `actionUrl`, prefixed with the
   * deployment's public origin when one resolves (`publicBaseUrl`) and
   * [#34862] the Console's mount (`consolePageLink`), for a
   * channel read outside the Console: the approval e-mail's link
   * (`approval-email-templates.ts`). Set by `notify()` beside the
   * deep-linked `actionUrl` on the notices that go by e-mail
   * (`EMAILED_APPROVAL_TOPICS`); `actionUrl` stays relative because the
   * Console routes on it. It opens the request page for a signed-in reader and decides
   * nothing: not an ADR-0043 action link.
   */
  readonly approvalUrl?: string;
};

/**
 * [#24978] An approval notification's payload and its keys, from the ONE
 * {@link approvalNotificationText} call that builds both: the literal `title` /
 * `body` the payload has always carried, and beside it the catalog keys the
 * messaging service renders per recipient at delivery.
 */
function approvalNotice(text: ApprovalNotificationText): {
  payload: ApprovalNotificationPayload;
  keyedText: ApprovalKeyedText;
} {
  return {
    payload: { title: text.title, body: text.body, actionUrl: '/system/approvals' },
    keyedText: text.keyedText,
  };
}

/**
 * [#26181] What an approval notification says, as `notify()` takes it:
 *
 *  - a notice that names no record (a person's own words under a keyed
 *    headline) — its {@link approvalNotice} as built;
 *  - a notice about a record — the record (`about`) and the sentence built
 *    around the name each recipient reads for it (`text`). The name is the
 *    recipient's to read (ruling A′): the record's title as they may read it,
 *    else its id ({@link ApprovalService.subjectNamesFor}), so the sentence is
 *    built once per name, never once for everyone.
 */
type ApprovalNoticeInput =
  | (ReturnType<typeof approvalNotice> & { readonly about?: never; readonly text?: never })
  | {
    readonly about: { readonly object: string; readonly recordId: string };
    readonly text: (subject: ApprovalSubjectParams) => ApprovalNotificationText;
    readonly payload?: never;
    readonly keyedText?: never;
  };

/** Minimum time between submitter reminders on one request. */
export const REMIND_COOLDOWN_MS = 4 * 60 * 60 * 1000;

/** Named job under which the SLA escalation scan is registered (ADR-0042). */
export const ESCALATION_JOB_NAME = 'approvals-sla-escalation';
/** Default interval between SLA escalation scans. */
export const ESCALATION_SCAN_INTERVAL_MS = 5 * 60 * 1000;
/**
 * The SLA sweep's ACTING identity — what it names as `actorId` when it
 * auto-decides through `decide()` under {@link SYSTEM_CTX}, because the
 * system-context arm of `resolveActor` requires an explicit actor.
 *
 * ⛔ It is never RECORDED. Every actor column the sweep writes — the
 * `escalate` row, the auto-decision it then takes, `sys_notification.actor_id`
 * through `notify` — is a `sys_user` lookup, and under ADR-0118 D1 such a
 * column holds a user id or `null`, never a sentinel: a machine has no
 * `sys_user` id, so it records `null` ({@link recordedActor}). That the sweep
 * acted is the row's own kind (`escalate`, with the configured action in its
 * comment), and its auto-decision is the `approve` / `reject` the same
 * request records right after it. Rows stored before this rule carried this
 * string in `actor_id`; the boot-time `backfillActionSlots` nulls them.
 */
export const SLA_ACTOR_ID = 'system:sla';
/**
 * Read-side legacy window for the #12278 `escalation.enabled` default flip
 * (maintainer ruling 2026-08-27, Option C).
 *
 * Until the flip, `ApprovalEscalationSchema` declared `enabled` with
 * `.default(false)` while this sweep never read the key — and the
 * approval-node executor parses node config through that schema before
 * `openNodeRequest` snapshots it onto the request row. Every request opened
 * from a flow that OMITTED `enabled` therefore stores a MATERIALIZED
 * `enabled: false` in `node_config_json`, byte-identical to an authored
 * `false`, and every such stored row is escalating today (measured basis on
 * the ruling: the console inspector cannot author a `timeoutHours` without
 * toggling the switch on, so no stored `false + timeoutHours` row carries an
 * enforceable off-intent that today's runtime honours).
 *
 * The sweep's `enabled === false ⇒ skip` gate below therefore applies only to
 * snapshots created at/after this cutoff (written by post-flip code, where
 * `false` survives the parse only when an author wrote it). Older snapshots
 * keep today's behaviour — they escalate — and the window retires itself as
 * those pending requests drain; no tenant row is ever rewritten.
 *
 * Known, deliberate bound (recorded on #12278): an install that upgrades LONG
 * after this date has pending requests created between the cutoff and its
 * upgrade whose materialized `false` post-dates the cutoff; those honour the
 * declared off. The alternative (a per-install marker or a stored-data
 * normalization) buys that edge back at the price of new machinery or tenant
 * writes — both rejected as the more expensive option under the ruling's
 * "pick the cheaper transition" instruction.
 */
export const ESCALATION_ENABLED_FLIP_CUTOFF_MS = Date.parse('2026-08-28T00:00:00Z');
/** How the dead-run sweep must treat one `ExecutionStatus` member. */
type RunLiveness = 'terminal' | 'live';

/**
 * EVERY `ExecutionStatus` member (`@objectstack/spec`), classified for the
 * dead-run sweep: `'terminal'` means the run has stopped and will never resume,
 * so a request still pending on it is orphaned (#3456); `'live'` means it may
 * still move, and the sweep must leave it strictly alone.
 *
 * ## Why a total MAP and not a list of the terminal ones (#16433)
 *
 * This was a hand-copied FOUR-member subset — `completed`, `failed`,
 * `cancelled`, `timed_out` — written when `ExecutionStatus` had eight members
 * and correct on the day it was written. #14945 then appended `refused`
 * ("Terminal, never resumed"), and this subset did not grow with it: the sweep
 * `continue`d past a refused run, so a pending approval on it read ALIVE and
 * was never released. Nothing went red, because a subset that is missing a
 * member is still a valid subset.
 *
 * ⚠️ Note what #14945's author DID do, directly above that member: *"Appended
 * last so every reader that indexes `.options` keeps its positions."* That is a
 * real precaution, taken with downstream readers genuinely in mind — but it
 * protects readers that index the enum BY POSITION. **This reader hand-copied
 * a subset, which lives by CONTENT, and position-safety does nothing for it.**
 * ⇒ Enum-growth compatibility reasoning points naturally at order and index;
 * the copies that rot are the ones keyed on membership, and they rot silently.
 *
 * So the repair is not "add `refused`" — that produces a five-member hand-copy
 * with the identical trap re-armed for the tenth member. It is not "derive the
 * terminal set from the enum" either: `running` and `paused` are obviously not
 * terminal, and a wholesale derivation would make every FUTURE member terminal
 * by default — the same silent default pointing the other way, and pointing at
 * the worse outcome (releasing approvals out from under live runs).
 *
 * What this map is instead: a TOTAL function over the enum, so growth forces a
 * decision. `satisfies Record<ExecutionStatus, RunLiveness>` is exhaustive in
 * both directions — a tenth member added to `ExecutionStatus` with no entry
 * here fails to compile, and an entry for a member the enum dropped fails too.
 * `run-status-liveness.test.ts` asserts the same totality at RUNTIME against
 * `ExecutionStatus.options` and drives every member through the real sweep, so
 * the classification and the behaviour cannot drift apart either.
 *
 * ⛔ Terminality is NOT declared machine-readably in the SPEC — `refused`'s
 * terminality lives in a COMMENT beside the enum member, and a comment is not a
 * gate. The `TERMINAL_RUN_STATUSES` exported by `@objectstack/service-automation`
 * is a DIFFERENT vocabulary (which terminal states a run may be RECORDED in,
 * tied to `sys_automation_run.status`' options), and that package is only a
 * devDependency here. Hence a local total map rather than a shared import; see
 * the card for the spec-level proposal.
 *
 * [#15788] That list used to exclude `refused` on purpose — nothing could write
 * the value — and now includes it, because the `end` executor produces it. The
 * two vocabularies AGREE about `refused` today; they are still not the same
 * question, so this map stays the authority for THIS sweep. ⛔ Do not replace it
 * with an import on the strength of one member currently matching.
 *
 * `completed` is classified terminal alongside the failure states. The approval
 * node only writes a request row on the path where it also suspends the run,
 * and every in-band transition (decide / recall / send-back / resubmit)
 * finalises the request *before* it resumes the run — so a completed run with a
 * still-pending request means the run was resumed out of band and left the
 * request behind.
 *
 * `pending` / `running` / `paused` / `retrying` are live. `paused` especially:
 * that is a run waiting on its own approval, the normal case.
 */
export const RUN_STATUS_LIVENESS = {
  pending:   'live',       // queued, has not started
  running:   'live',       // executing right now
  paused:    'live',       // parked at a wait/checkpoint — usually THIS approval
  retrying:  'live',       // failed and will run again
  completed: 'terminal',   // finished; a pending request means an out-of-band resume
  failed:    'terminal',   // terminated with an error
  cancelled: 'terminal',   // cancelled by hand
  timed_out: 'terminal',   // exceeded its budget
  // [#14945 / #16433] The flow reached an `end` node declaring
  // `outcome: 'refused'` — a successful evaluation that said no. The enum
  // documents it "Terminal, never resumed"; this is that sentence made
  // machine-readable for the one reader that has to act on it.
  refused:   'terminal',
  // A scheduled due time that passed while no kernel was ticking: recorded
  // once, never started, never resumed.
  missed:    'terminal',
} as const satisfies Record<ExecutionStatus, RunLiveness>;

/**
 * Run statuses that mean "this run will never resume" — DERIVED from
 * {@link RUN_STATUS_LIVENESS}, never re-typed (#16433).
 *
 * Still a closed set at the point of use, and deliberately so: the sweep treats
 * every other answer — a live status, an unknown status, or no answer at all —
 * as alive, so an unrecognised state can never cost someone a live approval.
 */
const TERMINAL_RUN_STATUSES: ReadonlySet<string> = new Set(
  Object.entries(RUN_STATUS_LIVENESS)
    .filter(([, liveness]) => liveness === 'terminal')
    .map(([status]) => status),
);

/** Whether one {@link ApprovalStatus} can leave a zombie behind (#4469). */
type RequestStrandability = 'strandable' | 'not-strandable';

/**
 * EVERY {@link APPROVAL_STATUSES} member, classified for the stranded-request
 * scan: `'strandable'` are the terminal states a decision reaches only by ALSO
 * resuming the owning run (#4469), so a row sitting in one with its run still
 * parked is a zombie.
 *
 * ## The same construction as {@link RUN_STATUS_LIVENESS}, for the same reason
 *
 * [#16433] This was the second hand-copied subset of a growing enum in this
 * file, and the card that fixed the first one asked for a reading of it rather
 * than an assumption. The reading: `APPROVAL_STATUSES` gained `cancelled`
 * (#13568) AFTER this subset was written, and `cancelled` is correctly outside
 * it — {@link ApprovalService.cancelForDeletedRecord} does NOT resume
 * the run (it cancels it since #37763, and names any it could not cancel in
 * its own `warn`), and reporting those here would bury the real findings
 * under expected ones, exactly the `recalled` argument. ⇒ the VALUE was right; only the MECHANISM was the
 * hand-copy, and nothing recorded that `cancelled` had been considered at all,
 * so the next reader could not tell "weighed and excluded" from "written before
 * it existed".
 *
 * The derived list below is byte-identical to the four-year-old literal
 * (`['approved', 'rejected', 'returned']`, in that order, which the `$in` at
 * the call site depends on). What changed is that a SEVENTH approval status now
 * fails to compile until someone classifies it.
 *
 * `recalled` is deliberately not strandable: a recall ABANDONS the request on
 * purpose, and {@link ApprovalService.recall} explicitly tolerates a run it
 * cannot resume (the withdrawal and the lock release are the point).
 * `pending` is not terminal at all.
 */
export const REQUEST_STATUS_STRANDABILITY = {
  pending:   'not-strandable',   // not terminal — still awaiting a decision
  approved:  'strandable',       // a decision that should have resumed the run
  rejected:  'strandable',       // idem
  recalled:  'not-strandable',   // deliberate abandonment; tolerates an unresumable run
  returned:  'strandable',       // send-back resumes down the `revise` edge
  cancelled: 'not-strandable',   // [#13568] platform void; never resumes (cancels the run, #37763)
} as const satisfies Record<ApprovalStatus, RequestStrandability>;

/**
 * The strandable statuses, DERIVED from {@link REQUEST_STATUS_STRANDABILITY}
 * and never re-typed (#16433). Declaration order follows `APPROVAL_STATUSES`.
 */
const STRANDABLE_REQUEST_STATUSES: readonly ApprovalStatus[] = Object.entries(
  REQUEST_STATUS_STRANDABILITY,
)
  .filter(([, strandability]) => strandability === 'strandable')
  .map(([status]) => status as ApprovalStatus);

/**
 * Where {@link ApprovalService.journalStrandedContinuation} keeps the signal a
 * stranded resume carried (#15389), inside `node_config_json`.
 *
 * A private side-channel on an existing JSON column, exactly like
 * `__decisionOutputs` beside it — not a new column and not authored node
 * config. `parseJson` is a plain parse with no schema, and every reader of that
 * JSON reads named fields, so an extra underscore key is inert for all of them.
 */
const STRANDED_CONTINUATION_KEY = '__strandedContinuation';

/**
 * Which continuations a request's CURRENT status can have issued (#15389) —
 * the compatibility the journal is checked against before it is replayed.
 *
 * ## Why the journal alone is not enough
 *
 * {@link STRANDED_CONTINUATION_KEY} records what the LAST failed resume was
 * carrying. It is written when that resume strands and it is never rewritten by
 * anything that moves the row on afterwards — so a signal can outlive the state
 * that issued it. Measured, with no injected failure beyond the strand itself:
 * a `resubmit` strands and journals `resubmit`; the submitter then recalls, and
 * a real `cancelRun` on an already-stranded run answers `false`, so the recall
 * marks the row `recalled` and leaves the run parked; `restoreConsumedSuspension`
 * re-arms the pause; and the verb replays the stale `resubmit`, opening a fresh
 * `pending` round on a request somebody deliberately withdrew — statuses
 * `["recalled","pending"]`. Every step is an ordinary operator or submitter
 * action answering ordinarily.
 *
 * ⛔ Clearing the journal after a successful replay does NOT close this: the
 * offending replay is the FIRST replay of that journal, so a clear that fires
 * after a replay succeeds can never run before the advance it would prevent.
 * Measured — with such a clear in place, both limbs still reach `resumed: true`.
 * The check has to happen BEFORE the journal is returned, which is where it is.
 *
 * ## Reading the table
 *
 * Each row is "what a row in this status can have issued", not "how many
 * writers the status has" — the two are different questions and only this one
 * gates a replay. `returned` carries two issuers by construction (`sendBack`
 * writes it and resumes down `revise`; a later `resubmit` on that same row
 * resumes down `resubmit` and writes NO status, so the row still reads
 * `returned`), so both signals are compatible with it and the journal says
 * which one actually stranded. `recalled` admits `recall` alone: a recall
 * stranded by a build that HAS the journal replays exactly, and that is the one
 * population a `recalled` row is replayable for.
 *
 * ⛔ A status absent from this table (`pending`, `cancelled`, anything new)
 * admits NOTHING, deliberately: a status whose replayable continuations nobody
 * has enumerated is not a status this verb may guess at.
 */
const CONTINUATIONS_A_STATUS_CAN_ISSUE: Readonly<Record<string, readonly string[]>> = {
  approved: ['approve'],
  rejected: ['reject'],
  returned: ['revise', 'resubmit'],
  recalled: ['recall'],
};

/**
 * The second oracle's verdict: which unrecoverable shape this run is in, or
 * `undefined` for every run that must NOT be reported (#13909).
 *
 * Written as an explicit switch, not `status !== 'completed'`, because the
 * negatives are the load-bearing half — a widening that reports everything the
 * old `if (terminal) continue` used to skip would bury the finding it exists to
 * surface. Each skip below is a distinct reason, and each is pinned by its own
 * test.
 *
 * The engine writes exactly four run statuses (`paused`, `completed`, `failed`,
 * `cancelled`); the spec's `ExecutionStatus` vocabulary is wider (`timed_out`,
 * `retrying`, …) and nothing in the engine writes the rest today. The `default`
 * arm therefore stays SILENT rather than reporting: a status this code does not
 * recognise is not evidence a decision was stranded, and condemning on it would
 * make every future status a false positive until someone noticed.
 */
function classifyStrandedRunState(run: { status?: string } | null | undefined): StrandedRunState | undefined {
  // No history row at all — the #4469 shape this inspection was built for.
  if (!run) return 'missing';
  switch (run.status) {
    // A terminal `failed` row. Reported — and, when the engine can be asked,
    // refined by the third oracle ({@link refineFailedRunState}) into which of
    // the three `failed` shapes it is. This arm alone cannot tell them apart:
    // the row reads identically for a resume that consumed the pause and
    // threw downstream and for an ancestor `failAncestors` cascade-failed —
    // and [#15222] which of THOSE is repairable is itself no longer decided by
    // the shape: an ancestor whose descendant is repairable is journalled and
    // re-armed with it. `'failed'` here means "reported, undifferentiated".
    case 'failed':
      return 'failed';

    // ── The negatives, each for its own reason ──────────────────────────────
    // The decision advanced the flow and the flow finished. Healthy.
    case 'completed':
      return undefined;
    // Deliberately terminated by an operator (`cancelRun`, ADR-0044). The run
    // stopping is the intended outcome, exactly as `recalled` is on the request
    // side — reporting it would bury the real findings under expected ones.
    case 'cancelled':
      return undefined;
    // The history's last row says `paused` while the suspension store says no
    // live pause. That is AMBIGUOUS, and the ambiguity is not resolvable from
    // one scan: a resume in flight right now has consumed the suspension and
    // not yet written its terminal row, and reads exactly like a process that
    // died in the same window. Condemning it would name every concurrently
    // resuming approval — so this stays SKIPPED, the conservative arm this
    // whole method is built on.
    case 'paused':
      return undefined;
    default:
      return undefined;
  }
}

/**
 * [#15358] The third oracle's verdict over a `failed` row — which of the three
 * differentiated shapes it is, read from the engine's own consumed-suspension
 * witnesses — or `undefined` for the one answer that means the row is not
 * stranded after all.
 *
 * ⛔ Absence of the discriminator is NOT an input here, on purpose: this runs
 * only when the engine answered. A surface without the member never reaches
 * it and the row stays `'failed'` (see {@link StrandedRunState}) — reading
 * "the engine could not be asked" as "not a strand" would call the repairable
 * row dead, which is #15555's false negative one surface over.
 */
function refineFailedRunState(verdict: ConsumedSuspensionVerdict): StrandedRunState | undefined {
  if (verdict.repairable) return 'repairable';
  switch (verdict.reason) {
    // The strand happened; the store could not keep the snapshot, and the
    // engine asked holds no hot copy. Its own class — see the type below.
    case 'SNAPSHOT_DROPPED':
      return 'snapshot_dropped';
    // Neither witness holds anything: never paused, the snapshot is no longer
    // held, or [#15222] a cascade whose own descendant was beyond repair — the
    // one cascade shape that is still journalled nothing, deliberately, so the
    // report never promises a chain repair that could not be completed.
    case 'NO_CONSUMED_SUSPENSION':
      return 'unrepairable';
    // Re-armed between the two reads (an operator's restore landed while this
    // scan was running): the run is alive and resumable, which is what the
    // first oracle would have said a moment later. Not stranded.
    case 'RUN_SUSPENDED':
      return undefined;
    // An answer this build does not know (an engine ahead of this plugin).
    // Fail-closed exactly as an absent member: reported, undifferentiated —
    // never condemned on a word this code cannot read.
    default:
      return 'failed';
  }
}

/**
 * WHY a terminal request's run is unrecoverable — the shapes the inspection
 * reports, which have different causes and different remedies (#13909;
 * split three ways by the #15358 B′ ruling, 2026-09-07).
 *
 *  - `missing` — `getRun` finds no history row at all (#4469's original shape):
 *    the run was lost before it could record anything, typically a pause that
 *    never reached a durable store and did not survive a restart.
 *
 * The other four all describe a run that DID record a terminal `failed` row.
 * The engine consumes a suspension *before* running the downstream nodes
 * (`AutomationEngine.resumeInternal`: `forgetSuspendedRun(run, 'resumed')`
 * precedes `traverseNext`), so a downstream node that merely THREW threw with
 * the pause already gone — the catch arm recorded `failed` and there is no
 * suspension left to resume. The decision is durable and the flow stopped
 * mid-continuation. What differs is whether anything can put the pause back,
 * and `status` alone cannot say — the three differentiated members come from
 * the engine's own consumed-suspension witnesses
 * ({@link ApprovalResumeSurface.inspectConsumedSuspension}):
 *
 *  - `repairable` — the engine holds the consumed suspension (in its journal
 *    or on the durable row): the #13909 strand. `restoreConsumedSuspension`
 *    re-arms it and {@link ApprovalService.continueRestoredRun} re-issues the
 *    decision. The remedy is a repair.
 *  - `snapshot_dropped` — the run DID strand, but the store could not persist
 *    the snapshot (over its row budget) and the engine asked holds no hot
 *    copy. Repairable only by the process that stranded it, while that process
 *    lives; the restore verb refuses it elsewhere naming the budget. ⛔ Not
 *    folded into either neighbour: as `repairable` it over-reports, as
 *    `unrepairable` it is #15555's false negative. Reported as what it is.
 *  - `unrepairable` — the engine holds NO consumed suspension: the run never
 *    paused at all; or it did strand and its snapshot is no longer held (the
 *    journal evicted a copy whose write never landed; the run was restored and
 *    then finished; a store class without `loadTerminal`, after a restart); or
 *    it was cascade-failed by a descendant that was ITSELF beyond repair —
 *    the engine's `NO_CONSUMED_SUSPENSION` covers all three and does not say
 *    which. The label is faithful to the verb: nothing re-arms it; the remedy
 *    is a new run, not a restore.
 *    ⚠️ [#15222] A cascade-failed ancestor is NOT this label by default any
 *    more. `failSuspendedRun` journals the pause it consumes whenever the
 *    descendant that cascaded into it is repairable, and the restore verb
 *    re-arms leaf and ancestors as one unit — so those ancestors report
 *    `repairable`, and restoring any member of the chain repairs all of it.
 *  - `failed` — the engine COULD NOT BE ASKED which of the three it is, or
 *    was asked and could not answer. Three ways in: the attached surface has
 *    no `inspectConsumedSuspension` (an engine build older than this plugin,
 *    or a test double); the read THREW (a store outage); or the host resolved
 *    a malformed verdict, violating its own declared surface (commit 8c7cca1ce). Today's
 *    undifferentiated label, kept on purpose as the fail-closed fallback
 *    (#15358 ruling, item 1): a failure to differentiate is not evidence, so
 *    the row is reported and its repairability left unstated — ⛔ never
 *    `unrepairable`, ⛔ never dropped from the report.
 *
 * ⚠️ This names the shapes for the REPORT only. It is not a run state: the
 * engine's own vocabulary is still `'completed' | 'paused' | 'failed'`
 * (`AutomationResult.status`) and nothing persists or queries "stranded".
 * Giving the condition a platform-level name is #13909's own deliverable.
 */
export type StrandedRunState = 'missing' | 'failed' | 'repairable' | 'snapshot_dropped' | 'unrepairable';

/**
 * The continuation an approvals door already issued once, kept so it can be
 * issued AGAIN after an operator re-arms the pause it was refused on (#15389).
 *
 * Stashed under `__strandedContinuation` in `sys_approval_request`
 * `node_config_json` — the same private side-channel `__decisionOutputs`
 * already uses, rather than a new column: this is recovery bookkeeping for a
 * rare failure path, not part of the authored node config, and every reader of
 * that JSON reads named fields.
 */
export interface StrandedContinuationSignal {
  /** The `approve` / `reject` / `revise` / `resubmit` edge the outcome walks. */
  branchLabel?: string;
  /** The exact flow-variable payload the original resume carried. */
  output?: Record<string, unknown>;
  /** Outcome label for the {@link strandedDecisionFailure} envelope. */
  decision: string;
  /** How the original door described the outcome in prose, e.g. `the reject decision`. */
  what: string;
  /**
   * The decider the original resume carried ({@link ApprovalResumeSurface}'s
   * `resumedBy`), so a replay continues the nodes after the decision as the
   * person who decided, never as the run's trigger user. Absent when the
   * original carried none.
   */
  resumedBy?: string;
  /**
   * The administrator the original resume named as impersonating
   * {@link resumedBy} (`ResumeSignal.impersonatedBy`), so a replay stamps the
   * decider's segment exactly as the decision did. Absent when the original
   * carried none.
   */
  impersonatedBy?: string;
}

/**
 * Outcome of {@link ApprovalService.continueRestoredRun} (#15389).
 *
 * ⚠️ Deliberately its own shape rather than a reuse of `ApprovalDecisionResult`:
 * the #16472 family ruling settled that contract for `decide` (#15556) and
 * `recall` (#15970) by name, and this repair-replay verb is neither of those
 * doors — reusing their shape here would answer a question nobody asked.
 * Nothing here changes what `decide` answers.
 */
export interface ApprovalContinuationResult {
  /** True when the restored pause was consumed and the flow moved on. */
  resumed: boolean;
  /** The run this continued — the one the request has always named. */
  runId: string;
  /** The outcome that was replayed, exactly as it was first recorded. */
  decision: string;
  /** The edge it walked. */
  branchLabel?: string;
  /**
   * Where the replayed signal came from, so a caller can tell an EXACT replay
   * from an inferred one:
   *
   * - `journal` — the failing door stashed the literal signal it sent, so this
   *   is a byte-for-byte re-issue.
   * - `reconstructed` — no stash (the strand predates that journalling, or its
   *   write failed), so the signal was rebuilt from the row's recorded outcome.
   *   Exact for every status this verb accepts; the one shape it CANNOT rebuild
   *   is refused rather than guessed (see the method's `AMBIGUOUS_RECORDED_OUTCOME`).
   */
  source: 'journal' | 'reconstructed';
  /** Set only on the tolerated non-failure: a concurrent resume already had it. */
  resumeError?: string;
}

/**
 * One terminal request whose owning flow run is unrecoverable (#4469) — the
 * decision was recorded and the flow never moved. Reporting shape only: the
 * sweep never rewrites these rows (see
 * {@link ApprovalService.inspectStrandedRequests}).
 */
export interface StrandedApprovalRequest {
  requestId: string;
  /** Terminal status the request reached — the decision that WAS recorded. */
  status: string;
  /**
   * The `flow_run_id` that resolves to no live suspension and no recoverable
   * run — see `runState`: no history row at all (`missing`), or a terminal
   * `failed` row (`repairable` / `snapshot_dropped` / `unrepairable`, or
   * `failed` when the engine could not say which).
   */
  runId: string;
  /**
   * Which unrecoverable shape this is — see {@link StrandedRunState}. Carried
   * because the shapes need different remedies: a `missing` run has no history
   * to read; a `repairable` one is put back by `restoreConsumedSuspension` and
   * continued by {@link ApprovalService.continueRestoredRun} — and [#15222]
   * that restore re-arms every run of a nested chain, so a `repairable` row
   * may be repaired by restoring a DIFFERENT row of the same tree; an
   * `unrepairable` one is refused by that verb and needs a new run. An
   * operator reading `'failed'` has to ask the engine directly.
   */
  runState: StrandedRunState;
  flowName?: string;
  /** Approval node the run should have continued from. */
  nodeId?: string;
  objectName: string;
  recordId: string;
  organizationId?: string | null;
  completedAt?: string;
  /** `config.approvalStatusField`, when the node mirrors status onto the record. */
  mirrorField?: string;
  /** What that mirror field currently reads — usually the stale value an operator sees. */
  mirroredStatus?: string;
}

/** Default lifetime of an actionable-link token (ADR-0043). */
export const ACTION_TOKEN_TTL_MS = 72 * 60 * 60 * 1000;

/**
 * The ADR-0043 action page's path: where {@link ApprovalService.actionLinkUrl}
 * points, and where the confirm page's form posts the token back. Relative on
 * purpose, as the self-hosted mount's form action is.
 */
const ACTION_PAGE_PATH = '/api/v1/approvals/act';

/** An action page, answered the way the self-hosted mount answers it. */
function actionPageResponse(html: string, status = 200): Response {
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

/** Outcome of redeeming (or peeking) an actionable-link token. */
export type ActionTokenOutcome =
  | { ok: true; action: 'approve' | 'reject'; request: ApprovalRequestRow; approverId: string }
  | { ok: false; reason: 'invalid' | 'expired' | 'consumed' | 'not_pending' | 'not_approver'; request?: ApprovalRequestRow }
  // A reject link's form came back with no reason. The link is still live —
  // nothing was consumed or decided — so the page asks again.
  | { ok: false; reason: 'reason_required'; action: 'reject'; request: ApprovalRequestRow; approverId: string };

/**
 * The issues a reject's reason raises — empty when it may be recorded. The ONE
 * judge for every door that records a reject: {@link ApprovalService.decide}
 * and the action link's {@link ApprovalService.redeemActionToken} both ask it,
 * by the rules the `approval_reject` action door applies to its required
 * `textarea` param (`validateActionParams`): missing, blank, or not a string
 * is refused.
 */
function rejectReasonIssues(comment: unknown) {
  return validateActionParams([{ name: 'comment', required: true, type: 'textarea' }], { comment });
}

/**
 * The page a POST to the ADR-0043 action page answers, from its redemption
 * outcome — built once, so the plugin's self-hosted mount and
 * {@link ApprovalService.handleActionPage} answer the same status and bytes.
 *
 *  - decided: the result page, `200`;
 *  - a dead link: its explanatory result page, `200` (ADR-0043 tells a dead
 *    link on the page, never as an error status);
 *  - a reject sent with no reason: the same confirm page again, carrying the
 *    refusal, `400` — the link is live, and what was refused is the input.
 */
export function actionRedemptionPage(
  out: ActionTokenOutcome,
  page: { token: string; actPath: string; inboxHref: string },
): { status: number; html: string } {
  if (out.ok) {
    return { status: 200, html: renderResultPage(out.action === 'approve' ? 'approved' : 'rejected', out.request, page.inboxHref) };
  }
  if (out.reason === 'reason_required') {
    return {
      status: 400,
      html: renderConfirmPage({
        request: out.request, action: out.action, approverId: out.approverId,
        token: page.token, actPath: page.actPath, refusal: 'reason_required',
      }),
    };
  }
  return { status: 200, html: renderResultPage(out.reason, out.request, page.inboxHref) };
}

/**
 * System-elevated context for this service's own metadata reads and writes.
 *
 * [#7135] Typed as the full envelope so it is passed AS ITSELF. It used to be
 * declared `as const` and forced through `as unknown as
 * SharingExecutionContext` at the three sites that handed it to a CONTRACT
 * method — a double cast on an enforcement input, which switches checking off
 * for the whole argument rather than for the readonly-array mismatch that
 * provoked it.
 */
const SYSTEM_CTX: ExecutionContext = { isSystem: true, positions: [], permissions: [] };

/**
 * [decision 6840464379] The objects whose definition this service serves, as
 * their `schemaReadDelegate`, to the callers its door admits
 * ({@link ApprovalService.authorizeSchemaRead}). Both declare
 * `schemaReadDelegate: 'approvals'`; the service refuses every other name.
 */
const SCHEMA_READ_DELEGATED_OBJECTS: ReadonlySet<string> = new Set(['sys_approval_request', 'sys_approval_action']);

/**
 * One read of the participant rule ({@link ApprovalService.participantProbes}):
 * the table, its filter, the column holding the request id, and whether the
 * filter already carries the caller's organization.
 */
interface ParticipantProbe {
  object: 'sys_approval_approver' | 'sys_approval_request' | 'sys_approval_action';
  where: Record<string, unknown>;
  key: 'id' | 'request_id';
  orgScoped: boolean;
}

/**
 * [#13568] Bound on the pending requests one deleted record can carry into
 * {@link ApprovalService.cancelForDeletedRecord}.
 *
 * Not a safety valve like `lifecycle-hooks.ts`' `PENDING_LOCK_LIMIT` — that one
 * fails a WRITE closed when it cannot decide row by row, and there is no such
 * decision here: the delete has already landed, and going over the bound
 * cancels fewer rows rather than refusing anything. It exists so a pathological
 * row set cannot turn one delete into an unbounded write loop. In practice a
 * record carries one pending request (`sys_approval_request`'s own guard on
 * submit), so this is two orders of magnitude of headroom over the real shape.
 */
const RECORD_DELETE_CANCEL_LIMIT = 200;

/**
 * [#37763] Bound on the walk {@link ApprovalService.voidedRunChain} takes down
 * a chain of parked runs, so a corrupt correlation cannot loop it. Equal to the
 * engine's own bound on a run's links to its parents (`MAX_DERIVATION_HOPS` in
 * service-automation's `root-run.ts`): a chain the engine can place is one
 * this walk can read.
 */
const VOIDED_RUN_CHAIN_MAX_HOPS = 32;

/**
 * Who is acting, for the purpose of a data write made on their behalf (#3783).
 *
 * Reads the AUTHENTICATED principal off the execution context — deliberately not
 * `input.actorId`. When this was written the two could still disagree: every
 * public entrypoint took `actorId` from the request body (`body.actorId ??
 * context.userId`, see the REST approval routes) and the service only checked
 * that it named a pending approver, never that it was the caller. That was
 * called tolerable on an audit row — but the same unchecked value was the
 * authorization key, so it was in fact impersonation, and #3800 closed it:
 * {@link ApprovalService.resolveActor} now pins the actor to an identity the
 * server can prove belongs to the caller. This helper stays the separate,
 * stricter answer for a DATA WRITE, which wants the bare human id and never a
 * `type:value` slot literal or a machine sentinel.
 *
 * A caller holding a trustworthy actor with no session behind it — the ADR-0043
 * action link, whose token cryptographically binds exactly one approver — puts
 * that actor ON the context instead of relying on this.
 *
 * `null` for a machine caller (the SLA sweep passes {@link SYSTEM_CTX}), so a
 * reserved sentinel like {@link SLA_ACTOR_ID} can never surface as a `userId`.
 */
function actingUserId(context: ExecutionContext | undefined): string | null {
  const userId = context?.userId;
  return typeof userId === 'string' && userId ? userId : null;
}

/**
 * The administrator a request's context names as impersonating its user — the
 * session-resolved, attribution-only `ExecutionContext.impersonatedBy` — as a
 * non-blank string, or `undefined`. Never read off a caller's input.
 */
function impersonatorOf(context: ExecutionContext | undefined): string | undefined {
  const by = context?.impersonatedBy;
  if (typeof by !== 'string') return undefined;
  const trimmed = by.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * The PERSON an action records (ADR-0118 D1): a `sys_user` id, or `null` —
 * never the slot the action took (that is `acted_as`), never an address the
 * caller named, and never a machine sentinel. It is the one value written to
 * `sys_approval_action.actor_id` and the one actor `notify` forwards to
 * `sys_notification.actor_id`; both are `sys_user` lookups, and a non-id in
 * one drops the row from every join on it, silently.
 *
 * It is the user the CONTEXT vouches for: the session's user, or — on the
 * ADR-0043 action link, which authenticates by its single-use token — the
 * account `redeemActionToken` resolved the token's slot to. A named address
 * (`position:<p>`, an email) proves only that the caller may act under it
 * (`resolveActor`); it never named the person, and recording it as though it
 * did left the decider on no record at all — measured on a booted app, not one
 * of the rows a position-slot decision writes named them (#21411).
 *
 * A system context that vouches for nobody records nobody, whatever actor it
 * names — the SLA sweep's {@link SLA_ACTOR_ID} and the dead-run sweep
 * included. A machine has no `sys_user` id; what it did is the row's kind.
 */
function recordedActor(context: ExecutionContext | undefined): string | null {
  return actingUserId(context);
}

/**
 * Is `actorId` the submitter of request row `raw`? The one test the
 * submitter's doors — `recall`, `remind`, `resubmit` — admit a caller by.
 *
 * A request with no submitter (a run whose trigger resolved no user stamps
 * `submitter_id` null) has no one to be: the answer is `false` for every
 * actor, ⛔ never `true` for all. Each door's other arms are unchanged — a
 * system context, and the #3424 override actor, wherever that door admits
 * them — so such a request is recalled, reminded or resubmitted only by them.
 * Being able to READ a request (a pending approver, a record reader) grants no
 * right over it.
 */
function actsAsSubmitter(raw: { submitter_id?: unknown }, actorId: unknown): boolean {
  const submitter = raw?.submitter_id == null ? '' : String(raw.submitter_id);
  return submitter !== '' && submitter === String(actorId ?? '');
}

/**
 * [Maintainer ruling 2026-11-17, option B] Is request row `raw` the own
 * request of `person` — the user the context vouches for
 * ({@link recordedActor})? The one test behind `decideNode`'s refusal of an
 * override approval and `viewer.can_override_approve`, so the door and the
 * flag cannot disagree about whose request it is.
 *
 * A context that vouches for nobody (the SLA sweep, a bare system call) owns
 * no request, and a request with no submitter is no one's own: both answer
 * `false`, as {@link actsAsSubmitter} does.
 */
function overrideApprovesOwnRequest(raw: { submitter_id?: unknown }, person: string | null): boolean {
  return person !== null && actsAsSubmitter(raw, person);
}

/**
 * [Maintainer ruling 2026-11-17, option B] Does `slots` hold `address`? A
 * user id or a `type:value` literal is matched exactly, as a slate stores it;
 * an email in any letter case, the way `resolveActor` admits a named email
 * (`callerHasEmail`) — so a reassign check that keeps the submitter off a slot
 * refuses every spelling of their address that the decision door would let
 * them act under.
 */
function slotsName(slots: readonly string[], address: string): boolean {
  if (slots.includes(address)) return true;
  if (!address.includes('@')) return false;
  const folded = address.toLowerCase();
  return slots.some((slot) => slot.includes('@') && slot.toLowerCase() === folded);
}

/**
 * Max hops when following an OOO delegation chain (#1322 M1): A out → B, B out
 * → C, … Bounds the walk so a mis-configured chain can't loop or resolve
 * unboundedly; a cycle or self-reference also stops it early.
 */
const OOO_MAX_CHAIN = 8;

/**
 * Row cap on the single `sys_member` read that screens an expanded team slate
 * (#10547, {@link ApprovalService.dropMembersProvablyOutsideOrg}).
 *
 * Sized above the 10000-member cap the `sys_team_member` expansion itself
 * carries, because the screen reads MEMBERSHIP rows and a person may hold
 * several. A result that comes back at the cap is treated as no evidence at
 * all — see the truncation note on that method; the cap is therefore a
 * fail-open threshold, never a silent trim of the slate.
 */
const MEMBER_SCREEN_READ_LIMIT = 50000;

/**
 * [#29362, #29503] Rows per page of the directory holder reads
 * ({@link ApprovalService.readHoldersToCompletion}: the membership tier, the
 * position assignments, the team members, the business-unit members) — the bound each read always
 * carried, so a group held by fewer people issues the one read it always did,
 * and one held by more is read in further pages rather than cut.
 */
const HOLDER_PAGE_ROWS = 10000;

/**
 * [#29655] Rows per page of the business-unit descent's child-unit read — the
 * bound that read always carried, so a parent with fewer children issues the
 * one read it always did, and one with more is read in further pages.
 */
const CHILD_UNIT_PAGE_ROWS = 1000;

/**
 * [#29362, #29655] Why a directory read refused: what could not be read, the
 * driver's reason, and why the answer is a refusal rather than nobody. The
 * driver's error rides along as `cause`.
 */
function holderReadRefusal(scope: string, err: unknown): Error {
  return Object.assign(new Error(
    `[approvals] ${scope} could not be read: ${err instanceof Error ? err.message : String(err)}. `
    + 'Routing to a shortened slate would leave holders unasked, so the expansion refuses instead.',
  ), { cause: err });
}

/**
 * [ADR-0142 D6 as amended; ruling record 6599731698 on #29604, letter B] The
 * approver types whose failed directory read refuses the approval node. A
 * `queue`, `team` or `position` approver names a SET of people read from the
 * directory at node entry; when that read fails, the slate it would build is
 * missing people nobody can name, and every `onEmptyApprovers` policy would act
 * on that wrong slate — open on the rest of it, open on the administrators or on
 * a fallback, or approve. So the node opens on none of them.
 *
 * An `expression` approver's `resolveAs: 'team' | 'position'` values are read
 * through the same expanders, and refuse the same way ({@link
 * ApprovalService.resolveExpressionApprovers}). The other graph kinds
 * (`department` and its dialects, `org_membership_level`) are not named by the
 * ruling and keep their literal slot.
 */
const DIRECTORY_REFUSING_APPROVER_TYPES: ReadonlySet<string> = new Set(['queue', 'team', 'position']);

/**
 * [#29604] The read a failed ADR-0105 D9 cross-organization read filter names:
 * that filter's, not the directory's. One wording for the static resolver and
 * the `expression` one, so a refusal from either says the same thing.
 */
function crossOrgFilterReadFailure(directoryOrg: unknown, organizationId: unknown, err: unknown): string {
  return `the cross-organization read filter (who among the people of organization '${directoryOrg}' can read `
    + `this request of organization '${organizationId}') could not be read: `
    + `${err instanceof Error ? err.message : String(err)}.`;
}

/**
 * [ADR-0150 D3] The resolver's refusal a rejection carries, when the
 * rejection is a refused package-scoped name (the queue service's
 * `PackageScopedNameRefusedError`, read by its shape: this package does not
 * depend on the plugin that throws it).
 */
function packageScopedRefusalOf(err: unknown): PackageScopedRefusal | undefined {
  const refusal = (err as { refusal?: Partial<PackageScopedRefusal> } | null | undefined)?.refusal;
  return refusal?.status === 'refused' && typeof refusal.message === 'string' && typeof refusal.reason === 'string'
    ? refusal as PackageScopedRefusal
    : undefined;
}

/**
 * [ADR-0150 D8 row R7, #32647] A request stamped with package
 * `withdrawnPackageId` whose package the engine holds no slot of the flow
 * for: uninstalled, or no longer shipping the flow. `holders` are the
 * packages whose slots DO hold the name (`null`: the package-less slot) —
 * each another package's flow, so none is the request's.
 */
interface WithdrawnRequestFlow {
  readonly withdrawnPackageId: string;
  readonly holders: ReadonlyArray<string | null>;
}

function isWithdrawnRequestFlow(slot: unknown): slot is WithdrawnRequestFlow {
  return typeof (slot as Partial<WithdrawnRequestFlow> | undefined)?.withdrawnPackageId === 'string';
}

/**
 * [ADR-0150 D5, D8 row R7, #32647] The refusal a read of a withdrawn request
 * flow answers: the stamp is the request's exact qualifier and its package
 * holds no item of the name (`not-held-by-qualifier`), and every holder is
 * named. The sentence is the request's own — "address it by its holder", the
 * qualifier read's remedy, is no move an approver has: the request was
 * opened on the stamped package's flow, and only that package can answer it.
 */
function withdrawnRequestFlowRefusal(name: string, withdrawn: WithdrawnRequestFlow): PackageScopedRefusal {
  const candidates: PackageScopedHolder[] = withdrawn.holders.map((packageId) =>
    packageId === null ? { kind: 'environment' } : { kind: 'package', packageId });
  const stamped = withdrawn.withdrawnPackageId;
  const message = `The flow "${name}" this approval request was opened on is package "${stamped}"'s, and package `
    + `"${stamped}" no longer holds it: it is held by ${candidates.map(describePackageScopedHolder).join('; ')}. `
    + 'A request is answered only from the flow of the package it was opened on (ADR-0150 D8 row R7), never '
    + `from another package's flow of the same name: install package "${stamped}" again to act on this request.`;
  return {
    status: 'refused', reason: 'not-held-by-qualifier', type: 'flow', name, callerPackageId: stamped, candidates, message,
  };
}

/**
 * [ADR-0150 D3] What makes a refused queue name resolve, for the package the
 * step was read from — the refusal's own remedy, said for a step.
 */
function refusalRemedy(refusal: PackageScopedRefusal): string {
  const from = refusal.callerPackageId;
  if (!from) {
    return 'Running the flow again changes nothing until the name resolves: leave one holder of it in this '
      + 'environment, or name the queue from a step in a package that declares a dependency on the package '
      + 'whose queue it means.';
  }
  return `Running the flow again changes nothing until the name resolves from package '${from}': declare a `
    + `dependency on the package whose queue it means, enable that package if it is disabled, or ship the queue `
    + `in package '${from}'.`;
}

/**
 * [ADR-0142 D6 as amended; ruling record 6599731698 on #29604, letter B] The
 * approval node refuses to open because a directory read behind one of its
 * approvers failed ({@link DIRECTORY_REFUSING_APPROVER_TYPES}).
 *
 * Its own class, and never `NO_APPROVERS` or "expanded to nobody": the slate
 * was not found empty, it could not be read. The message names the approver
 * and the read that failed, and starts with `APPROVER_DIRECTORY_UNREADABLE:` in
 * the message-prefix family this service's refusals use. Retryable: nothing is
 * written before it is thrown, so the run can be started again once the
 * directory reads. No parked or auto-retry state is part of it.
 */
export class ApproverDirectoryUnreadableError extends Error {
  override readonly name = 'ApproverDirectoryUnreadableError';
  /**
   * The run can be re-triggered once the directory reads again. `false` when
   * the cause is an ADR-0150 D3 refusal of the name: a re-run is refused the
   * same way until the remedy the message names is applied.
   */
  readonly retryable: boolean;
  /** The approver whose directory read failed: its type and value as authored. */
  readonly approverType: string;
  readonly approverValue: string;
  /** What could not be read, as the read reported it. */
  readonly failedRead: string;

  constructor(input: {
    type: string;
    value: unknown;
    organizationId: string | null | undefined;
    failedRead: string;
    /** The CEL source, when the approver is an `expression` resolved as `type`. */
    expression?: string;
    cause?: unknown;
  }) {
    const approver = input.expression === undefined
      ? `approver '${input.type}:${input.value}'`
      : `approver 'expression' (resolveAs '${input.type}', value '${input.value}')`;
    const inOrg = input.organizationId ? ` in organization '${input.organizationId}'` : '';
    const read = input.failedRead.trim();
    const refusal = packageScopedRefusalOf(input.cause);
    const notOpened = 'The approval node does not open: ';
    const routedPast = ' would be routed past, so the request is not opened on the rest of the slate, on the '
      + 'declared fallbackApprovers or on the organization\'s administrators, and is not auto-approved, whatever '
      + 'the node\'s onEmptyApprovers says.';
    super(
      refusal
        // [ADR-0150 D3] A refused name is not a failed read: running the flow
        // again reads the same holders and is refused again. Its remedy is
        // the refusal's own.
        ? `APPROVER_DIRECTORY_UNREADABLE: ${approver} could not be expanded${inOrg}, because its name was refused `
          + `(ADR-0150 D3, ${refusal.reason}): ${refusal.message} ${notOpened}the people of whichever queue was `
          + `meant${routedPast} ${refusalRemedy(refusal)}`
        : `APPROVER_DIRECTORY_UNREADABLE: ${approver} could not be expanded${inOrg}, because a read behind it failed: `
          + `${read}${/[.!?]$/.test(read) ? '' : '.'} ${notOpened}the people who could not be read${routedPast} `
          + `Run the flow again once the directory can be read.`,
    );
    this.retryable = refusal === undefined;
    if (input.cause !== undefined) Object.assign(this, { cause: input.cause });
    this.approverType = input.type;
    this.approverValue = String(input.value);
    this.failedRead = input.failedRead;
  }
}

/**
 * Approver types resolved by QUERYING a graph rather than by taking `value`
 * literally (#3807). Each can legitimately come back empty — an unstaffed
 * position, an emptied team, a mis-pointed unit — and the caller then falls
 * back to a `type:value` literal that no user can act on. They are listed here
 * so that dead end gets one warning instead of passing in silence.
 *
 * `field` is deliberately absent: it resolves to the ids the record holds
 * without a lookup, so there is no "expanded to nobody" state to report.
 * `user` is absent from the SET but not from the warning (#27397): its id is
 * checked against the directory, and one that names no one takes this same
 * warning — then adds no slot, as a person type does.
 * `manager` is absent too: it names a PERSON, so an empty lookup adds no slot at
 * all ({@link PERSON_APPROVER_TYPES}) and has its own warning.
 * `business_unit` / `bu` are the accepted dialects of `department`.
 */
const GRAPH_APPROVER_TYPES: ReadonlySet<string> = new Set([
  'team', 'department', 'business_unit', 'bu', 'position', 'org_membership_level',
]);

/**
 * Approver types that name ONE PERSON (or the persons a record field holds),
 * resolved from the record — `manager` (the subject user's
 * `sys_user.manager_id`) and `field` (the user ids in `record[value]`). When
 * one resolves to nobody it contributes NO slot to the slate (#22558).
 *
 * The `type:value` literal the group types fall back to would be a slot nobody
 * can ever take for these two: the acting path admits a caller only under
 * their user id, their own account's email, or the `position:<p>` address of a
 * position they hold (`approver-address.ts`), so `manager:<value>` — printed
 * `manager:undefined` when the author omits `value`, as `manager` always does —
 * and `field:<name>` are held by no one, today or later. A slot that reads as
 * real and matches nobody is worse than no slot: the documented contract is
 * that an entry which resolves to nobody contributes nothing, and the node's
 * `onEmptyApprovers` policy decides a slate left with no approver
 * (`content/docs/automation/approvals.mdx`). In a multi-approver slate the
 * other entries carry the request — the "second entry that cannot resolve
 * empty" escape that page names for an unset manager.
 *
 * `user` needs no entry: its `value` IS the slot when it names an account,
 * and it never falls back to a literal — one that names no account adds no
 * slot and warns as the graph types do (#27397).
 * `position` keeps its literal because the literal is an acting address — a
 * holder staffed into the position later decides it, on a slate that also
 * names a person. A slate of literals alone names no one, and under the
 * default `admin_rescue` it opens on the organization's administrators
 * instead ({@link ApprovalService.openNodeRequest}).
 */
const PERSON_APPROVER_TYPES: ReadonlySet<string> = new Set(['manager', 'field']);

/**
 * [ADR-0095 D3] Does a resolved permission list hold the `TENANT_ADMIN` rung?
 *
 * The ONE spelling of "is an organization administrator" in this file. The
 * rung is derived from the {@link ORGANIZATION_ADMIN_GRANTS} capability grants
 * and from nothing else (`derivePosture` in `@objectstack/core`), so the two
 * readers here ask exactly this:
 *   - the tenant arm of {@link ApprovalService.isOverrideActor}, over the
 *     acting caller's resolved envelope;
 *   - the administrators' slate an empty `admin_rescue` request opens on
 *     ({@link ApprovalService.organizationAdministrators}), over each
 *     candidate's grants as `resolveUserAuthzGrants` resolves them in the
 *     request's organization.
 * One predicate, so the people a rescue request is routed to and the people
 * the override admits as tenant administrators cannot drift apart.
 */
function holdsTenantAdminRung(engine: unknown, held: HeldPermissionSets): boolean {
  // [ADR-0150 D3] The PLATFORM's organization-administrator set: another
  // package's set of that name confers no rung (`holdsPlatformPermissionSet`).
  return ORGANIZATION_ADMIN_GRANTS.some((n) => holdsPlatformPermissionSet(engine, held, n));
}

/**
 * The one synthetic group every administrator on a rescue slate shares, so a
 * `per_group` node reads "the organization's administrators" as ONE group
 * (any `minApprovals` of them, default one) rather than one group per person,
 * and the display drops the key as it drops every unnamed `#N` group.
 */
const ADMIN_RESCUE_GROUP = '#0';

/** One OOO delegation hop applied while resolving an approver (#1322 M1/M4). */
interface OooSubstitution {
  /** The approver who was skipped (out of office). */
  from: string;
  /** The delegate the slot was routed to. */
  to: string;
  /** The delegator's declared reason, if any. */
  reason: string | null;
}

/**
 * The CLOSED set of namespace roots an `expression` approver may reference
 * (#3447 P2). Three explicit times/sources, no `record`, no bare field names:
 * `record` means "the record at event time" everywhere else on the platform
 * (flow conditions: trigger snapshot; hooks: the write payload), so binding it
 * here — to either time — would silently alias one meaning to the other. The
 * runtime CEL env treats unknown roots as `dyn` (→ `null` → an empty slate),
 * so out-of-contract roots MUST be rejected before evaluation; both this
 * pre-check and the lint rule read the roots via
 * {@link collectCelRootIdentifiers} so they can never drift.
 */
const APPROVER_EXPRESSION_ROOTS = new Set(['current', 'trigger', 'vars']);

/**
 * Evaluation context an approval node hands to `expression` approvers
 * (#3447 P2). `current` (the live record) is supplied by openNodeRequest's
 * re-read; these two carry the other roots.
 */
export interface ApproverExpressionContext {
  /** Submit-time snapshot (the flow's `$record`) — bound as `trigger.*`. */
  trigger?: Record<string, unknown> | null;
  /** Flow variables at node entry (nested by dotted key) — bound as `vars.*`. */
  vars?: Record<string, unknown> | null;
}

/**
 * [ADR-0162 Execution item 7] The root run of a run, as the automation service
 * hands it to a node (`AutomationEngine.rootRunOf`, its `RootRun`): mirrored
 * here because this plugin deliberately does not depend on service-automation.
 * A request records the id and the start ({@link ApprovalService.openNodeRequest}).
 */
export interface ApprovalRootRun {
  /** The root run's id; the request's own `flow_run_id` when its run is the root. */
  runId: string;
  /** The key the automation service files the root run's flow under. */
  flowName: string;
  /** The object the root run was started on (with or without a record id); `null` for a root run that names none. */
  object: string | null;
  /** When the root run started (ISO 8601). */
  startedAt: string;
}

/**
 * [ADR-0162 Execution item 7] The run that carries a run's record, as the
 * automation service hands it (`AutomationEngine.recordRunOf`, its
 * `RecordRun`): the root run, or a `map` item run whose item is a record.
 * Mirrored for the reason {@link ApprovalRootRun} is.
 */
export interface ApprovalRecordRun {
  /** The record run's id. */
  runId: string;
  /** The object the record run names (with or without a record id); `null` when it names none. */
  object: string | null;
  /** The id of the record it carries; `null` for a run on no record. */
  recordId: string | null;
}

/**
 * Non-request outcome of {@link ApprovalService.openNodeRequest}: the node
 * resolved an empty approver slate and its `onEmptyApprovers: 'auto_approve'`
 * policy waved it through (#3447 P2). No `sys_approval_request` row exists —
 * nobody was ever asked — so the node must complete down its `approve` edge
 * instead of suspending.
 */
export interface ApprovalNodeAutoOutcome {
  autoApproved: true;
  reason: 'empty_approvers';
}

function uid(prefix: string): string {
  const g: any = globalThis as any;
  if (g.crypto?.randomUUID) return `${prefix}_${g.crypto.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function parseJson<T = any>(raw: unknown, fallback: T): T {
  if (raw == null || raw === '') return fallback;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) as T; } catch { return fallback; }
  }
  return raw as T;
}

/** [#24577] What {@link ApprovalService.mirroredStatusValue} answers when a transition writes nothing. */
const STATUS_NOT_MIRRORED = Symbol('status-not-mirrored');

/**
 * [ADR-0162 D5] The statuses the mirror writes for a request of an approval:
 * a closed value outside these was not written by the approval.
 */
const MIRRORED_REQUEST_STATUSES: ReadonlySet<string> = new Set(['pending', 'returned', 'approved', 'rejected']);

/**
 * [ADR-0162 Execution item 8] The request a write of the status mirror is
 * about, so that a refusal on a field the object closes on can be told on that
 * request (`ApprovalService.reportRefusedMirror`). `opening` is set by the one
 * caller that answers the refusal itself: the `pending` of an approval's first
 * request, whose refusal refuses the opening.
 */
interface MirrorRequestRef {
  readonly request: any;
  readonly step?: string | null;
  readonly opening?: boolean;
}

/** A write of the status mirror refused on a field the object closes on. */
interface MirrorRefusal {
  readonly refused: unknown;
  readonly message: string;
}

/**
 * [ADR-0162 Execution item 8] The topic of the notice the organization's
 * administrators get when a rule or a hook of the app refuses a write of the
 * status mirror on a field the object closes on.
 */
const REFUSED_MIRROR_TOPIC = 'approval.status_mirror_refused';

/**
 * [ADR-0162 D5, Execution item 8] The topic of the notice the submitter gets
 * when the approval of their record ended between two of its steps and the
 * plugin put the record back.
 */
const ABANDONED_APPROVAL_TOPIC = 'approval.abandoned';

/**
 * [ADR-0162 Execution item 8, ruling B2 on #37767] The topic of the notice
 * the organization's administrators get when an approval was decided at its
 * last step and its outcome written, while its flow could not be seen through
 * to its end after that step: it did not go on, or the plugin could not read
 * all of it.
 */
const FLOW_NOT_CONTINUED_TOPIC = 'approval.flow_not_continued';

/**
 * [ADR-0162 Execution item 8] The keys of a request's config snapshot that the
 * judgement of an approval leaves: the approval was abandoned (`__abandoned`),
 * and a later step of it could not open (`__laterStepNotOpened`). Internal
 * stamps, like `__round`: the snapshot is not authored config. The first is
 * read by the hold as well (`lifecycle-hooks.ts`), which owns its spelling.
 */
const ABANDONED_KEY = ABANDONED_SNAPSHOT_KEY;
const LATER_STEP_NOT_OPENED_KEY = '__laterStepNotOpened';

/** The run statuses a run reports while it is being advanced, or is about to be. */
const ADVANCING_RUN_STATUSES: ReadonlySet<string> = new Set(['pending', 'running', 'retrying']);

/**
 * [ADR-0162 Execution item 8] The terminal statuses of a run that reached an
 * `end` the flow declares: `completed`, and `refused` (an `end` with
 * `outcome: 'refused'`, a successful evaluation that said no). Such a run
 * stopped nowhere between two steps, so the door reads it as finished, a
 * failure it routed on the way apart. An `end` logs no step of its own, so
 * the last step of a refused run is the node before it, often the approval
 * that was just decided, and must not be read as where the run stopped.
 */
const REACHED_AN_END: ReadonlySet<string> = new Set(['completed', 'refused']);

/**
 * [ADR-0162 Execution item 8] Where a terminal run stopped, read off its step
 * log: the last step at the top level of the run (one that ran in no
 * `loop`, `parallel` or `try_catch` region), else the last step. An
 * unrouted failure is the last step a run logs, and a run that was cancelled,
 * failed by a child's failure or settled as unresumable logs nothing after
 * the node it stood on, so the last step names that node; an earlier failure
 * that the flow routed on is not where the run stopped. That sentence rests
 * on the engine writing such a run from its suspension as it was at the
 * pause: a durable store copies the run as it saves it, and a suspension held
 * in memory is copied at the pause too (#38988). Steps another branch of a
 * fan-out logged during the pause are in the run's live log, never in the one
 * it ends with. Two failures log no step for the node the run died on: the
 * engine's re-entry guard, and a suspension refused inside a region. There
 * the last step logged is the node before it, and the run is placed by that
 * node. `undefined` for a run that reached an `end` ({@link REACHED_AN_END}).
 *
 * [#38691] "The last step" is a convention of log order, and a top-level
 * fan-out breaks it: the engine runs a node's unconditional out-edges
 * together, and when one branch fails, the others are not stopped and go on
 * appending their steps to the run's log after the run has ended. So the
 * steps read here are those the run logged by its end, `endedAt` (its
 * `completedAt`; {@link loggedAfterEnd}); a step completed after it is
 * another branch's, and never where the run stood. A late step is left out
 * wherever it sits in the log, and where every step is late (which one clock
 * does not produce: see {@link loggedAfterEnd}) the whole log is read, so the
 * run is still placed. {@link childRunsOf} leaves late steps out the same way
 * and has no such fallback: there a log of late steps only passes no step,
 * which errs toward undetermined.
 */
function stopOf(
  log: ReadonlyArray<{ nodeId?: unknown; parentNodeId?: unknown; completedAt?: unknown }>,
  status: string,
  endedAt?: unknown,
): string | undefined {
  if (REACHED_AN_END.has(status)) return undefined;
  const ended = instantOf(endedAt);
  const inRun = log.filter((s) => !loggedAfterEnd(s, ended));
  const read = inRun.length > 0 ? inRun : log;
  const last = [...read].reverse().find((s) => !s?.parentNodeId) ?? read[read.length - 1];
  return last && typeof last.nodeId === 'string' ? last.nodeId : undefined;
}

/**
 * [#38691] Whether `step` of a terminal run was completed after the run had
 * ended at `ended` (its `completedAt`, as an instant): a branch of a
 * top-level fan-out that the engine did not stop when another branch failed
 * (see {@link stopOf}). Strictly after: a step completed within the same
 * millisecond as the run is read as the run's, as every step was before, and
 * a run or step with no readable instant has nothing logged after its end.
 *
 * [#38988] It assumes both instants come from one clock that does not step
 * back: each is the `new Date()` of the process that wrote it. A step the run
 * really logged reads as late only when the wall clock steps back between the
 * step and the run's end, or when another process writes the end (a cancel, a
 * child's failure or an unresumable settle of a run another instance parked)
 * with a clock behind by more than the run was parked. Then the readers
 * place the run at an earlier node and pass fewer steps, toward undetermined.
 * The plugin relies on the same clock where it compares a run's end with when
 * a request opened.
 */
function loggedAfterEnd(step: { completedAt?: unknown } | null | undefined, ended: number): boolean {
  const at = instantOf(step?.completedAt);
  return Number.isFinite(ended) && Number.isFinite(at) && at > ended;
}

/** [ADR-0162 Execution item 8] One step of a run's log, as the door reads it. */
type RunStepRead = {
  nodeId?: unknown; nodeType?: unknown; status?: unknown; parentNodeId?: unknown; startedAt?: unknown; completedAt?: unknown;
  childRunIds?: unknown; childRunIdsTruncated?: unknown;
};

/**
 * [ADR-0162 Execution item 8] How many runs one judgement of an approval
 * reads, at most, beside those it kept as ended and does not read again. It
 * is also how many runs each list of the kept reading holds
 * ({@link RunsRead}).
 *
 * A tree of more runs is read over several judgements, each reading on from
 * what the approval kept. Within the age bound such a judgement answers that
 * it cannot tell, and the approval keeps its mark. Past the bound it answers
 * so only while it keeps a run the approval had not kept; the judgement that
 * keeps none cannot finish the tree, and the approval is placed by the step
 * last decided, as a tree the judgement before it met too
 * ({@link RECONCILER_AGE_BOUND_MS}; S11 of contract review 7266979193). The
 * kept list only grows and holds this many runs, so the judgements that
 * read on are numbered: at most this many passes of the reconciler.
 *
 * The tree it does not finish is placed without being finished, which is
 * the cost the seat accepted with that rule (L1 7269166540). It is not only
 * a tree of more runs than the two kept lists hold: the walk reads the runs
 * it starts from before the runs below them, so a `map` of 199 items that
 * each call a `subflow`, about 399 runs, is already one no reading finishes
 * (N26 of delta review 7269135624). And the placement follows from the
 * flow's shape, so an approval submitted again on the same flow meets the
 * same end (N27 of that review).
 *
 * It is also how many child runs the engine names on one step before it
 * marks the step (`childRunIdsTruncated`); the suite ties the two on a real
 * run (N21 of that review), for which it is exported from this module.
 */
export const MAX_RUNS_READ_PER_APPROVAL = 200;

/**
 * [ADR-0162 Execution item 8] How long an approval's marks stand before the
 * reconciler reads a run in one of six states as stopped. It is measured
 * from the marks: every mark of the approval has stood this long. Within it
 * nothing is written for any of the six states it governs, at the
 * approval's last step as at any other (ruling 3 on #37767).
 *
 * Past it, a state says the run has stopped only where two judgements in a
 * row read it, for the same run (S14 of delta review 7269135624;
 * {@link stoodState}). The hour is counted from the marks and not from the
 * run's last movement, so an approval that waits longer than the hour
 * between two steps by design (a `wait` node, a batch over records whose
 * items are approved one by one, a child parked outside the set) is past
 * the bound from the first instant of every later resume; and a run the
 * engine is resuming reads as paused with its pause gone, or as a run with
 * no row. Only an approval that holds nothing back can wait so: the check
 * at its opening refuses each of the three between two steps of an approval
 * whose object closes on the step's field (ADR-0162 D5, condition 5), so a
 * placement inside such a passage ends a hold early and writes nothing
 * (N31 of delta review 7270552441). That state clears within the passage,
 * and the one a dead process left is read again by the next judgement. The
 * judgement that reads a state for the first time answers that it cannot
 * tell, and keeps what it read; a judgement within the bound keeps it too,
 * so an approval that was read within the hour is placed by the first
 * judgement past it. The six:
 *
 *  - a run that reports paused while its pause is gone has stopped at the
 *    last step it logged;
 *  - a run parked at a `subflow` or a `map` whose child run has ended, has
 *    no row, or will not go on itself, has stopped at that node. An item
 *    run of a `map` that carries another record is such a child once it is
 *    in a terminal status (S12 of contract review 7266979193);
 *  - a run with no row that no run the plugin read speaks for,
 *  - a run whose step log does not name every child run it started
 *    ({@link stepLogCut}; seat ruling 7258590209),
 *  - a tree of more runs than one judgement reads, once a judgement keeps
 *    no run the approval had not kept ({@link MAX_RUNS_READ_PER_APPROVAL};
 *    S11 of that review: the runs it does not get to are runs the plugin
 *    never read, and the cost is the one ruling 7258590209 accepted for a
 *    truncated step), and
 *  - the latest request's own run still parked at the step its decision was
 *    recorded on, have each stopped at the step last decided (rulings A3 and
 *    B2 on #37767, one rule).
 *
 * One hour: far past any passage a live process completes (a passage is the
 * work between a decision and the next step, run in the same call), and
 * short enough that a record a dead process left held is released the same
 * working session. A passage that begins after the hour is what the second
 * reading is for. Two judgements in a row that each fall inside a passage
 * of the same run, one passage or two, still read it as stopped: the sweep
 * clock sets how far apart two passes of one process are, and nothing sets
 * it for two processes or for a pass at boot.
 */
export const RECONCILER_AGE_BOUND_MS = 60 * 60 * 1000;

/**
 * How many steps the engine keeps of a terminal run's log before the history
 * row bounds it by bytes (its `MAX_PERSISTED_HISTORY_STEPS`). Only read by
 * {@link stepLogCut}: were the engine to keep fewer, more logs would read as
 * cut, which is the safe side. Were it to keep more, a row cut to a length
 * between the two numbers would compare as whole, so the suite pins this
 * number to the engine's (N21 of contract review 7266979193), for which it
 * is exported from this module.
 */
export const HISTORY_STEPS_KEPT = 200;

/**
 * [ADR-0162 Execution item 8; seat ruling 7258590209 on M5 of review record
 * 7258563513] Why a run's step log does not name every child run its steps
 * started, or `undefined` where it does. Such a log cannot be judged from:
 * the runs it leaves out are not read, and it does not speak for the runs
 * it does name.
 *
 *  - A step carries `childRunIdsTruncated`: its links to child runs were
 *    shed. Its execution started more child runs than the 200 the engine
 *    names on a step, or the history row shed the step's list to fit its
 *    size.
 *  - The history row of a run in a terminal status keeps fewer steps than
 *    the run logged. The row bounds the log by bytes: over the bound it
 *    keeps a tail of it, or stores none. The run's summary is folded before
 *    that, and counts one execution or one skip for every step logged, so
 *    the two are compared. A log of more steps than the engine keeps
 *    ({@link HISTORY_STEPS_KEPT}) is compared with that number: the engine's
 *    own compaction of a long log is not a cut of the row. A summary that
 *    is absent, or that dropped its per-node detail, gives nothing to
 *    compare, and the log is read as cut.
 *
 * [Ruling 7268216330 on #37767, its question q1: as built] The mark is the
 * only one the engine leaves. A log that loses whole steps carries none:
 * the engine's compaction of a log of more than {@link HISTORY_STEPS_KEPT}
 * steps, the row's halving over its size cap, a row stored as null. The
 * plugin reads what the log kept. The second case above tells a halved row
 * and a null row from the summary; a compacted log gives nothing to tell it
 * by, and a child run named only by a step the compaction dropped reads as
 * one the run went past. That is a stated limit of this release.
 *
 * A run that has not ended is read from its pause, whose step log is not
 * bounded, so only the mark applies to it.
 */
function stepLogCut(
  run: { summary?: { nodes?: ReadonlyArray<{ runs?: unknown; skipped?: unknown }>; detailOmitted?: unknown } | null },
  steps: readonly RunStepRead[],
  terminal: boolean,
): string | undefined {
  const marked = steps.find((s) => s?.childRunIdsTruncated === true);
  if (marked) return `its step '${String(marked.nodeId)}' started more child runs than it names`;
  if (!terminal) return undefined;
  const nodes = run.summary?.detailOmitted ? undefined : run.summary?.nodes;
  if (!Array.isArray(nodes)) return 'its summary does not say how many steps it logged';
  let logged = 0;
  for (const n of nodes) logged += (Number(n?.runs) || 0) + (Number(n?.skipped) || 0);
  return steps.length < Math.min(logged, HISTORY_STEPS_KEPT)
    ? `its history keeps ${steps.length} of the ${logged} steps it logged`
    : undefined;
}

/**
 * [ADR-0162 Execution item 8] A child run a step names, whether a `map` step
 * started it, and whether the run that names it went on past that step
 * (`passed`, {@link childRunsOf}).
 */
interface ChildRunRef {
  readonly id: string;
  readonly item: boolean;
  readonly passed: boolean;
}

/**
 * [ADR-0162 Execution item 8] The child runs a run's steps name
 * (`childRunIds`), to read next: every child of a `subflow` step, and every
 * item run of a `map` step, which the walk reads to tell whether it carries
 * another record (an item that is a record carries an approval of its own).
 *
 * `passed` (the seat's reading 7257555103 of ruling A3): the run went on
 * past the step that names the child. The step succeeded, and the run
 * reached an end of its flow (`reachedAnEnd`) or logged a later step by the
 * time it ended. The engine logs one step for each visit of a node, a visit
 * that paused and was resumed included, and by convention a run stands at
 * the last step it logged (as {@link stopOf} reads it), so a later step says
 * the visit is over and every child of it has ended. The convention is one of
 * log order: in a top-level fan-out a later step can be another branch's, so
 * a step a terminal run completed after its end, `endedAt`, is no later step
 * ({@link loggedAfterEnd}, #38691). Nor is such a step passed itself, on a
 * run that reached an end included (#38988): an `end` that refuses unwinds
 * the fan-out as a failure does, and the other branches go on, so the end the
 * run reached says nothing of a step completed after it. Two things are never
 * passed:
 *
 *  - the latest visit of the node a paused run is parked at (`parkedAt`),
 *    whatever was logged after it: a step on another branch of the flow can
 *    be logged after the visit that parked the run;
 *  - a step that failed, also where the flow routed its failure and went on
 *    (the maintainer's pin on that reading): what such a run did after the
 *    step says nothing of the child.
 *
 * And a log that is cut ({@link stepLogCut}, `speaks` false) passes none:
 * it does not speak for the runs it names.
 */
function childRunsOf(
  steps: readonly RunStepRead[], reachedAnEnd: boolean, parkedAt?: string, speaks = true, endedAt?: unknown,
): ChildRunRef[] {
  const out: ChildRunRef[] = [];
  const parkedVisit = parkedAt === undefined ? -1 : steps.map((s) => s?.nodeId).lastIndexOf(parkedAt);
  const ended = instantOf(endedAt);
  let lastInRun = steps.length - 1;
  while (lastInRun >= 0 && loggedAfterEnd(steps[lastInRun], ended)) lastInRun -= 1;
  steps.forEach((s, i) => {
    if (!Array.isArray(s?.childRunIds)) return;
    const passed = speaks && s.status === 'success' && i !== parkedVisit && !loggedAfterEnd(s, ended)
      && (reachedAnEnd || i < lastInRun);
    for (const id of s.childRunIds) {
      if (typeof id !== 'string' || !id) continue;
      out.push({ id, item: s.nodeType === 'map', passed });
    }
  });
  return out;
}

/** [ADR-0162 Execution item 8] The child run a parked `subflow` or `map` waits on, from its correlation. */
function childOfCorrelation(correlation: string): string | undefined {
  for (const prefix of ['subflow:', 'map:']) {
    if (correlation.startsWith(prefix)) return correlation.slice(prefix.length) || undefined;
  }
  return undefined;
}

/**
 * [ADR-0162 Execution item 8, ruling A3 on #37767] The key of a request's
 * config snapshot that keeps what the plugin read of its approval's runs, at
 * each door and as each request opens, so that a later judgement does not
 * depend on run histories the automation engine is free to trim.
 */
const RUNS_READ_KEY = '__runsRead';

/** How many times {@link ApprovalService.keepRunsRead} tries its conditional write. */
const KEEP_RUNS_READ_ATTEMPTS = 3;

/**
 * [ADR-0162 Execution item 8, ruling A3 on #37767] What the plugin kept of
 * an approval's runs, in the thin form:
 *
 *  - `ended`: the runs a later judgement does not read again. A run enters
 *    it only once it was read to an end and every child run its steps name
 *    is in it too ({@link keptAsEnded}), so a run kept here never hides a
 *    run that was not read. An end is a terminal status, also for an item
 *    run of a `map` that carries another record, whose steps are not read;
 *    and a run with no row that a run the plugin read went on past
 *    ({@link childRunsOf});
 *  - `open`: the runs read in a terminal status that are not in `ended`
 *    yet, because a child they name was not read to such an end. The next
 *    judgement starts from them as well, so they are read again while their
 *    row lasts; and one whose row is gone by then is not taken as passed,
 *    since nothing can name its children any more;
 *  - `between`: a failure between two steps found in a run that ended, with
 *    its instant, which counts while no later request of the approval
 *    opened after it (an instant it could not read always counts);
 *  - `stood`: the states the last judgement read that say a run has stopped
 *    only once they stand ({@link stoodState}), each with its run. It is
 *    what that one judgement read and no more: the next judgement places a
 *    run only where its state is in this list, and writes its own list in
 *    its place (S14 of delta review 7269135624). It holds at most two
 *    states for each run one judgement reads, and one for the tree.
 *
 * A run that has not ended is not kept: the engine does not trim it, and
 * the walk reaches it again from the runs above it.
 */
interface RunsRead {
  readonly ended: readonly string[];
  readonly open: readonly string[];
  readonly between?: { readonly why: string; readonly at: string | null };
  readonly stood?: readonly string[];
}

/**
 * [ADR-0162 Execution item 8, S14 of delta review 7269135624] A state of a
 * run that says the run has stopped only once it stands: a judgement past
 * the age bound places it only where the judgement before read the same
 * state for the same run ({@link RunsRead}, `stood`). While the engine
 * advances a run, the run has no pause and has not parked again or ended,
 * so every reader sees it as paused with its pause gone, or as a run with
 * no row; and between a child's end and the resume of the run parked on it,
 * that run is parked on a child that has ended. Each of these is also what
 * a dead process leaves. The first clears within the passage that causes
 * it, and the second stands.
 *
 *  - `pause_gone`: the run reports paused, and no pause of it can be found;
 *  - `on_ended`: the run is parked at a `subflow` or a `map` on the child
 *    `on`, which has ended or has no row;
 *  - `own_node`: the latest request's own run is still parked at the step
 *    its decision was recorded on;
 *  - `cut`: the run's step log does not name every child run it started;
 *  - `no_row`: the run has no row, and no run that was read speaks for it;
 *  - `tree`: the approval's runs number more than one judgement reads (on
 *    the run that carries the record);
 *  - `body`: the run ended without completing, and the flow body it ran
 *    cannot be read, so whether a branch of it was open cannot be told.
 *
 * Spelled with spaces, kind first: it is compared as a whole and never
 * parsed, and it is not of the `<type>:<value>` shape this package keeps for
 * approver addresses.
 */
function stoodState(kind: 'pause_gone' | 'on_ended' | 'own_node' | 'cut' | 'no_row' | 'tree' | 'body', runId: string, on?: string): string {
  return on === undefined ? `${kind} ${runId}` : `${kind} ${runId} ${on}`;
}

/** What the fan-out judge answers where the run's flow body cannot be read ({@link ApprovalService} `placeApprovalRun`). */
const BLIND: unique symbol = Symbol('flow body cannot be read');

/** The instant of an ISO date, or `NaN`. */
function instantOf(v: unknown): number {
  return v == null || v === '' ? NaN : new Date(v as string).getTime();
}

/**
 * [ruling A3] What the requests of one approval kept of its runs, merged
 * ({@link RUNS_READ_KEY}); `approval` is read oldest first. `stood` is not
 * merged: it is the list on the approval's latest request, where every
 * judgement keeps its reading, and no other. A request that opened since
 * the last judgement carries none, so the states are read anew after it.
 */
function runsReadOf(approval: readonly any[]): RunsRead {
  const ended = new Set<string>();
  const open = new Set<string>();
  let between: RunsRead['between'];
  let stood: string[] = [];
  const latest = approval[approval.length - 1];
  for (const r of approval) {
    const kept = parseJson<Record<string, unknown>>(r?.node_config_json, {})[RUNS_READ_KEY] as Partial<RunsRead> | undefined;
    if (!kept || typeof kept !== 'object') continue;
    if (r === latest && Array.isArray(kept.stood)) stood = kept.stood.filter((v): v is string => typeof v === 'string' && v !== '');
    for (const id of Array.isArray(kept.ended) ? kept.ended : []) if (typeof id === 'string' && id) ended.add(id);
    for (const id of Array.isArray(kept.open) ? kept.open : []) if (typeof id === 'string' && id) open.add(id);
    const b = kept.between;
    if (b && typeof b === 'object' && typeof b.why === 'string') {
      const at = typeof b.at === 'string' ? b.at : null;
      // The latest kept failure: the one a later opening is least likely to have answered.
      if (!between || !(instantOf(at) <= instantOf(between.at))) between = { why: b.why, at };
    }
  }
  // A run one request kept as open and a later one as ended has ended.
  return {
    ended: [...ended], open: [...open].filter((id) => !ended.has(id)), ...(between ? { between } : {}),
    ...(stood.length > 0 ? { stood } : {}),
  };
}

/** Whether two kept readings say the same, whatever the order of their lists. */
function sameRunsRead(a: RunsRead, b: RunsRead): boolean {
  const same = (x: readonly string[], y: readonly string[]) => x.length === y.length && [...x].sort().join('\n') === [...y].sort().join('\n');
  return same(a.ended, b.ended) && same(a.open, b.open) && same(a.stood ?? [], b.stood ?? [])
    && JSON.stringify(a.between ?? null) === JSON.stringify(b.between ?? null);
}

/**
 * [ADR-0162 Execution item 8, M4 of contract review 7257527251] Of the runs
 * one reading found at an end (`over`), those it may keep as ended. A run
 * kept as ended is not read again, and so the child runs its steps name are
 * never reached through it again: it is kept only where every child it
 * names is kept as ended too, in this reading or an earlier one
 * (`settled`). A child whose read threw, a child the reading did not get to
 * (the cap), a child that has not ended and a child with no row that no run
 * went on past each leave the runs above them to be read again.
 */
function keptAsEnded(
  over: ReadonlySet<string>,
  childrenOf: ReadonlyMap<string, readonly string[]>,
  settled: ReadonlySet<string>,
): Set<string> {
  const keep = new Set(over);
  for (let changed = true; changed;) {
    changed = false;
    for (const id of keep) {
      const children = childrenOf.get(id);
      if (!children || children.some((c) => !keep.has(c) && !settled.has(c))) {
        keep.delete(id);
        changed = true;
      }
    }
  }
  return keep;
}

/**
 * [ADR-0162 Execution item 8] What one reading of an approval's runs found,
 * for {@link runsReadAfter}: the runs read in a terminal status
 * (`terminal`), the item runs of another record that are in a terminal
 * status (`foreign`), the runs with no row (`noRow`), the runs a run that
 * was read went on past (`passed`), the child runs each run that was read
 * names (`childrenOf`), and the states it read that say a run has stopped
 * only once they stand (`stood`, {@link stoodState}).
 */
interface RunsFound {
  readonly terminal: Set<string>;
  readonly foreign: Set<string>;
  readonly noRow: Set<string>;
  readonly passed: Set<string>;
  readonly childrenOf: Map<string, string[]>;
  readonly stood: Set<string>;
}

const noRunsFound = (): RunsFound => ({
  terminal: new Set(), foreign: new Set(), noRow: new Set(), passed: new Set(), childrenOf: new Map(), stood: new Set(),
});

/**
 * [the seat's reading 7257555103 of ruling A3] The runs with no row that a
 * run the plugin read speaks for: it went on past the step that names them,
 * so they count as passed at that step. Not one the plugin kept as `open`:
 * it read that run to its end over a child it could not read, and a row
 * that is gone no longer names that child.
 */
function passedWithNoRow(prior: RunsRead, found: RunsFound): Set<string> {
  const open = new Set(prior.open);
  return new Set([...found.noRow].filter((id) => found.passed.has(id) && !open.has(id)));
}

/**
 * [ADR-0162 Execution item 8, ruling A3 on #37767] The kept reading after
 * one more reading: what was kept before (`prior`) with what this one found.
 * `ended` only grows, by the runs {@link keptAsEnded} allows; `open` is the
 * runs read in a terminal status, now or before, that are not ended.
 *
 * Each of the two lists holds at most {@link MAX_RUNS_READ_PER_APPROVAL}
 * runs. A run left out of `ended` is read again, which costs a read and
 * changes no answer.
 *
 * A reading whose `open` would not fit keeps both lists as they were (N25
 * of delta review 7269135624: this is what the rule does). The runs it read
 * in a terminal status beyond them are then in neither list: they are not
 * kept as open, so one of them whose row is gone by a later reading can be
 * taken as passed where a run that was read went on past it
 * ({@link passedWithNoRow}). The rule does not prevent that. It does not
 * change the answer either, by two facts nothing pins: a list holds as many
 * runs as one judgement reads, and the walk reads the runs it starts from,
 * the `open` runs among them, before the runs below them (the child a
 * parked run waits on excepted). So `open` passes the bound only where the
 * approval already holds nearly that many open runs, and from then on every
 * reading spends its reads on them and cannot finish the tree: the approval
 * is cannot tell and, past the age bound, placed.
 *
 * `stood` is not merged: it is what this reading read ({@link RunsRead}).
 */
function runsReadAfter(prior: RunsRead, found: RunsFound, between: RunsRead['between']): RunsRead {
  const settled = new Set(prior.ended);
  const gone = passedWithNoRow(prior, found);
  const childrenOf = new Map(found.childrenOf);
  for (const id of [...found.foreign, ...gone]) childrenOf.set(id, []);
  const now = keptAsEnded(new Set([...found.terminal, ...found.foreign, ...gone]), childrenOf, settled);
  const open = [...new Set([...prior.open, ...found.terminal])].filter((id) => !settled.has(id) && !now.has(id));
  const rest = { ...(between ? { between } : {}), ...(found.stood.size > 0 ? { stood: [...found.stood] } : {}) };
  if (open.length > MAX_RUNS_READ_PER_APPROVAL) return { ended: prior.ended, open: prior.open, ...rest };
  const ended = [...prior.ended, ...[...now].filter((id) => !settled.has(id))].slice(0, MAX_RUNS_READ_PER_APPROVAL);
  return { ended, open, ...rest };
}

/**
 * [ADR-0162 Execution item 8] What one run of an approval's tree answered
 * when the door read it (`ApprovalService.readApprovalRun`):
 *
 *  - `undetermined`: it cannot be read or placed now;
 *  - `no_row`: the engine holds no row for it;
 *  - `foreign`: an item run of a `map` that carries another record. Its
 *    steps are an approval of that record and are not read; `over`: it is
 *    in a terminal status, so the batch parked on it has nothing left to
 *    wait for;
 *  - `in_progress`: parked at a node of the set, on nothing the walk reads;
 *  - `waits`: parked at a node of the set (`node`) on a child run (`on`),
 *    which says what this run says (`ApprovalService.waitingRun`);
 *  - `own_node`: the latest request's own run, parked at that request's node;
 *  - `read`: everything else. `over`: it is in a terminal status. `stopped`:
 *    it reports paused at a pause that is gone, past the age bound and as
 *    the judgement before read it ({@link stoodState}), so it will not go
 *    on. `endedWhy`: it ended, or stopped, between two steps.
 *
 * `cut`, on any of the last four: why its step log does not name every
 * child run it started ({@link stepLogCut}).
 */
type ApprovalRunRead =
  | { answer: 'undetermined'; why: string }
  | { answer: 'no_row' }
  | { answer: 'foreign'; over: boolean }
  | { answer: 'in_progress'; children: ChildRunRef[]; cut?: string }
  | { answer: 'waits'; on: string; item: boolean; node: string; children: ChildRunRef[]; cut?: string }
  | { answer: 'own_node'; flow?: string; children: ChildRunRef[]; cut?: string }
  | { answer: 'read'; over: boolean; stopped?: boolean; endedWhy?: string; endedAt?: string; children: ChildRunRef[]; cut?: string };

/**
 * [ADR-0162 Execution item 8] What the door answered for an approval after it
 * resumed or cancelled one of its runs (`ApprovalService.judgeApprovalAfterDoor`).
 * `unstamped`: the approval was not stamped, and nothing is judged. `judged`:
 * no request of it carries the mark, or a writer that recalled its latest
 * request already wrote what it leaves. `ended`: it ended between two steps
 * and held nothing back, so only the mark was cleared.
 */
type ApprovalJudgement = 'unstamped' | 'judged' | 'in_progress' | 'undetermined' | 'finished' | 'abandoned' | 'ended';

/** One node of the between-two-steps set a request carries (`between_steps_json`). */
interface StampedNode {
  readonly flow: string;
  readonly node: string;
}

/**
 * [ADR-0162 Execution item 8] The between-two-steps set `row` carries, or
 * `undefined` where its approval was not stamped: no step of it can act on an
 * object that declares `closedStates`, or the plugin could not place it. An
 * empty set (`[]`) is a stamp: such an approval is judged like any other.
 */
function stampOf(row: any): StampedNode[] | undefined {
  const raw = row?.between_steps_json;
  if (typeof raw !== 'string' || raw === '') return undefined;
  const parsed = parseJson<unknown>(raw, undefined);
  if (!Array.isArray(parsed)) return undefined;
  return parsed
    .filter((n): n is { flow?: unknown; node?: unknown } => !!n && typeof n === 'object')
    .map((n) => ({ flow: String(n.flow ?? ''), node: String(n.node ?? '') }))
    .filter((n) => n.node !== '');
}

/**
 * [ADR-0162 Execution item 8] Whether the node `nodeId` of the flow `flow`
 * stands in `stamp`. The set names each flow by the key the engine files it
 * under; where the run's own flow key is unknown, or names no flow of the set,
 * the node is matched by its id alone, which can only read more stops as
 * between two steps (a resubmission), never fewer (a closed document on an
 * unfinished approval).
 */
function standsBetweenSteps(stamp: readonly StampedNode[], flow: string | undefined, nodeId: string): boolean {
  if (flow && stamp.some((n) => n.flow === flow)) return stamp.some((n) => n.flow === flow && n.node === nodeId);
  return stamp.some((n) => n.node === nodeId);
}

/** [ADR-0162 Execution item 8] Whether `row` carries the mark: it was decided, and what follows is not judged yet. */
function isMarked(row: any): boolean {
  return row?.unjudged_since != null && row.unjudged_since !== '';
}

/** The timeline line an approval that ended between two steps leaves on its latest request. */
function abandonedNoteText(why: string, left: string): string {
  return `The approval did not go on: ${why} ${left}`;
}

/** The timeline line a refused write of the status mirror leaves on its request. */
function refusedMirrorNoteText(status: string, reason: string): string {
  return `The approval status '${status}' could not be written to the record: ${reason}`;
}

/**
 * [#24577] The values a status field declares, read as the engine's record
 * validator reads a select's options (objectql `record-validator.ts`,
 * `optionValues`): the option codes of an option-typed field. `undefined` when
 * the field declares no value set — text, any type that is not an option type,
 * an option type authored without options (free-form `tags`), a field the
 * registry does not hold — and then every status is written as it is.
 */
function declaredOptionValues(def: unknown): string[] | undefined {
  if (!def || typeof def !== 'object') return undefined;
  const { type, options } = def as { type?: unknown; options?: unknown };
  if (typeof type !== 'string' || (!SINGLE_OPTION_TYPES.has(type) && !MULTI_OPTION_TYPES.has(type))) return undefined;
  if (!Array.isArray(options) || options.length === 0) return undefined;
  return options.map((o) => (typeof o === 'object' && o !== null ? String((o as { value?: unknown }).value) : String(o)));
}

/** [#24577] A held value (one code, or a multi-value field's codes) every part of which the field declares. */
function holdsDeclaredValues(value: unknown, declared: readonly string[]): boolean {
  const values = Array.isArray(value) ? value : [value];
  return values.length > 0 && values.every((v) => v != null && declared.includes(String(v)));
}

/**
 * Does `body` hold `node` itself (the same object, at any depth: a top-level
 * node or one inside a region)? Identity, never shape: two bodies may carry
 * equal nodes.
 */
function bodyHoldsNode(body: unknown, node: object): boolean {
  const seen = new Set<object>();
  const stack: unknown[] = [body];
  while (stack.length) {
    const cur = stack.pop();
    if (cur === node) return true;
    if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
    seen.add(cur);
    for (const value of Array.isArray(cur) ? cur : Object.values(cur)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return false;
}

/**
 * Split a comma-joined text (or an array) into its trimmed, non-empty parts.
 * It is {@link readStoredSlate}, the one reading of a stored slate
 * (`pending_approvers`) every door takes, so a rule judged on a slate's
 * addresses there is judged on what these readers read.
 */
const csvSplit: (raw: unknown) => string[] = readStoredSlate;

/**
 * [#34218] The record a request's config snapshot (`node_config_json`)
 * carries, `true`, when the step that opened it named the platform
 * administrators (approver type `platform_admin`, admitted at node entry) and
 * the slate it opened on holds their slot. Only the open path writes it, from
 * that judgement alone: a key of this name handed in with the step's config is
 * dropped, and `ApprovalNodeConfigSchema` declares no such key.
 */
const PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY = '__platformAdminSlotOpened';

/**
 * Does a request's config snapshot (the stored `node_config_json`, or that
 * text parsed) record that a `platform_admin` approver opened its platform
 * administrators' slot ({@link PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY})?
 */
function platformAdminSlotOpened(snapshot: unknown): boolean {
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
function pendingSlateOf(row: { pending_approvers?: unknown; node_config_json?: unknown } | null | undefined): string[] {
  return pendingSlateAsDoorsRead(row?.pending_approvers, platformAdminSlotOpened(row?.node_config_json));
}

/**
 * [ADR-0131] The organization a value names, or `null` for none — `NULL`,
 * absent or blank. The normalization `grantOrganizationOf`
 * (`@objectstack/core`, `resolve-authz-context.ts`) gives a stored grant row's
 * organization; `null` names no organization and matches none, its own
 * included. Read by {@link ApprovalService.lookupActiveDelegation} on both
 * sides of its comparison: the delegation row's and the request's.
 */
function organizationNamed(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

/**
 * Is a submitted decision output blank — i.e. does it fail a `required`
 * declaration (objectui#2955)?
 *
 * "Present but empty" has to count as missing: a decision UI sends whatever
 * its widget holds, and an untouched picker/text box is `''` or `[]`. Letting
 * those through would satisfy `required` with a value the downstream
 * `expression` approver then resolves to nobody — the exact stall the flag
 * exists to prevent. `false` and `0` are real values and pass.
 */
function isBlankDecisionOutput(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.filter(v => v !== null && v !== undefined && String(v).trim() !== '').length === 0;
  return false;
}

/** The organization a `sys_team` row names, or `''` when it carries none (or there is no row). */
function teamOrganizationOf(row: any): string {
  return row?.organization_id ? String(row.organization_id) : '';
}

/**
 * What one value of each picker kind of decision output is (#28658): the
 * thing the picker commits, and the thing an `expression` approver with the
 * matching `resolveAs` reads downstream. `text` is absent: free text has no
 * resolver, so only its shape (`multiple`) is judged.
 */
const DECISION_OUTPUT_VALUE_NOUN: Readonly<Record<string, string>> = {
  user: 'user id',
  department: 'department id',
  team: 'team id',
  position: 'position machine name',
};

function rowFromRequest(row: any): ApprovalRequestRow {
  // Display labels by the ONE chain (`display-labels.ts`, #23889) the open
  // write and the boot backfill use: the row's column, else the node-config
  // snapshot (`__flowLabel` / `__nodeLabel`), else the humanized machine name.
  const cfg = parseJson<any>(row.node_config_json, undefined);
  const labels = requestDisplayLabels(row);
  // [#34218] The slate as every door reads it ({@link pendingSlateOf}).
  const pending = pendingSlateAsDoorsRead(row.pending_approvers, platformAdminSlotOpened(cfg));
  const origins = pendingApproverOriginsOf(cfg, pending);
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
    // The queue or position each still-pending slot was expanded from at node
    // entry (`approver-origins.ts`), off the same open-time snapshot.
    ...(origins ? { pending_approver_origins: origins } : {}),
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
 * `created_at + escalation.timeoutHours`, when the node declares an SLA on the
 * `wall_clock` clock (the default, and every snapshot stored before
 * `escalation.clock` existed).
 *
 * Wall-clock hours, by construction: the hours are added as elapsed
 * milliseconds, so the deadline does not skip nights, weekends or holidays.
 * This is the one runtime site that turns the declared number into a
 * wall-clock deadline; the sweep and the `sla_due_at` read projection both
 * reach it through {@link ApprovalService.slaDeadline}, and
 * `approval-service-sla-calendar-clock.test.ts` pins the clock (a request
 * opened Friday 17:00 with `timeoutHours: 4` is due Friday 21:00; a 168-hour
 * deadline spans the weekend; a DST transition changes nothing, because the
 * arithmetic is elapsed time, not local calendar time). The same sentence
 * lives in the declaration's `describe` text on `ApprovalEscalationSchema`.
 *
 * A `working_time` escalation has no wall-clock deadline: it answers
 * `undefined` here, and only the working calendar counts it (ADR-0157 D2 — no
 * silent fallback to wall-clock time).
 */
function slaDueAt(createdAt: unknown, cfg: any): string | undefined {
  if (escalationCountsWorkingTime(cfg)) return undefined;
  const hours = cfg?.escalation?.timeoutHours;
  if (typeof hours !== 'number' || hours <= 0 || !createdAt) return undefined;
  const t = Date.parse(String(createdAt));
  if (Number.isNaN(t)) return undefined;
  return new Date(t + hours * 3600_000).toISOString();
}

/**
 * [ADR-0157 D5] Does the escalation count its hours on a working calendar? Only
 * an explicit `clock: 'working_time'`: a snapshot stored before the key existed
 * carries none, and the schema default is `wall_clock`.
 */
function escalationCountsWorkingTime(cfg: any): boolean {
  return cfg?.escalation?.clock === 'working_time';
}

/** [ADR-0157 D9] What a request's read serves when its calendar cannot count the deadline. */
type SlaDueRefusal = NonNullable<ApprovalRequestRow['sla_due_refusal']>;

/** The SLA deadline of one stored request, or why its working calendar cannot count it. */
type SlaDeadline = { due: string } | { refusal: SlaDueRefusal };

/** The served form of a calendar refusal (`isWorkCalendarRefusal`): its code and the facts it names. */
function slaDueRefusalOf(err: { code: SlaDueRefusal['code']; message: string }): SlaDueRefusal {
  const e = err as { reason?: unknown; calendar?: unknown; date?: unknown };
  return {
    code: err.code,
    ...(typeof e.reason === 'string' ? { reason: e.reason as SlaDueRefusal['reason'] } : {}),
    ...(typeof e.calendar === 'string' ? { calendar: e.calendar } : {}),
    ...(typeof e.date === 'string' ? { date: e.date } : {}),
    message: err.message,
  };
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
function normalizeActionAttachment(entry: any): ApprovalActionAttachment | undefined {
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

function rowFromAction(row: any): ApprovalActionRow {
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
   * Absolute origin prefixed onto actionable links (ADR-0043), e.g.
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
   * [ADR-0105 D9] The tenancy posture in force. Cross-organization approver
   * targeting is a `group`-posture capability; the resolver refuses the
   * declaration under any other posture rather than silently ignoring it.
   * Absent (a stack booted with no tenancy service) reads as "unknown" and the
   * guard stands down.
   */
  tenancyPosture?: () => string | undefined;
  /**
   * [#10749] Field-visibility authority used to redact the payload snapshot at
   * serve time. Usually attached after construction via
   * {@link ApprovalService.attachFieldVisibility}, because the security plugin
   * may register after this one. Absent ⇒ snapshots are served unredacted,
   * exactly as before this seam landed.
   */
  fieldVisibility?: FieldVisibilitySource;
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
 * The stored row request `requestId` names inside `tenantOrg` (every
 * organization when `null`), read as the system — the one read a by-id serve
 * (`ApprovalService.loadRequest`) and a by-id visibility question (the read
 * gate's source below) both take, so the two cannot disagree about which record
 * an id is anchored on.
 */
async function findRequestRow(
  engine: ApprovalEngine,
  requestId: string,
  tenantOrg: string | null,
): Promise<any | null> {
  const where: any = { id: requestId };
  if (tenantOrg) where.organization_id = tenantOrg;
  const rows = await engine.find('sys_approval_request', {
    where, limit: 1, context: SYSTEM_CTX,
  });
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

/**
 * [#22589] The request a row of one of its child tables (`object`, one of
 * `APPROVAL_REQUEST_CHILD_OBJECTS`) belongs to, read as the system — the one
 * read the approvals door's by-row rule (`ApprovalService.authorizeFileRead`)
 * and a by-id visibility question about a child row (the read gate's source
 * below) both take, so the two cannot disagree about which request a row is
 * anchored on. `null` when the row does not exist or names no request.
 */
async function findChildRequestId(
  engine: ApprovalEngine,
  object: string,
  rowId: string,
): Promise<string | null> {
  const rows = await engine.find(object, {
    where: { id: rowId }, fields: ['request_id'], limit: 1, context: SYSTEM_CTX,
  });
  const requestId = (Array.isArray(rows) ? rows[0] : undefined)?.request_id;
  return requestId != null && String(requestId) !== '' ? String(requestId) : null;
}

/**
 * [#22559] Each service's own request visibility, as the generic data door's
 * read gate on `sys_approval_request` asks it (`request-read-gate.ts`).
 *
 * In-package only, and deliberately not a member of {@link ApprovalService}:
 * the published class type stays exactly what it was, and the one consumer —
 * `ApprovalsServicePlugin`, binding the gate — reaches it through
 * {@link requestVisibilitySourceOf}, which the package entry does not
 * re-export. The answer is written by the class itself, in its constructor,
 * so it calls the class's private rule rather than restating it.
 */
const REQUEST_VISIBILITY = new WeakMap<ApprovalService, RequestVisibilitySource>();

/**
 * The answer both record-lock doors give a readable row
 * (`IApprovalService.getRecordLock` / `getRecordLocks`, ruling 7148480184):
 * which approval holds it, the master's winning when both do — a line of a held
 * master refuses delete as well as edit, while a record held by its own request
 * may be deleted, which cancels the request. One spelling, so the two doors
 * cannot answer a row differently.
 */
function recordLockAnswer(
  heldByMaster: boolean,
  heldItself: boolean,
): { locked: boolean; lockSource?: 'record' | 'master' } {
  if (heldByMaster) return { locked: true, lockSource: 'master' };
  if (heldItself) return { locked: true, lockSource: 'record' };
  return { locked: false };
}

/**
 * [#23889] Each service's own slot labeller — the one its live writers label
 * `pending_approver_labels` / `acted_as_label` with — for the boot backfills
 * (`display-label-backfill.ts`, `action-slot-backfill.ts`). In-package only, by
 * the same rule as {@link REQUEST_VISIBILITY}: the published class type stays
 * what it was.
 */
const SLOT_LABELS = new WeakMap<ApprovalService, SlotLabelSource>();

/** [#23889] The slot labeller the boot backfills use for `service`. */
export function slotLabelSourceOf(service: ApprovalService): SlotLabelSource {
  const source = SLOT_LABELS.get(service);
  if (!source) {
    throw new Error('[approvals] no slot label source is registered for this ApprovalService instance');
  }
  return source;
}

/**
 * [#34579] The refusal half of a failed resume, as {@link ApprovalService}
 * carries it from the engine's answer to the stranded-decision envelope.
 */
type ResumeRefusal = Pick<StrandedDecisionDetails, 'innerRefusal' | 'userMessage'>;

/**
 * [#22559] The visibility source the read gate consumes for `service`: the
 * approvals door's own `visibleRequestIds`, asked for a read that arrives
 * through another door. Every constructed service registers one.
 */
export function requestVisibilitySourceOf(service: ApprovalService): RequestVisibilitySource {
  const source = REQUEST_VISIBILITY.get(service);
  if (!source) {
    throw new Error('[approvals] no request visibility source is registered for this ApprovalService instance');
  }
  return source;
}

export class ApprovalService implements IApprovalService, ObjectSchemaReadDelegate {
  private readonly engine: ApprovalEngine;
  private readonly clock: ApprovalClock;
  private readonly logger?: ApprovalServiceOptions['logger'];
  private automation?: ApprovalResumeSurface;
  private messaging?: ApprovalMessagingSurface;
  private publicBaseUrl: string;
  /**
   * [#37808] Where {@link inspectStrandedRequests}'s walk over every decided
   * request resumes: the last request id the previous sweep read, `null` to
   * start from the first. Per process, never persisted: a restart starts the
   * walk again, which costs a repeat, never a miss.
   */
  private strandScanCursor: string | null = null;
  /** [ADR-0162 Execution item 8] Where the reconciler's walk over the marked requests stopped ({@link reconcileMarkedApprovals}). */
  private reconcileScanCursor: string | null = null;
  private readonly getConsoleUrl?: ConsolePageComposer;
  private tenancyPosture?: () => string | undefined;
  private fieldVisibility?: FieldVisibilitySource;
  /** [#23637] Lazily-resolved object-level read admission ({@link attachObjectReadAdmission}). */
  private objectReadAdmission?: ObjectReadAdmissionSource;
  /** [#11993] Lazily-resolved deployment i18n lookup for refusal copy. */
  private messageTranslator?: () => ValidationMessageTranslator | undefined;
  /** [decision 6840464379] {@link authorizeSchemaRead}'s verdict, kept per request context. */
  private readonly schemaReadVerdicts = new WeakMap<object, Promise<boolean>>();
  /** {@link platformAdminStanding}'s answers, kept per request context and user. */
  private readonly platformAdminStandings = new WeakMap<object, Map<string, Promise<boolean>>>();
  /** [#24863] Lazily-resolved `i18n` service for the reader-locale display labels. */
  private i18nServiceSource?: () => ReaderLabelI18n | undefined;
  /** [#35418] A position's declared label, for a note that names an unheld position. */
  private positionLabelSource?: (positionName: string) => Promise<string | undefined>;
  /** [ADR-0142 D6] Lazily-resolved `ownership-queue` service a `queue` approver expands through. */
  private ownershipQueues?: () => ApproverQueueSource | undefined;
  /** [ADR-0157 D5] Lazily-resolved working-calendar service a `working_time` escalation counts through. */
  private workCalendar?: () => Pick<IWorkCalendarService, 'addWorkingHours'> | undefined;
  /**
   * [#8652] The HOST-named object set for the record-reader visibility tier
   * (the constructor option). EMPTY is the default, and the tier is then off
   * for every object that does not declare it itself — see
   * {@link ApprovalService.recordReaderTierOn}, the one place both sources are
   * asked.
   */
  private readonly recordReaderVisibleObjects: ReadonlySet<string>;
  /**
   * [#10101] Memoized shared platform-row organization resolver over
   * {@link ApprovalService.engine} — answers "which column carries the SUBJECT
   * object's own organization, and what does this record hold there". One
   * instance for the service's lifetime: object schemas are static after
   * registration, and the audit writer memoizes the same way.
   */
  private readonly recordOrgResolver: RecordOrganizationResolver;
  /**
   * [#26180] The records a pending approver may read: memoized per execution
   * context and engine write epoch ({@link ApprovalService.pendingApproverReadGrants}).
   */
  private readonly pendingApproverReads: PendingApproverReadGrantSource;

  constructor(opts: ApprovalServiceOptions) {
    this.engine = opts.engine;
    this.recordOrgResolver = createRecordOrganizationResolver(opts.engine);
    this.pendingApproverReads = new PendingApproverReadGrantSource({
      engine: opts.engine,
      isOverrideActor: (context, organizationId) => this.isOverrideActor(context, organizationId),
      accountEmail: (userId) => this.callerAccountEmail(userId),
      logger: opts.logger,
    });
    this.clock = opts.clock ?? { now: () => new Date() };
    this.logger = opts.logger;
    this.automation = opts.automation;
    this.messaging = opts.messaging;
    this.publicBaseUrl = (opts.publicBaseUrl ?? '').replace(/\/$/, '');
    this.getConsoleUrl = opts.getConsoleUrl;
    this.tenancyPosture = opts.tenancyPosture;
    this.fieldVisibility = opts.fieldVisibility;
    this.messageTranslator = opts.messageTranslator;
    this.i18nServiceSource = opts.i18nServiceSource;
    this.positionLabelSource = opts.positionLabelSource;
    this.ownershipQueues = opts.ownershipQueues;
    this.workCalendar = opts.workCalendar;
    this.recordReaderVisibleObjects = new Set(
      (Array.isArray(opts.recordReaderVisibleObjects) ? opts.recordReaderVisibleObjects : [])
        .map((n) => String(n ?? '').trim())
        .filter(Boolean),
    );
    // [#22559] This door's request visibility, asked by a read that arrives
    // through ANOTHER door: the generic data door's read gate on
    // `sys_approval_request`. It is `visibleRequestIds` itself — the
    // participant set, the override actor's unrestricted view and the
    // default-OFF record-reader tier (#8652) — so the two doors serve one rule
    // and cannot drift apart. ⛔ No second visibility rule lives in the gate.
    //
    // `null` is "every request in scope": the override actor, a system context
    // included (its own reads are this service's, so the gate never narrows
    // them, and answering costs no read). Otherwise the ids this door would
    // serve the caller for a read naming `target`; empty means none. `target`
    // names the record the tier anchors on, exactly as on this door: `object` +
    // `recordId` is a list filtered to one record (`listRequests`); `requestId`
    // is a request loaded by id, which carries its own anchor (`loadRequest`).
    // Absent, the read is untargeted — the participant set alone, as for the
    // inbox.
    //
    // [#22589] The same answer serves the gates on a request's child tables
    // (`sys_approval_action`, `sys_approval_approver`), which keep a row when
    // its `request_id` is in it. There `target.row` names a child row loaded
    // by id: the request it belongs to is the anchor, as `authorizeFileRead`
    // reads it — `findChildRequestId`, shared with that method.
    SLOT_LABELS.set(this, {
      slotLabels: (slots) => this.slotLabels(slots),
    });
    REQUEST_VISIBILITY.set(this, {
      visibleRequestIdsFor: async (context, target) => {
        // `organizationId` is not on the envelope — see isOverrideActor().
        const tenantOrg = (context as any)?.organizationId ?? context?.tenantId ?? null;
        // The same first question `visibleRequestIds` asks, asked before the
        // by-id anchor is fetched so the unrestricted answer costs no read.
        if (this.isOverrideActor(context, tenantOrg)) return null;
        let anchor: { object?: string | null; recordId?: string | null } = {
          object: target?.object, recordId: target?.recordId,
        };
        if (!(anchor.object && anchor.recordId)) {
          const requestId = target?.requestId
            || (target?.row ? await findChildRequestId(this.engine, target.row.object, target.row.id) : null);
          if (requestId) {
            const raw = await findRequestRow(this.engine, requestId, tenantOrg);
            anchor = raw ? { object: raw.object_name, recordId: raw.record_id } : {};
          }
        }
        return this.visibleRequestIds(context, tenantOrg, anchor);
      },
      // [#32442] "Waiting on me" for the read gate: the pending-approver index
      // over the caller's acting addresses — the fold `visibleRequestIds`'
      // current-approver probe and `listRequests`' approver filter read. The
      // index holds rows only while a request is pending.
      waitingOnCallerIds: async (context) => {
        const tenantOrg = (context as any)?.organizationId ?? context?.tenantId ?? null;
        const who = await this.actingCaller(context);
        if (!who) return [];
        return (await this.approverRequestIds(actingAddresses(who), tenantOrg)) ?? [];
      },
    });
  }

  /**
   * [#26180 · ruling 6429330267, letter A] The records of `object` the caller
   * may READ because a pending approval step waits on them: record id → the
   * pending request ids that grant it.
   *
   * While a request is pending, each resolved person on its current step's
   * slate (the caller's user id or account email in a slot) and the override
   * holder ({@link ApprovalService.isOverrideActor}) may read the one record
   * it is about. Derived from the slate this service resolved, never declared;
   * fenced to the caller's active organization; ends when the step resolves.
   * plugin-sharing ORs the ids into its read filter and names the requests in
   * `explain`. Rejects when a read fails, so the consumer can fail closed.
   * The rules and the cost live in `pending-approver-read-grant.ts`.
   */
  async pendingApproverReadGrants(object: string, context: ExecutionContext): Promise<PendingApproverReadGrants> {
    return this.pendingApproverReads.forObject(object, context);
  }

  /** Attach (or replace) the ADR-0105 D9 posture provider. */
  attachTenancyPosture(provider: () => string | undefined): void {
    this.tenancyPosture = provider;
  }

  /**
   * [#10749] Attach (or replace) the field-visibility authority the payload
   * redaction seam reads. Late-bound: plugin load order does not guarantee the
   * security service exists when this one is constructed.
   */
  attachFieldVisibility(source: FieldVisibilitySource | undefined): void {
    this.fieldVisibility = source;
  }

  /**
   * [#23637] Attach (or replace) the resolver of the security service whose
   * object-level read admission (`canReadObject`) is asked before a lookup
   * target is read as the reader ({@link ApprovalService.admittedTargetObjects}).
   * Resolved on every read, as {@link attachFieldVisibility}'s source is: the
   * security plugin may register after this one.
   */
  attachObjectReadAdmission(source: ObjectReadAdmissionSource | undefined): void {
    this.objectReadAdmission = source;
  }

  /**
   * [#10749 / #23594] The subject fields the READING caller may be served, per
   * subject object of `rows` — {@link ApprovalService.servedFields} for the
   * rows' subject objects.
   *
   * It is the ONE answer both serve-time narrowings of a row read: the payload
   * snapshot ({@link ApprovalService.redactPayloads}) and the subject's title
   * ({@link ApprovalService.resolveSubjectDisplays}). One ask per object covers
   * a whole page of same-object requests, and the two can never disagree about
   * what a reader may see. `undefined` for an object is that seam's deliberate
   * pass-through, and it passes the title through exactly as it passes the
   * snapshot.
   */
  private servedSubjectFields(
    rows: readonly ApprovalRequestRow[],
    context: ExecutionContext,
  ): Promise<Map<string, string[] | undefined>> {
    return this.servedFields(rows.map((r) => String((r as any).object_name ?? '')), context);
  }

  /**
   * [#10749 / #23594 / #23618] The fields the READING caller may be served on
   * each of `objects`: {@link resolveReadableSnapshotFields}' answer (readable,
   * and not masked for this caller), asked as the caller — the one place a row
   * read asks it.
   *
   * `served` holds the answers this read has already asked; an object in it is
   * not asked again. So one read asks once per object, whether that object is a
   * request's subject or the target of a lookup in a snapshot
   * ({@link ApprovalService.enrichRows}), and a target that is also a subject
   * object is narrowed by the same answer as the subject.
   */
  private async servedFields(
    objects: Iterable<string>,
    context: ExecutionContext,
    served: Map<string, string[] | undefined> = new Map(),
  ): Promise<Map<string, string[] | undefined>> {
    for (const object of objects) {
      if (served.has(object)) continue;
      served.set(object, await resolveReadableSnapshotFields(
        this.fieldVisibility, object, context, this.logger,
      ));
    }
    return served;
  }

  /**
   * [#10749] Redact each row's payload snapshot down to the fields the READING
   * caller may see on that row's subject object — `served`, from
   * {@link ApprovalService.servedSubjectFields}.
   *
   * Runs BEFORE {@link ApprovalService.enrichRows}, and that ordering is
   * load-bearing rather than incidental: `enrichRows` derives `payload_display`
   * (lookup foreign keys inside the snapshot resolved to referenced record
   * titles) and `payload_labels` (a label per snapshot key) by WALKING THE
   * SNAPSHOT'S OWN KEYS. Redact first and both derived maps are clean for free;
   * redact after and a restricted field's name, its authored label and the
   * title of the record it points at all still ship — the value would be gone
   * and the disclosure would not. The snapshot is also where the title falls
   * back to for a deleted subject, so that fallback is narrowed here too.
   */
  private redactPayloads(rows: ApprovalRequestRow[], served: ReadonlyMap<string, string[] | undefined>): void {
    for (const r of rows as any[]) {
      if (r?.payload == null) continue;
      const readable = served.get(String(r.object_name ?? ''));
      if (readable === undefined) continue;
      r.payload = redactSnapshot(r.payload, readable).payload;
    }
  }

  /** Deps bundle for the ADR-0105 D9 org-scope helpers. */
  private get orgScopeDeps(): ApproverOrgScopeDeps {
    return {
      engine: this.engine as unknown as ApproverOrgScopeEngine,
      posture: this.tenancyPosture,
      logger: this.logger,
    };
  }

  /**
   * [ADR-0105 D9] Which organization's directory resolves ONE approver spec.
   * Absent declaration ⇒ the request's own organization (unchanged, no reads).
   */
  private async directoryOrgFor(a: any, requestOrgId: string | null | undefined): Promise<string | null | undefined> {
    const rawType = String(a?.type ?? '');
    return resolveApproverDirectoryOrg(
      this.orgScopeDeps,
      a?.organization,
      requestOrgId,
      rawType,
      approverTypeIsOrgScoped(rawType),
    );
  }

  /** Attach (or replace) the automation surface used to resume flow runs. */
  attachAutomation(automation: ApprovalResumeSurface): void {
    this.automation = automation;
  }

  /**
   * [ADR-0162 D5, Execution item 7] Whether the host runs this plugin's sweeps:
   * the plugin calls {@link noteSweepClockScheduled} once it has scheduled them
   * on the host's `job` service. The sweeps are what ends an approval nobody
   * is at the door for (ADR-0162 item 8, the reconciler), so on a host with no
   * `job` service the first request of every approval a step of which can act
   * on an object that declares `closedStates` is refused, saying what is
   * missing (seat rulings 7211509661 and 7211531658, the seat's ruling on the
   * design note 7210179412). `false` until noted.
   */
  private sweepClockScheduled = false;

  /** [ADR-0162 Execution item 7] The plugin scheduled its sweeps on the host's `job` service ({@link sweepClockScheduled}). */
  noteSweepClockScheduled(): void {
    this.sweepClockScheduled = true;
  }

  /** Attach (or replace) the messaging surface used for thread notifications. */
  attachMessaging(messaging: ApprovalMessagingSurface): void {
    this.messaging = messaging;
  }

  /**
   * [Ruling record 7344644972, option A] The decision admissions the services
   * that own approval steps registered ({@link registerDecisionAdmission}),
   * asked by `decideNode` and `sendBack` before their first write.
   */
  private readonly decisionAdmissions = new DecisionAdmissions();

  /**
   * Attach the check the service that owns a flow's approval steps runs
   * before any decision on them is recorded (`IApprovalService`'s
   * `registerDecisionAdmission`; the rules live in `decision-admission.ts`).
   */
  registerDecisionAdmission(admission: ApprovalDecisionAdmission): () => void {
    return this.decisionAdmissions.register(admission);
  }

  /**
   * Best-effort notification fan-out — failures only log.
   *
   * The event's actor is `sys_notification.actor_id` (and, downstream, each
   * `sys_inbox_message.actor_id`), a `sys_user` lookup. So a caller hands in
   * the CONTEXT of the action — `actorContext` — never an actor string, and
   * the actor forwarded is the person that context vouches for
   * ({@link recordedActor}), or nothing (ADR-0118 D1). There is no string
   * input to pass a slot address or a machine sentinel through: an address the
   * caller acted under (`position:<p>`, an email) is not a person, and a
   * machine sweep vouches for nobody, so it passes no context at all.
   */
  private async notify(input: {
    topic: string;
    audience: string[];
    /**
     * [#23284] The organization of the request the notification is about —
     * the request row's own `organization_id` (`requestOrg` while the request
     * opens). A REQUIRED key, `null` included, so no call site can send an
     * approval notification without having said whose it is: before it
     * existed every approval notification reached `sys_notification` with
     * `organization_id` NULL, a user-driven `approval.requested` included,
     * because nothing here passed one. ⛔ Never the actor's organization: an
     * approver acting from another organization does not move the request.
     */
    organizationId: string | null | undefined;
    dedupKey?: string;
    source?: { object: string; id: string };
    actorContext?: ExecutionContext;
  } & ApprovalNoticeInput): Promise<number> {
    // [#24978] The text is REQUIRED in one of its two shapes, each carrying the
    // catalog keys beside the literal (`approvalNotificationText` builds both),
    // so no call site can send an approval notification that only ever reads
    // in English.
    const { actorContext, organizationId, about, text, payload: built, keyedText, ...event } = input;
    const organization =
      organizationId != null && String(organizationId) !== '' ? String(organizationId) : undefined;
    const audience = event.audience.filter(a => a && !a.includes(':'));
    if (!this.messaging || !audience.length) return 0;
    const person = actorContext ? recordedActor(actorContext) : null;
    // [#26181] A notice about a record goes out once per NAME its recipients
    // read for it: the recipients who read the same name share one emit, and a
    // recipient never receives a text built around another recipient's title.
    const parts: Array<{ audience: string[]; payload: ApprovalNotificationPayload; keyedText: ApprovalKeyedText }> = [];
    if (about && text) {
      const names = await this.subjectNamesFor(about, audience, organization);
      const byName = new Map<string, string[]>();
      for (const recipient of audience) {
        const name = names.get(recipient) ?? about.recordId;
        byName.set(name, [...(byName.get(name) ?? []), recipient]);
      }
      const label = this.objectLabelOf(about.object);
      for (const [name, recipients] of byName) {
        parts.push({ audience: recipients, ...approvalNotice(text(subjectParams(about.object, label, name))) });
      }
    } else if (built && keyedText) {
      parts.push({ audience, payload: built, keyedText });
    }
    let notified = 0;
    for (const part of parts) {
      // Deep-link the inbox (#2678 P1.5): a notification about one request should
      // land on that request, not the bare inbox. Rewritten centrally so every
      // call site — and any future one — inherits it; the query param is read by
      // the console inbox to auto-open the drawer.
      let payload = part.payload;
      if (
        payload.actionUrl === '/system/approvals'
        && event.source?.object === 'sys_approval_request'
        && event.source.id
      ) {
        const actionUrl = `/system/approvals?request=${encodeURIComponent(event.source.id)}`;
        payload = {
          ...payload,
          actionUrl,
          // [#30509] The e-mail's link: only the notices that go by e-mail carry it.
          // [#34862] A Console page, so under the Console's mount as well.
          ...(EMAILED_APPROVAL_TOPICS.has(event.topic)
            ? { approvalUrl: consolePageLink(this.publicBaseUrl, this.getConsoleUrl, actionUrl) }
            : {}),
        };
      }
      // A dedup key names ONE event: a notice split per name keys each part by
      // its first recipient, so messaging never folds one part into another.
      const dedupKey = event.dedupKey && parts.length > 1 ? `${event.dedupKey}-${part.audience[0]}` : event.dedupKey;
      try {
        await this.messaging.emit({
          severity: 'info', ...event, payload, keyedText: part.keyedText, audience: part.audience,
          // [#30509] The approval lifecycle's own notices also go by e-mail;
          // every other approval topic stays inbox-only. Preferences filter as
          // for any channel. [#34730] A request also goes by Slack DM to an
          // approver who connected Slack (anyone else is skipped, not failed),
          // asked only while the composition mounts the channel: without
          // connector-slack, asking would log a refusal on every request.
          ...(EMAILED_APPROVAL_TOPICS.has(event.topic)
            ? {
              channels: [
                ...APPROVAL_EMAIL_CHANNELS,
                ...(event.topic === 'approval.requested'
                  && this.messaging.getChannel?.('slack') ? ['slack'] : []),
              ],
            }
            : {}),
          ...(dedupKey ? { dedupKey } : {}),
          ...(person ? { actorId: person } : {}),
          ...(organization ? { organizationId: organization } : {}),
        });
        notified += part.audience.length;
      } catch (err: any) {
        this.logger?.warn?.('[approvals] notification failed', {
          topic: event.topic, error: err?.message ?? String(err),
        });
      }
    }
    return notified;
  }

  /**
   * Load a request row for a door acting on it as `context` and assert it is
   * still pending. A request that caller may not read answers as an id that
   * names no request ({@link refuseUnreadableRequest}).
   */
  private async loadPendingRow(requestId: string, context: ExecutionContext): Promise<any> {
    if (!requestId) throw new Error('VALIDATION_FAILED: requestId is required');
    const rows = await this.engine.find('sys_approval_request', {
      where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
    });
    const raw: any = Array.isArray(rows) ? rows[0] : null;
    if (!raw) throw new Error(`REQUEST_NOT_FOUND: ${requestId}`);
    await this.refuseUnreadableRequest(raw, requestId, context);
    if (raw.status !== 'pending') throw new Error(`INVALID_STATE: request is ${raw.status}`);
    return raw;
  }

  /**
   * Privileged-override gate (#3424). A stuck approval — one routed to a
   * position/team with no holders (so its `pending_approvers` is only an
   * unresolvable `type:value` literal) or to approvers who have all since left —
   * is otherwise undecidable: no concrete user is in the slate, so every normal
   * `decide` / `reassign` / `recall` is `FORBIDDEN` and (with `lockRecord`) the
   * record stays locked forever with no in-product recovery. A platform or
   * tenant admin — the same posture the engine's superuser bypass already
   * trusts — may always act on a PENDING request to release it: approve, reject,
   * reassign it to a real approver, or recall it.
   *
   * A platform admin crosses the tenant wall (matching the unscoped
   * `admin_full_access` evidence); a tenant admin may override only within their
   * own org. A request that carries no organization belongs to no organization's
   * administrator: under a walled posture only a platform admin or a system
   * context acts on it, and under `single` a tenant admin still may
   * ({@link ApprovalService.organizationWallStands}). A system context always passes. Signals are
   * read defensively off the resolved exec context (`permissions` and the derived
   * `posture`, ADR-0095) so any transport that resolves through the shared authz
   * resolver lights this up without extra wiring. ⛔ NOT `positions` — on BOTH
   * rungs now: that array carries names, and a name is not an authority (see the
   * two blocks inside).
   *
   * [#34218] `pendingSlate` is passed by the override ADMISSIONS only (decide,
   * reassign, recall and the `viewer.can_override` flag they agree with), never
   * by a read grant. A slate holding the platform administrators' slot
   * (`platform_admin:*`) closes the TENANT arm: such a step exists so that
   * someone outside the request's organization decides it, and an override
   * finalizes the whole request (it is not one vote among the slate), so an
   * organization administrator overriding it would decide the platform's step
   * for their own organization, on a mixed slate as on a pure one. The platform
   * arm and the system context are unchanged.
   */
  private isOverrideActor(
    context: ExecutionContext,
    requestOrg?: string | null,
    pendingSlate?: readonly string[],
  ): boolean {
    if (!context) return false;
    if (context.isSystem) return true;
    const perms = Array.isArray(context.permissions) ? context.permissions : [];
    // [#7135] A DECLARED read. `posture` (ADR-0095 D2) is resolved by
    // `resolveAuthzContext` and is a field of the envelope the contract has
    // named here since commit aa4b90d9a — the doc block above already says it is the
    // intended signal. Until this parameter widened, reading it meant an
    // unchecked `as any` on an enforcement input: a typo (`postures`,
    // `'PLATFORM-ADMIN'`) would have compiled and silently denied every
    // override, leaving a stuck approval with no in-product recovery.
    //
    // ⛔ [#15981] The rung and the capability name are the whole platform test:
    // there is NO `positions.includes(BUILTIN_IDENTITY_PLATFORM_ADMIN)` arm any
    // more, and reading the rung FIRST never made one safe — an OR is only as
    // strong as its weakest arm. `positions[]` is the security axis and carries
    // ADR-0057 D4 `sys_user_position` names; that table is `apiEnabled` with
    // unconstrained `position` values, so a tenant could mint a row spelling
    // that built-in and `resolveUserAuthzGrants` §4 would push it onto the
    // array. `resolve-authz-context.ts` states the rule at
    // `hasPlatformAdminStanding`, whose answer IS `posture === 'PLATFORM_ADMIN'`.
    //
    // This arm is the one that CROSSES THE TENANT WALL (the tenant-admin arm
    // below is confined to the actor's own org), so the minted row bought a
    // member of one tenant the power to decide another tenant's pending
    // request. Driven in `approval-positions-name-authority.test.ts`.
    const posture = context.posture;
    // [ADR-0150 D3] The name read is the PLATFORM's `admin_full_access` only.
    const held = { permissions: perms, permissionSetAddresses: context.permissionSetAddresses };
    const isPlatformAdmin = posture === 'PLATFORM_ADMIN'
      || holdsPlatformPermissionSet(this.engine, held, ADMIN_FULL_ACCESS);
    if (isPlatformAdmin) return true;
    // ⛔ [#16166] The tenant counterpart of the platform rule above — and
    // deliberately NOT the same expression. ADR-0095 D3 derives `TENANT_ADMIN`
    // in `derivePosture` from `ORGANIZATION_ADMIN_GRANTS.some(n =>
    // permissions.includes(n))` and from nothing else, and
    // `packages/spec/src/identity/eval-user.zod.ts` declares those two grants
    // the source of truth for that rung. So the two arms below are ONE authority
    // read in two spellings — kept apart only so a transport that never resolved
    // `posture` still reads the held capability — and neither of them is the
    // platform side's literal copied across.
    //
    // There is NO `positions.includes(BUILTIN_IDENTITY_ORG_OWNER | _ORG_ADMIN)`
    // arm any more, for the same reason the platform arm lost its name read:
    // ADR-0068 D2 declares those names a normalized PROJECTION into `positions`
    // whose sources of truth are elsewhere (`sys_member.role`), while the same
    // array also carries ADR-0057 D4 `sys_user_position` values — so a stored
    // row spelling one arrived here with no authority behind it, and an OR is
    // only as strong as its weakest arm. The write door refuses such a row today
    // (`plugin-security`'s `reserved_identity_position` rule), but that ruling
    // refused new writes WITHOUT a migration, so rows predating it still resolve
    // on every request — and a reader that trusts a name is not an invariant in
    // any case. Driven in `approval-tenant-positions-name-authority.test.ts`.
    // [#22824] `holdsTenantAdminRung` is that same grant read, shared with the
    // administrators' slate an empty `admin_rescue` request opens on.
    const isTenantAdmin = posture === 'TENANT_ADMIN'
      || holdsTenantAdminRung(this.engine, held);
    if (!isTenantAdmin) return false;
    if (pendingSlate !== undefined && slateHoldsPlatformAdminAddress(pendingSlate)) return false;
    // A tenant admin's authority stops at their own org. [ADR-0131 D1] NULL is
    // not a state and names no owner, so a request with no organization is no
    // organization administrator's to act on: under a walled posture it is the
    // platform admin's or the system's alone (the arms above). Under `single`
    // there is no wall and one organization's administrators administer the
    // deployment, so the tenant admin keeps it there.
    if (requestOrg == null) return !this.organizationWallStands();
    // Only the `tenantId` half of this read lost its cast: `tenantId` is a
    // declared field of the envelope, `organizationId` is not a field of it at
    // ALL. That spelling has its own history (#5858 / `check:org-identifier`)
    // and was explicitly held out of this change (#7070) — so it stays cast,
    // and the asymmetry is now the visible marker of which of the two names
    // the contract actually knows.
    const actorTenant = context.tenantId ?? (context as any).organizationId ?? null;
    return actorTenant != null && String(requestOrg) === String(actorTenant);
  }

  /**
   * [ADR-0105 D1] Does the posture in force enforce an organization wall?
   * `postureEnforcesWall` over the tenancy service's posture — the shared
   * predicate, never a second spelling of it. A stack with no tenancy service
   * has no wall anywhere, so an absent posture answers `false` — the reading
   * `vetOrganizationClaim` takes for an absent posture. An unrecognised value
   * answers `false` too, which `normalizeTenancyPosture` returns as absent.
   */
  private organizationWallStands(): boolean {
    const posture = normalizeTenancyPosture(this.tenancyPosture?.());
    return posture !== undefined && postureEnforcesWall(posture);
  }

  /**
   * [#11993] The END USER's half of an approval refusal.
   *
   * `handleApprovalError` in `@objectstack/rest` maps this service's
   * `CODE: message` throws onto the wire by testing the prefix for the status
   * and then STRIPPING it (a leading run of `[A-Z_]` plus a colon and any
   * following whitespace), shipping what remains as the body's
   * human-readable `error` — which Console splices under its own localized
   * label ("撤回审批失败: …"). A hardcoded English reason therefore reaches an
   * operator in a fully Chinese deployment as a Chinese prefix glued onto an
   * English sentence they cannot act on.
   *
   * Rendered through the SHARED Operation Message Catalog
   * (`@objectstack/spec/system`), not a second mechanism: same
   * `errors.<key>` override address, same resolution ladder (deployment
   * override -> locale catalog -> `en` -> the key), same guarantee that a
   * misbehaving i18n service cannot turn a 403 into a 500. The catalog's
   * header names this seat explicitly; `plugin-security`'s
   * `userFacingDenialMessage` is the sibling consumer this mirrors.
   *
   * The CODE PREFIX stays on the message. It is not user copy — it is how the
   * REST layer derives the status and the ADR-0112 wire code, and it is
   * stripped before the sentence reaches a body. The developer's half moves
   * to the log, where the ids it names are legible to an operator and to
   * nobody else.
   */
  private userFacingRefusal(
    messageKey: 'approval_recall_not_submitter',
    context: ExecutionContext,
  ): string {
    let translate: ValidationMessageTranslator | undefined;
    try {
      translate = this.messageTranslator?.();
    } catch {
      // i18n is optional and late-bound; the built-in catalog still renders
      // the caller's locale without it.
      translate = undefined;
    }
    // [#34454] The override is asked with the NEGOTIATED tag, the way
    // objectql's catalog callers ask (`negotiatedMessageLocale`): the i18n
    // service matches tags exactly, so a bare `zh` caller asked as written
    // skips a deployment's zh-CN `errors.approval_recall_not_submitter`.
    // Negotiated against the same service the translator reads; without one
    // (or one that cannot list its locales) the tag passes through.
    let service: ReaderLabelI18n | undefined;
    try {
      service = this.i18nServiceSource?.();
    } catch {
      service = undefined;
    }
    const locale = negotiatedReaderLocale(service, context?.locale);
    return renderOperationMessage({ messageKey }, { locale, translate });
  }

  /**
   * Pin the acting identity to the AUTHENTICATED CALLER (#3800).
   *
   * Every public entrypoint accepts an `actorId`, and the REST routes fill it
   * from `body.actorId ?? body.actor_id ?? context.userId` — so before this
   * gate the body won. The authorization checks downstream all read that value
   * (`pending_approvers.includes(input.actorId)`, `submitter_id === actorId`),
   * which made the body-supplied string not merely the audit label but the key
   * that opens the door: any authenticated user could name a pending approver
   * and have that approver's decision recorded and the owning flow resumed.
   * #3783 drew this line for the data-write identity ({@link actingUserId});
   * this closes the authorization half.
   *
   * A caller may still name an identity OTHER than their bare user id, because
   * a slot legitimately can be keyed by one: `resolveApproverSpec` stores the
   * `type:value` literal when a graph lookup yields nothing, and an author may
   * write an email as a `user` approver. So the rule is not "actorId must equal
   * userId" — it is **"actorId must be an identity the SERVER can prove belongs
   * to the caller"**. Anything else is `FORBIDDEN`.
   *
   * A system context is exempt and keeps its explicit actor: the SLA sweep
   * passes its acting identity {@link SLA_ACTOR_ID}, and the ADR-0043 action
   * link passes the approver slot its single-use token is cryptographically
   * bound to (having put the person behind that slot on the context —
   * `personForTokenSlot`). Those are the only two callers that hold a
   * trustworthy actor with no session behind them. The actor is the ADDRESS
   * acted under; the person an action row records is the context's
   * ({@link recordedActor}) — `null` for the sweep, which vouches for nobody.
   *
   * A caller with NO identity at all cannot act. Belt-and-suspenders: the REST
   * anonymous-deny now denies every anonymous request (#3963), but this service
   * must not rely on a caller upstream — an anonymous actor could otherwise
   * decide approvals outright by naming one.
   */
  private async resolveActor(
    actorId: string | undefined,
    context: ExecutionContext,
  ): Promise<string> {
    // The machine callers — their actor is server-minted, not caller-supplied.
    if (context?.isSystem) {
      if (!actorId) throw new Error('VALIDATION_FAILED: actorId is required');
      return actorId;
    }
    const uid = actingUserId(context);
    if (!uid) {
      throw new Error('FORBIDDEN: an approval action requires an authenticated caller');
    }
    // The common case: no actor named, or the caller named themselves.
    if (!actorId || String(actorId) === uid) return uid;

    // Named something else — allow it ONLY if the server can prove the caller
    // holds that identity. `positions` is resolved by the shared authz resolver
    // (never client-supplied), and a held position is named `position:<p>`:
    // the address comes from `positionAddresses` — the one equivalence every
    // reader takes (`approver-address.ts`). `role:<p>` names no position
    // (ADR-0090 D3, no alias window), so it is refused here like any other
    // identity the caller cannot prove. Which SLOT the admitted actor then
    // takes is the decision methods' question (`takenSlot`).
    const named = String(actorId);
    for (const position of context.positions ?? []) {
      if (positionAddresses(position).includes(named)) return named;
    }
    // The platform administrators' slot: admitted only while the server finds
    // the caller in that standing, asked now (`hasPlatformAdminStanding`, the
    // one per-user predicate), never read off the envelope.
    if (isPlatformAdminAddress(named) && await this.platformAdminStanding(context, uid)) return named;
    // Email last — it costs a read, so only when nothing cheaper matched.
    if (named.includes('@') && await this.callerHasEmail(uid, named)) return named;

    throw new Error(
      `FORBIDDEN: cannot act as '${named}' — an approval action is recorded against the authenticated caller`,
    );
  }

  /** Does `userId`'s own account carry `email`? (Slots keyed by email, #3800.) */
  private async callerHasEmail(userId: string, email: string): Promise<boolean> {
    const own = await this.callerAccountEmail(userId);
    return !!own && own.toLowerCase() === email.toLowerCase();
  }

  /**
   * The email `userId`'s own `sys_user` row carries, or `null` — the server's
   * proof of a caller's email, read by `resolveActor`'s named-email arm and by
   * the email half of {@link ApprovalService.actingCaller}. A failed read
   * answers `null`, so the email arm admits nothing: it fails closed.
   */
  private async callerAccountEmail(userId: string): Promise<string | null> {
    try {
      const rows = await this.engine.find('sys_user', {
        where: { id: userId }, limit: 1, context: SYSTEM_CTX,
      });
      const row: any = Array.isArray(rows) ? rows[0] : null;
      return row?.email ? String(row.email) : null;
    } catch {
      return null;
    }
  }

  /**
   * [#25573] The slate slots a step that sets `excludeSubmitter: true` keeps
   * its submitter out of: the addresses the submitter acts under without
   * naming one (`actingAddresses`: the user id and the account's email). None
   * when the step does not set it, or the request has no submitter. Read by
   * every writer of a slate — the open, the reassign door and the SLA
   * escalation — so the three keep the same person off it.
   */
  private async excludedSubmitterSlots(
    config: { excludeSubmitter?: unknown } | null | undefined,
    submitterId: unknown,
  ): Promise<string[]> {
    if (config?.excludeSubmitter !== true) return [];
    return this.submitterSlots(submitterId);
  }

  /**
   * The slate slots the submitter `submitterId` acts under without naming one
   * (`actingAddresses`: the user id and the account's email), or none for a
   * request with no submitter. {@link excludedSubmitterSlots} reads it for a
   * step that sets `excludeSubmitter: true`, and the reassign door reads it
   * for a hand-off admitted only through the override
   * ({@link assertReassignTargetIsNotSubmitter}).
   */
  private async submitterSlots(submitterId: unknown): Promise<string[]> {
    if (submitterId == null || String(submitterId) === '') return [];
    const userId = String(submitterId);
    return actingAddresses({ userId, email: await this.callerAccountEmail(userId) });
  }

  /**
   * The caller's server-resolved acting identity (`approver-address.ts`'s
   * `ActingCaller`): the context's user id, the email that user's own account
   * carries, and `context.positions` — or `null` for a context with no user id,
   * which acts under nothing. The one context that names a user beside the
   * system flag — the ADR-0043 action link, which puts the token's bound
   * approver on it — reads that approver's own account, which is the identity
   * the token proves.
   */
  private async actingCaller(context: ExecutionContext): Promise<ActingCaller | null> {
    const userId = context?.userId != null ? String(context.userId) : '';
    if (!userId) return null;
    const email = await this.callerAccountEmail(userId);
    const platformAdmin = await this.platformAdminStanding(context, userId);
    return { userId, email, positions: context?.positions ?? [], platformAdmin };
  }

  /**
   * Is `userId` in platform-administrator standing right now? The answer of
   * `hasPlatformAdminStanding` (`@objectstack/core`), the platform's one
   * per-user predicate: the stored cross-tenant grant and the verified
   * configured owner both meet there. It is read from the stored rows, never
   * from the envelope's `posture`, so a revoked administrator holding a
   * session opened before the revocation acts under nothing, and it decides
   * whether the caller acts under {@link PLATFORM_ADMIN_ADDRESS}.
   *
   * Asked once per execution context (the object a transport builds per
   * request) and user: the inbox read, the decision's actor check and its slot
   * test share one answer. Fail-closed: the predicate answers `false` on any
   * unreadable lookup, and on no user.
   *
   * ⚠️ The memo has no time bound. It is right only because every transport
   * builds a fresh execution context per request, so an answer lives as long
   * as the request that asked it. A context object kept across requests would
   * carry one request's answer into the next, a revocation included, and must
   * not reach this service.
   */
  private async platformAdminStanding(context: ExecutionContext, userId: string): Promise<boolean> {
    if (!userId) return false;
    const key = context && typeof context === 'object' ? (context as object) : undefined;
    const memo = key ? this.platformAdminStandings.get(key) : undefined;
    const known = memo?.get(userId);
    if (known) return known;
    const asked = hasPlatformAdminStanding(this.engine, userId);
    if (key) {
      const perUser = memo ?? new Map<string, Promise<boolean>>();
      perUser.set(userId, asked);
      if (!memo) this.platformAdminStandings.set(key, perUser);
    }
    return asked;
  }

  /**
   * The pending slot `actorId` takes on `pending`, or `undefined` — the ONE
   * slot test (`heldSlot`, `approver-address.ts`) every decision method reads,
   * with `actorId` exactly as {@link ApprovalService.resolveActor} returned it.
   *
   * The default actor (the caller's own user id) takes a slot under their user
   * id, their account's email or the `position:<p>` address of a position they
   * hold; a named position address takes its position's slot. That is the set
   * `resolveActor` already admitted — a holder could always decide a
   * `position:<p>` slot by naming that exact spelling — so this widens nobody:
   * it makes the default actor reach the same slot. A user who holds a
   * different position takes nothing.
   *
   * ⭐ What a slot-gated action records: TWO facts, each in its own column.
   * `sys_approval_action.acted_as` is the slot it was admitted under — the
   * slot's own stored spelling — and `actor_id` is the person
   * ({@link recordedActor}). The slot has to be recorded in its stored
   * spelling: the multi-approver tally (`decideNode`, `attachDecisionProgress`)
   * counts approvals by matching `acted_as` against the slate's slots, so a
   * decision recorded under any other spelling would leave its slot pending
   * after its holder approved. The already-acted probe in `visibleRequestIds`
   * reads the same addresses back from `acted_as`. ⛔ No slot reader falls back
   * to `actor_id` (#21411).
   */
  private async takenSlot(
    pending: readonly string[],
    actorId: string,
    context: ExecutionContext,
    caller?: ActingCaller | null,
  ): Promise<string | undefined> {
    // `caller`: the {@link actingCaller} a method already resolved for this
    // context, so a method that reads it twice (reassign) asks once.
    return heldSlot(pending, actorId, caller !== undefined ? caller : await this.actingCaller(context));
  }

  /**
   * Expand the approvers on an Approval node into user IDs by querying the
   * graph tables for `team:` / `department:` / `position:` /
   * `org_membership_level:` / `manager:` approver types. A GROUP type whose
   * lookup produces nothing falls back to a prefixed literal (`type:value`) —
   * for `position` that literal is the address a holder staffed later decides
   * under. A PERSON type (`manager`, `field`) that resolves to nobody adds no
   * slot at all ({@link PERSON_APPROVER_TYPES}, #22558): its literal could be
   * taken by no one.
   *
   * **Graph semantics:**
   *   - `team`       → flat members of `sys_team` (better-auth; no BFS)
   *   - `department` → recursive BFS of `sys_business_unit.parent_business_unit_id`
   *                    → members of every descendant via `sys_business_unit_member`
   *   - `position`   → holders via `sys_user_position` ∪ `sys_member.role`
   *                    transition source (ADR-0090 D3 / ADR-0057 D4)
   *   - `org_membership_level`
   *                  → users with `sys_member.role = value` in tenant — the
   *                    better-auth MEMBERSHIP TIER (owner/admin/member), not a
   *                    position; author `position` for org positions
   *   - `queue`      → the queue's members at node entry, through the
   *                    `ownership-queue` service (ADR-0142 D6); an empty
   *                    expansion adds no slot, like a PERSON type
   *   - `manager`    → `sys_user.manager_id` of `record[value] ?? record.owner_id`
   *   - `field`      → literal user id stored in `record[value]`
   *   - `user`       → literal value
   *
   * `role` is accepted as the deprecated spelling of `org_membership_level`
   * (ADR-0090 D3) for one window: it resolves identically — the empty-lookup
   * fallback literal included — and logs a warning.
   *
   * **Out-of-office (#1322 M1):** individually-routed approvers — the ones that
   * resolve to a specific person (`user` / `field` / `manager`) — are passed
   * through {@link ApprovalService.applyOooDelegation}, which reroutes them onto
   * an active delegate when the resolved user has declared OOO. Group/graph
   * approvers (`team` / `department` / `position` / `org_membership_level`) are
   * left untouched: a group still has its other members, and position-routed
   * leave is already covered by ADR-0091 job delegation. Pass an `opts.now` /
   * `opts.substitutions` collector to record the hops for audit + notification.
   */
  private async expandApprovers(
    step: any,
    record?: any,
    organizationId?: string | null,
    opts?: {
      now?: number;
      substitutions?: OooSubstitution[];
      groups?: Record<string, string[]>;
      /**
       * Collector: the `queue` / `position` reference each expanded slot came
       * from (`approver-origins.ts`), snapshotted as the request opens.
       */
      origins?: Record<string, string[]>;
      /** #3447 P2: `trigger`/`vars` roots for `expression` approvers. */
      exprCtx?: ApproverExpressionContext;
      /**
       * #3447 P2 audit collector: what each dynamic spec resolved FROM (the
       * live field value / the expression's intermediate values), snapshotted
       * as `__resolvedFrom` so "why these people" stays answerable later.
       */
      resolvedFrom?: Record<string, unknown>;
      /**
       * [ADR-0142 D6 as amended] What a failed directory read behind a
       * `queue` / `team` / `position` approver does: `'refuse'` (the default)
       * throws {@link ApproverDirectoryUnreadableError}, so a node never opens on
       * a slate it could not read; `'literal'` keeps the slot's `type:value`
       * literal, for the one reader that re-resolves a slate AFTER a decision
       * was recorded and must not fail it (`decide`'s pre-snapshot tally).
       */
      onDirectoryFailure?: 'refuse' | 'literal';
      /**
       * [ADR-0150 D3] The package the step is declared in — its flow's
       * ({@link flowPackageOf}) — which a `queue` approver's name is read
       * from. `null` / omitted: environment-wide, as before.
       */
      callerPackageId?: string | null;
    },
  ): Promise<string[]> {
    if (!step || !Array.isArray(step.approvers)) return [];
    const onDirectoryFailure = opts?.onDirectoryFailure ?? 'refuse';
    const now = opts?.now ?? this.clock.now().getTime();
    const out: string[] = [];
    // A person is a member of a per_group group once (#28684): the tally sizes
    // each group and counts each approval by these tags, so a repeated tag let
    // one signature count twice toward `minApprovals`.
    const tag = (id: string, group: string): void => {
      if (!opts?.groups) return;
      const tags = (opts.groups[id] ??= []);
      if (!tags.includes(group)) tags.push(group);
    };
    const specs: any[] = step.approvers;
    for (let idx = 0; idx < specs.length; idx++) {
      const a = specs[idx];
      if (!a) continue;
      // #28684: the slate ONE spec builds names each resolved person once, in
      // first-appearance order, and only AFTER resolution, so out-of-office
      // delegation is included: an expression yielding `['u2', 'u2']`, a field
      // holding `'u2,u2'`, two ids delegated to the same delegate, or one
      // member of two departments a `resolveAs` expression returned, each
      // opens one slot. Every group the person resolved into is still tagged.
      // Across specs the slate is unchanged: a person two specs name stands
      // once per spec, as `pending_approvers` always recorded.
      const named = new Set<string>();
      // Approvers without an explicit `group` each form their own group keyed
      // by position (#3266), so a plain per-approver list behaves predictably.
      const groupKey = a.group != null && String(a.group) !== '' ? String(a.group) : `#${idx}`;

      // #3447 P2: `expression` approvers resolve OUTSIDE resolveApproverSpec —
      // a graph-expanded expression (resolveAs: department/…) must key each
      // intermediate value as its own per_group group, which the flat string[]
      // contract of resolveApproverSpec cannot carry.
      if (canonicalApproverType(String(a.type)) === 'expression') {
        const resolved = await this.resolveExpressionApprovers(
          a, record, organizationId, now, opts?.substitutions, opts?.exprCtx, onDirectoryFailure,
        );
        if (opts?.resolvedFrom) opts.resolvedFrom[`expression#${idx}`] = resolved.raw;
        const kept = resolved.slots.filter((entry) => !!entry.id);
        // The platform administrators' slot, judged on the slate as the doors
        // read it back ({@link withoutPlatformAdminAddress}).
        const opened = withoutPlatformAdminAddress(kept.map((entry) => entry.id));
        if (opened.length !== kept.length) this.warnPlatformSlotNotOpened('expression', idx);
        for (const entry of kept) {
          if (!opened.includes(entry.id)) continue;
          tag(entry.id, entry.subGroup ? `${groupKey}:${entry.subGroup}` : groupKey);
          if (named.has(entry.id)) continue;
          named.add(entry.id);
          out.push(entry.id);
        }
        continue;
      }

      if (opts?.resolvedFrom && canonicalApproverType(String(a.type)) === 'field' && a.value != null) {
        opts.resolvedFrom[`field:${a.value}`] = (record as any)?.[a.value] ?? null;
      }
      const resolvedIds = await this.resolveApproverSpec(
        a, record, organizationId, now, opts?.substitutions, onDirectoryFailure, opts?.callerPackageId ?? null,
      );
      // The platform administrators' slot is opened by the approver type that
      // names them, and by nothing else: the slot is judged on the slate as
      // every door reads it back once stored ({@link readStoredSlate}), not on
      // the string a resolution produced. An entry that reads back as the slot
      // adds nothing. Who may name the type itself is judged at node entry
      // ({@link platformAdminApproverRefusal}).
      const ids = canonicalApproverType(String(a.type)) === 'platform_admin'
        ? resolvedIds
        : withoutPlatformAdminAddress(resolvedIds);
      if (ids.length !== resolvedIds.length) this.warnPlatformSlotNotOpened(canonicalApproverType(String(a.type)), idx);
      // per_group (#3266): tag each resolved id with this spec's group.
      for (const u of ids) {
        if (!u) continue;
        tag(u, groupKey);
        recordApproverOrigin(opts?.origins, canonicalApproverType(String(a.type)), a.value, u);
        if (named.has(u)) continue;
        named.add(u);
        out.push(u);
      }
    }
    return out.filter(Boolean);
  }

  /** One warning for an approver entry whose resolution reached the platform administrators' slot. */
  private warnPlatformSlotNotOpened(type: string, index: number): void {
    this.logger?.warn?.(
      `[approvals] approver #${index} ('${type}') resolved to the platform administrators' slot, which only an `
      + `approver of type 'platform_admin' opens. It adds no slot to this request; a slate left naming no one is `
      + `decided by the node's onEmptyApprovers.`,
      { type, index },
    );
  }

  /**
   * Resolve ONE approver spec to concrete approver identities, applying OOO
   * substitution (#1322) to individually-routed types. Extracted from
   * {@link ApprovalService.expandApprovers} so the caller can tag each spec's
   * resolved ids with a group (#3266) without duplicating the resolution logic.
   * Returns the `type:value` literal as a single-element fallback when a GROUP
   * lookup yields nothing, and an empty list when a PERSON type
   * ({@link PERSON_APPROVER_TYPES}) does (#22558) or a `user` names no
   * account (#27397).
   */
  private async resolveApproverSpec(
    a: any,
    record: any,
    organizationId: string | null | undefined,
    now: number,
    substitutions?: OooSubstitution[],
    onDirectoryFailure: 'refuse' | 'literal' = 'refuse',
    callerPackageId: string | null = null,
  ): Promise<string[]> {
    // ADR-0090 D3: `role` is the deprecated spelling of `org_membership_level`.
    // Resolve on the canonical type, and write the canonical type in the
    // `type:value` fallback below too: no path writes a `role:` slot, a
    // spelling no reader addresses (`approver-address.ts`). A slot stored under
    // it by a 15.x-era request stays as stored, decidable by the privileged
    // override — no stored slot is rewritten.
    const type = canonicalApproverType(String(a.type));
    if (type !== a.type) {
      this.logger?.warn?.(
        `[approvals] approver type '${a.type}' is deprecated (ADR-0090 D3) — author '${type}' instead`,
        { deprecated: a.type, canonical: type },
      );
    }
    // [ADR-0105 D9] WHERE this approver is looked up — the request's own
    // organization unless the spec targets another one in the same group.
    //
    // Resolved HERE, above the `user` / `field` / `manager` early returns,
    // because refusing a declaration on a directory-less type is one of the
    // things this resolution DOES (those types name a person outright, so
    // `organization` on them cannot narrow anything and an author who wrote it
    // misunderstood the field). Resolving it after those returns made the
    // refusal unreachable and the declaration silently inert — exactly the
    // "ignored, not refused" behaviour ADR-0105 D9 rules out, and what the
    // cloud group-posture dogfood caught.
    //
    // Costs nothing on the overwhelmingly common path: with no `organization`
    // declared, the resolver returns the request org without reading anything.
    const directoryOrg = await this.directoryOrgFor(a, organizationId);
    const crossOrg = directoryOrg !== organizationId;

    // The platform administrators: ONE address slot, never the people in it.
    // Who may name this type is judged once, at node entry, before any slate
    // is resolved ({@link platformAdminApproverRefusal}); who takes the slot
    // is judged per caller, live, at the inbox and at each decision.
    if (type === 'platform_admin') return [PLATFORM_ADMIN_ADDRESS];

    if (type === 'user') {
      // #27397: the value is the slot only when an account carries it — asked
      // through the ONE "does this address resolve to a person" predicate the
      // reassign door asks ({@link reassignTargetRefusal}): a `sys_user` row
      // carries the id (or the email, as stored). Asked with NO organization,
      // so the predicate's tenancy screen does not run: `user` is
      // directory-less and ADR-0105 D9 leaves it untouched — a person of
      // another organization's directory named outright stays named. A banned
      // account still resolves, as a banned team or unit member does (neither
      // expansion reads the flag). What is asked is the slot the route ENDS
      // on: an out-of-office hop that carries the request to a delegate has
      // named someone (a removed account's delegation still routes, #24065;
      // a delegate no account carries routes back here, #27752).
      // One that resolves to no one falls through to the graph types'
      // "expanded to nobody" warning below and adds no slot, so a slate it
      // leaves empty reaches the node's onEmptyApprovers. A failed read proves
      // nothing, so the slot stays: this file's addressing-path posture (fail
      // open, never empty a live slate on a hiccup). A value spelled as a
      // `type:value` literal is not asked: `slateNamesAPerson` already reads it
      // as naming no one.
      const value = String(a.value);
      const routed = await this.applyOooDelegation(value, now, organizationId, substitutions);
      if (routed.length !== 1 || routed[0] !== value || value.includes(':')) return routed;
      if (!await this.namesNoAccount(value)) return routed;
    }
    if (type === 'field' && record) {
      // #3447: a record field can name MANY approvers — a multi-select user
      // field arrives as an array (or a legacy CSV string). Fan each out into
      // its own slot and OOO-substitute per person; collapsing to `String(...)`
      // (→ `'u1,u2'`) would mint one bogus approver id and skip every delegate.
      //
      // #27752: each id takes the `user` treatment above — the slot is the id
      // only when an account carries it. One that resolves to no one warns as
      // `user` does and adds no slot, so a slate it leaves empty reaches the
      // node's onEmptyApprovers; a failed read keeps the slot.
      const out: string[] = [];
      for (const id of csvSplit((record as any)[a.value])) {
        const routed = await this.applyOooDelegation(id, now, organizationId, substitutions);
        if (routed.length === 1 && routed[0] === id && !id.includes(':') && await this.namesNoAccount(id)) {
          this.logger?.warn?.(
            `[approvals] approver 'field:${a.value}' id '${id}' expanded to nobody — the slot names no one, so no `
            + `one is asked through it. Staff it or re-point the approver; a slate left naming no one is decided `
            + `by the node's onEmptyApprovers.`,
            { type, value: a.value, id, organizationId: organizationId ?? null },
          );
          continue;
        }
        out.push(...routed);
      }
      return out;
    }
    // `directoryOrg` / `crossOrg` were resolved at the TOP of this method, so
    // the refusal reaches directory-less types too. Resolution failures
    // propagate: they are routing bugs, and that call sits OUTSIDE the
    // swallowing try below on purpose (see the catch's comment).
    //
    // A cross-org slate is filtered to the people who can actually READ the
    // request (D2 union); same-org routing is untouched and does no extra read.
    //
    // [#29604] A failure of the read filter itself is named as that read, not
    // as the directory's, so the warning and the node's refusal below say which
    // read could not be done.
    const bounded = async (users: string[]): Promise<string[]> => {
      if (!crossOrg) return users;
      try {
        return await filterApproversWhoCanRead(this.orgScopeDeps, users, organizationId, {
          approverType: type, value: a.value != null ? String(a.value) : undefined,
          directoryOrgId: directoryOrg,
        });
      } catch (err) {
        throw Object.assign(new Error(crossOrgFilterReadFailure(directoryOrg, organizationId, err)), { cause: err });
      }
    };

    // The user a `manager` approver resolved FROM, kept for the warning below
    // when no manager comes back.
    let managerSubject: unknown;
    // [#29362] The directory failure the catch below took, kept so the warning
    // can say the read FAILED rather than that the slot expanded to nobody.
    let directoryFailure: string | undefined;
    try {
      if (type === 'team') {
        // #10230: the request's OWN organization, not `directoryOrg`. They are
        // provably equal on this branch (`team` is not org-scoped, so an
        // `organization` declaration is refused above), and naming the request
        // org says what the screen asserts: tenancy of the record being
        // approved, never an ADR-0105 D9 retarget this type does not have.
        const users = await this.expandTeamUsers(String(a.value), organizationId);
        if (users.length) return users;
      } else if (type === 'department' || type === 'business_unit' || type === 'bu') {
        const users = await bounded(await this.expandBusinessUnitUsers(String(a.value), directoryOrg));
        if (users.length) return users;
      } else if (type === 'position') {
        const users = await bounded(await this.expandPositionUsers(String(a.value), directoryOrg));
        if (users.length) return users;
      } else if (type === 'org_membership_level') {
        const users = await bounded(await this.expandMembershipTierUsers(String(a.value), directoryOrg));
        if (users.length) return users;
      } else if (type === 'queue') {
        // [ADR-0142 D6] The queue's members at node entry, in the directory
        // organization (a queue is an organization's: APPROVER_ORG_SCOPED), on
        // the ADDRESSING purpose — the slate routes work, so the holders of a
        // switched-off position stay on it (D2).
        const users = await bounded(await this.expandQueueUsers(String(a.value), directoryOrg, callerPackageId));
        if (users.length) return users;
      } else if (type === 'manager' && record) {
        const subject = (record as any)[a.value] ?? (record as any).owner_id;
        managerSubject = subject;
        if (subject) {
          // #10153: the request's OWN organization, not `directoryOrg`. They are
          // provably equal on this branch (`manager` is not org-scoped, so a
          // `organization` declaration is refused above), and naming the request
          // org says what the screen asserts: tenancy of the request, never an
          // ADR-0105 D9 retarget this type does not have.
          const mgr = await this.lookupManager(String(subject), organizationId);
          if (mgr) return this.applyOooDelegation(mgr, now, organizationId, substitutions);
        }
      }
    } catch (err) {
      // A directory lookup failed → handled below as resolving to nobody, and
      // the graph-type warning names the failure (#29362).
      directoryFailure = err instanceof Error ? err.message : String(err);
      // [ADR-0142 D6 as amended; ruling record 6599731698, letter B] …unless
      // the approver names a directory SET: then the node refuses to open,
      // before any `onEmptyApprovers` policy can act on a slate missing the
      // people who could not be read. Ahead of the `queue` branch's "expanded to
      // nobody" return below, which would otherwise answer an unreadable queue
      // as an empty one.
      if (onDirectoryFailure === 'refuse' && DIRECTORY_REFUSING_APPROVER_TYPES.has(type)) {
        throw new ApproverDirectoryUnreadableError({
          type, value: a.value, organizationId: directoryOrg, failedRead: directoryFailure, cause: err,
        });
      }
    }
    // #22558: a PERSON type that resolved to nobody contributes NO slot — see
    // PERSON_APPROVER_TYPES for why its `type:value` literal could never be
    // taken. With nothing else on the slate, the request reaches the node's
    // `onEmptyApprovers` policy on an EMPTY `pending_approvers`; beside other
    // entries, those entries carry it.
    //
    // `field` is silent, exactly as it already is when the record is present
    // and the field is empty (that path returns `[]` above): it reaches here
    // only without a record. `manager` keeps the warning it had as a graph
    // type, because an unset `sys_user.manager_id` is the common cause and
    // nothing else on the request names it.
    if (PERSON_APPROVER_TYPES.has(type)) {
      if (type === 'manager') {
        this.logger?.warn?.(
          `[approvals] approver 'manager' resolved to nobody, so it adds no slot to this request — no manager `
          + `could be resolved for the record's subject user (sys_user.manager_id is unset, the manager is outside `
          + `this organization, or the directory could not be read). The node's onEmptyApprovers policy decides `
          + `a slate this leaves empty; declare onEmptyApprovers: 'fallback' with fallbackApprovers to route it `
          + `to named people instead.`,
          {
            type, value: a.value ?? null,
            subject: managerSubject != null ? String(managerSubject) : null,
            organizationId: organizationId ?? null,
          },
        );
      }
      return [];
    }
    // [ADR-0142 D6] A queue that expanded to nobody warns as the graph types
    // do and then contributes NO slot, as the person types do — a combination
    // of its own. The `queue:<name>` literal is never written: no acting path
    // admits a caller under it (`approver-address.ts`), and the queue's members
    // are read at node entry, so a member who joins later is not owed this
    // request. A `queue:` slot a stored request already holds stays as stored,
    // decidable by the override (the ADR-0090 D3 `role:` precedent).
    //
    // A queue whose read FAILED reaches here only on the `'literal'` reader (a
    // refusing one threw above); it still writes no slot, and its warning says
    // the read failed rather than that the queue is empty.
    if (type === 'queue') {
      if (directoryFailure !== undefined) {
        this.logger?.warn?.(
          `[approvals] approver 'queue:${a.value}' could not be expanded — a directory or read-filter lookup failed. `
          + `It adds no slot to this slate, as an empty queue adds none; fix the read (see error).`,
          { type, value: a.value ?? null, organizationId: directoryOrg ?? null, error: directoryFailure },
        );
        return [];
      }
      this.logger?.warn?.(
        `[approvals] approver 'queue:${a.value}' expanded to nobody — `
        + (this.queueSource()
          ? `the queue has no members in this organization, or no queue of that name exists there`
          : `no ownership-queue service is registered, so no queue can be expanded`)
        + `. It adds no slot to this request; a slate left naming no one is decided by the node's onEmptyApprovers.`,
        { type, value: a.value ?? null, organizationId: directoryOrg ?? null },
      );
      return [];
    }
    if (GRAPH_APPROVER_TYPES.has(type) || type === 'user') {
      // #3807 follow-up — every OTHER way to land here is a graph type whose
      // lookup produced nobody, and the literal below is a slot no user can
      // ever act on. That silence is what let #3807 hide: a `department`
      // approver pointing at a seeded (env-wide) unit resolved to
      // `department:<id>` on every request, the request opened with an empty
      // slate, and nothing in the logs said so — the first symptom was a
      // permanently stuck approval (#3424). The fallback itself stays (a
      // literal keeps 15.x slots and substring fixtures working); it just
      // stops being invisible.
      //
      // [#23556] The line states the SLOT, never the request's fate. This
      // resolver sees one approver entry, not the slate: whether the request
      // opens on the slate's other people, or the slate names no one and the
      // node's `onEmptyApprovers` decides (by default `admin_rescue`, which
      // opens on the organization's administrators, #22824), is only known
      // to `openNodeRequest`, which logs that decision itself on the line that
      // follows. The old ending ("the request cannot advance until someone is
      // added") restated a fate this resolver cannot know, and was false on
      // the default path.
      if (directoryFailure !== undefined) {
        // [#29362] A failed read is not an unstaffed approver: say which one
        // this is, and carry the error, so an operator does not go staffing a
        // position whose holders simply could not be read. The try above also
        // wraps the cross-org read filter (`bounded`), so the line names both.
        this.warnExpansionFailed(type, a.value, organizationId, directoryFailure);
      } else {
        this.logger?.warn?.(
          `[approvals] approver '${type}:${a.value}' expanded to nobody — the slot names no one, so no one is `
          + `asked through it. Staff it or re-point the approver; a slate left naming no one is decided by the `
          + `node's onEmptyApprovers.`,
          { type, value: a.value, organizationId: organizationId ?? null },
        );
      }
    }
    // #27397: a `user` that resolved to no one adds no slot — `user:<value>`
    // is no acting address (`approver-address.ts`), and the bare value is the
    // phantom slot the existence check above exists to keep off the slate.
    if (type === 'user') return [];
    return [`${type}:${a.value}`];
  }

  /**
   * [#29362, #29606] The one warning an approver slot logs when its expansion
   * FAILED — a directory or read-filter lookup threw — rather than came back
   * empty: the slot falls back to its literal, and the line carries the error.
   * Shared by the static graph types ({@link resolveApproverSpec}) and an
   * `expression` approver's `resolveAs` values ({@link resolveExpressionApprovers},
   * which passes its source as `expression`), so the two cannot drift.
   */
  private warnExpansionFailed(
    type: string,
    value: unknown,
    organizationId: string | null | undefined,
    error: string,
    expression?: string,
  ): void {
    this.logger?.warn?.(
      `[approvals] approver '${type}:${value}' could not be expanded — a directory or read-filter lookup failed, so the `
      + `slot falls back to its literal rather than route to part of its people. Fix the read (see error); `
      + `a slate left naming no one is decided by the node's onEmptyApprovers.`,
      {
        type, value, organizationId: organizationId ?? null, error,
        ...(expression === undefined ? {} : { expression }),
      },
    );
  }

  /**
   * Resolve an `expression` approver (#3447 P2): evaluate its CEL source at
   * node entry against the three explicit roots — `current` (live record),
   * `trigger` (submit snapshot), `vars` (flow variables) — then expand the
   * result into people per `resolveAs`.
   *
   * Every failure here THROWS (config/parse errors as `VALIDATION_FAILED`,
   * evaluation faults as `EXPRESSION_FAILED`) so the approval node fails
   * loudly instead of opening a request routed to nobody — an approver
   * expression that cannot run is a routing bug, never "condition not met".
   * Error messages carry the correct spelling because their primary reader is
   * the AI author fixing the flow on the next validate pass.
   *
   * Returns `slots` (approver id + optional per_group sub-key) and `raw` (the
   * expression's own values, pre-expansion) for the `__resolvedFrom` audit.
   */
  private async resolveExpressionApprovers(
    a: any,
    liveRecord: any,
    organizationId: string | null | undefined,
    now: number,
    substitutions?: OooSubstitution[],
    exprCtx?: ApproverExpressionContext,
    onDirectoryFailure: 'refuse' | 'literal' = 'refuse',
  ): Promise<{ slots: Array<{ id: string; subGroup?: string }>; raw: string[] }> {
    const source = String(a.value ?? '').trim();
    if (!source) {
      throw new Error('VALIDATION_FAILED: expression approver has an empty expression');
    }

    // Closed-root pre-check. The runtime env resolves ANY unknown root as dyn →
    // null, so `record.x` / a bare field would silently yield an empty slate;
    // reject it here with the correct spelling instead.
    const parsed = collectCelRootIdentifiers(source);
    if (!parsed.ok) {
      throw new Error(`VALIDATION_FAILED: expression approver does not parse: ${parsed.error} — source: \`${source}\``);
    }
    const illegal = parsed.roots.filter(r => !APPROVER_EXPRESSION_ROOTS.has(r));
    if (illegal.length) {
      const hint = illegal.includes('record') || illegal.includes('previous')
        ? `\`record\`/\`previous\` are not bound here — write \`current.<field>\` for the record's live state `
          + `at node entry, or \`trigger.<field>\` for the submit-time snapshot (\`vars.previous\` carries the pre-update row)`
        : `did you mean \`current.<field>\` (live record), \`trigger.<field>\` (submit snapshot), or \`vars.<name>\` (flow variable)?`;
      throw new Error(
        `VALIDATION_FAILED: expression approver references \`${illegal.join('`, `')}\` — `
        + `only \`current.*\`, \`trigger.*\` and \`vars.*\` are available; ${hint}. Source: \`${source}\``,
      );
    }

    const result = ExpressionEngine.evaluate(
      { dialect: 'cel', source },
      { extra: { current: liveRecord ?? {}, trigger: exprCtx?.trigger ?? {}, vars: exprCtx?.vars ?? {} } },
    );
    if (!result.ok) {
      throw new Error(
        `EXPRESSION_FAILED: expression approver failed to evaluate (${result.error.kind}): `
        + `${result.error.message} — source: \`${source}\``,
      );
    }

    // Normalize to a string list: a user-id/CSV string, an array of ids, or
    // null/empty (an EMPTY slate — legal, handled by onEmptyApprovers). Any
    // other shape is a config bug, rejected loudly.
    const value = result.value as unknown;
    let raw: string[];
    if (value == null || value === '') {
      raw = [];
    } else if (typeof value === 'string') {
      raw = csvSplit(value);
    } else if (Array.isArray(value)) {
      const bad = value.find(v => v != null && typeof v !== 'string' && typeof v !== 'number');
      if (bad !== undefined) {
        throw new Error(
          `EXPRESSION_FAILED: expression approver must yield ids (string / CSV / string array), `
          + `got an array containing ${typeof bad} — source: \`${source}\``,
        );
      }
      raw = value.map(v => String(v ?? '').trim()).filter(Boolean);
    } else {
      throw new Error(
        `EXPRESSION_FAILED: expression approver must yield ids (string / CSV / string array), `
        + `got ${typeof value} — source: \`${source}\``,
      );
    }

    // `resolveAs` expansion. `user` (default): each value IS a person —
    // individually routed, so OOO delegation applies (#1322). Graph kinds
    // re-expand each value through the same lookups the static types use; a
    // group still has its other members, so like the static graph types they
    // are NOT OOO-substituted, and with per_group each intermediate value
    // forms its own sub-group (one sign-off per returned department). A value
    // whose expansion is empty keeps a `<kind>:<value>` literal slot — same
    // unstaffed-target behaviour (and #3424 admin rescue) as the static types.
    const resolveAs = String(a.resolveAs ?? 'user');
    if (resolveAs === 'user') {
      // #27879: each value takes the `field` treatment (#27752) — the slot is
      // the id only when an account carries it. One that resolves to no one
      // warns and adds no slot, so a slate it leaves empty reaches the node's
      // onEmptyApprovers; a failed read keeps the slot.
      const slots: Array<{ id: string }> = [];
      for (const id of raw) {
        const routed = await this.applyOooDelegation(id, now, organizationId, substitutions);
        if (routed.length === 1 && routed[0] === id && !id.includes(':') && await this.namesNoAccount(id)) {
          this.logger?.warn?.(
            `[approvals] approver 'expression' id '${id}' expanded to nobody — the slot names no one, so no `
            + `one is asked through it. Staff it or re-point the expression; a slate left naming no one is decided `
            + `by the node's onEmptyApprovers.`,
            { type: 'expression', value: source, id, organizationId: organizationId ?? null },
          );
          continue;
        }
        for (const r of routed) slots.push({ id: r });
      }
      return { slots, raw };
    }
    // [ADR-0105 D9] An expression that re-expands into a graph kind consults the
    // same org-scoped directories the static types do, so it honours the same
    // targeting. Resolved once for the whole slate, before the per-value loop —
    // the declaration is a property of the spec, not of what the CEL returned.
    const directoryOrg = await this.directoryOrgFor(a, organizationId);
    const crossOrg = directoryOrg !== organizationId;
    const slots: Array<{ id: string; subGroup: string }> = [];
    for (const key of raw) {
      let users: string[] = [];
      try {
        if (resolveAs === 'department') users = await this.expandBusinessUnitUsers(key, directoryOrg);
        else if (resolveAs === 'position') users = await this.expandPositionUsers(key, directoryOrg);
        // #10230: `directoryOrg` and NOT the request org, the opposite of the
        // static `team` branch — and deliberately so. `expression` IS org-scoped
        // (APPROVER_ORG_SCOPED), so a declaration here resolves to a legitimately
        // retargeted sibling organization and the team must belong to the
        // directory actually being consulted. `filterApproversWhoCanRead` below
        // then applies the D2 read screen to what comes back, exactly as it
        // already does for the other `resolveAs` kinds.
        else if (resolveAs === 'team') users = await this.expandTeamUsers(key, directoryOrg);
        else {
          throw new Error(
            `VALIDATION_FAILED: expression approver has unknown resolveAs '${resolveAs}' — `
            + `use 'user', 'department', 'position', or 'team'`,
          );
        }
      } catch (err: any) {
        if (String(err?.message ?? '').startsWith('VALIDATION_FAILED')) throw err;
        // [ADR-0142 D6 as amended; ruling record 6599731698, letter B] A
        // `team` or `position` value is read through the same expanders as the
        // static types, and refuses the node the same way.
        if (onDirectoryFailure === 'refuse' && DIRECTORY_REFUSING_APPROVER_TYPES.has(resolveAs)) {
          throw new ApproverDirectoryUnreadableError({
            type: resolveAs, value: key, organizationId: directoryOrg,
            failedRead: err instanceof Error ? err.message : String(err), expression: source, cause: err,
          });
        }
        // [#29606] The literal slot below is the same fallback the static graph
        // types take, and it says why exactly as they do: a failed read is not
        // an unstaffed value, so an operator is pointed at the read rather than
        // at staffing it.
        this.warnExpansionFailed(resolveAs, key, organizationId, err instanceof Error ? err.message : String(err), source);
        users = [];
      }
      if (crossOrg && users.length) {
        try {
          users = await filterApproversWhoCanRead(this.orgScopeDeps, users, organizationId, {
            approverType: resolveAs, value: key, directoryOrgId: directoryOrg,
          });
        } catch (err) {
          // [#29604] The read filter is a read behind a `team` or `position`
          // value as much as the expansion is: it refuses the node the same
          // way, naming the filter's read as the static resolver's `bounded`
          // does. Every other case fails as it always did.
          if (onDirectoryFailure === 'refuse' && DIRECTORY_REFUSING_APPROVER_TYPES.has(resolveAs)) {
            throw new ApproverDirectoryUnreadableError({
              type: resolveAs, value: key, organizationId: directoryOrg,
              failedRead: crossOrgFilterReadFailure(directoryOrg, organizationId, err), expression: source, cause: err,
            });
          }
          throw err;
        }
      }
      if (!users.length) {
        slots.push({ id: `${resolveAs}:${key}`, subGroup: key });
        continue;
      }
      for (const u of users) slots.push({ id: u, subGroup: key });
    }
    return { slots, raw };
  }

  /**
   * Flat team — `sys_team` is better-auth's collaboration grouping (no hierarchy).
   *
   * Takes an organization for the reason every sibling expansion does
   * ({@link expandBusinessUnitUsers}, {@link expandPositionUsers},
   * {@link expandMembershipTierUsers}): an approver expansion answers "who, in
   * THIS organization". Before #10230 this one did not ask, and it was the last
   * expansion that did not — a `team` approver naming ANOTHER organization's
   * team routed that organization's people an approval over a record they are
   * not a tenant of.
   *
   * TWO screens run here, and they assert different things (#10230, #10547):
   *
   *   1. the TEAM must not provably belong to another organization
   *      ({@link teamIsProvablyOutsideOrg}) — `sys_team` carries
   *      `organization_id` outright
   *      (`packages/platform-objects/src/identity/sys-team.object.ts`), so a
   *      team id transitively names exactly one organization and ONE row
   *      answers the question;
   *   2. each expanded MEMBER must not provably hold membership only in other
   *      organizations ({@link dropMembersProvablyOutsideOrg}) —
   *      `sys_team_member` carries `team_id` and `user_id` and NO tenancy
   *      column at all, so passing (1) says nothing whatever about the people
   *      it lists.
   *
   * #10230 landed (1) alone and deferred (2) on purpose. What closed the
   * deferral is that (1) does not imply (2) even a little: a member removed
   * from the organization but left on the team, a team re-parented across
   * organizations (`/organization/update-team` accepts `organizationId` in its
   * partial body), or a `sys_team_member` row written by a seed rather than
   * through better-auth all produce a team that passes (1) carrying a user who
   * is provably a tenant of somewhere else. Measured on this tree, not read off
   * the schema — the probe is quoted in `team-member-org-screen.test.ts`.
   *
   * (2) is the SAME assertion as {@link managerIsProvablyOutsideOrg}, one hop
   * further out, and it is asserted the same way: `sys_user` carries no tenancy
   * fact, so `sys_member` rows are the only evidence that a person is placed
   * anywhere. Like that screen, this one grants no reads and applies no read
   * screen to any approver type that lacks one today, so it decides nothing
   * #7497 (does approver routing imply record read visibility?) asks.
   */
  private async expandTeamUsers(teamId: string, organizationId?: string | null): Promise<string[]> {
    if (!teamId) return [];
    if (await this.teamIsProvablyOutsideOrg(teamId, organizationId)) return [];
    // [#29503] Every member, read to completion — or a refusal that
    // {@link resolveApproverSpec}'s directory catch reports as a failed read,
    // never "expanded to nobody". A stack with no `sys_team_member` has none.
    const users = await this.readHoldersToCompletion(
      'sys_team_member', { team_id: teamId }, `the members of team '${teamId}'`,
    );
    // #10547: the TEAM proved its tenancy above; its members have not proved
    // theirs, and `sys_team_member` holds no fact that could. One read.
    return await this.dropMembersProvablyOutsideOrg(teamId, users, organizationId);
  }

  /**
   * Is `teamId` PROVABLY a team of a DIFFERENT organization? (#10230)
   *
   * "Provably" carries the same posture the sibling screen states at length in
   * {@link managerIsProvablyOutsideOrg}, for the same reasons:
   *
   *   - the team row carries an `organization_id` and it is not the request's
   *       ⇒ the tenancy fact is present and NEGATIVE ⇒ screen it out;
   *   - the row carries no `organization_id`, does not exist, or the read failed
   *       ⇒ the tenancy fact is ABSENT ⇒ leave routing exactly as it was.
   *
   * The `organization_id = null` limb is not timidity — it is the reading
   * {@link businessUnitOrgScope} held for the identical shape until ADR-0131
   * D8 retired its NULL arm: null on a platform object meant "owned by no organization", which is
   * what a seed writes because a seed cannot know the organization id the
   * runtime mints at boot. Treating null as "not mine" would delete every
   * seeded team approver at once — a larger behaviour change than the hole
   * being closed. Measured, and not hypothetically: this package's own
   * `team_ok` expansion fixture is exactly such a stack (it has
   * `sys_team_member` rows, a request carrying an organization, and no
   * `sys_team` row at all).
   *
   * Screening the TEAM before reading its members is also what keeps the cost
   * at one row: a team that fails the screen never fans out.
   */
  private async teamIsProvablyOutsideOrg(
    teamId: string,
    organizationId?: string | null,
  ): Promise<boolean> {
    const requestOrg = organizationId ? String(organizationId) : '';
    // No organization on the request ⇒ nothing to screen against, and no read.
    // The ordinary single-organization / embedded stack costs nothing here.
    if (!requestOrg) return false;
    let row: any;
    try {
      row = await this.readTeamRow(teamId);
    } catch { return false; } // team unreadable — see the fail-open note above
    const teamOrg = teamOrganizationOf(row);
    if (!teamOrg) return false;                  // no tenancy fact on this team
    if (teamOrg === requestOrg) return false;    // it is this org's team — route as before
    this.logger?.warn?.(
      `[approvals] team '${teamId}' was dropped from the approver slate — `
      + `'sys_team.organization_id' is '${teamOrg}', not the request's organization `
      + `'${requestOrg}', so routing this approval to its members would put approval `
      + `authority over the record outside its tenant. Point the approver at a team in `
      + `this organization, or route this step with an approver type that names someone in it.`,
      { teamId, teamOrganizationId: teamOrg, requestOrganizationId: requestOrg },
    );
    return true;
  }

  /**
   * The `sys_team` row `teamId` names, or `null` when none does. The one read
   * behind {@link teamIsProvablyOutsideOrg} and the check a `team` decision
   * output's value passes (#28658). A failed read throws: each caller decides
   * what an unreadable directory means.
   */
  private async readTeamRow(teamId: string): Promise<any | null> {
    // No `as any` on this options bag — #4918's ratchet grandfathers this
    // file for its EXISTING erasures only, and a NEW one must carry the
    // declared type. `ApprovalEngine.find` already accepts it as written.
    const rows = await this.engine.find('sys_team', {
      where: { id: teamId },
      fields: ['id', 'organization_id'],
      limit: 1,
      context: SYSTEM_CTX,
    });
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  /**
   * Drop the expanded team members who are PROVABLY tenants of other
   * organizations and not of `organizationId`. (#10547)
   *
   * Returns the survivors, in the order they were expanded.
   *
   * Posture — identical to {@link managerIsProvablyOutsideOrg} and
   * {@link teamIsProvablyOutsideOrg}, deliberately, because it is the same
   * assertion about the same table:
   *
   *   - membership rows exist for this user, none in `organizationId`
   *       ⇒ the tenancy fact is present and NEGATIVE ⇒ drop him;
   *   - no membership rows at all for him, the read failed, or the request
   *     carries no organization
   *       ⇒ the tenancy fact is ABSENT ⇒ leave routing exactly as it was.
   *
   * The absent limb is load-bearing rather than timid, and #3807 is the recorded
   * cost of getting it wrong: a stack that stamps an organization on requests
   * but never materializes `sys_member` rows would otherwise lose EVERY team
   * approver at once. This package's own `team_ok` expansion fixture and
   * #10230's T2/T3 fixtures are exactly such stacks — they carry team rows and
   * a request organization and no `sys_member` table at all — so the absent
   * limb is exercised by neighbours on every run of this suite.
   *
   * ONE read for the whole slate, never one per person: the expansion is capped
   * at 10000 members and a per-user query would turn a single team approver
   * into 10000 round trips.
   *
   * ⚠️ A TRUNCATED read fails open, and that is the subtle half. This read is
   * the only evidence that a member IS a tenant here, so a result cut off at
   * the limit could be missing the very row that keeps a legitimate approver on
   * the slate — screening him out on missing evidence, which inverts the
   * posture into fail-CLOSED precisely where it must not. When the read comes
   * back at the cap it is treated as no evidence at all.
   */
  private async dropMembersProvablyOutsideOrg(
    teamId: string,
    userIds: string[],
    organizationId?: string | null,
  ): Promise<string[]> {
    const requestOrg = organizationId ? String(organizationId) : '';
    // No organization on the request ⇒ nothing to screen against, and no read.
    // The ordinary single-organization / embedded stack costs nothing here.
    if (!requestOrg || !userIds.length) return userIds;
    let rows: any[] = [];
    try {
      // No `as any` on this options bag — #4918's ratchet grandfathers this
      // file for its EXISTING erasures only, and a NEW one must carry the
      // declared type. `ApprovalEngine.find` already accepts it as written.
      rows = await this.engine.find('sys_member', {
        where: { user_id: { $in: userIds } },
        fields: ['user_id', 'organization_id'],
        limit: MEMBER_SCREEN_READ_LIMIT,
        context: SYSTEM_CTX,
      });
    } catch { return userIds; } // membership unreadable — see the fail-open note
    if ((rows?.length ?? 0) >= MEMBER_SCREEN_READ_LIMIT) {
      // Possibly truncated ⇒ the evidence is incomplete ⇒ no evidence.
      this.logger?.warn?.(
        `[approvals] the membership screen for team '${teamId}' read `
        + `${rows.length} 'sys_member' rows, at or above its ${MEMBER_SCREEN_READ_LIMIT}-row `
        + `cap, so the result may be truncated. Routing is left unchanged rather than risk `
        + `dropping a member whose proof of membership fell outside the read.`,
        { teamId, requestOrganizationId: requestOrg, rowsRead: rows.length },
      );
      return userIds;
    }
    const orgsByUser = new Map<string, string[]>();
    for (const r of rows ?? []) {
      const uid = String((r as any)?.user_id ?? '');
      const org = String((r as any)?.organization_id ?? '');
      if (!uid || !org) continue;
      const seen = orgsByUser.get(uid);
      if (seen) seen.push(org); else orgsByUser.set(uid, [org]);
    }
    const kept: string[] = [];
    const dropped: Array<{ userId: string; organizationIds: string[] }> = [];
    for (const uid of userIds) {
      const orgs = orgsByUser.get(uid);
      if (!orgs?.length) { kept.push(uid); continue; }        // no tenancy fact recorded
      if (orgs.includes(requestOrg)) { kept.push(uid); continue; } // a member here
      dropped.push({ userId: uid, organizationIds: orgs });
    }
    if (dropped.length) {
      this.logger?.warn?.(
        `[approvals] ${dropped.length} member(s) of team '${teamId}' were dropped from `
        + `the approver slate — ${dropped.map(d => `'${d.userId}'`).join(', ')} hold membership `
        + `in other organization(s), none of them the request's organization '${requestOrg}', so `
        + `routing this approval to them would put approval authority over the record outside its `
        + `tenant. The TEAM itself belongs to this organization; its 'sys_team_member' rows carry `
        + `no organization of their own. Remove them from the team, grant them a membership in `
        + `this organization, or route this step with an approver type that names someone in it.`,
        {
          teamId,
          requestOrganizationId: requestOrg,
          droppedUserIds: dropped.map(d => d.userId),
          droppedMemberOrganizationIds: dropped.map(d => d.organizationIds),
        },
      );
    }
    return kept;
  }

  /**
   * Tenant scope for a `sys_business_unit` read: the request's organization,
   * a STRICT equality.
   *
   * [ADR-0131 D1/D8] This was "this org ∪ env-wide" (#3807): an `$or` with an
   * `organization_id = null` arm, because an app's org tree was seeded before
   * the runtime minted the organization id, so every seeded unit carried no
   * organization and a strict equality resolved every department approver to
   * nobody. The organization-ownership ceremony attributes `sys_business_unit`
   * before a deployment is certified (D10), and from then on a write with no
   * organization is stamped with the derivable one or refused (D9) — a fresh
   * install's seed included. No layer keeps a NULL arm (D8), so the unit
   * screen is the same equality as the member screen below.
   *
   * No `organizationId` (a request with no directory organization) keeps the
   * unfiltered read: there is no organization to screen by.
   */
  private businessUnitOrgScope(
    filter: Record<string, unknown>,
    organizationId?: string | null,
  ): Record<string, unknown> {
    if (!organizationId) return filter;
    return { ...filter, organization_id: organizationId };
  }

  /**
   * Tenant scope for the `sys_business_unit_member` read — a STRICT equality
   * (#14946).
   *
   * The two screens answer different questions, and both are strict now. The
   * UNIT is the anchor the approver NAMES ({@link businessUnitOrgScope}, which
   * admitted a NULL organization until ADR-0131 retired that arm). The MEMBER
   * rows are the SET BEING ROUTED TO — enumerated by the platform, never named
   * by anyone — and a seeded unit id exists identically in every tenant. Before this screen the
   * member read carried no organization predicate at all, under
   * {@link SYSTEM_CTX} which carries no tenant either, so tenant A's request
   * resolved the shared unit and then collected EVERY tenant's membership rows
   * hanging off it: approval authority over A's record, routed to B's users.
   *
   * Why the null arm is NOT copied here — measured on this tree:
   *   - `sys_business_unit_member` declares no `organization_id`; the column
   *     is injected (`applySystemFields`) and the tenancy census lists it in;
   *   - REST / session writes fill it (`SqlDriver.injectTenantOnInsert`);
   *   - seed replay and elevated system-context inserts fill it too since
   *     ADR-0131: the seed loader stamps every seed row with the resolved
   *     organization (C1), and an organization-less system insert on any
   *     object with a tenant column takes the derived organization or is
   *     refused (D9, `Engine.resolveSystemInsertOrganization`) — judged by
   *     the schema, with no per-table exemption left (D13);
   *   - so a NULL on a member row is residue written before 18.0 (which the
   *     ownership ceremony attributes) or a lean composition that registers
   *     no organization object at all.
   * Either way a NULL means UNKNOWN tenancy, not "platform-global", and
   * unknown tenancy is not a member of this organization. This is the
   * ruling `plugin-sharing`'s `memberScope` already applies to the same rows
   * (#14547 / #14949), and the posture this file already takes for
   * `sys_team_member` and `sys_user_position`.
   *
   * The cost is declared, not hidden: an organization whose MEMBERSHIP rows
   * still carry no organization expands to nobody even on a unit it can
   * see. That is not silent — the graph-type fallback in `expandApprover`
   * warns `expanded to nobody` (#3807) and `onEmptyApprovers` governs the
   * request as for any unstaffed target — and the repair is to stamp the
   * membership rows, never to widen this screen. ⛔ Keep the two screens two
   * methods: they guard different reads, and a change to one must not
   * silently move the other.
   */
  private businessUnitMemberScope(
    filter: Record<string, unknown>,
    organizationId?: string | null,
  ): Record<string, unknown> {
    if (!organizationId) return filter;
    return { ...filter, organization_id: organizationId };
  }

  /**
   * Recursive department — walks `sys_business_unit.parent_business_unit_id`.
   *
   * Two tenant screens, both strict: the UNIT rows (seed check and descent)
   * go through {@link businessUnitOrgScope}; the MEMBER read goes through
   * {@link businessUnitMemberScope}. `organizationId` is the DIRECTORY
   * organization the approver resolves in (ADR-0105 D9), for both.
   */
  private async expandBusinessUnitUsers(businessUnitId: string, organizationId?: string | null): Promise<string[]> {
    if (!businessUnitId) return [];
    const inOrg = organizationId ? ` in organization '${organizationId}'` : '';
    // Seed sanity check: skip if dept doesn't exist or is inactive within tenant.
    // [#29655] A failed seed read refuses — the slot then says the read failed
    // rather than "expanded to nobody". A stack with no `sys_business_unit`
    // has no departments.
    let live: boolean;
    try {
      live = await this.businessUnitIsLive(businessUnitId, organizationId);
    } catch (err) {
      if (isObjectAbsentError(err, 'sys_business_unit')) return [];
      throw holderReadRefusal(`business unit '${businessUnitId}'${inOrg}`, err);
    }
    if (!live) return [];

    const seen = new Set<string>([businessUnitId]);
    const queue: string[] = [businessUnitId];
    while (queue.length) {
      const parent = queue.shift()!;
      // [#29655] Every active child unit, read to completion — or a refusal.
      // It read once at a 1,000-row bound and answered `[]` on any failure:
      // a child past the bound, or every child of a parent whose read failed,
      // left the slate with its members and no signal.
      const kids = await this.readRowsToCompletion(
        'sys_business_unit',
        this.businessUnitOrgScope({ parent_business_unit_id: parent, active: { $ne: false } }, organizationId),
        [],
        `the child units of business unit '${parent}'${inOrg}`,
        CHILD_UNIT_PAGE_ROWS,
      );
      for (const k of kids ?? []) {
        const kid = String(k?.id ?? '');
        if (kid && !seen.has(kid)) { seen.add(kid); queue.push(kid); }
      }
    }
    // [#29606] Every member of the subtree, read to completion — or a refusal
    // that {@link resolveApproverSpec}'s directory catch reports as a failed
    // read, never "expanded to nobody". It read once at a 10,000-row bound and
    // answered `[]` on any failure: past the bound the slate silently lost the
    // rest, and a failed read logged as an unstaffed unit. A stack with no
    // `sys_business_unit_member` has no members.
    return this.readHoldersToCompletion(
      'sys_business_unit_member',
      // #14946: tenant-screened — {@link businessUnitMemberScope} is STRICT
      // on purpose and is not {@link businessUnitOrgScope}. The units above
      // proved their tenancy; these rows have not, and the
      // shared seeded unit id is exactly where other tenants' rows sit.
      this.businessUnitMemberScope({ business_unit_id: { $in: Array.from(seen) } }, organizationId),
      `the members of business unit '${businessUnitId}' and its descendant units${inOrg}`,
    );
  }

  /**
   * Does `businessUnitId` name an active department of `organizationId`'s
   * directory? The seed check of {@link expandBusinessUnitUsers}, and the
   * check a `department` decision output's value passes (#28658). A failed
   * read throws: each caller decides what an unreadable directory means.
   */
  private async businessUnitIsLive(businessUnitId: string, organizationId?: string | null): Promise<boolean> {
    const seed = await this.engine.find('sys_business_unit', {
      where: this.businessUnitOrgScope({ id: businessUnitId }, organizationId),
      fields: ['id', 'active'],
      limit: 1,
      context: SYSTEM_CTX,
    });
    const seedRow: any = Array.isArray(seed) ? seed[0] : null;
    return !!seedRow && seedRow.active !== false;
  }

  /**
   * [ADR-0142 D6] The live `ownership-queue` service, or `undefined` when none
   * is registered (or the registered one has no `expandMembers`).
   */
  private queueSource(): ApproverQueueSource | undefined {
    try {
      const svc = this.ownershipQueues?.();
      return svc && typeof svc.expandMembers === 'function' ? svc : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * [ADR-0142 D6] A `queue` approver's slate: the members of the queue named
   * `queueName` in `organizationId`, through the queue service's one expander
   * on the ADDRESSING purpose (D2 — the approver slate routes work, so the
   * holders of a switched-off position are kept; dropping them would be
   * fail-open). The service resolves the name registry-first, then the
   * organization's own `sys_queue` row, and answers `[]` for a name that
   * resolves nowhere. With no service registered there is nothing to expand.
   *
   * [#29604] `onFailedRead: 'refuse'` (D2 as amended): a failed read behind the
   * queue rejects instead of answering "nobody", and {@link resolveApproverSpec}'s
   * catch turns that rejection into the node's {@link ApproverDirectoryUnreadableError},
   * so the slate is never opened without the people who could not be read. An
   * axis of its own beside `purpose`.
   *
   * [ADR-0150 D3] `callerPackageId` is the package the step is declared in
   * ({@link flowPackageOf}): the name resolves from it — its own queue, else
   * the one holder in its declared dependencies — through the queue service,
   * the one resolver. A name it cannot pick rejects under `'refuse'` with the
   * refusal naming every candidate, which the node answers as it answers a
   * failed read: the slate is never opened on a guess. No package: the
   * environment-wide read, as before.
   */
  private async expandQueueUsers(queueName: string, organizationId?: string | null, callerPackageId?: string | null): Promise<string[]> {
    if (!queueName) return [];
    const queues = this.queueSource();
    if (!queues) return [];
    return queues.expandMembers(queueName, organizationId ?? null, {
      purpose: 'addressing', onFailedRead: 'refuse', ...(callerPackageId ? { callerPackageId } : {}),
    });
  }

  /**
   * Why an approval step may NOT name the platform administrators, or
   * `undefined` when it may (or names no `platform_admin` approver at all, in
   * `approvers` or `fallbackApprovers`).
   *
   * It may only in the running body of a flow a package ships, when that
   * package came from the deployment's own code: `callerPackageId` is the
   * armed body's package ({@link flowPackageOf}, the engine's
   * `armedFlowPackage`), and the registry row the registering door wrote for
   * it says `source: 'code'`. A residual owner, which has no row, counts only
   * when the door that registered it recorded it as `code`
   * (`residualOwnerSource`). The same origin reading the automation service's
   * installed-package ref refusal takes (`nonHostDeclaringPackageOf`).
   *
   * Everything else is refused, fail closed: a flow authored in this
   * environment, an environment override of a packaged flow (the engine names
   * no package for the body it arms), a package installed from the
   * marketplace or created here, and an origin nobody records. ⛔ Never asked
   * of `packagedFlowOwner`: it names who ships the flow's NAME, so an override
   * of a host flow would pass.
   */
  /** Does the step's `approvers` or `fallbackApprovers` name the platform administrators? */
  private namesPlatformAdminApprover(
    config: { approvers?: unknown; fallbackApprovers?: unknown } | null | undefined,
  ): boolean {
    const names = (list: unknown): boolean => Array.isArray(list)
      && list.some((a) => canonicalApproverType(String((a as { type?: unknown } | null)?.type ?? '')) === 'platform_admin');
    return names(config?.approvers) || names(config?.fallbackApprovers);
  }

  /**
   * Is the step being opened a node of the body armed under the flow's key,
   * the body {@link flowPackageOf} answers the origin of? The executor hands
   * the node object it runs; the armed body is read under the same key the
   * origin is read under (the run's slot, else the bare name), so the origin
   * answered is the origin of the body whose step is being opened, in every
   * run state. `false` when no node was handed, the engine cannot name the
   * armed body, or the read fails: fail closed.
   */
  private async stepRunsInArmedBody(
    node: unknown,
    flowSlot: { packageId: string | null; key: string } | undefined,
    flowName: string | undefined,
  ): Promise<boolean> {
    if (!node || typeof node !== 'object' || !flowName) return false;
    const automation = this.automation;
    let body: unknown = null;
    try {
      if (flowSlot && typeof automation?.getFlowSlot === 'function') body = automation.getFlowSlot(flowSlot.packageId, flowName);
      else if (typeof automation?.getFlow === 'function') body = await automation.getFlow(flowName);
    } catch {
      return false;
    }
    return bodyHoldsNode(body, node);
  }

  private platformAdminApproverRefusal(
    config: { approvers?: unknown; fallbackApprovers?: unknown } | null | undefined,
    callerPackageId: string | null,
  ): string | undefined {
    if (!this.namesPlatformAdminApprover(config)) return undefined;
    if (!callerPackageId) {
      return 'the body that runs is no package\'s own: a flow authored in this environment, an environment '
        + 'override of a packaged flow, or a body whose package the engine cannot name.';
    }
    let row: { source?: unknown } | undefined;
    try {
      row = this.engine.registry?.getPackage?.(callerPackageId);
    } catch {
      return `the origin of package '${callerPackageId}' could not be read.`;
    }
    if (row !== undefined) {
      if (row.source === 'code') return undefined;
      const source = String(row.source);
      const origin = source === 'marketplace'
        ? 'was installed from the marketplace'
        : source === 'authored' ? 'was created in this environment' : 'records no deployment origin';
      return `the body that runs is package '${callerPackageId}''s, which ${origin} (source '${source}').`;
    }
    let residual: 'code' | 'marketplace' | undefined;
    try {
      residual = this.engine.residualOwnerSource?.(callerPackageId);
    } catch {
      residual = undefined;
    }
    if (residual === 'code') return undefined;
    return residual === 'marketplace'
      ? `the body that runs is package '${callerPackageId}''s, which was installed from the marketplace.`
      : `the body that runs is package '${callerPackageId}''s, which no registration in this runtime records as `
        + 'the deployment\'s own.';
  }

  /**
   * [ADR-0150 D3] The package the approval step of flow `flowName` is
   * written in: the package of the body the engine runs for the flow, as the
   * engine answers it (`armedFlowPackage`, the reader its own subflow
   * addressing takes the caller's package from) — the shipping package for
   * its own body, and `null` for an environment-authored override of it, a
   * flow authored in this deployment, a request with no flow, and an engine
   * that cannot say. ⛔ Not `packagedFlowOwner`: it names the package that
   * ships the NAME, whichever body is armed under it. [#31696] Asked by the
   * key the request's flow is filed under ({@link requestFlowSlot}), the
   * name itself while it is its one slot's key.
   */
  private flowPackageOf(flowKey: string | null | undefined): string | null {
    if (!flowKey || typeof this.automation?.armedFlowPackage !== 'function') return null;
    const owner = this.automation.armedFlowPackage(flowKey);
    return typeof owner === 'string' && owner !== '' ? owner : null;
  }

  /**
   * [ADR-0150 D4, D8 row R7, #31696] The engine slot of a request's flow
   * `name`: by the package stamped when the request opened
   * (`process_package`), else by its run's key (`runKey`, or read from
   * `runId`: its suspension, else its record), the run doors' lookup: the
   * one slot filed under that key. `undefined` when the engine cannot say,
   * or nothing names exactly one slot: the bare name is all a reader has,
   * and the bare read refuses a name two packages hold, naming every holder.
   * ⛔ Never a pick between holders.
   *
   * [ADR-0150 D8 row R7, #32647] A request stamped with a package belongs to
   * that package's flow and to no other: when the stamped package holds no
   * slot of `name` (it was uninstalled, or stopped shipping the flow), the
   * answer is {@link WithdrawnRequestFlow}, naming the slots that DO hold the
   * name — never the run's key and never the bare name, both of which would
   * read another package's flow (the run's key is the bare name again once a
   * second package holds it alone).
   */
  private async requestFlowSlot(
    name: string,
    request: { packageId?: unknown; runId?: unknown; runKey?: string },
  ): Promise<{ packageId: string | null; key: string } | WithdrawnRequestFlow | undefined> {
    const automation = this.automation;
    if (typeof automation?.getFlowSlots !== 'function' || typeof automation.flowSlotKey !== 'function') return undefined;
    const slots = automation.getFlowSlots(name)
      .map(({ packageId }) => ({ packageId, key: automation.flowSlotKey!(packageId, name) ?? '' }));
    const own = slots.find((slot) => slot.packageId !== null && slot.packageId === request.packageId);
    if (own) return own;
    if (typeof request.packageId === 'string' && request.packageId !== '') {
      return { withdrawnPackageId: request.packageId, holders: slots.map((slot) => slot.packageId) };
    }
    let key = request.runKey;
    if (key === undefined && typeof request.runId === 'string' && request.runId !== '') {
      try {
        key = (await automation.suspensionOf?.(request.runId))?.flowName ?? (await automation.getRun?.(request.runId))?.flowName;
      } catch { /* unread: the bare name decides */ }
    }
    const filed = slots.filter((slot) => slot.key === key);
    return filed.length === 1 ? filed[0] : undefined;
  }

  /**
   * [ADR-0150 D4, D8 row R7, #31696] The flow body the request `raw` belongs
   * to: its own slot's ({@link requestFlowSlot}), else the bare read of
   * `name`, which answers a one-holder name as before and refuses a name two
   * packages hold, naming every holder. The caller has checked `getFlow`.
   *
   * [ADR-0150 D8 row R7, #32647] A request whose stamped package holds no
   * slot of `name` ({@link WithdrawnRequestFlow}): `null` while no slot holds
   * the name either, the answer the bare read gives a deleted flow; else
   * refused, `409 RESOURCE_CONFLICT` naming every holder, and nothing read.
   */
  private async requestFlow(raw: any, name: string): Promise<any | null> {
    const slot = await this.requestFlowSlot(name, { packageId: raw?.process_package, runId: raw?.flow_run_id });
    if (isWithdrawnRequestFlow(slot)) {
      if (slot.holders.length === 0) return null;
      throw new PackageScopedNameRefusedError(withdrawnRequestFlowRefusal(name, slot));
    }
    if (slot && typeof this.automation?.getFlowSlot === 'function') return this.automation.getFlowSlot(slot.packageId, name);
    return this.automation!.getFlow!(name);
  }

  /**
   * [#31696] The key the request `raw`'s flow is filed under ({@link requestFlowSlot}), else its name; `null` for none.
   * [#32647] `null` too for a request whose stamped package holds no slot of
   * the name ({@link WithdrawnRequestFlow}): its flow is gone, and the key
   * another package's slot is filed under is not its key.
   */
  private async requestFlowKey(raw: any): Promise<string | null> {
    const name = typeof raw?.process_name === 'string' && raw.process_name.startsWith('flow:') ? raw.process_name.slice('flow:'.length) : '';
    if (!name) return null;
    const slot = await this.requestFlowSlot(name, { packageId: raw.process_package, runId: raw.flow_run_id });
    if (isWithdrawnRequestFlow(slot)) return null;
    return slot?.key ?? name;
  }

  /**
   * Position holders (ADR-0090 D3): `sys_user_position` is the platform-owned
   * assignment table, keyed by the position's machine name (ADR-0057 D4),
   * unioned with the better-auth membership string (`sys_member.role`) as a
   * transition source.
   *
   * ⚠️ This is a ROUTING read (approver slates and escalation targets), and it
   * is deliberately NOT the same read as `PositionGraphService` in
   * `plugin-sharing`, whatever the shared method name suggests. Both answer
   * "who holds position P"; this one reads the directory RAW — neither the
   * ADR-0091 D2 validity window nor the `sys_position.active` catalogue flag is
   * applied. Maintainer ruling, 2026-08-15 (commit 04d03c3a0, inheriting #8613), verbatim:
   *
   * > Access-conferring paths filter deactivated positions; addressing paths
   * > do not.
   *
   * Routing is an addressing path, so dropping a holder here is fail-OPEN, not
   * fail-closed: an expansion that comes back empty does not narrow the slate,
   * it falls through to the literal `position:` slot no user can ever act on —
   * the permanently stuck request of #3807 / #3424. A step routing to nobody is
   * worse than one routing to a lapsed holder, so the lapsed holder stays.
   *
   * Where the two implementations actually stand, per source. Both limbs are
   * listed because a statement about one of them is not a statement about this
   * method:
   *
   *  1. `sys_user_position` — sharing projects `valid_from` / `valid_until` and
   *     drops rows on `isGrantActive` inside its own helper; we project
   *     `user_id` alone, so an assignment that expired last month still routes.
   *     This is the one real divergence, and it is the intended one.
   *  2. `sys_member.role` — raw on BOTH sides (`TeamGraphService.expandRoleUsers`
   *     projects `user_id` too). The table carries no window columns at all and
   *     `isGrantActive` reads an absent bound as unbounded, so there is nothing
   *     a filter could do here; membership tier names have no `sys_position`
   *     row either (commit 04d03c3a0's "a name with no row is untouched" fallback), so no
   *     catalogue flag either. This limb cannot be brought into parity by
   *     adding a filter — see {@link expandMembershipTierUsers}.
   *  3. `sys_position.active` — the sharing engine's gate for it lives at the
   *     RULE EVALUATOR's call site (`positionConfersAccess` in
   *     `sharing-rule-service.ts`), not inside `PositionGraphService`; the same
   *     ruling gives it no counterpart on this path.
   *
   * The omission is per-READ, not a missing dependency: `isGrantActive` is
   * imported in this file and IS applied to `sys_approval_delegation` in
   * {@link lookupActiveDelegation}. ⛔ So do not "fix" this by adding the window
   * filter here — that is the option the ruling (commit 04d03c3a0) rejected, on the reasoning above.
   */
  private async expandPositionUsers(positionName: string, organizationId?: string | null): Promise<string[]> {
    if (!positionName) return [];
    const filter: Record<string, unknown> = { position: positionName };
    if (organizationId) filter.organization_id = organizationId;
    // [#29503] Every assignment, read to completion — or a refusal, never the
    // tier limb below alone (a shrunk slate that looks complete). A stack with
    // no `sys_user_position` has no assignment holders; the union source below
    // still applies.
    const users = new Set<string>(await this.readHoldersToCompletion(
      'sys_user_position', filter,
      `the assignments of position '${positionName}'${organizationId ? ` in organization '${organizationId}'` : ''}`,
    ));
    // ADR-0057 D4 transition source: pre-migration stacks still carry the
    // position name in better-auth's `sys_member.role` column, so the same
    // lookup serves a position name here and a membership tier for
    // `org_membership_level` — the column is one, the two concepts are not.
    for (const uid of await this.expandMembershipTierUsers(positionName, organizationId)) users.add(uid);
    return Array.from(users);
  }

  /**
   * [#22824] The organization's administrators: the slate an empty
   * `onEmptyApprovers: 'admin_rescue'` request opens on.
   *
   * "Administrator" has ONE meaning here, the authority the tenant arm of
   * {@link ApprovalService.isOverrideActor} already trusts: a person holding
   * the `TENANT_ADMIN` rung of THIS organization (ADR-0095 D3), which is
   * {@link holdsTenantAdminRung} over the grants `resolveUserAuthzGrants`
   * resolves for them with the organization as the active tenant. That is the
   * resolver every authorization envelope comes from, so a grant window, a
   * deactivated set, an organization-scoped grant of another organization and
   * a position-bound set all answer here exactly as they answer when the
   * person acts. Nothing reads a better-auth membership role as authority: the
   * owner/admin role is only the provisioning source of the grant.
   *
   * ⛔ Platform administrators are not added for being platform
   * administrators: that standing crosses the tenant wall, and a rescue slate
   * is the organization's own. One who also holds this organization's rung
   * (an owner of it, say) is on the slate for that rung.
   *
   * The candidates are the organization's members, `sys_member.organization_id`
   * being this file's answer to "who is in this organization" (see
   * {@link ApprovalService.lookupManager}); each is then asked the rung
   * question. No organization means no tenant administrators: the request
   * keeps the slate that names no one, for the override.
   *
   * A read that fails answers `{ failure }`, never an invented "nobody": the
   * caller then opens the request on the slate that names no one and says the
   * read failed. That is the rescue path's own fallback — killing the run here
   * is the one outcome `admin_rescue` exists to avoid.
   */
  private async organizationAdministrators(
    organizationId: string | null | undefined,
  ): Promise<{ ids: string[] } | { failure: string }> {
    if (!organizationId) return { ids: [] };
    const org = String(organizationId);
    try {
      const rows = await this.engine.find('sys_member', {
        where: { organization_id: org }, fields: ['user_id'],
        limit: ApprovalService.APPROVER_INDEX_CAP, context: SYSTEM_CTX,
      });
      const list: any[] = Array.isArray(rows) ? rows : [];
      if (list.length >= ApprovalService.APPROVER_INDEX_CAP) {
        this.logger?.warn?.('[approvals] organization-administrator probe hit its window — results may be truncated', {
          cap: ApprovalService.APPROVER_INDEX_CAP, organizationId: org,
        });
      }
      const members = [...new Set(list.map((r) => String(r?.user_id ?? r?.userId ?? '')).filter(Boolean))];
      const administrators: string[] = [];
      // A few resolutions at a time: each is the full grant resolution an
      // acting request pays, and an organization may have many members.
      for (let at = 0; at < members.length; at += 8) {
        const batch = members.slice(at, at + 8);
        const verdicts = await Promise.all(batch.map(async (userId) => {
          const grants = await resolveUserAuthzGrants(this.engine, userId, { tenantId: org });
          return holdsTenantAdminRung(this.engine, grants);
        }));
        batch.forEach((userId, i) => { if (verdicts[i]) administrators.push(userId); });
      }
      return { ids: administrators };
    } catch (err: any) {
      return { failure: err?.message ?? String(err) };
    }
  }

  /**
   * better-auth org-membership tier (`sys_member.role`: owner/admin/member) —
   * NOT positions. Named for the projection (`org_membership_level`, ADR-0057
   * D7 / ADR-0090 D3), not for better-auth's column: the column name is theirs
   * and stays, the platform-facing word does not.
   *
   * Read RAW, like every routing read here, and with nothing available to
   * filter even if it were not: `sys_member` carries no ADR-0091 D2 window
   * columns, and a tier name has no `sys_position` row to read `active` off.
   * {@link expandPositionUsers} carries the ruling both reads inherit
   * (#8613 / commit 04d03c3a0) — this method is also the second limb of that union, so a
   * change here changes position routing too.
   *
   * [#29362] Read to COMPLETION, or refused — never a shortened or an invented
   * empty slate. Pages of {@link HOLDER_PAGE_ROWS} through the platform's
   * one keyset walk (`keysetWalk`, `@objectstack/types`), ordered by `id`, so a
   * tier held past the bound routes to every holder rather than the first
   * 10,000 rows. A read that fails, or a walk that cannot vouch for completion
   * (a row without an `id`, a page that did not honour the cursor), THROWS:
   * {@link resolveApproverSpec}'s directory catch then lets the slot fall back
   * to its literal and says the read failed. Answering `[]` instead routed a
   * `position` approver to its assignment holders alone — a shrunk slate that
   * looks complete — and logged an `org_membership_level` one as "expanded to
   * nobody", indistinguishable from a tier no one holds. A membership object
   * that does not exist is the one failure that IS an answer (a stack that never
   * materialises `sys_member` has no tier holders) and keeps answering `[]`;
   * see {@link readHoldersToCompletion}.
   */
  private async expandMembershipTierUsers(tier: string, organizationId?: string | null): Promise<string[]> {
    if (!tier) return [];
    const filter: Record<string, unknown> = { role: tier };
    if (organizationId) filter.organization_id = organizationId;
    return this.readHoldersToCompletion(
      'sys_member', filter,
      `the holders of membership tier '${tier}'${organizationId ? ` in organization '${organizationId}'` : ''}`,
    );
  }

  /**
   * [#29362, #29503] The `user_id`s of every `object` row matching `where`,
   * read to COMPLETION — or a refusal, never a shortened or an invented empty
   * slate. The one read behind the membership tier, the position assignments,
   * the team members and the business-unit members (#29606).
   *
   * Pages of {@link HOLDER_PAGE_ROWS} through the platform's one keyset walk
   * (`keysetWalk`, `@objectstack/types`), ordered by `id`, so a group held past
   * the bound routes to every holder rather than the first 10,000 rows. A read
   * that fails, or a walk that cannot vouch for completion (a row without an
   * `id`, a page that did not honour the cursor), THROWS:
   * {@link resolveApproverSpec}'s directory catch then lets the slot fall back
   * to its literal and says the read failed. An object that does not exist on
   * this stack is the one failure that IS an answer (no holders through it) and
   * answers `[]` — `isObjectAbsentError` (`@objectstack/types`) decides that,
   * attributed to `object`, so an absence of another object is still loud.
   */
  private async readHoldersToCompletion(object: string, where: Record<string, unknown>, scope: string): Promise<string[]> {
    const rows = await this.readRowsToCompletion(object, where, ['user_id'], scope, HOLDER_PAGE_ROWS);
    const users = new Set<string>();
    for (const row of rows ?? []) {
      const uid = String(row?.user_id ?? '');
      if (uid) users.add(uid);
    }
    return Array.from(users);
  }

  /**
   * [#29362, #29503, #29655] Every `object` row matching `where` (its `id`
   * plus `fields`), read to COMPLETION through the platform's one keyset walk
   * — or a refusal; `null` when `object` does not exist on this stack, so each
   * caller says what absence means for it. The one walk behind
   * {@link readHoldersToCompletion} and the business-unit descent of
   * {@link expandBusinessUnitUsers}.
   */
  private async readRowsToCompletion(
    object: string,
    where: Record<string, unknown>,
    fields: readonly string[],
    scope: string,
    pageSize: number,
  ): Promise<Record<string, unknown>[] | null> {
    const rows: Record<string, unknown>[] = [];
    const walk = keysetWalk<Record<string, unknown>>(
      (page) => this.engine.find(object, { ...page, fields: ['id', ...fields], context: SYSTEM_CTX }),
      { where, pageSize },
    );
    try {
      for await (const page of walk.pages()) rows.push(...page);
    } catch (err) {
      if (isObjectAbsentError(err, object)) return null;
      throw holderReadRefusal(scope, err);
    }
    if (walk.truncated) {
      throw new Error(
        `[approvals] ${scope} could not be read to completion: the read by id could not continue past a page `
        + '(a row without an id, or a page that repeated the cursor). Routing to a shortened slate would leave '
        + 'holders unasked, so the expansion refuses instead.',
      );
    }
    return rows;
  }

  /**
   * `sys_user.manager_id`, screened to the request's organization (#10153).
   *
   * Takes an organization argument for the same reason its siblings do
   * ({@link expandPositionUsers}, {@link expandMembershipTierUsers}): an
   * approver expansion answers "who, in THIS organization". Before #10153 this
   * one did not ask, and it was the only expansion that did not — a
   * `manager_id` pointing at a person in another organization routed that
   * person an approval over a record they are not a tenant of.
   *
   * ⚠️ The screen reads `sys_member`, which LOOKS like the D2 read-visibility
   * filter next to it ({@link filterApproversWhoCanRead}). It is not, and this
   * comment exists so the next reader does not conclude that #7497 (does
   * approver routing imply record read visibility?) was settled here. It was
   * not. Two facts make this the SIBLING treatment rather than a
   * read-visibility ruling:
   *
   *   1. Two of the three org-scoped expansions already screen on exactly this
   *      column — `expandMembershipTierUsers` filters `sys_member.organization_id`
   *      outright, and it is also the second limb of `expandPositionUsers`. So
   *      `sys_member.organization_id` is already this file's answer to "which
   *      organization is this person in", independent of what they may read.
   *   2. `sys_user` carries no `organization_id` at all. It is a GLOBAL identity
   *      table, so a membership row is the only tenancy fact that exists for a
   *      user — there is no other read this screen could have been written with.
   *
   * This change grants no reads and applies no read screen to any type that
   * lacks one today, so it decides nothing #7497 asks.
   */
  private async lookupManager(userId: string, organizationId?: string | null): Promise<string | null> {
    try {
      const rows = await this.engine.find('sys_user', {
        where: { id: userId }, fields: ['id', 'manager_id'], limit: 1, context: SYSTEM_CTX,
      } satisfies EngineQueryOptions);
      const row: any = Array.isArray(rows) ? rows[0] : null;
      const managerId = row?.manager_id ? String(row.manager_id) : null;
      if (!managerId) return null;
      if (await this.managerIsProvablyOutsideOrg(managerId, organizationId)) return null;
      return managerId;
    } catch { return null; }
  }

  /**
   * Is `managerId` PROVABLY a member of other organizations and not of
   * `organizationId`? (#10153)
   *
   * "Provably" is the whole shape of this screen, and it is deliberate rather
   * than a weaker version of "must prove membership":
   *
   *   - membership rows exist for this user, none in the request's org
   *       ⇒ the tenancy fact is present and NEGATIVE ⇒ screen him out;
   *   - no membership rows at all, or the read failed
   *       ⇒ the tenancy fact is ABSENT ⇒ leave routing exactly as it was.
   *
   * The fail-open half is not timidity, it is this file's ruled posture on
   * addressing paths, stated twice already: {@link filterApproversWhoCanRead}
   * refuses to empty a live slate on an infrastructure hiccup, and
   * {@link expandPositionUsers} carries "a step routing to nobody is worse than
   * one routing to a lapsed holder". It is also load-bearing in practice — a
   * stack that stamps an organization on its requests but does not materialize
   * `sys_member` rows would otherwise lose every manager approver at once,
   * which is a bigger behaviour change than the hole being closed. Measured:
   * this repo's own `type:manager` out-of-office fixture is such a stack.
   *
   * Screening the MANAGER only, before OOO delegation, is deliberate too: the
   * delegate arrives from `sys_approval_delegation`, whose rows already carry
   * (and are already filtered by) an `organization_id` in
   * {@link lookupActiveDelegation}. This card is about `sys_user.manager_id`.
   */
  private async managerIsProvablyOutsideOrg(
    managerId: string,
    organizationId?: string | null,
  ): Promise<boolean> {
    const requestOrg = organizationId ? String(organizationId) : '';
    // No organization on the request ⇒ nothing to screen against, and no read.
    // The ordinary single-organization / embedded stack costs nothing here.
    if (!requestOrg) return false;
    let rows: any[] = [];
    try {
      // No `as any` on this options bag — #4918's ratchet grandfathers this
      // file for its EXISTING erasures only, and a NEW one must carry the
      // declared type. `ApprovalEngine.find` already accepts it as written.
      rows = await this.engine.find('sys_member', {
        where: { user_id: managerId },
        fields: ['user_id', 'organization_id'],
        limit: 1000,
        context: SYSTEM_CTX,
      });
    } catch { return false; } // membership unreadable — see the fail-open note above
    const orgs = (rows ?? [])
      .map((r: any) => String(r?.organization_id ?? ''))
      .filter(Boolean);
    if (!orgs.length) return false;          // no tenancy fact recorded for this user
    if (orgs.includes(requestOrg)) return false; // he is a member here — route as before
    this.logger?.warn?.(
      `[approvals] manager '${managerId}' was dropped from the approver slate — `
      + `'sys_user.manager_id' points across an organization boundary. He holds membership in `
      + `${orgs.length} organization(s), none of them the request's organization '${requestOrg}', `
      + `so routing this approval to him would put approval authority over the record outside its `
      + `tenant. Fix the 'manager_id' link, grant him a membership in this organization, or route `
      + `this step with an approver type that names someone in it.`,
      { managerId, requestOrganizationId: requestOrg, managerOrganizationIds: orgs },
    );
    return true;
  }

  /**
   * Out-of-office auto-skip (#1322 M1). Given an individually-routed approver
   * id, follow any active `sys_approval_delegation` chain and return the id the
   * slot should actually go to — the delegate acts under their own identity, so
   * no impersonation is involved. Returns `[userId]` unchanged when there is no
   * active delegation. Each hop is appended to `collector` (when supplied) so
   * the caller can audit + notify (M4).
   *
   * The chain (A out → B, B out → C, …) is bounded by {@link OOO_MAX_CHAIN} and
   * stops on a self-reference or a cycle, so a mis-declared loop degrades to the
   * last reachable delegate rather than hanging.
   */
  private async applyOooDelegation(
    userId: string,
    now: number,
    organizationId?: string | null,
    collector?: OooSubstitution[],
  ): Promise<string[]> {
    const start = String(userId ?? '').trim();
    if (!start) return [];
    const mark = collector?.length ?? 0;
    let current = start;
    const visited = new Set<string>([current]);
    for (let hop = 0; hop < OOO_MAX_CHAIN; hop++) {
      const del = await this.lookupActiveDelegation(current, now, organizationId);
      if (!del) break;
      const to = String(del.delegate_id ?? '').trim();
      if (!to || to === current || visited.has(to)) break; // no-op / self / cycle
      collector?.push({ from: current, to, reason: del.reason != null ? String(del.reason) : null });
      visited.add(to);
      current = to;
    }
    // #27752: a delegate no account carries is a slot no one can take. The
    // original approver is a person the route already named, and delegation is
    // only their convenience, so a broken one routes back to them — never to
    // no slot — with the "expanded to nobody" warning, and its hops leave the
    // collector so no substitution is audited or notified. A failed read
    // proves nothing, so the delegate stays.
    // A delegation hands a slot to a person. The platform administrators' slot
    // is opened only by the approver type that names them, so the slot stays
    // with the original approver and the hops are not audited.
    if (current !== start && readsAsPlatformAdminAddress(current)) {
      this.logger?.warn?.(
        `[approvals] out-of-office delegate of '${start}' is the platform administrators' slot, which a delegation `
        + `cannot hand a request to, so the slot stays with '${start}'. Point the delegation at a person, or `
        + `delete it.`,
        { delegatorId: start, organizationId: organizationId ?? null },
      );
      if (collector) collector.length = mark;
      return [start];
    }
    if (current !== start && !current.includes(':') && await this.namesNoAccount(current)) {
      this.logger?.warn?.(
        `[approvals] out-of-office delegate '${current}' of '${start}' expanded to nobody — the delegation `
        + `names no account, so the slot stays with '${start}'. Point the delegation at a current user, or `
        + `delete it.`,
        { delegatorId: start, delegateId: current, organizationId: organizationId ?? null },
      );
      if (collector) collector.length = mark;
      return [start];
    }
    return [current];
  }

  /**
   * Whether no account carries `value` — the {@link reassignTargetRefusal}
   * predicate asked with NO organization, as a `user` approver asks it
   * (#27397). A failed read proves nothing, so it answers `false`.
   */
  private async namesNoAccount(value: string): Promise<boolean> {
    try { return (await this.reassignTargetRefusal(value, null)) !== undefined; } catch { return false; }
  }

  /**
   * The active OOO delegation for a delegator at `now`, or null. Validity is the
   * shared `isGrantActive` half-open window (ADR-0091 D2), enforced here at
   * resolution time — never by a background job. When several rows are active,
   * the one expiring soonest wins (the most specific coverage window).
   *
   * **A delegation applies only in its own organization (ADR-0131).** A row
   * reroutes a request's approver only when the row's `organization_id` is the
   * request's organization: the rule `grantAppliesInTenant`
   * (`@objectstack/core`, `resolve-authz-context.ts`) applies to a stored
   * position or permission-set grant, read the same way here.
   *
   *  - A delegation of another organization reroutes nothing in this one.
   *  - An organization-less delegation reroutes nothing anywhere. "NULL means
   *    every organization" is the reading ADR-0131 retired (D1: nothing reads a
   *    NULL tenant value as an owner). Under a wall no write produces such a row
   *    any more: a session insert is stamped with its active organization, an
   *    elevated insert with none is refused (D9), and the write wall refuses an
   *    update that empties the column. What remains is stored state from before.
   *    The D10 ceremony attributes it to the Default Organization under
   *    `single`; under a wall it has no anchor, so the ceremony reports it and
   *    leaves it NULL. Such a row is reported here at `warn` with its remedy,
   *    because its author still sees it in Setup and nothing else says it has
   *    stopped applying.
   *  - A request with no organization takes no delegation: a missing
   *    organization has no "every organization" reading either.
   *
   * The rule is the same in every posture (ADR-0131 D11). Under `single`, D9
   * stamps the Default Organization on the delegation its author writes and on
   * the record a request is about, and the request takes its record's
   * organization, so a delegation written there applies as it did before.
   */
  private async lookupActiveDelegation(
    delegatorId: string,
    now: number,
    organizationId?: string | null,
  ): Promise<any | null> {
    if (!delegatorId) return null;
    let rows: any[] = [];
    try {
      rows = await this.engine.find('sys_approval_delegation', {
        where: { delegator_id: delegatorId },
        fields: ['id', 'delegator_id', 'delegate_id', 'valid_from', 'valid_until', 'reason', 'organization_id'],
        limit: 50,
        context: SYSTEM_CTX,
      } satisfies EngineQueryOptions);
    } catch { return null; } // table absent on minimal stacks — no OOO, resolve as-is
    const requestOrg = organizationNamed(organizationId);
    const active: any[] = [];
    for (const r of rows ?? []) {
      if (!isGrantActive(r, now)) continue;
      const rowOrg = organizationNamed(r?.organization_id);
      if (rowOrg === null) {
        this.logger?.warn?.(
          `[approvals] out-of-office delegation '${r?.id}' (${delegatorId} → ${r?.delegate_id}) names no `
          + `organization, so it reroutes no approval: a delegation applies only to approvals in the `
          + `organization it belongs to. Create it again while signed in to the organization whose `
          + `approvals it should cover, and delete this one; on a single-organization deployment, `
          + `'os migrate organization-ownership --apply' attributes it to the Default Organization instead.`,
          { delegationId: r?.id, delegatorId, delegateId: r?.delegate_id, requestOrganizationId: requestOrg },
        );
        continue;
      }
      if (rowOrg === requestOrg) active.push(r);
    }
    if (!active.length) return null;
    active.sort((a: any, b: any) => {
      const au = a.valid_until ? Date.parse(String(a.valid_until)) : Number.POSITIVE_INFINITY;
      const bu = b.valid_until ? Date.parse(String(b.valid_until)) : Number.POSITIVE_INFINITY;
      return au - bu;
    });
    return active[0];
  }

  /**
   * Mirror a request status onto a business-object field, if configured.
   *
   * **Elevated, but not anonymous (#3783).** The write stays `isSystem`: the
   * record is normally LOCKED while its approval is live and the submitter
   * cannot edit it, so only a platform write can land the status — that is what
   * the lock hook's system exemption (`lifecycle-hooks.ts`) is for. What it must
   * NOT do is throw away *who* caused the transition. Every status below is
   * something a specific human just did — a submitter submitting or recalling,
   * an approver deciding or sending back — and this write is what fires the
   * target object's record-change flows. With no `userId` on it those cascades
   * inherit no trigger user, and since #3760 a `runAs:'user'` run with no trigger
   * user has its data ops REFUSED — so "when the invoice is approved, do X", the
   * most natural approvals automation there is, had to declare `runAs:'system'`
   * and take blanket elevation for a case where a perfectly good scoped identity
   * existed. Re-attaching the actor lets those cascades run as the deciding user
   * with RLS enforced.
   *
   * `actorId` is `null` for the genuinely machine-driven transitions (the SLA
   * escalation's auto-decision, the dead-run sweep). There is no human to name
   * there, and naming a sentinel would put a non-user in `updated_by` and in
   * every downstream flow's identity. Those cascades stay user-less, under
   * {@link SYSTEM_CTX} — a flow that wants to react to them still has to
   * declare `runAs:'system'`, which is the honest answer rather than an
   * oversight.
   *
   * **A named actor's write acts in the record's organisation, and carries no
   * grants of its own (#24519, ruling 6271152775).** Its context is
   * {@link attributedMirrorContext}: `isSystem`, the actor's `userId`, and
   * `tenantId` = the organisation of the record being written. Every consumer
   * that runs as the actor then resolves the actor's own request envelope in
   * that organisation, through the one resolver the request path uses
   * (`resolveUserAuthzGrants`):
   *  - a `runAs:'user'` hook's pinned api is seeded with the actor's positions,
   *    permission sets and organisation peers. Positions and permission sets a
   *    context CARRIES are kept verbatim, so the empty arrays this write used to
   *    carry left such a hook on the member baseline instead of the actor's own
   *    grants;
   *  - a record-change flow receives the actor and the organisation as its
   *    `tenantId`, and a `runAs:'user'` run resolves the same envelope under it.
   *    Nothing downstream supplies a missing organisation: the automation
   *    engine's grants bridge answers a `tenantId` only when it was handed one,
   *    and an organisation-less resolution is not the actor's request in the
   *    record's organisation — its peers are the actor alone, and its grants
   *    are not the ones that organisation gives them.
   * The write itself is authorized by `isSystem` alone — the security
   * middleware short-circuits before it reads any grant — so leaving the arrays
   * off changes nothing about what this write may do.
   *
   * The organisation is the record's, for every actor: an approver drawn from
   * another organisation's directory (ADR-0105 D9) included, which is the
   * reading #24321 applies to a `runAs:'user'` flow's decider. On an
   * ExecutionContext `tenantId` is also the driver's scoping knob
   * (`buildDriverOptions`): under a walled posture it narrows this update to that
   * organisation's rows (and organisation-less ones), under `single` it scopes
   * nothing (ADR-0131 D11). That is why the organisation is the record's LIVE
   * one, read at write time, and not the request's stamp: the two agree by
   * construction (#10101 stamps the request with the subject record's
   * organisation), except for a record re-parented while its approval was
   * pending, which the stamp would scope this write away from.
   *
   * **The value written is one the field declares (#24577).** What is written
   * is {@link mirroredStatusValue}'s answer, and `abandoned` (the request's
   * row, on a transition that abandons it) is what that answer may restore.
   *
   * **An abandoned request never writes a closed value (ADR-0162 D5, ruling
   * record 7201405662).** On a transition that abandons a request, where the
   * object's `closedStates` lists any value for `field`, the value is
   * {@link abandonedValueOnClosingField}'s answer instead, and that answer may
   * be to write nothing. Every other write, and every write on an object that
   * closes on no value of `field`, is chosen as above.
   *
   * **A refused write on a field the object closes on is not swallowed
   * (ADR-0162 D5, Execution item 8).** A validation rule, an option's
   * `visibleWhen` or a hook of the app can refuse this write, and no reading of
   * a definition shows when. Where the object closes on `field` at `approved` or
   * `rejected` ({@link closesOnApprovalOutcome}) and `about` names the request,
   * the refusal is answered as `{ refused }` and, unless `about.opening` says the
   * caller refuses the opening itself, reported by
   * {@link reportRefusedMirror}. On every other field the write keeps its
   * best-effort `warn`, as before.
   */
  private async mirrorStatusField(
    object: string,
    recordId: string,
    field: string,
    status: string,
    actorId: string | null,
    requestOrg: string | null | undefined,
    abandoned?: { payloadJson: unknown },
    about?: MirrorRequestRef,
  ): Promise<MirrorRefusal | undefined> {
    try {
      // [ADR-0162 D5, Execution item 7] An abandoned request on a field the
      // object closes on, on any value of it: no closed value is written, and
      // a closed value the approval did not write is left alone.
      const closed = abandoned ? this.closedValuesOf(object, field) : [];
      let value: unknown;
      if (abandoned && closed.length > 0) {
        const choice = await this.abandonedValueOnClosingField(object, recordId, field, closed, abandoned, about);
        if ('leave' in choice) return undefined;
        value = choice.write;
      } else {
        value = this.mirroredStatusValue(object, field, status, abandoned);
      }
      if (value === STATUS_NOT_MIRRORED) {
        this.logger?.warn?.(
          `[approvals] approval status '${status}' was not written to ${object}.${field}: the field's options do not `
          + `declare it, so the field keeps its value. Declare '${status}' among the field's options to mirror this transition.`,
          { object, record: recordId, field, value: status },
        );
        return undefined;
      }
      const context = actorId
        ? await this.attributedMirrorContext(object, recordId, actorId, requestOrg)
        : SYSTEM_CTX;
      await this.engine.update(object, { id: recordId, [field]: value }, { context });
      return undefined;
    } catch (err: any) {
      if (about && this.closesOnApprovalOutcome(object, field)) {
        const refusal: MirrorRefusal = { refused: err, message: String(err?.message ?? err) };
        if (!about.opening) {
          await this.reportRefusedMirror(object, recordId, field, status, refusal.message, about, requestOrg);
        }
        return refusal;
      }
      this.logger?.warn?.(`[approvals] mirrorStatusField failed: ${err?.message ?? err}`);
      return undefined;
    }
  }

  /**
   * [ADR-0162 D5] Whether `object` closes on `field` at an approval's outcome:
   * its `closedStates` lists `approved` or `rejected` for that field. Read from
   * the registry the engine validates the mirror's write against, as
   * {@link mirroredStatusValue} reads the field's options. An object that
   * declares no closed state answers `false`, and its mirror behaves as it did
   * before the key.
   */
  private closesOnApprovalOutcome(object: string, field: string): boolean {
    let closedStates: unknown;
    try {
      closedStates = (this.engine.getSchema?.(object) as { closedStates?: unknown } | undefined)?.closedStates;
    } catch { /* schema unavailable — no closed state can be read, as for the value set above */ }
    if (!closedStates || typeof closedStates !== 'object') return false;
    const closed = (closedStates as Record<string, unknown>)[field];
    return Array.isArray(closed) && (closed.includes('approved') || closed.includes('rejected'));
  }

  /**
   * [ADR-0162 D5, Execution item 8] Whether a decision on `row`'s step is held
   * back: `row` is a request of an approval the check stamped when it opened,
   * and its object closes on `field` at `approved` or `rejected`. Both
   * decisions are held back, whichever of the two the object closes on, and
   * the field keeps `pending` until the approval is over
   * ({@link judgeApprovalAfterDoor}). Every other status is written as before.
   */
  private holdsBackDecision(row: any, field: string): boolean {
    return stampOf(row) !== undefined && this.closesOnApprovalOutcome(String(row?.object_name ?? ''), field);
  }

  /**
   * [ADR-0162 D5, Execution item 8] The door's judgement of an approval, after
   * a door resumed or cancelled one of its runs: a decision (by a person or
   * the platform's clock), a send-back, a resubmission, a recall and the
   * continuation of a restored run. It never takes the resume's own answer
   * for it, which is about the request's own run.
   *
   * The approval is the request's root run, on the request's record. The door
   * asks its own table for the approval's requests on the record and reads
   * every run of the approval, from the run that carries the record
   * (`record_run_id`) down the child runs its steps name, beside what the
   * approval kept of runs it read before ({@link readCarryingRun}; what this
   * reading showed is kept in turn, {@link keepRunsRead}). It reads and keeps
   * at every door, also at one that leaves a request open, whose answer it
   * does not need (the seat's reading 7257555103 of ruling A3). It answers
   * one of:
   *
   *  - **in progress**: a request of the approval is pending or returned on
   *    the record, or a run is parked at a pause a step can follow (a node
   *    of the set the request carries) and is not waiting, through its child
   *    runs, on the step last decided. Nothing is written, and the mark
   *    stays.
   *  - **finished**: every run completed, stopped on a node outside the set,
   *    or is parked at a pause outside it, and no failure a run routed, nor a
   *    later step that could not open, ended the approval between two steps.
   *    The mirror writes the decision of the approval's latest request on the
   *    record, where that request was decided and its decision was held back,
   *    in the name of whoever decided it ({@link attributedMirrorContext}).
   *  - **abandoned**: a run ended between two steps ({@link abandonApproval}).
   *  - **cannot tell**: another process is advancing a run, a run or the
   *    table cannot be read, or, within the age bound, a run has no row, a
   *    run's step log is cut, the approval's runs number more than one
   *    judgement reads, or the latest request's own run is still parked at
   *    its own node. Nothing is written, and the mark stays for the
   *    reconciler.
   *
   * Past the age bound (`opts.ageBoundMs`, the reconciler's), the last four
   * have stopped at the step last decided, once two judgements in a row
   * read the same of the same run (S14 of delta review 7269135624;
   * {@link stoodState}), and the first of the two cannot tell (rulings A3
   * and B2 on #37767; a tree of more runs than one judgement reads, once a
   * judgement keeps no run the approval had not kept, S11 of contract
   * review 7266979193): where
   * a step can follow it, the approval is abandoned and a run still parked
   * there is cancelled, with the runs that wait on it ({@link cancelStoppedRun});
   * where none can, it is finished, and once its outcome is on the record the
   * administrators are told that its flow could not be seen through to its
   * end after its last step
   * ({@link reportFlowNotContinued}; ruling 3 on #37767: the outcome and the
   * notice in one stroke, so a refused write sends no notice, and the pass on
   * which the write lands sends it).
   *
   * In an approval that holds nothing back, finished and abandoned both end
   * the hold: the mark is cleared and nothing is written, cancelled or told;
   * where a run was placed, a line in the log says so. Where the approval's
   * latest request was recalled, the writer that recalled it already wrote
   * what an abandoned approval leaves: the mark is cleared and nothing more is
   * written. Where no request of the approval carries the mark, it was judged
   * already, and nothing is done. The marks are cleared once the outcome or
   * the put-back lands; a write a rule or a hook of the app refused leaves
   * them, so that the reconciler tries it again.
   *
   * Best-effort and never throws: the door's own action is durable before
   * this runs.
   */
  private async judgeApprovalAfterDoor(
    request: { id?: unknown } | null | undefined,
    door: string,
    decided?: { requestId: string; actorId: string | null },
    opts?: { ageBoundMs?: number },
  ): Promise<ApprovalJudgement> {
    const requestId = request?.id != null ? String(request.id) : '';
    if (!requestId) return 'unstamped';
    try {
      const own = await this.engine.find('sys_approval_request', {
        where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
      });
      const row: any = Array.isArray(own) ? own[0] : undefined;
      const stamp = stampOf(row);
      if (!row || stamp === undefined || !row.root_run_id) return 'unstamped';

      const approval: any[] = (await this.engine.find('sys_approval_request', {
        where: { root_run_id: row.root_run_id, object_name: row.object_name, record_id: row.record_id },
        orderBy: [{ field: 'created_at', order: 'desc' }],
        limit: 500, context: SYSTEM_CTX,
      })) ?? [];
      // Newest first, so the latest is in the window however many requests
      // the approval has; read oldest first below.
      approval.reverse();
      // Open: a pending request, or a returned one in its revise window, which
      // is the approval's latest (a resubmitted round stays `returned`).
      const latest = approval[approval.length - 1] ?? row;
      if (approval.some((r) => r.status === 'pending') || latest.status === 'returned') {
        // [the seat's reading 7257555103 of ruling A3, point 1] "At each
        // door" is literal: a door that leaves a request open still reads the
        // runs it can reach and keeps what it read, so that a child run that
        // ended in this passage is read before its row can be trimmed. The
        // answer of the reading is not used: an open request is in progress.
        // Nor are the states it read kept (S14 of delta review 7269135624):
        // this is no judgement, and a run parked at the step of a request
        // that is still open has not stopped there. What it keeps carries no
        // such state, so a judgement after it reads them anew.
        try {
          const read = (await this.readCarryingRun(latest, stamp, approval)).kept;
          await this.keepRunsRead(latest, approval, read && {
            ended: read.ended, open: read.open, ...(read.between ? { between: read.between } : {}),
          });
        } catch (err: any) {
          this.logger?.warn?.('[approvals] could not read an approval\'s runs at a door that left a request open; the next door reads them', {
            request: requestId, error: err?.message ?? String(err),
          });
        }
        return 'in_progress';
      }
      const marked = approval.filter(isMarked);
      if (marked.length === 0) return 'judged';
      if (latest.status !== 'approved' && latest.status !== 'rejected') {
        await this.clearMarks(marked);
        return 'judged';
      }

      // The reconciler's age bound: every mark of the approval has stood past
      // it. A state that says a run has stopped then places the run, where
      // the judgement before read the same ({@link stoodState}).
      const now = this.clock.now().getTime();
      const aged = opts?.ageBoundMs != null && marked.every((r) => {
        const at = new Date(r.unjudged_since).getTime();
        return Number.isFinite(at) && now - at >= opts.ageBoundMs!;
      });
      const reading = await this.readCarryingRun(latest, stamp, approval, aged);
      // [ruling A3 on #37767] What the runs showed is kept on the approval's
      // latest request, whatever the answer, so that a later judgement does
      // not need those runs again.
      await this.keepRunsRead(latest, approval, reading.kept);
      if (reading.answer === 'undetermined') {
        this.logger?.info?.(
          `[approvals] after ${door}, the approval of ${row.object_name}/${row.record_id} could not be judged yet: ${reading.why} `
          + 'Nothing was written; the request keeps its mark, and the reconciler judges it.',
          { request: requestId, latest: latest.id, run: reading.runId ?? null },
        );
        return 'undetermined';
      }
      if (reading.answer === 'in_progress') return 'in_progress';

      const config = parseJson<ApprovalNodeConfig>(latest.node_config_json, { approvers: [] } as any);
      const field = typeof config.approvalStatusField === 'string' && config.approvalStatusField
        ? config.approvalStatusField : undefined;
      const holds = !!field && this.holdsBackDecision(latest, field);
      // [rulings A3 and B2 on #37767, one rule] Past the age bound, a run that
      // cannot be read, or the latest request's own run still parked at its
      // own node, has stopped at the step last decided: where a step can
      // follow it, the approval ended between two steps; where none can, it
      // is finished, and the administrators are told that its flow did not
      // go on after its last step.
      let lastStepStopped: string | undefined;
      let parkedRun: string | undefined;
      let answer: 'finished' | 'abandoned' = reading.answer === 'placed' ? 'finished' : reading.answer;
      let why = reading.answer === 'abandoned' || reading.answer === 'placed' ? reading.why : '';
      if (reading.answer === 'placed') {
        const stepNode = String(latest.flow_node_id ?? latest.current_step ?? '');
        // The flow the step stands in: the parked run's where a run is still
        // parked at it, otherwise the one its request records, so that a
        // node of another flow of the set that carries the step's id does
        // not answer for it (N20 of contract review 7266979193).
        const stepFlow = reading.flow ?? flowNameOfProcess(latest.process_name);
        if (stepNode && standsBetweenSteps(stamp, stepFlow, stepNode)) {
          answer = 'abandoned';
          parkedRun = reading.parkedRun;
        } else {
          lastStepStopped = reading.why;
        }
        why = reading.why;
        if (!holds) {
          // Nothing was held back, so nothing is written, cancelled or told:
          // the log keeps what was concluded of a run that did not go on.
          this.logger?.info?.(
            `[approvals] after ${door}, the approval of ${row.object_name}/${row.record_id} is over, and held nothing back: ${reading.why} `
            + 'Its marks were cleared; nothing was written, cancelled or told.',
            { request: requestId, latest: latest.id, run: reading.parkedRun ?? null },
          );
        }
      }
      if (answer === 'finished') {
        if (!holds) {
          await this.clearMarks(marked);
          return 'finished';
        }
        const actor = decided && decided.requestId === String(latest.id)
          ? decided.actorId
          : await this.deciderOf(latest);
        const refusal = await this.mirrorStatusField(
          latest.object_name, latest.record_id, field!, String(latest.status), actor,
          latest.organization_id ?? null, undefined, { request: latest, step: latest.flow_node_id ?? latest.current_step ?? null },
        );
        // [ruling 3 on #37767] The outcome and the administrators' notice in
        // one stroke. A refused write keeps the marks and sends no notice
        // that the flow could not be seen through to its end (the mirror
        // reports its refusal); the pass on which the write lands sends it.
        if (!refusal) {
          if (lastStepStopped !== undefined) await this.reportFlowNotContinued(latest, lastStepStopped);
          await this.clearMarks(marked);
        }
        return 'finished';
      }
      if (!holds) {
        await this.clearMarks(marked);
        return 'ended';
      }
      await this.abandonApproval(latest, marked, field!, why);
      // [ruling B2] The run parked at the decided step is cancelled, with the
      // runs that wait on it, so that nothing resumes the approval on a
      // record that was put back.
      if (parkedRun) await this.cancelStoppedRun(latest, parkedRun, why);
      return 'abandoned';
    } catch (err: any) {
      this.logger?.warn?.(
        `[approvals] after ${door}, the approval of request '${requestId}' could not be judged: ${err?.message ?? err}. `
        + 'Nothing was written; its marks stand, and the reconciler judges it.',
        { request: requestId, error: err?.message ?? String(err) },
      );
      return 'undetermined';
    }
  }

  /**
   * [ADR-0162 D5, Execution item 8] Read every run of the approval and place
   * where each stopped against `stamp`. The walk starts at the run that
   * carries the record, the latest request's own run, and every run the
   * approval kept as read to its end over a child not read yet (`open`,
   * {@link RunsRead}), and follows the child runs each delegating step
   * records (`childRunIds` on the step log): every `subflow` child, and every
   * `map` item run that does not carry another record (an item that is a
   * record carries an approval of its own). A run kept as ended is not read
   * again: what it showed is in the kept reading, and every run below it was
   * read to its end before it was kept ({@link keptAsEnded}).
   *
   * It reads the whole tree before it answers, so that no run it could read
   * is left out of what it keeps, and one run's answer does not hide
   * another's. A run it cannot read ends the reading at once, since nothing
   * can be concluded past it:
   *
   *  - A run that cannot be read because the store did not answer, that
   *    another process is advancing, or that reports paused with no pause to
   *    be found (within the age bound, and past it where the judgement
   *    before did not read it so): `undetermined`.
   *  - A tree of more runs than one judgement reads
   *    ({@link MAX_RUNS_READ_PER_APPROVAL}): `undetermined` within the age
   *    bound, and past it while this reading keeps a run the approval had
   *    not kept and that reading is on the request, so that the next
   *    judgement reads on from it. The reading that keeps none cannot
   *    finish the tree: it answers from the runs it did read, and where
   *    they say nothing it is `placed`, as below.
   *  - Otherwise, a run parked at a node of the set that is not waiting on
   *    the step last decided: `in_progress`. A run parked there on a child
   *    run says what its child says ({@link ApprovalService.waitingRun}): the
   *    walk reads the child, down to the latest request's own run where that
   *    is what the runs above it wait on.
   *  - Otherwise, a failure between two steps that no later request answered,
   *    read now or kept, or a later step that could not open (the note on
   *    `latest`, read once the runs are read, {@link laterStepNotOpenedOn}):
   *    `abandoned`.
   *  - Otherwise, a run with no row that no run read speaks for, a run whose
   *    step log is cut ({@link stepLogCut}: the runs it leaves out cannot be
   *    read), a tree this reading could not finish, or the latest request's
   *    own run still parked at its own node: within the bound
   *    `undetermined`; past it `placed` where the judgement before read
   *    every such state of this reading too, and `undetermined` where it
   *    did not. Placed, the run has stopped at the step last decided
   *    (rulings A3 and B2 on #37767, one rule), and
   *    {@link judgeApprovalAfterDoor} ends the approval by whether a step can
   *    follow that step.
   *  - Otherwise `finished`.
   *
   * A run with no row is spoken for where a run that was read went on past
   * the step that names it (the seat's reading 7257555103 of ruling A3;
   * {@link childRunsOf}, {@link passedWithNoRow}): it counts as passed at
   * that step, and is kept as ended. A continuation along a failure route is
   * not going on past the step, and a log that is cut speaks for no run.
   *
   * A failure between two steps is a failure the flow routed, of a node of
   * the set at the top level of a run (N46 c′: a failure handled in a
   * `try_catch` region is the author's statement that it needs no later
   * step), or a run that ended on a node of the set ({@link stopOf}); it is
   * answered where a request of the approval opened after it. An end after
   * the last step is the approval's end, also where a node after the last
   * step failed.
   *
   * `aged` is the reconciler's: every mark of the approval has stood past
   * {@link RECONCILER_AGE_BOUND_MS}. Then a run that reports paused while its
   * pause is gone is read as stopped at its last step, and a run parked at a
   * `subflow` or a `map` whose child run has ended (an item run that carries
   * another record included), has no row or will not go on itself, as
   * stopped at that node.
   *
   * Each of these, and each state that places the approval by the step last
   * decided, is also what a run the engine is advancing reads as, and the
   * bound is counted from the marks, not from the run's last movement. So a
   * state stands only where the judgement before this one read it too, for
   * the same run (S14 of delta review 7269135624; {@link stoodState}): the
   * reading that meets a state first answers `undetermined`, or
   * `in_progress` for a run parked on a child that has ended, and keeps the
   * state. Every reading keeps the states it read, aged or not, in place of
   * those kept before; a reading that reaches none keeps none.
   *
   * Every answer carries `kept`: the kept reading with what this reading
   * found ({@link runsReadAfter}), which the door writes on the latest
   * request. A reading that ended early keeps what it had read by then.
   */
  private async readCarryingRun(
    latest: any,
    stamp: readonly StampedNode[],
    approval: readonly any[],
    aged = false,
  ): Promise<
    | { answer: 'undetermined'; why: string; runId?: string; kept?: RunsRead }
    | { answer: 'in_progress'; kept?: RunsRead }
    | { answer: 'finished'; kept?: RunsRead }
    | { answer: 'abandoned'; why: string; kept?: RunsRead }
    | { answer: 'placed'; why: string; parkedRun?: string; flow?: string; kept?: RunsRead }
  > {
    const rootId = String(latest.record_run_id ?? latest.root_run_id ?? '');
    const automation = this.automation;
    if (!rootId) return { answer: 'undetermined', why: 'the request records no run that carries its record.' };
    if (typeof automation?.getRun !== 'function') {
      return { answer: 'undetermined', why: 'no automation engine that reports a run is attached.', runId: rootId };
    }

    const lastOpened = approval.reduce<number>((acc, r) => {
      const at = instantOf(r?.created_at);
      return Number.isFinite(at) && at > acc ? at : acc;
    }, -Infinity);
    const ownRuns = new Set(approval.map((r) => (r?.flow_run_id != null ? String(r.flow_run_id) : '')).filter(Boolean));
    const prior = runsReadOf(approval);
    const settled = new Set(prior.ended);
    const found = noRunsFound();
    let between = prior.between && !(instantOf(prior.between.at) < lastOpened) ? prior.between : undefined;
    const kept = (): RunsRead => runsReadAfter(prior, found, between);
    // [S14 of delta review 7269135624] A state that says a run has stopped
    // stands only where the judgement before this one read it too, for the
    // same run: the engine may be advancing the run, and then the state
    // clears within that passage. Every such state this reading reads is
    // kept for the next judgement, whatever this one answers.
    const stoodBefore = new Set(prior.stood ?? []);
    const stands = (state: string): boolean => {
      found.stood.add(state);
      return aged && stoodBefore.has(state);
    };

    const ownRunId = latest.flow_run_id != null ? String(latest.flow_run_id) : '';
    const queue: ChildRunRef[] = [{ id: rootId, item: false, passed: false }];
    if (ownRunId && ownRunId !== rootId) queue.push({ id: ownRunId, item: false, passed: false });
    for (const id of prior.open) queue.push({ id, item: false, passed: false });
    /** What each run read in this walk answered, in the order read. */
    const read = new Map<string, ApprovalRunRead>();
    /** The first run read whose step log is cut ({@link stepLogCut}). */
    let cutLog: { runId: string; why: string } | undefined;
    /** Every run read whose step log is cut. */
    const cutRuns: string[] = [];
    /** The first run this reading did not get to: the tree holds more runs than one judgement reads. */
    let unread: string | undefined;
    while (queue.length > 0) {
      const next = queue.shift()!;
      const runId = next.id;
      if (next.passed) found.passed.add(runId);
      if (read.has(runId) || settled.has(runId)) continue;
      if (read.size >= MAX_RUNS_READ_PER_APPROVAL) {
        // No further run is read. The queue is still emptied, so that every
        // run a run that was read went on past counts as passed.
        unread ??= runId;
        continue;
      }
      const one = await this.readApprovalRun(runId, {
        stamp, lastOpened, aged, stands, item: next.item && !ownRuns.has(runId), latest, approval,
      });
      read.set(runId, one);
      if (one.answer === 'undetermined') return { answer: 'undetermined', why: one.why, runId, kept: kept() };
      if (one.answer === 'no_row') {
        found.noRow.add(runId);
        continue;
      }
      if (one.answer === 'foreign') {
        // Kept as ended once it has ended. One that has not is not kept: the
        // batch above it is read again, and reads it again.
        if (one.over) found.foreign.add(runId);
        continue;
      }
      // A run whose log is cut names its children in part: they are read,
      // and it is never kept as ended ({@link keptAsEnded} wants its children).
      if (one.cut === undefined) found.childrenOf.set(runId, one.children.map((c) => c.id));
      else {
        cutLog ??= { runId, why: one.cut };
        cutRuns.push(runId);
      }
      if (one.answer === 'read' && one.over) {
        found.terminal.add(runId);
        if (one.endedWhy !== undefined && !between) between = { why: one.endedWhy, at: one.endedAt ?? null };
      }
      queue.push(...one.children);
      // The child a parked run waits on is read as well, also where no step
      // names it; and it is read next, so that what a parked run waits on is
      // read before the runs beside it use up the reading.
      if (one.answer === 'waits') queue.unshift({ id: one.on, item: one.item, passed: false });
    }

    const missing = [...found.noRow].filter((id) => !passedWithNoRow(prior, found).has(id));
    let inProgress = false;
    let endedWhy: string | undefined;
    let parkedAtOwnNode: { runId: string; flow?: string } | undefined;
    for (const [runId, one] of read) {
      if (one.answer === 'in_progress') {
        inProgress = true;
      } else if (one.answer === 'own_node') {
        parkedAtOwnNode = { runId, flow: one.flow };
      } else if (one.answer === 'read') {
        endedWhy ??= one.endedWhy;
      } else if (one.answer === 'waits') {
        const says = this.waitingRun(runId, read, settled, stands);
        // A child the reading did not get to says nothing of the run parked
        // on it: in a tree that cannot be finished, it is not in progress.
        if (says === 'moving' || (says === 'unread' && unread === undefined)) inProgress = true;
        else if (typeof says !== 'string') endedWhy ??= says.why;
      }
    }
    // The states that place the approval by the step last decided. Each is
    // read here, before any answer, so that it is kept for the next
    // judgement also where this one answers something else; and the
    // approval is placed only where every one of them stood before
    // ({@link stoodState}).
    const placing = [
      ...(parkedAtOwnNode ? [stoodState('own_node', parkedAtOwnNode.runId)] : []),
      ...cutRuns.map((id) => stoodState('cut', id)),
      ...(unread !== undefined ? [stoodState('tree', rootId)] : []),
      ...missing.map((id) => stoodState('no_row', id)),
    ];
    const allStood = placing.map(stands).every(Boolean);

    // [S11 of contract review 7266979193] A tree of more runs than one
    // judgement reads has an end. Within the age bound the next judgement
    // reads on. Past it, it reads on only where this reading kept a run the
    // approval had not kept, and that reading is on the request: the kept
    // list only grows and holds at most MAX_RUNS_READ_PER_APPROVAL runs, so
    // the judgements that read on are numbered. The reading that keeps none
    // cannot finish the tree, and answers below from the runs it did read.
    if (unread !== undefined) {
      const reading = kept();
      const readsOn = !aged
        || (reading.ended.length > prior.ended.length && await this.keepRunsRead(latest, approval, reading));
      if (readsOn) {
        return {
          answer: 'undetermined', runId: unread, kept: reading,
          why: `its runs number more than the ${MAX_RUNS_READ_PER_APPROVAL} one judgement reads; the runs read to their end are kept, and the next judgement reads on.`,
        };
      }
    }

    if (inProgress) return { answer: 'in_progress', kept: kept() };
    const notOpened = await this.laterStepNotOpenedOn(latest);
    if (notOpened) {
      return {
        answer: 'abandoned',
        why: `its step '${String(notOpened.node ?? '')}' could not open (${String(notOpened.reason ?? 'no reason recorded')}).`,
        kept: kept(),
      };
    }
    const failed = endedWhy ?? between?.why;
    if (failed) return { answer: 'abandoned', why: failed, kept: kept() };
    if (placing.length > 0) {
      const what = parkedAtOwnNode
        ? `its run '${parkedAtOwnNode.runId}' is still parked at the step '${String(latest.flow_node_id ?? '')}' its decision was recorded on, so the run did not go on after it`
        : cutLog
          ? `the step log of its run '${cutLog.runId}' does not name every child run it started (${cutLog.why}), so the runs below it cannot all be read`
          : unread !== undefined
            ? `its runs number more than the ${MAX_RUNS_READ_PER_APPROVAL} one judgement reads, and this judgement kept no further run as read to its end, so its runs (the run '${unread}' among them) cannot all be read`
            : `its run '${missing[0]}' has no row the automation engine can read, and no run that was read went on past it, so where it stopped cannot be read`;
      const runId = parkedAtOwnNode?.runId ?? cutLog?.runId ?? missing[0];
      if (!aged) {
        return {
          answer: 'undetermined', runId, kept: kept(),
          why: parkedAtOwnNode || !cutLog ? `${what}, and a process may still be moving it.` : `${what}; within the age bound nothing is concluded from it.`,
        };
      }
      if (!allStood) {
        return {
          answer: 'undetermined', runId, kept: kept(),
          why: `${what}; the judgement before this one did not read the same, so a process may be moving it, and the next judgement places it if it still reads so.`,
        };
      }
      return {
        answer: 'placed',
        why: `${what}; past the age bound it has stopped at that step.`,
        ...(parkedAtOwnNode ? { parkedRun: parkedAtOwnNode.runId, flow: parkedAtOwnNode.flow } : {}),
        kept: kept(),
      };
    }
    return { answer: 'finished', kept: kept() };
  }

  /**
   * [ADR-0162 Execution item 8, S6 of contract review 7257527251] The note
   * that a later step of `latest`'s approval could not open
   * ({@link noteLaterStepNotOpened}), read from the row now and not from the
   * copy the judgement began with. A passage writes the note before its run
   * ends or parks, so a judgement that reads it once the runs are read
   * cannot answer from runs that are still over a note it has not seen.
   */
  private async laterStepNotOpenedOn(latest: any): Promise<{ node?: unknown; reason?: unknown } | undefined> {
    const rows = await this.engine.find('sys_approval_request', {
      where: { id: latest.id }, fields: ['id', 'node_config_json'], limit: 1, context: SYSTEM_CTX,
    });
    const row: any = (Array.isArray(rows) ? rows[0] : undefined) ?? latest;
    const note = parseJson<Record<string, unknown>>(row.node_config_json, {})[LATER_STEP_NOT_OPENED_KEY];
    return note && typeof note === 'object' ? note as { node?: unknown; reason?: unknown } : undefined;
  }

  /**
   * [ADR-0162 D5, Execution item 8] What a run parked at a node of the set on
   * a child run says of the approval, once the walk has read that child
   * ({@link readCarryingRun}). A parked parent moves only when its child
   * does, so it says what the child says:
   *
   *  - `moving`: the child is in progress in its own right, is parked at a
   *    pause that is not of the set, or carries another record and has not
   *    ended; or the child has ended or has no row, and the engine may still
   *    be resuming the parent: within the age bound, and past it where the
   *    judgement before did not read the parent parked on that same child
   *    so ({@link stoodState}). The approval is in progress.
   *  - `unread`: the reading did not get to the child, so the parent says
   *    nothing. The caller reads it as moving, except in a tree of more runs
   *    than one judgement reads ({@link readCarryingRun}).
   *  - `still`: the child is the latest request's own run, parked at the step
   *    its decision was recorded on, or a run that waits on that run in turn.
   *    The parent says nothing of its own: the one rule places the approval
   *    by that step (B2 on #37767), at whatever depth the step sits.
   *  - `{ why }`: past the age bound, and as the judgement before read it,
   *    the child has ended, has no row, or reports paused at a pause that is
   *    gone, so nothing will resume the parent, between two steps. An item
   *    run of a `map` that carries another record has ended once it is in a
   *    terminal status (S12 of contract review 7266979193).
   */
  private waitingRun(
    runId: string,
    read: ReadonlyMap<string, ApprovalRunRead>,
    settled: ReadonlySet<string>,
    stands: (state: string) => boolean,
    above: ReadonlySet<string> = new Set(),
  ): 'moving' | 'still' | 'unread' | { why: string } {
    const parent = read.get(runId);
    if (parent?.answer !== 'waits' || above.has(runId)) return 'moving';
    const child = read.get(parent.on);
    const stopped = (how: string) => ({
      why: `its run '${runId}' is parked at '${parent.node}' on a child run that ${how}, so nothing will resume it, between two steps.`,
    });
    // Between a child's end and the resume of the run parked on it, the
    // engine has not claimed the parent's pause yet: the state stands only
    // where the judgement before read it too ({@link stoodState}).
    const ended = () => (stands(stoodState('on_ended', runId, parent.on)) ? stopped('has ended') : 'moving' as const);
    if (!child) return settled.has(parent.on) ? ended() : 'unread';
    switch (child.answer) {
      case 'no_row': return ended();
      case 'foreign': return child.over ? ended() : 'moving';
      case 'own_node': return 'still';
      case 'waits': {
        const says = this.waitingRun(parent.on, read, settled, stands, new Set([...above, runId]));
        return typeof says === 'string' ? says : stopped('will not go on');
      }
      case 'read':
        if (child.over) return ended();
        return child.stopped ? stopped('will not go on') : 'moving';
      default: return 'moving';
    }
  }

  /**
   * [ADR-0162 D5, Execution item 8] One run of an approval's tree, for
   * {@link readCarryingRun}: whether it can be read and is still, whether it
   * is parked between two steps or at the latest request's own node, whether
   * it is over (a terminal status) and ended between two steps, and the
   * child runs to read next. `item`: the run is an item run of a `map` that
   * is not the run of a request of the approval; one that carries a record
   * other than the approval's is `foreign`: it is not followed, and only
   * whether it has ended is read.
   */
  private async readApprovalRun(
    runId: string,
    at: { stamp: readonly StampedNode[]; lastOpened: number; aged: boolean; stands: (state: string) => boolean; item: boolean; latest: any; approval: readonly any[] },
  ): Promise<ApprovalRunRead> {
    const log: { cut?: string } = {};
    const one = await this.placeApprovalRun(runId, at, log);
    return log.cut !== undefined && 'children' in one ? { ...one, cut: log.cut } : one;
  }

  /** The body of {@link readApprovalRun}; `log.cut` is set where the run's step log is cut ({@link stepLogCut}). */
  private async placeApprovalRun(
    runId: string,
    at: { stamp: readonly StampedNode[]; lastOpened: number; aged: boolean; stands: (state: string) => boolean; item: boolean; latest: any; approval: readonly any[] },
    log: { cut?: string },
  ): Promise<ApprovalRunRead> {
    const { stamp, lastOpened, aged, stands, item, latest, approval } = at;
    const automation = this.automation!;
    let run: {
      status?: string; flowName?: string; completedAt?: string; trigger?: { object?: string; recordId?: string }; steps?: unknown;
      summary?: { nodes?: ReadonlyArray<{ runs?: number; skipped?: number }>; detailOmitted?: boolean };
    } | null;
    try {
      run = await automation.getRun!(runId, { strict: true });
    } catch (err: any) {
      return { answer: 'undetermined', why: `the run '${runId}' could not be read (${err?.message ?? err}).` };
    }
    if (!run) return { answer: 'no_row' };
    if (item) {
      const object = run.trigger?.object;
      const record = run.trigger?.recordId;
      if (record != null && record !== '' && (String(record) !== String(latest.record_id) || (object != null && String(object) !== String(latest.object_name)))) {
        return { answer: 'foreign', over: typeof run.status === 'string' && TERMINAL_RUN_STATUSES.has(run.status) };
      }
    }
    const status = typeof run.status === 'string' ? run.status : '';
    if (!status) return { answer: 'undetermined', why: `the run '${runId}' reports no status.` };
    if (ADVANCING_RUN_STATUSES.has(status)) {
      return { answer: 'undetermined', why: `the run '${runId}' is ${status}, so another process may be advancing it.` };
    }
    const flow = typeof run.flowName === 'string' ? run.flowName : undefined;
    const steps = (Array.isArray(run.steps) ? run.steps : []) as RunStepRead[];
    log.cut = stepLogCut(run, steps, TERMINAL_RUN_STATUSES.has(status));
    const speaks = log.cut === undefined;
    let children = childRunsOf(steps, REACHED_AN_END.has(status), undefined, speaks, run.completedAt);

    // A failure the flow routed, at the top level of the run, on a node of
    // the set, after which no request of the approval opened. Read for a
    // paused run as for an ended one: a failure routed to a pause outside
    // the set ended the approval as surely as one routed to an end.
    // [#38988, N5] Of the steps the run logged by its end, as the stop reading
    // ({@link loggedAfterEnd}): a failure another branch of a fan-out logged
    // after the run had ended is no failure the flow went on from. Such a
    // branch was open at the end, which the fan-out judge reads below. A
    // paused run has no end, and every step it logged is read.
    const ended = instantOf(run.completedAt);
    const routedFailure = (stop: string | undefined) => steps.find((s) => s?.status === 'failure'
      && !loggedAfterEnd(s, ended)
      && !s.parentNodeId
      && typeof s.nodeId === 'string'
      && s.nodeId !== stop
      && standsBetweenSteps(stamp, flow, s.nodeId)
      && !(instantOf(s.startedAt) < lastOpened));
    const routedWhy = (s: RunStepRead) => `its node '${String(s.nodeId)}' failed between two steps, and the flow went on without asking the next step.`;

    if (status === 'paused') {
      let parked: { nodeId?: string; flowName?: string; correlation?: string } | undefined;
      try {
        parked = await automation.suspensionOf?.(runId);
      } catch (err: any) {
        return { answer: 'undetermined', why: `where the run '${runId}' is parked could not be read (${err?.message ?? err}).` };
      }
      if (!parked?.nodeId) {
        // What a run the engine is advancing reads as, too: its pause is
        // consumed, and it has not parked again or ended. It has stopped
        // only where the judgement before read it so as well (S14).
        if (!stands(stoodState('pause_gone', runId))) {
          return {
            answer: 'undetermined',
            why: aged
              ? `the run '${runId}' reports paused, and no pause of it can be found; the judgement before this one did not read the same, so a process may be resuming it, and the next judgement places it if it still reads so.`
              : `the run '${runId}' reports paused, and no pause of it can be found.`,
          };
        }
        const stop = stopOf(steps, 'failed');
        const routed = routedFailure(stop);
        if (routed) return { answer: 'read', over: false, stopped: true, endedWhy: routedWhy(routed), children };
        return {
          answer: 'read', over: false, stopped: true, children,
          ...(stop && standsBetweenSteps(stamp, flow, stop)
            ? { endedWhy: `its run '${runId}' reports paused at a pause that is gone, so it will not go on, between two steps.` }
            : {}),
        };
      }
      // The run did not go on past the node it is parked at.
      children = childRunsOf(steps, false, parked.nodeId, speaks);
      // [ruling B2 on #37767] The latest request's own run, still parked at
      // the node its decision was recorded on: the run was not resumed.
      if (String(runId) === String(latest.flow_run_id ?? '') && parked.nodeId === String(latest.flow_node_id ?? '')) {
        return { answer: 'own_node', flow: parked.flowName ?? flow, children };
      }
      if (standsBetweenSteps(stamp, parked.flowName ?? flow, parked.nodeId)) {
        // Parked between two steps. On a child run, it says what the child
        // says, and the walk reads the child ({@link waitingRun}); on
        // anything else, a step can still follow.
        const correlation = typeof parked.correlation === 'string' ? parked.correlation : '';
        const child = childOfCorrelation(correlation);
        return child
          ? { answer: 'waits', on: child, item: correlation.startsWith('map:'), node: parked.nodeId, children }
          : { answer: 'in_progress', children };
      }
      // Parked outside the set (M3 of 7255916895): a routed failure before
      // the pause still ended the approval between two steps.
      const routed = routedFailure(undefined);
      return { answer: 'read', over: false, children, ...(routed ? { endedWhy: routedWhy(routed) } : {}) };
    }
    if (!TERMINAL_RUN_STATUSES.has(status)) {
      return { answer: 'undetermined', why: `the run '${runId}' reports the status '${status}', which the plugin does not place.` };
    }

    const stop = stopOf(steps, status, run.completedAt);
    const routed = routedFailure(stop);
    if (routed) {
      return { answer: 'read', over: true, endedWhy: routedWhy(routed), endedAt: typeof routed.startedAt === 'string' ? routed.startedAt : undefined, children };
    }
    // A run that ended before the approval's latest request opened did not
    // stop it: the approval went on.
    const answered = ended < lastOpened;
    const endedAt = typeof run.completedAt === 'string' ? run.completedAt : undefined;
    // [#38988 item 3, maintainer ruling 7329430078] A run that ended without
    // completing, a refusing `end` included, while a branch of a fan-out from
    // which a step can still follow had not finished: the approval ended
    // between two steps (approval-fanout-judge.ts).
    //
    // [#38988, S5 of delta review 7333739245] Where the body cannot be read,
    // a branch that has logged nothing since the end is not seen, so the
    // answer is that it cannot be told (`BLIND`), never nothing open.
    const openBranch = async (): Promise<string | typeof BLIND | undefined> => {
      if (status === 'completed' || answered) return undefined;
      const body = await runFlowBody(automation, flow);
      const open = openBranchAtEnd({
        steps, late: (s) => loggedAfterEnd(s, ended), body, takenLabel: approvalStepLabels(approval, runId),
        standsBetween: (node) => standsBetweenSteps(stamp, flow, node),
      });
      return open === undefined && !flowBodyReadable(body) ? BLIND : open;
    };
    // The rule for a run that cannot be read (rulings A3 and B2 on #37767):
    // within the age bound nothing is concluded; past it, and where the
    // judgement before read the same ({@link stoodState}), the run has
    // stopped at the step last decided, and a step that can follow it was
    // not asked.
    const blind = (): ApprovalRunRead => {
      const what = `its run '${runId}' ended ${status}, and the flow it ran cannot be read, so whether a branch of it from which a step can follow was still open cannot be told`;
      const stood = stands(stoodState('body', runId));
      if (!aged) return { answer: 'undetermined', why: `${what}; within the age bound nothing is concluded from it.` };
      if (!stood) {
        return { answer: 'undetermined', why: `${what}; the judgement before this one did not read the same, and the next judgement places it if it still reads so.` };
      }
      const step = String(latest.flow_node_id ?? latest.current_step ?? '');
      return step && standsBetweenSteps(stamp, flowNameOfProcess(latest.process_name) ?? flow, step)
        ? { answer: 'read', over: true, children, endedWhy: `${what}; past the age bound it has stopped at the step '${step}' last decided, between two steps.`, ...(endedAt ? { endedAt } : {}) }
        : { answer: 'read', over: true, children };
    };
    if (REACHED_AN_END.has(status)) {
      // [Seat's confirmed reading of ruling 7329430078] On the refused arm
      // only: a run refused after the latest request was rejected keeps
      // `rejected`, an approver's decision rather than an approval with an
      // approver missing. The guard is not on the failed, cancelled and timed
      // out arms below: there a stop between two steps already put a rejected
      // approval back before the fan-out judge, and the judge keeps that.
      const open = latest?.status === 'rejected' ? undefined : await openBranch();
      if (open === BLIND) return blind();
      return { answer: 'read', over: true, children, ...(open !== undefined ? { endedWhy: openBranchWhy(runId, status, open), endedAt } : {}) };
    }
    if (!stop) {
      return { answer: 'read', over: true, children, ...(answered ? {} : { endedWhy: `its run '${runId}' ended ${status}, at a node the plugin cannot place.`, endedAt }) };
    }
    if (!answered && standsBetweenSteps(stamp, flow, stop)) {
      return { answer: 'read', over: true, endedWhy: `its run '${runId}' ended ${status} at node '${stop}', between two steps.`, endedAt, children };
    }
    const open = await openBranch();
    if (open === BLIND) return blind();
    if (open !== undefined) return { answer: 'read', over: true, endedWhy: openBranchWhy(runId, status, open), endedAt, children };
    return { answer: 'read', over: true, children };
  }

  /**
   * [ADR-0162 Execution item 8, ruling A3 on #37767] Keep `kept` on
   * `latest`'s snapshot ({@link RUNS_READ_KEY}), where it differs from what
   * the approval kept; `latest` is updated in place, so a later write of its
   * snapshot in the same judgement carries it.
   *
   * The reading is a cache of what the runs showed, and the snapshot also
   * holds facts other writers leave between this judgement's read of the row
   * and this write: the note that a later step could not open
   * (`__laterStepNotOpened`) and the journal of a failed resume
   * (`__strandedContinuation`). So it writes its own key only, onto the
   * snapshot read again just before the write, and the write is conditional:
   * it lands only while the column still reads what the key was set on. A
   * write that finds the column changed reads it again, at most
   * {@link KEEP_RUNS_READ_ATTEMPTS} times. It can therefore not write a
   * stale snapshot over another writer's note, whenever that note lands.
   *
   * Best-effort: a reading that is not kept leaves the runs to be read
   * again, and leaves on the request the reading kept before it, its states
   * included ({@link stoodState}). The next judgement stands on that
   * earlier reading, which is not the one before it: where it holds the
   * same state for the same run, the run is placed on it; where it holds
   * none, nothing is placed. So an approval whose reading is never kept is
   * held with no end (N29 of delta review 7270552441). The condition of the
   * write is the column as read just before it, so of two judgements at
   * once the one that read first can write last. It answers whether `kept`
   * is on the approval's rows now, which a judgement that relies on the
   * next one reading on from it asks ({@link readCarryingRun}); the
   * judgement that places a state does not ask.
   */
  private async keepRunsRead(latest: any, approval: readonly any[], kept: RunsRead | undefined): Promise<boolean> {
    if (!kept || !latest?.id) return false;
    if (sameRunsRead(runsReadOf(approval), kept)) return true;
    try {
      for (let attempt = 0; attempt < KEEP_RUNS_READ_ATTEMPTS; attempt++) {
        const rows = await this.engine.find('sys_approval_request', {
          where: { id: latest.id }, fields: ['id', 'node_config_json'], limit: 1, context: SYSTEM_CTX,
        });
        const current: any = Array.isArray(rows) ? rows[0] : undefined;
        if (!current) return false;
        const before: unknown = current.node_config_json;
        const node_config_json = JSON.stringify({ ...parseJson<Record<string, unknown>>(before, {}), [RUNS_READ_KEY]: kept });
        // The predicate form: the engine answers how many rows it wrote.
        const landed = await this.engine.update('sys_approval_request', { node_config_json }, {
          where: { id: latest.id, node_config_json: typeof before === 'string' ? before : { $null: true } },
          multi: true, context: SYSTEM_CTX,
        });
        if (Number(landed) > 0) {
          latest.node_config_json = node_config_json;
          return true;
        }
      }
      this.logger?.warn?.('[approvals] could not keep what was read of an approval\'s runs: its request\'s snapshot kept changing under the write; the next judgement reads them again', {
        request: latest.id,
      });
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not keep what was read of an approval\'s runs; the next judgement reads them again', {
        request: latest.id, error: err?.message ?? String(err),
      });
    }
    return false;
  }

  /**
   * [ADR-0162 Execution item 8, ruling A3 on #37767] What a request that is
   * opening keeps of its approval's runs: what the plugin can read from the
   * run that carries the record, the request's own run and the runs the
   * approval kept as open, down the child runs their steps name, kept by the
   * rule every reading keeps by ({@link runsReadAfter}): a run is kept as
   * ended only once every child it names is. Every failure before this
   * opening is answered by it, so none is kept. A run being advanced is read
   * from what it logged when it last paused, so the run opening the
   * approval's first request, which has logged nothing yet, is read at the
   * first door. `undefined` where nothing is kept. Best-effort and never
   * throws: a run it cannot read is read at the next door.
   */
  private async runsReadAtOpening(row: {
    root_run_id?: unknown; record_run_id?: unknown; flow_run_id?: unknown; object_name?: unknown; record_id?: unknown;
  }): Promise<RunsRead | undefined> {
    const rootId = String(row.record_run_id ?? row.root_run_id ?? '');
    if (!rootId || !row.root_run_id || typeof this.automation?.getRun !== 'function') return undefined;
    try {
      const approval: any[] = (await this.engine.find('sys_approval_request', {
        where: { root_run_id: row.root_run_id, object_name: row.object_name, record_id: row.record_id },
        fields: ['id', 'flow_run_id', 'node_config_json'], limit: 500, context: SYSTEM_CTX,
      })) ?? [];
      const prior = runsReadOf(approval);
      const settled = new Set(prior.ended);
      const ownRuns = new Set([...approval.map((r) => String(r?.flow_run_id ?? '')), String(row.flow_run_id ?? '')].filter(Boolean));
      const found = noRunsFound();
      const queue: ChildRunRef[] = [{ id: rootId, item: false, passed: false }];
      if (row.flow_run_id && String(row.flow_run_id) !== rootId) queue.push({ id: String(row.flow_run_id), item: false, passed: false });
      for (const id of prior.open) queue.push({ id, item: false, passed: false });
      const seen = new Set<string>();
      while (queue.length > 0 && seen.size < MAX_RUNS_READ_PER_APPROVAL) {
        const { id, item, passed } = queue.shift()!;
        if (passed) found.passed.add(id);
        if (seen.has(id) || settled.has(id)) continue;
        seen.add(id);
        let run: { status?: string; completedAt?: string; trigger?: { object?: string; recordId?: string }; steps?: unknown;
          summary?: { nodes?: ReadonlyArray<{ runs?: number; skipped?: number }>; detailOmitted?: boolean };
        } | null;
        try {
          run = await this.automation.getRun(id, { strict: true });
        } catch {
          continue;
        }
        if (!run) {
          found.noRow.add(id);
          continue;
        }
        const record = run.trigger?.recordId;
        const status = typeof run.status === 'string' ? run.status : '';
        if (item && !ownRuns.has(id) && record != null && record !== ''
          && (String(record) !== String(row.record_id) || (run.trigger?.object != null && String(run.trigger.object) !== String(row.object_name)))) {
          // An item run of another record is kept as ended once it has ended.
          if (TERMINAL_RUN_STATUSES.has(status)) found.foreign.add(id);
          continue;
        }
        const steps = (Array.isArray(run.steps) ? run.steps : []) as RunStepRead[];
        // A cut log names its children in part and speaks for none: its run is not kept as ended.
        const whole = stepLogCut(run, steps, TERMINAL_RUN_STATUSES.has(status)) === undefined;
        const children = childRunsOf(steps, REACHED_AN_END.has(status), undefined, whole, run.completedAt);
        if (whole) found.childrenOf.set(id, children.map((c) => c.id));
        if (TERMINAL_RUN_STATUSES.has(status)) found.terminal.add(id);
        queue.push(...children);
      }
      const kept = runsReadAfter(prior, found, undefined);
      return kept.ended.length === 0 && kept.open.length === 0 ? undefined : kept;
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read an approval\'s runs as its request opened; the next door reads them', {
        error: err?.message ?? String(err),
      });
      return undefined;
    }
  }

  /**
   * [ADR-0162 D5, Execution item 8] Abandon an approval whose run ended
   * between two steps, for its record, once no request of it is open. The
   * decisions already made stay on their requests, with who decided and when.
   *
   *  1. The approval is marked abandoned on its latest request (`__abandoned`
   *     on its snapshot), first, so that the door that continues a restored
   *     run refuses it however far the rest gets ({@link continueRestoredRun}).
   *  2. The mirror writes what an abandoned approval leaves, by item 7's
   *     order ({@link abandonedValueOnClosingField}): `recalled` where the
   *     field declares it and the object does not close on it, otherwise the
   *     value at submit, the default or empty, never a closed value. Where a
   *     request of another approval is pending or returned on the record and
   *     mirrors onto the same field, it writes nothing: the field is that
   *     approval's now.
   *  3. A line with no actor on the latest request's timeline says that the
   *     approval did not go on, why, and what the record was put back to.
   *  4. The submitter is told, and submits again.
   *
   * The marks are cleared where the put-back landed or nothing was to be
   * written; a put-back a rule or a hook of the app refused is reported by the
   * mirror and leaves them, for the reconciler to try again.
   */
  private async abandonApproval(latest: any, marked: readonly any[], field: string, why: string): Promise<void> {
    const now = this.clock.now().toISOString();
    const object = String(latest.object_name);
    const recordId = String(latest.record_id);
    const org = latest.organization_id ?? null;
    const step = latest.flow_node_id ?? latest.current_step ?? null;

    const snapshot = parseJson<Record<string, unknown>>(latest.node_config_json, {});
    await this.engine.update('sys_approval_request', {
      id: latest.id, updated_at: now,
      node_config_json: JSON.stringify({ ...snapshot, [ABANDONED_KEY]: { at: now, reason: why } }),
    }, { context: SYSTEM_CTX });

    let other: any;
    try {
      const open = await this.engine.find('sys_approval_request', {
        where: { object_name: object, record_id: recordId, status: { $in: ['pending', 'returned'] } },
        limit: 50, context: SYSTEM_CTX,
      });
      for (const r of Array.isArray(open) ? open : []) {
        if (String(r?.root_run_id ?? '') === String(latest.root_run_id ?? '')) continue;
        if (parseJson<ApprovalNodeConfig>(r?.node_config_json, { approvers: [] } as any).approvalStatusField !== field) continue;
        // A returned request is open only in its revise window: no later
        // request of its approval on the record (a resubmitted round stays
        // `returned`).
        if (r.status === 'returned') {
          const later = await this.engine.find('sys_approval_request', {
            where: r.root_run_id
              ? { root_run_id: r.root_run_id, object_name: object, record_id: recordId, created_at: { $gt: r.created_at } }
              : { flow_run_id: r.flow_run_id, object_name: object, record_id: recordId, created_at: { $gt: r.created_at } },
            fields: ['id'], limit: 1, context: SYSTEM_CTX,
          });
          if (Array.isArray(later) && later.length > 0) continue;
        }
        other = r;
        break;
      }
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read whether another approval is open on the record of an abandoned one; the put-back goes ahead', {
        request: latest.id, object, record: recordId, error: err?.message ?? String(err),
      });
    }

    let refusal: MirrorRefusal | undefined;
    let left: string;
    if (other) {
      left = `The record's ${field} was left as it is: the request '${String(other.id)}' of another approval is open on it.`;
    } else {
      refusal = await this.mirrorStatusField(
        object, recordId, field, 'recalled', null, org,
        { payloadJson: latest.payload_json }, { request: latest, step },
      );
      if (refusal) {
        left = `The record's ${field} could not be put back: ${refusal.message}`;
      } else {
        let value: unknown;
        try {
          const rows = await this.engine.find(object, { where: { id: recordId }, fields: ['id', field], limit: 1, context: SYSTEM_CTX });
          value = Array.isArray(rows) ? rows[0]?.[field] : undefined;
        } catch { value = undefined; }
        left = value == null || value === ''
          ? `The record's ${field} was put back to empty.`
          : `The record's ${field} was put back to '${String(value)}'.`;
      }
    }

    try {
      // A put-back the reconciler tries again leaves its line once.
      if (!(await this.hasTimelineLine(String(latest.id), abandonedNoteText(why, left)))) {
        await this.engine.insert('sys_approval_action', await this.actionRow(latest, {
          id: uid('aact'), request_id: latest.id, organization_id: org,
          step_name: step, step_index: 0, action: 'comment',
          actor_id: null,
          comment: abandonedNoteText(why, left),
          created_at: now,
        }), { context: SYSTEM_CTX });
      }
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not note an abandoned approval on its request timeline', {
        request: latest.id, error: err?.message ?? String(err),
      });
    }
    this.logger?.warn?.(
      `[approvals] the approval of ${object}/${recordId} ended between two steps and was abandoned: ${why} ${left} `
      + 'The decisions already made stay on their requests; the submitter was told, and submits again.',
      { request: latest.id, object, record: recordId, field },
    );

    if (latest.submitter_id) {
      try {
        await this.notify({
          topic: ABANDONED_APPROVAL_TOPIC,
          organizationId: org,
          audience: [String(latest.submitter_id)],
          source: { object: 'sys_approval_request', id: String(latest.id) },
          dedupKey: `approval-abandoned-${String(latest.id)}`,
          about: { object, recordId },
          text: (subject) => approvalNotificationText({
            title: 'approvalAbandonedTitle', body: 'approvalAbandonedBody', params: subject,
          }),
        });
      } catch (err: any) {
        this.logger?.warn?.('[approvals] could not tell the submitter of an abandoned approval', {
          request: latest.id, error: err?.message ?? String(err),
        });
      }
    }

    if (!refusal) await this.clearMarks(marked);
  }

  /**
   * [ADR-0162 Execution item 8, ruling B2 on #37767] Cancel the run of an
   * approval that was abandoned while the run stood parked at the step its
   * decision was recorded on, and the runs above it that wait on it, up to
   * the run that carries the record, deepest first: nothing resumes the
   * approval on a record that was put back.
   *
   * The chain goes through a `map` as through a `subflow`. A `map` between
   * the run that carries the record and the parked run has items that are
   * not records, so its items are steps of this one approval: the batch is
   * cancelled with its item, and is not woken to start the next item, which
   * would open a step of the abandoned approval. (A batch whose items are
   * records sits above the run that carries the record, and is not in the
   * chain.)
   *
   * A cancel that fails is logged; the approval stays abandoned, and the
   * door that continues a restored run refuses it.
   */
  private async cancelStoppedRun(latest: any, runId: string, why: string): Promise<void> {
    if (typeof this.automation?.cancelRun !== 'function') {
      this.logger?.warn?.('[approvals] no automation engine in this process can cancel the run of an abandoned approval; it stays parked', {
        request: latest?.id, run: runId,
      });
      return;
    }
    const chain = await this.voidedRunChain(
      String(latest.id), runId, latest.record_run_id ? String(latest.record_run_id) : undefined,
      'whose approval was abandoned when its run did not go on',
      { throughMap: true },
    );
    const reason = `the approval of request ${String(latest.id)} was abandoned: ${why}`;
    for (const id of [...chain].reverse()) {
      try {
        await this.automation.cancelRun(id, reason);
      } catch (err: any) {
        this.logger?.warn?.('[approvals] could not cancel a run of an abandoned approval; it may stay parked', {
          request: latest.id, run: id, error: err?.message ?? String(err),
        });
        return;
      }
    }
  }

  /**
   * [ADR-0162 Execution item 8, ruling B2 on #37767] Tell the organization's
   * administrators that the approval of `latest`'s record was decided at its
   * last step and its outcome written, while its flow could not be seen
   * through to its end after that step, so the flow's nodes after it may not
   * have run: the run did not go on, has no row, or could not be read in full
   * (a cut step log, a tree of more runs than the judgements read). The
   * notice asks for a check and states no failure (N19 of contract review
   * 7266979193). The run's pause, where it has one, is left for an operator
   * to continue or cancel.
   * Sent once per request, and only on the pass whose outcome write landed
   * (ruling 3 on #37767).
   */
  private async reportFlowNotContinued(latest: any, why: string): Promise<void> {
    const object = String(latest.object_name);
    const recordId = String(latest.record_id);
    const org = latest.organization_id ?? null;
    this.logger?.warn?.(
      `[approvals] the approval of ${object}/${recordId} was decided at its last step, and its outcome was written, but `
      + `${why} The flow's nodes after that step may not have run; the organization's administrators were told.`,
      { request: latest.id, object, record: recordId, run: latest.flow_run_id ?? null },
    );
    try {
      const admins = await this.organizationAdministrators(org);
      if ('ids' in admins && admins.ids.length) {
        await this.notify({
          topic: FLOW_NOT_CONTINUED_TOPIC,
          organizationId: org,
          audience: admins.ids,
          source: { object: 'sys_approval_request', id: String(latest.id) },
          dedupKey: `approval-flow-not-continued-${String(latest.id)}`,
          about: { object, recordId },
          text: (subject) => approvalNotificationText({
            title: 'approvalFlowNotContinuedTitle', body: 'approvalFlowNotContinuedBody', params: subject,
          }),
        });
      } else if ('failure' in admins) {
        this.logger?.warn?.('[approvals] could not read the organization\'s administrators to tell them a flow could not be seen through to its end after its last step', {
          request: latest.id, organizationId: org, error: admins.failure,
        });
      }
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not tell the organization\'s administrators that a flow could not be seen through to its end after its last step', {
        request: latest.id, error: err?.message ?? String(err),
      });
    }
  }

  /**
   * [ADR-0162 Execution item 8] Clear the mark on `rows`, one keyed update
   * each: the approval they belong to has been judged, or their requests'
   * approval has moved on, or a writer abandoned it. Best-effort: a mark that
   * stays is judged again by the reconciler, which writes nothing twice.
   */
  private async clearMarks(rows: readonly any[]): Promise<void> {
    for (const r of rows) {
      if (!isMarked(r)) continue;
      try {
        await this.engine.update('sys_approval_request', { id: r.id, unjudged_since: null }, { context: SYSTEM_CTX });
      } catch (err: any) {
        this.logger?.warn?.('[approvals] could not clear the mark on a judged request; the reconciler judges it again', {
          request: r.id, error: err?.message ?? String(err),
        });
      }
    }
  }

  /**
   * [ADR-0162 Execution item 8] Whether `requestId`'s timeline already holds a
   * comment that reads `comment`, a sentence only the platform writes: a
   * write the reconciler tries again on each pass reports its failure once.
   * A read that fails answers `false`, and the line is left again.
   */
  private async hasTimelineLine(requestId: string, comment: string): Promise<boolean> {
    try {
      const rows = await this.engine.find('sys_approval_action', {
        where: { request_id: requestId, action: 'comment', comment },
        fields: ['id'], limit: 1, context: SYSTEM_CTX,
      });
      return Array.isArray(rows) && rows.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * [ADR-0162 Execution item 8] Clear the marks on the requests of `row`'s
   * approval on its record other than `row` itself. A recall, an override and
   * the dead-run sweep abandon the approval at its open request, and the
   * marks its earlier decisions left would otherwise hold the record. A new
   * request of the approval, as it opens, ends the passage its earlier
   * decisions began. No-op for a request of an approval that was not stamped.
   */
  private async clearEarlierMarks(row: any): Promise<void> {
    if (stampOf(row) === undefined || !row?.root_run_id) return;
    try {
      const rows = await this.engine.find('sys_approval_request', {
        where: { root_run_id: row.root_run_id, object_name: row.object_name, record_id: row.record_id },
        fields: ['id', 'unjudged_since'], limit: 500, context: SYSTEM_CTX,
      });
      await this.clearMarks((Array.isArray(rows) ? rows : []).filter((r: any) => String(r.id) !== String(row.id)));
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read the marks of an approval\'s earlier requests; the reconciler judges them', {
        request: row?.id, error: err?.message ?? String(err),
      });
    }
  }

  /**
   * [ADR-0162 D5, Execution item 8] An abandoned approval does not go on.
   * Refuse {@link continueRestoredRun} for a request of an approval the door
   * or the reconciler marked abandoned on its record: an operator who put a
   * failed run's pause back would otherwise open the next step on a document
   * that has since been put back, and perhaps submitted again. The operator
   * cancels the restored run instead. A read that fails refuses as well: the
   * continuation is a repair, and it waits for a store that answers.
   */
  private async refuseAbandonedContinuation(raw: any, requestId: string): Promise<void> {
    if (stampOf(raw) === undefined || !raw?.root_run_id) return;
    const rows = await this.engine.find('sys_approval_request', {
      where: { root_run_id: raw.root_run_id, object_name: raw.object_name, record_id: raw.record_id },
      fields: ['id', 'node_config_json'], limit: 500, context: SYSTEM_CTX,
    });
    const abandoned = (Array.isArray(rows) ? rows : []).find((r: any) =>
      parseJson<Record<string, unknown>>(r?.node_config_json, {})[ABANDONED_KEY] !== undefined);
    if (!abandoned) return;
    const runId = String(raw.flow_run_id ?? '');
    throw new Error(
      `INVALID_STATE: the approval of ${String(raw.object_name)}/${String(raw.record_id)} that request ${requestId} `
      + `belongs to was abandoned when its run ended between two steps (request '${String(abandoned.id)}'), and its `
      + `record was put back, so it does not go on. Cancel the restored run '${runId}' with the automation engine's `
      + `cancelRun('${runId}'); the submitter submits the record again.`,
    );
  }

  /**
   * [ADR-0162 Execution item 8] Who decided `request`: the actor of its last
   * `approve` or `reject` row, or `null` (a write with no actor) where none
   * names one, as for the SLA sweep's auto-decision.
   */
  private async deciderOf(request: any): Promise<string | null> {
    try {
      const rows = await this.engine.find('sys_approval_action', {
        where: { request_id: request.id, action: { $in: ['approve', 'reject'] } },
        orderBy: [{ field: 'created_at', order: 'desc' }],
        fields: ['id', 'actor_id'], limit: 1, context: SYSTEM_CTX,
      });
      const actor = Array.isArray(rows) ? rows[0]?.actor_id : undefined;
      return actor != null && String(actor) !== '' ? String(actor) : null;
    } catch {
      return null;
    }
  }

  /**
   * [ADR-0162 Execution item 8] Keep a durable note on the approval's latest
   * request on the record where a later step of it was reached and could not
   * open (an empty slate under `onEmptyApprovers: 'fail'`, another request
   * pending on the record, or any other failure of its opening), so that the
   * judgement of the approval does not depend on how the flow routed that
   * failure ({@link readCarryingRun}). A failure of the approval's first
   * request leaves no note: no request of it exists. Best-effort.
   */
  private async noteLaterStepNotOpened(
    input: { object: string; recordId: string; nodeId: string; rootRun?: ApprovalRootRun | null },
    failure: unknown,
  ): Promise<void> {
    const rootRunId = input.rootRun?.runId;
    if (!rootRunId) return;
    try {
      const rows = await this.engine.find('sys_approval_request', {
        where: { root_run_id: rootRunId, object_name: input.object, record_id: input.recordId },
        orderBy: [{ field: 'created_at', order: 'desc' }],
        limit: 1, context: SYSTEM_CTX,
      });
      const latest: any = Array.isArray(rows) ? rows[0] : undefined;
      if (!latest || stampOf(latest) === undefined) return;
      const now = this.clock.now().toISOString();
      const reason = String((failure as { message?: unknown } | undefined)?.message ?? failure).slice(0, 500);
      const snapshot = parseJson<Record<string, unknown>>(latest.node_config_json, {});
      await this.engine.update('sys_approval_request', {
        id: latest.id, updated_at: now,
        node_config_json: JSON.stringify({ ...snapshot, [LATER_STEP_NOT_OPENED_KEY]: { node: input.nodeId, at: now, reason } }),
      }, { context: SYSTEM_CTX });
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not note on the approval that a later step could not open; the run\'s own stop decides its judgement', {
        object: input.object, record: input.recordId, node: input.nodeId, error: err?.message ?? String(err),
      });
    }
  }

  /**
   * [ADR-0162 D5, Execution item 7 "The check"] Judge an approval at its first
   * request, and answer the between-two-steps set the request carries
   * (`between_steps_json`), or `null` where it carries none. Throws, with what
   * is missing, where the approval may not open.
   *
   * - **Placed by its root run.** The approval is the request's root run
   *   (ADR-0162 item 7, slice A). A request whose run hands no root run cannot
   *   be placed: it is not judged and carries no set. A request of an approval
   *   that already has one is a later request: it is not judged again, since
   *   refusing it would end the approval between two steps, and it carries the
   *   set its approval's first request was stamped with. A request opened on
   *   the record since the root run started that records no root run makes
   *   this one unplaceable too: not judged, no set.
   * - **Nothing read where nothing declares the key.** In an application where
   *   no object declares `closedStates`, the approval is not read.
   * - **Read whole.** The flow the root run was started on and every flow a
   *   `subflow` or a `map` names, to any depth ({@link judgeApprovalOpening}).
   *   An approval that cannot be read whole is refused.
   * - **Refused** where a step's mirror field is one the object closes on at a
   *   status of a request in flight and a condition of D5 fails, or where a
   *   step can act on an object that declares the key and the host runs no
   *   `job` service. The refusal is a `VALIDATION_FAILED`, whose sentence names
   *   the flow, the step, the object, the field and what is missing, in the
   *   run's locale where the plugin carries it ({@link openingRefusalText}).
   *   The node fails the run with it, which is what the submitter reads.
   */
  private async judgeOpening(
    input: {
      object: string; recordId: string; runId: string; nodeId: string;
      flowName?: string; flowKey?: string; runRoot?: boolean;
      rootRun?: ApprovalRootRun | null; locale?: string;
    },
    context: ExecutionContext,
  ): Promise<string | null> {
    const rootRun = input.rootRun;
    if (!rootRun?.runId) return null;

    // A later request of the same approval carries its first request's set.
    let earlier: any[];
    try {
      earlier = await this.engine.find('sys_approval_request', {
        where: { root_run_id: rootRun.runId },
        fields: ['id', 'between_steps_json', 'created_at'],
        orderBy: [{ field: 'created_at', order: 'asc' }],
        limit: 1, context: SYSTEM_CTX,
      });
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read whether a request is its approval\'s first; it opens unjudged and carries no between-two-steps set', {
        run: input.runId, rootRun: rootRun.runId, error: err?.message ?? String(err),
      });
      return null;
    }
    if (Array.isArray(earlier) && earlier[0]) {
      const stamp = earlier[0].between_steps_json;
      return typeof stamp === 'string' && stamp !== '' ? stamp : null;
    }
    // A request on the record since the root run started that records no root
    // run: the plugin cannot tell whether it was this approval's first.
    if (rootRun.startedAt) {
      try {
        const unplaced = await this.engine.find('sys_approval_request', {
          where: {
            object_name: input.object, record_id: input.recordId, root_run_id: null,
            created_at: { $gte: rootRun.startedAt },
          },
          fields: ['id'], limit: 1, context: SYSTEM_CTX,
        });
        if (Array.isArray(unplaced) && unplaced[0]) return null;
      } catch (err: any) {
        this.logger?.warn?.('[approvals] could not read the record\'s earlier requests; the request opens unjudged and carries no between-two-steps set', {
          run: input.runId, rootRun: rootRun.runId, error: err?.message ?? String(err),
        });
        return null;
      }
    }

    // Nothing is read in an application where no object declares the key.
    const declares = (object: string | null | undefined): boolean => {
      if (!object) return false;
      try { return closedValuesOf(this.engine.getSchema?.(object)) !== undefined; } catch { return false; }
    };
    let appDeclares: boolean;
    let listed: unknown[] | undefined;
    try { listed = this.engine.registry?.getAllObjects?.(); } catch { listed = undefined; }
    if (Array.isArray(listed)) appDeclares = listed.some((o) => closedValuesOf(o) !== undefined);
    else appDeclares = declares(input.object) || declares(rootRun.object);
    if (!appDeclares) return null;

    const judgement = await judgeApprovalOpening({
      rootFlow: await this.openingRootFlow(input, rootRun),
      rootFlowName: rootRun.flowName,
      rootObject: rootRun.object ?? null,
    }, {
      objectSchema: (name) => { try { return this.engine.getSchema?.(name); } catch { return undefined; } },
      calleeFlow: (name, callerKey) => this.openingCalleeFlow(name, callerKey),
      nodeDescriptor: (type) => {
        if (typeof this.automation?.getActionDescriptor !== 'function') return 'unread';
        try { return this.automation.getActionDescriptor(type); } catch { return 'unread'; }
      },
      hostRunsReconciler: this.sweepClockScheduled,
    });
    if (judgement.gaps.length > 0) {
      const locale = input.locale ?? (context as { locale?: string } | undefined)?.locale;
      this.logger?.warn?.(gapsAreAboutTheField(judgement.gaps)
        ? '[approvals] an approval was refused at its first request: the record\'s object closes on its approval field and the approval cannot show it in progress (ADR-0162 D5)'
        : '[approvals] an approval was refused at its first request: it can act on an object that declares closedStates, and this host runs no job service or a flow it runs could not be read (ADR-0162 D5)', {
        object: input.object, record: input.recordId, run: input.runId, rootRun: rootRun.runId,
        gaps: judgement.gaps.map((g) => g.kind),
      });
      throw new Error(`VALIDATION_FAILED: ${openingRefusalText(judgement.gaps, { object: input.object, record: input.recordId }, locale)}`);
    }
    if (!judgement.touchesClosedStates) return null;
    return JSON.stringify(judgement.between);
  }

  /**
   * [ADR-0162 Execution item 7] The flow the approval's root run was started
   * on, by the key the engine files it under: the request's own run's key
   * where that run is the root, else the key the root run is parked under
   * (it is parked at the `subflow` or the `map` that started this run), else
   * the bare name. `null` where none can be read.
   */
  private async openingRootFlow(
    input: { flowName?: string; flowKey?: string; runRoot?: boolean },
    rootRun: ApprovalRootRun,
  ): Promise<OpeningFlow | null> {
    const automation = this.automation;
    if (!automation) return null;
    const byKey = (key: string | undefined): any => {
      if (!key || typeof automation.getRunFlow !== 'function') return null;
      try { return automation.getRunFlow({ flowName: key }); } catch { return null; }
    };
    try {
      let key: string | undefined = input.runRoot ? (input.flowKey ?? input.flowName) : undefined;
      if (!key) {
        try { key = (await automation.suspensionOf?.(rootRun.runId))?.flowName; } catch { key = undefined; }
      }
      const body = byKey(key) ?? (typeof automation.getFlow === 'function' ? await automation.getFlow(rootRun.flowName) : null);
      if (!body || typeof body !== 'object') return null;
      return { key: key ?? rootRun.flowName, body };
    } catch {
      return null;
    }
  }

  /**
   * [ADR-0162 Execution item 7] The flow a `subflow` or a `map` of the flow
   * filed under `callerKey` names as `name`: the one flow of a name one
   * package holds (or none does), and for a name two packages hold, the
   * caller's own package's slot. `null` where that cannot be read, which
   * makes the approval one that cannot be read whole.
   */
  private async openingCalleeFlow(name: string, callerKey: string): Promise<OpeningFlow | null> {
    const automation = this.automation;
    if (!automation) return null;
    try {
      const slots = typeof automation.getFlowSlots === 'function' ? automation.getFlowSlots(name) : [];
      if (slots.length > 1) {
        const pkg = this.flowPackageOf(callerKey);
        if (!pkg || typeof automation.getFlowSlot !== 'function') return null;
        const body = automation.getFlowSlot(pkg, name);
        const key = automation.flowSlotKey?.(pkg, name) ?? name;
        return body && typeof body === 'object' ? { key, body } : null;
      }
      const body = typeof automation.getFlow === 'function' ? await automation.getFlow(name) : null;
      return body && typeof body === 'object' ? { key: name, body } : null;
    } catch {
      return null;
    }
  }

  /**
   * [ADR-0162 Execution item 8] Whether `row` is its approval's first request on
   * its record: no other request on the record names the same approval. The
   * approval is the request's root run (`root_run_id`, ADR-0162 Execution item
   * 7), or its own run where no root run was recorded. A later step, a later
   * round of a resubmitted step and a step of a `subflow` child all share it.
   *
   * A read that fails answers "not the first": the refusal is then reported and
   * the request stays open on an open value, where the other answer would fail
   * the run between two steps on a guess.
   */
  private async isFirstRequestOfApproval(row: any): Promise<boolean> {
    const approval = row?.root_run_id ? { root_run_id: row.root_run_id } : { flow_run_id: row?.flow_run_id };
    try {
      const rows = await this.engine.find('sys_approval_request', {
        where: { object_name: row.object_name, record_id: row.record_id, ...approval },
        fields: ['id'], limit: 2, context: SYSTEM_CTX,
      });
      return !(Array.isArray(rows) ? rows : []).some((r: any) => String(r?.id) !== String(row.id));
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read whether a request is its approval\'s first; a refused status write is reported, not refused', {
        request: row?.id, error: err?.message ?? String(err),
      });
      return false;
    }
  }

  /**
   * [ADR-0162 D5] An approval's first request whose `pending` a rule or a hook
   * of the app refused, on a field the object closes on: the row is voided
   * with the status the platform already has for that, `cancelled`, the
   * approvers' index is emptied so that nobody's inbox lists it, and its
   * timeline carries the refusal. The caller then fails the run at this step
   * with the refusal's own message, which is what the submitter reads; the
   * record keeps the value it held.
   */
  private async voidRefusedOpening(row: any, refusal: MirrorRefusal, requestOrg: string | null | undefined): Promise<void> {
    const now = this.clock.now().toISOString();
    await this.engine.update('sys_approval_request', {
      id: row.id, status: 'cancelled', pending_approvers: null, pending_approver_labels: null,
      completed_at: now, updated_at: now,
    }, { context: SYSTEM_CTX });
    await this.syncApproverIndex(row.id, [], requestOrg ?? null, now);
    await this.engine.insert('sys_approval_action', await this.actionRow(row, {
      id: uid('aact'), request_id: row.id, organization_id: requestOrg ?? null,
      step_name: row.current_step ?? null, step_index: 0, action: 'comment',
      actor_id: null,
      comment: refusedMirrorNoteText('pending', refusal.message),
      created_at: now,
    }), { context: SYSTEM_CTX });
    this.logger?.warn?.(
      `[approvals] the approval of ${row.object_name}/${row.record_id} did not open: a rule or a hook of the app `
      + `refused its status 'pending' (${refusal.message}), so the request was voided and the run fails at this step.`,
      { request: row.id, object: row.object_name, record: row.record_id, error: refusal.message },
    );
  }

  /**
   * [ADR-0162 D5, Execution item 8] Report a write of the status mirror that a
   * rule or a hook of the app refused, on a field the object closes on. Three
   * things, each best-effort so that one failing does not hide the others:
   *
   *  - an `error` line: the record now reads a status its approval does not
   *    hold, nothing else looks broken, and the fix is the app's rule or hook;
   *  - a line with no actor on the request's timeline, carrying the refusal's
   *    own message, which everyone who can read the request sees;
   *  - a notice to the organization's administrators, who can change the rule
   *    ({@link organizationAdministrators}).
   */
  private async reportRefusedMirror(
    object: string,
    recordId: string,
    field: string,
    status: string,
    reason: string,
    about: MirrorRequestRef,
    requestOrg: string | null | undefined,
  ): Promise<void> {
    const request = about.request;
    const requestId = String(request?.id ?? '');
    this.logger?.error?.(
      `[approvals] the approval status '${status}' was NOT written to ${object}.${field} on record '${recordId}': `
      + `a validation rule, an option's visibleWhen or a hook of the app refused the write (${reason}). The object `
      + `closes on this field, so the record now reads a status its approval does not hold, and nothing else looks `
      + `broken. Change the rule or hook so that it admits the approval's status; request '${requestId}' holds the `
      + `decision, and its timeline and the organization's administrators were told.`,
      undefined,
      { object, record: recordId, field, value: status, request: requestId, error: reason },
    );
    const now = this.clock.now().toISOString();
    try {
      // The reconciler tries a refused write again on each pass: the line is
      // left once for one refusal.
      if (!(await this.hasTimelineLine(requestId, refusedMirrorNoteText(status, reason)))) {
        await this.engine.insert('sys_approval_action', await this.actionRow(request, {
          id: uid('aact'), request_id: requestId, organization_id: requestOrg ?? null,
          step_name: about.step ?? request?.current_step ?? null, step_index: 0, action: 'comment',
          actor_id: null,
          comment: refusedMirrorNoteText(status, reason),
          created_at: now,
        }), { context: SYSTEM_CTX });
      }
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not note a refused status write on the request timeline', {
        request: requestId, error: err?.message ?? String(err),
      });
    }
    try {
      const admins = await this.organizationAdministrators(requestOrg);
      if ('ids' in admins && admins.ids.length) {
        await this.notify({
          topic: REFUSED_MIRROR_TOPIC,
          organizationId: requestOrg,
          audience: admins.ids,
          source: { object: 'sys_approval_request', id: requestId },
          dedupKey: `approval-mirror-refused-${requestId}-${status}`,
          about: { object, recordId },
          text: (subject) => approvalNotificationText({
            title: 'approvalStatusMirrorRefusedTitle', body: 'approvalStatusMirrorRefusedBody',
            params: { ...subject, reason },
          }),
        });
      } else if ('failure' in admins) {
        this.logger?.warn?.('[approvals] could not read the organization\'s administrators to tell them of a refused status write', {
          request: requestId, organizationId: requestOrg ?? null, error: admins.failure,
        });
      }
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not tell the organization\'s administrators of a refused status write', {
        request: requestId, error: err?.message ?? String(err),
      });
    }
  }

  /**
   * [#24577] The value a status mirror writes onto `object.field` for
   * `status`, or {@link STATUS_NOT_MIRRORED} when it writes nothing.
   *
   * A field's declared options are its value set (the triage ruling on the
   * card): the producer never writes outside them. The engine's validator does
   * not hold that line for this write — it judges a `readonly` field's value
   * for shape only, and the mirrored field is readonly by the spec's own advice
   * — so a select that never declared `recalled` came to hold it, and an app
   * whose submit gate admits only the select's own values never re-entered
   * approval. The options are read from the registry the engine validates the
   * same write against (`getSchema` answers `registry.getObject`).
   *
   *  - A field with no declared value set ({@link declaredOptionValues}) and a
   *    status the field declares: the status, as before.
   *  - A transition that ABANDONS the request (a recall, the dead-run sweep),
   *    `abandoned` set: the record goes back to where it stood before it
   *    entered approval. That is the value the field held in the request's
   *    submit snapshot (`payload_json`, the trigger record the flow started
   *    from) when that is a declared value or none; else what a never-submitted
   *    record carries — the field's declared default, or empty. Whether the
   *    record re-enters approval is then the app's own gate's decision.
   *  - Every other transition (open, decide, send-back, the revision-limit
   *    auto-reject): nothing. Send-back is here, not with recall, because its
   *    run is still alive in the revise window (ADR-0044): a pre-approval value
   *    restored there re-admits the start condition ADR-0044 tells authors to
   *    gate on this field, and opens a parallel approval of the same record.
   */
  private mirroredStatusValue(
    object: string,
    field: string,
    status: string,
    abandoned: { payloadJson: unknown } | undefined,
  ): unknown {
    let def: { defaultValue?: unknown } | undefined;
    try {
      const schema = this.engine.getSchema?.(object) as { fields?: Record<string, unknown> } | undefined;
      def = schema?.fields?.[field] as typeof def;
    } catch { /* schema unavailable — no declared value set to hold the write to */ }
    const declared = declaredOptionValues(def);
    if (!declared || declared.includes(status)) return status;
    if (!abandoned) return STATUS_NOT_MIRRORED;
    const snapshot = parseJson<unknown>(abandoned.payloadJson, undefined);
    if (snapshot && typeof snapshot === 'object' && Object.prototype.hasOwnProperty.call(snapshot, field)) {
      const held = (snapshot as Record<string, unknown>)[field];
      if (held == null) return null;
      if (holdsDeclaredValues(held, declared)) return held;
    }
    return holdsDeclaredValues(def?.defaultValue, declared) ? def!.defaultValue : null;
  }

  /**
   * [ADR-0162 D1] The values `object` declares closed on `field`
   * (`closedStates[field]`), read from the registry the engine validates the
   * mirror's write against, as {@link closesOnApprovalOutcome} reads them.
   * Empty where the object declares none for the field, or where the schema
   * cannot be read: the mirror then chooses as it did before the key.
   */
  private closedValuesOf(object: string, field: string): string[] {
    let closedStates: unknown;
    try {
      closedStates = (this.engine.getSchema?.(object) as { closedStates?: unknown } | undefined)?.closedStates;
    } catch { /* schema unavailable — no closed value can be read */ }
    if (!closedStates || typeof closedStates !== 'object') return [];
    const closed = (closedStates as Record<string, unknown>)[field];
    return Array.isArray(closed) ? closed.map((v) => String(v)) : [];
  }

  /**
   * [ADR-0162 D5, Execution item 7] What the mirror writes for a request that
   * is abandoned (a recall, its override arm, the dead-run sweep) where the
   * object closes on `field` on any value (`closed`). Ruling record
   * 7201405662: 「平台堵住：撤回不恢复关闭值」.
   *
   *  1. **A closed value the approval did not write is left alone.** The field
   *     is read as it stands. Where it holds a closed value, the request is
   *     placed by its root run and the request table is asked, in one probe
   *     ({@link approvalWroteHeldValue}), whether a request of the same
   *     approval on the same record had that value as its status. Where none
   *     did, nothing is written. Where one did, or where it cannot tell, the
   *     mirror goes on to 2.
   *  2. **`recalled`**, where the field declares it (or declares no value set)
   *     and the object does not close on it. A declared `recalled` the object
   *     closes on is withheld, and said so.
   *  3. **The order**: the value held at submit, the field's declared
   *     default, empty. A closed value is passed over at each step, and so is a
   *     value the field does not declare (#24577). On a required field an
   *     empty value at submit is passed over for the default; on a field that
   *     is not required it is put back.
   *
   * Each departure from what the mirror wrote before the key is logged
   * (N21): a withheld `recalled` at `warn`, since the author's closed value
   * on it closes nothing through the mirror; a passed-over closed value and a
   * value left alone at `info`.
   */
  private async abandonedValueOnClosingField(
    object: string,
    recordId: string,
    field: string,
    closed: readonly string[],
    abandoned: { payloadJson: unknown },
    about: MirrorRequestRef | undefined,
  ): Promise<{ write: unknown } | { leave: true }> {
    const isClosed = (v: unknown) => (Array.isArray(v) ? v : [v]).some((x) => x != null && closed.includes(String(x)));
    const isEmpty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0);
    const request = about?.request;
    const where = { object, record: recordId, field, request: request?.id ?? null };

    // 1. A closed value the approval did not write is left alone.
    let held: unknown;
    let heldRead = false;
    try {
      const rows = await this.engine.find(object, {
        where: { id: recordId }, fields: ['id', field], limit: 1, context: SYSTEM_CTX,
      });
      const row = Array.isArray(rows) ? rows[0] : undefined;
      if (row) { held = row[field]; heldRead = true; }
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read the status field of an abandoned request\'s record; the mirror goes down its order', {
        ...where, error: err?.message ?? String(err),
      });
    }
    if (heldRead && isClosed(held)) {
      const wrote = await this.approvalWroteHeldValue(request, held);
      if (wrote === 'not') {
        this.logger?.info?.(
          `[approvals] the abandoned approval left ${object}.${field} at '${String(held)}': the object closes on that value `
          + `and no request of this approval on the record held it, so another writer put it there and the mirror writes nothing.`,
          { ...where, value: held },
        );
        return { leave: true };
      }
    }

    let def: { defaultValue?: unknown; required?: unknown } | undefined;
    try {
      const schema = this.engine.getSchema?.(object) as { fields?: Record<string, unknown> } | undefined;
      def = schema?.fields?.[field] as typeof def;
    } catch { /* schema unavailable — no declared value set */ }
    const declared = declaredOptionValues(def);
    const usable = (v: unknown) => !declared || holdsDeclaredValues(v, declared);
    const passedOver: Array<{ from: 'submit' | 'default'; value: unknown }> = [];
    const passed = () => {
      if (passedOver.length === 0) return;
      this.logger?.info?.(
        `[approvals] the abandoned approval passed over ${passedOver.map((p) => `'${String(p.value)}' (${p.from === 'submit' ? 'the value at submit' : 'the default'})`).join(' and ')} `
        + `for ${object}.${field}: the object closes on it, and an abandoned approval never writes a closed value.`,
        { ...where, passedOver },
      );
    };

    // 2. `recalled`, where the field may hold it and the object does not close on it.
    const declaresRecalled = !declared || declared.includes('recalled');
    if (declaresRecalled && !closed.includes('recalled')) return { write: 'recalled' };
    if (declaresRecalled) {
      this.logger?.warn?.(
        `[approvals] the abandoned approval did not write 'recalled' to ${object}.${field}: the object closes on 'recalled', `
        + `and an abandoned approval never writes a closed value, so the field takes the value at submit, the default or empty. `
        + `To show a withdrawn approval on the record, remove 'recalled' from the field's closed values.`,
        { ...where, value: 'recalled' },
      );
    }

    // 3. The order: the value held at submit, the declared default, empty.
    const snapshot = parseJson<unknown>(abandoned.payloadJson, undefined);
    if (snapshot && typeof snapshot === 'object' && Object.prototype.hasOwnProperty.call(snapshot, field)) {
      const atSubmit = (snapshot as Record<string, unknown>)[field];
      if (isEmpty(atSubmit)) {
        if (def?.required !== true) { passed(); return { write: null }; }
      } else if (isClosed(atSubmit)) {
        passedOver.push({ from: 'submit', value: atSubmit });
      } else if (usable(atSubmit)) {
        passed();
        return { write: atSubmit };
      }
    }
    const fallback = def?.defaultValue;
    if (!isEmpty(fallback)) {
      if (isClosed(fallback)) passedOver.push({ from: 'default', value: fallback });
      else if (usable(fallback)) { passed(); return { write: fallback }; }
    }
    passed();
    return { write: null };
  }

  /**
   * [ADR-0162 D5, Execution item 7] Whether the approval `request` belongs to
   * wrote `held`, the closed value its record's status field holds: whether a
   * request of the same approval on the same record had it as its status.
   *
   *  - `'not'`: no such request — `held` is not a status the mirror writes
   *    (`pending`, `returned`, `approved`, `rejected`), or the probe found none;
   *  - `'wrote'`: the request itself held it (every request opens on
   *    `pending`, and a recall in the revise window abandons a `returned`
   *    one), or the probe found a request of the approval that did;
   *  - `'unknown'`: the request records no root run (seat ruling 7210700837:
   *    it goes down the order), the probe found a request that records none
   *    and was opened since the approval's run started, or the probe failed.
   *
   * The approval is the request's root run (`root_run_id`), and the record is
   * its `object_name` and `record_id`: a `map` item's request on another
   * record does not count. One probe of the request table, on the index
   * slice A declared for it.
   */
  private async approvalWroteHeldValue(request: any, held: unknown): Promise<'wrote' | 'not' | 'unknown'> {
    if (typeof held !== 'string' || !MIRRORED_REQUEST_STATUSES.has(held)) return 'not';
    if (held === 'pending' || held === String(request?.status ?? '')) return 'wrote';
    const rootRunId = request?.root_run_id ? String(request.root_run_id) : '';
    if (!rootRunId) return 'unknown';
    const startedAt = request?.root_run_started_at ?? null;
    try {
      const rows = await this.engine.find('sys_approval_request', {
        where: {
          object_name: request.object_name,
          record_id: request.record_id,
          status: held,
          $or: [
            { root_run_id: rootRunId },
            startedAt != null ? { root_run_id: null, created_at: { $gte: startedAt } } : { root_run_id: null },
          ],
        },
        fields: ['id', 'root_run_id'], limit: 1, context: SYSTEM_CTX,
      });
      const found = Array.isArray(rows) ? rows[0] : undefined;
      if (!found) return 'not';
      return String(found.root_run_id ?? '') === rootRunId ? 'wrote' : 'unknown';
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read whether an abandoned request\'s approval wrote the closed value its record holds; the mirror goes down its order', {
        request: request?.id ?? null, value: held, error: err?.message ?? String(err),
      });
      return 'unknown';
    }
  }

  /**
   * The context a named actor's status mirror writes under (see
   * {@link mirrorStatusField}): `{ isSystem: true, userId, tenantId }` and
   * nothing else. The organisation is the subject record's live one, read
   * through {@link recordOrgResolver} — the resolver the request row was
   * stamped by — and the request's own organisation for an object that has
   * none (or a record that carries none), as at the stamp. ⛔ No `positions` /
   * `permissions`: a carried array is kept verbatim by every `runAs:'user'`
   * consumer, so an empty one would stand in for the actor's own grants.
   */
  private async attributedMirrorContext(
    object: string,
    recordId: string,
    actorId: string,
    requestOrg: string | null | undefined,
  ): Promise<ExecutionContext> {
    const column = this.recordOrgResolver.organizationFieldFor(object);
    let organization: string | null = null;
    if (column) {
      const rows = await this.engine.find(object, {
        where: { id: recordId }, fields: ['id', column], limit: 1, context: SYSTEM_CTX,
      });
      organization = this.recordOrgResolver.organizationOf(object, Array.isArray(rows) ? rows[0] : undefined);
    }
    if (!organization && requestOrg != null && String(requestOrg) !== '') organization = String(requestOrg);
    return { isSystem: true, userId: actorId, ...(organization ? { tenantId: organization } : {}) };
  }

  /**
   * Re-read a business record's CURRENT state by id so approver resolution binds
   * to live data at node entry, not the trigger snapshot the flow froze into
   * `$record` at submit time (#3447). A `field` / `manager` approver names *who*
   * decides, and an earlier node — or the approver of an earlier step — may have
   * written that routing field after submit (e.g. a lead reviewer picking which
   * departments co-review). Graph approvers (team / position / …) already query
   * live; this brings the in-record types into line.
   *
   * Read under system identity: approver routing is a platform concern and the
   * record is the flow's own subject, so the submitter's RLS/FLS must not narrow
   * it. Degrades to `fallback` (the snapshot) when the record can't be re-read —
   * hard-deleted between submit and node entry, or an object whose backend can't
   * serve a point read — warning rather than throwing so a transient miss can't
   * wedge an approval. That "warn but proceed" stance matches the
   * no-concrete-approver guard (#3424) and the "record is gone" enrichment path
   * that already falls back to the payload snapshot.
   */
  private async loadLiveRecord(object: string, recordId: string, fallback?: any): Promise<any> {
    try {
      const rows = await this.engine.find(object, {
        where: { id: recordId }, limit: 1, context: SYSTEM_CTX,
      } satisfies EngineQueryOptions);
      const live = Array.isArray(rows) ? rows[0] : rows;
      if (live) return live;
      this.logger?.warn?.(
        `[approvals] live record ${object}/${recordId} not found at node entry — `
        + 'resolving approvers against the trigger snapshot instead of the live record they are '
        + 'normally resolved from.',
        { object, recordId },
      );
    } catch (err: any) {
      this.logger?.warn?.(
        `[approvals] live record re-read failed for ${object}/${recordId}: ${err?.message ?? err} — `
        + 'resolving approvers against the trigger snapshot instead of the live record they are '
        + 'normally resolved from.',
      );
    }
    return fallback ?? {};
  }

  // ── ADR-0019: Approval-as-flow-node ──────────────────────────
  //
  // A flow's Approval node opens a request via `openNodeRequest` (carrying its
  // own approvers/behavior config and the suspended run id), then suspends. A
  // later `decide` finalizes it and resumes the flow run down the matching
  // `approve`/`reject` edge. The record lock is enforced by a beforeUpdate hook
  // keyed on a *pending* request, so finalizing auto-releases it.

  /**
   * Open a pending approval request on behalf of a flow's Approval node. The
   * node config (approvers / behavior / status field) is snapshotted on the row
   * so a decision can be made without any process to resolve against.
   *
   * #3447 P2: may instead return an {@link ApprovalNodeAutoOutcome} — no
   * request opened — when the slate resolves empty and the node's
   * `onEmptyApprovers` policy is `auto_approve`.
   *
   * An empty slate under `onEmptyApprovers: 'fallback'` opens a NORMAL request
   * on the node's declared `fallbackApprovers` instead, resolved through the
   * same expansion as `approvers`. The return type is unchanged for that
   * policy: from the flow node's side it is an ordinary pending request.
   *
   * An empty slate under the default `onEmptyApprovers: 'admin_rescue'` (and a
   * `fallback` that found nobody either) opens on a NAMED slate too: the
   * request organization's administrators ({@link ApprovalService.organizationAdministrators}),
   * through the same expansion. Only an organization with no administrator
   * leaves the request on the slate that names no one, for the #3424 override.
   *
   * A request that opens tells each concrete approver on its slate, once, on
   * the `approval.requested` topic (see the fan-out at the end of the body).
   */
  async openNodeRequest(
    input: {
      object: string;
      recordId: string;
      runId: string;
      nodeId: string;
      config: ApprovalNodeConfig;
      flowName?: string;
      /**
       * [#31696] The key the run's flow is filed under (the engine's
       * `flowKeyOfRun`), which names the run's own slot once two packages
       * hold `flowName`.
       */
      flowKey?: string;
      /** Authored flow label, snapshotted for inbox display. */
      flowLabel?: string;
      /** Authored node label, snapshotted for inbox display. */
      nodeLabel?: string;
      /**
       * Who submitted the run this step belongs to — the approval node passes
       * its trigger user. `null` is an answer: the trigger resolved no user, so
       * the step has no submitter. Only an OMITTED value falls back to the
       * acting context's user: on a later step that context is the previous
       * step's decider, who did not submit the run.
       */
      submitterId?: string | null;
      record?: any;
      organizationId?: string | null;
      /**
       * #3447 P2: flow variables at node entry (nested by dotted key, as the
       * engine's CEL conditions see them) — the `vars.*` root for `expression`
       * approvers. `input.record` doubles as their `trigger.*` root.
       */
      variables?: Record<string, unknown> | null;
      /**
       * The node object the engine is executing, as the approval executor
       * receives it. Read only when the step names the platform administrators:
       * such a step opens only when this node belongs to the body armed under
       * the flow's key, the body whose origin {@link flowPackageOf} answers.
       */
      node?: unknown;
      /**
       * [#35863] Whether `runId` is a root run (`true`) or a child of another
       * run, a `subflow` body or a `map` item (`false`), as the approval
       * executor reads the run's context. Stamped on the config snapshot
       * (`__runRoot`, precedent: `__round`) for {@link attachFlowRoute}: only
       * a root run's end is the end of the record's approval. Absent (a
       * caller that does not say) stamps nothing, which reads as "not known
       * to be a root run".
       */
      runRoot?: boolean;
      /**
       * [ADR-0162 Execution item 7] The root run of the run that opens this
       * request: the run its tree was started on, as the automation service
       * hands it (`rootRunOf`). Its id and its start are recorded in columns
       * of their own (`root_run_id`, `root_run_started_at`), which the store
       * can be asked for: they place the request in its approval. `null` or
       * absent records none (an engine that hands no root run).
       */
      rootRun?: ApprovalRootRun | null;
      /**
       * [ADR-0162 Execution item 7] The run that carries this request's
       * record (`recordRunOf`): the root run, or the `map` item run whose
       * item is the record. Its id is recorded in `record_run_id`, which the
       * store can be asked for. `null` or absent records none.
       */
      recordRun?: ApprovalRecordRun | null;
      /**
       * [ADR-0162 Execution item 7] The run's locale (`AutomationContext.locale`):
       * the language of a refused opening's sentence, which the run's failure
       * carries to the person who submitted.
       */
      locale?: string;
    },
    context: ExecutionContext,
  ): Promise<ApprovalRequestRow | ApprovalNodeAutoOutcome> {
    try {
      return await this.openNodeRequestBody(input, context);
    } catch (err) {
      // [ADR-0162 Execution item 8] A later step of an approval that could not
      // open leaves a note on the approval's latest request.
      await this.noteLaterStepNotOpened(input, err);
      throw err;
    }
  }

  /** {@link openNodeRequest}'s body: its docblock is this method's contract. */
  private async openNodeRequestBody(
    input: Parameters<ApprovalService['openNodeRequest']>[0],
    context: ExecutionContext,
  ): Promise<ApprovalRequestRow | ApprovalNodeAutoOutcome> {
    if (!input.object) throw new Error('VALIDATION_FAILED: object is required');
    if (!input.recordId) throw new Error('VALIDATION_FAILED: recordId is required');
    if (!input.runId) throw new Error('VALIDATION_FAILED: runId is required');

    // One pending request per (object, record).
    const existing = await this.engine.find('sys_approval_request', {
      where: { object_name: input.object, record_id: input.recordId, status: 'pending' },
      limit: 1, context: SYSTEM_CTX,
    });
    if (Array.isArray(existing) && existing[0]) {
      throw new Error(`DUPLICATE_REQUEST: a pending approval already exists for ${input.object}/${input.recordId}`);
    }

    // [ADR-0162 D5, Execution item 7] The check when an approval opens, before
    // anything is written: a refused opening writes no request, mirrors
    // nothing and takes no lock. It answers the between-two-steps set this
    // request carries from its opening.
    const betweenSteps = await this.judgeOpening(input, context);

    // `organizationId` is not on the envelope — see isOverrideActor().
    const ctxOrg = (context as any)?.organizationId ?? context?.tenantId ?? input.organizationId ?? null;
    const nowDate = this.clock.now();
    // [#10101, the cloud#1395 Option A ruling] The request's organization is
    // the SUBJECT record's organization; the acting context is the fallback,
    // never the primary. Resolved through the SHARED platform-row resolver
    // (`@objectstack/metadata-core`) — the same precedence the audit writer
    // stamps `sys_audit_log` with, so an approval row and an audit row about
    // the same record land behind the same wall (`sys_api_key`'s divergent
    // `active_organization_id` included, via `tenancy.organizationField`).
    //
    // Before this, `ctxOrg` alone stamped the row: NULL on every schedule /
    // time-relative / api triggered flow (none carries an acting tenant, by
    // construction), which produced the measured cloud#1395 defect — a pending
    // request that LOCKS the record it is about while being invisible in every
    // inbox, its owner's included (`buildRequestWhere` matches the wall by
    // strict equality, so the owner fails exactly as a stranger does).
    //
    // The fallback is unchanged and still load-bearing: an object with no
    // organization of its own (single-tenant stacks, ADR-0066 platform-global
    // objects) resolves `null` here and keeps the acting context's answer.
    // `requestOrg` feeds everything that means "this request's organization" —
    // the request row, `sys_approval_action`, the `sys_approval_approver`
    // index, AND the approver-slate expansion below: a slate resolved in a
    // different organization than the wall the request lands behind would be
    // approvers who cannot see the request they are asked to decide.
    // OOO auto-skip (#1322 M1): reroute individually-routed approvers who are
    // out of office. Collected hops drive the audit + notification below (M4).
    const substitutions: OooSubstitution[] = [];
    // Group membership per resolved approver (#3266) — snapshotted so quorum /
    // per_group finalization is decided against the slate resolved at OPEN time
    // (OOO-substituted), not re-resolved live at each decision.
    const groups: Record<string, string[]> = {};
    // The queue / position each expanded slot came from, kept for the slots
    // the request opens on (`approver-origins.ts`).
    const origins: Record<string, string[]> = {};
    // #3447: resolve approvers against the record's LIVE state at node entry, not
    // the trigger snapshot carried in `input.record`. This is the whole fix — an
    // earlier step may have written the field this node routes on.
    const liveRecord = await this.loadLiveRecord(input.object, input.recordId, input.record);
    // Live state first, trigger snapshot second — the same precedence the
    // approver expansion just below applies to the record itself (#3447).
    const subjectOrg = this.recordOrgResolver.organizationOf(input.object, liveRecord, input.record);
    const requestOrg = subjectOrg ?? ctxOrg;
    const resolvedFrom: Record<string, unknown> = {};
    const exprCtx = { trigger: input.record ?? null, vars: input.variables ?? null };
    // [ADR-0150 D3] The package this step is declared in — its flow's — which
    // every slate below reads a `queue` approver's name from. [#31696] Read
    // from the run's own slot, whose package the request records (D8 R7).
    const runSlot = input.flowName ? await this.requestFlowSlot(input.flowName, { runKey: input.flowKey, runId: input.runId }) : undefined;
    // No package is asked here, so no stamp can have withdrawn.
    const flowSlot = isWithdrawnRequestFlow(runSlot) ? undefined : runSlot;
    const callerPackageId = this.flowPackageOf(flowSlot?.key ?? input.flowName);
    // `platform_admin` addresses the deployment's platform administrators, so
    // only a flow body a `code` package ships may name it. Refused here, fail
    // closed and before any slate is read or any row written.
    let platformAdminRefused = this.platformAdminApproverRefusal(input.config, callerPackageId);
    if (!platformAdminRefused && this.namesPlatformAdminApprover(input.config)
      && !(await this.stepRunsInArmedBody(input.node, flowSlot, input.flowName))) {
      platformAdminRefused = 'the body that runs is not the one armed under the flow\'s name, whose origin is the '
        + 'one this deployment records, so the origin of the running body cannot be answered.';
    }
    if (platformAdminRefused) {
      throw new Error(
        `FORBIDDEN: approval node '${input.nodeId}'${input.flowName ? ` of flow '${input.flowName}'` : ''} names `
        + `the platform administrators (approver type 'platform_admin'), and ${platformAdminRefused} Only the `
        + `running body of a flow shipped by a package this deployment registers in code may name them. The node `
        + `does not open. Route the step to people of the request's organization, or ship the flow in a package `
        + `the deployment registers in code.`,
      );
    }
    const submitterId = input.submitterId !== undefined ? input.submitterId : (context.userId ?? null);
    // [#25573] `excludeSubmitter: true` (ruling 6377888641, letter B): the
    // submitter is taken off every slate this request can open on. It runs on
    // the RESOLVED slate, so the one seam covers every approver type (`user`,
    // `field`, `manager`, `position`, `team`, `department`,
    // `org_membership_level`, `expression`) and an out-of-office hop that lands
    // on the submitter. The slots removed are the addresses the submitter acts
    // under without naming one ({@link excludedSubmitterSlots}), never a
    // `position:<p>` literal, which other holders take. `approvers`, the `fallback` slate and the administrators an
    // `admin_rescue` opens on are all screened, because the ruled outcome is
    // "never approved by the submitter": a submitter who is also on the
    // fallback list or an administrator would otherwise get their own request
    // back one route later. A slate this empties takes the node's
    // `onEmptyApprovers` route like any slate that names no one; that route is
    // never `auto_approve`, which the spec refuses beside `excludeSubmitter:
    // true`. Off (the default), no slate is touched and nothing is read.
    const submitterSlots = await this.excludedSubmitterSlots(input.config, submitterId);
    /** The slates the exclusion took the submitter off, for the route note. */
    const excludedFrom = new Set<'approvers' | 'fallback' | 'administrators'>();
    const withoutSubmitter = (
      slate: string[], from: 'approvers' | 'fallback' | 'administrators', slateGroups: Record<string, string[]>,
    ): string[] => {
      const kept = slate.filter((slot) => !submitterSlots.includes(slot));
      if (kept.length !== slate.length) {
        excludedFrom.add(from);
        for (const slot of submitterSlots) delete slateGroups[slot];
      }
      return kept;
    };
    /** Which slate the request opens on — what the route note names. */
    let slateSource: 'approvers' | 'fallback' | 'administrators' | 'no_one' = 'approvers';
    // `let`, not `const`: the `fallback` empty-slate policy below REPLACES this
    // slate with the node's declared fallback approvers.
    let approvers = withoutSubmitter(await this.expandApprovers(
      { approvers: input.config.approvers }, liveRecord, requestOrg, {
        now: nowDate.getTime(), substitutions, groups, origins,
        exprCtx,
        resolvedFrom,
        callerPackageId,
      },
    ), 'approvers', groups);

    // Empty-slate policy (#3447 P2). "Empty" = no CONCRETE person — an
    // unstaffed position / empty expression result leaves only `type:value`
    // literal slots, decidable by nobody. `slateNamesAPerson` is the one
    // spelling of that test.
    //
    // [#22824] Set when the slate below is replaced by the organization's
    // administrators: the reason, written to the request's timeline once the
    // request row exists. [#25576] As a code and its parameters, which the
    // snapshot stores and the approvals door renders in the reader's language
    // (`admin-rescue-note.ts`); the row's `comment` is its English.
    let adminRescueNote: AdminRescueNote | undefined;
    // Set when the request opens on the slate that names no one: the remedy,
    // written to its timeline and told to its submitter (`no-approver-note.ts`).
    let noApproverNote: NoApproverNote | undefined;
    if (!slateNamesAPerson(approvers)) {
      const emptyPolicy = (input.config as any).onEmptyApprovers ?? 'admin_rescue';
      // Why a `fallback` node degraded to admin_rescue, for the reason below.
      let fallbackDegraded: 'not_declared' | 'resolved_to_no_one' | undefined;
      if (emptyPolicy === 'fail') {
        throw new Error(
          `NO_APPROVERS: approval node '${input.nodeId}' on ${input.object}/${input.recordId} resolved to no `
          + `concrete approver${excludedFrom.has('approvers')
            ? " other than the request's submitter, whom the node's excludeSubmitter removes,"
            : ''} and its onEmptyApprovers policy is 'fail'. Check that the approver target(s) `
          + `are staffed / the routing field or expression yields user ids at node entry.`,
        );
      }
      if (emptyPolicy === 'auto_approve') {
        this.logger?.warn?.(
          `[approvals] approval node '${input.nodeId}' on ${input.object}/${input.recordId} resolved to no `
          + `concrete approver — auto-approving per onEmptyApprovers: 'auto_approve' (no request opened).`,
          { object: input.object, recordId: input.recordId, node: input.nodeId, resolved: approvers },
        );
        return { autoApproved: true, reason: 'empty_approvers' };
      }
      // `fallback`: the one policy that NAMES people. The declared
      // `fallbackApprovers` go through the SAME resolver as `approvers` — not
      // a parallel path — so every approver type, OOO delegation (#1322) and
      // per_group tagging (#3266) behaves on the fallback exactly as it does on
      // the primary slate. The request then opens on THOSE ids.
      //
      // ⛔ What must never happen here is opening on the abandoned slate: an
      // unstaffed group rung leaves its `type:value` literal (an empty
      // `{ type: 'manager' }` rung leaves nothing at all, #22558), and that
      // slate is decidable by nobody. Replacing the slate is the whole point.
      if (emptyPolicy === 'fallback') {
        const declared = (input.config as any).fallbackApprovers;
        // The spec refuses `fallback` without a non-empty list, so an empty one
        // here means a stored node written before the policy existed, or a
        // caller that bypassed the schema. Degrade to admin_rescue rather than
        // throw: this is a rescue path, and killing the run is the one outcome
        // the policy was chosen to avoid.
        if (Array.isArray(declared) && declared.length) {
          const fallbackResolvedFrom: Record<string, unknown> = {};
          const fallbackApprovers = withoutSubmitter(await this.expandApprovers(
            { approvers: declared }, liveRecord, requestOrg, {
              now: nowDate.getTime(), substitutions, groups, origins,
              exprCtx,
              resolvedFrom: fallbackResolvedFrom,
              callerPackageId,
            },
          ), 'fallback', groups);
          // Keep the primary slate's resolution inputs (they explain WHY the
          // fallback fired) and namespace the fallback's own, so neither
          // clobbers the other in the `__resolvedFrom` audit snapshot.
          for (const [k, v] of Object.entries(fallbackResolvedFrom)) {
            resolvedFrom[`fallback:${k}`] = v;
          }
          if (slateNamesAPerson(fallbackApprovers)) {
            this.logger?.warn?.(
              `[approvals] approval node '${input.nodeId}' on ${input.object}/${input.recordId} resolved to no `
              + `concrete approver — opening on the declared fallbackApprovers per onEmptyApprovers: 'fallback'.`,
              {
                object: input.object, recordId: input.recordId, node: input.nodeId,
                resolved: approvers, fallback: fallbackApprovers,
              },
            );
            // The abandoned slate's per_group tags describe ids that are no
            // longer on this request; drop them so the snapshot the tally reads
            // describes the slate the approvers actually see.
            for (const slot of approvers) delete groups[slot];
            approvers = fallbackApprovers;
            slateSource = 'fallback';
          } else {
            fallbackDegraded = 'resolved_to_no_one';
            this.logger?.warn?.(
              `[approvals] approval node '${input.nodeId}' on ${input.object}/${input.recordId} resolved to no `
              + `concrete approver AND its declared fallbackApprovers resolved to nobody either — falling back `
              + `to admin_rescue. Check that the fallback target(s) are staffed.`,
              {
                object: input.object, recordId: input.recordId, node: input.nodeId,
                resolved: approvers, fallback: fallbackApprovers,
              },
            );
          }
        } else {
          fallbackDegraded = 'not_declared';
          this.logger?.warn?.(
            `[approvals] approval node '${input.nodeId}' on ${input.object}/${input.recordId} declares `
            + `onEmptyApprovers: 'fallback' with no fallbackApprovers — falling back to admin_rescue.`,
            { object: input.object, recordId: input.recordId, node: input.nodeId, resolved: approvers },
          );
        }
      }

      // [#22824] admin_rescue (default), and a `fallback` that found nobody
      // above: the request opens on a NAMED slate, the request organization's
      // administrators. They are ordinary approvers in the ordinary inbox: the
      // `approverId` index lists and counts the request for each of them, the
      // fan-out below tells each of them, and a decision by one of them is a
      // slot decision, recorded as an approval and never as an override. Before
      // this the request opened on the slate that names no one, which no inbox
      // listed and no notification reached, so the #3424 override was the
      // only way out and every downstream feature needed a rescue arm.
      //
      // The administrators go through the SAME resolver as `approvers` (as
      // `user` entries, one shared group), so OOO delegation and the fan-out
      // apply to them unchanged. The abandoned slate and the reason are kept
      // in `__resolvedFrom` beside the primary resolution inputs, namespaced
      // as the `fallback` branch namespaces its own.
      //
      // Re-tested rather than assumed: a `fallback` that landed people above
      // has already turned this into a normal request.
      if (!slateNamesAPerson(approvers)) {
        const reason = adminRescueReason(approvers, fallbackDegraded, excludedFrom.has('approvers'));
        const found = await this.organizationAdministrators(requestOrg);
        const administrators = 'ids' in found ? found.ids : [];
        // [#25573] Expanded into collectors of its own, and adopted only when
        // the slate still names someone once the submitter is off it: an
        // organization whose only administrator submitted the request has no
        // one here, and its out-of-office hops must not be told about a slate
        // the request does not open on.
        const administratorGroups: Record<string, string[]> = {};
        const administratorSubstitutions: OooSubstitution[] = [];
        const administratorSlate = administrators.length
          ? withoutSubmitter(await this.expandApprovers(
            {
              approvers: administrators.map((value) => ({ type: 'user', value, group: ADMIN_RESCUE_GROUP })),
            },
            liveRecord, requestOrg, {
              now: nowDate.getTime(), substitutions: administratorSubstitutions, groups: administratorGroups, exprCtx,
            },
          ), 'administrators', administratorGroups)
          : [];
        if (slateNamesAPerson(administratorSlate)) {
          // Every per_group tag collected so far describes a slot that is no
          // longer on this request (the primary slate's literals, and a failed
          // fallback's): the tally reads the administrators' one group only.
          for (const slot of Object.keys(groups)) delete groups[slot];
          Object.assign(groups, administratorGroups);
          substitutions.push(...administratorSubstitutions);
          resolvedFrom['admin_rescue:abandoned'] = [...approvers];
          resolvedFrom['admin_rescue:reason'] = reason;
          this.logger?.warn?.(
            `[approvals] approval node '${input.nodeId}' on ${input.object}/${input.recordId} resolved to no concrete `
            + `approver (${reason}) — opening on this organization's administrators per onEmptyApprovers: `
            + `'admin_rescue'. Staff the approver target(s), or declare onEmptyApprovers: 'fallback' with `
            + `fallbackApprovers to name who decides instead.`,
            {
              object: input.object, recordId: input.recordId, node: input.nodeId,
              resolved: approvers, administrators: administratorSlate,
            },
          );
          adminRescueNote = {
            action_id: uid('aact'),
            abandoned: [...approvers],
            ...(fallbackDegraded ? { fallback: fallbackDegraded } : {}),
            ...(excludedFrom.has('approvers') ? { submitter_excluded: true as const } : {}),
          };
          approvers = administratorSlate;
          slateSource = 'administrators';
        } else {
          slateSource = 'no_one';
          const slots = noApproverSlots(approvers);
          noApproverNote = { action_id: uid('aact'), ...(slots ? { slots } : {}) };
          // Break-glass stays break-glass (#3424): an organization whose
          // administrators' slate resolves to nobody opens the request on the
          // slate that names no one — the only option that neither waves the
          // record through nor kills the run — and only the privileged
          // override can decide it. Said loudly, with the fix.
          const why = 'failure' in found
            ? `the administrators of organization '${requestOrg}' could not be read (${found.failure})`
            : administrators.length
              ? `every administrator of organization '${requestOrg}' resolves to the request's submitter, whom `
                + `the node's excludeSubmitter removes`
              : requestOrg
              ? `organization '${requestOrg}' has no administrator`
              : 'the request has no organization, so it has no organization administrators';
          this.logger?.warn?.(
            `[approvals] approval node '${input.nodeId}' on ${input.object}/${input.recordId} resolved to no concrete `
            + `approver (${reason}), and ${why}, so the request opens on a slate that names no one: it is in no `
            + `one's queue and decidable only by a privileged admin's override. Staff the approver target(s), give `
            + `the organization an administrator, or declare onEmptyApprovers: 'fallback' with fallbackApprovers.`,
            { object: input.object, recordId: input.recordId, node: input.nodeId, resolved: approvers, organizationId: requestOrg },
          );
        }
      }
    }

    const now = nowDate.toISOString();
    const id = uid('areq');
    const processName = `flow:${input.flowName ?? input.nodeId}`;
    // Display labels also ride the config snapshot, where rows opened before
    // the `process_label` / `current_step_label` columns (#23889) carry them;
    // `rowFromRequest` surfaces them as `process_label` and as `step_label` /
    // `current_step_label`.
    const configSnapshot: any = { ...input.config };
    if (input.flowLabel) configSnapshot.__flowLabel = input.flowLabel;
    if (input.nodeLabel) configSnapshot.__nodeLabel = input.nodeLabel;
    // Snapshot the resolved approver→group map for EVERY multi-approver
    // behavior (was quorum/per_group only). #3447 P2 makes this load-bearing
    // for unanimous too: an `expression` approver can only resolve at OPEN
    // time (decide has no flow variables to evaluate against), so the tally
    // must read the open-time slate — which also pins unanimous+field to the
    // slate the approvers actually saw, instead of re-reading a field that may
    // have changed again since.
    if (input.config.behavior && input.config.behavior !== 'first_response') {
      configSnapshot.__approverGroups = groups;
    }
    // Every behavior: the origin of each slot the request opens on, for display.
    delete configSnapshot[APPROVER_ORIGINS_SNAPSHOT_KEY];
    const slotOrigins = approverOriginsOnSlate(origins, approvers);
    if (slotOrigins) configSnapshot[APPROVER_ORIGINS_SNAPSHOT_KEY] = slotOrigins;
    // #3447 P2: snapshot what the dynamic approver sources resolved FROM (the
    // live routing-field value / the expression's intermediate values) so the
    // audit trail answers "why these people" — the resolution INPUT, pairing
    // the resolution RESULT already persisted as `pending_approvers`.
    if (Object.keys(resolvedFrom).length) {
      configSnapshot.__resolvedFrom = resolvedFrom;
    }
    if (adminRescueNote) configSnapshot[ADMIN_RESCUE_NOTE_SNAPSHOT_KEY] = adminRescueNote;
    // [#34218] Whether a `platform_admin` step opened the platform
    // administrators' slot: the record the doors honour the slot on
    // ({@link pendingSlateOf}). Written here alone, from this judgement alone.
    const platformSlotOpened = this.namesPlatformAdminApprover(input.config)
      && approvers.some(isPlatformAdminAddress);
    delete configSnapshot[PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY];
    if (platformSlotOpened) configSnapshot[PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY] = true;
    // [#25573] The record shows when the exclusion changed the route: the
    // route the request took once the submitter was off its slate.
    const exclusionNote: SubmitterExclusionNote | undefined = excludedFrom.size
      ? { action_id: uid('aact'), route: slateSource === 'approvers' ? 'remaining_approvers' : slateSource }
      : undefined;
    if (exclusionNote) configSnapshot[SUBMITTER_EXCLUSION_NOTE_SNAPSHOT_KEY] = exclusionNote;
    if (noApproverNote) configSnapshot[NO_APPROVER_NOTE_SNAPSHOT_KEY] = noApproverNote;
    // [#35863] Root run or child run, as the executor said; nothing when it
    // did not say ({@link attachFlowRoute} reads absence as "not known").
    if (typeof input.runRoot === 'boolean') configSnapshot.__runRoot = input.runRoot;
    // ADR-0044 round numbering: rounds of a revise loop share the run — count
    // this (run, node)'s prior requests; the new one is round N+1. Stamped on
    // the snapshot (precedent: __flowLabel), so no schema migration.
    try {
      const prior = await this.engine.find('sys_approval_request', {
        where: { flow_run_id: input.runId, flow_node_id: input.nodeId }, limit: 500, context: SYSTEM_CTX,
      });
      const n = Array.isArray(prior) ? prior.length : 0;
      if (n > 0) configSnapshot.__round = n + 1;
    } catch { /* round display is best-effort */ }
    // [ADR-0162 Execution item 8, ruling A3 on #37767] As the request opens,
    // it keeps what the plugin can read of its approval's runs, so that a
    // child run that ended before any door and was then trimmed is not
    // needed again ({@link runsReadAtOpening}).
    if (stampOf({ between_steps_json: betweenSteps }) !== undefined) {
      const kept = await this.runsReadAtOpening({
        root_run_id: input.rootRun?.runId, record_run_id: input.recordRun?.runId, flow_run_id: input.runId,
        object_name: input.object, record_id: input.recordId,
      });
      if (kept) configSnapshot[RUNS_READ_KEY] = kept;
    }
    const row: any = {
      id,
      process_name: processName,
      ...(flowSlot?.packageId ? { process_package: flowSlot.packageId } : {}),
      object_name: input.object,
      record_id: input.recordId,
      submitter_id: submitterId,
      status: 'pending',
      // [#23889] The display snapshots the approval lists show: the flow's and
      // the node's authored labels as the flow engine handed them over, and
      // whom the request waits on. Engine-written here and never re-derived by
      // a reader (`sys-approval-request.object.ts` documents each column).
      // An empty authored label counts as none: the chain falls through to
      // the humanized machine name, the label the approvals door served.
      // [#24863] The approvals door serves the reader's-locale translation of
      // both labels over this snapshot at read time (`reader-locale-labels.ts`);
      // the stored text stays the authored one.
      process_label: labelOrMachineName(input.flowLabel, processName) ?? null,
      current_step: input.nodeId,
      current_step_label: labelOrMachineName(input.nodeLabel, input.nodeId) ?? null,
      current_step_index: 0,
      pending_approvers: approvers.join(','),
      pending_approver_labels: await this.slateLabels(approvers),
      payload_json: input.record != null ? JSON.stringify(this.snapshotRecord(input.object, input.record)) : null,
      flow_run_id: input.runId,
      flow_node_id: input.nodeId,
      // [ADR-0162 Execution item 7] The request's approval: its root run.
      root_run_id: input.rootRun?.runId ?? null,
      root_run_started_at: input.rootRun?.startedAt ?? null,
      record_run_id: input.recordRun?.runId ?? null,
      // [ADR-0162 Execution item 7] The nodes that stand between two steps of
      // the approval, stamped as the request opens ({@link judgeOpening}).
      between_steps_json: betweenSteps,
      node_config_json: JSON.stringify(configSnapshot),
      organization_id: requestOrg,
      created_at: now,
      updated_at: now,
    };
    await this.engine.insert('sys_approval_request', row, { context: SYSTEM_CTX });
    await this.syncApproverIndex(id, approvers, requestOrg, now, platformSlotOpened);
    // [ADR-0162 Execution item 8] A new request of the approval ends the
    // passage its earlier decisions began: their marks are cleared.
    await this.clearEarlierMarks(row);
    await this.engine.insert('sys_approval_action', await this.actionRow(row, {
      id: uid('aact'), request_id: id, organization_id: requestOrg,
      step_name: input.nodeId, step_index: 0, action: 'submit',
      actor_id: submitterId, comment: null, created_at: now,
    }), { context: SYSTEM_CTX });

    // [#22824] The request's display says why it is with the administrators:
    // one system note on its timeline (no person took it, so `actor_id` is
    // null, ADR-0118 D1 — the shape the OOO hop below records), naming which
    // approver entries resolved to no one. The same reason rides
    // `__resolvedFrom` for the audit snapshot. [#25576] The row's id is the
    // one the snapshot's note names, which is how `listActions` finds the row
    // to render in the reader's language.
    if (adminRescueNote) {
      await this.engine.insert('sys_approval_action', await this.actionRow(row, {
        id: adminRescueNote.action_id, request_id: id, organization_id: requestOrg,
        step_name: input.nodeId, step_index: 0, action: 'comment',
        actor_id: null,
        comment: adminRescueNoteText(adminRescueNote),
        created_at: now,
      }), { context: SYSTEM_CTX });
    }
    // [#25573] Its sibling note, the same shape: no person took the submitter
    // off the slate, the node's `excludeSubmitter` did.
    if (exclusionNote) {
      await this.engine.insert('sys_approval_action', await this.actionRow(row, {
        id: exclusionNote.action_id, request_id: id, organization_id: requestOrg,
        step_name: input.nodeId, step_index: 0, action: 'comment',
        actor_id: null,
        comment: submitterExclusionNoteText(exclusionNote),
        created_at: now,
      }), { context: SYSTEM_CTX });
    }
    // And the remedy, when no one can decide it: the same shape again.
    if (noApproverNote) {
      await this.engine.insert('sys_approval_action', await this.actionRow(row, {
        id: noApproverNote.action_id, request_id: id, organization_id: requestOrg,
        step_name: input.nodeId, step_index: 0, action: 'comment',
        actor_id: null,
        comment: noApproverNoteText(noApproverNote),
        created_at: now,
      }), { context: SYSTEM_CTX });
    }

    // [ADR-0162 D5, Execution item 8] On a field the object closes on at
    // `approved` or `rejected`, the `pending` is written here: after the row,
    // which is written first, and before anyone is told of the request. At an
    // approval's first request this is the one write of the mirror that takes a
    // record off a closed value, and a rule or a hook of the app that refuses
    // it holds: the approval does not open, the row is voided as `cancelled`,
    // no lock is taken (the pending lock keys on `status: 'pending'`) and the
    // run fails at this step with the refusal's own message. The other order
    // could leave a decided document on `pending` with no request. At any
    // later request a refusal leaves an open value on the field, and it is
    // reported (`reportRefusedMirror`). Every other field is mirrored below,
    // as before.
    const mirrorField = input.config.approvalStatusField;
    const closingMirror = !!mirrorField && this.closesOnApprovalOutcome(input.object, mirrorField);
    if (closingMirror) {
      const opening = await this.isFirstRequestOfApproval(row);
      const refusal = await this.mirrorStatusField(
        input.object, input.recordId, mirrorField!, 'pending',
        row.submitter_id ?? null, requestOrg, undefined, { request: row, step: input.nodeId, opening },
      );
      if (refusal && opening) {
        await this.voidRefusedOpening(row, refusal, requestOrg);
        throw refusal.refused instanceof Error ? refusal.refused : new Error(refusal.message);
      }
    }

    // OOO substitution audit + notification (#1322 M4). Each hop that rerouted
    // an approver away from an out-of-office user is recorded on the request's
    // audit trail (a system action, no human actor) and notified to both the
    // delegate — who now owns the slot — and the skipped approver. [#23978]
    // Both bodies name the record the way every approval notification does.
    //
    // [#24065] And each body names the person by display name, through the
    // chain the approvals door names people with (`resolveUserNames`):
    // both people of every hop in ONE read for the whole fan-out, and no read
    // at all when nothing was substituted. A person the chain answers no name
    // for (no account row, or the read failed) is named by the stored id, the
    // way every reader of that chain renders an unresolved address. A body is
    // a STORED copy of the name (messaging stores it, the inbox serves it),
    // like the stored labels the `resolveUserNames` docblock lists.
    //
    // The audit `comment` keeps the ids by design: it is the request's audit
    // trail of identities, served as written by the timeline and the action
    // lists. Display names belong in read-time `*_name` companions (the
    // `reassign` hand-off's shape), not frozen into an audit row.
    const oooNames = await this.resolveUserNames(substitutions.flatMap((sub) => [sub.from, sub.to]));
    const oooPerson = (userId: string): string => oooNames.get(userId) || userId;
    // [#26181] The record each body names is the recipient's to read (`notify()`).
    const subjectRecord = { object: input.object, recordId: input.recordId };
    for (const sub of substitutions) {
      await this.engine.insert('sys_approval_action', await this.actionRow(row, {
        id: uid('aact'), request_id: id, organization_id: requestOrg,
        step_name: input.nodeId, step_index: 0, action: 'ooo_substitute',
        actor_id: null,
        comment: `${sub.from} → ${sub.to}${sub.reason ? ` — ${sub.reason}` : ''}`,
        created_at: now,
      }), { context: SYSTEM_CTX });
      await this.notify({
        topic: 'approval.ooo_substituted',
        organizationId: requestOrg,
        audience: [sub.to],
        source: { object: 'sys_approval_request', id },
        dedupKey: `approval-ooo-${id}-${sub.to}`,
        about: subjectRecord,
        text: (subject) => approvalNotificationText({
          title: 'approvalOooSubstitutedTitle', body: 'approvalOooSubstitutedBody',
          params: { ...subject, person: oooPerson(sub.from) },
        }),
      });
      await this.notify({
        topic: 'approval.ooo_skipped',
        organizationId: requestOrg,
        audience: [sub.from],
        source: { object: 'sys_approval_request', id },
        dedupKey: `approval-ooo-skip-${id}-${sub.from}`,
        about: subjectRecord,
        text: (subject) => approvalNotificationText({
          title: 'approvalOooSkippedTitle', body: 'approvalOooSkippedBody',
          params: { ...subject, person: oooPerson(sub.to) },
        }),
      });
    }

    // Record lock (when `lockRecord !== false`) is enforced by the beforeUpdate
    // hook keyed on the now-pending request; no extra write needed here.
    if (input.config.approvalStatusField && !closingMirror) {
      // Attributed to whoever the row itself calls the submitter (#3783), so
      // there is exactly one answer to "who submitted this". Not the
      // {@link actingUserId} route: `submitterId` is server-supplied here (the
      // approval node passes the run's own trigger user) and unreachable from a
      // request body, so it carries none of the caller-controlled risk that rule
      // exists for — and it already resolves to `context.userId` in every
      // first-party path.
      await this.mirrorStatusField(
        input.object, input.recordId, input.config.approvalStatusField, 'pending',
        row.submitter_id ?? null, requestOrg,
      );
    }

    // [#22607] Tell each approver the step landed on them — the one lifecycle
    // step that used to publish nothing, so an approval ladder waited in
    // silence until someone happened to open the inbox. It goes out through
    // `notify()`, the same single ingress (ADR-0030) and the same payload
    // shape as `approval.reminder` and every other sibling: ⛔ no second
    // notification path. Sent last, once every write above has landed, so no
    // one is told about a request that failed half-way through opening; and
    // best-effort like every `notify()` — a failing channel logs and never
    // fails the opening.
    //
    // Who is told is the reminder's recipient rule, read off the slate this
    // request actually opened on (after OOO delegation and after an
    // `onEmptyApprovers: 'fallback'` or `'admin_rescue'` replacement — so the
    // organization's administrators a rescue opened on are told like any
    // other approver, #22824):
    //  - each CONCRETE approver (a user id or an email), once — a person the
    //    slate lists under two groups (per_group tagging) is one person;
    //  - never a `type:value` literal: an unstaffed position / team names no
    //    one, and `notify()` drops every slot address anyway. So a slate of
    //    literals only — what `admin_rescue` opens only in an organization
    //    with no administrator — notifies nobody, and an `auto_approve` /
    //    `fail` empty slate opened no request to tell anyone about:
    //    `onEmptyApprovers` decides that case, not this fan-out;
    //  - not an out-of-office DELEGATE, who was already told above by
    //    `approval.ooo_substituted` — one message per approver, not two.
    // No one-tap decision links: a notification payload is stored, and a raw
    // ADR-0043 token in it is a usable link at rest (`ApprovalNotificationPayload`).
    //
    // [#23556] The body names the record by its object's label — never
    // `crm_deal/...` — so a grouped bell entry tells its reader which kind of
    // record is waiting; [#26181] and by its title as each approver may read
    // it, else its id (`notify()`).
    const toldByOoo = new Set(substitutions.map((sub) => sub.to));
    const openedOn = new Set(approvers.filter((a) => a && !a.includes(':') && !toldByOoo.has(a)));
    //
    // [#24978] And it rides as catalog keys beside that literal, so each
    // approver reads it in their own language, rendered at delivery.
    for (const approver of openedOn) {
      await this.notify({
        topic: 'approval.requested',
        organizationId: requestOrg,
        audience: [approver],
        actorContext: context,
        source: { object: 'sys_approval_request', id },
        dedupKey: `approval-requested-${id}-${approver}`,
        about: { object: input.object, recordId: input.recordId },
        text: (subject) => approvalNotificationText({
          title: 'approvalRequestedTitle', body: 'approvalRequestedBody', params: subject,
        }),
      });
    }
    // A request no one can decide tells no approver, so its submitter is told
    // instead, in the note's words: no one else can approve it yet, and what
    // an organization administrator does about it. Under the thread's own
    // topic, since the note is a comment on the request's thread; no actor,
    // as no person wrote it.
    //
    // [#36308] A position is named as the timeline note names it: the
    // recipient's pack label (resolved per recipient, at delivery, from the
    // key the notice carries), else its declared label, else its name. The
    // declared half is read here, once, through the timeline's resolver.
    if (noApproverNote && submitterId) {
      const declared = await this.notePositionLabels(noApproverPositions(noApproverNote), undefined);
      const { id: body, params } = noApproverNotice(noApproverNote, (name) => declared.get(name));
      await this.notify({
        topic: 'approval.comment',
        organizationId: requestOrg,
        audience: [String(submitterId)],
        source: { object: 'sys_approval_request', id },
        dedupKey: `approval-no-approver-${id}`,
        about: { object: input.object, recordId: input.recordId },
        text: (subject) => approvalNotificationText({
          title: 'approvalNoApproverTitle', body, params: { ...subject, ...params },
        }),
      });
    }

    const opened = rowFromRequest(row);
    await this.projectWorkingTimeDue([row], [opened]);
    return opened;
  }

  /**
   * True when the approve tally satisfies the node's `behavior` (#3266):
   *  - `unanimous` — every resolved approver approved.
   *  - `quorum` — at least `minApprovals` distinct approvals (default = all).
   *  - `per_group` — every group reached `minApprovals` approvals (default 1).
   * Thresholds are clamped to the resolvable count / group size, so a mis-set
   * value can never deadlock a request.
   */
  private isApprovalSatisfied(
    behavior: string,
    config: ApprovalNodeConfig,
    original: string[],
    groupMap: Record<string, string[]>,
    approved: Set<string>,
  ): boolean {
    if (behavior === 'unanimous') {
      return original.length > 0 && original.every(a => approved.has(a));
    }
    if (behavior === 'quorum') {
      const n = original.length || 1;
      const need = Math.min(Math.max(1, config.minApprovals ?? n), n);
      // Count distinct approvals (robust to OOO/reassign changing who holds a slot).
      return approved.size >= need;
    }
    if (behavior === 'per_group') {
      const perGroupNeed = Math.max(1, config.minApprovals ?? 1);
      const size: Record<string, number> = {};
      for (const gs of Object.values(groupMap)) for (const g of gs) size[g] = (size[g] ?? 0) + 1;
      const groups = Object.keys(size);
      if (!groups.length) return true; // nothing to gate
      const got: Record<string, number> = {};
      for (const a of approved) for (const g of (groupMap[a] ?? [])) got[g] = (got[g] ?? 0) + 1;
      return groups.every(g => (got[g] ?? 0) >= Math.min(perGroupNeed, size[g]));
    }
    return true; // first_response and unknown → first approval finalizes
  }

  /**
   * [#28658, ruling 6566731522 letter A] Judge each admitted decision output
   * against its declaration, and throw ONE `VALIDATION_FAILED` naming every
   * `outputs.KEY` that does not match. Called before any write.
   *
   *  - A blank value is `required`'s question, not this one's: an omitted
   *    optional output stays omitted.
   *  - `multiple: true` takes a list and only a list, with no entry twice;
   *    `multiple` absent or false takes one value. This holds for every
   *    declaration, `text` (the default, and every bare-key declaration)
   *    included: the ruling's sentence on `multiple` names no kind.
   *  - `text` is judged on that shape only; its values are free.
   *  - A picker's values must resolve, through the lookup the matching `expression`
   *    approver's `resolveAs` expands it with
   *    ({@link decisionOutputValueRefusal}).
   */
  private async assertDecisionOutputsMatchDeclarations(
    outputs: Record<string, unknown>,
    defs: ReturnType<typeof normalizeDecisionOutputs>,
    organizationId: string | null,
  ): Promise<void> {
    const problems: string[] = [];
    for (const def of defs) {
      const kind = def.type ?? 'text';
      // `undefined` for `text`: its shape is judged, its values are not.
      const noun: string | undefined = DECISION_OUTPUT_VALUE_NOUN[kind];
      if (!Object.prototype.hasOwnProperty.call(outputs, def.key)) continue;
      const value = outputs[def.key];
      if (isBlankDecisionOutput(value)) continue;
      const path = `\`outputs.${def.key}\``;
      const what = noun ?? 'value';
      if (def.multiple === true && !Array.isArray(value)) {
        problems.push(`${path} takes a list of ${what}s (it is declared \`multiple: true\`), not a single value`);
        continue;
      }
      if (def.multiple !== true && Array.isArray(value)) {
        problems.push(`${path} takes one ${what} (it is not declared \`multiple: true\`), not a list`);
        continue;
      }
      const values: unknown[] = Array.isArray(value) ? value : [value];
      if (!noun) {
        // Free text: one entry twice is the same answer given twice.
        const seenText = new Set<string>();
        const repeatedText = new Set<string>();
        for (const v of values) {
          const spelled = typeof v === 'string' ? `'${v}'` : JSON.stringify(v);
          (seenText.has(spelled) ? repeatedText : seenText).add(spelled);
        }
        if (repeatedText.size) problems.push(`${path} lists ${[...repeatedText].join(', ')} more than once`);
        continue;
      }
      if (values.some(v => typeof v !== 'string' || v.trim() === '')) {
        problems.push(`${path} must hold ${def.multiple === true ? `${noun}s` : `a ${noun}`} as text`);
        continue;
      }
      const seen = new Set<string>();
      const repeated = new Set<string>();
      for (const v of values as string[]) (seen.has(v) ? repeated : seen).add(v);
      if (repeated.size) {
        problems.push(`${path} lists ${[...repeated].map(v => `'${v}'`).join(', ')} more than once`);
        continue;
      }
      for (const v of seen) {
        const why = await this.decisionOutputValueRefusal(kind, v, organizationId);
        if (why) problems.push(`${path}: '${v}' ${why}`);
      }
    }
    if (!problems.length) return;
    throw new Error(
      `VALIDATION_FAILED: ${problems.join('; ')}. Nothing was recorded and the request is still pending — `
      + `decide again with values the step declares.`,
    );
  }

  /**
   * Why one value of a picker decision output resolves to nothing — the clause
   * a refusal carries — or `undefined` when it resolves. Each kind asks the
   * lookup an `expression` approver with the same `resolveAs` asks, in the
   * request's organization:
   *
   *  - `user`: a record id an account carries — {@link reassignTargetRefusal}
   *    asked with no organization, as a `user` approver asks it. A slot
   *    address (`kind:value`) or an email is not a record id.
   *  - `department`: an active department of the organization —
   *    {@link businessUnitIsLive}, the seed check of the department expansion.
   *  - `team`: a `sys_team` row ({@link readTeamRow}) not owned by another
   *    organization.
   *  - `position`: a machine name someone in the organization holds —
   *    {@link expandPositionUsers}, which matches `sys_user_position.position`
   *    by name. A `sys_position` id names no holder there, so it is refused.
   *
   * A failed read proves nothing, so it answers `undefined`, as every
   * resolution in this file reads one.
   */
  private async decisionOutputValueRefusal(
    kind: string,
    value: string,
    organizationId: string | null,
  ): Promise<string | undefined> {
    try {
      if (kind === 'user') {
        if (value.includes(':') || value.includes('@')) return 'is not a user id';
        return (await this.reassignTargetRefusal(value, null)) === undefined ? undefined : 'names no user';
      }
      if (kind === 'department') {
        return (await this.businessUnitIsLive(value, organizationId))
          ? undefined : 'names no active department in this request\'s organization';
      }
      if (kind === 'team') {
        const row = await this.readTeamRow(value);
        if (!row) return 'names no team';
        const teamOrg = teamOrganizationOf(row);
        return organizationId && teamOrg && teamOrg !== String(organizationId)
          ? 'is a team of another organization' : undefined;
      }
      if (kind === 'position') {
        return (await this.expandPositionUsers(value, organizationId)).length
          ? undefined : 'is not a position anyone holds in this request\'s organization (a position is named by its machine name)';
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  /**
   * Record a decision on a node-driven request. Honours the node's `behavior`
   * (#3266): `first_response` finalizes on the first approval; `unanimous`,
   * `quorum`, and `per_group` hold the request open until their tally is met
   * (see {@link ApprovalService.isApprovalSatisfied}). A rejection always
   * finalizes the node (one veto). When the request finalizes, returns the
   * suspended run id + node id so the caller (or {@link ApprovalService.decide})
   * can resume the flow down the matching branch.
   */
  async decideNode(
    requestId: string,
    input: { decision: 'approve' | 'reject'; actorId: string; comment?: string; attachments?: string[]; outputs?: Record<string, unknown> },
    context: ExecutionContext,
  ): Promise<{ request: ApprovalRequestRow; runId: string | null; nodeId: string | null; finalized: boolean; decision: 'approve' | 'reject'; outputs?: Record<string, unknown> }> {
    if (!requestId) throw new Error('VALIDATION_FAILED: requestId is required');
    const actorId = await this.resolveActor(input?.actorId, context);
    if (input.decision !== 'approve' && input.decision !== 'reject') {
      throw new Error('VALIDATION_FAILED: decision must be approve|reject');
    }

    // Read the raw row to reach flow_* correlation + the node config snapshot.
    const rawRows = await this.engine.find('sys_approval_request', {
      where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
    });
    const raw: any = Array.isArray(rawRows) ? rawRows[0] : null;
    if (!raw) throw new Error(`REQUEST_NOT_FOUND: ${requestId}`);
    await this.refuseUnreadableRequest(raw, requestId, context);
    if (raw.status !== 'pending') throw new Error(`INVALID_STATE: request is ${raw.status}`);

    const pendingApprovers = pendingSlateOf(raw);
    // A privileged admin may override a stuck request (#3424) even when they
    // hold no slot — the escape hatch for an approval routed to an unstaffed
    // position or to approvers who have all left.
    const isOverride = this.isOverrideActor(context, raw.organization_id ?? null, pendingApprovers);
    const slot = await this.takenSlot(pendingApprovers, actorId, context);
    const isSlotHolder = slot !== undefined;
    if (!isSlotHolder && !isOverride) {
      throw new Error(`FORBIDDEN: actor '${actorId}' is not a pending approver`);
    }
    // #4466 — the audit fact this decision would otherwise drop: the actor was
    // admitted ONLY by the override branch, holding no slot in the staffed
    // slate. An admin who IS a slot holder is approving normally, so the two
    // conditions are recorded apart rather than collapsed into "actor is admin".
    const viaOverride = isOverride && !isSlotHolder;

    const config = parseJson<ApprovalNodeConfig>(raw.node_config_json, { approvers: [], behavior: 'first_response' } as any);
    const org = raw.organization_id ?? null;
    const nodeId: string | null = raw.flow_node_id ?? raw.current_step ?? null;
    const runId: string | null = raw.flow_run_id ?? null;
    const now = this.clock.now().toISOString();

    // [#25573] `excludeSubmitter: true` holds at the decision as well as at
    // the open: the submitter never approves their own request, whatever put
    // a slot in their hands after it opened (a `position:<p>` literal they
    // were staffed into later) and through the privileged override too. The
    // reassign door and the SLA escalation keep the submitter off the slate;
    // this is the one check every approval passes through. Refused before any
    // write. A rejection approves nothing, so it stays theirs to make.
    const decider = recordedActor(context);
    // When no one but the submitter is on the slate, both refusals below name
    // the remedy the request's timeline note names (`no-approver-note.ts`)
    // instead of an approver who does not exist.
    // [#36308] Composed only when it is said, naming a position as the
    // timeline note does: the decider's pack label, else the declared label,
    // else its name. The sentence stays the English the note stores.
    // [#36463] Beside it, the end user's half: the same refusal in the
    // decider's language, as the error's `userMessage`
    // (`submitterRefusalUserMessage`), which the REST door carries to the
    // wire. The `message` is unchanged byte for byte.
    const noOneElse = namesNoOneBut(pendingApprovers, String(raw.submitter_id ?? ''));
    const refuseOwnApproval = async (
      refusal: SubmitterApprovalRefusal,
      message: (remedy: string | undefined) => string,
    ): Promise<never> => {
      const reader = this.readerLabels(context);
      const labels = noOneElse
        ? await this.notePositionLabels(slatePositions(pendingApprovers), reader)
        : undefined;
      const labelOf = (name: string): string | undefined => labels?.get(name);
      const remedy = noOneElse ? noApproverNoteText({ who: noApproverWho(pendingApprovers, labelOf) }) : undefined;
      const err = new Error(message(remedy)) as Error & { userMessage?: string };
      err.userMessage = submitterRefusalUserMessage(
        refusal, noOneElse ? pendingApprovers : undefined, reader?.sentence, labelOf,
      );
      throw err;
    };
    if (
      input.decision === 'approve' && config.excludeSubmitter === true
      && raw.submitter_id && decider && decider === String(raw.submitter_id)
    ) {
      await refuseOwnApproval('excludeSubmitter', (remedy) =>
        `FORBIDDEN: '${decider}' submitted this request, and its approval step sets excludeSubmitter, so they `
        + `cannot approve it. ${remedy
          ?? 'Another approver on the step decides it; if the submitter holds the only slot, reassign it to someone else.'}`);
    }
    // [Maintainer ruling 2026-11-17, option B] The #3424 override never
    // approves a request its actor submitted, whatever `excludeSubmitter`
    // says. It is judged on `viaOverride` — the actor was admitted ONLY by the
    // override, holding no slot — so a submitter who holds a real slot is
    // `excludeSubmitter`'s question above and is not touched here. A rejection
    // approves nothing and stays theirs, as does a recall. Refused before any
    // write, in the refusal shape of the `excludeSubmitter` check above.
    // `attachViewers` computes `viewer.can_override_approve` from the same
    // predicate, so the Approve control is not offered where this refuses.
    if (input.decision === 'approve' && viaOverride && overrideApprovesOwnRequest(raw, decider)) {
      await refuseOwnApproval('override', (remedy) =>
        `FORBIDDEN: '${decider}' submitted this request and holds no slot on it, so they cannot approve it `
        + `through the administrator override. ${remedy !== undefined
          ? `${remedy} To withdraw it instead, reject it or recall it.`
          : 'An approver on the step decides it. To move it, reassign it to someone else, reject it, or recall '
            + 'it and send the record for approval again.'}`);
    }

    // #3447 P2: decision outputs — validated BEFORE any write (audit included)
    // so an out-of-contract payload rejects atomically. The trust model is a
    // `screen` node's: the AUTHOR declares the keys (`config.decisionOutputs`),
    // the approver only fills values. A decision carrying undeclared keys is a
    // caller bug; `decision`/`requestId` are reserved by the resume envelope.
    const outputKeys = input.outputs ? Object.keys(input.outputs) : [];
    let acceptedOutputs: Record<string, unknown> | undefined;
    // Typed declarations and bare keys whitelist identically — one normalizer
    // (spec) is the single reader of the union shape.
    const declaredDefs = normalizeDecisionOutputs((config as any).decisionOutputs);
    if (outputKeys.length) {
      const declared = declaredDefs.map(d => d.key);
      if (!declared.length) {
        throw new Error(
          `VALIDATION_FAILED: this approval node declares no decisionOutputs — outputs are not accepted. `
          + `Declare the keys on the node config (decisionOutputs: [${outputKeys.map(k => `'${k}'`).join(', ')}]) `
          + `to let approvers hand them to the flow.`,
        );
      }
      const reserved = outputKeys.filter(k => k === 'decision' || k === 'requestId');
      if (reserved.length) {
        throw new Error(
          `VALIDATION_FAILED: decision output key(s) \`${reserved.join('`, `')}\` are reserved by the resume `
          + `envelope — pick different names.`,
        );
      }
      const undeclared = outputKeys.filter(k => !declared.includes(k));
      if (undeclared.length) {
        throw new Error(
          `VALIDATION_FAILED: decision output key(s) \`${undeclared.join('`, `')}\` are not declared on this `
          + `node — declared keys: ${declared.map(k => `'${k}'`).join(', ') || '(none)'}.`,
        );
      }
      acceptedOutputs = { ...input.outputs };
    }

    // objectui#2955: `required` outputs. A runtime contract, like `type` and
    // `multiple` below: the flow must
    // never resume past this node with a required key missing, because that is
    // precisely what a downstream `expression` approver reads. Before this,
    // an author's only backstop was `onEmptyApprovers` (the next node opens,
    // resolves nobody, and stalls for an admin rescue).
    //
    // APPROVE only. A reject leaves down the reject edge, where the outputs
    // are not read — demanding routing data to say "no" would block the
    // rejection. Outputs still ride a reject when the approver filled them.
    //
    // Enforced for EVERY approve path, with no elevation bypass: a one-click
    // email action link cannot fill a form, and an `auto_approve` SLA
    // escalation has nobody to ask — both must fail rather than resume the run
    // with the key missing. The escalation sweep already isolates a throwing
    // request (it catches per-request), so that decision simply stays pending
    // and visibly overdue instead of advancing into a broken node.
    if (input.decision === 'approve') {
      const missing = declaredDefs
        .filter(d => d.required === true && isBlankDecisionOutput(input.outputs?.[d.key]))
        .map(d => d.key);
      if (missing.length) {
        throw new Error(
          `VALIDATION_FAILED: decision output(s) \`${missing.join('`, `')}\` are required to approve this `
          + `request — open the approval and fill them in before approving.`,
        );
      }
    }

    // [#28658, ruling 6566731522 letter A] Each admitted output is judged
    // against its declaration's `type` and `multiple`, before any write, so a
    // value the next step cannot use is refused here and not at the step that
    // reads it. On a reject too: the outputs ride the reject's resume and the
    // `__decisionOutputs` snapshot just as they ride an approve's.
    if (acceptedOutputs) {
      await this.assertDecisionOutputsMatchDeclarations(acceptedOutputs, declaredDefs, org);
    }

    // A decision attaches only files its caller uploaded, refused before any write.
    await this.assertAttachmentsUploadedByCaller(input.attachments, org, context);

    // The run behind this request must still be resumable before ANY of it is
    // written down (#4420). Last of the refusals, first before the writes: a
    // decision recorded against a dead run is a zombie nothing later can undo,
    // and the approver is told it succeeded.
    //
    // Non-finalizing votes are checked too — a co-sign that can never reach a
    // resume is just as stuck, and catching it here keeps the tally honest.
    await this.assertRunResumable(runId, requestId);

    // [Ruling record 7344644972, option A] The service that owns this step's
    // flow judges the decision before any of it is written: a refusal answers
    // 403 with its userMessage and leaves the request pending, its approver
    // index unchanged and its run parked. Last of the refusals, for every
    // verb and the override arm alike.
    await this.decisionAdmissions.admit(raw, {
      decision: input.decision, actorId: recordedActor(context), viaOverride, comment: input.comment,
    }, context);

    // Audit the decision first so the quorum/per_group tally below sees it.
    await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
      id: uid('aact'), request_id: requestId, organization_id: org,
      step_name: nodeId, step_index: 0, action: input.decision,
      // Two facts (#21411): the PERSON who decided, and the slot the decision
      // took (see `takenSlot`) — the tally below counts it against the slate
      // by this very value. An override holds no slot and records none.
      actor_id: recordedActor(context), acted_as: slot ?? null,
      comment: input.comment ?? null,
      // #4466: the override is recorded on the DECISION, not inferred later.
      // Written as an explicit `false` for an ordinary decision so a reader can
      // tell "checked, and it was not an override" from a legacy row's `null`.
      via_override: viaOverride,
      attachments: input.attachments?.length ? input.attachments : null,
      created_at: now,
    }), { context: SYSTEM_CTX });

    // Multi-approver aggregation on approve (#3266). A rejection always
    // finalizes the node (one veto), so only the approve path can hold it open.
    // `first_response` finalizes on the first approval (falls straight through).
    const behavior = config.behavior ?? 'first_response';
    // A privileged override (an admin rescuing a stuck request, #3424) is an
    // authoritative decision, not one vote among the resolved slate — it
    // finalizes the node immediately, regardless of `unanimous`/`quorum`/
    // `per_group`. Only a real slot holder's approval feeds the multi-approver
    // tally below.
    if (input.decision === 'approve' && behavior !== 'first_response' && isSlotHolder) {
      const acts = await this.engine.find('sys_approval_action', {
        where: { request_id: requestId, step_index: 0, action: 'approve' }, limit: 1000, context: SYSTEM_CTX,
      });
      // The SLOTS approved so far — `acted_as`, never `actor_id`: a slot is
      // compared only with the slot column (#21411).
      const approved = new Set<string>((acts ?? []).map((a: any) => String(a.acted_as ?? '')).filter(Boolean));

      // Tally against the OPEN-time snapshot (already OOO-substituted) for
      // every behavior that carries one. Re-resolution survives ONLY as the
      // back-compat path for requests opened before the snapshot existed —
      // it cannot ever run for an `expression` approver (#3447 P2: decide has
      // no flow variables to evaluate against; open time is the only
      // resolution point), and those always have a snapshot.
      const snapshotGroups = (config as any).__approverGroups as Record<string, string[]> | undefined;
      let original: string[];
      let groupMap: Record<string, string[]>;
      if (snapshotGroups) {
        groupMap = snapshotGroups;
        original = Object.keys(snapshotGroups);
      } else {
        // The decision is already recorded above, so a directory outage here
        // must not fail it: the legacy re-resolution keeps the literal slot it
        // always kept (ADR-0142 D6's refusal is the node's, at open time).
        original = await this.expandApprovers(
          { approvers: config.approvers }, parseJson(raw.payload_json, undefined), org,
          {
            onDirectoryFailure: 'literal',
            // [ADR-0150 D3] The step's flow is the row's `flow:<name>` process,
            // [#31696] read from the request's own slot.
            callerPackageId: this.flowPackageOf(await this.requestFlowKey(raw)),
          },
        );
        groupMap = {};
      }

      if (!this.isApprovalSatisfied(behavior, config, original, groupMap, approved)) {
        const stillPending = original.filter(a => !approved.has(a));
        await this.engine.update('sys_approval_request', {
          id: requestId, pending_approvers: stillPending.join(','), updated_at: now,
          pending_approver_labels: await this.slateLabels(stillPending),
          // #3447 P2: a mid-tally approval may carry outputs too (unanimous /
          // per_group co-sign, each approver contributing their declared keys)
          // — accumulate them on the snapshot so the FINALIZING decision hands
          // the merged set to the flow.
          ...(acceptedOutputs ? {
            node_config_json: JSON.stringify({
              ...config,
              __decisionOutputs: { ...((config as any).__decisionOutputs ?? {}), ...acceptedOutputs },
            }),
          } : {}),
        }, { context: SYSTEM_CTX });
        await this.syncApproverIndex(requestId, stillPending, org, now, platformAdminSlotOpened(config));
        const fresh = await this.readBackRequest(requestId, context);
        return { request: fresh, runId, nodeId, finalized: false, decision: input.decision };
      }
    }

    const finalStatus = input.decision === 'approve' ? 'approved' : 'rejected';
    // #3447 P2: the full accumulated output set — earlier co-sign votes' plus
    // this finalizing decision's — resumes the run and stays snapshotted for
    // the audit trail ("what did the approvers hand the flow").
    const mergedOutputs: Record<string, unknown> | undefined =
      acceptedOutputs || (config as any).__decisionOutputs
        ? { ...((config as any).__decisionOutputs ?? {}), ...(acceptedOutputs ?? {}) }
        : undefined;
    // [ADR-0162 Execution item 8] The decision leaves the mark on a request of
    // an approval the check stamped, in the update that records it.
    await this.engine.update('sys_approval_request', {
      id: requestId, status: finalStatus, pending_approvers: null, pending_approver_labels: null, completed_at: now, updated_at: now,
      ...(stampOf(raw) !== undefined ? { unjudged_since: now } : {}),
      ...(mergedOutputs ? {
        node_config_json: JSON.stringify({ ...config, __decisionOutputs: mergedOutputs }),
      } : {}),
    }, { context: SYSTEM_CTX });
    await this.syncApproverIndex(requestId, [], org, now);
    if (config.approvalStatusField && !this.holdsBackDecision(raw, config.approvalStatusField)) {
      await this.mirrorStatusField(
        raw.object_name, raw.record_id, config.approvalStatusField, finalStatus,
        actingUserId(context), org, undefined, { request: raw, step: nodeId },
      );
    }
    const fresh = await this.readBackRequest(requestId, context);
    return { request: fresh, runId, nodeId, finalized: true, decision: input.decision, outputs: mergedOutputs };
  }

  /**
   * Continue the owning flow run after an outcome this service has already
   * authorized and written down (#3801).
   *
   * The `approval` node declares `resumeAuthority: 'service'`, so the engine
   * refuses any resume of an approval suspension that does not carry
   * {@link RESUME_AUTHORITY_SERVICE}. Every approvals-side resume goes through
   * here so the marker is stamped in ONE place — a new outcome path cannot
   * quietly ship a resume that the gate then rejects at runtime, and nothing
   * in this file hands the marker to a caller-supplied signal.
   *
   * Callers still guard on `typeof this.automation?.resume === 'function'`
   * (approvals runs fine with no automation attached) and keep their own
   * try/catch, because what a failed resume means differs per path.
   *
   * Throws when the engine REPORTS failure, not only when it throws one. The
   * engine answers a lost run with `{ success: false, code: 'RUN_NOT_FOUND' }`
   * — a plain return value that every caller here used to discard, which is
   * how an approval could be recorded, reported as resumed, and leave its flow
   * stranded forever (#4420). The thrown error carries {@link resumeCodeOf}'s
   * `resumeCode` so callers can tell a benign duplicate from a dead run.
   *
   * [#15556; the #16472 family ruling] On the SUCCESS path this also asks
   * {@link ApprovalResumeSurface.takeSubflowParentStrand} whether resuming
   * `runId` bubbled into a parent that then stranded — a fact the engine's
   * own `resume()` answer never carries (its `AutomationResult` is unchanged
   * by this card, on purpose: that value can also reach a raw REST resume
   * caller verbatim, and this is not a wire member). `undefined` on every
   * other outcome, exactly like the surface member itself.
   */
  private async serviceResume(
    runId: string,
    signal: { output?: Record<string, unknown>; branchLabel?: string; resumedBy?: string; impersonatedBy?: string },
  ): Promise<SubflowParentStrandReport | undefined> {
    const result = await this.automation!.resume!(runId, { ...signal, [RESUME_AUTHORITY_SERVICE]: true });
    const reported = result as
      | ({ success?: boolean; code?: string; error?: string; status?: string } & ResumeRefusal)
      | undefined;
    // Only an explicit `success: false` is a failure. An engine (or a test
    // double) that returns nothing is reporting nothing, and has always meant
    // "it ran".
    if (reported && typeof reported === 'object' && reported.success === false) {
      const err = new Error(
        `resume of run '${runId}' failed${reported.code ? ` [${reported.code}]` : ''}: ${reported.error ?? 'unknown error'}`,
      ) as Error & { resumeCode?: string; resumeStatus?: string; resumeRefusal?: ResumeRefusal };
      err.resumeCode = reported.code;
      err.resumeStatus = reported.status;
      // [#34579] The refusal the continuation met, as the engine reported it
      // (`AutomationResult.innerRefusal` / `.userMessage`, ruling B′ on
      // #24914) — kept beside the code and status instead of being dropped
      // here, one line before the envelope is built, which is where #13807
      // found `status` too. [#34638] Read here, once, through
      // {@link recognisedRefusal}: two channels read this value — the thrown
      // envelope (whose recogniser in `@objectstack/types` reads it again)
      // and the success channel's own strand reports (`recall`,
      // `resumeBatchOfRecalledItem`), which have no recogniser after this line.
      const refusal = ApprovalService.recognisedRefusal(reported);
      if (refusal.innerRefusal !== undefined || refusal.userMessage !== undefined) err.resumeRefusal = refusal;
      throw err;
    }
    return this.automation?.takeSubflowParentStrand?.(runId);
  }

  /** The engine failure code behind a {@link serviceResume} rejection, if any. */
  private static resumeCodeOf(err: unknown): string | undefined {
    return (err as { resumeCode?: string } | undefined)?.resumeCode;
  }

  /**
   * The engine's own run-state discriminator behind a {@link serviceResume}
   * rejection — `AutomationResult.status` — if the engine reported one
   * (#13807).
   *
   * Read as a SIBLING of {@link resumeCodeOf}, never as a substitute: the two
   * answer different questions and the stranded exit proves they are not
   * interchangeable. It reports `status: 'stranded'` and **no `code` at all**
   * (`service-automation` `engine.ts`, the resume catch arm), so a door that
   * reads only the code sees an unnamed failure and cannot tell a repairable
   * strand from a dead run — which is how the platform's own repairability
   * signal had a producer and zero consumers until this call site.
   */
  private static resumeStatusOf(err: unknown): string | undefined {
    return (err as { resumeStatus?: string } | undefined)?.resumeStatus;
  }

  /**
   * The refusal behind a {@link serviceResume} rejection — the engine's
   * `innerRefusal` / `userMessage` — or `{}` when the engine reported none
   * (#34579). A third sibling of {@link resumeCodeOf} and
   * {@link resumeStatusOf}: `code` says why a resume was refused, `status`
   * how the run ended, and this what the continuation's own data call was
   * refused with. Read by the stranded-decision envelope and, on the success
   * channel, by the recall door's own strand report (#34638).
   */
  private static resumeRefusalOf(err: unknown): ResumeRefusal {
    return (err as { resumeRefusal?: ResumeRefusal } | undefined)?.resumeRefusal ?? {};
  }

  /**
   * [#34638] The refusal pair an engine result or a subflow-parent strand
   * carries, read the way the thrown `RESUME_FAILED` reads it
   * (`strandedDecisionDetails`, `@objectstack/types`), so the two approvals
   * channels answer one engine result the same way. The engine relays what
   * a node executor returned unchecked, and node types are open to plugins:
   *
   *  - `innerRefusal` is kept only in its declared shape, read by the spec's
   *    own `FlowInnerRefusalSchema` — a `code` in the closed ADR-0112 set and
   *    a string `message`; anything else is dropped, never relayed;
   *  - `userMessage` is kept only as `declaredUserMessage` reads a marking —
   *    a blank or non-string value is no marking.
   *
   * A member that fails its read is dropped and the strand is still told.
   * Applied where the pair is built for the success channel:
   * {@link serviceResume} (a rejected resume) and {@link parentStrandReport}.
   */
  private static recognisedRefusal(source: { innerRefusal?: unknown; userMessage?: unknown }): ResumeRefusal {
    const innerRefusal = source.innerRefusal === undefined
      ? undefined
      : FlowInnerRefusalSchema.safeParse(source.innerRefusal);
    const userMessage = declaredUserMessage(source);
    return {
      ...(innerRefusal?.success ? { innerRefusal: innerRefusal.data } : {}),
      ...(userMessage !== undefined ? { userMessage } : {}),
    };
  }

  /**
   * [#34638] The {@link ResumeFailureReport} for a subflow PARENT that
   * stranded behind a resume this door issued — built in ONE place for the
   * three doors that read such a strand (`resumeRecordedOutcome`, `recall`,
   * `resumeBatchOfRecalledItem`), so they cannot drift on what the report
   * carries: the parent's `runId` and `repairable`, and the refusal the
   * parent's downstream step met when it met one (`{}` otherwise, so a
   * fault-stranded parent reports neither member), read through
   * {@link recognisedRefusal}.
   */
  private static parentStrandReport(strand: SubflowParentStrandReport): ResumeFailureReport {
    return {
      code: 'RESUME_FAILED',
      runId: strand.runId,
      status: 'stranded',
      repairable: strand.repairable,
      ...ApprovalService.recognisedRefusal(strand),
    };
  }

  /**
   * A decision or a comment attaches only files its caller uploaded.
   *
   * Every id in `attachments` must name a `sys_file` of the request's
   * organization whose uploader is the caller (`owner_id === userId`) — the
   * download door's own first rule ("the uploader may always download"), so
   * no file is attached that its caller could not already open. Anything else
   * is refused before any write, with one answer for every refused id: a file
   * the caller did not upload, an id that names no file the request's
   * organization reaches, a value that is not a list of ids, and a read of the
   * file store that fails. Nothing tells those apart.
   *
   * Not judged: a system caller (its inputs are server-minted, as the
   * file-reference rule treats every system write), and a kernel with no file
   * store (`sys_file` not registered, so no file is served from it).
   */
  private async assertAttachmentsUploadedByCaller(
    attachments: unknown,
    organizationId: string | null,
    context: ExecutionContext,
  ): Promise<void> {
    if (attachments === undefined || attachments === null) return;
    if (Array.isArray(attachments) && attachments.length === 0) return;
    if (context?.isSystem) return;
    if (!this.engine.getSchema?.('sys_file')) return;

    const refuse = (): never => {
      throw new Error(
        'VALIDATION_FAILED: attachments can only be files you uploaded yourself. '
        + 'Upload the file, then attach it again.',
      );
    };
    const userId = actingUserId(context);
    if (!userId) refuse();
    const ids = Array.isArray(attachments) ? attachments : [attachments];
    if (!ids.every((id): id is string => typeof id === 'string' && id.length > 0)) refuse();
    const wanted = [...new Set(ids as string[])];

    let rows: any[] = [];
    try {
      rows = (await this.engine.find('sys_file', {
        where: { id: { $in: wanted } },
        fields: ['id', 'owner_id'],
        limit: wanted.length,
        context: organizationId ? { ...SYSTEM_CTX, tenantId: organizationId } : SYSTEM_CTX,
      })) ?? [];
    } catch {
      refuse();
    }
    const uploadedByCaller = new Set(
      rows.filter((r) => r?.owner_id != null && String(r.owner_id) === userId).map((r) => String(r.id)),
    );
    if (!wanted.every((id) => uploadedByCaller.has(id))) refuse();
  }

  /**
   * Refuse an operation whose whole point is to advance a flow run when that
   * run no longer exists — BEFORE anything is written down (#4420).
   *
   * The half-state this prevents is the one the issue reported: a request
   * flipped to `approved`, a success toast, and a flow that never moves. Once
   * the decision row is written there is nothing left to fail cleanly.
   *
   * Two questions, both the resume's own (#26477): does a suspension exist
   * for the run at all, and can it be dispatched — is its flow still
   * registered and the node it parked on still there? A parked row outlives
   * its flow (a `DELETE /automation/:name`, an uninstall), so the first alone
   * passed a run whose flow was deleted, and the decision was recorded before
   * the resume failed with 500 `RESUME_FAILED`. Both answer the same 409
   * `RESUME_TARGET_LOST`, with nothing written.
   *
   * Deliberately permissive at the edges:
   *  - no automation attached, or an engine without `hasSuspendedRun` → no
   *    pre-flight at all (standalone approvals compositions are unaffected);
   *    an engine without `unresumableSuspensionCause` gets the first question
   *    alone;
   *  - the store cannot be READ → fail OPEN. A transient outage must not block
   *    every decision in the tenant; the post-resume check still catches a real
   *    failure and reports it loudly.
   */
  private async assertRunResumable(runId: string | null | undefined, requestId: string): Promise<void> {
    if (!runId) return;
    if (typeof this.automation?.resume !== 'function') return;
    if (typeof this.automation?.hasSuspendedRun !== 'function') return;
    let alive: boolean;
    let lostCause: string | undefined;
    try {
      alive = await this.automation.hasSuspendedRun(runId);
      if (alive && typeof this.automation.unresumableSuspensionCause === 'function') {
        lostCause = await this.automation.unresumableSuspensionCause(runId);
      }
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not verify the flow run is resumable — proceeding', {
        request: requestId, run: runId, error: err?.message ?? String(err),
      });
      return;
    }
    if (!alive) {
      throw new Error(
        `RESUME_TARGET_LOST: the flow run '${runId}' behind request ${requestId} no longer exists ` +
        `(it was cancelled, or it paused in a process that did not persist suspended runs). ` +
        `Nothing was recorded. An administrator can recall the request to release the record.`,
      );
    }
    if (lostCause !== undefined) {
      throw new Error(
        `RESUME_TARGET_LOST: the flow run '${runId}' behind request ${requestId} can never be resumed: ` +
        `${lostCause} (the flow was deleted or edited while the run was paused). ` +
        `Nothing was recorded. An administrator can recall the request to release the record.`,
      );
    }
  }

  /**
   * The run named by a recorded outcome cannot be advanced at all, because no
   * automation engine in THIS process implements the capability it needs
   * (#4420). Returns the reason, or `undefined` when the capability is there
   * and the caller should proceed.
   *
   * **Why this is not simply "not our problem".** Approvals is legitimately
   * usable with no engine attached, and {@link assertRunResumable} deliberately
   * stays out of the way for that reason. But "no engine is attached" and "no
   * run is waiting" are different facts, and only the second is benign: a
   * `flow_run_id` on the row is the request's OWN declaration that a run is
   * parked on this decision. Deciding it in a process that cannot resume it
   * reproduces #4420's reported half-state exactly — a durable decision, a
   * mirrored status field frozen mid-workflow, a flow parked forever — while
   * the caller is answered HTTP 200. The engine-less composition is the one
   * path the #4420 fix left silent, because every guard it added hangs off an
   * engine that is not there.
   *
   * **So the outcome stands, but it is never silent.** Rolling the decision
   * back is not on the table (a human really did decide, and the row is
   * already durable), and refusing every such call would break the standalone
   * compositions the pre-flight protects. What is owed is the report: `error`
   * level per AGENTS.md's durability rule — persisted state and runtime state
   * disagree and nothing looks broken from the outside — plus a `resumeError`
   * on the response, so `resumed: false` carries its reason instead of leaving
   * the caller to guess whether a resume was even attempted.
   *
   * Reuses the registered `RESUME_FAILED` code (ADR-0112 ledger) and
   * {@link serviceResume}'s message shape: the fact being reported — an
   * outcome recorded whose run did not advance — is the same one, and this
   * needs no new vocabulary of its own.
   */
  private missingRunCapability(
    runId: string,
    requestId: string,
    what: string,
    capability: 'resume' | 'cancelRun',
  ): string | undefined {
    const fn = capability === 'resume' ? this.automation?.resume : this.automation?.cancelRun;
    if (typeof fn === 'function') return undefined;
    this.logger?.error?.(
      '[approvals] no automation engine to advance the recorded outcome — the run is stranded',
      { request: requestId, run: runId, outcome: what, capability },
    );
    return (
      `${capability} of run '${runId}' failed [RESUME_FAILED]: ${what} was recorded on request ${requestId}, ` +
      `but no automation engine in this process can ${capability} its flow run — the run stays parked and the ` +
      `record's mirrored status will not advance. Compose the automation service in this host, or recall the ` +
      `request to release the record.`
    );
  }

  /**
   * Resume the run behind an outcome that has ALREADY been written down, and
   * fail loudly when it cannot be (#4420).
   *
   * For the operations whose product is the resume — a finalised decision, a
   * send-back, a resubmit. Their rows are durable by the time this runs, so a
   * failure here cannot be undone; the one thing left worth doing is refusing
   * to call it success. {@link assertRunResumable} is what keeps this rare:
   * everything it catches never reaches a write.
   *
   * `RESUME_IN_PROGRESS` is the exception — a concurrent resume is already
   * advancing the run, so the outcome stands and only `resumed` is false. So
   * is a composition with no engine at all ({@link missingRunCapability}),
   * which cannot throw without breaking every standalone deployment — it
   * reports through `resumeError` instead.
   *
   * ## The throw is truthful, not merely loud (#13807)
   *
   * Maintainer ruling 2026-09-04 (decision batch #37, option B): this door
   * KEEPS its status code — the effect landing while the run strands is still
   * a failure and must still be reported as one — and stops discarding what
   * the engine said. ⛔ Not "return 200", which the card forbids; ⛔ not
   * atomic, because rolling a real human decision back is excluded by the
   * #13937 shape-4 ruling, which binds this door's own writes too (a machine
   * that re-armed strandings by itself would re-run the node that threw,
   * forever, with nobody deciding it should).
   *
   * So the error carries {@link StrandedDecisionDetails} beside its prose:
   * `finalized` (the decision stands), `decision`, `runId`, and `repairable`
   * derived from the engine's `'stranded'` discriminator. Before this a caller
   * had a 500 and a sentence — and 500 alone reads as "the rejection did not
   * happen", which is the misreading that makes a caller retry or escalate
   * against a decision that IS durable.
   *
   * ## A resume that SUCCEEDED can still carry a strand (#15556)
   *
   * #13807 above is about THIS run failing to resume. A DIFFERENT run can
   * strand as a side effect of this one succeeding: `runId` parks inside a
   * subflow, so resuming it can bubble into a PARENT that consumed ITS OWN
   * suspension and then failed downstream (`AutomationEngine.bubbleToParent`,
   * `service-automation`). Before the #16472 family ruling that fact reached
   * nobody — `resumed: true`, no `resumeError`, and the `runId` this method
   * returns names the run that is genuinely fine, never the stranded parent.
   * The ruling (option A): the door's status code still does not move — this
   * method still returns normally — but `resumeFailure` on the return value
   * carries the PARENT's `runId` and `repairable`, read via
   * {@link serviceResume}'s post-success
   * {@link ApprovalResumeSurface.takeSubflowParentStrand} check, and
   * `resumeError` carries the same event in prose. Absent on every OTHER
   * success — a plain resume, or one whose subflow parent (if any) advanced
   * cleanly — so a caller reading this member sees a report only when there
   * is one to make, exactly {@link ApprovalDecisionResult.resumeFailure}'s
   * absence rule.
   *
   * @param what - how the recorded outcome reads in the error, e.g.
   *   `"the approve decision"`.
   * @param decision - the outcome label for the machine-readable envelope
   *   (`'approve'` / `'reject'` / `'revise'` / `'resubmit'`). Passed
   *   explicitly rather than parsed back out of `what` or the signal: the
   *   prose is for humans and `output` is the flow's, and neither is a place
   *   to keep a wire value.
   */
  private async resumeRecordedOutcome(
    runId: string,
    requestId: string,
    what: string,
    signal: { output?: Record<string, unknown>; branchLabel?: string; resumedBy?: string; impersonatedBy?: string },
    decision: string,
  ): Promise<{ resumed: boolean; resumeError?: string; resumeFailure?: ResumeFailureReport }> {
    const missing = this.missingRunCapability(runId, requestId, what, 'resume');
    if (missing) return { resumed: false, resumeError: missing };
    try {
      const bubbleStrand = await this.serviceResume(runId, signal);
      if (bubbleStrand) {
        // #15556: this door's OWN resume succeeded — `runId` really did
        // advance — but the subflow parent it bubbled into did not. Told on
        // BOTH halves of the ONE telling (spec docblock, `ApprovalDecisionResult`):
        // `resumeFailure` for a machine, `resumeError` for a human, never
        // gated on `resumed`, which stays `true` here. ⛔ No NEW log line: the
        // #16472 ruling left logging alone — `bubbleToParent`'s own `error`
        // line (`service-automation`) already said this ONCE, with the
        // consequence and the fix, per AGENTS.md's "say it once" durability
        // rule; a second statement here would be the same event twice.
        return {
          resumed: true,
          resumeError:
            `RESUME_FAILED: ${what} was recorded on request ${requestId} and its own flow run '${runId}' ` +
            `resumed, but the subflow parent above it — run '${bubbleStrand.runId}' — consumed its ` +
            `suspension and is now stranded: ${bubbleStrand.error}`,
          resumeFailure: ApprovalService.parentStrandReport(bubbleStrand),
        };
      }
      return { resumed: true };
    } catch (err: any) {
      const reason = err?.message ?? String(err);
      if (ApprovalService.resumeCodeOf(err) === 'RESUME_IN_PROGRESS') {
        this.logger?.warn?.('[approvals] resume skipped — already in progress', {
          request: requestId, run: runId, outcome: what,
        });
        return { resumed: false, resumeError: reason };
      }
      // #13807: the engine's own discriminator decides `repairable`, never
      // this door and never the message text. `'stranded'` is the ONE exit
      // that journalled a repair snapshot, so it is the one exit an operator
      // can act on; every other failure (a lost run, an engine too old to
      // report a status) is honestly `false`.
      const status = ApprovalService.resumeStatusOf(err);
      const repairable = status === 'stranded';
      this.logger?.error?.('[approvals] resume failed — the run is stranded', {
        request: requestId, run: runId, outcome: what, error: reason, status, repairable,
      });
      // #15389: keep the continuation this resume was carrying, so
      // `continueRestoredRun` can re-issue it EXACTLY once an operator re-arms
      // the pause. Only on the repairable exit — the one whose suspension the
      // engine journalled a snapshot for; on any other failure there is no
      // pause to put back and a stash would be recovery bookkeeping for a
      // repair that cannot happen. Awaited (the row must carry it before the
      // caller can act on the throw) but never allowed to replace the throw.
      if (repairable) {
        await this.journalStrandedContinuation(requestId, {
          branchLabel: signal.branchLabel, output: signal.output, decision, what,
          ...(signal.resumedBy ? { resumedBy: signal.resumedBy } : {}),
          ...(signal.resumedBy && signal.impersonatedBy ? { impersonatedBy: signal.impersonatedBy } : {}),
        });
      }
      // [#34579] The refusal the continuation met rides the same envelope —
      // the status code still does not move (#13807 B), but an approver whose
      // decision stranded on a record hook's refusal is told WHICH refusal.
      // The recogniser drops anything not in the declared shape.
      throw strandedDecisionFailure(
        `RESUME_FAILED: ${what} was recorded on request ${requestId}, but its flow run '${runId}' ` +
        `could not be resumed and is now stranded: ${reason}`,
        { finalized: true, decision, runId, repairable, ...ApprovalService.resumeRefusalOf(err) },
      );
    }
  }

  /**
   * Public contract entrypoint (ADR-0019). Records a decision on a node-driven
   * request via {@link ApprovalService.decideNode} and, when it finalizes,
   * resumes the owning flow run down the matching `approve` / `reject` edge.
   *
   * A finalising decision whose run cannot be resumed FAILS (#4420). The
   * decision is already durable by then, so the failure cannot be rolled back
   * — but it must not be reported as success either: this used to answer HTTP
   * 200 with `resumed: true` while the flow stayed parked forever, which left
   * the approver with no signal and the record mirroring a stage it never
   * reached. `decideNode`'s pre-flight means the common case (the run died
   * before the decision) never gets this far; what survives here is a genuine
   * race, and it names the stranded run.
   *
   * [#24753] A decision that ends the approval process tells the submitter its
   * outcome (`approval.approved` / `approval.rejected`,
   * {@link ApprovalService.notifyDecisionOutcome}).
   *
   * A reject carries its reason: a missing or blank `comment`, or one that is
   * not a string, is refused before anything is read or written —
   * `400 VALIDATION_ERROR` with the sentence the `approval_reject` action door
   * answers, judged by the same rules (`validateActionParams` over the
   * `textarea` param that action declares). Every human door reaches this
   * member (the REST route, the SDK, the action door that forwards to the
   * route, the action link with the reason its confirm page asks for). The SLA sweep's auto-reject
   * calls `decideAndResume` and the revision-limit reject writes its own row,
   * so neither passes through here. An approve keeps its comment optional.
   */
  async decide(
    requestId: string,
    input: ApprovalDecisionInput,
    context: ExecutionContext,
  ): Promise<ApprovalDecisionResult> {
    if (input?.decision === 'reject') {
      const issues = rejectReasonIssues(input.comment);
      if (issues.length > 0) {
        throw Object.assign(
          new Error(`Invalid action params: ${issues.map((i) => i.message).join('; ')}`),
          { status: 400, code: 'VALIDATION_ERROR' },
        );
      }
    }
    return this.decideAndResume(requestId, input, context, 'outcome');
  }

  /**
   * {@link ApprovalService.decide}'s body, with WHO TELLS THE SUBMITTER named by
   * the caller (#24753). `'outcome'` — every human door: the decision tells the
   * submitter itself, once the resume has shown whether it ended the process.
   * `'escalation'` — the SLA sweep's auto-decision only: the escalation's own
   * submitter notice tells them, under the node's declared
   * `escalation.notifySubmitter` switch ({@link ApprovalService.escalateRequest}),
   * so `notifySubmitter: false` keeps meaning that the submitter hears nothing
   * about it. A parameter rather than a reading of the actor: the sweep's
   * {@link SLA_ACTOR_ID} is an acting identity, never a discriminator.
   */
  private async decideAndResume(
    requestId: string,
    input: ApprovalDecisionInput,
    context: ExecutionContext,
    submitterToldBy: 'outcome' | 'escalation',
  ): Promise<ApprovalDecisionResult> {
    const result = await this.decideNode(requestId, input, context);
    // [ADR-0162 Execution item 8] After the resume, the door judges the
    // approval: the outcome is written only once it is over.
    const judge = () => this.judgeApprovalAfterDoor(
      result.request, `the ${result.decision} decision`, { requestId: String(requestId), actorId: actingUserId(context) },
    );

    let resumed = false;
    let resumeError: string | undefined;
    let resumeFailure: ResumeFailureReport | undefined;
    // No `typeof this.automation?.resume === 'function'` guard here (#4420):
    // skipping the call when no engine is attached is precisely how a decision
    // against a parked run returned 200 / `resumed: false` with nothing logged.
    // `resumeRecordedOutcome` reports that composition gap instead of hiding it.
    if (result.finalized && result.runId) {
      const branchLabel = result.decision === 'approve'
        ? APPROVAL_BRANCH_LABELS.approve
        : APPROVAL_BRANCH_LABELS.reject;
      // Ruling A on `FlowSchema.runAs`: the decider rides the hand-off, so the
      // nodes after the decision run as the person who decided — the person
      // the verdict mirror above already wrote as. The SLA sweep's context
      // vouches for nobody, so its auto-decision names no decider and the run
      // keeps the identity it had.
      const decider = actingUserId(context);
      // The administrator at the keyboard when this decision came from an
      // impersonation session, off the decision request's own context (the
      // session), never off the input: the decider's segment names them, as
      // the decision's own audit row does. Only beside a decider.
      const impersonatedBy = decider ? impersonatorOf(context) : undefined;
      let outcome: Awaited<ReturnType<ApprovalService['resumeRecordedOutcome']>>;
      try {
        outcome = await this.resumeRecordedOutcome(
          result.runId, requestId, `the ${result.decision} decision`,
          {
            branchLabel,
            // #3447 P2: accepted decision outputs ride the resume envelope and
            // land as `<nodeId>.<key>` flow variables — a later approval node's
            // `expression` approver reads them as `vars.<nodeId>.<key>`.
            // Reserved keys are spread LAST so no output can shadow them (the
            // whitelist already rejects them; this is defense in depth).
            output: { ...(result.outputs ?? {}), decision: result.decision, requestId },
            ...(decider ? { resumedBy: decider } : {}),
            ...(impersonatedBy ? { impersonatedBy } : {}),
          },
          result.decision,
        );
      } catch (err) {
        // [ADR-0162 Execution item 8] A run that failed after the decision
        // ended where it stopped: the door judges it before it reports the strand.
        await judge();
        throw err;
      }
      resumed = outcome.resumed;
      resumeError = outcome.resumeError;
      resumeFailure = outcome.resumeFailure;
    }

    // [#24753] After the resume, never before it: only the continuation shows
    // whether this decision ended the process or moved it to a further
    // approval step. A resume that strands has thrown above, so — as on the
    // send-back — a stranded decision tells no one.
    // An approval the door abandoned told its submitter so itself.
    const judgement = result.finalized ? await judge() : undefined;
    if (result.finalized && submitterToldBy === 'outcome' && judgement !== 'abandoned') {
      await this.notifyDecisionOutcome(result.request, result.decision, input.comment, context);
    }

    return {
      request: result.request,
      finalized: result.finalized,
      decision: result.decision,
      runId: result.runId,
      resumed,
      ...(resumeError ? { resumeError } : {}),
      // [#15556; #16472 ruling] Additive — see the field's own docblock in
      // `@objectstack/spec/contracts`'s absence rule: omitted entirely rather
      // than `undefined`, so a consumer that merely checks `'resumeFailure'
      // in result` reads presence correctly.
      ...(resumeFailure ? { resumeFailure } : {}),
    };
  }

  /**
   * [#24753] Tell the submitter how their approval ended. A send-back
   * (`approval.returned`) and a question (`approval.request_info`) already
   * reached them; the decision itself reached no one, so a submitter learned
   * their request was approved or rejected only by opening the inbox.
   *
   * ONE TOPIC PER OUTCOME — `approval.approved`, `approval.rejected`. Every
   * topic in the `approval.*` vocabulary names what happened to the request
   * (`requested`, `returned`, `reassigned`, `escalated`), and these two are the
   * request's own terminal statuses, as `returned` is. So the payload stays the
   * closed {@link ApprovalNotificationPayload} with no outcome field, and the
   * preference matrix — matched on the exact topic or `*` — can mute one
   * outcome and keep the other.
   *
   * The shape is the sibling notices': addressed to the request's own
   * `submitter_id`, the record named by {@link ApprovalService.subjectNamesFor}
   * (#23556), a non-empty body (#21847), deep-linked to the request by
   * `notify()`, the decider as the actor. The body is one English sentence,
   * like every approval notification — none of them reads the caller's locale;
   * the decider's comment, when they wrote one, follows it as its own paragraph.
   *
   * Told nothing:
   *  - a submitter who made the decision themselves — they already know;
   *  - anyone, when the decision ENDS A STEP and not the process: a resume that
   *    opened a further approval step on the run that carries the request's
   *    record (the next approval node down the edge this decision took, in the
   *    same run or, past a `subflow` child, in its parent; #37806) leaves the
   *    outcome to that step's decision. Measured after the resume, never read off the graph, because a
   *    decision gateway can skip a later step and only the run knows whether it
   *    did. A co-sign vote that leaves the request pending never gets here;
   *  - anyone, for the SLA sweep's auto-decision ({@link ApprovalService.decideAndResume}).
   *
   * Best-effort like every `notify()`: the decision is durable before this runs,
   * so nothing here can fail it.
   */
  private async notifyDecisionOutcome(
    request: ApprovalRequestRow,
    decision: 'approve' | 'reject',
    comment: string | undefined,
    context: ExecutionContext,
  ): Promise<void> {
    const submitter = request.submitter_id != null ? String(request.submitter_id) : '';
    if (!submitter || recordedActor(context) === submitter) return;
    if (request.flow_run_id) {
      let nextStepOpened: boolean;
      try {
        // [#37806] Across the run that carries the record (ADR-0162 Execution
        // item 7), never the decided request's own run alone: a step decided
        // in a `subflow` child hands the next step to its parent, which opens
        // it under the PARENT's run id. The child inherits the parent's record
        // run, so one probe sees both. A `map` item whose item is a record
        // carries its own, so its outcome does not wait for the next item: "over"
        // is judged for each record. The served row does not carry the column,
        // so it is read off the stored row; a request opened before requests
        // recorded it falls back to its own run, as before.
        const own = await this.engine.find('sys_approval_request', {
          where: { id: request.id }, fields: ['record_run_id'], limit: 1, context: SYSTEM_CTX,
        });
        const recordRunId = Array.isArray(own) ? own[0]?.record_run_id : undefined;
        const where = recordRunId
          ? { record_run_id: String(recordRunId), status: 'pending' }
          : { flow_run_id: request.flow_run_id, status: 'pending' };
        const next = await this.engine.find('sys_approval_request', {
          where, fields: ['id'], limit: 1, context: SYSTEM_CTX,
        });
        nextStepOpened = Array.isArray(next) && next.length > 0;
      } catch (err: any) {
        this.logger?.warn?.('[approvals] could not tell whether a decision ended its approval process — its submitter is not told the outcome', {
          request: request.id, run: request.flow_run_id, error: err?.message ?? String(err),
        });
        return;
      }
      if (nextStepOpened) return;
    }
    const approved = decision === 'approve';
    const note = comment?.trim();
    // [#24978] The decider's comment, when there is one, rides under the
    // sentence as written — a hole of its own, never translated.
    await this.notify({
      topic: approved ? 'approval.approved' : 'approval.rejected',
      organizationId: request.organization_id,
      audience: [submitter],
      actorContext: context,
      source: { object: 'sys_approval_request', id: request.id },
      about: { object: request.object_name, recordId: request.record_id },
      text: (subject) => approvalNotificationText({
        title: approved ? 'approvalApprovedTitle' : 'approvalRejectedTitle',
        body: note
          ? (approved ? 'approvalApprovedWithCommentBody' : 'approvalRejectedWithCommentBody')
          : (approved ? 'approvalApprovedBody' : 'approvalRejectedBody'),
        params: note ? { ...subject, comment: note } : subject,
      }),
    });
  }

  /**
   * Withdraw an undecided request. Finalises the row as
   * `recalled`, releases the record lock (keyed on pending status), mirrors
   * the status field when configured, and resumes the owning flow run down
   * the `reject` branch with `output.decision = 'recall'` — leaving the run
   * suspended forever would leak it.
   *
   * ADR-0044: also valid on the LATEST `returned` request of its run — the
   * submitter abandons the revision window instead of resubmitting. The run
   * is then paused at the revise-window node (no reject edge), so it is
   * terminally cancelled via {@link ApprovalResumeSurface.cancelRun} rather
   * than resumed.
   *
   * ## A tolerated resume failure is told in FIELDS too (#15970)
   *
   * The #16472 family ruling (option A) leaves this door's no-throw exactly as
   * it is — the withdrawal is the point and it is durable either way — and
   * fills {@link ApprovalRecallResult.resumeFailure} beside the prose
   * {@link ApprovalRecallResult.resumeError}: the registered code, the `runId`
   * of the run that is ACTUALLY stranded, and `repairable` straight off the
   * engine's own `AutomationResult.status`. Two shapes reach it — this door's
   * own resume stranding (the `catch` below), and a resume that succeeded
   * while the subflow parent above it stranded (#15556's shape, reported on a
   * `resumed: true` answer). Everything else answers as it always did: absent,
   * which per the member's docblock means "no report was made", never "no run
   * is stranded".
   *
   * The #3424 privileged override reaches a PENDING request only (#12775,
   * maintainer ruling 2026-09-02). On `returned` an override actor is refused
   * exactly as any other non-submitter: the gate is spelled as `attachViewers`
   * computes `viewer.can_override`, so the gate, the
   * {@link ApprovalService.isOverrideActor} doc block and the viewer flag agree
   * at one point.
   */
  async recall(
    requestId: string,
    input: ApprovalRecallInput,
    context: ExecutionContext,
  ): Promise<ApprovalRecallResult> {
    if (!requestId) throw new Error('VALIDATION_FAILED: requestId is required');
    const actorId = await this.resolveActor(input?.actorId, context);

    const rawRows = await this.engine.find('sys_approval_request', {
      where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
    });
    const raw: any = Array.isArray(rawRows) ? rawRows[0] : null;
    if (!raw) throw new Error(`REQUEST_NOT_FOUND: ${requestId}`);
    await this.refuseUnreadableRequest(raw, requestId, context);
    const inReviseWindow = raw.status === 'returned';
    if (raw.status !== 'pending' && !inReviseWindow) {
      throw new Error(`INVALID_STATE: request is ${raw.status}`);
    }
    // The submitter withdraws their own request — while it is `pending`, or
    // while it is `returned` (ADR-0044: abandoning the revision instead of
    // resubmitting). A privileged admin may recall a PENDING request to
    // release a stuck record (#3424) — and only a pending one. This
    // short-circuit used to sit above ADR-0044's widened state check with no
    // status test of its own, so it also admitted the override caller on
    // `returned`: a reach no UI ever offered (`viewer.can_override` is ANDed
    // with `status === 'pending'` where it is computed, in `attachViewers`)
    // and no pin ever held. #12775 (maintainer ruling 2026-09-02) re-scoped it
    // to `pending`, spelled exactly as the viewer flag, so the gate, the
    // `isOverrideActor` doc block and the flag agree at one point. On
    // `returned` the override caller is judged exactly as any other
    // non-submitter: the branch below, its catalog sentence, its `FORBIDDEN`
    // wire code.
    //
    // [#11993] Only the refusal's user-facing half changed there: it used to be
    // one hardcoded English sentence that Console rendered verbatim in a
    // toast. See {@link ApprovalService.userFacingRefusal}.
    const overrideAdmits = raw.status === 'pending'
      && this.isOverrideActor(context, raw.organization_id ?? null, pendingSlateOf(raw));
    // A request with no submitter is recalled only through the arm above (a
    // system context or the override actor, on `pending`): `actsAsSubmitter`
    // answers no for every actor there.
    if (!overrideAdmits && !actsAsSubmitter(raw, actorId)) {
      // The developer's half: the ids the catalog sentence deliberately does
      // not name (the throw site knows the submitter only as an opaque user
      // id), kept where a developer reads them and a user never does.
      const submitterNamed = raw.submitter_id ? `submitter '${String(raw.submitter_id)}'` : 'no submitter';
      const developerMessage =
        `[approvals] recall refused: actor '${actorId}' is not the submitter of request `
        + `'${requestId}' (${submitterNamed}) and holds no admin override `
        + `for a '${raw.status}' request (the override reaches pending requests only)`;
      this.logger?.warn?.(developerMessage, {
        request: requestId,
        actor: actorId,
        submitter: String(raw.submitter_id),
        status: raw.status,
      });
      throw new Error(
        `FORBIDDEN: ${this.userFacingRefusal('approval_recall_not_submitter', context)}`,
      );
    }
    // A returned request is only recallable while it is still the run's live
    // frontier — a resubmitted (or later-node) request supersedes it.
    if (inReviseWindow) await this.assertLatestForRun(raw);

    const config = parseJson<ApprovalNodeConfig>(raw.node_config_json, { approvers: [], behavior: 'first_response' } as any);
    const org = raw.organization_id ?? null;
    const nodeId: string | null = raw.flow_node_id ?? raw.current_step ?? null;
    const runId: string | null = raw.flow_run_id ?? null;
    const now = this.clock.now().toISOString();

    await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
      id: uid('aact'), request_id: requestId, organization_id: org,
      step_name: nodeId, step_index: 0, action: 'recall',
      actor_id: recordedActor(context), comment: input.comment ?? null, created_at: now,
    }), { context: SYSTEM_CTX });

    await this.engine.update('sys_approval_request', {
      id: requestId, status: 'recalled', pending_approvers: null, pending_approver_labels: null, completed_at: now, updated_at: now,
    }, { context: SYSTEM_CTX });
    await this.syncApproverIndex(requestId, [], org, now);
    if (config.approvalStatusField) {
      // [#24577] A recall abandons the request: a field whose options do not
      // declare `recalled` goes back to its value at submit.
      await this.mirrorStatusField(
        raw.object_name, raw.record_id, config.approvalStatusField, 'recalled',
        actingUserId(context), org, { payloadJson: raw.payload_json }, { request: raw, step: nodeId },
      );
    }
    // [ADR-0162 Execution item 8] The recall abandons the approval at its open
    // request: the marks its earlier decisions left are cleared.
    await this.clearEarlierMarks(raw);

    // A recall ABANDONS the request, so a run that cannot be resumed must not
    // fail the call — the withdrawal and the record-lock release are the point,
    // and they have already happened. It is still reported rather than
    // swallowed: `resumed: false` plus a reason, logged at error (#4420).
    //
    // [#15970; the #16472 family ruling, option A] ⛔ The no-throw above stays
    // — the ruling upholds it by name. What changes is that the reason stops
    // being prose ALONE: the discriminator the engine already stamped reaches
    // the caller on {@link ApprovalRecallResult.resumeFailure} as well, so an
    // operator can read `repairable` instead of parsing a sentence. The same
    // two halves of ONE telling `decide` carries since #15556 — and, exactly
    // like there, only where this package's OWN ledger row lets it be told:
    // `RESUME_FAILED` and no other code (`error-code-ledger.zod.ts`,
    // `'@objectstack/plugin-approvals'`).
    let resumed = false;
    let resumeError: string | undefined;
    let resumeFailure: ResumeFailureReport | undefined;
    if (inReviseWindow) {
      // ADR-0044: the run is paused at the revise-window node, which has no
      // reject out-edge to resume down — terminally cancel it instead.
      if (runId) {
        resumeError = this.missingRunCapability(runId, requestId, 'the recall', 'cancelRun');
        if (!resumeError) {
          // [#28230] Read the batch above the item while the item's
          // suspension still carries the linkage: `cancelRun` removes it.
          const batch = await this.batchAboveItem(runId);
          let cancelled: unknown;
          try {
            cancelled = await this.automation!.cancelRun!(runId, `approval request ${requestId} recalled during revision`);
          } catch (err: any) {
            resumeError = err?.message ?? String(err);
            this.logger?.error?.('[approvals] cancelRun after revise-window recall failed — the run may be stranded', {
              request: requestId, run: runId, error: resumeError,
            });
          }
          // [#28183] `cancelRun` never touches a parent, so a batch whose
          // `map` item this was would stay parked with nothing to wake it.
          if (cancelled === true) ({ resumeError, resumeFailure } = await this.resumeBatchOfRecalledItem(runId, requestId, batch));
        }
      }
    } else if (runId) {
      resumeError = this.missingRunCapability(runId, requestId, 'the recall', 'resume');
      if (!resumeError) {
        try {
          const bubbleStrand = await this.serviceResume(runId, {
            branchLabel: APPROVAL_BRANCH_LABELS.reject,
            output: { decision: 'recall', requestId },
          });
          resumed = true;
          if (bubbleStrand) {
            // [#15556; #15970] This door's OWN resume succeeded — `runId` did
            // advance — but the subflow parent it bubbled into did not, so
            // `resumed` stays `true` and the strand rides beside it exactly as
            // `ApprovalRecallResult.resumed`'s own docblock declares. Read
            // (and cleared) by {@link serviceResume}; #17908 landed the
            // producer for the `decide` door and left this door's copy of the
            // value discarded. ⛔ No new log line: `bubbleToParent`'s `error`
            // line in `service-automation` already said this ONCE.
            resumeError =
              `RESUME_FAILED: the recall was recorded on request ${requestId} and its own flow run ` +
              `'${runId}' resumed, but the subflow parent above it — run '${bubbleStrand.runId}' — ` +
              `consumed its suspension and is now stranded: ${bubbleStrand.error}`;
            resumeFailure = ApprovalService.parentStrandReport(bubbleStrand);
          }
        } catch (err: any) {
          resumeError = err?.message ?? String(err);
          this.logger?.error?.('[approvals] resume after recall failed — the run may be stranded', {
            request: requestId, run: runId, error: resumeError,
          });
          // #13807's derivation, unchanged and re-used rather than re-invented:
          // the engine's own `AutomationResult.status` decides `repairable`,
          // never this door and never the message text.
          const status = ApprovalService.resumeStatusOf(err);
          const repairable = status === 'stranded';
          // #15389: recall resumes directly rather than through
          // `resumeRecordedOutcome`, so its stranded exit needs the same stash
          // — otherwise a recalled run is the one outcome whose re-issue would
          // have to be rebuilt from the row instead of replayed.
          if (repairable) {
            // [#15970] …and the same exit is the one an operator can act on,
            // so it is the one that carries a machine-readable report. ⛔ The
            // other exits report NOTHING rather than a rounded-off code: a
            // lost run's honest code is `RESUME_TARGET_LOST` and the tolerated
            // duplicate's is `RESUME_IN_PROGRESS`, and this package's ledger
            // row admits neither — stamping `RESUME_FAILED` there would make
            // the discriminator lie about WHICH failure this was, which is the
            // defect this card is fixing, one field over. Absence is declared
            // legitimate by the member's own docblock ("An absent member means
            // no report was made, never that no run is stranded") and is what
            // `resumeRecordedOutcome` answers on those same exits.
            //
            // [#34638] …and it tells the refusal the continuation met, when
            // it met one — the pair the decision doors' thrown envelope
            // carries since #34579, under the same names; `{}` for a fault.
            resumeFailure = {
              code: 'RESUME_FAILED', runId, status: 'stranded', repairable: true,
              ...ApprovalService.resumeRefusalOf(err),
            };
            await this.journalStrandedContinuation(requestId, {
              branchLabel: APPROVAL_BRANCH_LABELS.reject,
              output: { decision: 'recall', requestId },
              decision: 'recall', what: 'the recall',
            });
          }
        }
      }
    }

    // [ADR-0162 Execution item 8] After the resume or the cancel the recall
    // made, the door judges the approval.
    await this.judgeApprovalAfterDoor(raw, 'the recall');

    const fresh = await this.readBackRequest(requestId, context);
    return {
      request: fresh,
      runId,
      resumed,
      ...(resumeError ? { resumeError } : {}),
      // [#15970; #16472 ruling] Additive, and OMITTED rather than set to
      // `undefined` — the same spelling `decide` uses — so a consumer that
      // reads presence with `'resumeFailure' in result` reads it correctly.
      ...(resumeFailure ? { resumeFailure } : {}),
    };
  }

  /**
   * [#28230] The batch run parked on the revise-window item `itemRunId`, read
   * before the recall cancels the item — {@link ApprovalResumeSurface.suspendedMapParentOf}
   * reads the item's own `$parentRunId`, which `cancelRun` removes with the
   * item's suspension. Never throws: a failed read is carried to
   * {@link resumeBatchOfRecalledItem}, which tells it once the cancel is done,
   * as it always told a failed lookup.
   *
   * It used to be the entry of `listSuspendedRunsDurable()` parked on
   * `map:<itemRunId>`, read after the cancel. That listing reads one capped
   * page of a DB-backed store, and a process adds only what it parked itself,
   * so a batch another process parked behind more than 1000 runs was not
   * found and stayed parked with nothing said.
   */
  private async batchAboveItem(itemRunId: string): Promise<BatchLookup> {
    if (typeof this.automation?.suspendedMapParentOf !== 'function') return {};
    try {
      return { parent: await this.automation.suspendedMapParentOf(itemRunId) };
    } catch (err) {
      return { lookupFailure: err };
    }
  }

  /**
   * [#28183] Wake the batch above a run a revise-window recall just cancelled.
   *
   * On a batch sign-off the cancelled run is a `map` item, and its batch run is
   * parked on `map:<itemRunId>`. `cancelRun` never touches that parent, so
   * before this the batch waited for an operator's parent-id resume that
   * nothing prompted. This issues that same resume: the engine reads the
   * item's `cancelled` run history, records the item's slot as its cancelled
   * marker (outside `count`) and moves the map on to its next item or its end
   * — the shape the cancelled-item ruling (6523833308) set. No new shape and
   * no new code: a resume the engine refuses or strands is told exactly as
   * this door's own resume is.
   *
   * Only a run parked at the built-in `map` node on that item is woken: the
   * engine records the marker for no other node, and re-running any other
   * node would advance it past the item with nothing recorded. Whatever is
   * missing to prove that — no `suspendedMapParentOf`, no `getFlow`, no
   * such parent — leaves things exactly as they were before, which for a
   * recall with no batch above it is the whole answer. The parent is the one
   * {@link batchAboveItem} read before the cancel.
   *
   * [#37763] The record-delete void ({@link cancelForDeletedRecord}) cancels
   * a batch item's run for the same want of a decision, and wakes its batch
   * through this same call; `cause` only names, in what this tells, which of
   * the two cancelled the item.
   */
  private async resumeBatchOfRecalledItem(
    itemRunId: string,
    requestId: string,
    batch: BatchLookup,
    cause: 'recall' | 'record-delete' = 'recall',
  ): Promise<{ resumeError?: string; resumeFailure?: ResumeFailureReport }> {
    const recorded = cause === 'recall'
      ? `the recall was recorded on request ${requestId}`
      : `request ${requestId} was cancelled because its record was deleted`;
    let batchRunId: string | undefined;
    try {
      if ('lookupFailure' in batch) throw batch.lookupFailure;
      const parent = batch.parent;
      if (!parent) return {};
      if (typeof this.automation?.getFlow !== 'function') return {};
      // [#31696] The parent's flow name is its slot key: read the body filed under it.
      const flow: any = typeof this.automation.getRunFlow === 'function'
        ? this.automation.getRunFlow({ flowName: parent.flowName })
        : await this.automation.getFlow(parent.flowName);
      const node = Array.isArray(flow?.nodes) ? flow.nodes.find((n: any) => n?.id === parent.nodeId) : undefined;
      if (node?.type !== 'map') return {};
      batchRunId = parent.runId;
      const bubbleStrand = await this.serviceResume(batchRunId, {});
      if (!bubbleStrand) return {};
      // The batch advanced; a run above it (a subflow parent) did not.
      return {
        resumeError:
          `RESUME_FAILED: ${recorded} and cancelled its run '${itemRunId}', ` +
          `and the batch run '${batchRunId}' above it resumed, but the subflow parent above that — run ` +
          `'${bubbleStrand.runId}' — consumed its suspension and is now stranded: ${bubbleStrand.error}`,
        resumeFailure: ApprovalService.parentStrandReport(bubbleStrand),
      };
    } catch (err: any) {
      const message = err?.message ?? String(err);
      this.logger?.error?.(
        cause === 'recall'
          ? '[approvals] resuming the batch after a revise-window recall of its item failed — the batch may stay parked'
          : '[approvals] resuming the batch after its item\'s record was deleted failed — the batch may stay parked',
        { request: requestId, run: itemRunId, batchRun: batchRunId, error: message },
      );
      const at = batchRunId ? `resuming the batch run '${batchRunId}' above it` : 'looking up the batch run above it';
      return {
        resumeError: `${recorded} and cancelled its run '${itemRunId}', but ${at} failed: ${message}`,
        // Only the engine's own stranded exit is told in fields, as in `recall`.
        ...(batchRunId && ApprovalService.resumeStatusOf(err) === 'stranded'
          ? {
            resumeFailure: {
              code: 'RESUME_FAILED' as const, runId: batchRunId, status: 'stranded' as const, repairable: true,
              ...ApprovalService.resumeRefusalOf(err),
            },
          }
          : {}),
      };
    }
  }

  // ── Record-delete lifecycle linkage (#13568) ─────────────────

  /**
   * Void every `pending` request about a record that has just been DELETED
   * (#13568, maintainer ruling 2026-08-31 「同意」).
   *
   * ## What the ruling asked for, and what each half costs
   *
   *   status → `cancelled`, a machine-readable `cancel_reason`, the row KEPT
   *   for audit, and the request out of the pending count and the inbox's
   *   default view.
   *
   * The last clause needs both writes below, not just the status one: the
   * inbox's "My Pending" tab pages the request table by `status`, but the
   * approver filter resolves through the normalized `sys_approval_approver`
   * index (#1745), which is keyed on nothing but `request_id`. Leaving the
   * index rows behind would keep the request in `approverRequestIds`' answer
   * for every approver forever — so {@link syncApproverIndex} clears them, the
   * same call every other exit from `pending` makes.
   *
   * ## The run the request gated is cancelled (#37763)
   *
   * Maintainer ruling 2026-11-28 (option A, card comment 7237973760): the flow
   * run parked on the voided request is cancelled in the same step, end state
   * `cancelled`, reason "the record was deleted" — see
   * {@link cancelRunsOfVoidedRequest}, which also cancels a `subflow` chain
   * above it and wakes a batch whose item it was. Runs parked by deletes that
   * landed before this are not cleaned up (ruled with the option).
   *
   * ## Three things this deliberately does NOT do
   *
   * 1. **No status mirror-back.** Every other terminal transition calls
   *    {@link mirrorStatusField} to write the outcome onto the subject record's
   *    `approvalStatusField`. Here the subject record is precisely what no
   *    longer exists, so that write is guaranteed to fail — it is the very
   *    `update_record(...) failed: Record ... not found` this card's own
   *    forensics recorded on the reject door. Skipped by construction, not by a
   *    swallowed error.
   *
   * 2. **No flow resume.** A cancellation is a status write plus a reason; it
   *    is not a decision, so there is no branch to resume down and no
   *    downstream node that should run: neither the `approve` nor the `reject`
   *    branch runs (a `reject` branch that writes the record back would fail
   *    on the record this delete removed). The run ends `cancelled` instead.
   *
   * 3. **No refusal of the delete.** The delete has already landed by the time
   *    this runs, and the "forbid delete while an approval is pending"
   *    direction was VETOED in the same ruling (`lockRecord` already blocks the
   *    edit; blocking the delete too locks an author onto a record they cannot
   *    fix). So nothing here throws — a failure degrades to a warning and the
   *    stale row, which is the pre-existing state, never to a failed delete. A
   *    run that cannot be cancelled is the same: it stays parked, named in the
   *    warning, and the delete stands.
   *
   * Terminal rows are untouched: the `where` below names `status: 'pending'`,
   * so an `approved` / `rejected` / `recalled` / `returned` request about the
   * same record keeps its recorded outcome. That is the ruling's second half —
   * history is kept; only the presentation of its dead record reference is
   * someone else's card.
   *
   * @returns the request ids cancelled, the run ids cancelled with them
   *   (`cancelledRuns`), and the run ids that could not be and stay suspended
   *   (`suspendedRuns`).
   */
  async cancelForDeletedRecord(
    objectName: string,
    recordId: string,
  ): Promise<{ cancelled: string[]; cancelledRuns: string[]; suspendedRuns: string[] }> {
    const empty = { cancelled: [] as string[], cancelledRuns: [] as string[], suspendedRuns: [] as string[] };
    const object = String(objectName ?? '').trim();
    const record = String(recordId ?? '').trim();
    if (!object || !record) return empty;

    let pending: any[];
    try {
      const rows = await this.engine.find('sys_approval_request', {
        where: { object_name: object, record_id: record, status: 'pending' },
        limit: RECORD_DELETE_CANCEL_LIMIT,
        context: SYSTEM_CTX,
      });
      pending = Array.isArray(rows) ? rows : [];
    } catch (err: any) {
      // Reading the bookkeeping is the one step with no partial outcome: if it
      // fails, nothing was changed and the rows stay exactly as they were.
      this.logger?.warn?.(
        '[approvals] could not read the pending requests of a deleted record — they stay in the inbox '
        + 'until the record is deleted again or an operator finalises them',
        { object, record, error: err?.message ?? String(err) },
      );
      return empty;
    }
    // [ADR-0162 D5, "the hold"] After the pending requests are read, so that
    // a delete in a passage ends its approval whether or not one is pending.
    await this.endApprovalsOfDeletedRecord(object, record);
    if (pending.length === 0) return empty;

    const now = this.clock.now().toISOString();
    const cancelled: string[] = [];
    const voided: Array<{ requestId: string; runId: string; recordRunId?: string }> = [];

    for (const raw of pending) {
      const requestId = String(raw?.id ?? '');
      if (!requestId) continue;
      const org = raw?.organization_id ?? null;
      const nodeId: string | null = raw?.flow_node_id ?? raw?.current_step ?? null;
      try {
        // Audit first, same ordering as every other write path here: if the
        // status write fails, the trail still records that the platform tried
        // to void the request, rather than the reverse (a cancelled row whose
        // history says nothing happened).
        //
        // `actor_id` is null on purpose and is the point of the `cancel` kind:
        // no person did this. Attributing it to a submitter (`recall`) or an
        // approver (`reject`) would file a decision nobody made.
        await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
          id: uid('aact'), request_id: requestId, organization_id: org,
          step_name: nodeId, step_index: 0, action: 'cancel',
          actor_id: null,
          // [#37531] The catalog's English; a reader with a locale is served it
          // re-composed from the request's columns (`localizeActionRows`).
          comment: recordDeletedCancelNoteText({ object, record }),
          created_at: now,
        }), { context: SYSTEM_CTX });

        await this.engine.update('sys_approval_request', {
          id: requestId,
          status: 'cancelled',
          cancel_reason: RECORD_DELETED_CANCEL_REASON,
          pending_approvers: null, pending_approver_labels: null,
          completed_at: now,
          updated_at: now,
        }, { context: SYSTEM_CTX });

        // See the docstring: the status write alone does not empty the inbox.
        await this.syncApproverIndex(requestId, [], org, now);
        cancelled.push(requestId);

        const runId = raw?.flow_run_id ? String(raw.flow_run_id) : '';
        if (runId) {
          voided.push({
            requestId, runId,
            ...(raw?.record_run_id ? { recordRunId: String(raw.record_run_id) } : {}),
          });
        }
      } catch (err: any) {
        // Per request, so one unwritable row cannot skip the rest.
        this.logger?.warn?.(
          '[approvals] could not auto-cancel a pending request whose record was deleted — it stays in '
          + 'the inbox pointing at a record that no longer exists',
          { object, record, request: requestId, error: err?.message ?? String(err) },
        );
      }
    }

    // [#37763] After every request is voided, so a run that cannot be
    // cancelled never keeps a later request in the inbox.
    const cancelledRuns: string[] = [];
    const suspendedRuns: string[] = [];
    for (const v of voided) {
      const ended = await this.cancelRunsOfVoidedRequest(v.requestId, v.runId, v.recordRunId);
      cancelledRuns.push(...ended.cancelled);
      suspendedRuns.push(...ended.left);
    }

    if (suspendedRuns.length) {
      // `warn`: a run parked on an approval that can no longer be decided is
      // a real functional degradation, and naming the run ids is what makes
      // it actionable — an operator cancels each by hand. Each failed cancel
      // was already told at `error` with its cause.
      this.logger?.warn?.(
        '[approvals] auto-cancelled approval request(s) for a deleted record — the automation run(s) '
        + 'they gated could not be cancelled and stay suspended; cancel each by hand',
        { object, record, requests: cancelled, runs: suspendedRuns },
      );
    }
    return { cancelled, cancelledRuns, suspendedRuns };
  }

  /**
   * [#37763] End the run a record-delete void left with no decision to wait
   * for: cancel it with the reason, every `subflow` parent above it on the
   * same record, and wake the batch whose item the top of that chain is.
   *
   * ## Which runs
   *
   * The request's `record_run_id` (ADR-0162 Execution item 7) is the highest
   * run, from the request's own run up, over which the record does not change:
   * the top of a `subflow` chain (a `subflow` body runs on its parent's
   * record), or a `map` item run whose item is the record. Every run from
   * there down to the request's run is parked on the one below it, so with the
   * record gone none of them has anything left to do. They are found by
   * walking DOWN from the record run along each parent's own correlation
   * (`subflow:CHILD` / `map:CHILD`, read through
   * {@link ApprovalResumeSurface.suspensionOf}, one keyed read per hop) until
   * the walk reaches the request's run. The chain is cut below its LOWEST
   * `map:` link: a batch whose items carry no record of their own is a batch
   * still, and the ruling wakes a batch rather than ending it.
   *
   * ## What is never done
   *
   * ⛔ No resume is sent to a `subflow` parent: the engine reads a resumed
   * subflow parent whose child is gone as the subflow having completed, and
   * runs the rest of the parent. Every run of the chain is cancelled instead,
   * deepest first, so a run is cancelled only after the run it waits on was
   * (or the engine answered `false` for it: no suspension under that id, or
   * a store it could not read, which the engine logs itself). Only the batch above the chain is resumed, through
   * {@link resumeBatchOfRecalledItem}, which records the item as cancelled
   * (the cancelled-item ruling) and goes on to the next one.
   *
   * ## What degrades, and how it is told
   *
   * Never throws. A request with no `record_run_id` (opened before requests
   * recorded it, or on an engine that hands no record run) cancels the
   * request's own run alone and says nothing: that is also every flat run on
   * such an engine, where a warning would be noise. An engine without
   * `suspensionOf`, or a walk that cannot reach the request's run, cancels
   * the request's own run alone and warns that a run above it may stay
   * parked. A cancel that throws stops the
   * chain there, at `error` as the revise-window recall's does, and the runs
   * not cancelled are answered in `left`.
   */
  private async cancelRunsOfVoidedRequest(
    requestId: string,
    runId: string,
    recordRunId: string | undefined,
  ): Promise<{ cancelled: string[]; left: string[] }> {
    if (typeof this.automation?.cancelRun !== 'function') {
      // Not `missingRunCapability`: its words (a recorded outcome to advance,
      // a request to recall) are the decision door's, not a delete's.
      this.logger?.error?.(
        '[approvals] no automation engine in this process can cancel the run a record delete left with no '
        + 'decision to wait for — the run stays parked',
        { request: requestId, run: runId },
      );
      return { cancelled: [], left: [runId] };
    }
    const chain = await this.voidedRunChain(requestId, runId, recordRunId);
    // Read the batch above the top while its suspension still carries the
    // linkage: `cancelRun` removes it (#28230).
    const batch = await this.batchAboveItem(chain[0]);
    const reason = `approval request ${requestId} was cancelled because the record it is about was deleted`;
    const cancelled: string[] = [];
    const deepestFirst = [...chain].reverse();
    let topCancelled = false;
    for (let i = 0; i < deepestFirst.length; i++) {
      const id = deepestFirst[i];
      try {
        // `false` is the engine's "no suspension under this id" (already
        // ended, or a store it could not read, which it logs itself): the
        // run is not parked, so the runs above it go on being cancelled.
        const result = await this.automation!.cancelRun!(id, reason);
        if (result === true) cancelled.push(id);
        if (i === deepestFirst.length - 1) topCancelled = result === true;
      } catch (err: any) {
        const left = deepestFirst.slice(i);
        this.logger?.error?.('[approvals] cancelRun after a record delete voided its approval failed — the run may stay parked', {
          request: requestId, run: id, notCancelled: left, error: err?.message ?? String(err),
        });
        return { cancelled, left };
      }
    }
    // Its answer is not read: a failed wake is logged there, and a strand
    // above the batch by the engine. Nothing THIS door cancels stays parked.
    if (topCancelled) await this.resumeBatchOfRecalledItem(chain[0], requestId, batch, 'record-delete');
    return { cancelled, left: [] };
  }

  /**
   * [#37763] The runs {@link cancelRunsOfVoidedRequest} cancels, top first and
   * ending with `runId`: the walk down from `recordRunId` described there, cut
   * below its lowest `map:` link. `[runId]` alone when there is nothing to
   * walk (no record run, silently), or when the walk cannot be completed
   * (told at `warn`).
   *
   * `throughMap` is {@link cancelStoppedRun}'s: the chain is not cut at a
   * `map:` link, so the batch and the runs above it are in it.
   */
  private async voidedRunChain(
    requestId: string,
    runId: string,
    recordRunId: string | undefined,
    whose = 'whose approval a record delete voided',
    opts?: { throughMap?: boolean },
  ): Promise<string[]> {
    if (!recordRunId || recordRunId === runId) return [runId];
    const alone = (why: string, error?: unknown): string[] => {
      this.logger?.warn?.(
        `[approvals] could not read the runs above a run ${whose} — only that run `
        + 'is cancelled, and a run above it may stay parked',
        { request: requestId, run: runId, recordRun: recordRunId, why, ...(error ? { error: (error as any)?.message ?? String(error) } : {}) },
      );
      return [runId];
    };
    if (typeof this.automation?.suspensionOf !== 'function') return alone('no suspensionOf on the automation engine');
    const chain: string[] = [];
    let current: string | undefined = recordRunId;
    try {
      for (let hop = 0; current && hop < VOIDED_RUN_CHAIN_MAX_HOPS; hop++) {
        chain.push(current);
        if (current === runId) return chain;
        const parked = await this.automation.suspensionOf(current);
        const correlation: string = parked?.correlation ?? '';
        if (correlation.startsWith('map:')) {
          // A batch stays a batch: the chain starts again below it.
          if (!opts?.throughMap) chain.length = 0;
          current = correlation.slice('map:'.length) || undefined;
        } else if (correlation.startsWith('subflow:')) {
          current = correlation.slice('subflow:'.length) || undefined;
        } else {
          current = undefined;
        }
      }
    } catch (err) {
      return alone('the suspended-run store could not be read', err);
    }
    return alone('the walk down from the record run did not reach this run');
  }

  // ── Send back for revision / resubmit (ADR-0044) ─────────────

  /**
   * ADR-0044 send back for revision. Finalises the pending request as
   * `returned` (a third terminal state — approver-initiated rework, distinct
   * from submitter-initiated `recalled`) and resumes the owning flow run down
   * its `revise` edge to the revise window: the record lock (keyed on `pending`)
   * releases, the submitter reworks the data, then {@link resubmit}s.
   *
   * Requires the approval node to declare a `revise` out-edge — validated
   * BEFORE any mutation, because resuming with an unmatched `branchLabel`
   * falls back to *all* out-edges. Past the node's `maxRevisions` budget the
   * request auto-rejects instead (resumes down `reject` with
   * `output.autoRejected = true`) so instances cannot orbit forever.
   */
  async sendBack(
    requestId: string,
    input: ApprovalSendBackInput,
    context: ExecutionContext,
  ): Promise<ApprovalSendBackResult> {
    const actorId = await this.resolveActor(input?.actorId, context);
    const raw = await this.loadPendingRow(requestId, context);
    const pending = pendingSlateOf(raw);
    const slot = await this.takenSlot(pending, actorId, context);
    if (!context.isSystem && slot === undefined) {
      throw new Error(`FORBIDDEN: actor '${actorId}' is not a pending approver`);
    }

    const config = parseJson<ApprovalNodeConfig>(raw.node_config_json, { approvers: [], behavior: 'first_response' } as any);
    const org = raw.organization_id ?? null;
    const nodeId: string | null = raw.flow_node_id ?? raw.current_step ?? null;
    const runId: string | null = raw.flow_run_id ?? null;

    await this.assertReviseEdge(raw, nodeId);
    // A send-back exists to move the run to its revise window. If the run
    // is gone there is nothing to send back TO, so refuse before writing —
    // same reasoning as decideNode's pre-flight (#4420).
    await this.assertRunResumable(runId, requestId);

    const now = this.clock.now().toISOString();
    const maxRevisions = typeof (config as any).maxRevisions === 'number' ? (config as any).maxRevisions : 3;
    // [#23978] Both sentences below name the record the way every approval notification does.
    const about = { object: String(raw.object_name), recordId: String(raw.record_id) };
    let priorSendBacks = 0;
    if (runId && nodeId) {
      const siblings = await this.engine.find('sys_approval_request', {
        where: { flow_run_id: runId, flow_node_id: nodeId, status: 'returned' }, limit: 500, context: SYSTEM_CTX,
      });
      priorSendBacks = Array.isArray(siblings) ? siblings.length : 0;
    }
    // [Ruling record 7344644972, option A] As in decideNode: the owning
    // service judges the send-back before anything is written. Asked as what
    // this call will record: a `revise`, or — past the revision budget, where
    // it records a `reject` and resumes the reject edge — a `reject`. The
    // override does not reach this door, so it is never `viaOverride`.
    await this.decisionAdmissions.admit(raw, {
      decision: priorSendBacks >= maxRevisions ? 'reject' : 'revise',
      actorId: recordedActor(context), viaOverride: false, comment: input.comment,
    }, context);

    // Audit the revise intent first (audit-first, like decideNode) — on the
    // auto-reject path the trail then reads `revise → reject`, preserving
    // what the approver actually asked for.
    await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
      id: uid('aact'), request_id: requestId, organization_id: org,
      step_name: nodeId, step_index: 0, action: 'revise',
      actor_id: recordedActor(context), acted_as: slot ?? null,
      comment: input.comment ?? null, created_at: now,
    }), { context: SYSTEM_CTX });

    if (priorSendBacks >= maxRevisions) {
      // Revision budget exhausted — auto-reject (ADR-0044 loop guard).
      await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
        id: uid('aact'), request_id: requestId, organization_id: org,
        step_name: nodeId, step_index: 0, action: 'reject',
        actor_id: recordedActor(context), acted_as: slot ?? null,
        comment: `Auto-rejected: revision limit (${maxRevisions}) exceeded`, created_at: now,
      }), { context: SYSTEM_CTX });
      await this.engine.update('sys_approval_request', {
        id: requestId, status: 'rejected', pending_approvers: null, pending_approver_labels: null, completed_at: now, updated_at: now,
        // [ADR-0162 Execution item 8] A decision, so it leaves the mark.
        ...(stampOf(raw) !== undefined ? { unjudged_since: now } : {}),
      }, { context: SYSTEM_CTX });
      await this.syncApproverIndex(requestId, [], org, now);
      if (config.approvalStatusField && !this.holdsBackDecision(raw, config.approvalStatusField)) {
        await this.mirrorStatusField(
          raw.object_name, raw.record_id, config.approvalStatusField, 'rejected',
          actingUserId(context), org, undefined, { request: raw, step: nodeId },
        );
      }
      let resumed = false;
      let resumeError: string | undefined;
      if (runId) {
        let outcome: Awaited<ReturnType<ApprovalService['resumeRecordedOutcome']>>;
        try {
          outcome = await this.resumeRecordedOutcome(
            runId, requestId, 'the auto-rejection',
            {
              branchLabel: APPROVAL_BRANCH_LABELS.reject,
              output: { decision: 'reject', autoRejected: true, requestId },
            },
            'reject',
          );
        } catch (err) {
          await this.judgeApprovalAfterDoor(raw, 'the auto-rejection', { requestId: String(requestId), actorId: actingUserId(context) });
          throw err;
        }
        resumed = outcome.resumed;
        resumeError = outcome.resumeError;
      }
      // [ADR-0162 Execution item 8] The auto-rejection is a decision: the door judges the approval.
      // An abandoned approval has told its submitter already, on its own topic.
      const judged = await this.judgeApprovalAfterDoor(raw, 'the auto-rejection', { requestId: String(requestId), actorId: actingUserId(context) });
      if (raw.submitter_id && judged !== 'abandoned') {
        await this.notify({
          topic: 'approval.returned',
          organizationId: raw.organization_id,
          audience: [String(raw.submitter_id)],
          actorContext: context,
          source: { object: 'sys_approval_request', id: requestId },
          about,
          text: (subject) => approvalNotificationText({
            title: 'approvalAutoRejectedTitle', body: 'approvalAutoRejectedBody',
            params: { ...subject, limit: String(maxRevisions) },
          }),
        });
      }
      const fresh = await this.readBackRequest(requestId, context);
      return { request: fresh, runId, resumed, autoRejected: true, ...(resumeError ? { resumeError } : {}) };
    }

    await this.engine.update('sys_approval_request', {
      id: requestId, status: 'returned', pending_approvers: null, pending_approver_labels: null, completed_at: now, updated_at: now,
    }, { context: SYSTEM_CTX });
    await this.syncApproverIndex(requestId, [], org, now);
    if (config.approvalStatusField) {
      await this.mirrorStatusField(
        raw.object_name, raw.record_id, config.approvalStatusField, 'returned',
        actingUserId(context), org, undefined, { request: raw, step: nodeId },
      );
    }

    let resumed = false;
    let resumeError: string | undefined;
    if (runId) {
      let outcome: Awaited<ReturnType<ApprovalService['resumeRecordedOutcome']>>;
      try {
        outcome = await this.resumeRecordedOutcome(
          runId, requestId, 'the send-back',
          {
            branchLabel: APPROVAL_BRANCH_LABELS.revise,
            output: { decision: 'revise', requestId },
          },
          'revise',
        );
      } catch (err) {
        await this.judgeApprovalAfterDoor(raw, 'the send-back');
        throw err;
      }
      resumed = outcome.resumed;
      resumeError = outcome.resumeError;
    }
    // [ADR-0162 Execution item 8] The door judges the approval after the send-back.
    await this.judgeApprovalAfterDoor(raw, 'the send-back');

    if (raw.submitter_id) {
      // [#24978] The approver's own words, when they wrote some, are the body
      // as written; only the headline is keyed then.
      const note = input.comment?.trim();
      await this.notify({
        topic: 'approval.returned',
        organizationId: raw.organization_id,
        audience: [String(raw.submitter_id)],
        actorContext: context,
        source: { object: 'sys_approval_request', id: requestId },
        ...(note
          ? approvalNotice(approvalNotificationText({ title: 'approvalReturnedTitle', literalBody: note }))
          : {
            about,
            text: (subject: ApprovalSubjectParams) => approvalNotificationText({
              title: 'approvalReturnedTitle', body: 'approvalReturnedBody', params: subject,
            }),
          }),
      });
    }

    const fresh = await this.readBackRequest(requestId, context);
    return { request: fresh, runId, resumed, ...(resumeError ? { resumeError } : {}) };
  }

  /**
   * ADR-0044 resubmit after rework. Valid on the LATEST `returned` request of
   * its run, submitter-only. Audits `resubmit` on the returned (round-N)
   * request and resumes the run from the revise-window node; traversal walks
   * the declared back-edge into the approval node, whose executor opens the
   * round-N+1 request — fresh approver slate, record re-locks.
   */
  async resubmit(
    requestId: string,
    input: ApprovalResubmitInput,
    context: ExecutionContext,
  ): Promise<ApprovalResubmitResult> {
    const actorId = await this.resolveActor(input?.actorId, context);
    const rawRows = await this.engine.find('sys_approval_request', {
      where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
    });
    const raw: any = Array.isArray(rawRows) ? rawRows[0] : null;
    if (!raw) throw new Error(`REQUEST_NOT_FOUND: ${requestId}`);
    await this.refuseUnreadableRequest(raw, requestId, context);
    if (raw.status !== 'returned') {
      throw new Error(`INVALID_STATE: request is ${raw.status} (resubmit applies to returned requests)`);
    }
    // A request with no submitter is resubmitted by a system context alone.
    if (!context.isSystem && !actsAsSubmitter(raw, actorId)) {
      throw new Error('FORBIDDEN: only the submitter may resubmit');
    }
    await this.assertLatestForRun(raw);

    // A colliding pending request on the same record (e.g. a record-change
    // trigger re-fired off an edit made inside the revise window) would make
    // the approval node's re-entry fail AFTER the engine consumed the
    // suspension — permanently killing the run. Refuse up front instead; the
    // submitter resolves the collision (recall the other request) first.
    const colliding = await this.engine.find('sys_approval_request', {
      where: { object_name: raw.object_name, record_id: raw.record_id, status: 'pending' },
      limit: 1, context: SYSTEM_CTX,
    });
    if (Array.isArray(colliding) && colliding[0]) {
      throw new Error(
        `DUPLICATE_REQUEST: another approval request is already pending on ${raw.object_name}/${raw.record_id} — resolve it before resubmitting`,
      );
    }

    const org = raw.organization_id ?? null;
    const nodeId: string | null = raw.flow_node_id ?? raw.current_step ?? null;
    const runId: string | null = raw.flow_run_id ?? null;
    const now = this.clock.now().toISOString();

    // The next round only exists if the resume lands, so a run that is already
    // gone fails the resubmit outright rather than recording a round that can
    // never open (#4420).
    await this.assertRunResumable(runId, requestId);

    await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
      id: uid('aact'), request_id: requestId, organization_id: org,
      step_name: nodeId, step_index: 0, action: 'resubmit',
      actor_id: recordedActor(context), comment: input.comment ?? null, created_at: now,
    }), { context: SYSTEM_CTX });

    let resumed = false;
    let resumeError: string | undefined;
    if (runId) {
      let outcome: Awaited<ReturnType<ApprovalService['resumeRecordedOutcome']>>;
      try {
        outcome = await this.resumeRecordedOutcome(
          runId, requestId, 'the resubmit',
          {
            branchLabel: APPROVAL_BRANCH_LABELS.resubmit,
            output: { resubmitted: true, requestId },
          },
          'resubmit',
        );
      } catch (err) {
        await this.judgeApprovalAfterDoor(raw, 'the resubmission');
        throw err;
      }
      resumed = outcome.resumed;
      resumeError = outcome.resumeError;
    }
    // [ADR-0162 Execution item 8] The door judges the approval after the resubmission.
    await this.judgeApprovalAfterDoor(raw, 'the resubmission');

    const fresh = await this.readBackRequest(requestId, context);
    return { request: fresh, runId, resumed, ...(resumeError ? { resumeError } : {}) };
  }

  /**
   * ADR-0044 guard: the flow's approval node must declare a `revise`
   * out-edge before send-back is allowed — the engine's branch-label fallback
   * (no matching label ⇒ ALL out-edges) must never be reachable from a user
   * action.
   *
   * Since #3823 it also checks WHAT that edge targets: the revise window must
   * be an `approval_revise` node, the pause this service owns. ADR-0044 D3
   * pointed the edge at an ordinary `wait`, which is `resumeAuthority: 'any'`,
   * so a raw engine resume walked the resubmit back-edge with no submitter
   * check, no `resubmit` audit row, and — with a pending request colliding on
   * the record — destroyed the run by consuming the suspension before the
   * re-entry failed. Refused HERE, before any mutation, for the same reason the
   * missing-edge check is: a run must never be parked in a revise window that
   * something other than {@link resubmit} can advance.
   *
   * Also refused at authoring time — `flow-approval-revise-target-not-service-owned`
   * in `@objectstack/lint` gates `os build` / `os validate` / `os lint` and the
   * runtime metadata publish path — so a flow reaching this check at all is one
   * published before that gate existed.
   */
  private async assertReviseEdge(raw: any, nodeId: string | null): Promise<void> {
    const processName = String(raw.process_name ?? '');
    const flowName = processName.startsWith('flow:') ? processName.slice('flow:'.length) : undefined;
    if (!flowName || !nodeId || typeof this.automation?.getFlow !== 'function') {
      throw new Error('VALIDATION_FAILED: send-back requires the owning flow definition (automation engine unavailable)');
    }
    const flow: any = await this.requestFlow(raw, flowName);
    const reviseEdges = Array.isArray(flow?.edges)
      ? flow.edges.filter((e: any) => e?.source === nodeId && e?.label === APPROVAL_BRANCH_LABELS.revise)
      : [];
    if (reviseEdges.length === 0) {
      throw new Error(
        `VALIDATION_FAILED: approval node '${nodeId}' has no '${APPROVAL_BRANCH_LABELS.revise}' out-edge — ` +
        'the flow does not support send-back for revision',
      );
    }
    const nodeTypeById = new Map<string, string>(
      (Array.isArray(flow?.nodes) ? flow.nodes : [])
        .filter((n: any) => typeof n?.id === 'string')
        .map((n: any) => [n.id as string, typeof n.type === 'string' ? n.type : '']),
    );
    for (const edge of reviseEdges) {
      const target = typeof edge?.target === 'string' ? edge.target : '';
      const targetType = nodeTypeById.get(target);
      if (targetType === APPROVAL_REVISE_NODE_TYPE) continue;
      throw new Error(
        `VALIDATION_FAILED: approval node '${nodeId}' has a '${APPROVAL_BRANCH_LABELS.revise}' out-edge into ` +
        `node '${target || '(unknown)'}'` +
        (targetType === undefined ? ' which the flow does not declare' : ` of type '${targetType || '(untyped)'}'`) +
        `, but the revise window must be an '${APPROVAL_REVISE_NODE_TYPE}' node — that pause continues only ` +
        'through this service (submitter-only, audited, and refusing a colliding pending request), and any ' +
        `other node type there is resumable by anyone with the run id (amended ADR-0044). Fix the flow: ` +
        `set node '${target || '<revise target>'}' to type '${APPROVAL_REVISE_NODE_TYPE}'.`,
      );
    }
  }

  /**
   * ADR-0044 guard: a `returned` request is only actionable (resubmit /
   * recall) while it is still the newest request on its run — a later round
   * or a later node's request supersedes it.
   */
  private async assertLatestForRun(raw: any): Promise<void> {
    const runId = raw.flow_run_id;
    if (!runId) return;
    // SortNode's key is `order` (spec/data/query.zod.ts) — `direction` would
    // silently default to ascending and return the OLDEST row.
    const rows = await this.engine.find('sys_approval_request', {
      where: { flow_run_id: runId },
      orderBy: [{ field: 'created_at', order: 'desc' }], limit: 1, context: SYSTEM_CTX,
    });
    const latest: any = Array.isArray(rows) ? rows[0] : null;
    if (latest && String(latest.id) !== String(raw.id)) {
      throw new Error('INVALID_STATE: a newer approval request supersedes this one');
    }
  }

  // ── Thread interactions (no flow movement) ───────────────────

  /**
   * Hand a pending-approver slot to someone else. `from` defaults to the
   * actor itself; the actor must hold the slot being handed over (or be a
   * system caller). A privileged admin (#3424) may reassign a request whose
   * slate holds no real user — an unstaffed-position literal — by handing the
   * whole request to a real approver, rescuing it from the locked dead-end.
   * Audits `reassign` and notifies the new approver.
   */
  async reassign(
    requestId: string,
    input: { actorId: string; to: string; from?: string; comment?: string },
    context: ExecutionContext,
  ): Promise<{ request: ApprovalRequestRow }> {
    const actorId = await this.resolveActor(input?.actorId, context);
    const to = String(input?.to ?? '').trim();
    if (!to) throw new Error('VALIDATION_FAILED: `to` (new approver) is required');
    const raw = await this.loadPendingRow(requestId, context);

    const pending = pendingSlateOf(raw);
    if (pending.includes(to)) {
      throw new Error(`VALIDATION_FAILED: '${to}' is already a pending approver`);
    }
    const isOverride = this.isOverrideActor(context, raw.organization_id ?? null, pending);
    // The caller, resolved once: the slot test below and the own-slot test in
    // the hand-off branch read the same answer.
    const caller = await this.actingCaller(context);
    // The slot the actor takes (`takenSlot`) — and, when `from` is not named,
    // the slot being handed over.
    const slot = await this.takenSlot(pending, actorId, context, caller);
    const from = String(input.from ?? slot ?? actorId).trim();
    // #4466 — same rule as `decideNode`: the marker records that the actor was
    // admitted only by the privileged branch, holding no slot themselves. A
    // reassign is the other action #3424 lets an admin take over a slate they
    // are not on, so it carries the same fact.
    const viaOverride = isOverride && slot === undefined;
    let next: string[];
    if (pending.includes(from)) {
      // Normal hand-off: the actor holds the slot being moved (or is a
      // system/admin caller acting on a real holder's slot).
      if (!context.isSystem && !isOverride && slot === undefined) {
        throw new Error(`FORBIDDEN: actor '${actorId}' is not a pending approver`);
      }
      // The platform's place on a request stays the platform's: it moves for
      // a caller in platform-administrator standing now, the platform
      // override, or the system (which `isOverrideActor` admits).
      if (isPlatformAdminAddress(from) && !isOverride
        && !(await this.platformAdminStanding(context, context.userId != null ? String(context.userId) : ''))) {
        throw new Error(
          `FORBIDDEN: actor '${actorId}' may not move the platform administrators' slot: it moves only for a `
          + `platform administrator, or the system`,
        );
      }
      // The call moves only a slot held by the actor it names: `from` must be
      // one of that actor's addresses (`actorAddresses`, the same set the
      // slot test reads; an omitted `actorId` names the caller). Moving any
      // other slot is the system's or the override's (`isOverride` admits the
      // system), never a fellow approver's.
      if (!isOverride && !actorAddresses(actorId, caller).includes(from)) {
        throw new Error(
          `FORBIDDEN: actor '${actorId}' may move only a slot it holds, and does not hold '${from}': `
          + `that slot moves only for its holder, an administrator, or the system`,
        );
      }
      next = pending.map(a => (a === from ? to : a));
    } else if (isOverride) {
      // Admin rescue (#3424): the caller holds no slot — the slate is an
      // unstaffed-position literal or a set of departed approvers. Reassign the
      // whole request to a real approver so the normal decision flow can resume.
      next = [to];
    } else {
      throw new Error(`FORBIDDEN: '${from}' is not a pending approver on this request`);
    }
    // #25485 — the new slot must name someone who can take it. Asked only
    // AFTER the authorization branches above, so a caller who may not move
    // this slot learns nothing about the directory from the answer.
    await this.assertReassignTargetResolves(to, raw.organization_id ?? null);
    await this.assertReassignTargetIsNotSubmitter(raw, to, viaOverride, context);
    const now = this.clock.now().toISOString();
    // Audit first, then mutate — mirrors decideNode(), so a failed audit
    // write can never leave a moved slot without a trail.
    await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
      id: uid('aact'), request_id: requestId, organization_id: raw.organization_id ?? null,
      step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'reassign',
      // The hand-off parties are STRUCTURED fields (#4365) — the old default
      // comment (`"<from> → <to>"`) baked raw user ids into user-facing text.
      // `comment` is pure user input: absent unless the actor wrote one.
      // They hold the two SLOT ADDRESSES in their stored spelling — a user id,
      // an email or a `type:value` literal, exactly as on the slate — because
      // a reassignment moves a slot, not necessarily a person. That is why
      // they are slot-address columns like `acted_as`, not `sys_user` lookups
      // (ADR-0118 D1: a lookup holds an id or null). The person who moved it
      // is `actor_id`.
      actor_id: recordedActor(context), acted_as: slot ?? null,
      reassign_from: from, reassign_to: to,
      via_override: viaOverride,
      comment: input.comment ?? null, created_at: now,
    }), { context: SYSTEM_CTX });
    // per_group / quorum (#3266): carry the delegated slot's group membership to
    // the new approver in the snapshot, so their approval still counts for the
    // original group.
    let configPatch: Record<string, unknown> = {};
    try {
      const cfg = parseJson<any>(raw.node_config_json, null);
      const groups = cfg?.__approverGroups as Record<string, string[]> | undefined;
      if (groups && groups[from] && !groups[to]) {
        groups[to] = groups[from];
        delete groups[from];
        configPatch = { node_config_json: JSON.stringify(cfg) };
      }
    } catch { /* snapshot left untouched on parse failure */ }
    await this.engine.update('sys_approval_request', {
      id: requestId, pending_approvers: next.join(','), updated_at: now, ...configPatch,
      pending_approver_labels: await this.slateLabels(next),
    }, { context: SYSTEM_CTX });
    await this.syncApproverIndex(requestId, next, raw.organization_id ?? null, now, platformAdminSlotOpened(raw.node_config_json));

    await this.notify({
      topic: 'approval.reassigned',
      organizationId: raw.organization_id,
      audience: [to],
      actorContext: context,
      source: { object: 'sys_approval_request', id: requestId },
      dedupKey: `approval-reassign-${requestId}-${to}`,
      about: { object: String(raw.object_name), recordId: String(raw.record_id) },
      text: (subject) => approvalNotificationText({
        title: 'approvalReassignedTitle', body: 'approvalReassignedBody', params: subject,
      }),
    });

    const fresh = await this.readBackRequest(requestId, context);
    return { request: fresh };
  }

  /**
   * Refuse a reassign target that resolves to no one (#25485): a slot nobody
   * can take strands the request, waiting on no one until an override actor
   * moves it again. `to` is a slot address in the spellings a slate holds, and
   * it resolves when:
   *
   *   - a user id or an email — a `sys_user` row carries it (`id`, or `email`
   *     as stored: the spelling a default actor takes the slot under,
   *     {@link actingAddresses}), and that user is not PROVABLY a member of
   *     other organizations only. "Provably" is the posture of the
   *     manager and team screens ({@link managerIsProvablyOutsideOrg},
   *     {@link dropMembersProvablyOutsideOrg}), on the same `sys_member`
   *     column: membership rows that name other organizations and not this one
   *     refuse; no membership rows at all, or a request with no organization,
   *     leave the target as it is;
   *   - `position:<p>` — someone holds `p` in the request's organization
   *     ({@link expandPositionUsers}, the routing read a position approver
   *     opens on);
   *   - any other `type:value` literal — never: no actor takes a `team:` /
   *     `department:` / `org_membership_level:` / stored `role:` address
   *     (`approver-address.ts`), so such a slot is the stranded slate itself.
   *
   * One refusal text for a missing user and a user of another organization,
   * so the answer is not a probe of who exists in other tenants. A failed
   * `sys_user` read propagates — the caller is told, and nothing moved — while
   * an unreadable `sys_member` is an absent tenancy fact, as in the sibling
   * screens.
   */
  private async assertReassignTargetResolves(to: string, organizationId: string | null): Promise<void> {
    const why = await this.reassignTargetRefusal(to, organizationId);
    if (why === undefined) return;
    throw new Error(
      `VALIDATION_FAILED: cannot reassign to '${to}' — ${why} The request and its approvers are unchanged. `
      + `Reassign to the user id or email of a person in this request's organization, or to `
      + `'position:<name>' for a position someone in it holds.`,
    );
  }

  /**
   * [#25573] Refuse a reassign that hands a step setting `excludeSubmitter:
   * true` back to its submitter: their own address, or a position only they
   * hold in the request's organization. Either leaves a slot only the
   * submitter can take, and `decideNode` refuses their approval, so the
   * request would wait on a slot no one can approve. Asked after the
   * authorization branches, like {@link assertReassignTargetResolves}.
   *
   * [Maintainer ruling 2026-11-17, option B] The same target is refused for a
   * reassign admitted ONLY through the #3424 override (`viaOverride`: the
   * actor holds no slot), whatever `excludeSubmitter` says: the override never
   * hands the request's slot to its submitter. And when the override actor IS
   * the submitter, the override is never the means by which they take a slot
   * on their own request: every target they could act under is refused — their
   * user id, their email, and ANY position they hold, one they share with
   * others included — since `decideNode` judges a slot they then take as an
   * ordinary slot holder's. A reassign by a different administrator, and a slot
   * holder's own hand-off under `excludeSubmitter`, keep the only-holder rule
   * for a position: there the submitter is one holder among others on a slate
   * someone else chose, which is `excludeSubmitter`'s question.
   *
   * An email target is compared with the submitter's in any letter case
   * ({@link slotsName}), as `resolveActor` admits a named email
   * ({@link ApprovalService.callerHasEmail}), so no spelling of the
   * submitter's own address passes.
   */
  private async assertReassignTargetIsNotSubmitter(
    raw: any,
    to: string,
    viaOverride: boolean,
    context: ExecutionContext,
  ): Promise<void> {
    const excludes = parseJson<{ excludeSubmitter?: unknown } | null>(raw.node_config_json, null)
      ?.excludeSubmitter === true;
    if (!excludes && !viaOverride) return;
    const submitterSlots = await this.submitterSlots(raw.submitter_id);
    if (!submitterSlots.length) return;
    // The override actor is the submitter: the person the context vouches
    // for, the identity `decideNode` refuses an override approval by.
    const actorIsSubmitter = viaOverride && overrideApprovesOwnRequest(raw, recordedActor(context));
    const position = addressedPosition(to);
    const holders = position !== undefined
      ? await this.expandPositionUsers(position, raw.organization_id ?? null)
      : [];
    const handsBack = position !== undefined
      ? holders.every((holder) => slotsName(submitterSlots, holder))
      : slotsName(submitterSlots, to);
    if (handsBack && excludes) {
      const named = position !== undefined
        ? `the only holder of position '${position}' in this request's organization is`
        : 'it names';
      throw new Error(
        `VALIDATION_FAILED: cannot reassign to '${to}' — ${named} the request's submitter, and this approval `
        + `step sets excludeSubmitter, so the submitter cannot approve it. The request and its approvers are `
        + `unchanged. Reassign to someone else.`,
      );
    }
    if (actorIsSubmitter) {
      // Every address the submitter acts under: the stored ones, and the
      // `position:<p>` address of each position the context resolved for them.
      const acting = [
        ...submitterSlots,
        ...actingAddresses({ userId: String(raw.submitter_id), positions: context?.positions ?? [] }),
      ];
      const canTake = position !== undefined
        ? slotsName(acting, to) || holders.some((holder) => slotsName(submitterSlots, holder))
        : slotsName(acting, to);
      if (canTake) {
        throw new Error(
          `VALIDATION_FAILED: cannot reassign to '${to}' — ${position !== undefined
            ? `the request's submitter holds position '${position}'`
            : "it names the request's submitter"}, and a reassign the submitter makes through the administrator `
          + `override never hands their own request to a slot they can take. The request and its approvers are `
          + `unchanged. Reassign to someone who did not submit it.`,
        );
      }
    }
    if (!handsBack) return;
    const named = position !== undefined
      ? `the only holder of position '${position}' in this request's organization is`
      : 'it names';
    throw new Error(
      `VALIDATION_FAILED: cannot reassign to '${to}' — ${named} the request's submitter, and a reassign made `
      + `through the administrator override never hands a request to the person who submitted it. The request `
      + `and its approvers are unchanged. Reassign to someone else.`,
    );
  }

  /**
   * Why `to` resolves to no one in `organizationId` — the sentence a refusal
   * carries — or `undefined` when someone can take a slot under it. The ONE
   * predicate behind {@link assertReassignTargetResolves} (the door),
   * {@link escalateRequest}'s `reassign` (the SLA sweep, #25598) and a `user`
   * approver's resolution in {@link resolveApproverSpec} (#27397); its contract
   * is that docblock's.
   */
  private async reassignTargetRefusal(to: string, organizationId: string | null): Promise<string | undefined> {
    // Judged first, on the slate as the doors read it back once `to` is stored
    // on it: a hand-off never puts the platform administrators' slot there.
    if (readsAsPlatformAdminAddress(to)) {
      return 'it is the platform administrators\' slot, which only an approval step that names them opens.';
    }
    const position = addressedPosition(to);
    if (position !== undefined) {
      if ((await this.expandPositionUsers(position, organizationId)).length) return undefined;
      return `no one holds position '${position}' in this request's organization.`;
    }
    if (to.includes(':')) {
      return 'it is a slot literal no approver acts under, so no one could ever decide the request.';
    }
    const noUser = 'it names no user in this request\'s organization.';
    const rows = await this.engine.find('sys_user', {
      where: to.includes('@') ? { email: to } : { id: to },
      fields: ['id'], limit: 1, context: SYSTEM_CTX,
    });
    const userId = Array.isArray(rows) && rows[0]?.id != null ? String(rows[0].id) : '';
    if (!userId) return noUser;
    if (!organizationId) return undefined;
    let memberships: any[] = [];
    try {
      memberships = await this.engine.find('sys_member', {
        where: { user_id: userId }, fields: ['organization_id'], limit: 1000, context: SYSTEM_CTX,
      });
    } catch { return undefined; } // membership unreadable ⇒ no tenancy fact, as in the sibling screens
    const orgs = (memberships ?? []).map((r: any) => String(r?.organization_id ?? '')).filter(Boolean);
    return orgs.length && !orgs.includes(String(organizationId)) ? noUser : undefined;
  }

  /**
   * Submitter nudge — notify every pending approver. Throttled to one
   * reminder per {@link REMIND_COOLDOWN_MS} per request.
   */
  async remind(
    requestId: string,
    input: { actorId: string; comment?: string },
    context: ExecutionContext,
  ): Promise<{ request: ApprovalRequestRow; notified: number }> {
    const actorId = await this.resolveActor(input?.actorId, context);
    const raw = await this.loadPendingRow(requestId, context);
    // A request with no submitter is reminded by a system context alone.
    if (!context.isSystem && !actsAsSubmitter(raw, actorId)) {
      throw new Error('FORBIDDEN: only the submitter may send reminders');
    }

    const acts = await this.engine.find('sys_approval_action', {
      where: { request_id: requestId, action: 'remind' },
      orderBy: [{ field: 'created_at', order: 'desc' }], limit: 1, context: SYSTEM_CTX,
    });
    const last: any = Array.isArray(acts) ? acts[0] : null;
    const now = this.clock.now();
    if (last?.created_at && now.getTime() - Date.parse(last.created_at) < REMIND_COOLDOWN_MS) {
      throw new Error('THROTTLED: a reminder was already sent recently');
    }

    const pending = pendingSlateOf(raw);
    const nowIso = now.toISOString();
    await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
      id: uid('aact'), request_id: requestId, organization_id: raw.organization_id ?? null,
      step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'remind',
      actor_id: recordedActor(context), comment: input.comment ?? null, created_at: nowIso,
    }), { context: SYSTEM_CTX });

    // Per-approver fan-out, the opening's shape (`approval.requested`): each
    // concrete identity (a user id / an email) gets its own reminder;
    // `position:*`-style literals go to the shared nudge below, which
    // `notify()` drops — a slot address names no one.
    // [#23978 / #26181] The record named as `approval.requested` names it.
    //
    // ⛔ [#24564] No one-tap decision link (ADR-0043) rides a reminder.
    // Messaging stores the payload it is handed (`ApprovalNotificationPayload`),
    // so a raw token there is a usable link in the database — the one thing
    // ADR-0043's storage axis rules out. Nor would a link here reach the
    // approver: a reminder names no channel, messaging's default materializes
    // it in the in-app inbox, and the inbox row carries the title, the body and
    // the deep link below, never links. The deep link is the approver's way in.
    //
    // [#24751] Each address once — the opening's rule (`openedOn`). A slate
    // lists a person once per group they resolved into (per_group tagging), and
    // `pending_approvers` keeps every one of those slots until the first vote,
    // so one id can stand there twice. Messaging delivers that person ONE
    // reminder (both emits carry the same dedup key), so counting per slot
    // answered a `notified` the inbox contradicts. `notified` is the number of
    // reminders handed over: one per distinct address. A user id and the same
    // account's email are two addresses here, exactly as at the opening — two
    // slots the person takes separately, and two reminders delivered.
    const reminder = {
      about: { object: String(raw.object_name), recordId: String(raw.record_id) },
      text: (subject: ApprovalSubjectParams) => approvalNotificationText({
        title: 'approvalReminderTitle', body: 'approvalReminderBody', params: subject,
      }),
    };
    let notified = 0;
    const concrete = new Set(pending.filter(a => a && !a.includes(':')));
    const literals = pending.filter(a => a && a.includes(':'));
    for (const approver of concrete) {
      notified += await this.notify({
        topic: 'approval.reminder',
        organizationId: raw.organization_id,
        audience: [approver],
        actorContext: context,
        source: { object: 'sys_approval_request', id: requestId },
        dedupKey: `approval-remind-${requestId}-${nowIso}-${approver}`,
        ...reminder,
      });
    }
    if (literals.length) {
      notified += await this.notify({
        topic: 'approval.reminder',
        organizationId: raw.organization_id,
        audience: literals,
        actorContext: context,
        source: { object: 'sys_approval_request', id: requestId },
        dedupKey: `approval-remind-${requestId}-${nowIso}`,
        ...reminder,
      });
    }

    const fresh = await this.readBackRequest(requestId, context);
    return { request: fresh, notified };
  }

  // ── Actionable links (ADR-0043) ──────────────────────────────

  /** Build the session-less confirm-page URL for a raw token. */
  actionLinkUrl(rawToken: string): string {
    return `${this.publicBaseUrl}${ACTION_PAGE_PATH}?token=${encodeURIComponent(rawToken)}`;
  }

  /**
   * Issue one-tap approve/reject tokens for one approver on one pending
   * request. Raw tokens are returned ONCE; only SHA-256 hashes are stored
   * (`sys_approval_token`), so a DB leak yields no usable links.
   *
   * ⛔ [#24564] That guarantee holds only as far as the CALLER keeps it: a raw
   * token — or an {@link actionLinkUrl} built from one — is never written to a
   * persisted row. Not a notification payload (messaging stores those, see
   * `ApprovalNotificationPayload`), not an audit row, not a log line. It may
   * travel only in a message that is sent and not kept. No notification this
   * service sends carries one, so no first-party path calls this today.
   */
  async issueActionTokens(
    requestId: string,
    approverId: string,
    opts?: { ttlMs?: number },
  ): Promise<{ approve: string; reject: string }> {
    if (!approverId?.trim()) throw new Error('VALIDATION_FAILED: approverId is required');
    // Minted by the server for a slot it names, on behalf of no reader — read
    // as the system, as before.
    const raw = await this.loadPendingRow(requestId, SYSTEM_CTX);
    const pending = pendingSlateOf(raw);
    if (!pending.includes(approverId)) {
      throw new Error(`FORBIDDEN: '${approverId}' is not a pending approver on this request`);
    }
    const now = this.clock.now();
    const expires = new Date(now.getTime() + (opts?.ttlMs ?? ACTION_TOKEN_TTL_MS)).toISOString();
    const out = { approve: '', reject: '' };
    for (const action of ['approve', 'reject'] as const) {
      const rawToken = randomBytes(32).toString('base64url');
      await this.engine.insert('sys_approval_token', {
        id: uid('atok'),
        organization_id: raw.organization_id ?? null,
        token_hash: createHash('sha256').update(rawToken).digest('hex'),
        request_id: requestId,
        action,
        approver_id: approverId,
        expires_at: expires,
        consumed_at: null,
        created_at: now.toISOString(),
      }, { context: SYSTEM_CTX });
      out[action] = rawToken;
    }
    return out;
  }

  /** Shared validation chain for peek/redeem. Returns the token row when live. */
  private async resolveActionToken(rawToken: string): Promise<
    { ok: true; token: any; request: ApprovalRequestRow } | Extract<ActionTokenOutcome, { ok: false }>
  > {
    const trimmed = rawToken?.trim();
    if (!trimmed) return { ok: false, reason: 'invalid' };
    const hash = createHash('sha256').update(trimmed).digest('hex');
    const rows = await this.engine.find('sys_approval_token', {
      where: { token_hash: hash }, limit: 1, context: SYSTEM_CTX,
    });
    const token: any = Array.isArray(rows) ? rows[0] : null;
    if (!token) return { ok: false, reason: 'invalid' };
    if (token.consumed_at) return { ok: false, reason: 'consumed' };
    if (Date.parse(token.expires_at) < this.clock.now().getTime()) {
      return { ok: false, reason: 'expired' };
    }
    const request = await this.getRequest(token.request_id, SYSTEM_CTX);
    if (!request || request.status !== 'pending') {
      return { ok: false, reason: 'not_pending', request: request ?? undefined };
    }
    if (!(request.pending_approvers ?? []).includes(token.approver_id)) {
      // Reassigned away / slot consumed by a unanimous round — the link died
      // with the slot (ADR-0043 invalidation row).
      return { ok: false, reason: 'not_approver', request };
    }
    return { ok: true, token, request };
  }

  /** GET confirm page: validate WITHOUT consuming — never mutates. */
  async peekActionToken(rawToken: string): Promise<ActionTokenOutcome> {
    const res = await this.resolveActionToken(rawToken);
    if (!res.ok) return res;
    return { ok: true, action: res.token.action, request: res.request, approverId: res.token.approver_id };
  }

  /**
   * POST redemption: consume the token FIRST (a failed decide still burns
   * it — replay-safe), then decide as the bound approver.
   *
   * A reject records the reason the approver typed on the confirm page
   * (`input.comment`), judged as every reject door judges it
   * ({@link rejectReasonIssues}). A missing or blank one is answered
   * `reason_required` BEFORE the token is consumed: nothing was decided, so
   * the link stays live and the page asks again. An approve keeps its fixed
   * comment and reads no field.
   */
  async redeemActionToken(rawToken: string, input?: { comment?: unknown }): Promise<ActionTokenOutcome> {
    const res = await this.resolveActionToken(rawToken);
    if (!res.ok) return res;
    const rejecting = res.token.action === 'reject';
    if (rejecting && rejectReasonIssues(input?.comment).length > 0) {
      return { ok: false, reason: 'reason_required', action: 'reject', request: res.request, approverId: res.token.approver_id };
    }
    await this.engine.update('sys_approval_token', {
      id: res.token.id, consumed_at: this.clock.now().toISOString(),
    }, { context: SYSTEM_CTX });
    // The token IS the authentication (#3783): it is single-use, hashed at rest
    // and bound to one approver SLOT, which `resolveActionToken` has just
    // re-checked is still pending. The person behind that slot goes on the
    // context — so the action row's `actor_id`, the status mirror and every
    // flow it cascades into are attributed exactly like a decision made
    // through the UI — and the slot stays the acting address, so the decision
    // takes that slot (`takenSlot`) and records it as `acted_as` (#21411).
    // Elevation is unchanged: `isSystem` still stands in for the missing
    // session.
    const person = await this.personForTokenSlot(String(res.token.approver_id));
    const out = await this.decide(res.token.request_id, {
      decision: res.token.action,
      actorId: res.token.approver_id,
      comment: rejecting ? (input!.comment as string) : 'Via action link',
    }, person ? { ...SYSTEM_CTX, userId: person } : SYSTEM_CTX);
    return { ok: true, action: res.token.action, request: out.request, approverId: res.token.approver_id };
  }

  /**
   * [#22578] `IApprovalService.handleActionPage` — the ADR-0043 action page,
   * from a web-standard `Request` to a `Response`, for a host with no raw app
   * to mount pages on (a hosted tenant kernel). Its one caller is the runtime
   * HTTP dispatcher's `/approvals/act` domain (ruling A on #22438, segment 2).
   *
   * It answers exactly what the plugin's self-hosted raw-app mount
   * (`approvals-plugin.ts`, `mountActionPages`) answers for the same token and
   * method — the same status, `Content-Type` and bytes — because it is built
   * from the same parts: {@link peekActionToken} / {@link redeemActionToken}
   * hold the ONE token check and redemption chain, and `action-link-pages.ts`
   * holds the ONE copy of the page text. The mount is not a caller and is not
   * rewritten onto this member; the two doors share a token store, so a token
   * one of them consumed is dead at the other.
   *
   *  - `GET` renders: the token comes from the `token` query parameter, and it
   *    never decides (mail gateways prefetch every link in a message).
   *  - `POST` redeems: the token comes from the `token` field of the form body,
   *    and a reject's reason from its `comment` field (the last of each, as
   *    the mount reads a repeated field). A body that is not a form carries no
   *    token, and is told "invalid". A reject with no reason is answered the
   *    confirm page again, with `400` ({@link actionRedemptionPage}).
   *  - A dead link is told on the page, with `200`, never as an error status.
   *  - Any other method: `405` with `Allow: GET, POST`. The contract and
   *    ADR-0043 name only these two methods, and answering a third as either
   *    would be inventing what it means.
   *
   * The token is the only credential: no {@link ExecutionContext}, and no
   * session, cookie or `Authorization` header is read. The decision is made,
   * and audited, as the approver the token binds (`redeemActionToken`).
   */
  async handleActionPage(request: Request): Promise<Response> {
    if (request.method === 'GET') {
      const token = new URL(request.url).searchParams.get('token') ?? '';
      const peek = await this.peekActionToken(token);
      if (!peek.ok) return actionPageResponse(renderResultPage(peek.reason, peek.request, this.approvalsInboxLink()));
      return actionPageResponse(renderConfirmPage({
        request: peek.request, action: peek.action, approverId: peek.approverId,
        token, actPath: ACTION_PAGE_PATH,
      }));
    }
    if (request.method === 'POST') {
      let token = '';
      let comment: unknown;
      try {
        // The LAST `token` / `comment` field, as the self-hosted mount's body
        // parser reads a repeated field — so the two doors agree on every body.
        const form = await request.formData();
        const tokens = form.getAll('token');
        token = String(tokens[tokens.length - 1] ?? '');
        const comments = form.getAll('comment');
        comment = comments[comments.length - 1];
      } catch { /* not a form body: no token, told "invalid" below */ }
      const out = await this.redeemActionToken(token, { comment });
      const page = actionRedemptionPage(out, { token, actPath: ACTION_PAGE_PATH, inboxHref: this.approvalsInboxLink() });
      return actionPageResponse(page.html, page.status);
    }
    return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  }

  /**
   * [#34862] The action-link pages' "Open the Approvals Inbox" link: the
   * Console's inbox under the approval links' base and the Console's mount,
   * built as the plugin's raw-app mount builds it (`consolePageLink`), so the
   * two doors still answer the same bytes.
   */
  private approvalsInboxLink(): string {
    return consolePageLink(this.publicBaseUrl, this.getConsoleUrl, APPROVALS_INBOX_PATH);
  }

  /**
   * The person an action-link token's slot belongs to — the `sys_user` id to
   * vouch for on the decision's context — or `null` when no person can be
   * named without guessing.
   *
   * A token binds the slot `issueActionTokens` minted it for, normally a
   * concrete one — a user id or an email:
   *
   *   - a user id IS the person;
   *   - an email names the ONE account carrying exactly that email — the same
   *     proof `resolveActor` takes for a named email, and the recipient
   *     resolver's own rule for delivering to it. No account, or more than one,
   *     names nobody;
   *   - a `type:value` literal names no person.
   *
   * Before this the slot itself went on the context, so an email-bound link
   * recorded the email as the acting user — on the action row and in the
   * status mirror alike (#21411).
   */
  private async personForTokenSlot(slot: string): Promise<string | null> {
    if (!slot) return null;
    if (slot.includes('@')) {
      try {
        const rows = await this.engine.find('sys_user', {
          where: { email: slot }, fields: ['id'], limit: 2, context: SYSTEM_CTX,
        });
        const list: any[] = Array.isArray(rows) ? rows : [];
        return list.length === 1 && list[0]?.id ? String(list[0].id) : null;
      } catch (err) {
        // Fails closed: an unreadable directory names nobody, and the decision
        // still takes its slot — it is the token, not the person, that admits
        // it. Said once here, because the row it leads to reads exactly like a
        // decision whose decider was never known.
        this.logger?.warn?.('[approvals] action link: could not resolve the account for an email-bound token — the decision records no person', {
          error: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    }
    if (slot.includes(':')) return null;
    return slot;
  }

  /**
   * Approver asks the submitter for more information. The request stays
   * pending — a thread interaction, not a flow decision.
   */
  async requestInfo(
    requestId: string,
    input: { actorId: string; comment: string },
    context: ExecutionContext,
  ): Promise<{ request: ApprovalRequestRow }> {
    const actorId = await this.resolveActor(input?.actorId, context);
    if (!input?.comment?.trim()) throw new Error('VALIDATION_FAILED: comment is required');
    const raw = await this.loadPendingRow(requestId, context);
    const pending = pendingSlateOf(raw);
    const slot = await this.takenSlot(pending, actorId, context);
    if (!context.isSystem && slot === undefined) {
      throw new Error(`FORBIDDEN: actor '${actorId}' is not a pending approver`);
    }

    const now = this.clock.now().toISOString();
    await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
      id: uid('aact'), request_id: requestId, organization_id: raw.organization_id ?? null,
      step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'request_info',
      actor_id: recordedActor(context), acted_as: slot ?? null,
      comment: input.comment.trim(), created_at: now,
    }), { context: SYSTEM_CTX });

    if (raw.submitter_id) {
      await this.notify({
        topic: 'approval.request_info',
        organizationId: raw.organization_id,
        audience: [String(raw.submitter_id)],
        actorContext: context,
        source: { object: 'sys_approval_request', id: requestId },
        ...approvalNotice(approvalNotificationText({
          title: 'approvalRequestInfoTitle', literalBody: input.comment.trim(),
        })),
      });
    }

    const fresh = await this.readBackRequest(requestId, context);
    return { request: fresh };
  }

  /** Free-form reply on the thread (submitter or any pending approver). */
  async comment(
    requestId: string,
    input: { actorId: string; comment: string; attachments?: string[] },
    context: ExecutionContext,
  ): Promise<{ request: ApprovalRequestRow }> {
    const actorId = await this.resolveActor(input?.actorId, context);
    if (!input?.comment?.trim()) throw new Error('VALIDATION_FAILED: comment is required');
    const raw = await this.loadPendingRow(requestId, context);
    const pending = pendingSlateOf(raw);
    const isSubmitter = raw.submitter_id && String(raw.submitter_id) === String(actorId);
    // The submitter speaks as themselves; anyone else speaks from the slot
    // they take (`takenSlot`).
    const slot = isSubmitter ? undefined : await this.takenSlot(pending, actorId, context);
    if (!context.isSystem && !isSubmitter && slot === undefined) {
      throw new Error(`FORBIDDEN: actor '${actorId}' is not on this request`);
    }
    // A comment attaches only files its caller uploaded, refused before any write.
    await this.assertAttachmentsUploadedByCaller(input.attachments, raw.organization_id ?? null, context);

    const now = this.clock.now().toISOString();
    await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
      id: uid('aact'), request_id: requestId, organization_id: raw.organization_id ?? null,
      step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'comment',
      actor_id: recordedActor(context), acted_as: slot ?? null,
      comment: input.comment.trim(),
      attachments: input.attachments?.length ? input.attachments : null,
      created_at: now,
    }), { context: SYSTEM_CTX });

    // Notify the other side of the thread.
    const audience = isSubmitter ? pending : [String(raw.submitter_id ?? '')].filter(Boolean);
    await this.notify({
      topic: 'approval.comment',
      organizationId: raw.organization_id,
      audience,
      actorContext: context,
      source: { object: 'sys_approval_request', id: requestId },
      ...approvalNotice(approvalNotificationText({
        title: 'approvalCommentTitle', literalBody: input.comment.trim(),
      })),
    });

    const fresh = await this.readBackRequest(requestId, context);
    return { request: fresh };
  }

  // ── SLA escalation (ADR-0042) ─────────────────────────────────

  /**
   * One escalation sweep: every *pending* request whose node config declares
   * `escalation.timeoutHours` and whose deadline has passed is escalated
   * **at most once, ever** — the `escalate` audit row is the idempotency
   * marker, written before any mutation (audit-first, like reassign). One
   * bad row never stops the sweep. A block that explicitly declares
   * `enabled: false` is skipped (#12278 — the declared switch is enforced;
   * pre-flip snapshots ride the legacy window on
   * {@link ESCALATION_ENABLED_FLIP_CUTOFF_MS}).
   */
  async runEscalations(): Promise<{ scanned: number; escalated: number }> {
    let rows: any[] = [];
    try {
      rows = await this.engine.find('sys_approval_request', {
        where: { status: 'pending' }, limit: 500, context: SYSTEM_CTX,
      }) ?? [];
    } catch (err: any) {
      this.logger?.warn?.('[approvals] escalation scan failed to list requests', {
        error: err?.message ?? String(err),
      });
      return { scanned: 0, escalated: 0 };
    }

    let escalated = 0;
    let calendarRefused = 0;
    for (const raw of rows) {
      try {
        const cfg = parseJson<any>(raw.node_config_json, undefined);
        const esc = cfg?.escalation;
        if (!esc || typeof esc.timeoutHours !== 'number' || esc.timeoutHours <= 0) continue;
        // #12278: the declared switch is enforced — an explicit
        // `enabled: false` skips the sweep (strict `=== false`: an absent key
        // escalates, both for pre-materialization legacy rows and because the
        // schema default is now `true`). Snapshots created before the flip
        // cutoff carry a schema-materialized `false` that is indistinguishable
        // from an authored one and are escalating today — the legacy window
        // preserves them verbatim; see ESCALATION_ENABLED_FLIP_CUTOFF_MS.
        if (esc.enabled === false
          && Date.parse(raw.created_at ?? '') >= ESCALATION_ENABLED_FLIP_CUTOFF_MS) continue;
        // ADR-0157 D9: a working calendar that cannot count the deadline
        // escalates nothing, and the next sweep asks it again (D12: the
        // deadline is recomputed every sweep, never stored).
        const deadline = await this.slaDeadline(raw, cfg);
        if (!deadline) continue;
        if ('refusal' in deadline) {
          calendarRefused++;
          continue;
        }
        if (Date.parse(deadline.due) > this.clock.now().getTime()) continue;

        // Single-shot: a prior 'escalate' action means this request is done.
        const prior = await this.engine.find('sys_approval_action', {
          where: { request_id: raw.id, action: 'escalate' }, limit: 1, context: SYSTEM_CTX,
        });
        if (Array.isArray(prior) && prior[0]) continue;

        await this.escalateRequest(raw, esc);
        escalated++;
      } catch (err: any) {
        this.logger?.warn?.('[approvals] escalation failed for request', {
          request: raw?.id, error: err?.message ?? String(err),
        });
      }
    }
    if (escalated > 0) {
      this.logger?.info?.('[approvals] SLA escalation sweep', { scanned: rows.length, escalated });
    }
    if (calendarRefused > 0) {
      this.logger?.warn?.(
        '[approvals] SLA escalation sweep: a working calendar could not count the deadline of some pending ' +
          'requests, so they were not escalated; each request read says why, and the next sweep tries again',
        { calendarRefused },
      );
    }
    return { scanned: rows.length, escalated };
  }

  /**
   * The SLA deadline of one stored request — the ONE function the sweep and
   * the `sla_due_at` read projection share (ADR-0157 D12), so the displayed due
   * time is the one the sweep acts on. `undefined` when the node declares no
   * SLA.
   *
   * `wall_clock` (the default): {@link slaDueAt}, unchanged. `working_time`:
   * `timeoutHours` working hours after `created_at` on the request
   * organization's calendar, named by `escalation.calendar` or else its default
   * (D2), recomputed on every call and never stored (D12). A calendar refusal
   * (none resolves, or it is not maintained that far, D8) answers
   * `{ refusal }` instead of a deadline (D9); every other failure throws, and
   * each caller costs only that row its deadline: the sweep skips it until the
   * next pass, {@link projectWorkingTimeDue} serves it with none.
   */
  private async slaDeadline(raw: any, cfg: any): Promise<SlaDeadline | undefined> {
    if (!escalationCountsWorkingTime(cfg)) {
      const due = slaDueAt(raw?.created_at, cfg);
      return due ? { due } : undefined;
    }
    const esc = cfg.escalation;
    const hours = esc.timeoutHours;
    if (typeof hours !== 'number' || hours <= 0 || !raw?.created_at) return undefined;
    const start = Date.parse(String(raw.created_at));
    if (Number.isNaN(start)) return undefined;
    const calendar = typeof esc.calendar === 'string' && esc.calendar.trim() !== '' ? esc.calendar.trim() : undefined;
    try {
      const service = this.workCalendar?.();
      if (!service) throw new WorkCalendarUnresolvedError(calendar === undefined ? 'no_default' : 'not_found', calendar);
      const due = await service.addWorkingHours(
        { organizationId: raw.organization_id ? String(raw.organization_id) : undefined, calendar },
        start,
        hours,
      );
      return { due: new Date(due).toISOString() };
    } catch (err) {
      if (isWorkCalendarRefusal(err)) return { refusal: slaDueRefusalOf(err) };
      throw err;
    }
  }

  /**
   * [ADR-0157 D9, D12] Serve each `working_time` row's deadline, or why its
   * calendar cannot count it, through {@link slaDeadline}. `raws[i]` is the
   * stored row `rows[i]` was mapped from; a `wall_clock` row already carries
   * its deadline from the synchronous mapper and is left alone.
   *
   * A calendar read that errors (not a refusal) costs only its own row the
   * deadline: it is logged and that row is served with none, never a
   * wall-clock one (D2). Every caller serves a row that is already written —
   * `openNodeRequest` after the insert and the approvers' notices, the list
   * and single reads — so the error never fails the write or the other rows.
   * The sweep reads {@link slaDeadline} itself and retries the row next pass.
   */
  private async projectWorkingTimeDue(raws: readonly any[], rows: ApprovalRequestRow[]): Promise<void> {
    for (let i = 0; i < rows.length; i++) {
      const cfg = parseJson<any>(raws[i]?.node_config_json, undefined);
      if (!escalationCountsWorkingTime(cfg)) continue;
      let deadline: SlaDeadline | undefined;
      try {
        deadline = await this.slaDeadline(raws[i], cfg);
      } catch (err: any) {
        this.logger?.warn?.('[approvals] working-time SLA deadline could not be computed; the request is served without one', {
          request: raws[i]?.id, error: err?.message ?? String(err),
        });
        continue;
      }
      if (!deadline) continue;
      if ('refusal' in deadline) rows[i]!.sla_due_refusal = deadline.refusal;
      else rows[i]!.sla_due_at = deadline.due;
    }
  }

  // ── Dead-run release (#3456) ──────────────────────────────────

  /**
   * One dead-run sweep: a pending request whose owning flow run has reached a
   * TERMINAL state can never be decided — nothing is left to resume — so the
   * request is finalised as `recalled` and, with `lockRecord`, the record it was
   * holding is released.
   *
   * This is the recovery half of #3456. The prevention half is the record lock's
   * owning-run exemption (`lifecycle-hooks.ts`), which stops a run from killing
   * itself on its own lock in the first place; this sweep cleans up the runs that
   * still die — for any reason, including a process crash, which no in-band
   * handler can catch because the process that would have run it is gone.
   *
   * **Fail-safe by construction.** It acts only on an explicit terminal status
   * from a closed set. Every other answer — `paused` (the normal state of a run
   * waiting on its approval), `running`, an unrecognised status, `null` (unknown
   * run, evicted log, no durable store), a `getRun` that throws, or no automation
   * engine at all — is read as "still alive" and left strictly alone. The failure
   * mode is therefore "a dead run's lock survives until an admin recalls it"
   * (today's behaviour, #3424), never "a live approval is destroyed".
   *
   * `recalled` is the finalisation because it is the platform's existing terminal
   * state for *a live request that ended without a decision*; the audit row names
   * the real cause (the dead run and its status) and records no person
   * (`actor_id` null, ADR-0118 D1 — a sweep is no user), so a dead-run release
   * is never mistaken for a submitter's withdrawal, which records the submitter.
   */
  /**
   * Read-only inspection for the OTHER dead-run shape: a request that is
   * already TERMINAL while its `flow_run_id` points at nothing (#4469).
   *
   * #4460 stopped new ones being produced; nothing found the ones already
   * stuck. The failure mode (#4420) is a request row flipped to `approved` /
   * `rejected` / `returned` whose owning run no longer exists — the decision
   * landed, the flow never moved. Any deployment on 17.0.0-rc.1 that hit the
   * wiring hole and crossed a restart mid-approval can be carrying these rows.
   *
   * {@link releaseDeadRunRequests} cannot see them, for a reason worth naming:
   * it scans `status: 'pending'`, and the very step that zombified the request
   * is the one that took it OUT of `pending`. The act of breaking it removed it
   * from the only sweeper's field of view — which is a large part of why this
   * class of failure stayed silent.
   *
   * It also could not have answered the question even if it looked: its
   * liveness oracle is `getRun`, which treats both `null` and `paused` as alive
   * (conservative, correct) — so it has no way to say "this run is really
   * gone". (Until #8050 that oracle was weaker still: after a restart it
   * returned `null` for a perfectly ALIVE suspended run, so "alive" and
   * "unknown" were the same answer. It now reports such a run as `paused`,
   * which does not change any branch here — both already meant "leave alone" —
   * but it is why the sweep below needs `hasSuspendedRun` as a second oracle
   * rather than a sharper reading of the first.)
   *
   * So this uses BOTH oracles, and a row must fail both to be reported:
   *
   *  - `hasSuspendedRun(runId) === false` — the suspension store itself says no
   *    live pause exists. It THROWS when the store cannot be read, and that
   *    case is SKIPPED, never counted as dead: an unreadable store means
   *    "unknown", and a storage outage must not be published as a lost run.
   *  - `classifyStrandedRunState` over `getRun(runId)` — the run's own
   *    history row (the `run_` prefixed rows in `sys_automation_run`). A run
   *    that merely finished is not stranded; a request whose run neither waits
   *    nor completed is.
   *
   * **The second oracle was widened (#13909), and this is the whole point of
   * that card's first slice.** It used to be `if (terminal) continue` — the
   * existence of ANY history row ended the check, on the reading "the run ran to
   * a terminal state, it is not dangling". That is true of a run that COMPLETED
   * and false of one that FAILED: the engine consumes a suspension *before*
   * running the downstream nodes (`AutomationEngine.resumeInternal` calls
   * `forgetSuspendedRun(run, 'resumed')` and only then `traverseNext`), so a
   * downstream node that merely threw threw with the pause already gone, and the
   * catch arm wrote a terminal `failed` row. The decision is durable, the
   * continuation stopped half-way, `resume` answers `RUN_NOT_FOUND` and
   * `cancelRun` is a no-op — and the terminal row this oracle used to read as
   * health is written BY the very failure that stranded it. So this inspection
   * reported `0` for the one shape an operator most needs to see.
   *
   * ⚠️ The widening does NOT reverse the conservatism: `completed`, `cancelled`
   * and `paused` are each still skipped, for reasons named one at a time in
   * `classifyStrandedRunState`, and an unrecognised status is skipped too.
   * What the widening buys is that a `failed` run is now reported instead of
   * counted as healthy.
   *
   * **A THIRD oracle tells the `failed` rows apart (#15358).** `status ===
   * 'failed'` over-reports in one specific direction: a run whose consumed
   * pause the engine no longer holds — never paused, snapshot gone, or
   * [#15222] cascade-failed by a descendant that was itself beyond repair —
   * has the same terminal row as the #13909 strand, and
   * `restoreConsumedSuspension` refuses it while re-arming the strand. (⚠️ An
   * ancestor cascade-failed by a REPAIRABLE descendant is journalled and
   * re-armed with it since #15222, so that shape is `'repairable'` here.)
   * The engine's discriminator (the consumed-suspension snapshot)
   * is deliberately NOT on the object `getRun` answers, so it is asked through
   * a dedicated read-only member, `inspectConsumedSuspension`, and only for
   * `failed` rows: the answer splits `'failed'` into `'repairable'`,
   * `'snapshot_dropped'` and `'unrepairable'` (see {@link StrandedRunState}).
   * A surface without that member leaves the row `'failed'` — reported,
   * undifferentiated — because absence of the discriminator is not evidence
   * of anything. So does a read that THREW or answered a malformed verdict
   * (commit 8c7cca1ce): by the time this oracle is asked the row is already known to be
   * stranded, so a failure to differentiate it is not a reason to drop it from
   * a report — it is counted `undetermined` as telemetry AND reported.
   *
   * ⚠️ **What this can and cannot size.** It makes the condition *visible* in a
   * deployment; it is not itself a census, and it says nothing about this
   * repository. How many runs are already in this state can only be answered
   * against a real deployment's tables — see the card.
   *
   * **Reports; never rewrites.** No status is changed and no run is cancelled.
   * The decision genuinely happened — a human approved or rejected — and
   * silently rolling it back would make the audit trail disagree with the
   * facts. What an operator needs first is visibility: which requests are stuck
   * at which step, and what the mirrored status field on the business record
   * still says. Whether to re-run the downstream actions or re-open the
   * approval is a judgement call this cannot make.
   *
   * **Which rows one sweep reads (#37808).** Two ordered windows of at most
   * `limit` (default 500) each: the newest decisions, and the next page of a
   * walk over every decided request by id (`strandScanCursor`). `scanned`
   * counts the distinct rows of both. See the body for why that misses no row.
   */
  async inspectStrandedRequests(options?: { limit?: number }): Promise<{
    scanned: number;
    stranded: StrandedApprovalRequest[];
    /**
     * Reads that could not be MADE — telemetry, ⛔ never a verdict and ⛔ never
     * a "healthy" number. A thrown first or second oracle SKIPS its row
     * (whether that row is stranded at all is then unknown, and a storage
     * outage must not be published as a lost run); a thrown or malformed THIRD
     * read leaves its row in `stranded` as the undifferentiated `'failed'` and
     * is counted here as well — the row is known to be stranded, only its
     * shape could not be told (commit 8c7cca1ce). So this counter and `stranded.length`
     * overlap on purpose, and neither one alone sizes the scan's blind spot.
     */
    undetermined: number;
  }> {
    const empty = { scanned: 0, stranded: [] as StrandedApprovalRequest[], undetermined: 0 };
    // Both oracles are required. Without `hasSuspendedRun` there is no way to
    // tell a live cross-restart pause from a dead run, and reporting on
    // `getRun` alone would name every healthy paused approval as stranded.
    if (typeof this.automation?.hasSuspendedRun !== 'function') return empty;
    if (typeof this.automation?.getRun !== 'function') return empty;

    // [#37808] Two windows of at most `limit` rows each, both ordered by the
    // store, never an unordered page of every decided request (which, past
    // `limit` rows, is an arbitrary page a new strand may never fall into):
    //  - the NEWEST decisions, by `updated_at` (the `status, updated_at`
    //    index): a decision whose run could not advance is reported on the
    //    next sweep;
    //  - the next page of a WALK over every decided request by id, resumed
    //    from where the previous sweep stopped and restarted once it runs
    //    out. A keyset on the primary key skips no row (an id never changes,
    //    and a row that leaves the set moves no other), so every decided
    //    request is read at least once every ceil(decided / limit) sweeps,
    //    whatever the newest window misses: more than `limit` decisions
    //    between two sweeps, or a run that failed after its decision.
    const limit = options?.limit ?? 500;
    const strandable = { $in: [...STRANDABLE_REQUEST_STATUSES] };
    let rows: any[] = [];
    try {
      const newest: any[] = await this.engine.find('sys_approval_request', {
        where: { status: strandable },
        orderBy: [{ field: 'updated_at', order: 'desc' }, { field: 'id', order: 'desc' }],
        limit, context: SYSTEM_CTX,
      }) ?? [];
      const cursor = this.strandScanCursor;
      const walked: any[] = await this.engine.find('sys_approval_request', {
        where: cursor ? { status: strandable, id: { $gt: cursor } } : { status: strandable },
        orderBy: [{ field: 'id', order: 'asc' }],
        limit, context: SYSTEM_CTX,
      }) ?? [];
      this.strandScanCursor = walked.length < limit ? null : String(walked[walked.length - 1].id);
      const seen = new Set(newest.map((r) => String(r?.id)));
      rows = [...newest, ...walked.filter((r) => !seen.has(String(r?.id)))];
    } catch (err: any) {
      this.logger?.warn?.('[approvals] stranded-request scan failed to list requests', {
        error: err?.message ?? String(err),
      });
      return empty;
    }

    const stranded: StrandedApprovalRequest[] = [];
    let undetermined = 0;
    for (const raw of rows) {
      const runId = raw?.flow_run_id ? String(raw.flow_run_id) : '';
      if (!runId) continue;   // not node-driven — no run was ever supposed to move
      // [ADR-0162 Execution item 8] A decided request of an approval the check
      // stamped is the door's and the reconciler's ({@link reconcileMarkedApprovals}),
      // which judge it and end its hold: this report does not name it as
      // well. A returned one (a send-back sets no mark, and no judgement
      // places a returned request) is reported as before.
      if (stampOf(raw) !== undefined && (raw.status === 'approved' || raw.status === 'rejected')) continue;

      let suspended: boolean;
      try {
        suspended = await this.automation.hasSuspendedRun!(runId);
      } catch (err: any) {
        // Store unreadable ⇒ existence unknown. Skipping is the only safe
        // answer; counted so "0 stranded" can never be read as "all clear"
        // when nothing could actually be checked.
        undetermined++;
        this.logger?.warn?.('[approvals] stranded-request scan could not read the suspension store', {
          request: raw?.id, run: runId, error: err?.message ?? String(err),
        });
        continue;
      }
      if (suspended) continue;   // still parked — the run is alive and resumable

      let terminal: { status?: string } | null = null;
      try {
        terminal = await this.automation.getRun!(runId);
      } catch (err: any) {
        undetermined++;
        this.logger?.warn?.('[approvals] stranded-request scan could not read the run history', {
          request: raw?.id, run: runId, error: err?.message ?? String(err),
        });
        continue;
      }
      // #13909 — the widened verdict. `undefined` means "not a shape this
      // reports": healthy, deliberate, or unresolvable. See
      // `classifyStrandedRunState` for which, and why each one.
      let runState = classifyStrandedRunState(terminal);
      if (!runState) continue;

      // #15358 — the third oracle, for `failed` rows only: does the engine hold
      // the consumed suspension a restore would put back? Asked through the
      // dedicated read-only member, never inferred from the row. Absence of
      // the member is FAIL-CLOSED for a report — the row stays `'failed'`,
      // reported and undifferentiated; a thrown read is `undetermined`, as for
      // the other two oracles. See `refineFailedRunState` and
      // `StrandedRunState` for the three answers and why none is folded.
      if (runState === 'failed' && typeof this.automation.inspectConsumedSuspension === 'function') {
        // ⚠️ [commit 8c7cca1ce, item 3] The REFINEMENT runs inside this `try`, with the
        // read it refines. `refineFailedRunState` dereferences the verdict, so
        // a host that violates the declared surface — resolving `undefined`
        // where a verdict is declared — used to throw a `TypeError` out of
        // `inspectStrandedRequests` itself, turning a PARTIAL answer into NO
        // answer for every OTHER row in the scan. Enumerating the rows that
        // cannot advance is this method's entire purpose, so a misbehaving
        // implementation must cost at most the differentiation of its own row.
        let refined: StrandedRunState | undefined;
        let differentiated = true;
        try {
          refined = refineFailedRunState(await this.automation.inspectConsumedSuspension(runId));
        } catch (err: any) {
          // [commit 8c7cca1ce, item 2 — PM ruling, 2026-09-08] The row STAYS in the
          // report, as the undifferentiated `'failed'`. This oracle is not
          // asked WHETHER the row is stranded: the first two already answered
          // that (no live pause, terminal `failed`). It is asked only WHICH of
          // the three shapes it is — so a read that could not be made is the
          // textbook "could not differentiate" case, which is exactly what
          // `'failed'` is kept for (#15358 ruling, item 1).
          //
          // ⛔ Never dropped from the list. This is a REPORT of rows that
          // cannot advance, and a row whose state we failed to determine is
          // precisely the row an operator has to see; skipping it would make
          // "nothing stranded" read TRUE while a row is in fact stuck, with
          // the only trace a log line nobody is paging on. `undetermined`
          // still counts it, as telemetry — never as a verdict.
          differentiated = false;
          undetermined++;
          this.logger?.warn?.('[approvals] stranded-request scan could not read the consumed-suspension state', {
            request: raw?.id, run: runId, error: err?.message ?? String(err),
          });
        }
        if (differentiated) {
          if (!refined) continue;   // re-armed between the two reads — alive after all
          runState = refined;
        }
      }

      // Neither suspended nor recoverable: the run this decision was supposed to
      // advance is gone (`missing`) or terminally failed mid-continuation with
      // its pause already consumed (`repairable` / `snapshot_dropped` /
      // `unrepairable` — or `failed`, when the engine could not say which).
      const config = parseJson<ApprovalNodeConfig>(
        raw.node_config_json, { approvers: [], behavior: 'first_response' } as any,
      );
      const mirrorField = config.approvalStatusField;
      let mirroredStatus: string | undefined;
      if (mirrorField) {
        try {
          const recs = await this.engine.find(raw.object_name, {
            where: { id: raw.record_id }, limit: 1, context: SYSTEM_CTX,
          });
          const rec: any = Array.isArray(recs) ? recs[0] : null;
          if (rec) mirroredStatus = rec[mirrorField] ?? undefined;
        } catch { /* display-only — a mirror read must never fail the scan */ }
      }
      stranded.push({
        requestId: String(raw.id),
        status: raw.status,
        runId,
        runState,
        flowName: typeof raw.process_name === 'string' ? raw.process_name.replace(/^flow:/, '') : undefined,
        nodeId: raw.flow_node_id ?? raw.current_step ?? undefined,
        objectName: raw.object_name,
        recordId: raw.record_id,
        organizationId: raw.organization_id ?? null,
        completedAt: raw.completed_at ?? undefined,
        mirrorField,
        mirroredStatus,
      });
    }

    if (stranded.length || undetermined) {
      // The two shapes are counted separately: they have different causes and
      // different remedies, and an operator reading one number could not tell a
      // pre-existing #4469 zombie from a run that failed mid-resume (#13909).
      this.logger?.warn?.('[approvals] stranded terminal requests (decision recorded, flow run unrecoverable)', {
        scanned: rows.length, stranded: stranded.length, undetermined,
        runMissing: stranded.filter(s => s.runState === 'missing').length,
        runFailed: stranded.filter(s => s.runState === 'failed').length,
        runRepairable: stranded.filter(s => s.runState === 'repairable').length,
        runSnapshotDropped: stranded.filter(s => s.runState === 'snapshot_dropped').length,
        runUnrepairable: stranded.filter(s => s.runState === 'unrepairable').length,
        requests: stranded.map(s => `${s.requestId}@${s.nodeId ?? '?'} → run ${s.runId} (${s.runState})`),
      });
    }
    return { scanned: rows.length, stranded, undetermined };
  }

  /**
   * Stash the continuation a door just failed to deliver, so it can be issued
   * again after the pause is re-armed (#15389).
   *
   * `AutomationEngine.restoreConsumedSuspension` puts a stranded approval run
   * back on its pause and tells the operator to *re-issue the continuation* —
   * but for an `approval` node the only issuers are this service's doors, and
   * every one of them guards on a live status — `pending`, or `returned` for
   * the revise-window doors — which the stranding call left in no state to
   * issue the continuation it owes. Re-opening the row is excluded (it would
   * let a decided request be decided again), so what is kept instead is the
   * SIGNAL: the exact `branchLabel` + `output` the failed resume carried.
   *
   * ⚠️ Best-effort by construction, and it must stay that way: the decision is
   * already durable and its caller is already owed a `RESUME_FAILED` throw. A
   * failure to write recovery bookkeeping must not replace that throw with a
   * storage error — {@link ApprovalService.continueRestoredRun} rebuilds the
   * signal from the row when the stash is absent, so this failing costs
   * fidelity on one shape, not the repair path.
   */
  private async journalStrandedContinuation(
    requestId: string,
    signal: StrandedContinuationSignal,
  ): Promise<void> {
    try {
      const rows = await this.engine.find('sys_approval_request', {
        where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
      });
      const raw: any = Array.isArray(rows) ? rows[0] : null;
      if (!raw) return;
      const config = parseJson<Record<string, unknown>>(raw.node_config_json, {});
      await this.engine.update('sys_approval_request', {
        id: requestId,
        node_config_json: JSON.stringify({ ...config, [STRANDED_CONTINUATION_KEY]: signal }),
      }, { context: SYSTEM_CTX });
    } catch (err: any) {
      this.logger?.warn?.(
        '[approvals] could not journal the stranded continuation — the repair path falls back to rebuilding it from the row',
        { request: requestId, error: err?.message ?? String(err) },
      );
    }
  }

  /**
   * The continuation to re-issue for a request whose recorded outcome stranded
   * its run — the journalled one when there is one, otherwise rebuilt from the
   * row (#15389).
   *
   * ## Why a rebuild path exists at all
   *
   * The journal only covers runs stranded by a build that HAS it. The card is
   * explicitly about *"the runs already in this state"*, and one of those can
   * still be restored whenever the durable run-history row carried its
   * suspension snapshot — so a repair verb that only served future strands
   * would miss the population the card was filed for.
   *
   * ## Which statuses it rebuilds, which it discriminates, and which it refuses
   *
   * ⛔ A status is NOT the same thing as a continuation. Three of the four
   * terminal statuses have more than one writer or more than one issuer, so
   * "one status, one signal" is false and is not what this relies on. Each row
   * below states its own population and its own discriminator:
   *
   * | status | writers / issuers | rebuilt as | how it is decided |
   * |---|---|---|---|
   * | `approved` | 1 (`decide`; escalation auto-approve routes through it) | `approve` | unambiguous |
   * | `rejected` | 2 (`decide`; ADR-0044 revision-limit auto-reject) | `reject`, or REFUSED | a `revise` action row means the auto-reject arm is possible |
   * | `returned` | 1 writer, 2 issuers (`sendBack` → `revise`; a later `resubmit` → `resubmit`, writing no status) | `resubmit` or `revise` | a `resubmit` action row, whose sole writer is `resubmit` |
   * | `recalled` | 2 writers, 3 behaviours, 2 issuing NO continuation | REFUSED | nothing on the row distinguishes them |
   *
   * ⚠️ **Both refusals are deliberate and neither is best-effort.** The failure
   * mode of a wrong rebuild is a flow advanced down a branch nobody chose —
   * strictly worse than the dead end this verb exists to open. Where the signal
   * cannot be proved, this refuses and names what the operator can do instead;
   * the journal is what makes both shapes recoverable going forward.
   *
   * ⛔ `pending` and `cancelled` are refused outright: neither names a recorded
   * outcome to replay. A `pending` request's continuation is an ordinary
   * decision through the front door, which is exactly the guard this verb
   * exists to avoid weakening.
   */
  private async resolveRecordedContinuation(
    raw: any,
    requestId: string,
  ): Promise<{ signal: StrandedContinuationSignal; source: 'journal' | 'reconstructed' }> {
    const config = parseJson<Record<string, any>>(raw.node_config_json, {});
    const status = String(raw.status ?? '');
    const stashed = config?.[STRANDED_CONTINUATION_KEY];
    if (stashed && typeof stashed === 'object' && typeof stashed.decision === 'string') {
      // ⛔ The journal is a record of the last FAILED resume, not of the row's
      // present state, and nothing clears it when a later door moves the row on.
      // A stale signal is checked against what this status can have issued —
      // see {@link CONTINUATIONS_A_STATUS_CAN_ISSUE} for the measured shape this
      // closes and for why clearing the journal on replay does not close it.
      const issuable = CONTINUATIONS_A_STATUS_CAN_ISSUE[status];
      const journalled = String(stashed.decision);
      if (!issuable?.includes(journalled)) {
        throw new Error(
          `INVALID_STATE: request ${requestId} is '${status || 'unknown'}' and its journalled continuation ` +
          `is the ${journalled}, which a '${status || 'unknown'}' request cannot have issued — ` +
          `${issuable
            ? `a '${status}' row is replayable only for ${issuable.map(d => `'${d}'`).join(' or ')}`
            : `no continuation is replayable for '${status || 'unknown'}'`}. The journal records what the ` +
          `last FAILED resume was carrying, so a later recall (or any other door that moved this row on) ` +
          `leaves a signal behind that the row's own status no longer stands behind, and replaying it ` +
          `would advance a step nobody is waiting on. Refusing to replay it: cancel the run with the ` +
          `engine's cancelRun('${raw.flow_run_id}') if the newer outcome should stand, or resume it by ` +
          `hand with the signal the flow expects.`,
        );
      }
      return { signal: stashed as StrandedContinuationSignal, source: 'journal' };
    }

    const outputs: Record<string, unknown> = { ...(config?.__decisionOutputs ?? {}) };

    if (status === 'approved' || status === 'rejected') {
      if (status === 'rejected') {
        // The ADR-0044 auto-rejection is the second writer of this status, and
        // its `revise` row is the only thing that tells them apart.
        const priorRevise = await this.engine.find('sys_approval_action', {
          where: { request_id: requestId, action: 'revise' }, limit: 1, context: SYSTEM_CTX,
        });
        if (Array.isArray(priorRevise) && priorRevise.length) {
          throw new Error(
            `INVALID_STATE: request ${requestId} is 'rejected' and also carries a 'revise' action, so this ` +
            `service cannot tell a decided rejection from an ADR-0044 revision-limit auto-rejection — and the ` +
            `two resume the same edge with different flow output (\`autoRejected\`). Refusing to guess: replay ` +
            `it by hand with the signal the flow expects, or cancel the run.`,
          );
        }
      }
      const decision = status === 'approved' ? 'approve' : 'reject';
      return {
        source: 'reconstructed',
        signal: {
          branchLabel: status === 'approved'
            ? APPROVAL_BRANCH_LABELS.approve
            : APPROVAL_BRANCH_LABELS.reject,
          output: { ...outputs, decision, requestId },
          decision,
          what: `the ${decision} decision`,
        },
      };
    }

    if (status === 'returned') {
      // ⚠️ ONE status writer, TWO continuation issuers. `sendBack` writes
      // `returned` and resumes down `revise`; a later `resubmit` on that same
      // row resumes down `resubmit` and writes NO status, so the row still
      // reads `returned` when its resume is the one that stranded. Rebuilding
      // both as `revise` sends a stranded resubmit down the wrong edge — and it
      // does not even fail loudly, because the engine's unmatched-label
      // fallback (#4414) warns and evaluates every out-edge, so the flow
      // proceeds with `{decision:'revise'}` where `{resubmitted:true}` was owed.
      //
      // The discriminator's first two clauses are exact and structural:
      // `action: 'resubmit'` has exactly ONE writer in this file (`resubmit`),
      // and it is inserted before that resume. Its presence therefore means
      // the last continuation this row issued was the resubmit.
      //
      // ⚠️ What does NOT hold is the third clause this comment used to claim —
      // "a resubmit opens the next round as a NEW row, so at most one such
      // action row exists per request". A resubmit whose own resume STRANDS
      // opens no next round at all, so the row stays `returned`; once an
      // operator re-arms the pause with `restoreConsumedSuspension`, a second
      // `resubmit` by the same submitter passes every door guard and writes a
      // SECOND `action: 'resubmit'` row. ⇒ MORE THAN ONE such row CAN exist
      // for one request. Measured guard by guard, on that very row in that
      // very state, in `stranded-resubmit-second-door.test.ts` (#17601 probe,
      // PR #17613) — read it there rather than re-deriving it from here.
      //
      // The read below is correct anyway, for a reason that clause never
      // needed: it is a PRESENCE check (`limit: 1`), so it decides identically
      // on one row or two — the pin's MEASUREMENT C drives this resolver on
      // the doubled row and it still answers `resubmit`. What the doubling
      // costs is the audit trail's one-row-per-advancement shape, ⛔ not the
      // edge picked here, and that cost is ACCEPTED RESIDUE under the #17601
      // ruling of 2026-09-11 (option B: scope this prose to what was measured,
      // narrow no door). Requiring one row per advancement is a new card, ⛔
      // not a local fix here.
      const resubmitted = await this.engine.find('sys_approval_action', {
        where: { request_id: requestId, action: 'resubmit' }, limit: 1, context: SYSTEM_CTX,
      });
      if (Array.isArray(resubmitted) && resubmitted.length) {
        return {
          source: 'reconstructed',
          signal: {
            branchLabel: APPROVAL_BRANCH_LABELS.resubmit,
            output: { resubmitted: true, requestId },
            decision: 'resubmit',
            what: 'the resubmit',
          },
        };
      }
      return {
        source: 'reconstructed',
        signal: {
          branchLabel: APPROVAL_BRANCH_LABELS.revise,
          output: { decision: 'revise', requestId },
          decision: 'revise',
          what: 'the send-back',
        },
      };
    }

    // ⛔ `recalled` is REFUSED on the rebuild path, deliberately, and this is
    // the one status where this verb declines rather than reconstructs.
    //
    // Two status writers and THREE continuation behaviours, two of which issue
    // no continuation at all: `recall` on a `pending` request resumes down
    // `reject`; `recall` inside a revision window calls `cancelRun` instead
    // (there is no reject edge at a revise-window node); and the dead-run sweep
    // marks a request `recalled` for a run that is already gone. Nothing on the
    // row distinguishes which of the three wrote it, and the two silent ones
    // have no branch that SHOULD be walked — so any rebuild here is a guess
    // whose failure mode is opening a fresh pending round on a request somebody
    // deliberately withdrew, which was measured on the pre-guard build.
    //
    // A recall stranded by a build that HAS the journal replays exactly, from
    // the stash above; this refusal is the pre-journal population only, and it
    // names what the operator can do instead.
    if (status === 'recalled') {
      throw new Error(
        `INVALID_STATE: request ${requestId} is 'recalled' and carries no journalled continuation, so the ` +
        `signal cannot be rebuilt: a recall reaches this state three ways (resumed down 'reject', ` +
        `terminally cancelled inside a revision window, or swept as a dead run) and two of them issue no ` +
        `continuation at all — replaying the wrong one would re-open a request that was deliberately ` +
        `withdrawn. Refusing to guess: cancel the run with the engine's cancelRun('${raw.flow_run_id}') if ` +
        `the withdrawal should stand, or resume it by hand with the signal the flow expects.`,
      );
    }

    throw new Error(
      `INVALID_STATE: request is ${status || 'unknown'} — only a request whose recorded outcome already ` +
      `resumed its run can have that continuation re-issued (approved, rejected, returned, recalled)`,
    );
  }

  /**
   * WHERE the pause a recorded continuation was refused on actually sits
   * (#15389) — the expected node guard 3 compares the run's parked node against.
   *
   * ⚠️ This is signal-aware, and that is the whole point of it. "This request's
   * own node" is the right answer for three of the four signals and the WRONG
   * answer for the fourth:
   *
   * | signal | issued from | why |
   * |---|---|---|
   * | `approve` / `reject` | the request's own approval node | the decision is taken at the pause it gates |
   * | `revise` (send-back) | the request's own approval node | send-back resumes that same pause down the `revise` edge |
   * | `recall` | the request's own approval node | recall-on-pending resumes that same pause down `reject` |
   * | `resubmit` | the **revise window** the request's `revise` edge leads to | by construction: a resubmit is only reachable AFTER a send-back moved the run there, and it resumes THAT pause down the `resubmit` back-edge |
   *
   * Measured before this existed: a `returned` row whose resubmit stranded was
   * refused by guard 3 on both the journal and the rebuild paths — the pause
   * re-armed at the revise window while the row's `flow_node_id` still read the
   * approval node — and the refusal told the operator the pause was not this
   * request's when it was exactly this request's. A refusal may ship; a refusal
   * that names a cause the code did not take may not.
   *
   * ⛔ It stays FAIL-CLOSED: the revise window is derived from the flow
   * definition the same way {@link ApprovalService.assertReviseEdge} derives it
   * — a `revise` out-edge of this request's node into a node the flow declares
   * as `{@link APPROVAL_REVISE_NODE_TYPE}`, which is the pause only this service
   * can continue. No engine, no flow, no such edge, or more than one candidate
   * ⇒ refuse. It needs no automation surface `assertReviseEdge` did not already
   * use (`getFlow`), and no engine change.
   *
   * ⚠️ It does not widen what guard 3 admits beyond that one signal: for every
   * other decision the answer is byte-identical to the row's own node.
   *
   * ⛔ It is NOT what keeps the recall-in-revise-window shape (row `recalled`,
   * run at the revise window) refused, and an earlier revision of this comment
   * claimed it was — on the reasoning that such a row's journalled signal is
   * `recall` rather than `resubmit`. That is false: a recall taken inside the
   * revise window calls `cancelRun` and journals NOTHING, so the journal on
   * such a row is whatever an EARLIER strand left there — a `resubmit`, most
   * often, since the resubmit is what the window exists to receive. Measured:
   * with the journal returned before the row's status was looked at, that
   * stale `resubmit` reached this method, was answered with the revise window,
   * matched the parked node, and opened a fresh `pending` round on a withdrawn
   * request. What refuses it is the journal/status compatibility check in
   * {@link ApprovalService.resolveRecordedContinuation} — see
   * {@link CONTINUATIONS_A_STATUS_CAN_ISSUE} — which runs BEFORE this method
   * and never hands it a signal the row's status cannot have issued.
   */
  private async expectedPauseNode(
    raw: any,
    signal: StrandedContinuationSignal,
    requestId: string,
    runId: string,
  ): Promise<{ nodeId: string; describe: string }> {
    const ownNode: string | null = raw.flow_node_id ?? raw.current_step ?? null;
    if (!ownNode) {
      throw new Error(
        `INVALID_STATE: request ${requestId} records no approval node, so the pause on run '${runId}' ` +
        `cannot be proved to be the one ${signal.what} was refused on — refusing rather than resuming a ` +
        `pause that may belong to another node`,
      );
    }
    if (signal.decision !== 'resubmit') {
      return { nodeId: ownNode, describe: `its own approval node '${ownNode}'` };
    }

    const processName = String(raw.process_name ?? '');
    const flowName = processName.startsWith('flow:') ? processName.slice('flow:'.length) : '';
    if (!flowName || typeof this.automation?.getFlow !== 'function') {
      throw new Error(
        `INVALID_STATE: ${signal.what} on request ${requestId} was issued from the revise window that ` +
        `approval node '${ownNode}' sends back to, and this service cannot read the owning flow ` +
        `definition to say which node that is — refusing, because continuing a pause it cannot identify ` +
        `advances a step nobody decided`,
      );
    }
    const flow: any = await this.requestFlow(raw, flowName);
    const nodeTypeById = new Map<string, string>(
      (Array.isArray(flow?.nodes) ? flow.nodes : [])
        .filter((n: any) => typeof n?.id === 'string')
        .map((n: any) => [n.id as string, typeof n.type === 'string' ? n.type : '']),
    );
    const windows = Array.from(new Set(
      (Array.isArray(flow?.edges) ? flow.edges : [])
        .filter((e: any) => e?.source === ownNode && e?.label === APPROVAL_BRANCH_LABELS.revise)
        .map((e: any) => (typeof e?.target === 'string' ? e.target : ''))
        .filter((t: string) => t && nodeTypeById.get(t) === APPROVAL_REVISE_NODE_TYPE),
    )) as string[];
    if (windows.length !== 1) {
      throw new Error(
        `INVALID_STATE: ${signal.what} on request ${requestId} was issued from the revise window that ` +
        `approval node '${ownNode}' sends back to, and flow '${flowName}' declares ` +
        `${windows.length === 0 ? 'no such window' : `${windows.length} of them (${windows.join(', ')})`} ` +
        `— refusing, because a pause this service cannot identify must not be continued`,
      );
    }
    return {
      nodeId: windows[0],
      describe: `the revise window '${windows[0]}' that its approval node '${ownNode}' sends back to`,
    };
  }

  /**
   * Re-issue the continuation for a run an operator has re-armed with
   * `AutomationEngine.restoreConsumedSuspension` — the missing half of that
   * repair verb, for approvals (#15389).
   *
   * ## The dead end this exits
   *
   * A decision whose downstream node throws strands the run: the suspension is
   * consumed, the decision is durable, and the caller gets `RESUME_FAILED`
   * carrying `repairable: true`. `restoreConsumedSuspension` then genuinely
   * re-arms the pause — measured `restored: true`, `hasSuspendedRun` back to
   * `true` — and its own reason string tells the operator to *re-issue the
   * continuation*. For an `approval` node there was then nobody who could:
   *
   *  - `decide` / `recall` / `sendBack` / `resubmit` each guard on a LIVE
   *    request — `pending` for `decide` and `sendBack`, `returned` for
   *    `resubmit`, and `pending` or the revise window for `recall` — and the
   *    stranding call left the row where none of them can issue the
   *    continuation it owes. ⚠️ Not because the row is never `returned`: a
   *    stranded send-back leaves it exactly there, and `resubmit` is still
   *    no way back — submitter-only, and it owes the `resubmit` edge where
   *    the stranded continuation was the `revise` one;
   *  - the generic `engine.resume` refuses, because the `approval` node
   *    declares `resumeAuthority: 'service'` and the #3801 gate turns away any
   *    resume that is not the tail of a decision this service authorized.
   *
   * So the only verb left was `cancelRun`, which discards the branch's
   * downstream work. Measured on the real engine and the real door: the
   * restored pause IS resumable, and a `resumeAuthority`-marked resume walks
   * the reject branch to completion. Nothing was missing in the engine — what
   * was missing was an ISSUER on this side. This is that issuer.
   *
   * ## What it deliberately does NOT do
   *
   * ⛔ It does not re-open, re-decide, or rewrite the request row: all four
   * status guards stay exactly as they are, and no status, mirror field or
   * audit row is written. A person decided this once; this replays what they
   * decided onto the pause that was put back, and replays nothing else.
   * ⛔ It does not relax `resumeAuthority: 'service'` — the resume goes through
   * {@link ApprovalService.serviceResume} like every other, so the marker is
   * still stamped in exactly one place.
   * ⛔ It grants no capability that in-process code did not already have:
   * `RESUME_AUTHORITY_SERVICE` is importable by anything in the host, so the
   * raw form of this call was always available. What this adds is the GUARDED
   * form, and the guards are the substance of it — three, each with its own
   * reverse-control pin, because the raw marker is not a guard and an
   * unguarded repair verb advances flows nobody decided:
   *
   *  1. {@link assertLatestForRun} — this request is still the newest on its
   *     run, so a superseded row cannot drive a later round or a later node;
   *  2. `hasSuspendedRun` — a pause exists at all (strict: an unreadable store
   *     throws rather than reading as "not suspended");
   *  3. node identity — that pause is parked where THIS request's recorded
   *     outcome was issued from: its own approval node for `approve`,
   *     `reject`, `revise` and `recall`, and — for a `resubmit`, which is only
   *     reachable from a revise window — the `approval_revise` node its own
   *     `revise` edge leads to. {@link ApprovalService.expectedPauseNode}
   *     derives it, fail-closed.
   *
   * Guard 3 is not redundant with guard 2: existence is not identity, and a
   * boolean cannot tell this request's re-armed pause from any other live
   * pause on the same run.
   *
   * ## Posture, and why it takes no `ExecutionContext`
   *
   * Deliberately shaped like the engine verb it completes: an in-process
   * operator repair, reachable from a host or a console script, with no REST
   * route. ⚠️ That last part is where it DIFFERS from
   * `restoreConsumedSuspension`, which does have a platform-operator door —
   * `POST /:name/runs/:runId/restore-suspension`, the #13953 services half.
   * This verb has none: the #15389 ruling of 2026-09-09 refused a REST/CLI
   * route for it, so a door for it would be a new card. Both verbs are
   * DECLARED on their spec contracts as OPTIONAL members —
   * `IAutomationService.restoreConsumedSuspension` by #16495, and this one on
   * `IApprovalService` by that same ruling — which declares the
   * capability without opening a door: a caller reaching this verb through the
   * contract must probe for presence and refuse fail-closed when it is absent.
   * It authorizes nothing new: the decision it replays
   * was authorized and recorded when it was made, and re-authorizing it here
   * against a present-day actor would be a different and wrong question (the
   * original approver may be long gone). `requestedBy` / `reason` ride the log
   * for the same reason they do on the restore.
   *
   * @returns what was replayed and whether the run moved — never a silent
   *   `false`. A resume that fails again throws the same `RESUME_FAILED`
   *   envelope the original decision did, `repairable` and all, so a second
   *   restore-and-continue is possible.
   */
  async continueRestoredRun(
    requestId: string,
    options?: { requestedBy?: string; reason?: string },
  ): Promise<ApprovalContinuationResult> {
    if (!requestId) throw new Error('VALIDATION_FAILED: requestId is required');

    const rows = await this.engine.find('sys_approval_request', {
      where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
    });
    const raw: any = Array.isArray(rows) ? rows[0] : null;
    if (!raw) throw new Error(`REQUEST_NOT_FOUND: ${requestId}`);

    const runId: string | null = raw.flow_run_id ?? null;
    if (!runId) {
      throw new Error(
        `INVALID_STATE: request ${requestId} names no flow run — there is no continuation to re-issue`,
      );
    }

    // ── GUARD 1. This request must still be the newest on its run.
    // A run outlives any one request: later rounds and later approval nodes
    // each mint their own. Without this, a superseded row's continuation walks
    // whatever pause the run is sitting on NOW — measured advancing a later
    // node's pending approval with no decision recorded on it, and orphaning a
    // next round. Same guard `recall`-in-revise-window and `resubmit` already
    // use, for the same reason.
    await this.assertLatestForRun(raw);
    await this.refuseAbandonedContinuation(raw, requestId);

    // The signal, before the store is asked anything — a request this verb
    // cannot serve is refused without a suspension read.
    const { signal, source } = await this.resolveRecordedContinuation(raw, requestId);

    // ── GUARD 2. A pause must exist at all. `hasSuspendedRun` is STRICT — it
    // throws on an unreadable store — and that throw is deliberately not
    // caught: a caller about to resume must not read an outage as "not
    // suspended".
    if (typeof this.automation?.hasSuspendedRun === 'function') {
      const parked = await this.automation.hasSuspendedRun(runId);
      if (!parked) {
        throw new Error(
          `INVALID_STATE: run '${runId}' behind request ${requestId} is not suspended, so there is no ` +
          `re-armed pause to continue — restore it first with the automation engine's ` +
          `restoreConsumedSuspension('${runId}'), which is what re-arms a consumed approval suspension`,
        );
      }
    }

    // ── GUARD 3. The pause must be the one THIS SIGNAL was refused on.
    // Guards 1 and 2 together still admit a run parked somewhere this request's
    // outcome never gated: a recall taken during a revision window leaves the
    // row `recalled` while the run sits at the revise-window node, and issuing
    // this request's `reject` there was measured opening a NEW pending round
    // for a recalled request. Existence is not identity, so identity is checked.
    //
    // ⚠️ The expected node is SIGNAL-AWARE, not simply the row's own node — see
    // {@link ApprovalService.expectedPauseNode}. A `resubmit` is issued from the
    // revise window by construction, so comparing it against the row's approval
    // node refused the one population the journal was built to serve, with a
    // message that named a cause the code had not taken.
    //
    // FAIL-CLOSED in every direction: no reader, no pause, a pause at another
    // node, or an expected node this service cannot derive — all refuse. A
    // store that cannot be read rejects the read, as GUARD 2's does. A false
    // refusal costs the operator a retry; a false admission advances a flow
    // nobody decided.
    //
    // [#28271] The read is KEYED by the run id. It used to be the run's entry
    // in `listSuspendedRunsDurable()`, which on a DB-backed store is one page
    // of 1000 parked runs plus what this process parked itself: a run another
    // process parked behind more than 1000 others was on no page, so every
    // retry was refused the same way and the recorded outcome never took effect.
    const expected = await this.expectedPauseNode(raw, signal, requestId, runId);
    if (typeof this.automation?.suspensionOf !== 'function') {
      throw new Error(
        `INVALID_STATE: this automation engine cannot report WHERE run '${runId}' is parked ` +
        `(no suspensionOf), so the pause cannot be proved to be the one ${signal.what} on ` +
        `request ${requestId} was refused on — refusing, because continuing the wrong pause advances a ` +
        `flow with no decision behind it`,
      );
    }
    const parkedAt = (await this.automation.suspensionOf(runId))?.nodeId;
    if (parkedAt !== expected.nodeId) {
      throw new Error(
        `INVALID_STATE: run '${runId}' is parked at ` +
        `${parkedAt ? `node '${parkedAt}'` : 'no node this engine can see'}, but ${signal.what} on ` +
        `request ${requestId} was issued from ${expected.describe} — so the pause this verb was asked to ` +
        `continue is not the one that outcome was issued at, and continuing it would advance a step ` +
        `nobody decided`,
      );
    }

    this.logger?.warn?.(
      '[approvals] re-issuing the continuation for a restored approval suspension',
      {
        request: requestId, run: runId, decision: signal.decision,
        branchLabel: signal.branchLabel, source,
        requestedBy: options?.requestedBy ?? 'not recorded',
        reason: options?.reason ?? 'not recorded',
      },
    );

    // Reuses the door every other recorded outcome resumes through: the same
    // `RESUME_IN_PROGRESS` tolerance, the same stranded envelope with the
    // engine's own `repairable` discriminator, and the same re-journalling —
    // so a continuation that strands AGAIN is repairable exactly like the first.
    let outcome: Awaited<ReturnType<ApprovalService['resumeRecordedOutcome']>>;
    try {
      outcome = await this.resumeRecordedOutcome(
        runId, requestId, signal.what,
        {
          branchLabel: signal.branchLabel, output: signal.output,
          // The journalled decider (ruling A): the replayed nodes after the
          // decision run as the person who decided, not as the run's trigger.
          ...(typeof signal.resumedBy === 'string' && signal.resumedBy ? { resumedBy: signal.resumedBy } : {}),
          // The journalled impersonator beside that decider: the replayed
          // segment is stamped exactly as the decision's own resume would have.
          ...(typeof signal.resumedBy === 'string' && signal.resumedBy
            && typeof signal.impersonatedBy === 'string' && signal.impersonatedBy.trim()
            ? { impersonatedBy: signal.impersonatedBy.trim() } : {}),
        },
        signal.decision,
      );
    } catch (err) {
      await this.judgeApprovalAfterDoor(raw, 'the continuation of a restored run');
      throw err;
    }
    // [ADR-0162 Execution item 8] The door judges the approval after the continuation.
    await this.judgeApprovalAfterDoor(raw, 'the continuation of a restored run');

    return {
      resumed: outcome.resumed,
      runId,
      decision: signal.decision,
      branchLabel: signal.branchLabel,
      source,
      ...(outcome.resumeError ? { resumeError: outcome.resumeError } : {}),
    };
  }

  /**
   * [ADR-0162 D5, Execution item 8] The reconciler: judge every approval whose
   * mark no door cleared. For an approval on an object that declares
   * `closedStates` it takes the place of {@link inspectStrandedRequests},
   * which skips the marked requests the check stamped. It rides the sweep
   * clock.
   *
   * One pass reads two windows of at most `limit` (default 200) marked
   * requests: the oldest marks, and the next page of a walk over every marked
   * request by id, so that one pass is bounded and marks that stay cannot
   * keep newer ones from being read. It judges each approval among them
   * once, as the door would have ({@link judgeApprovalAfterDoor}): it is
   * finished and its outcome is written in the name of the request's
   * recorded decider ({@link deciderOf}), or it ended between two steps and
   * is abandoned, or, where nothing was held back, the mark is cleared and
   * nothing is written. It places what the door does not see: a run that was
   * cancelled, a parent run that is gone. Once every mark of an approval has
   * stood past {@link RECONCILER_AGE_BOUND_MS}, it also places a run that two
   * passes in a row read in the same of these states, the first of which
   * may be a pass within the bound or a door (rulings A3 and B2 on #37767;
   * S14 of delta review 7269135624, {@link stoodState}): a run that reports
   * paused while its pause is gone, a run parked at a `subflow` or a `map`
   * whose child run has ended or has no row (an item run of a `map` that
   * carries another record included, once it is in a terminal status), and,
   * as one rule, a run with no row that no run read speaks for, a run whose
   * step log is cut ({@link stepLogCut}), a tree of more runs than one
   * judgement reads once a judgement keeps no run the approval had not kept
   * ({@link MAX_RUNS_READ_PER_APPROVAL}), and the latest request's own run
   * still parked at the step its decision was recorded on (at whatever depth
   * below the run that carries the record), each of which has stopped at the
   * step last decided. Where a step can follow it, the approval is abandoned (and
   * a run still parked there is cancelled, with the runs that wait on it);
   * where none can, the outcome is written and, once it has landed, the
   * administrators are told that the flow could not be seen through to its
   * end after its last step.
   *
   * What each judgement reads of the runs is kept on the approval's latest
   * request ({@link RunsRead}), so a pass reads on from where the last one
   * stopped: a run is not read again only once it and every run below it
   * were read to an end.
   *
   * A refused outcome or put-back leaves the marks, so the next pass tries it
   * again; the mirror's notice to the administrators is keyed per request and
   * status, so it is sent once. For a record that was deleted, the marks of
   * its approval are cleared and nothing is written: no retry and no notice.
   * An approval it cannot tell about keeps its marks for the next pass.
   * Each of the states it holds within the age bound is placed past it,
   * once a reading of that state is kept and the next one reads the same.
   * That has an end where the kept write lands; an approval whose reading
   * is never kept, and that kept no such state before, is held with no end
   * ({@link keepRunsRead}). What also stays cannot tell at any age is a run
   * that cannot be read (a store that does not answer, a run that reports a
   * status the plugin does not place or that another process is advancing):
   * it is read again on the next pass.
   *
   * Best-effort: one approval's failure costs only that approval.
   */
  async reconcileMarkedApprovals(options?: { limit?: number }): Promise<{
    scanned: number;
    judged: Partial<Record<ApprovalJudgement, number>>;
    deletedRecords: number;
  }> {
    const judged: Partial<Record<ApprovalJudgement, number>> = {};
    let deletedRecords = 0;
    let rows: any[];
    // S2 of 7255916895: two windows of at most `limit` rows each, as the
    // stranded-request report reads (#37808). The OLDEST marks, so that an
    // approval left waiting longest is judged first; and the next page of a
    // WALK over every marked request by id, resumed where the previous pass
    // stopped and restarted once it runs out, so that marks which stay
    // (an approval in progress, or one that cannot be told yet) cannot hold
    // the head of every scan and keep the newer ones from being read.
    const limit = options?.limit ?? 200;
    const marked = { $null: false };
    try {
      const oldest: any[] = (await this.engine.find('sys_approval_request', {
        where: { unjudged_since: marked },
        orderBy: [{ field: 'unjudged_since', order: 'asc' }, { field: 'id', order: 'asc' }],
        limit, context: SYSTEM_CTX,
      })) ?? [];
      const cursor = this.reconcileScanCursor;
      const walked: any[] = (await this.engine.find('sys_approval_request', {
        where: cursor ? { unjudged_since: marked, id: { $gt: cursor } } : { unjudged_since: marked },
        orderBy: [{ field: 'id', order: 'asc' }],
        limit, context: SYSTEM_CTX,
      })) ?? [];
      this.reconcileScanCursor = walked.length < limit ? null : String(walked[walked.length - 1].id);
      const inOldest = new Set(oldest.map((r) => String(r?.id)));
      rows = [...oldest, ...walked.filter((r) => !inOldest.has(String(r?.id)))];
    } catch (err: any) {
      this.logger?.warn?.('[approvals] the reconciler could not list the marked requests', {
        error: err?.message ?? String(err),
      });
      return { scanned: 0, judged, deletedRecords };
    }

    const seen = new Set<string>();
    for (const raw of rows) {
      if (!isMarked(raw)) continue;
      const key = raw?.root_run_id
        ? `${String(raw.root_run_id)}\u0000${String(raw.object_name)}\u0000${String(raw.record_id)}`
        : `request\u0000${String(raw?.id)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        if (await this.recordIsGone(raw)) {
          await this.endApprovalOfDeletedRecord(raw);
          deletedRecords++;
          this.logger?.info?.(
            `[approvals] the reconciler cleared the marks of the approval of ${String(raw.object_name)}/${String(raw.record_id)}: `
            + 'the record was deleted, so nothing is written.',
            { request: raw.id },
          );
          continue;
        }
        const answer = await this.judgeApprovalAfterDoor(raw, 'the reconciler', undefined, { ageBoundMs: RECONCILER_AGE_BOUND_MS });
        judged[answer] = (judged[answer] ?? 0) + 1;
        // A mark on a request that carries no stamp or no root run can never
        // be judged; left, it would hold its place at the head of every scan.
        if (answer === 'unstamped') await this.clearMarks([raw]);
      } catch (err: any) {
        this.logger?.warn?.('[approvals] the reconciler could not judge an approval; its marks stand for the next pass', {
          request: raw?.id, error: err?.message ?? String(err),
        });
      }
    }
    return { scanned: rows.length, judged, deletedRecords };
  }

  /**
   * [ADR-0162 Execution item 8] Whether `row`'s record was deleted: a read of
   * it answers no row. A read that fails is not an answer, and the approval is
   * judged as any other.
   */
  private async recordIsGone(row: any): Promise<boolean> {
    const object = String(row?.object_name ?? '');
    const recordId = String(row?.record_id ?? '');
    if (!object || !recordId) return false;
    try {
      const found = await this.engine.find(object, {
        where: { id: recordId }, fields: ['id'], limit: 1, context: SYSTEM_CTX,
      });
      return Array.isArray(found) && found.length === 0;
    } catch {
      return false;
    }
  }

  /**
   * [ADR-0162 D5 "the hold", Execution item 8] End the approval `row` belongs
   * to, whose record was deleted: the approval is marked abandoned on its
   * latest request on the record, its marks are cleared and nothing is
   * written, so that no mark of a deleted record stands for good, holds
   * nothing, and leaves the reconciler nothing to try again or to notify for.
   * The decisions already made stay on their requests. A request already
   * marked abandoned is not stamped again.
   */
  private async endApprovalOfDeletedRecord(row: any): Promise<void> {
    if (!row?.root_run_id) {
      await this.clearMarks([row]);
      return;
    }
    const found = await this.engine.find('sys_approval_request', {
      where: { root_run_id: row.root_run_id, object_name: row.object_name, record_id: row.record_id },
      fields: ['id', 'created_at', 'unjudged_since', 'node_config_json'], limit: 500, context: SYSTEM_CTX,
    });
    const rows: any[] = Array.isArray(found) && found.length > 0 ? found : [row];
    const at = (r: any): number => {
      const t = new Date(r?.created_at ?? '').getTime();
      return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
    };
    const latest = rows.reduce<any>((best, r) => (best === undefined || at(r) > at(best) ? r : best), undefined);
    const abandoned = rows.some((r) => parseJson<Record<string, unknown>>(r?.node_config_json, {})[ABANDONED_KEY] !== undefined);
    if (latest && !abandoned) {
      const now = this.clock.now().toISOString();
      const snapshot = parseJson<Record<string, unknown>>(latest.node_config_json, {});
      await this.engine.update('sys_approval_request', {
        id: latest.id, updated_at: now,
        node_config_json: JSON.stringify({ ...snapshot, [ABANDONED_KEY]: { at: now, reason: 'the record was deleted.' } }),
      }, { context: SYSTEM_CTX });
    }
    await this.clearMarks(rows);
  }

  /**
   * [ADR-0162 D5 "the hold", Execution item 8] A caller's delete lands in a
   * passage, as it lands while a request is pending, and ends the approval of
   * the deleted record ({@link endApprovalOfDeletedRecord}), once for each
   * approval whose marks stand on it. Best-effort, like the rest of the
   * record-delete void: a mark this cannot clear is the reconciler's, which
   * ends the approval the same way.
   */
  private async endApprovalsOfDeletedRecord(object: string, record: string): Promise<string[]> {
    let marked: any[];
    try {
      const rows = await this.engine.find('sys_approval_request', {
        where: { object_name: object, record_id: record, unjudged_since: { $null: false } },
        limit: RECORD_DELETE_CANCEL_LIMIT, context: SYSTEM_CTX,
      });
      marked = Array.isArray(rows) ? rows : [];
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read the marks on a deleted record; the reconciler ends its approval', {
        object, record, error: err?.message ?? String(err),
      });
      return [];
    }
    const ended: string[] = [];
    const seen = new Set<string>();
    for (const raw of marked) {
      if (!isMarked(raw)) continue;
      const key = raw?.root_run_id ? String(raw.root_run_id) : `request\u0000${String(raw?.id)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        await this.endApprovalOfDeletedRecord(raw);
        ended.push(String(raw.id));
      } catch (err: any) {
        this.logger?.warn?.('[approvals] could not end the approval of a record deleted between two of its steps; the reconciler ends it', {
          object, record, request: raw?.id, error: err?.message ?? String(err),
        });
      }
    }
    if (ended.length > 0) {
      this.logger?.info?.(
        `[approvals] the record ${object}/${record} was deleted between two steps of its approval: the approval was `
        + 'marked abandoned and its marks cleared; nothing is written.',
        { object, record, requests: ended },
      );
    }
    return ended;
  }

  async releaseDeadRunRequests(): Promise<{ scanned: number; released: number }> {
    // No liveness oracle → no basis to declare anything dead.
    if (typeof this.automation?.getRun !== 'function') return { scanned: 0, released: 0 };

    let rows: any[] = [];
    try {
      rows = await this.engine.find('sys_approval_request', {
        where: { status: 'pending' }, limit: 500, context: SYSTEM_CTX,
      }) ?? [];
    } catch (err: any) {
      this.logger?.warn?.('[approvals] dead-run sweep failed to list requests', {
        error: err?.message ?? String(err),
      });
      return { scanned: 0, released: 0 };
    }

    let released = 0;
    for (const raw of rows) {
      try {
        const runId = raw?.flow_run_id ? String(raw.flow_run_id) : '';
        if (!runId) continue;   // not node-driven — no run owns it, nothing to check

        let status: string | undefined;
        try {
          const run = await this.automation.getRun!(runId);
          status = typeof run?.status === 'string' ? run.status : undefined;
        } catch (err: any) {
          // Unknown liveness is NOT death — leave the request pending.
          this.logger?.warn?.('[approvals] dead-run sweep could not read run status', {
            request: raw?.id, run: runId, error: err?.message ?? String(err),
          });
          continue;
        }
        if (!status || !TERMINAL_RUN_STATUSES.has(status)) continue;

        await this.abandonForDeadRun(raw, runId, status);
        released++;
      } catch (err: any) {
        // One bad row never stops the sweep (mirrors runEscalations).
        this.logger?.warn?.('[approvals] dead-run release failed for request', {
          request: raw?.id, error: err?.message ?? String(err),
        });
      }
    }
    if (released > 0) {
      this.logger?.info?.('[approvals] dead-run sweep', { scanned: rows.length, released });
    }
    return { scanned: rows.length, released };
  }

  /**
   * Finalise one pending request whose owning run is terminal. Mirrors the
   * shape of {@link recall} — audit row first (so a crash mid-release leaves a
   * trace of the intent), then the status transition, approver-index sync and
   * the optional status-field mirror. No resume/cancel of the run: it is already
   * terminal, which is precisely why we are here.
   */
  private async abandonForDeadRun(raw: any, runId: string, runStatus: string): Promise<void> {
    const org = raw.organization_id ?? null;
    const nodeId: string | null = raw.flow_node_id ?? raw.current_step ?? null;
    const now = this.clock.now().toISOString();

    await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
      id: uid('aact'), request_id: raw.id, organization_id: org,
      step_name: nodeId, step_index: 0, action: 'recall',
      // ADR-0118 D1: no person did this, so `actor_id` is null — never a
      // sentinel in the `sys_user` lookup. The row still reads apart from a
      // submitter's withdrawal, which records the submitter: this one records
      // nobody and names the dead run and its status below.
      actor_id: null,
      comment: `owning flow run ${runId} is ${runStatus} — request abandoned and record lock released`,
      created_at: now,
    }), { context: SYSTEM_CTX });

    await this.engine.update('sys_approval_request', {
      id: raw.id, status: 'recalled', pending_approvers: null, pending_approver_labels: null, completed_at: now, updated_at: now,
    }, { context: SYSTEM_CTX });
    await this.syncApproverIndex(raw.id, [], org, now);

    const config = parseJson<ApprovalNodeConfig>(
      raw.node_config_json, { approvers: [], behavior: 'first_response' } as any,
    );
    if (config.approvalStatusField) {
      // No human did this — a sweep did. Left user-less on purpose (#3783): a
      // flow that wants to react to a dead-run release declares runAs:'system'.
      // [#24577] It abandons the request, as a recall does: a field whose
      // options do not declare `recalled` goes back to its value at submit.
      await this.mirrorStatusField(
        raw.object_name, raw.record_id, config.approvalStatusField, 'recalled', null, org,
        { payloadJson: raw.payload_json }, { request: raw, step: raw.current_step ?? null },
      );
    }
    // [ADR-0162 Execution item 8] The sweep abandons the approval at its open
    // request: the marks its earlier decisions left are cleared.
    await this.clearEarlierMarks(raw);

    this.logger?.warn?.('[approvals] released a record held by a dead approval run', {
      request: raw.id, run: runId, runStatus, object: raw.object_name, record: raw.record_id,
    });
  }

  /**
   * [#38985, seat ruling 7338562363] An approval step refused to open on a run
   * that had already ended while another branch of it went on (the approval
   * node's `runEndedAs`): put the record where the dead-run sweep puts an
   * approval whose run died ({@link abandonForDeadRun}), without the request
   * that sweep acts on, since the step opened none. Called once, by the node,
   * on that refusal.
   *
   * It reads the approval's latest request on the record that this run or
   * one of its child runs opened, and writes the abandon path's steps against
   * it: the audit `recall` row (nobody did this, so no actor; its step is the
   * request's own node, as the sweep's, and the refused step is named in its
   * comment), the status mirror `recalled` and the earlier marks cleared.
   * ⛔ No request row is written: the latest request's decision stays as its
   * approver recorded it.
   *
   * [#38985 S3, S4] "Opened by the approval" is one keyed read: a request
   * whose `flow_run_id` is the run (the run opened it), or whose
   * `root_run_id` is the run's root, `rootRunId` (any run of the run's tree
   * opened it: the root itself, a `subflow` body or a `map` item, the
   * refusing run's parent and its siblings included). A top-level run is its
   * own root, so a request it opened carries its id in both columns; a child
   * run's request carries the child's id in `flow_run_id` and the top-level
   * run's in `root_run_id` (ADR-0162 Execution item 7, `rootRunOf`). Without
   * `rootRunId` (an engine that hands no root run, or one that could not
   * place the run) the run is taken for its own root.
   *
   * The newest request of the tree is the one judged: a record holds at most
   * one pending request, and none opens while one is pending, so where the
   * tree has a pending request it is the newest, and the answer is `open`.
   *
   * Nothing is written, and the answer says why, where:
   *  - `judged`: the approval is stamped and its object closes on its
   *    approval field ({@link holdsBackDecision}). The decision was held back
   *    and the fan-out judge (the door, else the reconciler) puts the record
   *    back, so writing here would put it back twice;
   *  - `open`: the latest request is still pending or already closed by a
   *    recall or a cancel: the dead-run sweep, or that act, owns it;
   *  - `none`: no run of the run's tree opened a request on the record
   *    (the refused step would have been the approval's first): nothing of
   *    an approval to undo. Outside the read, so also `none`: a request that
   *    records no root run (`root_run_id` empty: opened by an engine that
   *    hands none) and that another run than this one opened; and, where the
   *    run's root is not handed over, a request that another run's root
   *    names.
   */
  async abandonAtRefusedStep(input: {
    runId: string; nodeId: string; object: string; recordId: string; runStatus: string;
    /** The root run of `runId`'s tree (`rootRunOf`). Absent or `null`: `runId` is taken for its own root. */
    rootRunId?: string | null;
  }): Promise<'abandoned' | 'judged' | 'open' | 'none'> {
    const rows = await this.engine.find('sys_approval_request', {
      where: {
        object_name: input.object, record_id: input.recordId,
        $or: [{ flow_run_id: input.runId }, { root_run_id: input.rootRunId || input.runId }],
      },
      orderBy: [{ field: 'created_at', order: 'desc' }], limit: 1, context: SYSTEM_CTX,
    });
    const latest = Array.isArray(rows) ? rows[0] : undefined;
    if (!latest) return 'none';
    if (latest.status !== 'approved' && latest.status !== 'rejected') return 'open';
    const config = parseJson<ApprovalNodeConfig>(
      latest.node_config_json, { approvers: [], behavior: 'first_response' } as any,
    );
    if (config.approvalStatusField && this.holdsBackDecision(latest, config.approvalStatusField)) return 'judged';

    const org = latest.organization_id ?? null;
    const now = this.clock.now().toISOString();
    await this.engine.insert('sys_approval_action', await this.actionRow(latest, {
      id: uid('aact'), request_id: latest.id, organization_id: org,
      // The request's own node, as the sweep's row: `actionRow` labels the step from the request.
      step_name: latest.flow_node_id ?? latest.current_step ?? null, step_index: 0, action: 'recall',
      // ADR-0118 D1: no person did this, as in `abandonForDeadRun`.
      actor_id: null,
      comment: `owning flow run ${input.runId} is ${input.runStatus}: step '${input.nodeId}' opened no request, `
        + 'so the approval was abandoned and the record put back',
      created_at: now,
    }), { context: SYSTEM_CTX });
    if (config.approvalStatusField) {
      // As the sweep: no human did this, and a field whose options do not
      // declare `recalled` goes back to its value at submit (#24577).
      await this.mirrorStatusField(
        latest.object_name, latest.record_id, config.approvalStatusField, 'recalled', null, org,
        { payloadJson: latest.payload_json }, { request: latest, step: latest.current_step ?? null },
      );
    }
    await this.clearEarlierMarks(latest);
    this.logger?.info?.('[approvals] an approval step on an ended run opened no request: the approval was abandoned', {
      request: latest.id, run: input.runId, runStatus: input.runStatus, node: input.nodeId,
      object: latest.object_name, record: latest.record_id,
    });
    return 'abandoned';
  }

  /**
   * [#39032] Close the still-pending request whose run the engine failed or
   * cancelled while its approval step was parked, as the dead-run sweep
   * closes one. Called by the approval node's `onSuspensionReleased`; the
   * body and its answers live in `approval-ended-run-close.ts`.
   */
  closeForEndedRun(input: {
    requestId: string; runId: string; runStatus: EndedRunStatus;
  }): Promise<EndedRunCloseAnswer> {
    return closeRequestForEndedRun({
      readRequest: async (requestId) => {
        const rows = await this.engine.find('sys_approval_request', {
          where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
        });
        return Array.isArray(rows) ? rows[0] : undefined;
      },
      abandonForDeadRun: (raw, runId, runStatus) => this.abandonForDeadRun(raw, runId, runStatus),
    }, input);
  }

  /** Execute the configured escalation action for one overdue request. */
  private async escalateRequest(raw: any, esc: any): Promise<void> {
    const action: string = esc.action ?? 'notify';
    const escalateTo: string | undefined =
      typeof esc.escalateTo === 'string' && esc.escalateTo.trim() ? esc.escalateTo.trim() : undefined;
    const now = this.clock.now().toISOString();
    const pending = pendingSlateOf(raw);
    // [#23978] Every escalation sentence names the record the way every approval notification does.
    const about = { object: String(raw.object_name), recordId: String(raw.record_id) };

    // `escalateTo` is a position machine name or a user id (same contract as
    // the `position` ApproverType, ADR-0090 D3). Position holders win; an
    // empty expansion falls back to the literal, so a config naming a
    // specific user id keeps working unchanged.
    let escalatees: string[] = [];
    let literalTarget = false;
    if (escalateTo) {
      try {
        escalatees = withoutPlatformAdminAddress(await this.expandPositionUsers(escalateTo, raw.organization_id ?? null));
      } catch { escalatees = []; }
      if (!escalatees.length) { escalatees = [escalateTo]; literalTarget = true; }
    }
    // [#25598] …but a literal must still name someone who can take the slot,
    // by the door's own predicate (#25485). One that resolves to no one (an
    // unstaffed position, a mistyped name, a departed user, a `team:` literal)
    // would move the request off its real approvers onto a slate nobody can
    // decide. So the slate stays, its approvers are told the SLA lapsed (the
    // `notify` branch), and the audit row says why. A failed `sys_user` read
    // throws before the audit row, so the next sweep retries the request.
    const unresolved = action === 'reassign' && literalTarget
      ? await this.reassignTargetRefusal(escalateTo!, raw.organization_id ?? null)
      : undefined;
    if (unresolved !== undefined) escalatees = [];
    // [#25573] A step that sets `excludeSubmitter: true` is never escalated
    // onto its submitter: they are left off the new slate (a position they
    // hold with others hands the slot to the others), and a target that is
    // the submitter alone hands it to no one, so the slate stays and is told
    // the SLA lapsed, as for a target that resolves to no one.
    let submitterLeftOff = false;
    if (action === 'reassign' && escalatees.length) {
      const submitterSlots = await this.excludedSubmitterSlots(
        parseJson<{ excludeSubmitter?: unknown } | null>(raw.node_config_json, null), raw.submitter_id,
      );
      const kept = escalatees.filter((slot) => !submitterSlots.includes(slot));
      submitterLeftOff = kept.length !== escalatees.length;
      escalatees = kept;
    }
    // The action this sweep TAKES: a reassign with no one to hand to notifies.
    const taken = action === 'reassign' && !escalatees.length ? 'notify' : action;

    // Audit first — this row IS the idempotency marker (ADR-0042 §1), and the
    // marker is its KIND (`escalate`), not its actor. A machine has no
    // `sys_user` id, so `actor_id` is null (ADR-0118 D1); the configured
    // action is in the comment. The notifications below forward no actor for
    // the same reason, and the auto-decision runs under SYSTEM_CTX, which
    // vouches for nobody, so it records nobody either.
    await this.engine.insert('sys_approval_action', await this.actionRow(raw, {
      id: uid('aact'), request_id: raw.id, organization_id: raw.organization_id ?? null,
      step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'escalate',
      actor_id: null,
      comment: `${action}${escalateTo ? ` → ${escalateTo}` : ''}`
        + (unresolved !== undefined ? ` — not applied: ${unresolved} The pending approvers were kept and notified.` : '')
        + (submitterLeftOff
          ? escalatees.length
            ? " — the request's submitter was left off the new slate: the step sets excludeSubmitter."
            : " — not applied: the target is the request's submitter, whom the step's excludeSubmitter keeps off "
              + 'the slate. The pending approvers were kept and notified.'
          : ''),
      created_at: now,
    }), { context: SYSTEM_CTX });

    if (taken === 'reassign') {
      await this.engine.update('sys_approval_request', {
        id: raw.id, pending_approvers: escalatees.join(','), updated_at: now,
        pending_approver_labels: await this.slateLabels(escalatees),
      }, { context: SYSTEM_CTX });
      await this.syncApproverIndex(raw.id, escalatees, raw.organization_id ?? null, now, platformAdminSlotOpened(raw.node_config_json));
      await this.notify({
        topic: 'approval.escalated',
        organizationId: raw.organization_id,
        audience: escalatees,
        source: { object: 'sys_approval_request', id: raw.id },
        about,
        text: (subject) => approvalNotificationText({
          title: 'approvalEscalatedTitle', body: 'approvalEscalatedBody', params: subject,
        }),
      });
    } else if (action === 'auto_approve' || action === 'auto_reject') {
      // [#24753] The submitter hears this outcome from the submitter notice
      // below (`notifySubmitter`), which names the action taken — not a second
      // time from the decision's `approval.approved` / `approval.rejected`.
      await this.decideAndResume(raw.id, {
        decision: action === 'auto_approve' ? 'approve' : 'reject',
        actorId: SLA_ACTOR_ID,
        comment: 'SLA escalation',
      }, SYSTEM_CTX, 'escalation');
    } else {
      // 'notify' (and a reassign with no one to hand to: no target, or one
      // that resolves to no one)
      await this.notify({
        topic: 'approval.sla_breached',
        organizationId: raw.organization_id,
        audience: [...pending, ...escalatees],
        source: { object: 'sys_approval_request', id: raw.id },
        about,
        text: (subject) => approvalNotificationText({
          title: 'approvalSlaBreachedTitle', body: 'approvalSlaBreachedBody', params: subject,
        }),
      });
    }

    if (esc.notifySubmitter !== false && raw.submitter_id) {
      await this.notify({
        topic: 'approval.sla_breached',
        organizationId: raw.organization_id,
        audience: [String(raw.submitter_id)],
        source: { object: 'sys_approval_request', id: raw.id },
        about,
        text: (subject) => approvalNotificationText({
          title: 'approvalSlaBreachedSubmitterTitle', body: 'approvalSlaBreachedSubmitterBody',
          params: { ...subject, action: taken },
        }),
      });
    }
  }

  // ── Record snapshot ──────────────────────────────────────────

  /**
   * The subject record as `payload_json` stores it: credential-class fields
   * MASKED and `internal: true` fields OMITTED, by the one helper every
   * external write response goes through (`omitInternalFieldsFromWriteResponse`,
   * `@objectstack/core`) — the same answer a read of the row gives.
   *
   * The record arrives from the flow's `$record`, which the record-change
   * trigger builds off the engine's own write result, and that result keeps the
   * stored row whole for privileged in-process callers. The snapshot is the
   * opposite case: it is stored, and served to approvers and submitters below
   * the write boundary (the serve-time redaction in `payload-redaction.ts`
   * narrows by field-level security, and cannot know a value is a stored
   * credential). Defence in depth beside the engine's own event-body projection.
   *
   * Pure: projects a shallow copy, never the caller's record. No schema (an
   * engine double without `getSchema`, an unregistered object) projects
   * nothing — the same posture as the helper itself.
   */
  private snapshotRecord(object: string, record: unknown): unknown {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return record;
    let schema: unknown;
    try {
      schema = this.engine.getSchema?.(object);
    } catch { /* schema unavailable — nothing to project against */ }
    const copy = { ...(record as Record<string, unknown>) };
    omitInternalFieldsFromWriteResponse(schema, copy);
    return copy;
  }

  // ── Display enrichment ───────────────────────────────────────

  /**
   * Resolve the schema-declared display field for an object, when the engine
   * exposes schema metadata (`getSchema`). Falls back to common title-ish
   * field names so plain `ApprovalEngine` fakes still enrich sensibly.
   */
  private resolveDisplayField(object: string): string | undefined {
    try {
      const schema: any = (this.engine as any).getSchema?.(object);
      const fields = schema?.fields ?? {};
      // [ADR-0079] `nameField` is the canonical primary-title pointer;
      // `displayNameField` is the deprecated alias (still honored).
      const declared = schema?.nameField ?? schema?.displayNameField;
      if (declared && declared !== 'id' && fields[declared]) return declared;
      for (const cand of ['name', 'title', 'subject', 'label']) {
        if (fields[cand]) return cand;
      }
    } catch { /* schema unavailable — heuristics below still apply */ }
    return undefined;
  }

  /**
   * The fields {@link pickTitle} names a record by, in order: the declared
   * display field, then the common title-ish names. The one list, read also by
   * the free-text search's title arm ({@link recordsTitledWith}).
   */
  private static titleCandidates(displayField?: string): string[] {
    return displayField
      ? [displayField, 'name', 'title', 'subject', 'label']
      : ['name', 'title', 'subject', 'label'];
  }

  private static pickTitle(rec: any, displayField?: string): string | undefined {
    for (const f of ApprovalService.titleCandidates(displayField)) {
      const v = rec?.[f];
      if (v != null && String(v).trim() && f !== 'id') return String(v);
    }
    return undefined;
  }

  /**
   * Batch-resolve `sys_user` display names for identifiers that may be user
   * ids or emails. Best-effort — failures leave entries unresolved.
   *
   * [#23889] ⚠️ STORED COPIES: this answer is also written into rows, not only
   * served per read — `sys_approval_request.pending_approver_labels` and
   * `sys_approval_action.acted_as_label` (via {@link slotLabels}). A later
   * narrowing of these names by the reader's `sys_user` field-level security,
   * here or in `enrichRows` / `listActions`, does not reach those stored values:
   * they must be narrowed (or rewritten) too.
   */
  private async resolveUserNames(identifiers: Array<string | null | undefined>): Promise<Map<string, string>> {
    return (await this.readUserNames(identifiers)).names;
  }

  /**
   * {@link resolveUserNames}, saying whether a `sys_user` read FAILED — which a
   * per-read enrichment can ignore, and a STORED label cannot: an unresolved
   * name after a failed read is not "this address names no account".
   */
  private async readUserNames(
    identifiers: Array<string | null | undefined>,
  ): Promise<{ names: Map<string, string>; failed: boolean }> {
    const names = new Map<string, string>();
    let failed = false;
    const targets = Array.from(new Set(identifiers.filter(Boolean))) as string[];
    if (!targets.length) return { names, failed };
    try {
      const users = await this.engine.find('sys_user', {
        where: { id: { $in: targets } }, fields: ['id', 'name', 'email'],
        limit: targets.length, context: SYSTEM_CTX,
      });
      for (const u of (users ?? []) as any[]) {
        if (u?.id && (u.name || u.email)) names.set(String(u.id), String(u.name ?? u.email));
      }
    } catch { failed = true; }
    const unresolvedEmails = targets.filter(t => !names.has(t) && t.includes('@'));
    if (unresolvedEmails.length) {
      try {
        const users = await this.engine.find('sys_user', {
          where: { email: { $in: unresolvedEmails } }, fields: ['email', 'name'],
          limit: unresolvedEmails.length, context: SYSTEM_CTX,
        });
        for (const u of (users ?? []) as any[]) {
          if (u?.email && u.name) names.set(String(u.email), String(u.name));
        }
      } catch { failed = true; }
    }
    return { names, failed };
  }

  /**
   * [#23889] The display label of each slot address, in order: the account
   * name {@link resolveUserNames} gives a slot that names a person (a user id,
   * or an email an account carries), else the address as stored — a
   * `position:` / `team:` literal, or an address no account answers to. When
   * the `sys_user` read FAILED, a person slot's label is null (said once at
   * `warn`), never its address: an address is the label of a slot that names
   * no account, and a failed read has not shown that.
   *
   * The same resolver, under the same system read, that the approvals door
   * names `pending_approver_names` and the timeline's hand-off parties with,
   * and the same person/literal split (`type:value` literals are not looked
   * up). So a label written from here tells a reader of the row nothing the
   * approvals door does not already serve that reader for the same request;
   * the generic data door serves the row to the same readers
   * (`request-read-gate.ts`).
   */
  private async slotLabels(slots: readonly string[]): Promise<Array<string | null>> {
    const persons = slots.filter((slot) => !!slot && !slot.includes(':'));
    const { names, failed } = await this.readUserNames(persons);
    if (failed) {
      // A failed read is not an answer: a person slot gets no label (null) rather
      // than its raw address frozen into a stored row, and the boot backfill
      // (`display-label-backfill.ts`) fills it on the next boot.
      this.logger?.warn?.(
        '[approvals] the sys_user names for an approval display label could not be read — the label is left '
        + 'empty and is filled by the display-label backfill on the next boot',
        { slots: persons.length },
      );
    }
    return slots.map((slot) => {
      const name = names.get(slot);
      if (name) return name;
      // The platform administrators' slot names no person, so it reads by what it is.
      if (isPlatformAdminAddress(slot)) return enMessages.approvalPlatformAdminSlotLabel;
      const isPerson = !!slot && !slot.includes(':');
      return failed && isPerson ? null : slot;
    });
  }

  /**
   * [#23889] `sys_approval_request.pending_approver_labels` for a slate: each
   * slot's {@link slotLabels} label in slate order, joined with ", "; null for
   * an empty slate, as the slate itself is cleared, and null when any slot's
   * name could not be read (the boot backfill retries). Written beside
   * `pending_approvers` on every write that sets it, so the two describe the
   * same slate.
   */
  private async slateLabels(slate: readonly string[]): Promise<string | null> {
    if (!slate.length) return null;
    return slateLabelOf(await this.slotLabels(slate));
  }

  /**
   * [#23889] One `sys_approval_action` row for `request`: the caller's columns,
   * plus what an action list shows without a join, copied from the request the
   * action belongs to. Every writer of the decision log builds its row here:
   *
   *  - `step_label` — the request's step label by `requestDisplayLabels`: its
   *    `current_step_label`, else (a row opened before that column) the same
   *    chain the approvals door serves;
   *  - `object_name` + `record_id` — the request's pointer pair;
   *  - `acted_as_label` — `acted_as` labelled by {@link slotLabels}; null when
   *    `acted_as` is, or when the slot's name could not be read.
   *
   * Every value is a column of the request the row's readers already read
   * (the decision log is served only where its request is,
   * `bindRequestChildReadGates`), or a name the approvals door already serves
   * them for it.
   */
  private async actionRow(request: any, action: Record<string, unknown>): Promise<Record<string, unknown>> {
    const actedAs = typeof action.acted_as === 'string' && action.acted_as ? action.acted_as : null;
    const stepLabel = request ? requestDisplayLabels(request).current_step_label ?? null : null;
    return {
      ...action,
      step_label: stepLabel,
      object_name: request?.object_name ?? null,
      record_id: request?.record_id ?? null,
      // Null when the slot's name could not be read: the boot backfill retries.
      acted_as_label: actedAs ? (await this.slotLabels([actedAs]))[0] : null,
    };
  }

  /**
   * Reference-typed fields (key + TARGET OBJECT) of an object's schema.
   *
   * The target is read through `referenceTargetOf` — the spec's single arbiter
   * of "what does this field point at" — and NOT through the materialized
   * `reference` carrier. For `user` the two differ, and the contract is
   * explicit about which one answers: `IMPLICIT_REFERENCE_TARGETS`
   * (`@objectstack/spec/data`) declares the target of a `user` field "a
   * CONSTANT OF THE TYPE, so `reference` on a `user` field materializes that
   * constant; it does not supply it. Metadata authored without it
   * (hand-written JSON, an AI author, a Studio form) is fully specified, not
   * under-specified." Gating on the carrier therefore dropped the spelling the
   * contract calls COMPLETE: a `{ type: 'user' }` field with no `reference`
   * was left out of inbox display enrichment with no refusal and no
   * diagnostic, so the reviewer read a raw user id where every other reference
   * field showed a name (Framework#4443 / cloud#983 is the same defect at the
   * expand gate, fixed there by the same arbiter).
   *
   * The type gate stays the three types this enrichment has always carried.
   * `tree` is a reference type too but is deliberately not added here: it takes
   * an author-chosen target, so admitting it would widen what the inbox
   * resolves rather than repair what it silently dropped.
   *
   * `referenceTargetOf` reads the carrier through `referenceCarrierOf`, so the
   * unreadable-carrier behaviour below is unchanged. That carrier is read
   * through the ONE arbiter instead of a truthiness gate: `String()` on an
   * object-valued `reference` produced the literal target name
   * `'[object Object]'`, and the sole consumer below hands the target straight
   * to `engine.find(<object name>)` — so an unreadable carrier became a query
   * for an object that can never exist, swallowed by that consumer's own
   * `catch`. Absence is the contract's answer (`FieldSchema.reference` is an
   * optional STRING) and is what this yields.
   *
   * The throw is caught PER FIELD, which is the deliberate difference between
   * this reader and the cascade seams in `@objectstack/objectql` that let the
   * arbiter propagate: those assert something positive about the schema on a
   * write path, while this is a best-effort display enrichment whose outer
   * `catch` returns `[]` — letting the throw reach it would drop EVERY
   * reference field of the object over one unreadable carrier. The entry is
   * dropped rather than pushed with the target absent because the consumer
   * uses it as the object name argument and has nothing to do with an entry
   * that carries none. The warning names THIS reader, because the message the
   * arbiter throws names itself.
   */
  private resolveLookupFields(object: string): Array<{ key: string; reference: string }> {
    try {
      const schema: any = (this.engine as any).getSchema?.(object);
      const fields = schema?.fields ?? {};
      const out: Array<{ key: string; reference: string }> = [];
      for (const [key, f] of Object.entries<any>(fields)) {
        if (f?.type !== 'lookup' && f?.type !== 'master_detail' && f?.type !== 'user') continue;
        let reference: string | undefined;
        try {
          reference = referenceTargetOf(f);
        } catch (err: any) {
          this.logger?.warn?.(
            `[approvals] ApprovalService.resolveLookupFields: reference field "${object}.${key}" `
            + `left out of inbox display enrichment: ${err?.message ?? err}`,
          );
          continue;
        }
        if (reference) out.push({ key, reference });
      }
      return out;
    } catch { return []; }
  }

  /**
   * [#22738] May `payload_display` carry a title read from `target`, the object
   * a snapshot's lookup points at? Asked of the spec's one exposure decision
   * (ADR-0049) for `get`, the read `GET /data/{target}/{id}` performs and the
   * operation the data door's `$expand` and the dataset door's labels ask of
   * the same target. It takes no caller: the read runs under a system context.
   * [#23618] What is SERVED from that read is the reader's: the title is picked
   * from the target as served to the reader ({@link titlesAsServed}).
   * [#23637] And only for a target record the reader may read, asked as the
   * reader after this gate ({@link ApprovalService.enrichRows}).
   *
   * A refused target is not read, so its key gets no display value and the
   * snapshot's stored id stands, the answer a deleted target already gets. A
   * declaration that cannot be read withholds too (fail-closed, at `warn`).
   */
  private servesPayloadDisplayTarget(target: string): boolean {
    let enable: EnableLike | null | undefined;
    try {
      enable = (this.engine as any).getSchema?.(target)?.enable;
    } catch (err: any) {
      this.logger?.warn?.(
        `[approvals] ApprovalService.enrichRows: the API exposure declaration of "${target}" could not be read, `
        + `so its titles are not resolved and the stored ids stand (fail-closed): ${err?.message ?? err}`,
      );
      return false;
    }
    return canServeApiOperation(enable, 'get');
  }

  /**
   * [#23637] The lookup-target objects of `objects` the reader may read at all,
   * by the security service's object-level read admission, asked once per
   * object before any of them is read as the reader
   * ({@link ApprovalService.enrichRows}).
   *
   * A refused object is not read as the reader: its keys get no display value,
   * exactly as its refused caller-scoped read would answer, and it logs no
   * denial for a read the reader never asked for. ⛔ It is asked with the
   * reader's own envelope (minus the operation-private keys, as
   * `resolveReadableParentIds` sends it): no second derivation of authority,
   * and no muting of the middleware's log.
   *
   * It only ever NARROWS what is read: an admitted object is still read as the
   * reader, and that read still decides sharing, row-level rules and every gate
   * after the object-level arms. Fails CLOSED: an admission that throws (said
   * at `warn`, a fault rather than a denial), or answers anything but `true`,
   * refuses that object. With no security service composed, or one without the
   * optional `canReadObject`, every object is left to the caller-scoped read,
   * which still decides, so the absence can never widen the answer.
   */
  private async admittedTargetObjects(objects: readonly string[], context: ExecutionContext): Promise<string[]> {
    let admission: ObjectReadAdmission | null | undefined;
    try {
      admission = this.objectReadAdmission?.();
    } catch {
      admission = undefined;
    }
    const canReadObject = admission?.canReadObject;
    if (typeof canReadObject !== 'function') return [...objects];
    const envelope = withoutOperationPrivateKeys((context ?? {}) as Record<string, unknown>);
    const admitted: string[] = [];
    for (const object of objects) {
      try {
        // `=== true`: an answer that is not a plain yes refuses (fail closed).
        if ((await canReadObject.call(admission, object, { ...envelope } as SecurityContext)) === true) {
          admitted.push(object);
        }
      } catch (err: any) {
        this.logger?.warn?.(
          `[approvals] ApprovalService.enrichRows: the object-level read admission for "${object}" failed, `
          + `so its titles are not resolved and the stored ids stand (fail-closed): ${err?.message ?? err}`,
        );
      }
    }
    return admitted;
  }

  /**
   * Field key → display label for an object's schema. Lets the inbox summary
   * show a human field name ("考核状态") instead of a title-cased machine key
   * ("Assessment Status"). For a single-locale project the schema label already
   * IS the localized string; symmetric with `resolveDisplayField`/lookup
   * resolution that power `payload_display`.
   */
  private resolveFieldLabels(object: string): Record<string, string> {
    try {
      const schema: any = (this.engine as any).getSchema?.(object);
      const fields = schema?.fields ?? {};
      const out: Record<string, string> = {};
      for (const [key, f] of Object.entries<any>(fields)) {
        if (f?.label) out[key] = String(f.label);
      }
      return out;
    } catch { return {}; }
  }

  /**
   * The subject records' titles and their objects' labels, keyed
   * `"<object> <id>"` and by object name: the LIVE half of how the approvals
   * list names a request's record ({@link ApprovalService.enrichRows} sets
   * `record_title` and `object_label` from it, then falls back to the reader's
   * redacted payload snapshot for a title this read did not find).
   *
   * Batched: one read per object. Best-effort — an unregistered object or a
   * failed read leaves its entries unset.
   *
   * [#23594] Narrowed by the READER, with the answer that narrows the payload
   * snapshot (`served`, {@link ApprovalService.servedSubjectFields}). The record
   * is read under the system context — the approver routinely has no read on
   * the subject object at all (#7497 ruling C: record access stays with object
   * permissions, sharing and row-level rules) — so the read itself narrows
   * nothing. The title is therefore picked from the record AS SERVED to this
   * reader: `redactSnapshot` keeps exactly the fields the snapshot keeps, the
   * snapshot fallback already picks from the redacted snapshot, and a display
   * field the reader may not read, or is served masked, gives no title — the
   * shape the redaction gives that field in the payload. A field the reader
   * may be served still names the record. This narrows only; nothing here
   * grants a reader anything.
   *
   * [#26181] A notification body names the record by the same rule, asked as
   * each recipient ({@link ApprovalService.subjectNamesFor}).
   */
  private async resolveSubjectDisplays(
    byObject: ReadonlyMap<string, ReadonlySet<string>>,
    served: ReadonlyMap<string, string[] | undefined>,
  ): Promise<{ titles: Map<string, string>; objectLabels: Map<string, string> }> {
    const titles = new Map<string, string>();
    const objectLabels = new Map<string, string>();
    for (const [object, idSet] of byObject) {
      const label = this.objectLabelOf(object);
      if (label) objectLabels.set(object, label);
      try {
        await this.titlesAsServed(object, idSet, served.get(object), titles);
      } catch { /* object may be unregistered — the caller's fallback applies */ }
    }
    return { titles, objectLabels };
  }

  /**
   * [#23594 / #23618] Title the `ids` of `object` into `into` (keyed
   * `"<object> <id>"`), each picked from the record AS SERVED to the reader:
   * `readable` is the reader's served fields for `object`
   * ({@link ApprovalService.servedFields}), and `redactSnapshot` keeps exactly
   * the fields the payload snapshot keeps, so a display field the reader may
   * not read, or is served masked, gives no title, while a field the reader may
   * be served still names the record. `undefined` is the seam's pass-through.
   *
   * The ONE spelling of how an approval read titles a record, shared by the
   * subject's `record_title` ({@link ApprovalService.resolveSubjectDisplays})
   * and the lookup targets' `payload_display` ({@link ApprovalService.enrichRows}).
   * The records are read under the system context, so the read narrows nothing
   * (#7497 ruling C: record access stays with object permissions, sharing and
   * row-level rules); only what is served from it is narrowed. Which `ids` are
   * read is the caller's: the subject's are every request's record, the
   * targets' only those the reader may read ([#23637], {@link enrichRows}).
   * Throws what the read throws; each caller keeps its own best-effort catch.
   */
  private async titlesAsServed(
    object: string,
    ids: Iterable<string>,
    readable: string[] | undefined,
    into: Map<string, string>,
  ): Promise<void> {
    const list = Array.from(ids);
    const displayField = this.resolveDisplayField(object);
    const recs = await this.engine.find(object, {
      where: { id: { $in: list } }, limit: list.length, context: SYSTEM_CTX,
    });
    for (const rec of (recs ?? []) as any[]) {
      const title = ApprovalService.titleAsServed(rec, displayField, readable);
      if (rec?.id && title) into.set(`${object} ${rec.id}`, title);
    }
  }

  /**
   * The title of `rec` as served to a reader whose served fields are
   * `readable` (`undefined`: the seam's pass-through): picked from the record
   * after `redactSnapshot` keeps only those fields. Shared by
   * {@link titlesAsServed} and a notification's per-recipient name
   * ({@link subjectNamesFor}).
   */
  private static titleAsServed(rec: any, displayField: string | undefined, readable: string[] | undefined): string | undefined {
    const asServed = readable === undefined ? rec : redactSnapshot(rec, readable).payload;
    return ApprovalService.pickTitle(asServed, displayField);
  }

  /**
   * An object's schema label, or `undefined` — the one spelling of "the
   * object's label" the inbox row ({@link ApprovalService.resolveSubjectDisplays})
   * and every notification body (`notify()`) share. A schema that cannot be read has no label (the label is optional).
   */
  private objectLabelOf(object: string): string | undefined {
    try {
      const schema: any = (this.engine as any).getSchema?.(object);
      return schema?.label ? String(schema.label) : undefined;
    } catch { return undefined; }
  }

  /**
   * [#26181 ruling A′] The name each of `recipients` reads for the record
   * `about` names in a notification body, the `{{record}}` beside the object's
   * label: its display title (ADR-0079 `nameField`,
   * {@link resolveDisplayField}) as THAT recipient may read it, else the
   * record id. Each notification is delivered to one named recipient — the
   * bell row and the e-mail alike — so, unlike the token-bearing action-link
   * pages (`action-link-pages.ts`), it has a reader to narrow for.
   *
   * The inbox's own rule, asked as the recipient rather than the reading
   * caller ({@link resolveSubjectDisplays}): the record is read under the
   * system context (#7497 ruling C), and the title is picked from it AS SERVED
   * to the recipient ({@link titleAsServed} over their {@link servedFields}
   * answer), so a title field the recipient may not read, or is served
   * masked, gives the id. So does a record with no title, one that cannot be
   * read, and a recipient whose envelope cannot be resolved (at `warn`): every
   * failure falls back to the id, never to a title.
   *
   * Cost: one record read per notice, and one envelope resolution
   * ({@link recipientContext}) plus one field-visibility ask per recipient —
   * only when a field-visibility source is composed and the record has a title
   * at all. A notice reaches one recipient at most call sites, and a slate at
   * the others; the envelope is the one the administrators' slate already
   * resolves per member ({@link organizationAdministrators}).
   */
  private async subjectNamesFor(
    about: { readonly object: string; readonly recordId: string },
    recipients: readonly string[],
    organizationId: string | undefined,
  ): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const displayField = this.resolveDisplayField(about.object);
    let record: any;
    try {
      const rows = await this.engine.find(about.object, {
        where: { id: about.recordId }, limit: 1, context: SYSTEM_CTX,
      });
      record = Array.isArray(rows) ? rows[0] : undefined;
    } catch (err: any) {
      this.logger?.warn?.('[approvals] the record a notification names could not be read — it is named by its id', {
        object: about.object, error: err?.message ?? String(err),
      });
      return names;
    }
    if (!record || !ApprovalService.titleAsServed(record, displayField, undefined)) return names;
    // No field-visibility source: the seam's pass-through (`servedFields`
    // answers `undefined` for every caller), so every recipient reads the title
    // the inbox serves them, and no envelope needs resolving to say so.
    const authority = this.fieldVisibility;
    const narrows = !!authority && typeof authority.getReadableFields === 'function';
    for (const recipient of recipients) {
      try {
        const context = narrows ? await this.recipientContext(recipient, organizationId) : undefined;
        if (narrows && !context) continue;
        const readable = context ? (await this.servedFields([about.object], context)).get(about.object) : undefined;
        const title = ApprovalService.titleAsServed(record, displayField, readable);
        if (title) names.set(recipient, title);
      } catch (err: any) {
        this.logger?.warn?.('[approvals] what a notification recipient may read could not be resolved — the record is named by its id', {
          object: about.object, recipient, error: err?.message ?? String(err),
        });
      }
    }
    return names;
  }

  /**
   * [#26181] The envelope `recipient` reads with in the request's
   * organization, built as the `@mention` recipient gate (`plugin-audit`)
   * builds a mentioned user's: their own grants by the resolver every request
   * envelope comes from (`resolveUserAuthzGrants`), with the organization kept
   * only while `vetOrganizationClaim` — the session arm of
   * `resolveAuthzContext` — backs it, under every posture since ADR-0093 D8.1
   * was amended (the posture argument is no longer read). An e-mail
   * address names the account that carries it; one that no account carries
   * has no envelope (`undefined`).
   */
  private async recipientContext(
    recipient: string,
    organizationId: string | undefined,
  ): Promise<ExecutionContext | undefined> {
    let userId = recipient;
    if (recipient.includes('@')) {
      const rows = await this.engine.find('sys_user', {
        where: { email: recipient }, fields: ['id'], limit: 1, context: SYSTEM_CTX,
      });
      const id = Array.isArray(rows) ? (rows[0] as any)?.id : undefined;
      if (id == null || String(id) === '') return undefined;
      userId = String(id);
    }
    let grants = await resolveUserAuthzGrants(this.engine, userId, organizationId ? { tenantId: organizationId } : {});
    const tenantId = vetOrganizationClaim(
      organizationId, grants.accessible_org_ids, this.tenancyPosture?.() as TenancyPosture | undefined,
    );
    if (organizationId && !tenantId) grants = await resolveUserAuthzGrants(this.engine, userId, {});
    return { ...grants, userId, ...(tenantId ? { tenantId } : {}) } as unknown as ExecutionContext;
  }

  /**
   * Attach inbox display fields to rows so clients never render a raw
   * identifier: `record_title`, `submitter_name`, `object_label`,
   * `pending_approver_names` (user-id approvers, and the platform
   * administrators' slot by its label), `payload_display`
   * (lookup foreign keys in the snapshot → referenced record titles), and
   * `payload_labels` (snapshot field keys → the target object's field labels).
   * Batched: one query per distinct object (target + referenced) plus one
   * `sys_user` lookup. Best-effort — a deleted record falls back to the
   * payload snapshot, and any failure leaves the field unset rather than
   * failing the list. [#22738] A referenced object whose declared exposure
   * does not serve `get` is not read ({@link servesPayloadDisplayTarget}).
   * [#23594] `record_title` is narrowed by the reader's `served` fields, the
   * answer the payload was redacted by ({@link resolveSubjectDisplays}).
   * [#23618] So is every `payload_display` title, by the reader's served fields
   * on the TARGET object: the lookup keys come from the already-redacted
   * snapshot, and the record a readable key points at is titled from the target
   * as served to `context`'s caller ({@link titlesAsServed}). A target display
   * field the reader may not be served gives that key no display value, so the
   * snapshot's stored id stands — the answer a deleted or exposure-refused
   * target gets. The targets' answers are asked through
   * {@link servedFields} into `served`, once per object per read, so a target
   * that is also a subject object reuses the subject's answer.
   * [#23637] And only a target RECORD the reader may read is titled at all:
   * the readable ids come from `resolveReadableParentIds` (`@objectstack/core`),
   * the one caller-scoped "which of these records may this caller read" answer
   * the parent-derived read gates ask, so the target object's object-level
   * read, sharing and row-level rules decide, as they do for the data door's
   * `$expand`. One ask per target object per read, of the objects the
   * security service's object-level read admission admits
   * ({@link ApprovalService.admittedTargetObjects}), so an object the reader may
   * not read at all is not read as the reader. An unreadable target gets
   * no display value and its stored id stands, as a deleted one does. The
   * SUBJECT is not asked: its title and snapshot are served whatever the
   * reader's access to the subject record (#7497 ruling C, #10749).
   */
  private async enrichRows(
    rows: ApprovalRequestRow[],
    served: Map<string, string[] | undefined>,
    context: ExecutionContext,
  ): Promise<void> {
    if (!rows.length) return;

    // Record titles + object labels, batched per object.
    const byObject = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!r.object_name || !r.record_id) continue;
      let set = byObject.get(r.object_name);
      if (!set) { set = new Set(); byObject.set(r.object_name, set); }
      set.add(r.record_id);
    }
    const { titles, objectLabels } = await this.resolveSubjectDisplays(byObject, served);

    // Lookup foreign keys inside payload snapshots → referenced record titles.
    const lookupFieldsByObject = new Map<string, Array<{ key: string; reference: string }>>();
    // Field key → label per object, for the snapshot summary's field names.
    const fieldLabelsByObject = new Map<string, Record<string, string>>();
    for (const object of byObject.keys()) {
      const lookups = this.resolveLookupFields(object);
      if (lookups.length) lookupFieldsByObject.set(object, lookups);
      const labels = this.resolveFieldLabels(object);
      if (Object.keys(labels).length) fieldLabelsByObject.set(object, labels);
    }
    const refIds = new Map<string, Set<string>>();
    for (const r of rows) {
      const lookups = lookupFieldsByObject.get(r.object_name);
      const payload: any = r.payload;
      if (!lookups || !payload || typeof payload !== 'object') continue;
      for (const { key, reference } of lookups) {
        const v = payload[key];
        if (v == null || typeof v === 'object' || !String(v).trim()) continue;
        let set = refIds.get(reference);
        if (!set) { set = new Set(); refIds.set(reference, set); }
        set.add(String(v));
      }
    }
    const refTitles = new Map<string, string>();
    const exposed = Array.from(refIds.keys()).filter((object) => this.servesPayloadDisplayTarget(object));
    // [#23637] Only the target RECORDS the reader may read are titled: the
    // platform's one caller-scoped row-access answer, one ask per target object
    // per read, of the objects the reader may read at all. An object the reader
    // may not read, a row its sharing or row-level rules hide, and a deleted
    // record all come back absent, so that key gets no display value and the
    // snapshot's stored id stands.
    const admitted = await this.admittedTargetObjects(exposed, context);
    const readableIds = await resolveReadableParentIds(
      this.engine,
      context,
      new Map(admitted.map((object) => [object, refIds.get(object)!])),
    );
    const targets = admitted.filter((object) => (readableIds.get(object)?.size ?? 0) > 0);
    await this.servedFields(targets, context, served);
    for (const object of targets) {
      try {
        await this.titlesAsServed(object, readableIds.get(object)!, served.get(object), refTitles);
      } catch { /* referenced object unreadable — leave unresolved */ }
    }

    // Display names for submitters AND user-id approvers in one lookup.
    // `position:<p>` (and other `type:value` literals) are already readable.
    const userIdentifiers: Array<string | null | undefined> = [];
    for (const r of rows) {
      userIdentifiers.push(r.submitter_id);
      for (const a of r.pending_approvers ?? []) {
        if (a && !a.includes(':')) userIdentifiers.push(a);
      }
    }
    const names = await this.resolveUserNames(userIdentifiers);
    // The platform administrators' slot, labelled in the reader's language.
    const platformSlotLabel = this.readerLabels(context)
      ?.sentence(approvalMessageKey('approvalPlatformAdminSlotLabel'), {}) ?? enMessages.approvalPlatformAdminSlotLabel;

    for (const r of rows as any[]) {
      const title = titles.get(`${r.object_name} ${r.record_id}`)
        ?? ApprovalService.pickTitle(r.payload, undefined);
      if (title) r.record_title = title;
      const name = r.submitter_id ? names.get(String(r.submitter_id)) : undefined;
      if (name) r.submitter_name = name;
      const label = objectLabels.get(r.object_name);
      if (label) r.object_label = label;

      const approverNames: Record<string, string> = {};
      for (const a of r.pending_approvers ?? []) {
        const n = names.get(String(a));
        if (n) approverNames[a] = n;
        else if (isPlatformAdminAddress(String(a))) approverNames[a] = platformSlotLabel;
      }
      if (Object.keys(approverNames).length) r.pending_approver_names = approverNames;

      const lookups = lookupFieldsByObject.get(r.object_name);
      if (lookups && r.payload && typeof r.payload === 'object') {
        const display: Record<string, string> = {};
        for (const { key, reference } of lookups) {
          const v = (r.payload as any)[key];
          if (v == null) continue;
          const t = refTitles.get(`${reference} ${String(v)}`);
          if (t) display[key] = t;
        }
        if (Object.keys(display).length) r.payload_display = display;
      }

      // Field labels for the snapshot keys the summary renders (only keys
      // actually present in the payload — a deleted field's label is noise).
      const fieldLabels = fieldLabelsByObject.get(r.object_name);
      if (fieldLabels && r.payload && typeof r.payload === 'object') {
        const labels: Record<string, string> = {};
        for (const key of Object.keys(r.payload as Record<string, unknown>)) {
          const l = fieldLabels[key];
          if (l) labels[key] = l;
        }
        if (Object.keys(labels).length) r.payload_labels = labels;
      }
    }
  }

  // ── Pending-approver index (issue #1745) ─────────────────────

  /**
   * Mirror one request's `pending_approvers` CSV into the normalized
   * `sys_approval_approver` index. Called by every write path that changes
   * the approver set; an empty `approvers` clears the request's rows (the
   * request left `pending`). Diff-based so reassign/unanimous churn doesn't
   * rewrite untouched rows.
   *
   * [#34218] `platformSlotOpened` is the request's record that a
   * `platform_admin` step opened the platform administrators' slot
   * ({@link platformAdminSlotOpened}); without it the slot is not indexed, as
   * no door reads it ({@link pendingSlateOf}).
   */
  private async syncApproverIndex(
    requestId: string,
    approvers: string[],
    org: string | null,
    now: string,
    platformSlotOpened = false,
  ): Promise<void> {
    const indexed = platformSlotOpened ? approvers : withoutPlatformAdminAddress(approvers);
    const desired = new Set(indexed.map(a => String(a).trim()).filter(Boolean));
    const existing = await this.engine.find('sys_approval_approver', {
      where: { request_id: requestId }, limit: 500, context: SYSTEM_CTX,
    });
    const rows: any[] = Array.isArray(existing) ? existing : [];
    for (const row of rows) {
      if (desired.has(String(row.approver))) desired.delete(String(row.approver));
      else await this.engine.delete('sys_approval_approver', { where: { id: row.id }, context: SYSTEM_CTX });
    }
    for (const approver of desired) {
      await this.engine.insert('sys_approval_approver', {
        id: uid('aapr'), request_id: requestId, approver,
        organization_id: org, created_at: now,
      }, { context: SYSTEM_CTX });
    }
  }

  /**
   * Rebuild the whole `sys_approval_approver` index from the CSV source of
   * truth. Idempotent; run at plugin start so rows written before the index
   * existed (or drifted past a crashed sync) become queryable. Cost tracks
   * the number of *pending* requests, not the request history.
   */
  async rebuildApproverIndex(): Promise<{ requests: number; inserted: number; deleted: number }> {
    // Both walks seek by `id` rather than counting from the start (#4363).
    // The desired-state walk fed the deletion pass below, so a row it skipped
    // was not a slow page — it was an approver silently dropped from someone's
    // queue. An offset walk over `status = 'pending'` has no such guarantee:
    // it slices an arrangement nothing holds steady, and this method is itself
    // a writer against the same tables.
    const desired = new Map<string, { approvers: Set<string>; org: string | null }>();
    const PAGE = 500;
    const requests = keysetWalk<Record<string, any>>(
      (q) => this.engine.find('sys_approval_request', {
        ...q,
        // [#34218] The snapshot too: the slate is read as every door reads it.
        fields: ['id', 'pending_approvers', 'organization_id', 'node_config_json'],
        context: SYSTEM_CTX,
      }),
      { where: { status: 'pending' }, pageSize: PAGE },
    );
    for await (const rows of requests.pages()) {
      for (const r of rows) {
        desired.set(String(r.id), {
          approvers: new Set(pendingSlateOf(r)),
          org: r.organization_id ?? null,
        });
      }
    }

    // Current state: read the whole index first, THEN mutate. The seek makes
    // that separation a belt rather than the only brace — `created_at` is not
    // unique, so the previous ORDER BY could not make these pages a partition
    // even before the deletes below shifted the rows underneath them.
    const indexRows: any[] = [];
    const index = keysetWalk<Record<string, any>>(
      (q) => this.engine.find('sys_approval_approver', { ...q, context: SYSTEM_CTX }),
      { pageSize: PAGE },
    );
    for await (const rows of index.pages()) indexRows.push(...rows);
    let inserted = 0; let deleted = 0;
    const seen = new Map<string, Set<string>>();
    for (const row of indexRows) {
      const reqId = String(row.request_id);
      const want = desired.get(reqId);
      const have = seen.get(reqId) ?? seen.set(reqId, new Set()).get(reqId)!;
      // Orphan (request no longer pending), stale entry, or duplicate → drop.
      if (!want || !want.approvers.has(String(row.approver)) || have.has(String(row.approver))) {
        await this.engine.delete('sys_approval_approver', { where: { id: row.id }, context: SYSTEM_CTX });
        deleted++;
        continue;
      }
      have.add(String(row.approver));
    }

    const now = this.clock.now().toISOString();
    for (const [reqId, want] of desired) {
      const have = seen.get(reqId);
      for (const approver of want.approvers) {
        if (have?.has(approver)) continue;
        await this.engine.insert('sys_approval_approver', {
          id: uid('aapr'), request_id: reqId, approver,
          organization_id: want.org, created_at: now,
        }, { context: SYSTEM_CTX });
        inserted++;
      }
    }
    return { requests: desired.size, inserted, deleted };
  }

  // ── Read API ─────────────────────────────────────────────────

  /**
   * [#11040] May the free-text pushdown carry an arm on the SNAPSHOT column,
   * for THIS caller over THIS query's scope?
   *
   * `payload_json` is the one searched column whose contents the serve path
   * masks per reader (`redactPayloads`, #10749). A predicate over it is
   * evaluated by the driver against the column AT REST — unmasked, before
   * anything is served — so for a caller whose view of the snapshot is masked,
   * row membership answers questions about contents that caller may not read.
   * The other four arms are columns of `sys_approval_request` itself, which
   * every caller who can see the row reads whole; they are untouched. The
   * served-text arms (`servedTextArms`) are decided per object by the same
   * seam, so a record's title is searched only where it is served.
   *
   * ## The invariant this method exists to hold
   *
   * "This caller's view is masked" is read from **the same authority and the
   * same per-caller call as the serve path** — `resolveReadableSnapshotFields`,
   * asked as the CALLER (never `SYSTEM_CTX`). A second, independently derived
   * notion of "redacted" — comparing the readable set against the object's
   * schema, say — would be a fresh source of drift, and drift between the
   * serve rule and the filter rule IS the defect this closes, reconstituted one
   * layer down. So the only "not masked" answer accepted here is the one serve
   * itself acts on: `undefined`, the seam's documented do-not-narrow branch.
   * When the seam holds a concrete list the mask is IN FORCE, whether or not it
   * happens to remove a key from any particular row — a row-dependent question
   * no predicate can answer before rows exist.
   *
   * ## The two predicate-time cases
   *
   * Redaction is decided per ROW (each row names its own subject object, hence
   * its own readable set), but a filter is built before any row exists:
   *
   *  - **authority absent** — `resolveReadableSnapshotFields` answers
   *    `undefined` for EVERY object, so serve hands over every snapshot whole.
   *    Keeping the arm leaks nothing serve does not already hand over, and this
   *    is the shape every deployment that has not wired the security plugin
   *    gets: search is byte-for-byte unchanged. Checked first, and that order
   *    is load-bearing — see the object-scope note below.
   *  - **authority wired** — the readable set is per object, so the arm is
   *    admissible only for a scope of exactly one KNOWN object. With
   *    `filter.object` present that object is known at predicate time and the
   *    seam is asked about it directly. Absent, the query spans every object
   *    and there is nothing sound to ask, so the arm is dropped.
   *
   * Dropping an arm is strictly NARROWING: it never refuses a query and never
   * widens what comes back, so the fail-closed direction is cheap here and is
   * taken rather than reaching for a per-object predicate machine to avoid it.
   * Refusing the query outright would be the louder behaviour change, and is
   * deliberately not what this does.
   */
  private async freeTextMayMatchSnapshot(
    objectInScope: string | undefined,
    context: ExecutionContext,
  ): Promise<boolean> {
    // Authority absent ⇒ serve narrows NOTHING, for every object. Must be
    // tested before the object-scope test below: `resolveReadableSnapshotFields`
    // also answers `undefined` for a BLANK object name, and reading that as
    // "not masked" would hand the unfiltered query an arm on exactly the
    // grounds that make it unanswerable.
    const authority = this.fieldVisibility;
    if (!authority || typeof authority.getReadableFields !== 'function') return true;
    // Authority wired: the scope must be one known object, or nothing is sound.
    const object = String(objectInScope ?? '').trim();
    if (!object) return false;
    // ⛔ Asked as the CALLER — the same question, of the same seam, that
    // `redactPayloads` asks for this object on the way out.
    const readable = await resolveReadableSnapshotFields(
      authority, object, context, this.logger,
    );
    return readable === undefined;
  }

  /** Filter type accepted by {@link listRequests} / {@link countRequests}. */
  private async buildRequestWhere(
    filter: {
      object?: string;
      recordId?: string;
      status?: ApprovalStatus | ApprovalStatus[];
      submitterId?: string;
      q?: string;
    } | undefined,
    context: ExecutionContext,
  ): Promise<{ where: any; tenantOrg: string | null }> {
    const f: any = {};
    if (filter?.object) f.object_name = filter.object;
    if (filter?.recordId) f.record_id = filter.recordId;
    if (filter?.submitterId) f.submitter_id = filter.submitterId;
    // Tenant isolation: when a caller context carries a tenant identifier
    // (organizationId / tenantId), scope the query to that tenant. SYSTEM
    // callers (no tenant) see all rows. This prevents the bespoke endpoint
    // from leaking other-tenant rows since we deliberately query with
    // SYSTEM_CTX to bypass RLS on the engine (the approver-visibility rule
    // spans three identity forms, which RLS can't model cleanly).
    // `organizationId` is not on the envelope — see isOverrideActor().
    const tenantOrg = (context as any)?.organizationId ?? context?.tenantId ?? null;
    if (tenantOrg) f.organization_id = tenantOrg;
    // Status pushes down whole: `$in` for arrays (all bundled drivers
    // support it), equality for a single value. Set before the free-text arms
    // below, whose scope read is this same filter.
    if (Array.isArray(filter?.status)) {
      const statuses = (filter!.status as ApprovalStatus[]).filter(Boolean);
      if (statuses.length === 1) f.status = statuses[0];
      else if (statuses.length > 1) f.status = { $in: statuses };
    } else if (filter?.status) {
      f.status = filter.status;
    }
    // Free-text search, pushed down. `$contains` is the driver's escaped-LIKE
    // operator. These four are columns of `sys_approval_request` itself, read
    // whole by anyone who can see the row, and are always present — the `$or`
    // is never empty (an empty `$or: []` reads as match-none on some drivers
    // and match-all on others, so it would be a silent second defect).
    const q = filter?.q?.trim();
    if (q) {
      const arms: any[] = [
        { process_name: { $contains: q } },
        { object_name: { $contains: q } },
        { record_id: { $contains: q } },
        { submitter_id: { $contains: q } },
      ];
      // [#11040] The fifth arm — `payload_json`, the record snapshot — is
      // conditional: it is a predicate over contents the serve path masks per
      // reader. See `freeTextMayMatchSnapshot` for the rule and the invariant
      // that binds it to the serve seam.
      if (await this.freeTextMayMatchSnapshot(filter?.object, context)) {
        arms.push({ payload_json: { $contains: q } });
      }
      // The text the row SHOWS this caller — title, process label, object
      // label, requester name — each resolved to the machine values it names
      // first, as this caller is served it. See `servedTextArms`.
      arms.push(...await this.servedTextArms(q, { ...f }, context));
      f.$or = arms;
    }
    return { where: f, tenantOrg };
  }

  /**
   * Window of the free-text scope read ({@link servedTextArms}), newest first.
   * A scope past it searches its newest requests' labels only, said at `warn`.
   */
  private static readonly SERVED_TEXT_SCOPE_CAP = 5_000;

  /**
   * The free-text arms over what an inbox row SHOWS the caller: the record's
   * title, the process label, the object label and the requester's name. None
   * of them is a column the predicate can test as served — each is resolved
   * when the row is served ({@link enrichRows}, `localizeRequestLabels`) — so
   * each is resolved here FIRST, as THIS caller is served it, to the machine
   * values that name it, and the arm is an `$in` over those values:
   *
   *  - **process label** — the reader's-locale translation where
   *    `readerLabels` picks one for the flow (`process_name $in` the flows
   *    whose picked label holds the term), else the stored `process_label`
   *    column, which is what such a row serves (`process_label $contains`,
   *    narrowed to the flows nothing is picked for, so a reader served a
   *    translation is never found by the stored text they are not shown);
   *  - **object label** — `readerLabels`' pick, else the schema label: the pair
   *    the row's `object_label` is set from;
   *  - **requester name** — {@link resolveUserNames}, the row's
   *    `submitter_name` resolver, over the scope's submitters;
   *  - **record title** — {@link recordsTitledWith}, per subject object.
   *
   * ## The invariant
   *
   * A request is never found by text the same caller is not served for it.
   * Every label is computed by the function the serve path computes it with,
   * for the same caller; the title is narrowed by
   * `resolveReadableSnapshotFields`, asked as the CALLER, the answer
   * {@link redactPayloads} and the served `record_title` read. A label this
   * cannot resolve for the caller adds no arm: narrowing, never widening.
   *
   * ## The scope read
   *
   * Which flows, objects, records and submitters there are to resolve comes
   * from one read of the requests under the query's own non-text filter
   * (`scope`: tenant, object, record, submitter, status), under the system
   * context like the list read itself; the participant narrowing is applied
   * to the whole predicate afterwards, as before. It returns machine values
   * only and is never served. Past {@link SERVED_TEXT_SCOPE_CAP} it keeps the
   * newest requests and says so at `warn`; a failed read adds no arm.
   *
   * Every arm carries a non-empty value set, so no arm is an empty `$in`.
   */
  private async servedTextArms(
    q: string,
    scope: Record<string, unknown>,
    context: ExecutionContext,
  ): Promise<any[]> {
    let rows: any[];
    try {
      const found = await this.engine.find('sys_approval_request', {
        where: scope,
        fields: ['object_name', 'process_name', 'record_id', 'submitter_id'],
        orderBy: [{ field: 'created_at', order: 'desc' }],
        limit: ApprovalService.SERVED_TEXT_SCOPE_CAP,
        context: SYSTEM_CTX,
      });
      rows = Array.isArray(found) ? found : [];
    } catch (err: any) {
      this.logger?.warn?.('[approvals] free-text search could not read its scope — matching machine columns only', {
        error: err?.message ?? String(err),
      });
      return [];
    }
    if (rows.length >= ApprovalService.SERVED_TEXT_SCOPE_CAP) {
      this.logger?.warn?.('[approvals] free-text search scope hit its window — labels of older requests are not searched', {
        cap: ApprovalService.SERVED_TEXT_SCOPE_CAP,
      });
    }
    const processes = new Set<string>();
    const records = new Map<string, Set<string>>();
    const submitters = new Set<string>();
    for (const r of rows) {
      if (r?.process_name) processes.add(String(r.process_name));
      if (r?.submitter_id) submitters.add(String(r.submitter_id));
      if (r?.object_name && r?.record_id) {
        const object = String(r.object_name);
        let set = records.get(object);
        if (!set) { set = new Set(); records.set(object, set); }
        set.add(String(r.record_id));
      }
    }
    const oneOf = (values: string[]) => (values.length === 1 ? values[0] : { $in: values });
    const arms: any[] = [];
    const labels = this.readerLabels(context);

    // Process label: the picked translation, else the stored column.
    const pickedMatch: string[] = [];
    const unpicked: string[] = [];
    for (const process of processes) {
      const flow = flowNameOfProcess(process);
      const picked = flow && labels ? labels.flowLabel(flow) : undefined;
      if (picked === undefined) unpicked.push(process);
      else if (picked.includes(q)) pickedMatch.push(process);
    }
    if (pickedMatch.length) arms.push({ process_name: oneOf(pickedMatch) });
    if (unpicked.length) arms.push({ process_label: { $contains: q }, process_name: oneOf(unpicked) });

    // Object label: the picked translation, else the schema label.
    const objects = Array.from(records.keys()).filter((object) =>
      (labels?.objectLabel(object) ?? this.objectLabelOf(object))?.includes(q));
    if (objects.length) arms.push({ object_name: oneOf(objects) });

    // Requester name: the resolver `submitter_name` is served from.
    if (submitters.size) {
      const names = await this.resolveUserNames(Array.from(submitters));
      const named = Array.from(submitters).filter((s) => names.get(s)?.includes(q));
      if (named.length) arms.push({ submitter_id: oneOf(named) });
    }

    // Record title: as served to this caller, per subject object.
    const served = new Map<string, string[] | undefined>();
    for (const [object, ids] of records) {
      const readable = (await this.servedFields([object], context, served)).get(object);
      const titled = await this.recordsTitledWith(object, ids, readable, q);
      if (titled.length) arms.push({ object_name: object, record_id: oneOf(titled) });
    }
    return arms;
  }

  /**
   * The `ids` of `object` whose title AS SERVED to the reader holds `q`:
   * {@link titleAsServed} over the reader's served fields (`readable`,
   * `undefined` the seam's pass-through), the function the served
   * `record_title` is picked by ({@link titlesAsServed}). So a title field the
   * reader may not read, or reads masked, finds nothing, exactly as it names
   * nothing on serve.
   *
   * With the object's schema known, the read is narrowed in the driver to the
   * records where one of the title fields the reader is served holds `q` (a
   * superset of the answer); the served title is still what decides. Without
   * a schema every record is read and decided the same way. A record whose
   * title comes only from the request's snapshot (a deleted record) is not
   * searched here. A failed read finds nothing (at `warn`).
   */
  private async recordsTitledWith(
    object: string,
    ids: ReadonlySet<string>,
    readable: string[] | undefined,
    q: string,
  ): Promise<string[]> {
    const list = Array.from(ids);
    if (!list.length) return [];
    const displayField = this.resolveDisplayField(object);
    const served = readable === undefined ? undefined : new Set(readable.map(String));
    const candidates = ApprovalService.titleCandidates(displayField)
      .filter((f) => f !== 'id' && (served === undefined || served.has(f)));
    if (!candidates.length) return [];
    const where: any = { id: list.length === 1 ? list[0] : { $in: list } };
    let fields: Record<string, unknown> | undefined;
    try {
      const schema: any = this.engine.getSchema?.(object);
      fields = schema?.fields && typeof schema.fields === 'object' ? schema.fields : undefined;
    } catch { /* schema unavailable — decided on the records alone */ }
    if (fields) {
      const declared = candidates.filter((f) => Object.prototype.hasOwnProperty.call(fields, f));
      if (!declared.length) return [];
      where.$or = declared.map((f) => ({ [f]: { $contains: q } }));
    }
    let recs: any[];
    try {
      const found = await this.engine.find(object, { where, limit: list.length, context: SYSTEM_CTX });
      recs = Array.isArray(found) ? found : [];
    } catch (err: any) {
      this.logger?.warn?.('[approvals] free-text search could not read record titles — they are not searched', {
        object, error: err?.message ?? String(err),
      });
      return [];
    }
    const out: string[] = [];
    for (const rec of recs) {
      if (rec?.id == null) continue;
      if (ApprovalService.titleAsServed(rec, displayField, readable)?.includes(q)) out.push(String(rec.id));
    }
    return out;
  }

  /** Window the approver-index probe — pending queues live far below this. */
  private static readonly APPROVER_INDEX_CAP = 10_000;

  /**
   * Resolve an approver filter to matching request ids via the normalized
   * `sys_approval_approver` index — the indexed replacement for the old
   * in-memory CSV scan, and what makes approver-filtered pagination correct
   * past any scan window (issue #1745). A request matches when ANY of the
   * caller's identities (user id / email / a position address) holds a pending
   * slot. Returns null when the filter is absent (callers skip the id
   * constraint).
   *
   * A position address matches through `equivalentApproverAddresses`, the
   * same equivalence `resolveActor` admits a caller under: `position:<p>`, the
   * literal a slot opened on an unstaffed position stores, is the one spelling
   * (a stored 15.x-era `role:<p>` row is no position address, ADR-0090 D3, and
   * matches only itself). ⛔ Never a second fold written here.
   */
  private async approverRequestIds(
    targets: string[],
    tenantOrg: string | null,
  ): Promise<string[] | null> {
    const where = this.approverIndexWhere(targets, tenantOrg);
    if (!where) return null;
    const rows = await this.engine.find('sys_approval_approver', {
      where, fields: ['request_id'],
      limit: ApprovalService.APPROVER_INDEX_CAP, context: SYSTEM_CTX,
    });
    const list: any[] = Array.isArray(rows) ? rows : [];
    if (list.length >= ApprovalService.APPROVER_INDEX_CAP) {
      this.logger?.warn?.('[approvals] approver index probe hit its window — results may be truncated', {
        cap: ApprovalService.APPROVER_INDEX_CAP, targets: targets.length,
      });
    }
    return [...new Set<string>(list.map(r => String(r.request_id)))];
  }

  /**
   * The `sys_approval_approver` filter for "a pending slot one of `targets`
   * holds", scoped to `tenantOrg`; `null` when `targets` is empty. One filter
   * for both of its readers: {@link approverRequestIds} and the current-approver
   * probe of {@link participantProbes}.
   */
  private approverIndexWhere(targets: string[], tenantOrg: string | null): Record<string, unknown> | null {
    if (!targets.length) return null;
    const addresses = [...new Set(targets.flatMap(equivalentApproverAddresses))];
    const where: any = addresses.length === 1
      ? { approver: addresses[0] }
      : { approver: { $in: addresses } };
    if (tenantOrg) where.organization_id = tenantOrg;
    return where;
  }

  /**
   * The participant rule's reads, as data: one per fact, each naming its
   * table, its filter and the column that holds the request id. Two read
   * shapes ask the one rule — {@link visibleRequestIds} collects the ids (the
   * door needs the set), {@link servesAnyRequest} asks only whether one
   * exists — so the rule is written here once and ⛔ copied into neither.
   *
   * The facts, in the order the door reads them (see {@link visibleRequestIds}
   * for why each one is a fact):
   *
   *   - current approver — a pending slot under one of the caller's acting
   *     addresses, via the normalized `sys_approval_approver` index;
   *   - submitter — the request row itself;
   *   - already acted — the person (`actor_id` = the caller's user id) or the
   *     slot (`acted_as` among the caller's acting addresses). ⛔ Neither is a
   *     fallback for the other (#21411).
   *
   * `orgScoped` says whether `where` already carries the caller's
   * organization. The already-acted probe does not: the door scopes the ids it
   * collects on the request row instead.
   */
  private participantProbes(who: ActingCaller, tenantOrg: string | null): ParticipantProbe[] {
    const uid = who.userId;
    const acting = actingAddresses(who);
    const orgWhere = tenantOrg ? { organization_id: tenantOrg } : {};
    const probes: ParticipantProbe[] = [];
    const approverWhere = this.approverIndexWhere(acting, tenantOrg);
    if (approverWhere) {
      probes.push({ object: 'sys_approval_approver', where: approverWhere, key: 'request_id', orgScoped: true });
    }
    probes.push({
      object: 'sys_approval_request',
      where: { submitter_id: uid, ...orgWhere },
      key: 'id',
      orgScoped: true,
    });
    probes.push({
      object: 'sys_approval_action',
      where: {
        $or: [
          { actor_id: uid },
          { acted_as: acting.length === 1 ? acting[0] : { $in: acting } },
        ],
      },
      key: 'request_id',
      orgScoped: false,
    });
    return probes;
  }

  /**
   * The request ids this caller is a PARTICIPANT of, or `null` for a caller
   * who may see everything in scope (#3590).
   *
   * These reads deliberately run with `SYSTEM_CTX` to bypass RLS — the
   * approver-visibility rule spans several identity forms that RLS cannot model
   * cleanly, which is why it has to be expressed here. Until now only the
   * TENANT half of that rule was applied, so any authenticated user could read
   * any request in their tenant (and, once attachments derived their access
   * from the request, its files too). This adds the participant half.
   *
   * A participant is the submitter, a current approver, or someone who has
   * already acted on the request (a past approver whose slot has moved on, a
   * commenter). Admins with override authority keep the unrestricted view the
   * "all requests" console surface depends on.
   *
   * "Current approver" means a pending slot the caller could ACT under, which
   * is wider than their concrete user id: position/team/manager/field
   * approvers are resolved to concrete user ids at open time, but a position
   * that nobody held at open time leaves the literal `position:<p>` slot, a
   * `user` approver authored as an email leaves the email, and the default
   * actor takes any of those — a position `p` the caller holds
   * (server-resolved `context.positions`, never client-supplied) as
   * `position:<p>`, the email their own account carries. Keying on the user id alone hid exactly those requests from the
   * people who could decide them: absent from "My Pending" under every
   * spelling the client asked for, `404` on the request itself. So the probe
   * asks for the caller's acting addresses (`actingAddresses`,
   * `approver-address.ts`) — the set the decision methods' slot test reads, so
   * no request becomes visible here that the caller could not decide.
   *
   * "Already acted" asks two questions, each of its own column and each
   * against its own kind of identity (#21411):
   *
   *   - did the CALLER act on it — `actor_id` (the person) equal to the
   *     caller's user id. A past approver keeps sight of what they decided, and
   *     so does a submitter or admin who acted on it;
   *   - did anyone act under a SLOT the caller acts under — `acted_as` among
   *     the caller's acting addresses, the current-approver probe's set. The
   *     flip side is the position's: a decision taken as `position:<p>` stays
   *     visible to whoever holds `p`.
   *
   * ⛔ Neither is a fallback for the other: a slot address is never compared
   * with `actor_id`, and `acted_as` is compared only with slot addresses (a
   * user-id slot's address is that user id). Rows written before `acted_as`
   * existed are read by their person; the boot-time `backfillActionSlots`
   * moved the slot literals.
   *
   * `caller` is the caller's resolved {@link ActingCaller} when the read
   * already holds it (it also feeds `attachViewers`); absent, it is resolved
   * here.
   */
  private async visibleRequestIds(
    context: ExecutionContext,
    tenantOrg: string | null,
    target?: { object?: string | null; recordId?: string | null },
    caller?: ActingCaller | null,
  ): Promise<Set<string> | null> {
    if (this.isOverrideActor(context, tenantOrg)) return null;
    const who = caller === undefined ? await this.actingCaller(context) : caller;
    // A tokenless/anonymous caller participates in nothing. Fail closed.
    if (!who) return new Set<string>();

    const ids = new Set<string>();
    const cap = ApprovalService.APPROVER_INDEX_CAP;
    const add = (rows: unknown, { object, key }: ParticipantProbe) => {
      const list: any[] = Array.isArray(rows) ? rows : [];
      for (const r of list) if (r?.[key] != null) ids.add(String(r[key]));
      if (list.length >= cap) {
        this.logger?.warn?.(
          '[approvals] participant-visibility probe hit its window — some requests may be hidden from a legitimate participant',
          { cap, object, key },
        );
      }
    };

    try {
      // The door needs the id set, so each fact is collected in its window.
      // Current approver first — via the normalized index, so every identity
      // form the write path recorded is covered (see the doc block above) —
      // then the submitter, then already acted: a past approver whose slot has
      // moved on, or a commenter, who saw it legitimately and keeps it.
      for (const probe of this.participantProbes(who, tenantOrg)) {
        add(
          await this.engine.find(probe.object, {
            where: probe.where, fields: [probe.key], limit: cap, context: SYSTEM_CTX,
          }),
          probe,
        );
      }
    } catch (err) {
      // Never widen on error: a failed probe yields whatever was collected.
      this.logger?.warn?.('[approvals] participant-visibility probe failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    // [#8652] The read-only record-reader tier, applied STRICTLY ON TOP of the
    // participant set above. It only ever adds ids; it can never return `null`
    // (the "sees everything" verdict) and never removes a constraint, so the
    // worst it can do is the thing it is for.
    await this.addRecordReaderVisibleIds(ids, context, tenantOrg, target);
    return ids;
  }

  /**
   * [#8652] Read-only approval visibility derived from READ ACCESS TO THE
   * TARGET BUSINESS RECORD.
   *
   * Maintainer ruling 2026-08-15: a user who can read the target record may
   * view that record's approval requests and full action history, read-only,
   * behind a switch that is default OFF, anchored on the EXISTING record-read
   * permission. The rejected alternative was a host-injected visibility hook —
   * a security predicate the platform could neither constrain nor audit.
   *
   * ## How the anchor is evaluated
   *
   * By asking the engine to read the record AS THE CALLER. That is the whole
   * check: `engine.find(object, { where: { id }, context })` runs the ordinary
   * ObjectQL middleware — object CRUD read, then RLS — so a denial throws and a
   * row the caller may not see comes back empty. Both mean "no". No new
   * permission, role or grant type is invented, and no second copy of the
   * access rule exists to drift from the first.
   *
   * ⚠️ The caller's context is load-bearing. Probing with {@link SYSTEM_CTX} —
   * the context every other read in this service uses — would read exactly like
   * a permission check while admitting every authenticated user in the tenant.
   *
   * ## Why it needs a NAMED TARGET, and what that deliberately excludes
   *
   * The rule is anchored on one record, so it can only be evaluated where a
   * record is named: a list filtered by `object` + `recordId` (what a record
   * page's approval tab sends), or a request loaded by id (whose own row names
   * its target). An UNTARGETED list — the inbox — is left exactly as it was:
   * answering it under this tier would mean probing every request in the tenant
   * for read access, which is unbounded, and would turn a work queue into a
   * browse surface. The confirmed consumer is the record page; the inbox is not
   * part of the ruling and is not widened here.
   *
   * ## What becomes visible (stated plainly, because the switch is an opt-in)
   *
   * The request row — including its `payload` snapshot of the record at
   * submission time — plus the full action history: actor, decision, timestamp,
   * the action's COMMENT text, and (through the same gate, via
   * {@link ApprovalService.authorizeFileRead}) any decision attachments. The
   * comment text is the ruling's "full action history" read literally; it is
   * flagged on the card as the one granularity edge worth a second look.
   *
   * Read-only is not enforced here and must not be: the decision paths
   * (`decideNode` / `reassign` / `recall` / `comment`) authorize on the pending
   * approver slate, the submitter, or {@link ApprovalService.isOverrideActor},
   * none of which this tier touches. Seeing a request confers nothing.
   */
  private async addRecordReaderVisibleIds(
    ids: Set<string>,
    context: ExecutionContext,
    tenantOrg: string | null,
    target?: { object?: string | null; recordId?: string | null },
  ): Promise<void> {
    const object = String(target?.object ?? '').trim();
    const recordId = String(target?.recordId ?? '').trim();
    if (!object || !recordId) return;
    // Default OFF: a deployment that declares nothing must see no behaviour
    // change at all — not even a probe whose answer is discarded. What it pays
    // is one in-memory registry lookup on a read that names a record.
    // ⛔ No `recordReaderVisibleObjects.size === 0` early return above this
    // line: with the host's set empty, an object that DECLARES the flag must
    // still widen (#22560).
    if (!this.recordReaderTierOn(object)) return;
    // [#22559] An approval request is never the anchor, even when the opt-in
    // names its object: the anchor read below runs as the caller, so on this
    // object it passes through the generic door's read gate, which asks this
    // very function about the row it names — a chain of requests about
    // requests, unbounded on a cycle. Fail closed: no tier on it.
    // [#22589] Nor is a row of one of its child tables, for the same reason:
    // their gates ask this function about the request a row belongs to, whose
    // anchor can be that very row.
    if (object === 'sys_approval_request' || APPROVAL_REQUEST_CHILD_OBJECTS.includes(object)) return;
    // A tokenless/anonymous caller reads nothing. Fail closed, as above.
    const uid = context?.userId != null ? String(context.userId) : '';
    if (!uid) return;

    try {
      // The anchor. As the CALLER — see the warning in the doc block.
      const readable = await this.engine.find(object, {
        where: { id: recordId }, fields: ['id'], limit: 1, context,
      });
      if (!Array.isArray(readable) || readable.length === 0) return;

      // Admitted: every request on that record, inside the caller's tenant.
      const orgWhere = tenantOrg ? { organization_id: tenantOrg } : {};
      const rows = await this.engine.find('sys_approval_request', {
        where: { object_name: object, record_id: recordId, ...orgWhere },
        fields: ['id'], limit: ApprovalService.APPROVER_INDEX_CAP, context: SYSTEM_CTX,
      });
      for (const r of Array.isArray(rows) ? rows : []) {
        if (r?.id != null) ids.add(String(r.id));
      }
    } catch (err) {
      // Never widen on error — a failed or refused probe adds nothing. A CRUD
      // denial arrives here as a throw and is the ordinary "no", so this is
      // logged at debug rather than warn: on a deployment with the tier on it
      // is a routine answer, not a degradation.
      this.logger?.debug?.('[approvals] record-reader visibility probe declined', {
        object, error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * [#8652 / #22560] Is the record-reader tier on for `object`? Two sources,
   * and either one suffices:
   *
   *  - the HOST's set, the constructor option
   *    {@link ApprovalServiceOptions.recordReaderVisibleObjects}, for a host
   *    that builds the plugin itself;
   *  - the object's OWN declaration, `enable.approvalsVisibleToReaders: true`
   *    in its live registered definition — what a config-driven app, whose
   *    host builds the plugin with no options, can write.
   *
   * ## Why the declaration is read here, on every call
   *
   * Never collected once at `start()`: the registry is still filling then.
   * Objects from installed packages arrive on `kernel:ready`, Studio edits and
   * dev reloads re-register an object at any later moment, and a set frozen at
   * start would leave such a declaration inert — and, worse, keep a REMOVED one
   * in force until restart, an exposure its author believes is closed
   * (AGENTS.md "Startup registry reads", cure 1: resolve where the value is
   * used). `getSchema` answers the registry as it is at the call.
   *
   * ## Fails closed
   *
   * An engine with no `getSchema`, a name the registry does not hold, a lookup
   * that throws, or any value but literal `true` reads as "not declared". The
   * spec default is `false`, so an absent block or flag is the default, not a
   * gap.
   */
  private recordReaderTierOn(object: string): boolean {
    if (this.recordReaderVisibleObjects.has(object)) return true;
    let schema: { enable?: Partial<ObjectCapabilitiesParsed> | null } | null | undefined;
    try {
      schema = this.engine.getSchema?.(object) as typeof schema;
    } catch (err) {
      this.logger?.debug?.('[approvals] record-reader opt-in lookup failed; the tier stays off', {
        object, error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
    return schema?.enable?.approvalsVisibleToReaders === true;
  }

  /** Intersect an existing `where.id` constraint with the participant set. */
  private applyVisibility(where: any, visible: Set<string> | null): boolean {
    if (!visible) return true;
    if (visible.size === 0) return false;
    let allowed = [...visible];
    const current = where.id;
    if (typeof current === 'string') allowed = allowed.filter((x) => x === current);
    else if (current && typeof current === 'object' && Array.isArray(current.$in)) {
      const set = new Set(current.$in.map((v: unknown) => String(v)));
      allowed = allowed.filter((x) => set.has(x));
    }
    if (allowed.length === 0) return false;
    where.id = allowed.length === 1 ? allowed[0] : { $in: allowed };
    return true;
  }

  async listRequests(
    filter: {
      object?: string;
      recordId?: string;
      status?: ApprovalStatus | ApprovalStatus[];
      approverId?: string | string[];
      submitterId?: string;
      q?: string;
      limit?: number;
      offset?: number;
    } | undefined,
    context: ExecutionContext,
  ): Promise<ApprovalRequestRow[]> {
    const { where, tenantOrg } = await this.buildRequestWhere(filter, context);
    const approverTargets = (Array.isArray(filter?.approverId) ? filter!.approverId : filter?.approverId ? [filter.approverId] : [])
      .map(t => String(t).trim())
      .filter(Boolean);

    // Every filter now pushes into the engine (issue #1745): approver via
    // the normalized index, status arrays via $in — so the page window is
    // always engine-side and correct at any table size.
    const ids = await this.approverRequestIds(approverTargets, tenantOrg);
    if (ids) {
      if (ids.length === 0) return [];
      where.id = ids.length === 1 ? ids[0] : { $in: ids };
    }

    // #3590: the caller-supplied `approverId` is a FILTER, not authorization —
    // omitting it used to return every request in the tenant. Intersect with
    // what this caller actually participates in.
    // [#8652] The filter's own `object`/`recordId` is what names the target
    // record the read-only tier anchors on; without them nothing is widened.
    const caller = await this.actingCaller(context);
    if (!this.applyVisibility(where, await this.visibleRequestIds(context, tenantOrg, {
      object: filter?.object, recordId: filter?.recordId,
    }, caller))) return [];

    const findOpts: EngineQueryOptions = {
      where,
      orderBy: [{ field: 'created_at', order: 'desc' }],
      context: SYSTEM_CTX,
    };
    if (filter?.limit != null || filter?.offset != null) {
      findOpts.limit = Math.min(Math.max(filter?.limit ?? 50, 1), 200);
      if (filter?.offset) findOpts.offset = Math.max(filter.offset, 0);
    } else {
      // Unpaginated callers keep the legacy bounded window.
      findOpts.limit = 500;
    }

    const rows = await this.engine.find('sys_approval_request', findOpts);
    const list = Array.isArray(rows) ? rows.map(rowFromRequest) : [];
    if (Array.isArray(rows)) await this.projectWorkingTimeDue(rows, list);
    // [#10749] Redact before enrichment — see `redactPayloads`. [#23594] The
    // snapshot and the subject title are narrowed by ONE answer for the reader;
    // [#23618] the lookup targets' titles by the same reader's answers for them.
    const served = await this.servedSubjectFields(list, context);
    this.redactPayloads(list, served);
    await this.enrichRows(list, served, context);
    const labels = this.readerLabels(context);
    if (labels) for (const row of list) localizeRequestLabels(row, labels);
    this.attachViewers(list, context, caller);
    return list;
  }

  /**
   * [#24863] The labels this read serves in the READER's locale
   * (`ExecutionContext.locale`), picked through the deployment's `i18n`
   * service from `flows.<flow>.label`, `flows.<flow>.approvals.<node_id>.label`
   * and `objects.<object>.label`, or `undefined` when the read can pick none
   * (no locale, no service). The one spelling of the pick, the fallback and
   * the keys is `reader-locale-labels.ts`.
   *
   * A read, never a write: the stored `process_label` / `current_step_label`
   * stay the authored snapshot, and a label nothing is picked for is served as
   * the row already carries it. Asked on every door that serves a request to
   * a reader: the list ({@link listRequests}: the inbox and the record's
   * approval panel), and the get and a decision's echo ({@link loadRequest}),
   * whose step progress ({@link attachFlowSteps}) names its steps the same way.
   *
   * [#35384] The engine is where an object's label is served from: its served
   * definition and its packaged base, so a renamed object is named by its
   * rename, as `/meta` names it.
   */
  private readerLabels(context: ExecutionContext): ReaderLabels | undefined {
    let service: ReaderLabelI18n | undefined;
    try {
      service = this.i18nServiceSource?.();
    } catch {
      // The i18n service is optional and late-bound: the stored labels stand.
      return undefined;
    }
    return readerLabelsFor(service, context?.locale, this.engine);
  }

  async countRequests(
    filter: Parameters<IApprovalService['listRequests']>[0],
    context: ExecutionContext,
  ): Promise<number> {
    const { where, tenantOrg } = await this.buildRequestWhere(filter, context);
    const approverTargets = (Array.isArray(filter?.approverId) ? filter!.approverId : filter?.approverId ? [filter.approverId] : [])
      .map(t => String(t).trim())
      .filter(Boolean);

    const ids = await this.approverRequestIds(approverTargets, tenantOrg);
    if (ids) {
      if (ids.length === 0) return 0;
      where.id = ids.length === 1 ? ids[0] : { $in: ids };
    }

    // #3590 — the count must agree with the list it paginates, so it reads the
    // same target (#8652) as `listRequests` above.
    if (!this.applyVisibility(where, await this.visibleRequestIds(context, tenantOrg, {
      object: filter?.object, recordId: filter?.recordId,
    }))) return 0;

    const countFn = (this.engine as any).count;
    if (typeof countFn === 'function') {
      try {
        const n = await countFn.call(this.engine, 'sys_approval_request', { where, context: SYSTEM_CTX });
        if (typeof n === 'number') return n;
      } catch { /* fall through to scan */ }
    }
    // Engine without count(): bounded scan. The approver-filtered case is
    // exact (the id set bounds it); the unfiltered case keeps the legacy
    // 500 window.
    const rows = await this.engine.find('sys_approval_request', {
      where, fields: ['id'], limit: ids ? Math.max(500, ids.length) : 500, context: SYSTEM_CTX,
    });
    return Array.isArray(rows) ? rows.length : 0;
  }

  /**
   * Read the request a write path just changed, to echo back as its result.
   *
   * NOT participant-gated (#3590), deliberately: the operation authorized
   * itself by its own rule before writing, so re-asking "may you see this?"
   * for the echo answers a question that has already been settled — and would
   * answer it WRONG for a caller context that carries no `userId` (a
   * flow-driven resume, a service-to-service call), turning a successful write
   * into a `null` result. Gating belongs on the read API, not on an
   * operation's own return value.
   *
   * [#12769] The read still narrows by the CALLER's organization
   * (`loadRequest` — a deliberate tenancy wall, untouched here), and an
   * org-less request row is invisible inside an org-scoped caller's narrowing.
   * Org-less rows arise by construction on every schedule / time-relative /
   * api trigger run (#10131; #9132 pinned that behaviour rather than repairing
   * it), so this is a live state, not an edge case: the write IS recorded and
   * the echo cannot be built. It used to escape as `null` behind the callers'
   * `fresh!` non-null assertions — a well-formed 200 whose declared-non-null
   * `request` was `null` on the wire. Now it refuses loudly instead, which
   * keeps every declared result type true: a result that cannot be built is
   * never returned. Callers must NOT catch this to fall back to `null` —
   * that would re-open the type-lie one level up.
   */
  private async readBackRequest(
    requestId: string,
    context: ExecutionContext,
  ): Promise<ApprovalRequestRow> {
    const fresh = await this.loadRequest(requestId, context, false);
    if (!fresh) {
      throw new Error(
        `READ_BACK_FAILED: the write to approval request '${requestId}' was recorded, but the updated row is `
        + `not visible inside the caller's organization scope, so the result envelope cannot be built. The write `
        + `is NOT rolled back — read the request back with a system or matching-organization context.`,
      );
    }
    return fresh;
  }

  /**
   * `IApprovalService.getRecordLocks` — {@link getRecordLock} for a page of
   * rows, in a bounded number of reads whatever the page size: the caller's
   * read of the ids (the same #8652 anchor, one `$in` read AS THE CALLER, so an
   * unreadable row and a missing one both answer `null` and stay
   * indistinguishable), one pending-request lookup judged by the record-lock
   * hook's own judgement ({@link recordsHeldByLockingApproval}) and — on a
   * detail object only — the detail-row lock's batch form
   * ({@link detailRowsHeldByLockingApproval}: one FK read plus one lookup per
   * `master_detail` edge), so a line of a held master answers `true` here as
   * it does at {@link getRecordLock}, with the same `lockSource`. Entry `i`
   * answers `recordIds[i]`.
   *
   * ## Which rows count as readable — the row whose id IS the asked id
   *
   * A row is readable here when the caller's read hands back a row whose id
   * IS the asked id, spelled as asked: one `$in` read cannot say which asked
   * id a row the engine spells differently answers (a case-insensitive
   * collation, a numeric id asked as `'07'`), so such an id answers `null`
   * here. {@link getRecordLock} counts any row its read hands back, so for
   * such an id the two doors differ, deliberately: the two doors keep
   * different readability anchors on purpose, and aligning them would narrow
   * a published answer (seat ruling 7152650156 on #37151). For an id spelled as the
   * engine spells it — what a list holds — entry `i` is exactly the single
   * door's answer.
   *
   * The cap is the door's to refuse loudly; here a blank id answers `null`.
   */
  async getRecordLocks(
    object: string,
    recordIds: readonly string[],
    context: ExecutionContext,
  ): Promise<Array<{ locked: boolean; lockSource?: 'record' | 'master' } | null>> {
    const objectName = String(object ?? '').trim();
    const ids = recordIds.map((recordId) => String(recordId ?? '').trim());
    const asked = Array.from(new Set(ids.filter((id) => id !== '')));
    if (!objectName || asked.length === 0) return ids.map(() => null);
    // The anchor. As the CALLER — see getRecordLock's doc block.
    const readable = await this.engine.find(objectName, {
      where: { id: { $in: asked } }, fields: ['id'], limit: asked.length, context,
    });
    const readableIds = new Set((Array.isArray(readable) ? readable : []).map((row: any) => String(row?.id)));
    const readableAsked = asked.filter((id) => readableIds.has(id));
    const held = readableAsked.length > 0
      ? await recordsHeldByLockingApproval(this.engine, objectName, readableAsked)
      : new Set<string>();
    // The single door's second half, asked of every readable row: a line held
    // by its own request under a held master answers `'master'` there too.
    const heldByMaster = readableAsked.length > 0
      ? await detailRowsHeldByLockingApproval(this.engine, objectName, readableAsked)
      : new Set<string>();
    return ids.map((id) => (readableIds.has(id) ? recordLockAnswer(heldByMaster.has(id), held.has(id)) : null));
  }

  async getRequest(requestId: string, context: ExecutionContext): Promise<ApprovalRequestRow | null> {
    return this.loadRequest(requestId, context, true);
  }

  /**
   * The stored row request `requestId` names, as the READ door finds it for
   * this caller — the one rule {@link getRequest} serves by and every door
   * that acts on a request asks ({@link refuseUnreadableRequest}), so the two
   * cannot disagree about who may see a request.
   *
   * The row is read inside the caller's organization (`findRequestRow` — the
   * tenancy wall), and with `enforceVisibility` it is kept only when it is
   * among the requests this caller may see ({@link visibleRequestIds}). `null`
   * alike for an id this store does not hold and for a request the caller may
   * not read — ⛔ no path tells the two apart. `caller` comes back because the
   * read path also attaches the viewer block with it.
   *
   * Without `enforceVisibility` only the tenancy wall applies: the echo a write
   * path builds ({@link readBackRequest}) has already been authorized by the
   * operation's own rule.
   */
  private async requestRowForCaller(
    requestId: string,
    context: ExecutionContext,
    enforceVisibility: boolean,
  ): Promise<{ raw: any; caller: ActingCaller | null } | null> {
    // `organizationId` is not on the envelope — see isOverrideActor().
    const tenantOrg = (context as any)?.organizationId ?? context?.tenantId;
    const raw = await findRequestRow(this.engine, requestId, tenantOrg ?? null);
    if (!raw) return null;
    const caller = await this.actingCaller(context);
    // #3590: tenant scoping alone let any authenticated user read any request
    // — and, once decision attachments derived their access from the request
    // (#3580), its files too. Participation is the rest of the rule.
    if (enforceVisibility) {
      // [#8652] The row itself names the target record, so a request loaded by
      // id carries its own anchor — which is what makes `listActions` and the
      // decision-attachment gate follow this rule without a second copy of it.
      const visible = await this.visibleRequestIds(context, tenantOrg ?? null, {
        object: raw.object_name, recordId: raw.record_id,
      }, caller);
      if (visible && !visible.has(String(raw.id))) return null;
    }
    return { raw, caller };
  }

  /**
   * Every door that ACTS on a request — decide (approve / reject), recall,
   * send back, resubmit, reassign, remind, request info, comment — answers a
   * caller who may not READ the request exactly what it answers an id that
   * names no request: `REQUEST_NOT_FOUND`. Asked right after the row is found
   * and before any refusal that depends on it (its status, its slate, its
   * submitter), so no answer a door gives tells that caller the request
   * exists or what state it is in. A caller who can read the request is
   * judged by the door's own rule, as before: `FORBIDDEN`, `INVALID_STATE`, or
   * the action.
   *
   * The test is the read door's own ({@link requestRowForCaller}) — ⛔ never a
   * second copy of it. `requestId` is the id the caller sent, so the refusal
   * is byte for byte the one a missing id gets.
   *
   * The override actor ({@link isOverrideActor}, judged against the REQUEST's
   * organization, exactly as each door judges it) is not asked: a platform
   * admin's override crosses the tenancy wall the read door keeps, and a system
   * context (the SLA sweep, the action link) acts on behalf of no reader. Both
   * act exactly as before. Everyone else a door admits — a pending approver,
   * the submitter — is a participant of the request, and so can read it.
   */
  private async refuseUnreadableRequest(
    raw: any,
    requestId: string,
    context: ExecutionContext,
  ): Promise<void> {
    if (this.isOverrideActor(context, raw?.organization_id ?? null)) return;
    if (await this.requestRowForCaller(requestId, context, true)) return;
    throw new Error(`REQUEST_NOT_FOUND: ${requestId}`);
  }

  /**
   * [#26314] `IApprovalService.getRecordLock` — is this record held by a
   * locking approval, for EVERY caller who can read the record (#25934 ruling
   * A). A non-participant is told the record is locked before they edit it,
   * instead of being offered an edit the lock hook then refuses.
   *
   * ## Who is answered — the #8652 anchor, read as the caller
   *
   * `engine.find(object, { where: { id }, context })` with the CALLER's
   * context, exactly as {@link addRecordReaderVisibleIds} reads it: object CRUD
   * read, then RLS. A row the caller may not see comes back empty and answers
   * `null` — the very answer a record id that does not exist gets, because it
   * is the same branch. ⛔ No path tells the two apart. A refusal of the read
   * itself (no read on the object) is thrown, and is the same refusal for any
   * id, existing or not. ⚠️ Probing with {@link SYSTEM_CTX} here would admit
   * every authenticated user in the tenant.
   *
   * Any row the read hands back counts, whatever spelling of the id the
   * engine hands back (a case-insensitive collation, a numeric id asked as
   * `'07'`); {@link getRecordLocks} counts only the row whose id IS the asked
   * id. The two doors keep different readability anchors on purpose:
   * aligning them would narrow a published answer (seat ruling 7152650156 on #37151).
   * For such an id the master half below reads the row the engine found, but
   * the row's own request is looked up by the id as asked
   * ({@link recordHeldByLockingApproval}), so a record held by its own request
   * may answer `{ locked: false }` under another spelling.
   *
   * ## What is answered — the lock and its kind, nothing about the request
   *
   * `{ locked, lockSource }` (ruling 7148480184, option A): no request id,
   * node, participants or `pending`. Request content stays behind
   * `approvalsVisibleToReaders` (#8652 ruling 5299823744, untouched);
   * `lockSource` is one kind bit. The judgement is the record-lock hook's own
   * ({@link recordHeldByLockingApproval}), never a second copy of it —
   * `lockSource: 'record'` — and, for a master-detail line, the detail-row
   * lock's ({@link detailRowHeldByLockingApproval}): a locked record's lines
   * are locked with it, so the read answers `true` for a line whose write the
   * hook refuses — `lockSource: 'master'`, asked first because it wins when
   * both hold: a line of a held master refuses delete too, a record held by
   * its own request may be deleted (the delete cancels the request).
   */
  async getRecordLock(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<{ locked: boolean; lockSource?: 'record' | 'master' } | null> {
    const objectName = String(object ?? '').trim();
    const id = String(recordId ?? '').trim();
    if (!objectName || !id) return null;
    // The anchor. As the CALLER — see the doc block.
    const readable = await this.engine.find(objectName, {
      where: { id }, fields: ['id'], limit: 1, context,
    });
    if (!Array.isArray(readable) || readable.length === 0) return null;
    if (await detailRowHeldByLockingApproval(this.engine, objectName, id)) return recordLockAnswer(true, false);
    return recordLockAnswer(false, await recordHeldByLockingApproval(this.engine, objectName, id));
  }

  private async loadRequest(
    requestId: string,
    context: ExecutionContext,
    enforceVisibility: boolean,
  ): Promise<ApprovalRequestRow | null> {
    if (!requestId) return null;
    const read = await this.requestRowForCaller(requestId, context, enforceVisibility);
    if (!read) return null;
    const { raw, caller } = read;
    const row = rowFromRequest(raw);
    await this.projectWorkingTimeDue([raw], [row]);
    // [#10749] Redact before enrichment — see `redactPayloads`. [#23594] The
    // snapshot and the subject title are narrowed by ONE answer for the reader;
    // [#23618] the lookup targets' titles by the same reader's answers for them.
    const served = await this.servedSubjectFields([row], context);
    this.redactPayloads([row], served);
    await this.enrichRows([row], served, context);
    const labels = this.readerLabels(context);
    if (labels) localizeRequestLabels(row, labels);
    await this.attachFlowSteps(row, labels, raw);
    await this.attachDecisionProgress(row, raw);
    this.attachViewers([row], context, caller);
    return row;
  }

  /**
   * Server-computed decision aggregation progress (#3266 / objectui#2678 P1.5).
   * Single-read enrichment only (like {@link ApprovalService.attachFlowSteps}):
   * for a PENDING request whose behavior aggregates multiple approvals
   * (`unanimous` / `quorum` / `per_group`), expose
   * `decision_progress: { behavior, got, need, groups? }` so any client renders
   * "2 of 3" or per-group ticks without re-deriving the engine's tally rules.
   * `first_response` requests carry no progress (one approval finalizes).
   * Display-only and best-effort — errors leave the row untouched.
   */
  private async attachDecisionProgress(row: ApprovalRequestRow, raw: any): Promise<void> {
    try {
      if (row.status !== 'pending') return;
      const cfg = parseJson<any>(raw.node_config_json, undefined);
      const behavior = cfg?.behavior ?? 'first_response';
      if (behavior !== 'unanimous' && behavior !== 'quorum' && behavior !== 'per_group') return;

      const acts = await this.engine.find('sys_approval_action', {
        where: { request_id: row.id, step_index: 0, action: 'approve' }, limit: 1000, context: SYSTEM_CTX,
      });
      // The approved SLOTS — `acted_as`, exactly what the decision tally reads
      // (#21411); never `actor_id`, which holds the person.
      const approved = new Set<string>((acts ?? []).map((a: any) => String(a.acted_as ?? '')).filter(Boolean));

      const snapshot = cfg?.__approverGroups as Record<string, string[]> | undefined;
      const slate = snapshot ? Object.keys(snapshot) : [...approved, ...(row.pending_approvers ?? [])];
      const total = slate.length || 1;

      const progress: any = { behavior, got: approved.size, need: total };
      if (behavior === 'quorum') {
        progress.need = Math.min(Math.max(1, cfg?.minApprovals ?? total), total);
      } else if (behavior === 'per_group' && snapshot) {
        const perGroupNeed = Math.max(1, cfg?.minApprovals ?? 1);
        const size: Record<string, number> = {};
        for (const gs of Object.values(snapshot)) for (const g of gs) size[g] = (size[g] ?? 0) + 1;
        const got: Record<string, number> = {};
        for (const a of approved) for (const g of (snapshot[a] ?? [])) got[g] = (got[g] ?? 0) + 1;
        progress.groups = Object.keys(size).sort().map(g => {
          const need = Math.min(perGroupNeed, size[g]);
          return { group: g, got: Math.min(got[g] ?? 0, need), need, satisfied: (got[g] ?? 0) >= need };
        });
        progress.got = progress.groups.filter((g: any) => g.satisfied).length;
        progress.need = progress.groups.length;

        // Approver→group(s) for the STILL-PENDING slots (objectui#2807), so the
        // console can label each "waiting on" chip with the group it represents
        // rather than showing duplicate, context-free names. Only pending slots
        // matter — a resolved approver has dropped out of `pending_approvers`.
        // Synthetic (unnamed, `#N`) group keys are dropped: a `· #0` sub-tag is
        // noise, and the client would have to filter it anyway.
        const pendingGroups: Record<string, string[]> = {};
        for (const a of (row.pending_approvers ?? [])) {
          const named = (snapshot[a] ?? []).filter((g) => !/^#\d+$/.test(g));
          if (named.length) pendingGroups[a] = named;
        }
        if (Object.keys(pendingGroups).length) {
          (row as any).pending_approver_groups = pendingGroups;
        }
      }
      (row as any).decision_progress = progress;
    } catch { /* display-only enrichment */ }
  }

  /**
   * Attach the per-viewer capability block (#3310) from the caller's context.
   * `can_act` mirrors the exact authorization the decision methods enforce: the
   * request is still `pending` and the DEFAULT actor takes one of its slots —
   * `heldSlot` (`approver-address.ts`), the very function the decision methods'
   * slot test calls. A plain user-id membership test is NOT faithful: a
   * position nobody held at open time leaves its literal `position:<p>` slot,
   * an email-authored `user` approver leaves the email, and the default actor
   * decides either. `caller` is the viewer's resolved acting identity.
   * `is_submitter` is a straight owner check. `can_override` (#3424) is true for
   * a platform/tenant admin on a PENDING request — the recovery path for an
   * approval routed to an unstaffed position or to approvers who have all left;
   * clients OR it into the decision actions' `visible` gate so an admin can act
   * even when they hold no slot. System/tokenless contexts get a both-false
   * `can_act`/`is_submitter` block (system gets `can_override` too — it may act
   * on anything). Cheap + synchronous — safe on list reads.
   *
   * [Maintainer ruling 2026-11-17, option B] `can_override_approve` is
   * `can_override` minus the one decision the override does not grant: an
   * approval of a request the viewer submitted ({@link overrideApprovesOwnRequest},
   * the predicate `decideNode` refuses by). The Approve action ORs it in where
   * reject / reassign / recall OR in `can_override`, so the Approve control is
   * not offered where the server would refuse it. `can_override` itself is
   * unchanged: the field is added beside it, never in place of it.
   */
  private attachViewers(
    rows: ApprovalRequestRow[],
    context: ExecutionContext,
    caller: ActingCaller | null,
  ): void {
    const uid = context?.userId != null ? String(context.userId) : null;
    const person = recordedActor(context);
    for (const row of rows) {
      const pending = row.pending_approvers ?? [];
      const canOverride = row.status === 'pending'
        && this.isOverrideActor(context, (row as any).organization_id ?? null, pending);
      (row as any).viewer = {
        can_act: row.status === 'pending' && !!caller && heldSlot(pending, caller.userId, caller) !== undefined,
        is_submitter: !!uid && row.submitter_id != null && String(row.submitter_id) === uid,
        can_override: canOverride,
        can_override_approve: canOverride && !overrideApprovesOwnRequest(row, person),
      };
    }
  }

  /**
   * Derive approval-step progress from the owning flow's graph (single-read
   * enrichment only — list reads skip it). Walks from the start node
   * preferring `approve`/`true` edges, so the result is the flow's main
   * approval trunk; conditional side-steps show as part of the potential
   * path. Display-only and best-effort.
   *
   * [#26668] The trunk is not this request's route, so a step line never
   * draws it: the same read attaches the route itself, `flow_route`
   * ({@link attachFlowRoute}), from the one flow lookup.
   *
   * [#24863] A step is named the way the request's own step is: in the
   * reader's locale when `labels` picks its `flows.<flow>.approvals.<node_id>.label`,
   * else by the node's authored label. So the progress strip and the request's
   * `current_step_label` name the current step alike.
   */
  private async attachFlowSteps(row: ApprovalRequestRow, labels: ReaderLabels | undefined, raw: any): Promise<void> {
    try {
      const flowName = row.process_name?.startsWith('flow:') ? row.process_name.slice(5) : undefined;
      if (!flowName || typeof this.automation?.getFlow !== 'function') return;
      const flow: any = await this.requestFlow(raw, flowName);
      if (!flow?.nodes?.length) return;
      const nodesById = new Map<string, any>(flow.nodes.map((n: any) => [n.id, n]));
      await this.attachFlowRoute(row, flowName, flow, nodesById, labels, raw);
      const steps: Array<{ id: string; label: string }> = [];
      const seen = new Set<string>();
      let cur: any = flow.nodes.find((n: any) => n.type === 'start');
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        if (cur.type === 'approval') {
          steps.push({ id: cur.id, label: labels?.stepLabel(flowName, cur.id) ?? (cur.label || cur.id) });
        }
        const out = (flow.edges ?? []).filter((e: any) => e.source === cur.id);
        if (!out.length) break;
        const pick = out.find((e: any) => e.label === 'approve')
          ?? out.find((e: any) => e.label === 'true')
          ?? out[0];
        cur = nodesById.get(pick.target);
      }
      if (steps.length === 0) return;
      const currentId = row.flow_node_id ?? row.current_step;
      const currentIdx = steps.findIndex(s => s.id === currentId);
      (row as any).flow_steps = steps.map((s, i) => ({
        ...s,
        state: currentIdx < 0 ? 'upcoming'
          : i < currentIdx ? 'done'
          : i === currentIdx ? (row.status === 'approved' ? 'done' : 'current')
          : 'upcoming',
      }));
    } catch { /* display-only — never fail the read */ }
  }

  /**
   * [#26668] This request's own route (`flow_route`): the steps its run has
   * passed, read off the run's own request rows, then its node, then — while
   * it is pending — the steps the graph alone decides ahead. `flowRoute`
   * (`approval-route.ts`) is the rule; this reads what it needs. The run's
   * rows are read as the system: the route names steps and their labels,
   * which `flow_steps` already served to the same reader.
   *
   * A step is named as `flow_steps` names it ([#24863]): the reader's label,
   * else the node's authored label; a node no longer in the graph by the
   * label its request stored. Display-only and best-effort.
   *
   * [#35863] A decided request's route carries `outcome`, where the record's
   * approval stands now, off the same system read. So that read now serves
   * more than the step labels `flow_steps` serves: for the run's latest later
   * request, its step (node id and label) and its status, and whether the
   * record's approval has ended. It serves that to every reader of THIS
   * request, including one who cannot read the later request: within the
   * request-visibility bound of ruling record 5299823744 (request content
   * stays behind the read-visibility tier), as the seat ruled on PR #37148,
   * because it tells only where the same approval went. The later request's
   * id, approvers, comments and field values are never served here; a reader
   * gets those only through that request's own read gate.
   *
   * "Ended" is asked of the run itself ({@link runHasEnded}, the dead-run
   * sweep's {@link TERMINAL_RUN_STATUSES}), and only for a request its
   * snapshot names a root run's (`__runRoot`, stamped at open): a `subflow`
   * body or a `map` item is a child run, and its end is not the end of the
   * record's approval, since the parent run goes on. Nor for a root run whose
   * flow starts a child run anywhere ({@link flowHostsChildRuns}): a request
   * a child run opened, after this one included, is filed under the child's
   * run id and is not among the rows read here, so neither "ended here" nor
   * "the last decision" can be known. "Its flow" is the body the run ran,
   * and the read holds only the body armed NOW, so "ended" is also refused
   * unless the run provably ran that body (`ranArmedBody`,
   * `./run-body-witness.ts`): the content checksum the run's durable row
   * recorded equals the armed body's, so a restart or a re-registration of
   * the same content keeps the answer, and a flow edited or rolled back after
   * the run, to drop its `subflow` say, is not judged by the edit. A request
   * opened before the stamp, a child run's, a run of such a flow, a run not
   * known to have run the armed body, or a run that cannot be read is never
   * "ended": `ended: false` means "not known to have stopped".
   *
   * "Later" is a request of the same run opened after this one was decided
   * (`routeOutcome`), not merely after it opened: one node fanning out to two
   * approval steps over unconditional edges opens two requests of one run
   * side by side, and the sibling is not where the approval went after this
   * one (`flow-route.integration.test.ts` pins the fan-out).
   */
  private async attachFlowRoute(
    row: ApprovalRequestRow,
    flowName: string,
    flow: RouteFlowGraph,
    nodesById: Map<string, any>,
    labels: ReaderLabels | undefined,
    raw: any,
  ): Promise<void> {
    try {
      if (!row.flow_run_id || !row.flow_node_id) return;
      const runRows = await this.engine.find('sys_approval_request', {
        where: { flow_run_id: row.flow_run_id },
        fields: ['id', 'flow_node_id', 'status', 'created_at', 'current_step_label'],
        limit: 1000,
        context: SYSTEM_CTX,
      });
      const rows = Array.isArray(runRows) ? runRows : [];
      const stored = new Map<string, string>();
      for (const r of rows) {
        if (typeof r?.flow_node_id === 'string' && typeof r?.current_step_label === 'string' && r.current_step_label) {
          stored.set(r.flow_node_id, r.current_step_label);
        }
      }
      const label = (nodeId: string): string =>
        labels?.stepLabel(flowName, nodeId) ?? (nodesById.get(nodeId)?.label || stored.get(nodeId) || nodeId);
      const runRoot = parseJson<any>(raw?.node_config_json, undefined)?.__runRoot === true;
      const ended = row.status !== 'pending' && runRoot && !flowHostsChildRuns(flow)
        && await this.runHasEnded(row.flow_run_id, flow);
      const route = flowRoute(row, flow, rows, label, ended);
      if (route) (row as any).flow_route = route;
    } catch { /* display-only — never fail the read */ }
  }

  /**
   * [#35863] Whether the flow run `runId` has stopped for good, having run
   * `flow`: its status is one of {@link TERMINAL_RUN_STATUSES} and the run's
   * durable body checksum equals `flow`'s (`ranArmedBody`,
   * `./run-body-witness.ts`). `false` when there is no `getRun`, no such run,
   * or a read throws: display-only, so an unreadable run is only ever "not
   * known to have ended", never a failed read.
   */
  private async runHasEnded(runId: string, flow: unknown): Promise<boolean> {
    if (typeof this.automation?.getRun !== 'function') return false;
    try {
      const run = await this.automation.getRun(runId);
      const status = run?.status;
      return !!status && TERMINAL_RUN_STATUSES.has(status) && await this.ranArmedBody(runId, flow);
    } catch {
      return false;
    }
  }

  /**
   * [#35863] Whether run `runId` provably ran `flow`, the body armed now: the
   * content checksum its durable row records equals `flow`'s. The witness and
   * its fail-closed cases live in `./run-body-witness.ts`; "not known" (a run
   * that recorded no checksum, a reader without the two engine reads) is
   * never a guess.
   */
  private ranArmedBody(runId: string, flow: unknown): Promise<boolean> {
    return runRanArmedBody(this.automation, runId, flow);
  }

  async listActions(requestId: string, context: ExecutionContext): Promise<ApprovalActionRow[]> {
    if (!requestId) return [];
    // Tenant gate: ensure the caller can see the parent request before
    // returning its action history. Skipping this would leak history rows
    // across tenants the same way the unscoped list-requests path did.
    const req = await this.getRequest(requestId, context);
    if (!req) return [];
    const rows = await this.engine.find('sys_approval_action', {
      where: { request_id: requestId },
      limit: 500,
      orderBy: [{ field: 'created_at', order: 'asc' }],
      context: SYSTEM_CTX,
    });
    const actions = Array.isArray(rows) ? rows.map(rowFromAction) : [];
    // Timeline display: resolve the PERSON in `actor_id` to a name so the
    // audit trail never shows a raw identifier. The slot the action was taken
    // as travels beside it in `acted_as`, as stored — the "acting as" half of
    // the line (#21411). The reassign hand-off parties (#4365) are slot
    // addresses, not people, and resolve through the same batch only where an
    // address names an account: a user id, or an email an account carries. A
    // `type:value` literal (a position) is skipped and shows as the address.
    const names = await this.resolveUserNames(
      actions
        .flatMap(a => [a.actor_id, a.reassign_from, a.reassign_to])
        .filter(id => id && !id.includes(':')),
    );
    for (const a of actions as any[]) {
      const n = a.actor_id ? names.get(String(a.actor_id)) : undefined;
      if (n) a.actor_name = n;
      const fromName = a.reassign_from ? names.get(String(a.reassign_from)) : undefined;
      if (fromName) a.reassign_from_name = fromName;
      const toName = a.reassign_to ? names.get(String(a.reassign_to)) : undefined;
      if (toName) a.reassign_to_name = toName;
    }
    await this.localizeActionRows(actions as unknown as Array<Record<string, unknown>>, context);
    return actions;
  }

  /**
   * The text a reader reads on an approval action row, in the reader's
   * language: the ONE render both doors serve an action row by — the
   * approvals door's timeline ({@link listActions}) and [#37531] the generic
   * data door (`action-locale-middleware.ts`: Setup's Approval Actions list,
   * the action's record page, the export).
   *
   *  - `step_label`, where the row carries the column: the step's label from
   *    the reader's pack (`flows.<flow>.approvals.<step_name>.label`, the key
   *    the request's own labels are picked by), the flow named by the parent
   *    request's `process_name`;
   *  - the `comment` of a system row (no actor) that is a note the platform
   *    wrote: [#25576] the administrators' routing note, [#25573] the
   *    submitter exclusion note and the no-approver note, each stored as data
   *    on the request's node-config snapshot and naming the row it explains;
   *    [#37531] the record-deleted cancellation, re-composed from the
   *    request's `cancel_reason`, `object_name` and `record_id`
   *    (`record-deleted-cancel-note.ts`).
   *
   * In place, a read, never a write. A text nothing is picked for keeps the
   * stored value: no locale or no `i18n` service, a parent request that is
   * gone, a row the request carries no note for (a comment a person wrote is
   * never one), or a pack without the sentence. The parent requests are read
   * as the system for their label facts alone; the rows were already narrowed
   * to the reader by the door that read them.
   */
  async localizeActionRows(rows: Array<Record<string, unknown>>, context: ExecutionContext): Promise<void> {
    const isSystemRow = (row: Record<string, unknown>): boolean => row.actor_id == null || row.actor_id === '';
    const wantsStep = (row: Record<string, unknown>): boolean =>
      'step_label' in row && typeof row.step_name === 'string' && row.step_name !== '';
    const wantsNote = (row: Record<string, unknown>): boolean =>
      isSystemRow(row) && (row.action === 'comment' || row.action === 'cancel') && typeof row.id === 'string';
    const targets = rows.filter((row) => row && typeof row === 'object'
      && typeof row.request_id === 'string' && row.request_id !== '' && (wantsStep(row) || wantsNote(row)));
    if (targets.length === 0) return;
    const labels = this.readerLabels(context);
    if (!labels) return;

    const requestIds = [...new Set(targets.map((row) => String(row.request_id)))];
    const found = await this.engine.find('sys_approval_request', {
      where: { id: requestIds.length === 1 ? requestIds[0] : { $in: requestIds } },
      fields: ['id', 'process_name', 'node_config_json', 'cancel_reason', 'object_name', 'record_id'],
      limit: requestIds.length,
      context: SYSTEM_CTX,
    });
    const requests = new Map<string, any>();
    for (const r of Array.isArray(found) ? found : []) if (r?.id != null) requests.set(String(r.id), r);

    /** Each request's notes, keyed by the action row each one explains. */
    const notes = new Map<string, (positionLabel: (name: string) => string | undefined) => string | undefined>();
    const positions = new Set<string>();
    for (const r of requests.values()) {
      const snapshot = parseJson<unknown>(r.node_config_json, undefined);
      const rescue = adminRescueNoteOf(snapshot);
      if (rescue) {
        for (const name of adminRescuePositions(rescue)) positions.add(name);
        notes.set(rescue.action_id, (label) => adminRescueNoteText(rescue, labels.sentence, label));
      }
      const exclusion = submitterExclusionNoteOf(snapshot);
      if (exclusion) notes.set(exclusion.action_id, () => submitterExclusionNoteText(exclusion, labels.sentence));
      const noApprover = noApproverNoteOf(snapshot);
      if (noApprover) {
        for (const name of noApproverPositions(noApprover)) positions.add(name);
        notes.set(noApprover.action_id, (label) => noApproverNoteText(noApprover, labels.sentence, label));
      }
    }
    const positionLabels = positions.size > 0 ? await this.notePositionLabels([...positions], labels) : new Map<string, string>();
    const positionLabel = (name: string): string | undefined => positionLabels.get(name);

    for (const row of targets) {
      const request = requests.get(String(row.request_id));
      if (!request) continue;
      if (wantsStep(row)) {
        const flow = flowNameOfProcess(request.process_name);
        const stepLabel = flow ? labels.stepLabel(flow, String(row.step_name)) : undefined;
        if (stepLabel) row.step_label = stepLabel;
      }
      if (!wantsNote(row)) continue;
      let text: string | undefined;
      if (row.action === 'comment') {
        text = notes.get(String(row.id))?.(positionLabel);
      } else if (request.cancel_reason === RECORD_DELETED_CANCEL_REASON
        && typeof request.object_name === 'string' && request.object_name
        && request.record_id != null && request.record_id !== '') {
        const object = String(request.object_name);
        text = recordDeletedCancelNoteText(
          { object: labels.objectLabel(object) ?? object, record: String(request.record_id) },
          labels.sentence,
        );
      }
      if (text) row.comment = text;
    }
  }

  /**
   * [#35418] The label a reader reads each of `positions` by: the reader's
   * language pack (`positions.<name>.label`), else the position's declared
   * `label` ({@link ApprovalServiceOptions.positionLabelSource}). A position
   * neither answers is left out, and the note names it by its name. Display
   * only: a failed read leaves the name standing, never fails the read.
   *
   * [#36308] With no `labels` (a caller who asked in no language, or the
   * submitter's notice, whose pack half is rendered per recipient at
   * delivery) only the declared label is read. The one resolver for every
   * door that names a no-approver slot.
   */
  private async notePositionLabels(
    positions: readonly string[],
    labels: ReaderLabels | undefined,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const name of positions) {
      let label = labels?.positionLabel(name);
      if (!label && this.positionLabelSource) {
        try {
          const declared = await this.positionLabelSource(name);
          if (typeof declared === 'string' && declared.trim()) label = declared;
        } catch { /* display-only — the name stands */ }
      }
      if (label) out.set(name, label);
    }
    return out;
  }

  /**
   * `IFileAccessDelegate` — may this caller download a decision attachment?
   * (ADR-0104 D3 wave 2; declared by `sys_approval_action.fileAccessDelegate`.)
   *
   * A file referenced by `sys_approval_action.attachments` is owned by that
   * audit row, so the storage service would otherwise authorize the download by
   * testing whether the caller can READ the row. It cannot: `sys_approval_action`
   * is deliberately closed to ordinary approver positions, so that test denies
   * the very approver the attachment was filed for.
   *
   * The rule that actually governs seeing a decision is the one `listActions`
   * applies — can the caller see the PARENT REQUEST? — so this reuses it
   * exactly, rather than inventing a second, looser rule for the bytes. Fails
   * closed on any error.
   */
  async authorizeFileRead(actionId: string, context: ExecutionContext): Promise<boolean> {
    if (!actionId) return false;
    try {
      // [#22589] The row's request, read the way the generic door's gate on
      // this table reads it for a by-id read — `findChildRequestId`, shared.
      const requestId = await findChildRequestId(this.engine, 'sys_approval_action', actionId);
      if (!requestId) return false;
      // Same gate as listActions: visibility of the decision's parent request.
      return !!(await this.getRequest(requestId, context));
    } catch {
      return false;
    }
  }

  /**
   * `ObjectSchemaReadDelegate` — may this caller, whom the object read check
   * refuses, be served the DEFINITION of `sys_approval_request` or
   * `sys_approval_action`? (ADR-0106 as amended by ruling record 6787890900;
   * exception by maintainer decision 6840464379; declared by both objects'
   * `schemaReadDelegate`.)
   *
   * Both objects are closed on the data side on purpose, and their rows reach
   * a member only through this service's door. The request page that door
   * links to needs both definitions to render, so the callers the door serves
   * a request to are the callers who need them: this answers by the door's
   * own rule, asked without a named request: does the door serve the caller
   * at least one request? The participant rule `getRequest` and
   * `listActions` apply ({@link participantProbes}, which
   * {@link visibleRequestIds} reads), asked for one row rather than the id
   * set ({@link servesAnyRequest}), then the door's own row read
   * inside the caller's organization ({@link findRequestRow}'s scope): the
   * already-acted probe is not organization-scoped, so an id it collects in
   * another organization is one the door would not serve here, and must not
   * count. That admits a current approver, the submitter, a past actor, and
   * the override holder; a member party to no request in their organization
   * is refused and keeps the absent answer.
   *
   * The record-reader tier is not asked: it is evaluated only against a named
   * record, and a definition read names none.
   *
   * Any other object name is refused: any object may name this service, and
   * the service speaks only for its own two. Seeing a definition confers
   * nothing: the rows stay behind this service's door and the data door's
   * read check. Errors propagate (the outlet answers them as its 5xx fault);
   * a failed visibility probe already reads as "nothing collected".
   *
   * One answer per request: both objects ask the same question of the same
   * caller, and an object list asks it for both, so the verdict is kept for
   * the life of the context object the outlet resolved for this request.
   */
  async authorizeSchemaRead(objectName: string, context: ExecutionContext): Promise<boolean> {
    if (!SCHEMA_READ_DELEGATED_OBJECTS.has(objectName)) return false;
    if (context === null || typeof context !== 'object') return this.servesAnyRequest(context);
    let verdict = this.schemaReadVerdicts.get(context);
    if (!verdict) {
      verdict = this.servesAnyRequest(context);
      this.schemaReadVerdicts.set(context, verdict);
    }
    return verdict;
  }

  /**
   * {@link authorizeSchemaRead}'s question, asked once: does the door serve
   * this caller any request?
   *
   * An existence question, so it is asked as one: the participant rule's
   * reads ({@link participantProbes}, the rule {@link visibleRequestIds}
   * applies) each fetch at most ONE row, and a hit is confirmed by one row
   * read of its request in the caller's organization — never the id windows
   * the door collects. Every hidden-object list read by a member asks this,
   * so its cost must not grow with the approval history: each probe is an
   * equality read on an indexed column (`sys_approval_approver`'s
   * `approver`, `sys_approval_request`'s `submitter_id`,
   * `sys_approval_action`'s `actor_id` / `acted_as`).
   *
   * The already-acted probe, which the door scopes on the request row, is
   * scoped here on the action row's own `organization_id` — stamped from its
   * request's organization by every writer, and moved with it by the
   * organization backfill — so the one row it fetches is one from this
   * organization. Asked under no organization, nothing is scoped, as on the
   * door.
   *
   * Errors as on the door: a failed participant probe reads as "nothing
   * collected" (logged, never widened), a failed request read propagates.
   */
  private async servesAnyRequest(context: ExecutionContext): Promise<boolean> {
    // `organizationId` is not on the envelope — see isOverrideActor().
    const tenantOrg = (context as any)?.organizationId ?? context?.tenantId ?? null;
    if (this.isOverrideActor(context, tenantOrg)) return true;
    const who = await this.actingCaller(context);
    // A tokenless/anonymous caller participates in nothing. Fail closed.
    if (!who) return false;
    for (const probe of this.participantProbes(who, tenantOrg)) {
      const where = tenantOrg && !probe.orgScoped ? { ...probe.where, organization_id: tenantOrg } : probe.where;
      let hit: unknown;
      try {
        const rows = await this.engine.find(probe.object, {
          where, fields: [probe.key], limit: 1, context: SYSTEM_CTX,
        });
        hit = Array.isArray(rows) ? rows[0]?.[probe.key] : undefined;
      } catch (err) {
        // Never widen on error, and ask no further fact: the door's probe
        // stops collecting at the first failure too.
        this.logger?.warn?.('[approvals] participant-visibility probe failed', {
          error: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
      if (hit == null) continue;
      // The submitter probe reads the request row itself, in the organization.
      if (probe.object === 'sys_approval_request') return true;
      const requestWhere: any = { id: String(hit) };
      if (tenantOrg) requestWhere.organization_id = tenantOrg;
      const requests = await this.engine.find('sys_approval_request', {
        where: requestWhere, fields: ['id'], limit: 1, context: SYSTEM_CTX,
      });
      if (Array.isArray(requests) && requests.length > 0) return true;
    }
    return false;
  }
}
