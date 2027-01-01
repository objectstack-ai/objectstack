// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { createHash, randomBytes } from 'node:crypto';
import {
  APPROVAL_BRANCH_LABELS,
  canonicalApproverType,
  normalizeDecisionOutputs,
  type ApprovalNodeConfig,
} from '@objectstack/spec/automation';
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
import { isObjectAbsentError, keysetWalk, readerTextLocale } from '@objectstack/types';
import type {
  IApprovalService,
  ApprovalRequestRow,
  ApprovalActionRow,
  ApprovalDecisionAdmission,
  ApprovalDecisionInput,
  ApprovalDecisionResult,
  ApprovalRecallInput,
  ApprovalRecallResult,
  ApprovalSendBackInput,
  ApprovalSendBackResult,
  ApprovalResubmitInput,
  ApprovalResubmitResult,
  ApprovalRestoreOutcome,
  ApprovalStatus,
  ResumeFailureReport,
} from '@objectstack/spec/contracts';
// [#7135] The full `resolveAuthzContext` envelope — what `IApprovalService`
// declares for every one of these context parameters since commit aa4b90d9a (the
// full-envelope ruling: enforcement adjudicates on the whole envelope, never a per-site
// subset). Annotating the implementation with the retired six-field shape is
// what forced this file to cast its way out of its own contract to read
// fields the caller had already supplied.
import type { ExecutionContext } from '@objectstack/spec/kernel';
import {
  continuationDelegationOf,
  decisionDelegationOf,
  delegatedContinuationRefusal,
  deletionDelegationOf,
  refuseDelegatedMoveOfAnotherPersonsRun,
  refuseDelegatedSendBack,
  requestDelegationOf,
} from './approval-service/decision-delegation.js';
import { deciderCredentialOf, deciderCredentialOfJournal, withDeciderCredential } from './approval-service/decider-credential.js';
import {
  AGENT_CHAIN_ENDED_KEY, decisionEndsRequestChain, requestAgentChain, sendBackChainEnd, stampRequestAgentChain, withAgentChain,
} from './approval-service/agent-chain-carry.js';
import { DecisionAdmissions } from './decision-admission.js';
import type { IWorkCalendarService } from '@objectstack/spec/contracts';
import type { EngineQueryOptions, ObjectCapabilitiesParsed } from '@objectstack/spec/data';
// [#11993] The SANCTIONED renderer for OPERATION-level refusal copy. The
// Operation Message Catalog is the ONE seat for these sentences — its own
// header bars both a package-local string table and a second rendering
// mechanism for a second producer, and commit aa5994e17 landed this service's key
// (`approval_recall_not_submitter`) into it ahead of this consumer half.
import { renderOperationMessage, type ValidationMessageTranslator } from '@objectstack/spec/system';
import {
  admitsOrganizationRecord,
  carryAdmittedSession,
  suppliedBy,
  type ValueSupplier,
  omitInternalFieldsFromWriteResponse,
  readAccountRow,
} from '@objectstack/core';
// The ONE equivalence between a slot address and the caller's identity — read
// by the acting path, the "My Pending" filter, the participant gate, the
// decision methods' slot test and `can_act` alike (`approver-address.ts`).
import {
  actingAddresses,
  actorAddresses,
  addressedPosition,
  equivalentApproverAddresses,
  heldPositionAt,
  heldSlot,
  isPlatformAdminAddress,
  withoutPlatformAdminAddress,
  slateNamesAPerson,
  type ActingCaller,
} from './approver-address.js';
import { labelOrMachineName } from './display-labels.js';
import { flowHostsChildRuns, flowRoute, type RouteFlowGraph } from './approval-route.js';
import {
  ADMIN_RESCUE_NOTE_SNAPSHOT_KEY,
  adminRescueNoteText,
  adminRescueReason,
  slatePositions,
  type AdminRescueNote,
} from './admin-rescue-note.js';
import {
  SUBMITTER_EXCLUSION_NOTE_SNAPSHOT_KEY,
  submitterExclusionNoteText,
  type SubmitterExclusionNote,
} from './submitter-exclusion-note.js';
import {
  NO_APPROVER_NOTE_SNAPSHOT_KEY, noApproverNotesOf,
  namesNoOneBut,
  noApproverNoteText,
  noApproverNotice,
  noApproverPositions,
  noApproverSlots,
  noApproverWho,
  remindThrottledUserMessage,
  submitterRefusalUserMessage,
  type NoApproverNote,
  type SubmitterApprovalRefusal,
} from './no-approver-note.js';
import {
  reassignAlreadyPendingUserMessage, reassignSubmitterRefusalUserMessage, reassignUserExcludedUserMessage,
  type ReassignSubmitterRefusal,
} from './reassign-refusal-user-message.js';
import { RECORD_DELETED_ABANDON_REASON, RECORD_DELETED_CANCEL_REASON, recordDeletedCancelNoteText } from './record-deleted-cancel-note.js';
import {
  flowNameOfProcess,
  localizeRequestLabels,
  negotiatedReaderLocale,
  type ReaderLabelI18n,
  type ReaderLabels,
} from './reader-locale-labels.js';
import type { SlotLabelSource } from './display-label-backfill.js';
import { asApprovalWrite } from './app-automation-hold.js';
import { declaresClosedStates, passageRequestsFor, recordsHeldByLockingApproval } from './lifecycle-hooks.js';
import { WITHHELD, type FieldVisibilitySource, type SnapshotFieldAnswer } from './payload-redaction.js';
import { APPROVAL_REQUEST_CHILD_OBJECTS, type RequestVisibilitySource } from './request-read-gate.js';
import {
  detailRowHeldByLockingApproval, detailRowsHeldByLockingApproval,
  recordHeldByLockingApproval,
} from './lifecycle-hooks.js';
import { PendingApproverReadGrantSource, type PendingApproverReadGrants } from './pending-approver-read-grant.js';
// The ADR-0043 pages — the ONE copy of their text, rendered by the plugin's
// self-hosted mount and by `handleActionPage` alike.
import { renderConfirmPage, renderResultPage } from './action-link-pages.js';
import { closedValuesOf, judgeApprovalOpening, type OpeningFlow } from './approval-opening-check.js';
import { approvalStepLabels, flowBodyReadable, openBranchAtEnd, openBranchWhy, runFlowBody } from './approval-fanout-judge.js';
import { gapsAreAboutTheField, openingRefusalText } from './approval-opening-refusal.js';
import {
  closeRequestForEndedRun,
  closeReturnedRequestForEndedRun,
  type EndedRunCloseAnswer,
  type EndedRunStatus,
} from './approval-ended-run-close.js';
import {
  APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY, APPROVER_ORIGINS_SNAPSHOT_KEY, approverOriginsOnSlate,
  originLabelsFor,
} from './approver-origins.js';
import {
  approvalMessageKey,
  approvalNotificationText,
  type ApprovalSubjectParams,
} from './approval-notification-text.js';
import { enMessages, type ApprovalMessageId } from './translations/messages.js';
import type {
  ApprovalClock,
  ApprovalEngine,
  ApprovalMessagingSurface,
  ApprovalResumeSurface,
  ApprovalServiceOptions,
  ApproverQueueSource,
  ObjectReadAdmissionSource,
} from './approval-service/options.js';
import {
  ESCALATION_ENABLED_FLIP_CUTOFF_MS,
  REMIND_COOLDOWN_MS,
  SLA_ACTOR_ID,
} from './approval-service/sla-constants.js';
import {
  ACTION_PAGE_PATH,
  ACTION_TOKEN_TTL_MS,
  actionPageResponse,
  actionRedemptionPage,
  type ActionTokenOutcome,
  approveNeedsOutputs,
  type ConfirmPageApproverName,
  confirmPageApproverName,
  isDecisionRefusal,
  rejectReasonIssues,
} from './approval-service/action-page.js';
import {
  actingUserId,
  actsAsSubmitter,
  delegationMembersOf,
  impersonatorOf,
  overrideApprovesOwnRequest,
  recordedActor,
  slotsName,
} from './approval-service/actors.js';
import {
  ADMIN_RESCUE_GROUP,
  type OooSubstitution,
} from './approval-service/approver-directory.js';
import { isWithdrawnRequestFlow } from './approval-service/package-scoped-refusal.js';
import {
  type ApprovalContinuationResult,
  classifyStrandedRunState,
  CONTINUATIONS_A_STATUS_CAN_ISSUE,
  refineFailedRunState,
  STRANDABLE_REQUEST_STATUSES,
  STRANDED_CONTINUATION_KEY,
  type StrandedApprovalRequest,
  type StrandedContinuationSignal,
  type StrandedRunState,
  TERMINAL_RUN_STATUSES,
  releaseDeadReviseWindows,
} from './approval-service/run-liveness.js';
import {
  ABANDONED_APPROVAL_TOPIC,
  ABANDONED_KEY,
  OUTCOME_HELD_KEY,
  OUTCOME_REFUSED_KEY,
  OUTCOME_WRITTEN_KEY,
  FLOW_NOT_CONTINUED_TOPIC,
  LATER_STEP_NOT_OPENED_KEY,
  MIRRORED_REQUEST_STATUSES,
  type MirrorRefusal,
  type MirrorRequestRef,
  REFUSED_MIRROR_TOPIC,
  STATUS_NOT_MIRRORED,
} from './approval-service/status-mirror.js';
import {
  ADVANCING_RUN_STATUSES,
  type ChildRunRef,
  childOfCorrelation,
  childRunsOf,
  instantOf,
  loggedAfterEnd,
  MAX_RUNS_READ_PER_APPROVAL,
  REACHED_AN_END,
  RECONCILER_AGE_BOUND_MS,
  type RunStepRead,
  stepLogCut,
  stopOf,
} from './approval-service/run-step-log.js';
import { parseJson } from './approval-service/parse-json.js';
import {
  heldReadingsAtOpening,
  heldReadingsAtSendBack,
  heldReadingsAtWindowClose,
  sameHeldValue,
  storedHeldReadings,
} from './approval-service/held-readings-store.js';
import {
  excludedUserFields, excludedUserIdsOf, excludedUserIdsShown, readExcludedUsers, slotsOfUsers, type ExcludedUsersDeps,
} from './approval-service/excluded-users.js';
import {
  APPROVALS_ASKED_SNAPSHOT_KEY, approvalsAskedAfter, fillPlaces, groupNeeds, openPlacesOf, quorumNeed, STAND_INS_SNAPSHOT_KEY,
  type CountedStep,
} from './approval-service/excluded-places.js';
import { ApprovalActors } from './approval-service/approval-actors.js';
import { ApproverHolders } from './approval-service/approver-holders.js';
import { BY_COMPANY_SNAPSHOT_KEY, groupedBy, subjectOfRequest, type ApprovalSubject } from './approval-service/approver-company-levels.js';
import { ESCALATION_NOT_APPLIED, reresolvePositionSteps, type PositionStepSource } from './approval-service/approver-reresolution.js';
import { linkMayDecideFor, personOfLinkSlot } from './approval-service/action-link-slot.js';
import { approvalOrgScope, type ApprovalOrgScope } from './approval-service/organization-scope.js';
import { ApproverResolver } from './approval-service/approver-resolver.js';
import { ApprovalRuns } from './approval-service/approval-runs.js';
import { ApprovalDisplay } from './approval-service/approval-display.js';
import { noteRequestOfActionRow } from './approval-activity-feed.js';
import { ApprovalNotifier } from './approval-service/approval-notifier.js';
import { leftToOthers, putBackGround, snapshotBeforeOverlap, unapprovedChange, type LeftToOthers } from './approval-service/late-outcome.js';
import { handedOnSnapshot, holdersStillAsked, openGroupsOf, settleHandedSlots, type SlotSnapshot } from './approval-service/approver-groups.js';
import { hasOpenRequest } from './approval-service/overlapping-approvals.js';
import { NewerApprovalDecidedError, newerApprovalOnRecord } from './approval-service/newer-approval.js';
import { judgeResumingFlow, type ResumingRun } from './approval-service/flow-after-approval.js';
import { platformLineId, platformLines } from './approval-service/platform-lines.js';
import { ApprovalStoppedError, isStopped, settleStoppedApproval, stopBeforeOpening, type StopHost } from './approval-service/stopped-approval.js';
import {
  restoreFieldsOfOutcome,
  restoreOutcomeNarrowedTo,
  type RestoreFieldOutcomes,
  restorePriorValues,
  restorePutBackNothing,
  restoreRefusalCauseOfNote,
  restoreRefusedRuleOfNote,
  storedRestoreFields,
  RESTORE_OUTCOME_COLUMN,
  type RestoreAt,
} from './approval-service/prior-values-restore.js';
import { noticeRefusedRestore } from './approval-service/restore-refused-notice.js';
import { supersededIds, supersededReturnedIds } from './approval-service/superseded.js';
import { withoutLaterStepOpening } from './approval-service/later-step-opening.js';
import {
  CLAIM_ATTEMPTS, LostTransitionClaim, REQUEST_ID_PREFIX, claimTransition, recordClaimedAction, retriedDoor,
  type TransitionClaim, type TransitionHost,
} from './approval-service/request-transition.js';
import {
  attachCanRecallAsEditor, recordEditorQuestion, requestRowAlone, requestsSeenAsRecordEditor, type RecordEditorQuestion,
} from './approval-service/record-editor-recall.js';
import { askedToSendBack, attachCanSendBack, sendBackNodeOf } from './approval-service/send-back-offer.js';
import { BranchMissingError, WAITING_REQUEST_FLOW } from './approval-service/decision-branch.js';
import {
  type ApprovalJudgement,
  type ApprovalRunRead,
  BLIND,
  KEEP_RUNS_READ_ATTEMPTS,
  type keptAsEnded,
  noRunsFound,
  passedWithNoRow,
  RUNS_READ_KEY,
  type RunsRead,
  runsReadAfter,
  runsReadOf,
  sameRunsRead,
  stoodState,
} from './approval-service/runs-read.js';
import {
  abandonedNoteText,
  declaredOptionValues,
  holdsDeclaredValues,
  isMarked,
  outcomeNotWrittenNoteText,
  refusedMirrorNoteText,
  type StampedNode,
  stampOf,
  standsBetweenSteps,
} from './approval-service/between-steps.js';
import {
  approvalNotice,
} from './approval-service/notice.js';
import { teamOrganizationOf, uid } from './approval-service/ids.js';
import {
  DECISION_OUTPUT_VALUE_NOUN, DECISION_OUTPUTS_BY_KEY, isBlankDecisionOutput, outputSuppliersOf, outputSuppliersWith,
} from './approval-service/decision-outputs.js';
import {
  PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY,
  pendingSlateOf,
  platformAdminSlotOpened,
  reassignRefusedUserIdOf,
  reassignRefusedUserIdsOf,
  rowFromAction,
  rowFromRequest,
  stepExcludesSubmitter,
} from './approval-service/rows.js';
import { type ParticipantProbe, SCHEMA_READ_DELEGATED_OBJECTS } from './approval-service/read-doors.js';
import {
  addressOfEntry,
  indexEntriesOf,
  namedApproversOnly,
  namedApproversRefusal,
  NO_NAMED_APPROVER_FACTS,
  someoneCanDecide,
  STANDBY_SNAPSHOT_KEY,
  standbyEntry,
  standbySlateOf,
  decidingSlateOf,
  handingOnOf,
  HANDING_ON_SNAPSHOT_KEY,
  withReceiverDeciding,
  type NamedApproverFacts,
} from './approval-service/named-approvers.js';
import {
  filterAsksForPlatformSlot,
  foldOwnApproverId,
  platformSlotReach,
  platformSlotReachesRequest,
  widenOrgScope,
  withReach,
} from './approval-service/platform-slot-reach.js';
import { RECORD_DELETE_CANCEL_LIMIT } from './approval-service/limits.js';
import type { ApprovalNodeAutoOutcome, ApprovalRecordRun, ApprovalRootRun } from './approval-service/node-runs.js';
import { type RunStepRecord, runStoredLabel } from './approval-service/run-step-record.js';
import { stepLineBody } from './approval-service/waiting-run-body.js';
export {
  HISTORY_STEPS_KEPT,
  MAX_RUNS_READ_PER_APPROVAL,
  RECONCILER_AGE_BOUND_MS,
} from './approval-service/run-step-log.js';
export { RUN_STATUS_LIVENESS, REQUEST_STATUS_STRANDABILITY } from './approval-service/run-liveness.js';
export type {
  StrandedRunState,
  StrandedContinuationSignal,
  ApprovalContinuationResult,
  StrandedApprovalRequest,
} from './approval-service/run-liveness.js';
export {
  REMIND_COOLDOWN_MS,
  ESCALATION_JOB_NAME,
  ESCALATION_SCAN_INTERVAL_MS,
  SLA_ACTOR_ID,
  ESCALATION_ENABLED_FLIP_CUTOFF_MS,
} from './approval-service/sla-constants.js';
// The collaborator surfaces and the options bag live in their own leaf module;
// every name this file exported before is still exported from here.
export type {
  ApprovalEngine,
  ObjectReadAdmission,
  ObjectReadAdmissionSource,
  ApprovalClock,
  ApprovalResumeSurface,
  ApprovalMessagingSurface,
  ApprovalBuiltinTemplate,
  ApprovalServiceOptions,
  ApproverQueueSource,
} from './approval-service/options.js';
export { ACTION_TOKEN_TTL_MS, actionRedemptionPage } from './approval-service/action-page.js';
export type { ActionTokenOutcome } from './approval-service/action-page.js';
export { ApproverDirectoryUnreadableError } from './approval-service/approver-directory.js';
export type { ApproverExpressionContext } from './approval-service/approver-directory.js';
export type { ApprovalRootRun, ApprovalRecordRun, ApprovalNodeAutoOutcome } from './approval-service/node-runs.js';
// ADR-0157 (D2, D9) cites the wall-clock deadline as this file's `slaDueAt`:
// it lives in its leaf module and is re-exported here, where the sweep and the
// `sla_due_at` read projection reach it through `ApprovalService.slaDeadline`.
export { slaDueAt } from './approval-service/sla-due.js';
// ADR-0162 cites the stored-label rule beside this file's `runStepRecord` as
// `#runStoredLabel`: it lives in its leaf module and is re-exported here, where
// the class names a run's route and steps with it.
export { runStoredLabel } from './approval-service/run-step-record.js';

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

/** What a participant probe reads beside the request id: whom the row names, and the organization of a slot. */
const PROBE_SLOT_COLUMNS: Record<ParticipantProbe['object'], readonly string[]> = {
  sys_approval_approver: ['approver', 'organization_id'],
  sys_approval_request: [],
  sys_approval_action: ['actor_id', 'acted_as', 'organization_id'],
};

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
 * [ADR-0117 D6] Each service's own second look-up of the pending position steps
 * of an organization that has several companies now, for the hook and the boot
 * pass (`approvals-plugin.ts`). In-package only, as {@link SLOT_LABELS} is.
 */
const POSITION_STEPS = new WeakMap<ApprovalService, PositionStepSource>();

/** [ADR-0117 D6] What the plugin asks when the companies change, and at start. */
export function positionStepSourceOf(service: ApprovalService): PositionStepSource {
  const source = POSITION_STEPS.get(service);
  if (!source) throw new Error('positionStepSourceOf: not an ApprovalService instance');
  return source;
}

/**
 * [#42846] Each service's own reader of an action link's approver name, for the
 * self-hosted mount (`approvals-plugin.ts`, `mountActionPages`), so it names
 * the approver as {@link ApprovalService.handleActionPage} does. In-package
 * only, as {@link SLOT_LABELS} is.
 */
const CONFIRM_PAGE_APPROVER_NAMES = new WeakMap<ApprovalService, ConfirmPageApproverName>();

/** [#42846] The approver-name reader the self-hosted action pages use for `service`. */
export function confirmPageApproverNameOf(service: ApprovalService): ConfirmPageApproverName {
  const read = CONFIRM_PAGE_APPROVER_NAMES.get(service);
  if (!read) {
    throw new Error('[approvals] no approver name source is registered for this ApprovalService instance');
  }
  return read;
}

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

/**
 * [#39155] The timeline line an SLA auto-decision that was not applied leaves
 * after its `escalate` marker: the configured action, the reason the decision
 * was refused (the failure's own sentence, its machine code prefix dropped),
 * and what the sweep did instead, worded as the `reassign` fallback's.
 */
function autoDecisionNotAppliedText(action: string, failure: unknown): string {
  const raw = String((failure as { message?: unknown } | null)?.message ?? failure ?? '').trim();
  const reason = raw.replace(/^[A-Z][A-Z_]*:\s*/, '') || 'the decision failed before it was recorded.';
  const sentence = /[.!?。！？]$/.test(reason) ? reason : `${reason}.`;
  return `SLA escalation ${action} — not applied: ${sentence} The pending approvers were kept and notified.`;
}

export class ApprovalService implements IApprovalService, ObjectSchemaReadDelegate {
  private readonly engine: ApprovalEngine;
  private readonly clock: ApprovalClock;
  private readonly logger?: ApprovalServiceOptions['logger'];
  /** [#42744] What every door claims a request's transition through. */
  private readonly transitions: TransitionHost;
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
  /** The returned requests whose run the dead-run sweep that last read them found gone ({@link releaseDeadReviseWindows}). Per process: a restart costs one more sweep. */
  private readonly runsGoneBefore = new Set<string>();
  /** Where the dead-run sweep's walk over the marked requests stopped ({@link returnedRequestsToSweep}). */
  private returnedScanCursor: string | null = null;
  private tenancyPosture?: () => string | undefined;
  /**
   * The field-visibility slot ({@link attachFieldVisibility}), asked on every
   * read; `undefined` while nothing is attached.
   */
  private fieldVisibility?: () => FieldVisibilitySource | undefined;
  /** [#23637] Lazily-resolved object-level read admission ({@link attachObjectReadAdmission}). */
  private objectReadAdmission?: ObjectReadAdmissionSource;
  /** [#11993] Lazily-resolved deployment i18n lookup for refusal copy. */
  private messageTranslator?: () => ValidationMessageTranslator | undefined;
  /** [decision 6840464379] {@link authorizeSchemaRead}'s verdict, kept per request context. */
  private readonly schemaReadVerdicts = new WeakMap<object, Promise<boolean>>();
  /** [#24863] Lazily-resolved `i18n` service for the reader-locale display labels. */
  private i18nServiceSource?: () => ReaderLabelI18n | undefined;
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
   * [#26180] The records a pending approver may read: held for the
   * inbound request until an approval or account write ({@link ApprovalService.pendingApproverReadGrants}).
   */
  private readonly pendingApproverReads: PendingApproverReadGrantSource;
  /**
   * Who the caller is, and when a request's SLA falls due: the one
   * {@link ApprovalActors} every door asks. One instance per service, so its
   * per-context platform-administrator memo is shared by every reader.
   */
  private readonly actors: ApprovalActors;
  /**
   * Who holds a group an approver names: the one {@link ApproverHolders}
   * every slot expansion asks. One instance per service.
   */
  private readonly holders: ApproverHolders;
  /**
   * Who an approver slot resolves to around the group reads: the one
   * `ApproverResolver` every slate resolution asks. One instance per
   * service, over the service's one {@link ApprovalService.holders}.
   */
  private readonly resolver: ApproverResolver;
  /**
   * The automation engine's reads around a request's run (its flow's slot,
   * body and package, the armed-body witness, the revise edge and pause a
   * continuation needs, how a refused resume is read) and the resume itself
   * (its pre-flight, the one service-authority resume, the resume of a
   * recorded outcome): the one `ApprovalRuns` every door asks. One instance per service, over the
   * service's own automation slot.
   */
  private readonly runs: ApprovalRuns;
  /**
   * How a request is shown to a reader, the leaves (the fields served and the
   * snapshot redacted to them, a record's title, the names behind ids and
   * slots, an action row, the labels): the one `ApprovalDisplay` every reader
   * asks. One instance per service, over the service's own field-visibility
   * and tenancy-posture slots.
   */
  private readonly display: ApprovalDisplay;
  /**
   * How a request is told to people: the one notification fan-out, the
   * submitter's outcome notice and the action-link pages' inbox link: the one
   * `ApprovalNotifier` every door sends through. One instance per service, over
   * the service's own messaging slot and its one display module.
   */
  private readonly notifier: ApprovalNotifier;
  /** [#46497] What reading the people an `excludeUsersInFields` names needs (`approval-service/excluded-users.ts`). */
  private readonly excludedUsersDeps: ExcludedUsersDeps;

  constructor(opts: ApprovalServiceOptions) {
    this.engine = opts.engine;
    this.excludedUsersDeps = { engine: opts.engine, systemContext: SYSTEM_CTX, logger: opts.logger };
    // [#42744] Each door that moves a request takes effect by a claim on it, and
    // a door whose claim did not land is run again or refused 409 here, so no
    // door handles that in its own body.
    this.transitions = { engine: opts.engine, logger: opts.logger, systemContext: SYSTEM_CTX };
    this.decideNode = retriedDoor(this.transitions, this.decideNode.bind(this));
    this.recall = retriedDoor(this.transitions, this.recall.bind(this));
    this.sendBack = retriedDoor(this.transitions, this.sendBack.bind(this));
    this.resubmit = retriedDoor(this.transitions, this.resubmit.bind(this));
    this.reassign = retriedDoor(this.transitions, this.reassign.bind(this));
    // The late-bound slots are read through getters on every call, so a
    // provider attached after construction (`attachTenancyPosture`) is the one
    // the module asks.
    this.actors = new ApprovalActors({
      engine: opts.engine,
      logger: opts.logger,
      tenancyPosture: () => this.tenancyPosture?.(),
      workCalendar: () => this.workCalendar?.(),
      accountEmail: (userId) => this.callerAccountEmail(userId),
    });
    // The host's one system context is handed over, never declared twice; the
    // queue service is asked through its slot on every call.
    this.holders = new ApproverHolders({
      engine: opts.engine,
      logger: opts.logger,
      systemContext: SYSTEM_CTX,
      ownershipQueues: () => this.ownershipQueues?.(),
      approverIndexCap: ApprovalService.APPROVER_INDEX_CAP,
    });
    // The same system context and the one holders instance are handed over;
    // the clock is asked through its slot on every call (it is assigned below).
    this.resolver = new ApproverResolver({
      engine: opts.engine,
      logger: opts.logger,
      systemContext: SYSTEM_CTX,
      holders: this.holders,
      clock: () => this.clock,
    });
    // The automation slot is asked on every read, so an engine attached after
    // construction (`attachAutomation`) is the one the module reads. The
    // stranded-continuation journal writes under the host's system context, so
    // it stays the host's and the module calls back into it.
    this.runs = new ApprovalRuns({
      automation: () => this.automation,
      logger: opts.logger,
      journalStrandedContinuation: (requestId, signal) => this.journalStrandedContinuation(requestId, signal),
    });
    // The host's one system context is handed over for the display's system
    // reads, never declared twice; the field-visibility and tenancy-posture
    // slots are asked on every read, so a source attached after construction
    // (`attachFieldVisibility`, `attachTenancyPosture`) is the one it reads.
    this.display = new ApprovalDisplay({
      engine: opts.engine,
      logger: opts.logger,
      systemContext: SYSTEM_CTX,
      fieldVisibility: () => this.fieldVisibility?.(),
      fieldVisibilityAttached: () => this.fieldVisibility !== undefined,
      tenancyPosture: () => this.tenancyPosture?.(),
      objectReadAdmission: () => this.objectReadAdmission,
      i18nServiceSource: opts.i18nServiceSource,
      positionLabelSource: opts.positionLabelSource,
    });
    this.recordOrgResolver = createRecordOrganizationResolver(opts.engine);
    this.pendingApproverReads = new PendingApproverReadGrantSource({
      engine: opts.engine,
      isOverrideActor: (context, organizationId) => this.actors.isOverrideActor(context, organizationId),
      accountEmail: (userId) => this.callerAccountEmail(userId),
      logger: opts.logger,
    });
    this.clock = opts.clock ?? { now: () => new Date() };
    this.logger = opts.logger;
    this.automation = opts.automation;
    this.messaging = opts.messaging;
    this.publicBaseUrl = (opts.publicBaseUrl ?? '').replace(/\/$/, '');
    // The host's one system context and the one display module are handed
    // over; the messaging slot is asked on every send, so a surface attached
    // after construction (`attachMessaging`) is the one it sends through.
    this.notifier = new ApprovalNotifier({
      engine: opts.engine,
      logger: opts.logger,
      systemContext: SYSTEM_CTX,
      messaging: () => this.messaging,
      publicBaseUrl: this.publicBaseUrl,
      getConsoleUrl: opts.getConsoleUrl,
      display: this.display,
    });
    this.tenancyPosture = opts.tenancyPosture;
    this.attachFieldVisibility(opts.fieldVisibility);
    this.messageTranslator = opts.messageTranslator;
    this.i18nServiceSource = opts.i18nServiceSource;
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
    CONFIRM_PAGE_APPROVER_NAMES.set(this, (slot) => confirmPageApproverName(this.display, slot));
    POSITION_STEPS.set(this, (organizationId) => reresolvePositionSteps({
      transitions: this.transitions, systemContext: SYSTEM_CTX, holders: this.holders, resolver: this.resolver,
      actors: this.actors, display: this.display, notifier: this.notifier,
      packageOf: async (request) => this.runs.flowPackageOf(await this.runs.requestFlowKey(request)),
      isSatisfied: (cfg, slots, approved) => approved.size > 0
        && this.isApprovalSatisfied(cfg.behavior ?? 'first_response', cfg, slots, cfg.__approverGroups ?? {}, approved),
      syncMovedSlate: (requestId, org, now) => this.syncMovedSlate(requestId, org, now),
      now: () => this.clock.now(),
    }, organizationId));
    SLOT_LABELS.set(this, {
      slotLabels: (slots) => this.display.slotLabels(slots),
      actedAsLabels: (actions) => this.display.actedAsLabels(actions),
    });
    REQUEST_VISIBILITY.set(this, {
      visibleRequestIdsFor: async (context, target) => {
        const scope = this.orgScopeOf(context);
        // The same first questions `visibleRequestIds` asks, asked before the
        // by-id anchor is fetched so the unrestricted answer costs no read.
        if (scope.empty) return new Set<string>();
        if (this.actors.isOverrideActor(context, scope.tenantOrg)) return null;
        let anchor: { object?: string | null; recordId?: string | null } = {
          object: target?.object, recordId: target?.recordId,
        };
        if (!(anchor.object && anchor.recordId)) {
          const requestId = target?.requestId
            || (target?.row ? await findChildRequestId(this.engine, target.row.object, target.row.id) : null);
          if (requestId) {
            const raw = await findRequestRow(this.engine, requestId, scope.tenantOrg);
            anchor = raw ? { object: raw.object_name, recordId: raw.record_id } : {};
          }
        }
        return this.visibleRequestIds(context, scope, anchor);
      },
      // Who reads a request is a member of its organization: the same scope,
      // for the generic door to AND onto the rows it serves.
      organizationsFor: async (context) => {
        const { memberships } = this.orgScopeOf(context);
        return Object.keys(memberships).length ? memberships : null;
      },
      // [#32442] "Waiting on me" for the read gate: the pending-approver index
      // over the caller's acting addresses — the fold `visibleRequestIds`'
      // current-approver probe and `listRequests`' approver filter read. The
      // index holds rows only while a request is pending.
      waitingOnCallerIds: async (context) => {
        const who = await this.actors.actingCaller(context);
        if (!who) return [];
        const scope = this.orgScopeOf(context, who);
        if (scope.empty) return [];
        return (await this.approverRequestIds(actingAddresses(who), scope, who)) ?? [];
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
   * holder ({@link ApprovalActors.isOverrideActor}) may read the one record
   * it is about. Derived from the slate this service resolved, never declared;
   * fenced to the caller's active organization; ends when the step resolves.
   * plugin-sharing ORs the ids into its read filter and names the requests in
   * `explain`. Rejects when a read fails, so the consumer can fail closed.
   * The rules and the cost live in `pending-approver-read-grant.ts`.
   */
  async pendingApproverReadGrants(object: string, context: ExecutionContext): Promise<PendingApproverReadGrants> {
    return this.pendingApproverReads.forObject(object, context);
  }

  /** Attach (or replace) the tenancy posture provider ({@link ApprovalServiceOptions.tenancyPosture}). */
  attachTenancyPosture(provider: () => string | undefined): void {
    this.tenancyPosture = provider;
  }

  /**
   * [#10749] Attach (or replace) the field-visibility authority the payload
   * redaction seam reads. Late-bound: plugin load order does not guarantee the
   * security service exists when this one is constructed.
   *
   * A source, or a resolver asked on every read. A resolver that answers
   * `undefined` says no source is installed, which the seam tells apart from
   * an installed source with no answer for the reader
   * (`resolveReadableSnapshotFields`): the snapshot is served whole on the
   * first and withheld on the second. So a host that means "do not narrow"
   * attaches a resolver answering `undefined`, never a source whose
   * `getReadableFields` answers `undefined`.
   *
   * Attaching anything, a resolver answering `undefined` included, keeps the
   * seam's two per-reader askings that need no source to be asked: a
   * notification resolves each recipient's envelope before titling the record
   * for them, and a free-text search spanning every object does not match
   * inside the snapshot. `undefined` detaches the seam.
   */
  attachFieldVisibility(
    source: FieldVisibilitySource | (() => FieldVisibilitySource | undefined) | undefined,
  ): void {
    this.fieldVisibility = source === undefined
      ? undefined
      : typeof source === 'function' ? source : () => source;
  }

  /**
   * [#23637] Attach (or replace) the resolver of the security service whose
   * object-level read admission (`canReadObject`) is asked before a lookup
   * target is read as the reader (`ApprovalDisplay.admittedTargetObjects`).
   * Resolved on every read, as {@link attachFieldVisibility}'s source is: the
   * security plugin may register after this one.
   *
   * [#46496] The same service's `explain` answers whether a caller may edit a
   * request's record ({@link recordEditorQuestion}).
   */
  attachObjectReadAdmission(source: ObjectReadAdmissionSource | undefined): void {
    this.objectReadAdmission = source;
  }

  /** Attach (or replace) the automation surface used to resume flow runs. */
  attachAutomation(automation: ApprovalResumeSurface): void {
    this.automation = automation;
  }

  /** Tell the log of registered flows whose approval step gives a rejection no path of its own (`ApprovalRuns.noticeRegisteredFlows`). */
  async noticeRegisteredFlows(): Promise<void> {
    await this.runs.noticeRegisteredFlows();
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
   * asked by `decideNode`, `sendBack` and `recall` before their first write.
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
    // [#47514] The reader's own platform language first, a related one the
    // project declares where only that holds the override.
    const ask = translate;
    return renderOperationMessage({ messageKey }, {
      locale,
      translate: ask && ((key, loc, params) => ask(key, readerTextLocale(service, key, loc), params)),
    });
  }

  /**
   * The email `userId`'s own `sys_user` row carries, or `null` — the server's
   * proof of a caller's email, read by `resolveActor`'s named-email arm and by
   * the email half of {@link ApprovalActors.actingCaller}. A failed read
   * answers `null`, so the email arm admits nothing: it fails closed.
   *
   * Read as the system, by the read the caller's own grants are resolved from
   * (`readAccountRow`), so one request asks for the account once.
   * {@link ApprovalActors} reaches it through the `accountEmail` callback the
   * constructor hands it.
   */
  private async callerAccountEmail(userId: string): Promise<string | null> {
    try {
      const row = await readAccountRow(this.engine, userId);
      return row?.email ? String(row.email) : null;
    } catch {
      return null;
    }
  }

  /**
   * Why an approval step may NOT name the platform administrators, or
   * `undefined` when it may (or names no `platform_admin` approver at all, in
   * `approvers`, `fallbackApprovers` or `standbyApprovers`).
   *
   * It may only in the running body of a flow a package ships, when that
   * package came from the deployment's own code: `callerPackageId` is the
   * armed body's package (`ApprovalRuns.flowPackageOf`, the engine's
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
  /** Does one of `lists`, each a step's list of approvers, name the platform administrators? */
  private namesPlatformAdminApprover(...lists: unknown[]): boolean {
    return lists.some((list) => Array.isArray(list)
      && list.some((a) => canonicalApproverType(String((a as { type?: unknown } | null)?.type ?? '')) === 'platform_admin'));
  }

  private platformAdminApproverRefusal(
    config: { approvers?: unknown; fallbackApprovers?: unknown; standbyApprovers?: unknown } | null | undefined,
    callerPackageId: string | null,
  ): string | undefined {
    if (!this.namesPlatformAdminApprover(config?.approvers, config?.fallbackApprovers, config?.standbyApprovers)) return undefined;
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
   * The organisation is the record's, for every actor, which is the reading
   * #24321 applies to a `runAs:'user'` flow's decider. On an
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
   *
   * **The write is its own copy.** A list the field declares as its default is
   * copied for each record it is written to.
   *
   * **The write carries the run's agent chain (ADR-0165 D6).** `agentChain`
   * is the chain of the run the request belongs to, as each caller reads it
   * (`requestAgentChain`), or `undefined` where the run had none or a
   * person's decision ended it (`approval-service/agent-chain-carry.ts`).
   */
  private async mirrorStatusField(
    object: string,
    recordId: string,
    field: string,
    status: string,
    actorId: string | null,
    requestOrg: string | null | undefined,
    agentChain: unknown,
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
      // [ADR-0165 D6] With the run's agent chain, as the caller names it
      // (`approval-service/agent-chain-carry.ts`).
      const context = withAgentChain(
        actorId ? await this.attributedMirrorContext(object, recordId, actorId, requestOrg) : SYSTEM_CTX,
        agentChain,
      );
      // An `expect` compares scalars: a multi-value field is written as before.
      const held = about?.held && !Array.isArray(about.held.value) ? { expect: { [field]: about.held.value as string | null } } : {};
      await this.engine.update(object, { id: recordId, [field]: structuredClone(value) }, {
        ...held, context: asApprovalWrite(
          context, about?.request, status === 'pending' ? 'opening' : about?.outcome && 'outcome',
        ),
      });
      return undefined;
    } catch (err: any) {
      if (about?.held && err?.code === 'CONCURRENT_UPDATE') {
        // The write's own `expect`, not a refusal of the app that carries the same code.
        if (!(await this.stillReads(object, recordId, field, about.held.value))) {
          return { refused: err, message: String(err.message), moved: true };
        }
        if (await about.held.stillOwn?.()) {
          return this.mirrorStatusField(object, recordId, field, status, actorId, requestOrg, agentChain, abandoned, { ...about, held: undefined });
        }
      }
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

  /** Whether the record's `field` reads `value` still. A record that is gone, or cannot be read, does not. */
  private async stillReads(object: string, recordId: string, field: string, value: unknown): Promise<boolean> {
    try {
      const rows = await this.engine.find(object, { where: { id: recordId }, fields: ['id', field], limit: 1, context: SYSTEM_CTX });
      return Array.isArray(rows) && rows.length > 0 && sameHeldValue(rows[0][field], value);
    } catch {
      return false;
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
   *    Beside a newer approval on the record it is written, or not, as
   *    `approval-service/late-outcome.ts` says.
   *  - **abandoned**: a run ended between two steps ({@link abandonApproval}),
   *    or a newer approval was decided on the record before the next request
   *    opened (`approval-service/stopped-approval.ts`).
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
   * An outcome that is held back also waits, in progress and with its mark,
   * for a newer approval on the record that is not over. So where this
   * judgement ends an approval, the older ones that waited for it are judged
   * after it. An abandoned approval waits for none: it has no outcome, and
   * while it reads as approved its values would count as approved.
   *
   * Best-effort and never throws: the door's own action is durable before
   * this runs.
   */
  private async judgeApprovalAfterDoor(
    request: { id?: unknown; object_name?: unknown; record_id?: unknown; root_run_id?: unknown } | null | undefined,
    door: string,
    decided?: { requestId: string; actorId: string | null },
    opts?: { ageBoundMs?: number; by?: ExecutionContext },
  ): Promise<ApprovalJudgement> {
    const answer = await this.judgeApproval(request, door, decided, opts);
    if (answer !== 'in_progress' && answer !== 'undetermined') await this.judgeWaitingApprovals(request, door, opts?.by);
    return answer;
  }

  /**
   * Judge the other approvals whose marks stand on `request`'s record, newest
   * first: one that waited for `request`'s to end can go on now. Nothing is
   * read on an object that declares no `closedStates`, where none waits.
   * Best-effort: what it misses is the reconciler's.
   */
  private async judgeWaitingApprovals(
    request: { id?: unknown; object_name?: unknown; record_id?: unknown; root_run_id?: unknown } | null | undefined, door: string,
    by?: ExecutionContext,
  ): Promise<void> {
    if (request?.object_name == null || request.record_id == null) return;
    const marked = await passageRequestsFor(this.engine as any, String(request.object_name), [String(request.record_id)]);
    const at = (r: any) => new Date(r.created_at).getTime() || 0;
    // Its own approval, where a refused write left its marks, was judged just now.
    const own = marked.find((r) => String(r.id) === String(request.id));
    const seen = new Set<string>([String(request.root_run_id ?? own?.root_run_id ?? '')]);
    for (const r of [...marked].sort((a, b) => at(b) - at(a))) {
      const root = String(r.root_run_id ?? '');
      if (!root || seen.has(root)) continue;
      seen.add(root);
      await this.judgeApproval(r, door, undefined, { by });
    }
  }

  /** One approval's judgement, as {@link judgeApprovalAfterDoor} describes it. */
  private async judgeApproval(
    request: { id?: unknown } | null | undefined,
    door: string,
    decided?: { requestId: string; actorId: string | null },
    opts?: { ageBoundMs?: number; by?: ExecutionContext },
  ): Promise<ApprovalJudgement> {
    const requestId = request?.id != null ? String(request.id) : '';
    if (!requestId) return 'unstamped';
    try {
      const own = await this.engine.find('sys_approval_request', {
        where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
      });
      const row: any = Array.isArray(own) ? own[0] : undefined;
      const stamp = stampOf(row);
      if (!row || stamp === undefined || !row.root_run_id) {
        if (!isStopped(row) || !isMarked(row)) return 'unstamped';
        return await settleStoppedApproval(this.stops, row, [row], opts?.ageBoundMs, opts?.by);
      }

      const approval: any[] = (await this.engine.find('sys_approval_request', {
        where: { root_run_id: row.root_run_id, object_name: row.object_name, record_id: row.record_id },
        orderBy: [{ field: 'created_at', order: 'desc' }],
        limit: 500, context: SYSTEM_CTX,
      })) ?? [];
      // Newest first, so the latest is in the window however many requests
      // the approval has; read oldest first below.
      approval.reverse();
      // Open: a pending request, or a returned one in its revise window (a
      // resubmitted round stays `returned`).
      const latest = approval[approval.length - 1] ?? row;
      // A newer approval took the record as this one was about to open a
      // further request, or as its flow was about to go on after it: its run is
      // ended, and the record's status is not written.
      if (isStopped(latest) && approval.some(isMarked)) {
        return await settleStoppedApproval(this.stops, latest, approval.filter(isMarked), opts?.ageBoundMs, opts?.by);
      }
      if (await hasOpenRequest(this.engine, approval)) {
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
        // The mark of a request that was closed is no decision: whoever closed
        // it, the newest or one a parallel branch opened another beside, has
        // not put the record back yet. Past the age bound nobody is about to.
        const closed = approval.find((r) => r.status === 'recalled' && isMarked(r));
        if (closed) {
          const at = new Date(closed.unjudged_since).getTime();
          if (opts?.ageBoundMs == null || !(this.clock.now().getTime() - at >= opts.ageBoundMs)) return 'in_progress';
          if (!(await this.finishPutBack(closed))) return 'in_progress';
        }
        await this.clearMarks(marked);
        return closed ? 'ended' : 'judged';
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
      if (!holds) {
        if (field && answer === 'finished' && !(await this.endLostHold(latest, approval, field))) return 'finished';
        await this.clearMarks(marked);
        return answer === 'finished' ? 'finished' : 'ended';
      }
      // Read before the first write: a read that fails leaves the marks, and
      // the reconciler tries again.
      const left = await this.leftToOtherApprovals(latest);
      if (answer === 'finished' && left.undecided !== undefined) {
        this.logger?.info?.(
          `[approvals] after ${door}, the outcome of the approval of ${row.object_name}/${row.record_id} waits: a newer approval on the record is not over. `
          + 'Nothing was written; the request keeps its mark and the record stays held until then.',
          { request: latest.id, newer: left.undecided, field },
        );
        return 'in_progress';
      }
      if (answer === 'finished') {
        const newerOnField = left.statusFields.get(field!);
        const change = newerOnField ? undefined : await unapprovedChange({ engine: this.engine, systemContext: SYSTEM_CTX }, latest);
        if (newerOnField || change) {
          const refused = await this.keepOutcomeOffRecord(latest, approval, field!, change ?? { request: newerOnField! });
          if (!refused) {
            if (lastStepStopped !== undefined) await this.reportFlowNotContinued(latest, lastStepStopped, false);
            await this.clearMarks(marked);
          } else await this.noteOutcomeRefused(latest);
          return 'finished';
        }
        const actor = decided && decided.requestId === String(latest.id)
          ? decided.actorId
          : await this.deciderOf(latest);
        const refusal = await this.mirrorStatusField(
          latest.object_name, latest.record_id, field!, String(latest.status), actor,
          latest.organization_id ?? null, requestAgentChain(latest), undefined,
          { request: latest, step: latest.flow_node_id ?? latest.current_step ?? null, outcome: true },
        );
        // [ruling 3 on #37767] The outcome and the administrators' notice in
        // one stroke. A refused write keeps the marks and sends no notice
        // that the flow could not be seen through to its end (the mirror
        // reports its refusal); the pass on which the write lands sends it.
        if (!refusal) {
          if (lastStepStopped !== undefined) await this.reportFlowNotContinued(latest, lastStepStopped, true);
          // One that has ended meanwhile did not open its request since this write.
          if (left.over) await this.noteOn(latest, OUTCOME_WRITTEN_KEY, () => ({ at: this.clock.now().toISOString() }));
          await this.clearMarks(marked);
        } else await this.noteOutcomeRefused(latest);
        return 'finished';
      }
      if (!(await this.abandonApproval(latest, marked, field!, why, left))) return 'in_progress';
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
   * The held-back outcome of `latest`'s approval, which is over, stays off the
   * record: a newer approval was decided on it since (`change` names its
   * request), or the record holds a change that no approval approved
   * (`change.why`). The decision stays on its request, whose timeline says so,
   * and whoever submitted the approval or decided on it is told.
   *
   * In the second case nothing else decides the status field, so it takes what
   * an abandoned approval leaves ({@link mirrorStatusField}), and the record is
   * open, unless `change.statusLeft` says that the field is a newer approval's.
   * No value is put back. Answers the refusal of that write; the marks then
   * stay.
   */
  private async keepOutcomeOffRecord(
    latest: any, approval: readonly any[], field: string, change: { request?: string; why?: string; fields?: readonly string[]; statusLeft?: boolean },
  ): Promise<MirrorRefusal | undefined> {
    const object = String(latest.object_name);
    const recordId = String(latest.record_id);
    const org = latest.organization_id ?? null;
    const step = latest.flow_node_id ?? latest.current_step ?? null;
    if (change.why !== undefined && !change.statusLeft) {
      const refusal = await this.mirrorStatusField(
        object, recordId, field, 'recalled', null, org, requestAgentChain(latest),
        await this.abandonedSnapshot(latest, field), { request: latest, step },
      );
      if (refusal) return refusal;
    }
    const line = outcomeNotWrittenNoteText(
      String(latest.status), change.why ?? `the request '${change.request}' of another approval was decided on the record since.`,
    );
    try {
      if (!(await this.hasTimelineLine(String(latest.id), line))) {
        await this.engine.insert('sys_approval_action', await this.display.actionRow(latest, {
          id: platformLineId(), request_id: latest.id, organization_id: org,
          step_name: step, step_index: 0, action: 'comment', actor_id: null, comment: line,
          created_at: this.clock.now().toISOString(),
        }), { context: SYSTEM_CTX });
      }
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not note on its request timeline that an outcome was not written', {
        request: latest.id, error: err?.message ?? String(err),
      });
    }
    this.logger?.[change.why === undefined ? 'info' : 'warn']?.(`[approvals] ${object}/${recordId}: ${line}`, {
      request: latest.id, newer: change.request, object, record: recordId, field, ...(change.fields?.length ? { changed: change.fields } : {}),
    });
    await this.tellOfLateEnd(latest, [latest.submitter_id, ...await this.decidersOf(approval)],
      'approvalOutcomeNotWrittenTitle', change.why === undefined ? 'approvalOutcomeLeftToNewerBody' : 'approvalOutcomeNotWrittenBody',
      change.fields?.length ? { names: change.fields, body: 'approvalOutcomeNotWrittenFieldsBody' } : undefined);
    return undefined;
  }

  /**
   * The outcome of `latest`'s approval was held back ({@link OUTCOME_HELD_KEY}),
   * and its object no longer closes on `field`: nothing holds the record until
   * it lands any more, so the record may have been edited since. It stays off
   * the record, said as every outcome that does ({@link keepOutcomeOffRecord}).
   * Answers whether the marks can be cleared.
   */
  private async endLostHold(latest: any, approval: readonly any[], field: string): Promise<boolean> {
    if (parseJson<Record<string, unknown>>(latest.node_config_json, {})[OUTCOME_HELD_KEY] !== true) return true;
    const left = await this.leftToOtherApprovals(latest);
    const rows = await this.engine.find(String(latest.object_name), {
      where: { id: latest.record_id }, limit: 1, context: SYSTEM_CTX,
    });
    const reads = Array.isArray(rows) ? rows[0]?.[field] : undefined;
    // Written after all, by a process that stopped before it cleared the marks.
    if (reads === latest.status && !left.statusFields.has(field)) return true;
    // Whoever wrote the field since, a newer approval or an edit, keeps it.
    return !(await this.keepOutcomeOffRecord(latest, approval, field, {
      why: `its object no longer closes on '${field}', so nothing held the record until the outcome.`,
      statusLeft: reads !== 'pending' || left.statusFields.has(field),
    }));
  }

  /**
   * Put the record back for `latest`, a request that was closed with no
   * decision by a process that stopped before it did: the status, unless a
   * newer approval has the field, and the values, as that close would have
   * ({@link recall}, {@link abandonForDeadRun}). Nothing is put back twice: it
   * takes the mark over first, and answers `false`, with nothing written, where
   * another process did.
   */
  private async finishPutBack(latest: any): Promise<boolean> {
    const mark = this.clock.now().toISOString();
    try {
      await this.engine.update('sys_approval_request', { id: latest.id, unjudged_since: mark }, {
        expect: { unjudged_since: latest.unjudged_since }, context: SYSTEM_CTX,
      });
    } catch (err: any) {
      if (err?.code === 'CONCURRENT_UPDATE') return false;
      throw err;
    }
    // Closed in its revise window: put back as that close puts it back.
    const inWindow = storedHeldReadings(latest)?.send_back_reading !== undefined;
    const putBack = await this.putBackRecord(latest, await this.leftToOtherApprovals(latest), {
      mark, step: latest.current_step ?? null,
      restore: { request: inWindow ? { ...latest, status: 'returned' } : latest, movedTest: !inWindow, actorId: null },
    });
    if (!putBack.done) return false;
    await this.noticeRefusedRestore(latest, putBack.restore);
    this.logger?.warn?.('[approvals] the reconciler put back a record that a close with no decision had left as it was', {
      request: latest.id, object: latest.object_name, record: latest.record_id,
    });
    return true;
  }

  /**
   * Put the record back for `raw`, a request that ends with no decision: the
   * status, unless a newer approval has the field, then the values. `mark` is
   * the one this close or this reconciler wrote ({@link putBackMark}). Another
   * process that finds it past the age bound takes it over and finishes the
   * put-back, and an older outcome may land after that; so each write is made
   * only while the mark is this one's still. `done: false` where it is not, or
   * where the field kept changing: nothing more is written, and the mark is
   * left to whoever has it or to the reconciler.
   */
  private async putBackRecord(
    raw: any, left: LeftToOthers, by: { mark?: string; step: string | null; restore: RestoreAt },
  ): Promise<{ done: boolean; restore?: ApprovalRestoreOutcome }> {
    const agentChain = requestAgentChain(raw);
    const field = parseJson<ApprovalNodeConfig>(raw.node_config_json, { approvers: [] } as any).approvalStatusField;
    if (field && !left.statusFields.has(field) && !(await this.putBackStatus(raw, field, by, agentChain))) return { done: false };
    if (!(await this.stillPutsBack(raw, by.mark))) return { done: false };
    return { done: true, restore: await this.restoreUnlessOpen(left.open, by.restore, agentChain) };
  }

  /** The status half of {@link putBackRecord}: `false` where it did not write and is not to go on. */
  private async putBackStatus(
    raw: any, field: string, by: { mark?: string; step: string | null; restore: RestoreAt }, agentChain: unknown,
  ): Promise<boolean> {
    const abandoned = await this.abandonedSnapshot(raw, field);
    const write = (held?: MirrorRequestRef['held']) => this.mirrorStatusField(
      raw.object_name, raw.record_id, field, 'recalled', by.restore.actorId ?? null, raw.organization_id ?? null, agentChain, abandoned,
      { request: raw, step: by.step, ...(held ? { held } : {}) },
    );
    if (by.mark === undefined) {
      await write();
      return true;
    }
    const stillOwn = () => this.stillPutsBack(raw, by.mark);
    for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
      let row: any;
      try {
        const rows = await this.engine.find(raw.object_name, { where: { id: raw.record_id }, fields: ['id', field], limit: 1, context: SYSTEM_CTX });
        row = Array.isArray(rows) ? rows[0] : undefined;
      } catch (err: any) {
        this.logger?.warn?.('[approvals] could not read the status field of a record to put back; the reconciler puts it back', {
          request: raw.id, object: raw.object_name, record: raw.record_id, error: err?.message ?? String(err),
        });
        return false;
      }
      // The field first, the mark after it: an outcome that lands in between changed the field.
      if (!(await stillOwn())) return false;
      const refusal = await write(row ? { value: row[field] ?? null, stillOwn } : undefined);
      if (!refusal?.moved) return true;
    }
    return false;
  }

  /**
   * Whether the put-back of `raw` is still for the process that wrote `mark`.
   * Another takes a mark over once it stood past the age bound, never before,
   * so the two are at least that far apart, and a database that rounds an
   * instant does not make one's own look taken. Where the object keeps no
   * mark no other process puts back. A read that fails answers no: the mark
   * stays, for the reconciler.
   */
  private async stillPutsBack(raw: any, mark: string | undefined): Promise<boolean> {
    if (mark === undefined) return true;
    try {
      const rows = await this.engine.find('sys_approval_request', {
        where: { id: raw.id }, fields: ['id', 'unjudged_since'], limit: 1, context: SYSTEM_CTX,
      });
      const stands = Array.isArray(rows) ? rows[0]?.unjudged_since : undefined;
      return stands != null && Math.abs(new Date(stands).getTime() - new Date(mark).getTime()) < RECONCILER_AGE_BOUND_MS / 2;
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read the mark of a request that is being put back; the reconciler puts it back', {
        request: raw.id, error: err?.message ?? String(err),
      });
      return false;
    }
  }

  /**
   * What the claim that closes `raw` with no decision adds, on an object that
   * declares `closedStates`: the mark, which stands until the record was put
   * back ({@link clearEarlierMarks}). Until then the record is held and an older
   * outcome waits, also where this process stops in between.
   */
  private putBackMark(raw: any, now: string): { unjudged_since?: string } {
    return stampOf(raw) !== undefined && declaresClosedStates(this.engine as any, String(raw.object_name)) ? { unjudged_since: now } : {};
  }

  /**
   * Tell `people` how the approval of `latest` ended on the record, each once.
   * Whoever may read one of `fields` is told their labels, in the text of
   * `fields.body`. Best-effort, once per request.
   */
  private async tellOfLateEnd(
    latest: any, people: readonly unknown[], title: ApprovalMessageId, body: ApprovalMessageId,
    fields?: { names: readonly string[]; body: ApprovalMessageId },
  ): Promise<void> {
    const audience = [...new Set(people.filter((id) => id != null && id !== '').map(String))];
    if (audience.length === 0) return;
    try {
      const object = String(latest.object_name);
      const labels = fields ? await this.display.fieldLabelsFor(object, fields.names, audience, latest.organization_id ?? undefined) : new Map<string, string>();
      // One notice per text: who may not read the fields reads none of them.
      const groups = new Map<string, string[]>();
      for (const person of audience) groups.set(labels.get(person) ?? '', [...(groups.get(labels.get(person) ?? '') ?? []), person]);
      for (const [named, readers] of groups) {
        await this.notifier.notify({
          topic: ABANDONED_APPROVAL_TOPIC,
          organizationId: latest.organization_id ?? null,
          audience: readers,
          source: { object: 'sys_approval_request', id: String(latest.id) },
          dedupKey: `approval-abandoned-${String(latest.id)}${groups.size > 1 ? `-${readers[0]}` : ''}`,
          about: { object, recordId: String(latest.record_id) },
          text: (subject) => approvalNotificationText(named
            ? { title, body: fields!.body, params: { ...subject, fields: named } } : { title, body, params: subject }),
        });
      }
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not tell its submitter and deciders how an approval ended', {
        request: latest.id, error: err?.message ?? String(err),
      });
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
   *     approval's now. The same holds where one that opened since the latest
   *     request was decided on it. No held value is put back while such an
   *     approval is still open ({@link leftToOtherApprovals}, `left`).
   *  3. A line with no actor on the latest request's timeline says that the
   *     approval did not go on, why, and what the record was put back to.
   *  4. The submitter is told, and submits again.
   *
   * The marks are cleared where the put-back landed or nothing was to be
   * written; a put-back a rule or a hook of the app refused is reported by the
   * mirror and leaves them, for the reconciler to try again. An older outcome
   * waits for the first put-back only, so one that is tried again leaves the
   * record to an outcome that landed since ({@link putBackGround}), and the
   * marks go. Answers `false` where the status field was written meanwhile:
   * the marks stay, and the reconciler reads it anew.
   */
  private async abandonApproval(latest: any, marked: readonly any[], field: string, why: string, left: LeftToOthers): Promise<boolean> {
    const now = this.clock.now().toISOString();
    const object = String(latest.object_name);
    const recordId = String(latest.record_id);
    const org = latest.organization_id ?? null;
    const step = latest.flow_node_id ?? latest.current_step ?? null;
    const newerOnField = left.statusFields.get(field);

    const ground = await putBackGround({ engine: this.engine, systemContext: SYSTEM_CTX }, latest, field);
    if (ground.again && ground.taken) {
      this.logger?.info?.(`[approvals] the put-back of ${object}/${recordId} was not tried again: the outcome of another approval is on the record since`, {
        request: latest.id, object, record: recordId, field, value: ground.held,
      });
      // The process may have stopped before it told the submitter.
      if (ground.told && await this.noteOnTimeline(latest, abandonedNoteText(ground.told.why, ground.told.status), now)) {
        await this.tellOfLateEnd(latest, [latest.submitter_id], 'approvalAbandonedTitle', 'approvalAbandonedStatusLeftBody');
      }
      await this.clearMarks(marked);
      return true;
    }
    if (!(await this.noteAbandoned(latest, (note) => (note ? undefined : { at: now, reason: why })))) return false;

    let other: any;
    try {
      const open = await this.engine.find('sys_approval_request', {
        where: { object_name: object, record_id: recordId, status: { $in: ['pending', 'returned'] } },
        limit: 50, context: SYSTEM_CTX,
      });
      for (const r of Array.isArray(open) ? open : []) {
        if (String(r?.root_run_id ?? '') === String(latest.root_run_id ?? '')) continue;
        if (parseJson<ApprovalNodeConfig>(r?.node_config_json, { approvers: [] } as any).approvalStatusField !== field) continue;
        // A returned request is open only in its revise window (a resubmitted
        // round stays `returned`).
        if (r.status === 'returned') {
          const later = await this.engine.find('sys_approval_request', {
            where: r.root_run_id
              ? { root_run_id: r.root_run_id, object_name: object, record_id: recordId, created_at: { $gt: r.created_at } }
              : { flow_run_id: r.flow_run_id, object_name: object, record_id: recordId, created_at: { $gt: r.created_at } },
            fields: ['id', 'status', 'flow_run_id', 'flow_node_id', 'created_at'],
            orderBy: [{ field: 'created_at', order: 'asc' }], limit: 500, context: SYSTEM_CTX,
          });
          if (!(await hasOpenRequest(this.engine, [r, ...(Array.isArray(later) ? later : [])]))) continue;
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
    let status: string;
    /** What the status field is left at. */
    let reads: unknown = ground.held;
    if (other) {
      status = `The record's ${field} was left as it is: the request '${String(other.id)}' of another approval is open on it.`;
    } else if (newerOnField) {
      status = `The record's ${field} was left as it is: the request '${newerOnField}' of another approval was decided on the record since.`;
    } else if (ground.taken) {
      status = `The record's ${field} was left as it is: it reads the outcome of another approval.`;
    } else {
      refusal = await this.mirrorStatusField(
        object, recordId, field, 'recalled', null, org, requestAgentChain(latest),
        await this.abandonedSnapshot(latest, field), { request: latest, step, held: { value: ground.held } },
      );
      if (refusal?.moved) return false;
      if (refusal) {
        status = `The record's ${field} could not be put back: ${refusal.message}`;
      } else {
        try {
          const rows = await this.engine.find(object, { where: { id: recordId }, fields: ['id', field], limit: 1, context: SYSTEM_CTX });
          reads = Array.isArray(rows) ? rows[0]?.[field] : undefined;
        } catch { reads = undefined; }
        const value = reads;
        status = value == null || value === ''
          ? `The record's ${field} was put back to empty.`
          : `The record's ${field} was put back to '${String(value)}'.`;
      }
    }

    // [ADR-0019 amendment R1 ▲11, R4, #40399] Abandoned between two steps:
    // put back off the latest request, unless another approval that opened
    // since is still open. A put-back that was made once (`put_back_at`)
    // writes no value again: the approvals that ended since decided theirs,
    // and only the status is tried again.
    if (!ground.again) {
      await this.noticeRefusedRestore(latest, await this.restoreUnlessOpen(
        left.open, { request: latest, movedTest: true, actorId: null }, requestAgentChain(latest),
      ));
    }
    // An older outcome waits until here, also where the mirror was refused and
    // the marks stay.
    /** Another process put it back meanwhile, and says what the field was put back to: it may read an outcome by now. */
    let madeByAnother = false;
    if (!(await this.noteAbandoned(latest, (note) => {
      madeByAnother = !ground.again && note?.put_back_at != null;
      return note?.put_back_at != null ? undefined : { at: now, reason: why, ...note, put_back_at: this.clock.now().toISOString(), left: reads ?? null, status };
    }))) return false;

    // A put-back that is tried again leaves its line once.
    if (!madeByAnother) await this.noteOnTimeline(latest, abandonedNoteText(why, status), now);
    this.logger?.warn?.(
      `[approvals] the approval of ${object}/${recordId} ended between two steps and was abandoned: ${why} ${status} `
      + 'The decisions already made stay on their requests; the submitter was told.',
      { request: latest.id, object, record: recordId, field },
    );

    await this.tellOfLateEnd(latest, [latest.submitter_id], 'approvalAbandonedTitle',
      other || newerOnField || ground.taken ? 'approvalAbandonedStatusLeftBody' : 'approvalAbandonedBody');

    if (!refusal) await this.clearMarks(marked);
    return true;
  }

  /** Leave `comment` on the timeline of `request`, as nobody's, once. Answers whether it was not there and now is. Best-effort. */
  private async noteOnTimeline(request: any, comment: string, now: string): Promise<boolean> {
    try {
      if (await this.hasTimelineLine(String(request.id), comment)) return false;
      await this.engine.insert('sys_approval_action', await this.display.actionRow(request, {
        id: platformLineId(), request_id: request.id, organization_id: request.organization_id ?? null,
        step_name: request.flow_node_id ?? request.current_step ?? null, step_index: 0, action: 'comment',
        actor_id: null,
        comment,
        created_at: now,
      }), { context: SYSTEM_CTX });
      return true;
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not note an abandoned approval on its request timeline', {
        request: request.id, error: err?.message ?? String(err),
      });
      return false;
    }
  }

  /**
   * Write what `change` makes of the note that `request`'s approval was
   * abandoned ({@link ABANDONED_KEY}), on the snapshot as it is stored: the
   * write lands only while the snapshot still reads that, and is made again on
   * what it reads then. `change` answers `undefined` where the note stands.
   * Answers `false` where the snapshot kept changing.
   */
  private async noteAbandoned(
    request: any, change: (note: Record<string, unknown> | undefined) => Record<string, unknown> | undefined,
  ): Promise<boolean> {
    return this.noteOn(request, ABANDONED_KEY, change);
  }

  /** {@link noteAbandoned} for the note under `key`: `change` answers `null` to take it away. `patch` is written with it. */
  private async noteOn(
    request: any, key: string, change: (note: Record<string, unknown> | undefined) => Record<string, unknown> | null | undefined, patch: Record<string, unknown> = {},
  ): Promise<boolean> {
    for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
      const rows = await this.engine.find('sys_approval_request', {
        where: { id: request.id }, fields: ['id', 'node_config_json'], limit: 1, context: SYSTEM_CTX,
      });
      const stored = (Array.isArray(rows) ? rows[0]?.node_config_json : undefined) ?? null;
      const snapshot = parseJson<Record<string, unknown>>(stored, {});
      const { [key]: before, ...rest } = snapshot;
      const note = change(before as Record<string, unknown> | undefined);
      if (note === undefined) return true;
      try {
        await this.engine.update('sys_approval_request', {
          ...patch, id: request.id, updated_at: this.clock.now().toISOString(), node_config_json: JSON.stringify(note === null ? rest : { ...snapshot, [key]: note }),
        }, { expect: { node_config_json: stored }, context: SYSTEM_CTX });
        return true;
      } catch (err: any) {
        if (err?.code !== 'CONCURRENT_UPDATE') throw err;
      }
    }
    return false;
  }

  /** Note once that the approval of `latest` is over but for a write of its status field that was refused ({@link OUTCOME_REFUSED_KEY}). */
  private async noteOutcomeRefused(latest: any): Promise<void> {
    await this.noteOn(latest, OUTCOME_REFUSED_KEY, (note) => (note ? undefined : { at: this.clock.now().toISOString() }));
  }

  /**
   * Whether the flow after the approvals `resuming` passed goes on from its
   * pause; an answer says why it was ended instead, and its run is cancelled
   * by then (`approval-service/flow-after-approval.ts`). The engine's question,
   * asked through the approval node. A read that fails is thrown.
   */
  async judgeResumingFlow(resuming: ResumingRun): Promise<{ ended: string } | undefined> {
    const recorded = this.runs.recordedResumes.get(resuming.runId);
    const verdict = await judgeResumingFlow(this.stops, resuming, recorded?.putBack ?? false);
    if (recorded && verdict) recorded.ended = verdict.ended;
    return verdict;
  }

  /** What `approval-service/stopped-approval.ts` needs to end an approval that opens no further request, or the flow after one. */
  private get stops(): StopHost {
    return {
      engine: this.engine, systemContext: SYSTEM_CTX, logger: this.logger, clock: this.clock,
      transitions: this.transitions, runs: this.runs, automation: this.automation,
      note: (request, key, change, patch) => this.noteOn(request, key, change, patch),
      actionRow: (request, action) => this.display.actionRow(request, action as any) as Promise<any>,
      clearApprovers: (request, now) => this.syncApproverIndex(String(request.id), [], request.organization_id ?? null, now),
      clearMarks: (requests) => this.clearMarks(requests),
      putBackValues: async (request) => {
        const rows = await this.engine.find(String(request.object_name), { where: { id: request.record_id }, fields: ['id'], limit: 1, context: SYSTEM_CTX });
        // Deleted since: there is nothing to put back, and nobody to tell of it.
        if (Array.isArray(rows) && rows.length === 0) return;
        const { open } = await this.leftToOtherApprovals(request);
        // Submitted again and closed since: put back as a recall from its revise window puts it back.
        const revised = storedHeldReadings(request)?.send_back_reading !== undefined;
        await this.noticeRefusedRestore(request, await this.restoreUnlessOpen(
          open, { request: revised ? { ...request, status: 'returned' } : request, movedTest: !revised, actorId: null }, requestAgentChain(request),
        ));
      },
      tell: async (request, flow) => {
        const admins = await this.holders.organizationAdministrators(request.organization_id ?? null);
        if ('failure' in admins) {
          this.logger?.warn?.('[approvals] could not read the organization\'s administrators to tell them that an approval did not go on', {
            request: request.id, error: admins.failure,
          });
        }
        await this.tellOfLateEnd(
          request, [request.submitter_id, ...('ids' in admins ? admins.ids : [])],
          flow ? 'approvalFlowStoppedByNewerTitle' : 'approvalStoppedByNewerTitle', flow ? 'approvalFlowStoppedByNewerBody' : 'approvalStoppedByNewerBody',
        );
      },
    };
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
    const chain = await this.runs.voidedRunChain(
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
   * (ruling 3 on #37767), or on which the outcome was kept off the record
   * (`written` false, {@link keepOutcomeOffRecord}).
   */
  private async reportFlowNotContinued(latest: any, why: string, written: boolean): Promise<void> {
    const object = String(latest.object_name);
    const recordId = String(latest.record_id);
    const org = latest.organization_id ?? null;
    this.logger?.warn?.(
      `[approvals] the approval of ${object}/${recordId} was decided at its last step, and its outcome was ${written ? 'written' : 'not written on the record'}, but `
      + `${why} The flow's nodes after that step may not have run; the organization's administrators were told.`,
      { request: latest.id, object, record: recordId, run: latest.flow_run_id ?? null },
    );
    try {
      const admins = await this.holders.organizationAdministrators(org);
      if ('ids' in admins && admins.ids.length) {
        await this.notifier.notify({
          topic: FLOW_NOT_CONTINUED_TOPIC,
          organizationId: org,
          audience: admins.ids,
          source: { object: 'sys_approval_request', id: String(latest.id) },
          dedupKey: `approval-flow-not-continued-${String(latest.id)}`,
          about: { object, recordId },
          text: (subject) => approvalNotificationText({
            title: 'approvalFlowNotContinuedTitle', body: written ? 'approvalFlowNotContinuedBody' : 'approvalFlowNotContinuedNotWrittenBody', params: subject,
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
   * line of the platform's own that reads `comment` (`platform-lines.ts`): a
   * write the reconciler tries again on each pass reports its failure once.
   * A read that fails answers `false`, and the line is left again.
   */
  private async hasTimelineLine(requestId: string, comment: string): Promise<boolean> {
    try {
      return (await platformLines({ engine: this.engine, systemContext: SYSTEM_CTX }, requestId, comment)).length > 0;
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
   * decisions began. Where the approval ended with no decision, `row`'s own
   * mark goes too (`own`), once the record was put back. No-op for a request of an approval that was not stamped.
   */
  private async clearEarlierMarks(row: any, own: 'keep' | 'clear' = 'keep'): Promise<void> {
    if (stampOf(row) === undefined) return;
    if (own === 'clear') await this.clearMarks([{ id: row.id, unjudged_since: true }]);
    if (!row?.root_run_id) return;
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

  /** The people who approved or rejected a request of `approval`. A decision no person made names none. */
  private async decidersOf(approval: readonly any[]): Promise<string[]> {
    try {
      const rows = await this.engine.find('sys_approval_action', {
        where: { request_id: { $in: approval.map((r) => r.id) }, action: { $in: ['approve', 'reject'] } },
        fields: ['id', 'actor_id'], limit: 500, context: SYSTEM_CTX,
      });
      return (Array.isArray(rows) ? rows : []).map((r: any) => String(r.actor_id ?? '')).filter(Boolean);
    } catch {
      return [];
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
   *
   * `first` says that the approval has no request yet, on any record, and that
   * none on this record since its run started is without a root run. `false`
   * where that is not known.
   */
  private async judgeOpening(
    input: {
      object: string; recordId: string; runId: string; nodeId: string;
      flowName?: string; flowKey?: string; runRoot?: boolean;
      rootRun?: ApprovalRootRun | null; locale?: string;
    },
    context: ExecutionContext,
  ): Promise<{ betweenSteps: string | null; first: boolean }> {
    const rootRun = input.rootRun;
    if (!rootRun?.runId) return { betweenSteps: null, first: false };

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
      return { betweenSteps: null, first: false };
    }
    if (Array.isArray(earlier) && earlier[0]) {
      const stamp = earlier[0].between_steps_json;
      return { betweenSteps: typeof stamp === 'string' && stamp !== '' ? stamp : null, first: false };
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
        if (Array.isArray(unplaced) && unplaced[0]) return { betweenSteps: null, first: false };
      } catch (err: any) {
        this.logger?.warn?.('[approvals] could not read the record\'s earlier requests; the request opens unjudged and carries no between-two-steps set', {
          run: input.runId, rootRun: rootRun.runId, error: err?.message ?? String(err),
        });
        return { betweenSteps: null, first: false };
      }
    }
    const first = !!rootRun.startedAt;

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
    if (!appDeclares) return { betweenSteps: null, first };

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
    return { betweenSteps: judgement.touchesClosedStates ? JSON.stringify(judgement.between) : null, first };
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
        const pkg = this.runs.flowPackageOf(callerKey);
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
    await this.engine.insert('sys_approval_action', await this.display.actionRow(row, {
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
   *    ({@link ApproverHolders.organizationAdministrators}).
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
        await this.engine.insert('sys_approval_action', await this.display.actionRow(request, {
          id: platformLineId(), request_id: requestId, organization_id: requestOrg ?? null,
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
      const admins = await this.holders.organizationAdministrators(requestOrg);
      if ('ids' in admins && admins.ids.length) {
        await this.notifier.notify({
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
   * none (or a record that carries none), as at the stamp. `live` is the whole
   * record where the caller has just read it as the system; the organization is
   * then taken from it. ⛔ No `positions` /
   * `permissions`: a carried array is kept verbatim by every `runAs:'user'`
   * consumer, so an empty one would stand in for the actor's own grants.
   */
  private async attributedMirrorContext(
    object: string,
    recordId: string,
    actorId: string,
    requestOrg: string | null | undefined,
    live?: Record<string, unknown>,
  ): Promise<ExecutionContext> {
    const column = this.recordOrgResolver.organizationFieldFor(object);
    let organization: string | null = null;
    if (column) {
      const rows = live ? [live] : await this.engine.find(object, {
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
   * it. Answers `undefined` when the record can't be re-read — hard-deleted
   * between submit and node entry, or an object whose backend can't serve a
   * point read — warning rather than throwing so a transient miss can't wedge
   * an approval; the caller then resolves against the snapshot. That "warn but
   * proceed" stance matches the no-concrete-approver guard (#3424) and the
   * "record is gone" enrichment path that already falls back to the payload
   * snapshot. [#40399] The opening's reading of the record
   * (`heldReadingsAtOpening`) is this same read, not a second one.
   */
  private async readLiveRecord(object: string, recordId: string): Promise<any> {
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
    return undefined;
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
   * request organization's administrators ({@link ApproverHolders.organizationAdministrators}),
   * through the same expansion. Only an organization with no administrator
   * leaves the request on the slate that names no one, for the #3424 override.
   *
   * A later request of an approval does not open once a newer approval was
   * decided on the record: it throws {@link ApprovalStoppedError}, and the
   * step parks its run for the judgement that ends it
   * (`approval-service/stopped-approval.ts`).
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
      /**
       * [ADR-0019 R3, #40399] The pre-image of the save that started the run:
       * the record as it stood before the update, as the run holds it
       * (`previous`). Absent or not this record's: the request holds no prior
       * values ({@link heldReadingsAtOpening}).
       */
      previous?: unknown;
      organizationId?: string | null;
      /**
       * #3447 P2: flow variables at node entry (nested by dotted key, as the
       * engine's CEL conditions see them) — the `vars.*` root for `expression`
       * approvers. `input.record` doubles as their `trigger.*` root.
       */
      variables?: Record<string, unknown> | null;
      /**
       * The run's time zone (`AutomationContext.timezone`): the calendar
       * `today()` reads in an `expression` approver. Absent is UTC.
       */
      timezone?: string;
      /**
       * The node object the engine is executing, as the approval executor
       * receives it. Read only when the step names the platform administrators:
       * such a step opens only when this node belongs to the body armed under
       * the flow's key, the body whose origin `ApprovalRuns.flowPackageOf` answers.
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
      /**
       * [ADR-0090 D10] The context of the segment that reached the step. Read
       * for its delegation alone: a batch that goes on after this approval was
       * stopped here is woken bounded as that one.
       */
      segment?: unknown;
    },
    context: ExecutionContext,
  ): Promise<ApprovalRequestRow | ApprovalNodeAutoOutcome> {
    try {
      return await this.openNodeRequestBody(input, context);
    } catch (err) {
      // [ADR-0162 Execution item 8] A later step of an approval that could not
      // open leaves a note on the approval's latest request.
      // One that a newer approval stopped carries its own note.
      if (!(err instanceof ApprovalStoppedError)) await this.noteLaterStepNotOpened(input, err);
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

    // An approval opens no further request once a newer approval was decided on the record.
    await stopBeforeOpening(this.stops, {
      object: input.object, recordId: input.recordId, rootRunId: input.rootRun?.runId, runId: input.runId,
      recordRunId: input.recordRun?.runId, statusField: input.config?.approvalStatusField,
    }, input.segment);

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
    const { betweenSteps, first } = await this.judgeOpening(input, context);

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
    const originLabels: Record<string, string | null> = {};
    // #3447: resolve approvers against the record's LIVE state at node entry, not
    // the trigger snapshot carried in `input.record`. This is the whole fix — an
    // earlier step may have written the field this node routes on.
    const storedRecord = await this.readLiveRecord(input.object, input.recordId);
    const liveRecord = storedRecord ?? input.record ?? {};
    // Live state first, trigger snapshot second — the same precedence the
    // approver expansion just below applies to the record itself (#3447).
    const subjectOrg = this.recordOrgResolver.organizationOf(input.object, liveRecord, input.record);
    const requestOrg = subjectOrg ?? ctxOrg;
    const resolvedFrom: Record<string, unknown> = {};
    const exprCtx = { trigger: input.record ?? null, vars: input.variables ?? null, timezone: input.timezone };
    // [ADR-0117 D6] The record, whose company a position's holders are looked up by.
    const subject: ApprovalSubject = { object: input.object, recordId: input.recordId, record: liveRecord };
    // [ADR-0150 D3] The package this step is declared in — its flow's — which
    // every slate below reads a `queue` approver's name from. [#31696] Read
    // from the run's own slot, whose package the request records (D8 R7).
    const runSlot = input.flowName ? await this.runs.requestFlowSlot(input.flowName, { runKey: input.flowKey, runId: input.runId }) : undefined;
    // No package is asked here, so no stamp can have withdrawn.
    const flowSlot = isWithdrawnRequestFlow(runSlot) ? undefined : runSlot;
    const callerPackageId = this.runs.flowPackageOf(flowSlot?.key ?? input.flowName);
    // `platform_admin` addresses the deployment's platform administrators, so
    // only a flow body a `code` package ships may name it. Refused here, fail
    // closed and before any slate is read or any row written.
    let platformAdminRefused = this.platformAdminApproverRefusal(input.config, callerPackageId);
    if (!platformAdminRefused
      && this.namesPlatformAdminApprover(input.config.approvers, input.config.fallbackApprovers, input.config.standbyApprovers)
      && !(await this.runs.stepRunsInArmedBody(input.node, flowSlot, input.flowName))) {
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
    await this.runs.noticeOpeningStep(flowSlot, input.flowName, input.nodeId);
    const submitterId = input.submitterId !== undefined ? input.submitterId : (context.userId ?? null);
    // [#25573] `excludeSubmitter: true` (ruling 6377888641, letter B): the
    // submitter is taken off every slate this request can open on. It runs on
    // the RESOLVED slate, so the one seam covers every approver type (`user`,
    // `field`, `manager`, `position`, `team`, `department`,
    // `org_membership_level`, `expression`) and an out-of-office hop that lands
    // on the submitter. The slots removed are the addresses the submitter acts
    // under without naming one ({@link ApprovalActors.excludedSubmitterSlots}), never a
    // `position:<p>` literal, which other holders take. `approvers`, the `fallback` slate and the administrators an
    // `admin_rescue` opens on are all screened, because the ruled outcome is
    // "never approved by the submitter": a submitter who is also on the
    // fallback list or an administrator would otherwise get their own request
    // back one route later. A slate this empties takes the node's
    // `onEmptyApprovers` route like any slate that names no one; that route is
    // never `auto_approve`, which the spec refuses beside `excludeSubmitter:
    // true`. Off (the default), no slate is touched and nothing is read.
    //
    // [#46497] `excludeUsersInFields` screens the same slates at the same seam
    // for the people the record names (`approval-service/excluded-users.ts`).
    // A submitter those fields name too is one of these people: what the step
    // asks is counted with them, before they are taken off.
    const excludedFields = excludedUserFields(input.config);
    const excludedUsers = excludedFields.length
      ? await readExcludedUsers(this.excludedUsersDeps, {
        fields: excludedFields, object: input.object, recordId: input.recordId, nodeId: input.nodeId, record: storedRecord,
      })
      : undefined;
    const excludedSlots = excludedUsers
      ? await slotsOfUsers(this.excludedUsersDeps, [...new Set(Object.values(excludedUsers).flat())])
      : [];
    const submitterSlots = (await this.actors.excludedSubmitterSlots(input.config, submitterId))
      .filter((slot) => !slotsName(excludedSlots, slot));
    /** The slates an exclusion took somebody off, for the route note; and those the record's people were taken off. */
    const excludedFrom = new Set<'approvers' | 'fallback' | 'administrators'>();
    const usersExcludedFrom = new Set<'approvers' | 'fallback' | 'administrators'>();
    /** Every slot an exclusion took off a slate. */
    const takenOff = new Set<string>();
    /**
     * The slate that would have decided with the record's people on it, and its
     * places then: a slate is looked at only where the one before it names
     * nobody, so it is the first of them these people were taken off.
     */
    let countedOn: 'approvers' | 'fallback' | 'administrators' | undefined;
    let placesBefore: Record<string, string[]> | undefined;
    const withoutExcluded = (
      slate: string[], from: 'approvers' | 'fallback' | 'administrators', slateGroups: Record<string, string[]>,
    ): string[] => {
      let kept = slate.filter((slot) => !submitterSlots.includes(slot));
      if (kept.length !== slate.length) {
        excludedFrom.add(from);
        for (const slot of submitterSlots) {
          delete slateGroups[slot];
          takenOff.add(slot);
        }
      }
      const users = kept.filter((slot) => slotsName(excludedSlots, slot));
      if (users.length) {
        excludedFrom.add(from);
        usersExcludedFrom.add(from);
        if (!countedOn) {
          countedOn = from;
          placesBefore = Object.fromEntries(Object.entries(slateGroups).filter(([slot]) => kept.includes(slot)));
        }
        for (const slot of users) {
          delete slateGroups[slot];
          takenOff.add(slot);
        }
        kept = kept.filter((slot) => !users.includes(slot));
      }
      return kept;
    };
    // [#47665] A step left to the approvers it names asks those people, never their out-of-office substitutes.
    const slotsFollowDelegation = input.config.namedApproversOnly !== true;
    /** Which slate the request opens on — what the route note names. */
    let slateSource: 'approvers' | 'fallback' | 'administrators' | 'no_one' = 'approvers';
    // `let`, not `const`: the `fallback` empty-slate policy below REPLACES this
    // slate with the node's declared fallback approvers.
    let approvers = withoutExcluded(await this.resolver.expandApprovers(
      { approvers: input.config.approvers }, liveRecord, requestOrg, {
        now: nowDate.getTime(), substitutions, groups, origins, originLabels,
        exprCtx,
        resolvedFrom,
        callerPackageId, subject, slotsFollowDelegation,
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
    /** The declared `fallbackApprovers` as people, through the resolver the primary slate went through. */
    const expandFallback = async (declared: readonly unknown[], slateGroups: Record<string, string[]>): Promise<string[]> => {
      const fallbackResolvedFrom: Record<string, unknown> = {};
      const slate = withoutExcluded(await this.resolver.expandApprovers(
        { approvers: declared as any }, liveRecord, requestOrg, {
          now: nowDate.getTime(), substitutions, groups: slateGroups, origins, originLabels,
          exprCtx,
          resolvedFrom: fallbackResolvedFrom,
          callerPackageId, subject, slotsFollowDelegation,
        },
      ), 'fallback', slateGroups);
      // Keep the primary slate's resolution inputs (they explain WHY the
      // fallback fired) and namespace the fallback's own, so neither
      // clobbers the other in the `__resolvedFrom` audit snapshot.
      for (const [k, v] of Object.entries(fallbackResolvedFrom)) {
        resolvedFrom[`fallback:${k}`] = v;
      }
      return slate;
    };
    /** The request organization's administrators as people, with the group each counts for, and why there is none. */
    const expandAdministrators = async () => {
      const found = await this.holders.organizationAdministrators(requestOrg);
      const administrators = 'ids' in found ? found.ids : [];
      // [#25573] Expanded into collectors of its own, and adopted only when
      // the slate still names someone once the submitter is off it: an
      // organization whose only administrator submitted the request has no
      // one here.
      const administratorGroups: Record<string, string[]> = {};
      const administratorSlate = administrators.length
        ? withoutExcluded(await this.resolver.expandApprovers(
          {
            approvers: administrators.map((value) => ({ type: 'user', value, group: ADMIN_RESCUE_GROUP })),
          },
          liveRecord, requestOrg, {
            now: nowDate.getTime(), groups: administratorGroups, exprCtx, slotsFollowDelegation: false,
          },
        ), 'administrators', administratorGroups)
        : [];
      return { found, administrators, administratorGroups, administratorSlate };
    };
    if (!slateNamesAPerson(approvers)) {
      const emptyPolicy = (input.config as any).onEmptyApprovers ?? 'admin_rescue';
      // Why a `fallback` node degraded to admin_rescue, for the reason below.
      let fallbackDegraded: 'not_declared' | 'resolved_to_no_one' | undefined;
      if (emptyPolicy === 'fail') {
        throw new Error(
          `NO_APPROVERS: approval node '${input.nodeId}' on ${input.object}/${input.recordId} resolved to no `
          + `concrete approver${usersExcludedFrom.has('approvers')
            ? " other than people the node's excludeUsersInFields removes,"
            : excludedFrom.has('approvers')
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
          const fallbackApprovers = await expandFallback(declared, groups);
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
      // `user` entries, one shared group), so the fan-out applies to them
      // unchanged. The slate is addressed to a role, so it keeps its whole
      // membership, as a group-routed approver does: no administrator's
      // personal out-of-office delegation moves a slot of it. The abandoned
      // slate and the reason are kept in `__resolvedFrom` beside the primary
      // resolution inputs, namespaced as the `fallback` branch namespaces its
      // own.
      //
      // Re-tested rather than assumed: a `fallback` that landed people above
      // has already turned this into a normal request.
      if (!slateNamesAPerson(approvers)) {
        const reason = adminRescueReason(
          approvers, fallbackDegraded,
          usersExcludedFrom.has('approvers') ? 'users' : excludedFrom.has('approvers') ? 'submitter' : undefined,
        );
        const { found, administrators, administratorGroups, administratorSlate } = await expandAdministrators();
        if (slateNamesAPerson(administratorSlate)) {
          // Every per_group tag collected so far describes a slot that is no
          // longer on this request (the primary slate's literals, and a failed
          // fallback's): the tally reads the administrators' one group only.
          for (const slot of Object.keys(groups)) delete groups[slot];
          Object.assign(groups, administratorGroups);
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
            ...(usersExcludedFrom.has('approvers')
              ? { users_excluded: true as const }
              : excludedFrom.has('approvers') ? { submitter_excluded: true as const } : {}),
            // [#39801] The slate it opens on, so a read can tell a request
            // still waiting on the administrators from one handed on.
            opened_on: [...administratorSlate],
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
              ? usersExcludedFrom.has('administrators')
                ? `every administrator of organization '${requestOrg}' is somebody the node keeps from approving`
                : `every administrator of organization '${requestOrg}' resolves to the request's submitter, whom `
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

    // [#46497] What the step asks is counted before the people its record names
    // were taken off, and the places they leave are filled by the same
    // `onEmptyApprovers` route (`approval-service/excluded-places.ts`).
    const slateReplaced = slateSource !== countedOn;
    const asked = placesBefore && approvalsAskedAfter(
      input.config, placesBefore, Object.keys(placesBefore).filter((slot) => slotsName(excludedSlots, slot)),
      { everyGroup: slateReplaced },
    );
    /** The people on the slate only because somebody was taken off it, and which slate they come from. */
    let standIns: string[] = [];
    let standInsFrom: 'fallback' | 'administrators' | 'no_one' | undefined;
    if (asked) {
      const places: SlotSnapshot = { __approverGroups: groups, __approvalsAsked: asked };
      // The whole slate was replaced: whoever decides instead stands in every group the step asked.
      if (asked.groups && slateReplaced && (slateSource === 'fallback' || slateSource === 'administrators')) {
        standIns = [...approvers];
        for (const slot of standIns) groups[slot] = Object.keys(asked.groups);
      }
      let open = openPlacesOf(places);
      // A place open among the approvers or the fallback approvers goes one route on; among the administrators it stays open.
      if (open && !slateReplaced && slateSource !== 'administrators') {
        const emptyPolicy = input.config.onEmptyApprovers ?? 'admin_rescue';
        if (emptyPolicy === 'fail') {
          throw new Error(
            `NO_APPROVERS: approval node '${input.nodeId}' on ${input.object}/${input.recordId} asks for more approvals `
            + 'than the people left on it can give, once its excludeUsersInFields took the people the record names off '
            + `it${open.groups.length ? ` (group ${open.groups.map((g) => `'${g}'`).join(', ')})` : ''}, and its `
            + "onEmptyApprovers policy is 'fail'. Name more approvers, or a policy that says who decides in their place.",
          );
        }
        const declared = input.config.fallbackApprovers;
        const found = slateSource === 'approvers' && emptyPolicy === 'fallback' && Array.isArray(declared) && declared.length
          ? (await expandFallback(declared, {})).filter((slot) => !slot.includes(':'))
          : [];
        standInsFrom = found.length ? 'fallback' : 'administrators';
        // [#47665] On a step left to the approvers it names, an administrator it names decides their own place and fills no other.
        const people = found.length ? found : (await expandAdministrators()).administratorSlate
          .filter((slot) => input.config.namedApproversOnly !== true || !approvers.includes(slot));
        if (!people.length) standInsFrom = 'no_one';
        fillPlaces(places, open, people);
        standIns = people.filter((slot) => !approvers.includes(slot));
        approvers = [...approvers, ...standIns];
        this.logger?.warn?.(
          `[approvals] approval node '${input.nodeId}' on ${input.object}/${input.recordId} keeps people its record names `
          + 'from approving, and fewer are left than it asks for, so others were asked in their place per onEmptyApprovers.',
          { object: input.object, recordId: input.recordId, node: input.nodeId, groups: open.groups, standIns: people },
        );
        open = openPlacesOf(places);
      }
      if (open && !noApproverNote) noApproverNote = { action_id: uid('aact'), place: true };
    }

    // [#47725] Who may decide the request without being asked, through the
    // resolver `approvers` went through, with collectors of its own: these
    // people are in no group, no tally and no route note. Somebody the step
    // asks already is not listed twice.
    // [#47665] On a step left to the approvers it names, administrators who
    // are on the slate because it found nobody hand the request on and do not
    // decide it (`handingOnOf`).
    const handingOn = input.config.namedApproversOnly !== true ? []
      : slateSource === 'administrators' ? [...approvers] : standInsFrom === 'administrators' ? [...standIns] : [];
    const standby: string[] = [];
    if (input.config.standbyApprovers?.length) {
      const standbyResolvedFrom: Record<string, unknown> = {};
      const found = await this.resolver.expandApprovers({ approvers: input.config.standbyApprovers }, liveRecord, requestOrg, {
        now: nowDate.getTime(), exprCtx, resolvedFrom: standbyResolvedFrom, callerPackageId, subject, slotsFollowDelegation,
      });
      const open = this.namesPlatformAdminApprover(input.config.standbyApprovers) ? found : withoutPlatformAdminAddress(found);
      standby.push(...new Set(open.filter((slot) =>
        (!approvers.includes(slot) || handingOn.includes(slot)) && !submitterSlots.includes(slot) && !slotsName(excludedSlots, slot))));
      for (const [k, v] of Object.entries(standbyResolvedFrom)) resolvedFrom[`standby:${k}`] = v;
    }

    const now = nowDate.toISOString();
    const id = uid(REQUEST_ID_PREFIX);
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
    delete configSnapshot[APPROVALS_ASKED_SNAPSHOT_KEY];
    delete configSnapshot[STAND_INS_SNAPSHOT_KEY];
    if (asked) configSnapshot[APPROVALS_ASKED_SNAPSHOT_KEY] = asked;
    if (standIns.length) configSnapshot[STAND_INS_SNAPSHOT_KEY] = standIns;
    delete configSnapshot[STANDBY_SNAPSHOT_KEY];
    if (standby.length) configSnapshot[STANDBY_SNAPSHOT_KEY] = standby;
    delete configSnapshot[HANDING_ON_SNAPSHOT_KEY];
    if (handingOn.length) configSnapshot[HANDING_ON_SNAPSHOT_KEY] = handingOn;
    // Every behavior: the origin of each slot the request opens on, for display.
    delete configSnapshot[APPROVER_ORIGINS_SNAPSHOT_KEY];
    delete configSnapshot[APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY];
    const slotOrigins = approverOriginsOnSlate(origins, approvers);
    if (slotOrigins) configSnapshot[APPROVER_ORIGINS_SNAPSHOT_KEY] = slotOrigins;
    const slotOriginLabels = originLabelsFor(originLabels, slotOrigins);
    if (slotOriginLabels) configSnapshot[APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY] = slotOriginLabels;
    // #3447 P2: snapshot what the dynamic approver sources resolved FROM (the
    // live routing-field value / the expression's intermediate values) so the
    // audit trail answers "why these people" — the resolution INPUT, pairing
    // the resolution RESULT already persisted as `pending_approvers`.
    if (Object.keys(resolvedFrom).length) {
      configSnapshot.__resolvedFrom = resolvedFrom;
    }
    if (adminRescueNote) configSnapshot[ADMIN_RESCUE_NOTE_SNAPSHOT_KEY] = adminRescueNote;
    // [ADR-0117 D6] Its positions were looked up by company, so the step is not looked up again.
    delete configSnapshot[BY_COMPANY_SNAPSHOT_KEY];
    if (subject.byCompany) configSnapshot[BY_COMPANY_SNAPSHOT_KEY] = true;
    // [#34218] Whether a `platform_admin` step opened the platform
    // administrators' slot: the record the doors honour the slot on
    // ({@link pendingSlateOf}). Written here alone, from this judgement alone.
    const platformSlotOpened = this.namesPlatformAdminApprover(input.config.approvers, input.config.fallbackApprovers)
      && approvers.some(isPlatformAdminAddress);
    delete configSnapshot[PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY];
    if (platformSlotOpened) configSnapshot[PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY] = true;
    // [#25573] The record shows when the exclusion changed the route: the
    // route the request took once the submitter was off its slate.
    const exclusionNote: SubmitterExclusionNote | undefined = excludedFrom.size
      ? {
        action_id: uid('aact'),
        route: standInsFrom ?? (slateSource === 'approvers' ? 'remaining_approvers' : slateSource),
        ...(usersExcludedFrom.size ? { people: true as const } : {}),
      }
      : undefined;
    if (exclusionNote) configSnapshot[SUBMITTER_EXCLUSION_NOTE_SNAPSHOT_KEY] = exclusionNote;
    if (noApproverNote) configSnapshot[NO_APPROVER_NOTE_SNAPSHOT_KEY] = noApproverNote;
    // [#35863] Root run or child run, as the executor said; nothing when it
    // did not say ({@link attachFlowRoute} reads absence as "not known").
    if (typeof input.runRoot === 'boolean') configSnapshot.__runRoot = input.runRoot;
    // [ADR-0165 D6] The run's agent chain, which the approval's writes on the
    // record carry; kept here so a decision after a restart carries it too.
    stampRequestAgentChain(configSnapshot, context);
    // ADR-0044 round numbering: rounds of a revise loop share the run — count
    // this (run, node)'s prior requests; the new one is round N+1. Stamped on
    // the snapshot (precedent: __flowLabel), so no schema migration. An
    // approval's first request is round 1 by {@link judgeOpening}.
    if (!first) try {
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
      pending_approver_labels: await this.display.slateLabels(approvers),
      payload_json: input.record != null ? JSON.stringify(this.snapshotRecord(input.object, input.record)) : null,
      // [ADR-0019 R3, #40399] The approval's prior values and the record as
      // this request opens, beside the snapshot (`held-readings-store.ts`).
      prior_values_json: await heldReadingsAtOpening(this.engine, {
        object: input.object, recordId: input.recordId, runId: input.runId, rootRunId: input.rootRun?.runId ?? null,
        record: input.record, previous: input.previous, stored: storedRecord ?? null,
        statusField: input.config.approvalStatusField ?? null, ...(first ? { first } : {}),
        ...(excludedUsers ? { excludedUsers } : {}),
      }, this.logger),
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
    if (first) noteRequestOfActionRow(this.engine, row, { laterStep: false });
    await this.syncApproverIndex(id, [...approvers, ...standby.map(standbyEntry)], requestOrg, now, platformSlotOpened);
    // [ADR-0162 Execution item 8] A new request of the approval ends the
    // passage its earlier decisions began: their marks are cleared.
    await this.clearEarlierMarks(row);
    await this.engine.insert('sys_approval_action', await this.display.actionRow(row, {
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
      await this.engine.insert('sys_approval_action', await this.display.actionRow(row, {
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
      await this.engine.insert('sys_approval_action', await this.display.actionRow(row, {
        id: exclusionNote.action_id, request_id: id, organization_id: requestOrg,
        step_name: input.nodeId, step_index: 0, action: 'comment',
        actor_id: null,
        comment: submitterExclusionNoteText(exclusionNote),
        created_at: now,
      }), { context: SYSTEM_CTX });
    }
    // And the remedy, when no one can decide it: the same shape again.
    if (noApproverNote) {
      await this.engine.insert('sys_approval_action', await this.display.actionRow(row, {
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
        row.submitter_id ?? null, requestOrg, requestAgentChain(row), undefined, { request: row, step: input.nodeId, opening },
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
    //
    // [#46497] A chain that ended at somebody an exclusion took off the slate
    // put nobody in the slot: it is not recorded, and nobody is told of it.
    // The exclusion's own note says what became of the slot.
    const handedTo = new Map(substitutions.map((sub) => [sub.from, sub.to] as const));
    const chainEnd = (at: string): string => {
      const seen = new Set<string>();
      while (handedTo.has(at) && !seen.has(at)) {
        seen.add(at);
        at = handedTo.get(at)!;
      }
      return at;
    };
    const substituted = substitutions.filter((sub) => {
      const end = chainEnd(sub.to);
      return !takenOff.has(end) || approvers.includes(end);
    });
    const oooNames = await this.display.resolveUserNames(substituted.flatMap((sub) => [sub.from, sub.to]));
    const oooPerson = (userId: string): string => oooNames.get(userId) || userId;
    // [#26181] The record each body names is the recipient's to read (`notify()`).
    const subjectRecord = { object: input.object, recordId: input.recordId };
    for (const sub of substituted) {
      await this.engine.insert('sys_approval_action', await this.display.actionRow(row, {
        id: uid('aact'), request_id: id, organization_id: requestOrg,
        step_name: input.nodeId, step_index: 0, action: 'ooo_substitute',
        actor_id: null,
        comment: `${sub.from} → ${sub.to}${sub.reason ? ` — ${sub.reason}` : ''}`,
        created_at: now,
      }), { context: SYSTEM_CTX });
      await this.notifier.notify({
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
      await this.notifier.notify({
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
        row.submitter_id ?? null, requestOrg, requestAgentChain(row), undefined, { request: row, step: input.nodeId },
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
    const toldByOoo = new Set(substituted.map((sub) => sub.to));
    const openedOn = new Set(approvers.filter((a) => a && !a.includes(':') && !toldByOoo.has(a)));
    //
    // [#24978] And it rides as catalog keys beside that literal, so each
    // approver reads it in their own language, rendered at delivery.
    for (const approver of openedOn) {
      await this.notifier.notify({
        topic: 'approval.requested',
        organizationId: requestOrg,
        audience: [approver],
        actorContext: context,
        source: { object: 'sys_approval_request', id },
        dedupKey: `approval-${handingOn.includes(approver) ? 'hand-on' : 'requested'}-${id}-${approver}`,
        about: { object: input.object, recordId: input.recordId },
        // [#47665] Somebody who may only hand it on is asked for that.
        text: (subject) => approvalNotificationText(handingOn.includes(approver)
          ? { title: 'approvalHandOnTitle', body: 'approvalHandOnBody', params: subject }
          : { title: 'approvalRequestedTitle', body: 'approvalRequestedBody', params: subject }),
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
    // declared half is read there, once, through the timeline's resolver.
    // [#46497] While somebody still has to decide, the note stands alone: the
    // submitter is told once the request waits on nobody.
    if (noApproverNote && !noApproverNote.place) await this.tellSubmitterOfNoApprover(row, noApproverNote);

    const opened = rowFromRequest(row);
    await this.actors.projectWorkingTimeDue([row], [opened]);
    return opened;
  }

  /** Tell the submitter of request `row` what its no-approver note says: nobody can decide it yet. */
  private async tellSubmitterOfNoApprover(row: any, note: NoApproverNote): Promise<void> {
    if (!row.submitter_id) return;
    const declared = await this.display.notePositionLabels(noApproverPositions(note), undefined);
    const { id: body, params } = noApproverNotice(note, (name) => declared.get(name));
    await this.notifier.notify({
      topic: 'approval.comment',
      organizationId: row.organization_id ?? null,
      audience: [String(row.submitter_id)],
      source: { object: 'sys_approval_request', id: row.id },
      // A request can come to wait on nobody more than once: each time is news.
      dedupKey: `approval-no-approver-${row.id}${note.earlier ? `-${note.earlier.length}` : ''}`,
      about: { object: String(row.object_name), recordId: String(row.record_id) },
      text: (subject) => approvalNotificationText({
        title: 'approvalNoApproverTitle', body, params: { ...subject, ...params },
      }),
    });
  }

  /**
   * True when the approve tally satisfies the node's `behavior` (#3266):
   *  - `unanimous` — every resolved approver approved.
   *  - `quorum` — at least `minApprovals` distinct approvals (default = all).
   *  - `per_group` — every group reached `minApprovals` approvals (default 1).
   * Thresholds are clamped to the resolvable count / group size, so a mis-set
   * value can never deadlock a request. [#46497] Where the step's
   * `excludeUsersInFields` took somebody off, the number asked is the one the
   * request keeps (`approval-service/excluded-places.ts`).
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
      const need = quorumNeed(config as CountedStep & SlotSnapshot, original.length || 1);
      // Count distinct approvals (robust to OOO/reassign changing who holds a slot).
      return approved.size >= need;
    }
    if (behavior === 'per_group') {
      const needs = groupNeeds(config as CountedStep & SlotSnapshot, groupMap);
      const groups = Object.keys(needs);
      if (!groups.length) return true; // nothing to gate
      const got: Record<string, number> = {};
      for (const a of approved) for (const g of (groupMap[a] ?? [])) got[g] = (got[g] ?? 0) + 1;
      return groups.every(g => (got[g] ?? 0) >= needs[g]);
    }
    return true; // first_response and unknown → first approval finalizes
  }

  /**
   * What the recorded approvals of `row` amount to, `slot`'s own vote counted
   * whether or not it is recorded yet.
   */
  private async tallyApprovals(
    row: any, config: ApprovalNodeConfig, behavior: string, slot?: string,
  ): Promise<{ satisfied: boolean; stillAsked: string[]; approved: Set<string> }> {
    const acts = await this.engine.find('sys_approval_action', {
      where: { request_id: row.id, step_index: 0, action: 'approve' }, limit: 1000, context: SYSTEM_CTX,
    });
    // The SLOTS approved so far — `acted_as`, never `actor_id`: a slot is
    // compared only with the slot column (#21411).
    const approved = new Set<string>((acts ?? []).map((a: any) => String(a.acted_as ?? '')).filter(Boolean));
    if (slot !== undefined) approved.add(slot);

    // Tally against the OPEN-time snapshot (already OOO-substituted) for
    // every behavior that carries one. Re-resolution survives ONLY as the
    // back-compat path for requests opened before the snapshot existed —
    // it cannot ever run for an `expression` approver (#3447 P2: decide has
    // no flow variables to evaluate against; open time is the only
    // resolution point), and those always have a snapshot.
    const snapshotGroups = (config as any).__approverGroups as Record<string, string[]> | undefined;
    // A directory outage must not fail the vote: the legacy re-resolution keeps
    // the literal slot it always kept (ADR-0142 D6's refusal is the node's, at
    // open time).
    const original = snapshotGroups
      ? Object.keys(snapshotGroups)
      : await this.resolver.expandApprovers(
        { approvers: config.approvers }, parseJson(row.payload_json, undefined), row.organization_id ?? null,
        {
          onDirectoryFailure: 'literal',
          // [ADR-0150 D3] The step's flow is the row's `flow:<name>` process,
          // [#31696] read from the request's own slot.
          callerPackageId: this.runs.flowPackageOf(await this.runs.requestFlowKey(row)),
          subject: subjectOfRequest(row),
        },
      );
    return {
      satisfied: this.isApprovalSatisfied(behavior, config, original, snapshotGroups ?? {}, approved),
      stillAsked: holdersStillAsked(config as SlotSnapshot, original, approved), approved,
    };
  }

  /**
   * [#42744] The request as it reads now, when it is still `pending` and its
   * recorded approvals satisfy the step; `undefined` otherwise. Where they do
   * not, a slot whose vote is recorded and that the slate still names is taken
   * off it: a co-signer who claimed before that vote was recorded wrote it back.
   */
  private async rowOfCompletedTally(requestId: string, behavior: string): Promise<any | undefined> {
    for (let attempt = 1; attempt <= CLAIM_ATTEMPTS; attempt++) {
      const rows = await this.engine.find('sys_approval_request', {
        where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
      });
      const row: any = Array.isArray(rows) ? rows[0] : undefined;
      if (row?.status !== 'pending') return undefined;
      const tally = await this.tallyApprovals(row, parseJson(row.node_config_json, { approvers: [] } as any), behavior);
      if (tally.satisfied) return row;
      const slate = pendingSlateOf(row);
      const waiting = slate.filter((a) => !tally.approved.has(a) || tally.stillAsked.includes(a));
      if (waiting.length === slate.length) return undefined;
      try {
        await claimTransition(this.transitions, row, {
          pending_approvers: waiting.join(','), pending_approver_labels: await this.display.slateLabels(waiting),
        });
        return undefined;
      } catch (err) {
        if (!(err instanceof LostTransitionClaim)) throw err;
      }
    }
    return undefined;
  }

  /**
   * [#42744] Claim the outcome of a tally whose last vote is already recorded.
   * Answers the row it landed on; `undefined` when another call moved the
   * request out of `pending`, or its votes no longer satisfy the step.
   */
  private async claimCompletedTally(
    requestId: string, behavior: string, from: any, claim: (row: any) => Promise<TransitionClaim>,
  ): Promise<any | undefined> {
    let row: any = from;
    for (let attempt = 1; row && attempt <= CLAIM_ATTEMPTS; attempt++) {
      try {
        await claim(row);
        return row;
      } catch (err) {
        if (!(err instanceof LostTransitionClaim)) throw err;
        row = await this.rowOfCompletedTally(requestId, behavior);
      }
    }
    if (row) {
      this.logger?.error?.(
        '[approvals] every vote this request needs is recorded, but its outcome could not be written because its '
        + 'slate kept changing. It stays pending; an administrator can approve it.',
        undefined, { request: requestId },
      );
    }
    return undefined;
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
   *
   * [#46537] A value whose lookup failed was judged neither way, so the decision
   * is refused with `INVALID_STATE` (409): nothing is recorded, and the approver
   * is asked to try again. What the store said goes to the log.
   */
  private async assertDecisionOutputsMatchDeclarations(
    outputs: Record<string, unknown>,
    defs: ReturnType<typeof normalizeDecisionOutputs>,
    organizationId: string | null,
    subject: ApprovalSubject,
    requestId: string,
    context: ExecutionContext,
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
        let why: string | undefined;
        try {
          why = await this.decisionOutputValueRefusal(kind, v, organizationId, subject);
        } catch (err) {
          this.logger?.warn?.('[approvals] a decision was refused: a value it carries could not be checked, because a read failed', {
            request: requestId, output: def.key, type: kind, error: err instanceof Error ? err.message : String(err),
          });
          // The console words an unmarked 409 as "already decided", so the
          // approver's own sentence rides as `userMessage`.
          throw Object.assign(
            new Error(
              `INVALID_STATE: ${path}: '${v}' could not be checked as a ${noun}, because a read behind the check failed. `
              + 'Nothing was recorded and the request is still pending. Try again in a moment.',
            ),
            {
              cause: err,
              userMessage: this.display.readerLabels(context)?.sentence(approvalMessageKey('approvalDecisionValueUnchecked'), {})
                ?? enMessages.approvalDecisionValueUnchecked,
            },
          );
        }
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
   *  - `user`: a record id an account carries — {@link ApproverHolders.reassignTargetRefusal}
   *    asked with no organization, as a `user` approver asks it. A slot
   *    address (`kind:value`) or an email is not a record id.
   *  - `department`: an active department of the organization —
   *    {@link ApproverHolders.businessUnitIsLive}, the seed check of the department expansion.
   *  - `team`: a `sys_team` row ({@link ApproverHolders.readTeamRow}) not owned by another
   *    organization.
   *  - `position`: a machine name someone the request's record routes to holds —
   *    {@link ApproverHolders.expandPositionUsers}, which matches `sys_user_position.position`
   *    by name. A `sys_position` id names no holder there, so it is refused.
   *
   * [#46537] A failed read proves nothing, so it throws and the caller refuses
   * the decision. An object this stack does not have is no failed read: there
   * is no directory to judge a user, a department or a team by, and the value
   * stands; the position expansion answers its own absences with nobody.
   */
  private async decisionOutputValueRefusal(
    kind: string,
    value: string,
    organizationId: string | null,
    subject: ApprovalSubject,
  ): Promise<string | undefined> {
    try {
      if (kind === 'user') {
        if (value.includes(':') || value.includes('@')) return 'is not a user id';
        return (await this.holders.reassignTargetRefusal(value, null)) === undefined ? undefined : 'names no user';
      }
      if (kind === 'department') {
        return (await this.holders.businessUnitIsLive(value, organizationId))
          ? undefined : 'names no active department in this request\'s organization';
      }
      if (kind === 'team') {
        const row = await this.holders.readTeamRow(value);
        if (!row) return 'names no team';
        const teamOrg = teamOrganizationOf(row);
        return organizationId && teamOrg && teamOrg !== String(organizationId)
          ? 'is a team of another organization' : undefined;
      }
      if (kind === 'position') {
        if ((await this.holders.expandPositionUsers(value, organizationId, subject)).length) return undefined;
        return `is not a position anyone holds in ${subject.byCompany
          ? 'the company of this request\'s record or above it' : 'this request\'s organization'} (a position is named by its machine name)`;
      }
    } catch (err) {
      const directory = { user: 'sys_user', department: 'sys_business_unit', team: 'sys_team' }[kind];
      if (directory && isObjectAbsentError(err, directory)) return undefined;
      throw err;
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
  ): Promise<{ request: ApprovalRequestRow; runId: string | null; nodeId: string | null; finalized: boolean; decision: 'approve' | 'reject'; outputs?: Record<string, unknown>; outputsBy?: ValueSupplier[]; restore?: ApprovalRestoreOutcome }> {
    if (!requestId) throw new Error('VALIDATION_FAILED: requestId is required');
    // [ADR-0090 D10] A decision whose delegation link names no person, or
    // that names no acting user beside its delegation, cannot be bounded as
    // that delegation, and is never read as in person: refused before anything
    // is read or written.
    const decisionWhat = 'decide an approval request';
    if (requestDelegationOf(context, decisionWhat) && !actingUserId(context)) {
      throw delegatedContinuationRefusal(decisionWhat);
    }
    const actorId = await this.actors.resolveActor(input?.actorId, context);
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
    // [#47665] Not on a step whose decision is left to the approvers it names.
    const overrides = this.actors.isOverrideActor(context, raw.organization_id ?? null, pendingApprovers);
    const isOverride = overrides && (context.isSystem === true || !namedApproversOnly(raw));
    const slot = await this.slotTakenOn(raw, actorId, context);
    const isSlotHolder = slot !== undefined;
    const handsOnOnly = !isSlotHolder && await this.slotTakenOn(raw, actorId, context, handingOnOf) !== undefined;
    // [#47725] Somebody the step names for when its approvers are away: they
    // hold no slot, and their decision ends the step as an override's does.
    const viaStandby = !isSlotHolder && await this.slotTakenOn(raw, actorId, context, standbySlateOf) !== undefined;
    if (!isSlotHolder && !isOverride && !viaStandby) {
      if (overrides || handsOnOnly) {
        throw this.namedApproversRefusal(
          `actor '${actorId}' is no approver of this step, and its namedApproversOnly leaves the decision to them: `
          + 'the administrator override does not reach it', context);
      }
      throw new Error(`FORBIDDEN: actor '${actorId}' is not a pending approver`);
    }
    // #4466 — the audit fact this decision would otherwise drop: the actor was
    // admitted ONLY by the override branch, holding no slot in the staffed
    // slate. An admin who IS a slot holder is approving normally, so the two
    // conditions are recorded apart rather than collapsed into "actor is admin".
    const viaOverride = isOverride && !isSlotHolder && !viaStandby;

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
    const refuseOwnApproval = async (
      refusal: SubmitterApprovalRefusal,
      message: (remedy: string | undefined) => string,
      noOneElse = namesNoOneBut(pendingApprovers, String(raw.submitter_id ?? '')),
    ): Promise<never> => {
      const reader = this.display.readerLabels(context);
      const labels = noOneElse
        ? await this.display.notePositionLabels(slatePositions(pendingApprovers), reader)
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
    // [#46497] The people the step's `excludeUsersInFields` keeps out, by the
    // same check at the same place: whatever put a slot in their hands after
    // the request opened, and through the override too. The refusal does not
    // say which field names them.
    const excludedIds = input.decision === 'approve' ? excludedUserIdsOf(raw) : [];
    if (decider && excludedIds.includes(decider)) {
      await refuseOwnApproval('excludeUsers', (remedy) =>
        `FORBIDDEN: '${decider}' is somebody this approval step keeps from approving (excludeUsersInFields), so they `
        + `cannot approve it. ${remedy
          ?? 'Another approver on the step decides it; if they hold the only slot, reassign it to someone else.'}`,
      namesNoOneBut(pendingApprovers, ...excludedIds));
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
    // with the key missing. The escalation sweep's auto-decision then takes
    // the `notify` action instead (#39155): the request stays pending, its
    // approvers and submitter are told the SLA lapsed, and the timeline says
    // the automatic decision was not applied, instead of advancing into a
    // broken node.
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
      await this.assertDecisionOutputsMatchDeclarations(acceptedOutputs, declaredDefs, org, subjectOfRequest(raw), requestId, context);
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
    await this.runs.assertRunResumable(runId, requestId);
    await this.runs.assertRunWaitsOn(runId, requestId);
    // Rule: a decision is taken only when the step has a branch for it. A vote
    // that does not finish the step is judged too, as above.
    const noBranch = await this.runs.missingBranch(raw, APPROVAL_BRANCH_LABELS[input.decision], this.display.readerLabels(context)?.sentence);
    if (noBranch) throw noBranch;

    // Rule: an agent never moves another person's run — refused before any write.
    await refuseDelegatedMoveOfAnotherPersonsRun(context, raw, this.automation, decisionWhat);

    // [Ruling record 7344644972, option A] The service that owns this step's
    // flow judges the decision before any of it is written: a refusal answers
    // 403 with its userMessage and leaves the request pending, its approver
    // index unchanged and its run parked. Last of the refusals, for every
    // verb and the override arm alike.
    await this.decisionAdmissions.admit(raw, {
      decision: input.decision, actorId: recordedActor(context), viaOverride, comment: input.comment,
    }, context);

    // [#42744] Written once this decision's claim on the request has landed.
    const recordDecision = (claim: TransitionClaim) => recordClaimedAction(
      this.transitions, claim, { kind: input.decision, actorId: recordedActor(context) },
      async () => this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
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
        // [#47725] And so is a stand-by approver's.
        via_standby: viaStandby,
        attachments: input.attachments?.length ? input.attachments : null,
        created_at: now,
        // The row's writes act in the request's organization, so a file copy its
        // attachments field makes is stamped with it, as the row is.
      }), { context: { ...SYSTEM_CTX, ...(org ? { tenantId: org } : {}) } }),
    );

    // Multi-approver aggregation on approve (#3266). A rejection always
    // finalizes the node (one veto), so only the approve path can hold it open.
    // `first_response` finalizes on the first approval (falls straight through).
    const behavior = config.behavior ?? 'first_response';
    // The row the outcome is written on: this door's read, or, for a vote that
    // turned out to complete the tally once recorded, the row read after it.
    let row = raw;
    // A privileged override (an admin rescuing a stuck request, #3424) is an
    // authoritative decision, not one vote among the resolved slate — it
    // finalizes the node immediately, regardless of `unanimous`/`quorum`/
    // `per_group`. Only a real slot holder's approval feeds the multi-approver
    // tally below.
    if (input.decision === 'approve' && behavior !== 'first_response' && isSlotHolder) {
      // An earlier approver decides the slots handed to them since.
      const settled = settleHandedSlots(config as SlotSnapshot, slot);
      const tally = await this.tallyApprovals(raw, config, behavior, slot);
      if (!tally.satisfied) {
        const stillPending = tally.stillAsked;
        // [#46497] Everybody left has approved and the step asks for one more
        // person: the request waits on nobody, and says so.
        const earlier = noApproverNotesOf(config);
        const waitsOnNobody: NoApproverNote | undefined = !stillPending.length && openPlacesOf(config as SlotSnapshot)
          ? { action_id: uid('aact'), ...(earlier.length ? { earlier } : {}) } : undefined;
        const claim = await claimTransition(this.transitions, raw, {
          pending_approvers: stillPending.join(','), updated_at: now,
          pending_approver_labels: await this.display.slateLabels(stillPending),
          // #3447 P2: a mid-tally approval may carry outputs too (unanimous /
          // per_group co-sign, each approver contributing their declared keys)
          // — accumulate them on the snapshot so the FINALIZING decision hands
          // the merged set to the flow.
          ...(acceptedOutputs || settled || waitsOnNobody ? {
            node_config_json: JSON.stringify({
              ...config,
              ...(waitsOnNobody ? { [NO_APPROVER_NOTE_SNAPSHOT_KEY]: waitsOnNobody } : {}),
              ...(acceptedOutputs ? {
                __decisionOutputs: { ...((config as any).__decisionOutputs ?? {}), ...acceptedOutputs },
                [DECISION_OUTPUTS_BY_KEY]: outputSuppliersWith(config, context),
              } : {}),
            }),
          } : {}),
        });
        await recordDecision(claim);
        // [#42744] A co-signer who claimed between this claim and its action
        // row could not count this vote, so the vote that is recorded last
        // completes the tally.
        const completed = await this.rowOfCompletedTally(requestId, behavior);
        if (!completed) {
          if (waitsOnNobody) {
            await this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
              id: waitsOnNobody.action_id, request_id: requestId, organization_id: org,
              step_name: nodeId, step_index: 0, action: 'comment', actor_id: null,
              comment: noApproverNoteText(waitsOnNobody), created_at: this.clock.now().toISOString(),
            }), { context: SYSTEM_CTX });
            await this.tellSubmitterOfNoApprover(raw, waitsOnNobody);
          }
          await this.syncMovedSlate(requestId, org, now);
          // [#40977] Whoever this decision took off the slate leaves the bell; the decider's own notices stay with the caller.
          await this.notifier.clearActNoticesOfLeavers(requestId, pendingApprovers, stillPending, [actorId, slot]);
          const fresh = await this.readBackRequest(requestId, context);
          return { request: fresh, runId, nodeId, finalized: false, decision: input.decision };
        }
        row = completed;
      }
    }

    const finalStatus = input.decision === 'approve' ? 'approved' : 'rejected';
    // #3447 P2: the full accumulated output set — earlier co-sign votes' plus
    // this finalizing decision's — resumes the run and stays snapshotted for
    // the audit trail ("what did the approvers hand the flow").
    const outputsOf = (from: any): Record<string, unknown> | undefined =>
      acceptedOutputs || from.__decisionOutputs
        ? { ...(from.__decisionOutputs ?? {}), ...(acceptedOutputs ?? {}) }
        : undefined;
    // Whoever sent them: an earlier vote's voter, and this decider where this
    // decision carries some. A decider who only decides sends none.
    const outputsBy = (from: any): ValueSupplier[] =>
      acceptedOutputs ? outputSuppliersWith(from, context) : outputSuppliersOf(from);
    // [ADR-0165 D6] A person's decision ends the run's agent chain, by the
    // test the engine asks of the segment it resumes: this decision's writes
    // on the record carry none, and the request keeps that it ended, so a
    // write the door holds back until the approval is judged carries none
    // either (`approval-service/agent-chain-carry.ts`).
    const endsChain = decisionEndsRequestChain(context) && requestAgentChain(raw) !== undefined;
    const agentChain = endsChain ? undefined : requestAgentChain(raw);
    // A reject puts no value back while another approval opened since is open.
    const left = finalStatus === 'rejected' ? await this.leftToOtherApprovals(raw) : undefined;
    // [ADR-0162 Execution item 8] The decision leaves the mark on a request of
    // an approval the check stamped, in the update that records it.
    const held = !!config.approvalStatusField && this.holdsBackDecision(raw, config.approvalStatusField);
    const claimOutcome = (from: any): Promise<TransitionClaim> => {
      const snapshot: any = from === raw ? config : parseJson(from.node_config_json, config);
      const outputs = outputsOf(snapshot);
      return claimTransition(this.transitions, from, {
        status: finalStatus, pending_approvers: null, pending_approver_labels: null, completed_at: now, updated_at: now,
        ...(stampOf(raw) !== undefined ? { unjudged_since: now } : {}),
        ...(outputs || endsChain || held ? {
          node_config_json: JSON.stringify({
            ...snapshot,
            ...(outputs ? { __decisionOutputs: outputs, [DECISION_OUTPUTS_BY_KEY]: outputsBy(snapshot) } : {}),
            ...(endsChain ? { [AGENT_CHAIN_ENDED_KEY]: true } : {}),
            ...(held ? { [OUTCOME_HELD_KEY]: true } : {}),
          }),
        } : {}),
      });
    };
    if (row === raw) {
      await recordDecision(await claimOutcome(raw));
    } else {
      // The vote is recorded and completes the tally. Where another call moves
      // the request first, that call's outcome stands and it resumes the run.
      const landed = await this.claimCompletedTally(requestId, behavior, row, claimOutcome);
      if (!landed) {
        const fresh = await this.readBackRequest(requestId, context);
        return { request: fresh, runId, nodeId, finalized: false, decision: input.decision };
      }
      row = landed;
    }
    const decidedOn: any = row === raw ? config : parseJson(row.node_config_json, config);
    const mergedOutputs = outputsOf(decidedOn);
    await this.syncApproverIndex(requestId, [], org, now);
    // [#40977] The decision ended the step: no other approver can act on it now.
    await this.notifier.clearActNoticesOfLeavers(requestId, pendingApprovers, [], [actorId, slot]);
    if (config.approvalStatusField && !held) {
      await this.mirrorStatusField(
        raw.object_name, raw.record_id, config.approvalStatusField, finalStatus,
        actingUserId(context), org, agentChain, undefined, { request: raw, step: nodeId },
      );
    }
    // [ADR-0019 amendment R1 ▲1, #40399] A reject puts the record back, with
    // the mirror's write and before the run is resumed.
    const restore = left
      ? await this.restoreUnlessOpen(left.open, {
        request: raw, movedTest: true, actorId: actingUserId(context) ?? null, claimedFromPending: raw.status === 'pending',
      }, agentChain)
      : undefined;
    const fresh = await this.readBackRequest(requestId, context);
    return { request: fresh, runId, nodeId, finalized: true, decision: input.decision, outputs: mergedOutputs, outputsBy: outputsBy(decidedOn), ...(restore ? { restore } : {}) };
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
   * The restore at a transition ({@link restoreAt}), unless another approval
   * that opened on the record since is still `open`
   * ({@link leftToOtherApprovals}): that one puts these values back too, if it
   * ends without approving. Asked again after the claim, so that of two that
   * end at the same time the later one finds the other ended.
   */
  private async restoreUnlessOpen(open: boolean, at: RestoreAt, agentChain: unknown): Promise<ApprovalRestoreOutcome | undefined> {
    if (open && (await this.leftToOtherApprovals(at.request)).open) return undefined;
    return this.restoreAt(at, agentChain);
  }

  /**
   * [ADR-0019 amendment R1, R4, #40399] The restore at a transition
   * (`prior-values-restore.ts`), written with `agentChain`, the run's agent
   * chain as the status mirror of the same transition carries it (ADR-0165 D6).
   */
  private restoreAt(at: RestoreAt, agentChain: unknown): Promise<ApprovalRestoreOutcome | undefined> {
    return restorePriorValues({
      engine: this.engine,
      logger: this.logger,
      systemContext: SYSTEM_CTX,
      now: () => this.clock.now().toISOString(),
      actionRow: (request, row) => this.display.actionRow(request, row),
      // The status mirror's attribution: the person as the system, else the system.
      writeContext: async (object, recordId, actorId, org, live) => asApprovalWrite(withAgentChain(
        actorId ? await this.attributedMirrorContext(object, recordId, actorId, org, live) : SYSTEM_CTX,
        agentChain,
      ), at.request),
      closedValuesOf: (object, field) => this.closedValuesOf(object, field),
      // [R4 ▲5] The approval's own flow is its root run's, read as the restore is written.
      flowNameOfRun: async (runId) => {
        if (typeof this.automation?.getRun !== 'function') return undefined;
        const run = await this.automation.getRun(runId, { strict: true });
        return typeof run?.flowName === 'string' && run.flowName ? run.flowName : undefined;
      },
    }, at);
  }

  /** [ADR-0019 amendment R5] A refused restore where nobody is at the door (`restore-refused-notice.ts`). */
  private noticeRefusedRestore(request: any, outcome: ApprovalRestoreOutcome | undefined): Promise<void> {
    return noticeRefusedRestore({ holders: this.holders, notifier: this.notifier, logger: this.logger }, request, outcome);
  }

  /**
   * [ADR-0019 amendment R5] The fields a restore names, as `context` may be
   * served them: narrowed exactly as the approval's prior values are, through
   * the one seam that narrows those (`ApprovalDisplay.redactPayloads` over the
   * reader's field answer). The names are the prior-value set's own keys, so a
   * withheld field and a field never held are the same absent member.
   */
  private async servedRestoreFields(
    fields: RestoreFieldOutcomes,
    object: unknown,
    context: ExecutionContext,
    served?: ReadonlyMap<string, SnapshotFieldAnswer>,
  ): Promise<RestoreFieldOutcomes> {
    const name = String(object ?? '');
    const answer = served ?? await this.display.servedFields([name], context);
    const row: Record<string, unknown> = { object_name: name, prior_values: { ...fields } };
    this.display.redactPayloads([row as any], answer, context);
    const kept = row.prior_values;
    return kept && typeof kept === 'object' && !Array.isArray(kept) ? (kept as RestoreFieldOutcomes) : {};
  }

  /** [ADR-0019 amendment R5] The answer's `restore`, narrowed to the caller's readable fields; `{}` when there is none. */
  private async servedRestore(
    outcome: ApprovalRestoreOutcome | undefined,
    object: unknown,
    context: ExecutionContext,
  ): Promise<{ restore?: ApprovalRestoreOutcome }> {
    if (!outcome) return {};
    const kept = await this.servedRestoreFields(restoreFieldsOfOutcome(outcome), object, context);
    return { restore: restoreOutcomeNarrowedTo(outcome, kept) };
  }

  /**
   * [ADR-0019 amendment R5] Each `restore` row's fields, narrowed to the
   * reader, as `restore`; whether it put back none, as `restore_unchanged`;
   * a refused one's cause, as `restore_refused_cause`, and the rule an app
   * refusal names, as `restore_refused_rule`.
   */
  private async attachRestoreFields(
    actions: ApprovalActionRow[],
    raws: readonly any[],
    object: unknown,
    context: ExecutionContext,
  ): Promise<void> {
    const name = String(object ?? '');
    let served: ReadonlyMap<string, SnapshotFieldAnswer> | undefined;
    // The column is `internal: true`, so no `find` serves it: read by id.
    const ids = raws.filter((_, i) => actions[i]?.action === 'restore').map((r) => String(r?.id));
    const stored = ids.length && this.engine.resolveInternalField
      ? await this.engine.resolveInternalField('sys_approval_action', ids, RESTORE_OUTCOME_COLUMN).catch((err: any) => {
        this.logger?.warn?.('[approvals] the restore rows\' fields could not be read: the trail is served without them', {
          rows: ids.length, error: err?.message ?? String(err),
        });
        return new Map();
      })
      : undefined;
    for (let i = 0; i < actions.length; i++) {
      if (actions[i]?.action !== 'restore') continue;
      // A refused one's cause, off the sentence the platform wrote for it as
      // the row's `comment` (the stored one: the reader's copy is rendered
      // after this). It names no field, and every reader is served the
      // sentence it is read off, so it is not narrowed either.
      const cause = restoreRefusalCauseOfNote(raws[i]?.comment);
      if (cause) actions[i].restore_refused_cause = cause;
      // The rule an app refusal names, off the same sentence: the subject an
      // administrator acts on, served beside the cause so it can be drawn.
      const rule = restoreRefusedRuleOfNote(raws[i]?.comment);
      if (rule) actions[i].restore_refused_rule = rule;
      const raw = stored ? stored.get(String(raws[i]?.id)) : raws[i]?.[RESTORE_OUTCOME_COLUMN];
      const fields = storedRestoreFields(raw);
      if (!fields) continue;
      // Whether it put back nothing, off the whole outcome: it names no field,
      // and the activity feed tells every reader as much (`unchanged`).
      actions[i].restore_unchanged = restorePutBackNothing(fields);
      served ??= await this.display.servedFields([name], context);
      actions[i].restore = await this.servedRestoreFields(fields, name, context, served);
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
   * `ApprovalNotifier.notifyDecisionOutcome`).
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
      result.request, `the ${result.decision} decision`, { requestId: String(requestId), actorId: actingUserId(context) }, { by: context },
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
      // [ADR-0090 D10] A decision a delegated agent makes moves the run to a
      // segment bounded as that delegation: the decider's delegation, off the
      // decision request's own context, only beside a decider.
      const delegation = decider ? decisionDelegationOf(context) : undefined;
      // [ADR-0165 D6] Which credential admitted the decider, as the door marked it.
      const deciderCredential = decider ? deciderCredentialOf(context) : undefined;
      let outcome: Awaited<ReturnType<ApprovalRuns['resumeRecordedOutcome']>>;
      try {
        outcome = await this.runs.resumeRecordedOutcome(
          result.runId, requestId, `the ${result.decision} decision`,
          // The session that admitted the decider goes with their decision,
          // for the hooks of the resumed run's writes (`@objectstack/core`).
          // Who sent the outputs goes with them (`value-suppliers.ts`, `@objectstack/core`).
          suppliedBy(carryAdmittedSession(context, {
            branchLabel,
            // #3447 P2: accepted decision outputs ride the resume envelope and
            // land as `<nodeId>.<key>` flow variables — a later approval node's
            // `expression` approver reads them as `vars.<nodeId>.<key>`.
            // Reserved keys are spread LAST so no output can shadow them (the
            // whitelist already rejects them; this is defense in depth).
            output: { ...(result.outputs ?? {}), decision: result.decision, requestId },
            ...(decider ? { resumedBy: decider } : {}),
            ...(impersonatedBy ? { impersonatedBy } : {}),
            ...(delegation ?? {}),
            ...(deciderCredential ? { deciderCredential } : {}),
          }), result.outputsBy ?? []),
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
      await this.notifier.notifyDecisionOutcome(result.request, result.decision, input.comment, context);
    }
    // [ADR-0019 amendment R5] The clock's reject has nobody at the door.
    if (submitterToldBy === 'escalation') await this.noticeRefusedRestore(result.request, result.restore);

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
      ...(await this.servedRestore(result.restore, result.request?.object_name, context)),
    };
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
   * than resumed, with the runs that wait on it. A pending request whose step
   * has no `reject` branch ends its runs the same way.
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
   * {@link ApprovalActors.isOverrideActor} doc block and the viewer flag agree
   * at one point.
   */
  async recall(
    requestId: string,
    input: ApprovalRecallInput,
    context: ExecutionContext,
  ): Promise<ApprovalRecallResult> {
    if (!requestId) throw new Error('VALIDATION_FAILED: requestId is required');
    const actorId = await this.actors.resolveActor(input?.actorId, context);

    const rawRows = await this.engine.find('sys_approval_request', {
      where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
    });
    const raw: any = Array.isArray(rawRows) ? rawRows[0] : null;
    if (!raw) throw new Error(`REQUEST_NOT_FOUND: ${requestId}`);
    // [#46496] The one door that also reads a request as someone who may edit
    // its record, where the step says `recallBy: 'record_editors'`.
    const mayRecallAsEditor = this.recordEditorQuestion(context);
    await this.refuseUnreadableRequest(raw, requestId, context, mayRecallAsEditor);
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
      && this.actors.isOverrideActor(context, raw.organization_id ?? null, pendingSlateOf(raw));
    // [#47665] A waiting request of a step left to the approvers it names ends
    // by their decision alone: nobody takes it back, its submitter included.
    if (!context.isSystem && namedApproversOnly(raw)) {
      throw this.namedApproversRefusal(
        `request '${requestId}' waits at a step whose namedApproversOnly leaves it to its approvers, so actor `
        + `'${actorId}' cannot recall it`, context);
    }
    // A request with no submitter is recalled only through the arm above (a
    // system context or the override actor, on `pending`) or the arm below:
    // `actsAsSubmitter` answers no for every actor there.
    const asSubmitter = actsAsSubmitter(raw, actorId);
    // [#46496] A colleague who may edit the record, on a `pending` request of a
    // step that says so. Asked last, so the submitter's own recall and the
    // override ask nothing. Judged on the caller, ⛔ never on `actorId`.
    const asEditor = !overrideAdmits && !asSubmitter && await mayRecallAsEditor(raw);
    if (!overrideAdmits && !asSubmitter && !asEditor) {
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
    // [ADR-0090 D10] A continuation a delegated agent asks for runs as that
    // delegation: the requester and the delegation ride the reject edge's
    // resume. Read before anything is written, so a delegation that cannot be
    // bound refuses the recall whole. `{}` for a recall made in person.
    const delegated = carryAdmittedSession(context, continuationDelegationOf(context, 'recall an approval request'));
    // Rule: an agent never moves another person's run — refused before any write.
    await refuseDelegatedMoveOfAnotherPersonsRun(context, raw, this.automation, 'recall an approval request');
    // A recall goes on down the step's `reject` branch, the out-edge that
    // carries the label. Where the step has out-edges and none does, the recall
    // is still the submitter's way out, so it is recorded and its run is ended,
    // as from the revise window: it goes on along no other branch. Read before
    // the first write; a flow that cannot be read refuses the recall, 409.
    const noBranch = inReviseWindow ? undefined : await this.runs.missingBranch(raw, APPROVAL_BRANCH_LABELS.reject, undefined, true);

    // [Ruling record 7447207335, letter A] A recall ends the step as surely as
    // a rejection does, so the service that owns its flow judges it as it
    // judges a decision: after the refusals above, before the first write,
    // for every caller the gate above admits: on `pending` the submitter, a
    // system context, the override and [#46496] a record editor alike; on
    // `returned` the submitter alone, since neither the override nor the system arm reaches it
    // (#12775; a system call only by naming the submitter as its actor,
    // and then as the submitter). `viaOverride` is the arm taken: the
    // override admitted someone who is not the submitter, so it is never
    // `true` on `returned`, nor for a record editor.
    await this.decisionAdmissions.admit(raw, {
      decision: 'recall', actorId: recordedActor(context),
      viaOverride: overrideAdmits && !asSubmitter, comment: input.comment,
    }, context);

    const config = parseJson<ApprovalNodeConfig>(raw.node_config_json, { approvers: [], behavior: 'first_response' } as any);
    const org = raw.organization_id ?? null;
    const nodeId: string | null = raw.flow_node_id ?? raw.current_step ?? null;
    const runId: string | null = raw.flow_run_id ?? null;
    const now = this.clock.now().toISOString();

    // What this recall leaves to another approval on the record.
    const left = await this.leftToOtherApprovals(raw);
    // [ADR-0019 R8 ▲9, #40399] A recall from the revise window grows the held
    // set by the fields first changed inside the window.
    const windowHeld = inReviseWindow
      ? await heldReadingsAtWindowClose(this.engine, raw, config.approvalStatusField ?? null, this.logger)
      : undefined;
    const mark = this.putBackMark(raw, now);
    const claim = await claimTransition(this.transitions, raw, {
      status: 'recalled', pending_approvers: null, pending_approver_labels: null, completed_at: now, updated_at: now,
      ...mark,
      ...(windowHeld !== undefined ? { prior_values_json: windowHeld } : {}),
    });
    await recordClaimedAction(this.transitions, claim, { kind: 'recall', actorId: recordedActor(context) }, async () =>
      this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
        id: uid('aact'), request_id: requestId, organization_id: org,
        step_name: nodeId, step_index: 0, action: 'recall',
        actor_id: recordedActor(context), comment: input.comment ?? null, created_at: now,
      }), { context: SYSTEM_CTX }));
    await this.syncApproverIndex(requestId, [], org, now);
    // [#24577] A recall abandons the request: a field whose options do not
    // declare `recalled` goes back to its value at submit.
    // [ADR-0019 amendment R1 ▲1, R8 ▲9, #40399] A recall puts the record back,
    // before the run is resumed or cancelled; from the revise window, with
    // the grown set and without the moved-value test.
    const { done, restore } = await this.putBackRecord(raw, left, {
      mark: mark.unjudged_since, step: nodeId,
      restore: {
        request: windowHeld !== undefined ? { ...raw, prior_values_json: windowHeld } : raw,
        movedTest: !inReviseWindow,
        actorId: actingUserId(context) ?? null,
        claimedFromPending: raw.status === 'pending',
      },
    });
    // [ADR-0162 Execution item 8] The recall abandons the approval at its open
    // request: the marks its earlier decisions left are cleared, and its own.
    if (done) await this.clearEarlierMarks(raw, 'clear');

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
    if (runId && (inReviseWindow || noBranch)) {
      // No `reject` branch to go down: the revise-window node has none
      // (ADR-0044), or the step has none. The run is cancelled instead, with
      // the runs above it that wait on it, and a batch above them goes on.
      resumeError = this.runs.missingRunCapability(runId, requestId, 'the recall', 'cancelRun')
        ?? (noBranch && await this.runs.waitsElsewhere(runId, requestId, 'the recall'));
      if (!resumeError) {
        const ended = await this.runs.cancelRunsOfVoidedRequest(
          requestId, runId, raw.record_run_id ? String(raw.record_run_id) : undefined, delegated, noBranch ?? 'revise-window',
        );
        ({ resumeError, resumeFailure } = ended);
        if (ended.left.length > 0 || (noBranch && !ended.cancelled.includes(runId))) {
          resumeError = `the recall was recorded on request ${requestId}, but the flow run(s) `
            + `${(ended.left.length > 0 ? ended.left : [runId]).map((id) => `'${id}'`).join(', ')} behind it could not be cancelled and may stay parked`;
        }
      }
    } else if (runId) {
      resumeError = this.runs.missingRunCapability(runId, requestId, 'the recall', 'resume')
        ?? await this.runs.waitsElsewhere(runId, requestId, 'the recall');
      if (!resumeError) {
        try {
          const bubbleStrand = await this.runs.serviceResume(runId, {
            branchLabel: APPROVAL_BRANCH_LABELS.reject,
            output: { decision: 'recall', requestId },
            correlation: requestId,
            ...delegated,
          }, 'labelled');
          resumed = true;
          if (bubbleStrand) {
            // [#15556; #15970] This door's OWN resume succeeded — `runId` did
            // advance — but the subflow parent it bubbled into did not, so
            // `resumed` stays `true` and the strand rides beside it exactly as
            // `ApprovalRecallResult.resumed`'s own docblock declares. Read
            // (and cleared) by `ApprovalRuns.serviceResume`; #17908 landed the
            // producer for the `decide` door and left this door's copy of the
            // value discarded. ⛔ No new log line: `bubbleToParent`'s `error`
            // line in `service-automation` already said this ONCE.
            resumeError =
              `RESUME_FAILED: the recall was recorded on request ${requestId} and its own flow run ` +
              `'${runId}' resumed, but the subflow parent above it — run '${bubbleStrand.runId}' — ` +
              `consumed its suspension and is now stranded: ${bubbleStrand.error}`;
            resumeFailure = ApprovalRuns.parentStrandReport(bubbleStrand);
          }
        } catch (err: any) {
          resumeError = err?.message ?? String(err);
          this.logger?.error?.('[approvals] resume after recall failed — the run may be stranded', {
            request: requestId, run: runId, error: resumeError,
          });
          // #13807's derivation, unchanged and re-used rather than re-invented:
          // the engine's own `AutomationResult.status` decides `repairable`,
          // never this door and never the message text.
          const status = ApprovalRuns.resumeStatusOf(err);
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
              ...ApprovalRuns.resumeRefusalOf(err),
            };
            await this.journalStrandedContinuation(requestId, {
              branchLabel: APPROVAL_BRANCH_LABELS.reject,
              output: { decision: 'recall', requestId },
              decision: 'recall', what: 'the recall',
              // [ADR-0090 D10] The requester's delegation, so a replay bounds the segment as the recall did.
              ...delegated,
            });
          }
        }
      }
    }

    // [ADR-0162 Execution item 8] After the resume or the cancel the recall
    // made, the door judges the approval.
    await this.judgeApprovalAfterDoor(raw, 'the recall', undefined, { by: context });

    // [#40763] The approvers it was waiting on are told, and the notices that
    // asked them to act on it leave their bell (`ApprovalNotifier.notifyRecall`).
    // [#46496, #39770] The submitter as well, where a colleague or an
    // administrator's override took it back. A system context passes the
    // override too: `notifyRecall` leaves the submitter out where the context
    // names no person.
    const takenBack = overrideAdmits || asEditor;
    await this.notifier.notifyRecall(raw, pendingSlateOf(raw), context, takenBack ? raw.submitter_id ?? undefined : undefined);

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
      ...(await this.servedRestore(restore, raw.object_name, context)),
    };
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
   * `ApprovalRuns.cancelRunsOfVoidedRequest`, which also cancels a `subflow` chain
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
   * [ADR-0090 D10] `context` is the delete's own execution context. A batch a
   * voided `map` item wakes is woken as the deleter's delegation when an
   * OAuth-delegated agent made the delete ({@link deletionDelegationOf}), and
   * on its own identity when the delete was in person, the system's, or came
   * with no context.
   *
   * @returns the request ids cancelled, the run ids cancelled with them
   *   (`cancelledRuns`), and the run ids that could not be and stay suspended
   *   (`suspendedRuns`).
   */
  async cancelForDeletedRecord(
    objectName: string,
    recordId: string,
    context?: ExecutionContext,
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
    /** [#42744] The claims lost per request; a request tried again joins the end of `pending`. */
    const lostClaims = new Map<string, number>();

    for (const raw of pending) {
      const requestId = String(raw?.id ?? '');
      if (!requestId) continue;
      const org = raw?.organization_id ?? null;
      const nodeId: string | null = raw?.flow_node_id ?? raw?.current_step ?? null;
      try {
        const claim = await claimTransition(this.transitions, raw, {
          status: 'cancelled',
          cancel_reason: RECORD_DELETED_CANCEL_REASON,
          pending_approvers: null, pending_approver_labels: null,
          completed_at: now,
          updated_at: now,
        });
        // `actor_id` is null on purpose and is the point of the `cancel` kind:
        // no person did this. Attributing it to a submitter (`recall`) or an
        // approver (`reject`) would file a decision nobody made.
        await recordClaimedAction(this.transitions, claim, { kind: 'cancel', actorId: null }, async () =>
          this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
            id: uid('aact'), request_id: requestId, organization_id: org,
            step_name: nodeId, step_index: 0, action: 'cancel',
            actor_id: null,
            // [#37531] The catalog's English; a reader with a locale is served it
            // re-composed from the request's columns (`localizeActionRows`).
            comment: recordDeletedCancelNoteText({ object, record }),
            created_at: now,
          }), { context: SYSTEM_CTX }));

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
        if (err instanceof LostTransitionClaim) {
          // [#42744] Only the slate moved (a co-signer's vote, a reassignment):
          // the request is still pending on a deleted record, so it is tried
          // again from the row as it reads now.
          const moved = await this.pendingRowOf(requestId);
          const tries = (lostClaims.get(requestId) ?? 0) + 1;
          lostClaims.set(requestId, tries);
          if (moved && tries < CLAIM_ATTEMPTS) {
            pending.push(moved);
            continue;
          }
          if (moved) {
            this.logger?.warn?.(
              '[approvals] could not auto-cancel a pending request whose record was deleted: its slate kept changing — '
              + 'it stays in the inbox pointing at a record that no longer exists',
              { object, record, request: requestId },
            );
            continue;
          }
          // A decision or a recall ended the request first, and owns its run.
          this.logger?.info?.('[approvals] a pending request of a deleted record was moved by another action first; it was not cancelled', {
            object, record, request: requestId,
          });
          continue;
        }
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
    // [ADR-0090 D10] The deleter's delegation, carried to the batch a voided
    // item wakes: read once, never thrown.
    const wake = deletionDelegationOf(context);
    for (const v of voided) {
      const ended = await this.runs.cancelRunsOfVoidedRequest(v.requestId, v.runId, v.recordRunId, wake);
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
    // [ADR-0090 D10] A continuation a delegated agent asks for runs as that
    // delegation, or is refused: a send-back's segment runs as the run's
    // submitter, never as the approver the agent acts for, so it is refused
    // before anything is read or written.
    refuseDelegatedSendBack(context);
    const actorId = await this.actors.resolveActor(input?.actorId, context);
    const raw = await this.loadPendingRow(requestId, context);
    const slot = await this.slotTakenOn(raw, actorId, context);
    if (!context.isSystem && slot === undefined) {
      throw new Error(`FORBIDDEN: actor '${actorId}' is not a pending approver`);
    }

    const config = parseJson<ApprovalNodeConfig>(raw.node_config_json, { approvers: [], behavior: 'first_response' } as any);
    const org = raw.organization_id ?? null;
    const nodeId: string | null = sendBackNodeOf(raw);
    const runId: string | null = raw.flow_run_id ?? null;

    // [#42272] The refusal speaks to the approver in their language (`userMessage`).
    await this.runs.assertReviseEdge(raw, nodeId, this.display.readerLabels(context)?.sentence);
    // A send-back exists to move the run to its revise window. If the run
    // is gone there is nothing to send back TO, so refuse before writing —
    // same reasoning as decideNode's pre-flight (#4420).
    await this.runs.assertRunResumable(runId, requestId);
    await this.runs.assertRunWaitsOn(runId, requestId);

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
    // Rule: a decision is taken only when the step has a branch for it, the
    // reject a send-back past the revision budget records included.
    const noBranch = priorSendBacks >= maxRevisions
      ? await this.runs.missingBranch(raw, APPROVAL_BRANCH_LABELS.reject, this.display.readerLabels(context)?.sentence)
      : undefined;
    if (noBranch) throw noBranch;
    // [Ruling record 7344644972, option A] As in decideNode: the owning
    // service judges the send-back before anything is written. Asked as what
    // this call will record: a `revise`, or — past the revision budget, where
    // it records a `reject` and resumes the reject edge — a `reject`. The
    // override does not reach this door, so it is never `viaOverride`.
    await this.decisionAdmissions.admit(raw, {
      decision: priorSendBacks >= maxRevisions ? 'reject' : 'revise',
      actorId: recordedActor(context), viaOverride: false, comment: input.comment,
    }, context);

    // [ADR-0165 D6] A person's send-back (a signed-in session or an action
    // link) ends the run's agent chain, as a decision does: a person who
    // sends a draft back may start the agent that wrote it. Its writes on the
    // record carry none, the request keeps that it ended, and the resume
    // names the sender's credential (`chainEndedBy`, or past the revision
    // limit the reject's own decider and credential). A key-admitted or
    // unmarked send-back keeps it (`approval-service/agent-chain-carry.ts`).
    const chainEndedBy = sendBackChainEnd(context);
    const endsChain = chainEndedBy !== undefined && requestAgentChain(raw) !== undefined;
    const agentChain = endsChain ? undefined : requestAgentChain(raw);
    const chainEndedMark = endsChain
      ? { node_config_json: JSON.stringify({ ...config, [AGENT_CHAIN_ENDED_KEY]: true }) }
      : {};

    // The revise intent is recorded on both paths: on the auto-reject one the
    // trail reads `revise → reject`, preserving what the approver asked for.
    const recordSendBack = (claim: TransitionClaim) => recordClaimedAction(
      this.transitions, claim, { kind: 'revise', actorId: recordedActor(context) },
      async () => this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
        id: uid('aact'), request_id: requestId, organization_id: org,
        step_name: nodeId, step_index: 0, action: 'revise',
        actor_id: recordedActor(context), acted_as: slot ?? null,
        comment: input.comment ?? null, created_at: now,
      }), { context: SYSTEM_CTX }),
    );

    if (priorSendBacks >= maxRevisions) {
      // Revision budget exhausted — auto-reject (ADR-0044 loop guard).
      const left = await this.leftToOtherApprovals(raw);
      const held = !!config.approvalStatusField && this.holdsBackDecision(raw, config.approvalStatusField);
      const claim = await claimTransition(this.transitions, raw, {
        status: 'rejected', pending_approvers: null, pending_approver_labels: null, completed_at: now, updated_at: now,
        // [ADR-0162 Execution item 8] A decision, so it leaves the mark.
        ...(stampOf(raw) !== undefined ? { unjudged_since: now } : {}),
        ...chainEndedMark,
        ...(held ? {
          node_config_json: JSON.stringify({ ...config, ...(endsChain ? { [AGENT_CHAIN_ENDED_KEY]: true } : {}), [OUTCOME_HELD_KEY]: true }),
        } : {}),
      });
      await recordSendBack(claim);
      await recordClaimedAction(this.transitions, claim, { kind: 'reject', actorId: recordedActor(context) }, async () =>
        this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
          id: uid('aact'), request_id: requestId, organization_id: org,
          step_name: nodeId, step_index: 0, action: 'reject',
          actor_id: recordedActor(context), acted_as: slot ?? null,
          comment: `Auto-rejected: revision limit (${maxRevisions}) exceeded`, created_at: now,
        }), { context: SYSTEM_CTX }));
      await this.syncApproverIndex(requestId, [], org, now);
      if (config.approvalStatusField && !held) {
        await this.mirrorStatusField(
          raw.object_name, raw.record_id, config.approvalStatusField, 'rejected',
          actingUserId(context), org, agentChain, undefined, { request: raw, step: nodeId },
        );
      }
      // [ADR-0019 amendment R1, #40399] The revision limit's reject is a reject.
      const restore = await this.restoreUnlessOpen(left.open, {
        request: raw, movedTest: true, actorId: actingUserId(context) ?? null, claimedFromPending: raw.status === 'pending',
      }, agentChain);
      // [ADR-0165 D6] A person's send-back past the limit reads as the reject
      // it records: the sender is its decider, with the credential that
      // admitted them, so the reject segment ends the chain as a decision's
      // does. A key-admitted or unmarked one names no decider, as before.
      const sender = chainEndedBy !== undefined ? actingUserId(context) : undefined;
      const senderImpersonator = sender ? impersonatorOf(context) : undefined;
      let resumed = false;
      let resumeError: string | undefined;
      if (runId) {
        let outcome: Awaited<ReturnType<ApprovalRuns['resumeRecordedOutcome']>>;
        try {
          outcome = await this.runs.resumeRecordedOutcome(
            runId, requestId, 'the auto-rejection',
            carryAdmittedSession(context, {
              branchLabel: APPROVAL_BRANCH_LABELS.reject,
              output: { decision: 'reject', autoRejected: true, requestId },
              ...(sender ? { resumedBy: sender, deciderCredential: chainEndedBy } : {}),
              ...(senderImpersonator ? { impersonatedBy: senderImpersonator } : {}),
            }),
            'reject',
          );
        } catch (err) {
          await this.judgeApprovalAfterDoor(raw, 'the auto-rejection', { requestId: String(requestId), actorId: actingUserId(context) }, { by: context });
          throw err;
        }
        resumed = outcome.resumed;
        resumeError = outcome.resumeError;
      }
      // [ADR-0162 Execution item 8] The auto-rejection is a decision: the door judges the approval.
      // An abandoned approval has told its submitter already, on its own topic.
      const judged = await this.judgeApprovalAfterDoor(raw, 'the auto-rejection', { requestId: String(requestId), actorId: actingUserId(context) }, { by: context });
      if (raw.submitter_id && judged !== 'abandoned') {
        await this.notifier.notify({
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
      return {
        request: fresh, runId, resumed, autoRejected: true, ...(resumeError ? { resumeError } : {}),
        ...(await this.servedRestore(restore, raw.object_name, context)),
      };
    }

    // [ADR-0019 R8, #40399] The reading of the record as the revise window opens.
    const sendBackHeld = await heldReadingsAtSendBack(this.engine, raw, config.approvalStatusField ?? null, this.logger);
    await recordSendBack(await claimTransition(this.transitions, raw, {
      status: 'returned', pending_approvers: null, pending_approver_labels: null, completed_at: now, updated_at: now,
      ...(sendBackHeld !== undefined ? { prior_values_json: sendBackHeld } : {}),
      ...chainEndedMark,
    }));
    await this.syncApproverIndex(requestId, [], org, now);
    if (config.approvalStatusField) {
      await this.mirrorStatusField(
        raw.object_name, raw.record_id, config.approvalStatusField, 'returned',
        actingUserId(context), org, agentChain, undefined, { request: raw, step: nodeId },
      );
    }

    let resumed = false;
    let resumeError: string | undefined;
    if (runId) {
      let outcome: Awaited<ReturnType<ApprovalRuns['resumeRecordedOutcome']>>;
      try {
        outcome = await this.runs.resumeRecordedOutcome(
          runId, requestId, 'the send-back',
          carryAdmittedSession(context, {
            branchLabel: APPROVAL_BRANCH_LABELS.revise,
            output: { decision: 'revise', requestId },
            // [ADR-0165 D6] No decider: the revise segment keeps the run's identity.
            ...(chainEndedBy ? { chainEndedBy } : {}),
          }),
          'revise',
        );
      } catch (err) {
        await this.judgeApprovalAfterDoor(raw, 'the send-back', undefined, { by: context });
        throw err;
      }
      resumed = outcome.resumed;
      resumeError = outcome.resumeError;
    }
    // [ADR-0162 Execution item 8] The door judges the approval after the send-back.
    await this.judgeApprovalAfterDoor(raw, 'the send-back', undefined, { by: context });

    if (raw.submitter_id) {
      // [#24978] The approver's own words, when they wrote some, are the body
      // as written; only the headline is keyed then.
      const note = input.comment?.trim();
      await this.notifier.notify({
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
    const actorId = await this.actors.resolveActor(input?.actorId, context);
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
    await this.assertNoNewerApprovalDecided(raw, context);
    // [ADR-0090 D10] A continuation a delegated agent asks for runs as that
    // delegation: the requester and the delegation ride the resubmit edge's
    // resume, read before anything is written. `{}` for a resubmit in person.
    const delegated = carryAdmittedSession(context, continuationDelegationOf(context, 'resubmit an approval request'));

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
    await this.runs.assertRunResumable(runId, requestId, 'resubmit');
    const windows = await this.runs.reviseWindowsOf(raw);
    await this.runs.assertRunWaitsOn(runId, requestId, 'resubmit', windows);
    // Rule: a resubmit is taken only when the revise window has a branch for it.
    const noBranch = await this.runs.missingBranch(raw, APPROVAL_BRANCH_LABELS.resubmit, this.display.readerLabels(context)?.sentence);
    if (noBranch) throw noBranch;

    // [#42744] A resubmit leaves the request `returned`, so its claim moves the
    // stamp: a second resubmit, or a recall, that read the same row is refused.
    const claim = await claimTransition(this.transitions, raw, { updated_at: now });
    await recordClaimedAction(this.transitions, claim, { kind: 'resubmit', actorId: recordedActor(context) }, async () =>
      this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
        id: uid('aact'), request_id: requestId, organization_id: org,
        step_name: nodeId, step_index: 0, action: 'resubmit',
        actor_id: recordedActor(context), comment: input.comment ?? null, created_at: now,
      }), { context: SYSTEM_CTX }));
    // [ADR-0019 R8 ▲9, #40399] The revise window closes: the held set grows by
    // the fields first changed inside it, written on the returned request
    // BEFORE the resume, so the next round's request carries the grown set.
    const resubmitConfig = parseJson<ApprovalNodeConfig>(raw.node_config_json, { approvers: [] } as any);
    const windowHeld = await heldReadingsAtWindowClose(
      this.engine, raw, resubmitConfig.approvalStatusField ?? null, this.logger,
    );
    // A failure to write the readings never blocks a transition: the
    // `resubmit` action row is already written, so a throw here would leave
    // the run parked and a retry would record a second resubmit.
    if (windowHeld !== undefined) {
      try {
        await this.engine.update('sys_approval_request', {
          id: requestId, prior_values_json: windowHeld, updated_at: now,
        }, { context: SYSTEM_CTX });
      } catch (err: any) {
        this.logger?.warn?.('[approvals] the resubmit went ahead without growing the prior values: they could not be written', {
          request: requestId, error: err?.message ?? String(err),
        });
      }
    }

    let resumed = false;
    let resumeError: string | undefined;
    if (runId) {
      let outcome: Awaited<ReturnType<ApprovalRuns['resumeRecordedOutcome']>>;
      try {
        outcome = await this.runs.resumeRecordedOutcome(
          runId, requestId, 'the resubmit',
          {
            branchLabel: APPROVAL_BRANCH_LABELS.resubmit,
            output: { resubmitted: true, requestId },
            ...delegated,
          },
          'resubmit', windows,
        );
      } catch (err) {
        await this.judgeApprovalAfterDoor(raw, 'the resubmission', undefined, { by: context });
        throw err;
      }
      resumed = outcome.resumed;
      resumeError = outcome.resumeError;
    }
    // [ADR-0162 Execution item 8] The door judges the approval after the resubmission.
    await this.judgeApprovalAfterDoor(raw, 'the resubmission', undefined, { by: context });

    const fresh = await this.readBackRequest(requestId, context);
    return { request: fresh, runId, resumed, ...(resumeError ? { resumeError } : {}) };
  }

  /**
   * ADR-0044 guard: a `returned` request is only actionable (resubmit /
   * recall) until the approval goes on past it — a later round or a later
   * node's request supersedes it, a parallel sibling on the run does not
   * (`approval-service/superseded.ts` is the rule).
   */
  private async assertLatestForRun(raw: any): Promise<void> {
    // [#41042] The same rule `viewer.superseded` is served from.
    if ((await supersededIds(this.engine, [raw])).has(String(raw.id))) {
      throw new Error('INVALID_STATE: a newer approval request supersedes this one');
    }
  }

  /**
   * A resubmission opens a further request, so it is refused before anything
   * is written once a newer approval was decided on the record
   * (`approval-service/newer-approval.ts`). A read that fails is thrown: the
   * caller tries again.
   */
  private async assertNoNewerApprovalDecided(raw: any, context?: ExecutionContext): Promise<void> {
    const newer = await newerApprovalOnRecord({ engine: this.engine, systemContext: SYSTEM_CTX }, {
      object: String(raw.object_name), recordId: String(raw.record_id), rootRunId: raw.root_run_id, runId: raw.flow_run_id,
      statusField: parseJson<ApprovalNodeConfig>(raw.node_config_json, { approvers: [] } as any).approvalStatusField,
    });
    if (newer) throw new NewerApprovalDecidedError(raw, context && this.display.readerLabels(context)?.sentence);
  }

  // ── Thread interactions (no flow movement) ───────────────────

  /**
   * Hand a pending-approver slot to someone else. `from` defaults to the
   * actor itself; the actor must hold the slot being handed over (or be a
   * system caller). A privileged admin (#3424) may reassign a request whose
   * slate holds no real user — an unstaffed-position literal — by handing the
   * whole request to a real approver, rescuing it from the locked dead-end.
   * An administrator who holds no slot and names no `from` hands over every
   * pending slot, never one of their own. On a step with `namedApproversOnly`
   * that is the one reassignment there is ({@link slotsHandedOn}).
   * Audits `reassign`, one row per slot handed over, and notifies the new
   * approver.
   */
  async reassign(
    requestId: string,
    input: { actorId: string; to: string; from?: string; comment?: string },
    context: ExecutionContext,
  ): Promise<{ request: ApprovalRequestRow }> {
    const actorId = await this.actors.resolveActor(input?.actorId, context);
    // Replaced by the account's own spelling once the target is admitted; a
    // refusal names it as the caller wrote it.
    let to = String(input?.to ?? '').trim();
    if (!to) throw new Error('VALIDATION_FAILED: `to` (new approver) is required');
    const raw = await this.loadPendingRow(requestId, context);

    const pending = pendingSlateOf(raw);
    // The people this refuses are served to the picker beforehand, as
    // `viewer.reassign_refused_user_ids` (`reassignRefusedUserIdsOf`).
    const waiting = decidingSlateOf(raw);
    const refuseAlreadyPending = async (): Promise<void> => {
      if (waiting.includes(to)) throw await this.alreadyPendingRefusal(to, context);
    };
    await refuseAlreadyPending();
    const bySystem = context.isSystem === true;
    const isOverride = this.actors.isOverrideActor(context, raw.organization_id ?? null, pending);
    // The caller, resolved once: the slot test below and the own-slot test in
    // the hand-off branch read the same answer.
    const caller = await this.actors.actingCaller(context);
    // The slot the actor takes (`takenSlot`) — and, when `from` is not named,
    // the slot being handed over.
    const [open] = await this.slatesOpenTo([raw], caller);
    const slot = await this.actors.takenSlot(open!, actorId, context, caller);
    // #4466 — same rule as `decideNode`: the marker records that the actor was
    // admitted only by the privileged branch, holding no slot themselves. A
    // reassign is the other action #3424 lets an admin take over a slate they
    // are not on, so it carries the same fact.
    let viaOverride = isOverride && slot === undefined;
    // [#47665] A step left to the approvers it names keeps its places where
    // they are, with the one way out of {@link slotsHandedOn}.
    const handedOn = !bySystem && namedApproversOnly(raw)
      ? await this.slotsHandedOn(raw, input.from == null ? undefined : String(input.from).trim(), { actorId, isOverride }, context)
      : undefined;
    if (handedOn) {
      await this.assertHandedToAnotherPerson(to, [actorId, ...actorAddresses(actorId, caller)], context);
      viaOverride = true;
    }
    // An administrator who holds no slot and names none replaces everyone still
    // pending, so the slots handed over are theirs. The administrator's own id
    // is not one of them. A system caller is not a person moving a request: its
    // `from` stays the actor it names.
    const replaced = handedOn ?? (viaOverride && !bySystem && input.from == null ? [...new Set(pending)] : undefined);
    const from = String(input.from ?? slot ?? (replaced?.length === 1 ? replaced[0] : actorId)).trim();
    /** [#46497] The whole request changes hands, so the places nobody holds go with it. */
    let wholeRequest = handedOn ? pending.every((slot) => handedOn.includes(slot)) : replaced !== undefined;
    const movesSlot = pending.includes(from);
    if (handedOn) {
      // {@link slotsHandedOn} has judged who hands on what.
    } else if (movesSlot) {
      // Normal hand-off: the actor holds the slot being moved (or is a
      // system/admin caller acting on a real holder's slot).
      if (!bySystem && !isOverride && slot === undefined) {
        throw new Error(`FORBIDDEN: actor '${actorId}' is not a pending approver`);
      }
      // The platform's place on a request stays the platform's: it moves for
      // a caller in platform-administrator standing now, the platform
      // override, or the system (which `isOverrideActor` admits).
      if (isPlatformAdminAddress(from) && !isOverride
        && !(await this.actors.platformAdminStanding(context, context.userId != null ? String(context.userId) : ''))) {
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
      if (!isOverride && !(actorAddresses(actorId, caller).includes(from) && open!.includes(from))) {
        throw new Error(
          `FORBIDDEN: actor '${actorId}' may move only a slot it holds, and does not hold '${from}': `
          + `that slot moves only for its holder, an administrator, or the system`,
        );
      }
    } else if (isOverride) {
      // Admin rescue (#3424): the caller holds no slot — the slate is an
      // unstaffed-position literal or a set of departed approvers. Reassign the
      // whole request to a real approver so the normal decision flow can resume.
      wholeRequest = true;
    } else {
      throw new Error(`FORBIDDEN: '${from}' is not a pending approver on this request`);
    }
    // #25485 — the new slot must name someone who can take it. Asked only
    // AFTER the authorization branches above, so a caller who may not move
    // this slot learns nothing about the directory from the answer.
    await this.assertReassignTargetResolves(to, raw);
    await this.assertReassignTargetIsNotSubmitter(raw, to, viaOverride, context);
    await this.assertReassignTargetIsNotExcluded(raw, to, context);
    // An email is stored in the spelling of the account it names, which every
    // reader of the slot compares by exact text, and the slate may hold that
    // account already.
    to = await this.holders.storedSlotAddress(to);
    await refuseAlreadyPending();
    // `to` is on the slate already only to hand on a place of their own.
    const next = handedOn ? [...pending.filter((a) => a !== to && !handedOn.includes(a)), to]
      : movesSlot ? pending.filter((a) => a !== to || a === from).map(a => (a === from ? to : a)) : [to];
    const now = this.clock.now().toISOString();
    // The tally counts against the open-time snapshot, so every slot this call
    // takes off the slate is the new approver's there too
    // (`approval-service/approver-groups.ts`).
    // Whoever gets it decides it, somebody who was on the slate to hand it on too. The others there for that still decide nothing.
    const keepsPlace = wholeRequest || (handedOn ? handedOn.includes(to) : from === to);
    const settled = withReceiverDeciding(raw.node_config_json, to, keepsPlace);
    const configPatch = {
      ...(settled !== undefined ? { node_config_json: settled } : {}),
      ...handedOnSnapshot(
        settled ?? raw.node_config_json, pending.filter((a) => !next.includes(a)), [to], { withOpenPlaces: wholeRequest },
      ),
    };
    const claim = await claimTransition(this.transitions, raw, {
      pending_approvers: next.join(','), updated_at: now, ...configPatch,
      pending_approver_labels: await this.display.slateLabels(next),
    });
    // One row per slot handed over: `reassign_from` holds one slot. The rows of
    // one call share its actor, time and comment. A slate that named no one
    // hands over no slot, and its row names none.
    const left = replaced?.filter((a) => a !== to);
    const handedOver: Array<string | null> = left ? (left.length ? left : [null]) : [from];
    // A slot that moved with nobody on its trail is taken back. Several rows are
    // ONE write, so a failure leaves none of them behind. That relies on the
    // driver's `bulkCreate`: without one, the engine writes each row by itself.
    await recordClaimedAction(this.transitions, claim, { kind: 'reassign', actorId: recordedActor(context) }, async () => {
      const rows = await Promise.all(handedOver.map((slotAddress) => this.display.actionRow(raw, {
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
        reassign_from: slotAddress, reassign_to: to,
        via_override: viaOverride,
        comment: input.comment ?? null, created_at: now,
      })));
      await this.engine.insert('sys_approval_action', rows.length === 1 ? rows[0] : rows, { context: SYSTEM_CTX });
    });
    await this.syncMovedSlate(requestId, raw.organization_id ?? null, now);

    await this.notifier.notify({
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
    // [#40977] The approver the slot moved away from can no longer act on it.
    await this.notifier.clearActNoticesOfLeavers(requestId, pending, next);

    const fresh = await this.readBackRequest(requestId, context);
    return { request: fresh };
  }

  /** [#47665] A `FORBIDDEN` of a step left to the approvers it names, with the sentence the caller reads. */
  private namedApproversRefusal(message: string, context: ExecutionContext): Error {
    return namedApproversRefusal(
      `FORBIDDEN: ${message}`, 'approvalNamedApproversOnly', this.display.readerLabels(context)?.sentence,
    );
  }

  /**
   * [#47665] Can anybody the waiting request's step names still decide it, or
   * anybody of `slots` ({@link someoneCanDecide})? A failed read throws.
   */
  private someoneCanDecide(raw: any, slots?: readonly string[]): Promise<boolean> {
    const subject = subjectOfRequest(raw);
    return someoneCanDecide({
      engine: this.engine, logger: this.logger, systemContext: SYSTEM_CTX, nowMs: this.clock.now().getTime(),
      holdersOfPosition: (position) => this.holders.expandPositionUsers(position, raw.organization_id ?? null, subject),
    }, raw, slots);
  }

  /**
   * [#47665] The places of a waiting request an administrator may hand on, or
   * `undefined` where they may not, as somebody the step names can decide it.
   * An empty list is a request nobody holds a place of: it is handed on whole.
   *
   *  - nobody on the slate or among the stand-by approvers can: every place;
   *  - administrators stand in only for some places of the step
   *    ({@link handingOnOf}) and no stand-by approver can decide it: those
   *    places. The others on the slate cannot fill them, so the request would
   *    wait for good;
   *  - the slate is empty, as where the others have answered and a part is left
   *    open, and no stand-by approver can decide it: that part.
   *
   * A read that fails throws: it is never "nobody".
   */
  private async placesToHandOn(raw: any): Promise<string[] | undefined> {
    const handingOn = handingOnOf(raw);
    const standby = standbySlateOf(raw);
    const deciding = decidingSlateOf(raw);
    if ((handingOn.length || !deciding.length) && standby.length && await this.someoneCanDecide(raw, standby)) return undefined;
    if (!deciding.length || !await this.someoneCanDecide(raw)) return [...new Set(pendingSlateOf(raw))];
    return handingOn.length ? handingOn : undefined;
  }

  /**
   * [#47665] The slots the one reassignment of a step with `namedApproversOnly`
   * hands over ({@link placesToHandOn}), or its refusal: it is an
   * administrator's, or that of somebody on the slate to hand it on. Without it
   * a request whose approvers have all left could never be decided. Whether
   * anybody can decide is not guessed: a read that fails refuses the
   * reassignment, which can be sent again. `from` names one slot of several;
   * those who may only hand the request on leave it together.
   */
  private async slotsHandedOn(
    raw: any, from: string | undefined, { actorId, isOverride }: { actorId: string; isOverride: boolean }, context: ExecutionContext,
  ): Promise<string[]> {
    if (!isOverride && await this.slotTakenOn(raw, actorId, context, handingOnOf) === undefined) {
      throw this.namedApproversRefusal(
        `actor '${actorId}' may not hand this request on: its step sets namedApproversOnly`, context);
    }
    let places: string[] | undefined;
    try {
      places = await this.placesToHandOn(raw);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      throw Object.assign(namedApproversRefusal(
        `INVALID_STATE: whether anybody on the step of request '${String(raw.id)}' can still decide it could not be read `
        + `(${why}), so it was not reassigned. Send the reassignment again once it can be read.`,
        'approvalNamedApproversUnread', this.display.readerLabels(context)?.sentence,
      ), { cause: err });
    }
    const pending = pendingSlateOf(raw);
    const named = from !== undefined && pending.includes(from) ? from : undefined;
    if (!places || (named !== undefined && !places.includes(named))) {
      throw this.namedApproversRefusal(
        `request '${String(raw.id)}' waits at a step that sets namedApproversOnly and somebody on it can still decide `
        + 'it, so an administrator may not reassign it', context);
    }
    const handingOn = handingOnOf(raw);
    return named === undefined ? places : handingOn.includes(named) ? handingOn : [named];
  }

  /**
   * [#47665] A step with `namedApproversOnly` is handed to a person, and to
   * somebody other than the one who reassigns it: by user id or by email, in
   * any letter case, whichever account address the caller acts under.
   */
  private async assertHandedToAnotherPerson(to: string, acting: readonly string[], context: ExecutionContext): Promise<void> {
    if (to.includes(':')) {
      throw new Error(
        `VALIDATION_FAILED: cannot reassign to '${to}': a step that sets namedApproversOnly is handed to a person. `
        + 'Name a user id or an email.',
      );
    }
    const people = [...new Set([recordedActor(context), context.userId].filter((id) => id != null).map(String))];
    if (!slotsName([...acting, ...await slotsOfUsers(this.excludedUsersDeps, people)], to)) return;
    throw namedApproversRefusal(
      `VALIDATION_FAILED: cannot reassign to '${to}': on a step that sets namedApproversOnly the request goes to `
      + 'somebody other than the person who reassigns it. Name another person.',
      'approvalReassignRefusedToSelf', this.display.readerLabels(context)?.sentence,
    );
  }

  /**
   * The refusal of a reassign to somebody already on the slate. Beside the
   * English `message`, the administrator's half in their language as the
   * error's `userMessage`: the person by display name, never an id or an
   * address, a position by its label.
   */
  private async alreadyPendingRefusal(to: string, context: ExecutionContext): Promise<Error> {
    const reader = this.display.readerLabels(context);
    const position = addressedPosition(to);
    const target = position !== undefined
      ? { position: (await this.display.notePositionLabels([position], reader)).get(position) ?? position }
      : { person: to.includes(':') ? undefined : (await this.display.resolveUserNames([to])).get(to) };
    const err = new Error(`VALIDATION_FAILED: '${to}' is already a pending approver`) as Error & { userMessage?: string };
    err.userMessage = reassignAlreadyPendingUserMessage(target, reader?.sentence);
    return err;
  }

  /**
   * Refuse a reassign target that resolves to no one (#25485): a slot nobody
   * can take strands the request, waiting on no one until an override actor
   * moves it again. `to` is a slot address in the spellings a slate holds, and
   * it resolves when:
   *
   *   - a user id or an email — a `sys_user` row carries it (`id`, or `email`
   *     in any letter case; the slot then stores the account's own spelling,
   *     the one a default actor takes it under, {@link actingAddresses}), and
   *     that user is a current member of the request's organization: the
   *     screen every slate is built through
   *     (`peopleOutsideOrganization`, `approval-service/current-members.ts`),
   *     which judges nobody for a request with no organization or in a
   *     deployment that keeps no memberships;
   *   - `position:<p>` — someone the request's record routes to holds `p`
   *     ({@link ApproverHolders.expandPositionUsers}, the routing read a position approver
   *     opens on, by the record's company);
   *   - any other `type:value` literal — never: no actor takes a `team:` /
   *     `department:` / `org_membership_level:` / stored `role:` address
   *     (`approver-address.ts`), so such a slot is the stranded slate itself.
   *
   * One refusal text for a missing user and a user who is no member here,
   * so the answer is not a probe of who exists in other tenants. A failed
   * `sys_user` read propagates — the caller is told, and nothing moved — while
   * an unreadable `sys_member` judges nobody, as in every slate screen.
   */
  private async assertReassignTargetResolves(to: string, raw: any): Promise<void> {
    const why = await this.holders.reassignTargetRefusal(to, raw.organization_id ?? null, subjectOfRequest(raw));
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
   * ({@link ApprovalActors.callerHasEmail}), so no spelling of the
   * submitter's own address passes.
   */
  private async assertReassignTargetIsNotSubmitter(
    raw: any,
    to: string,
    viaOverride: boolean,
    context: ExecutionContext,
  ): Promise<void> {
    // The one reading `attachViewers` serves the picker's refused id by
    // (`reassignRefusedUserIdOf`), so the picker hides whom this refuses.
    const excludes = stepExcludesSubmitter(raw);
    if (!excludes && !viaOverride) return;
    const submitterSlots = await this.actors.submitterSlots(raw.submitter_id);
    if (!submitterSlots.length) return;
    // The override actor is the submitter: the person the context vouches
    // for, the identity `decideNode` refuses an override approval by.
    const actorIsSubmitter = viaOverride && overrideApprovesOwnRequest(raw, recordedActor(context));
    const position = addressedPosition(to);
    const holders = position !== undefined
      ? await this.holders.expandPositionUsers(
        position, raw.organization_id ?? null, subjectOfRequest(raw),
      )
      : [];
    const handsBack = position !== undefined
      ? holders.every((holder) => slotsName(submitterSlots, holder))
      : slotsName(submitterSlots, to);
    // [#40531] Beside each English `message` (unchanged byte for byte), the
    // administrator's half in their language as the error's `userMessage`:
    // the submitter by display name, never an id, a position by its label.
    const refuse = async (refusal: ReassignSubmitterRefusal, message: string): Promise<never> => {
      const reader = this.display.readerLabels(context);
      const positionLabel = position !== undefined
        ? (await this.display.notePositionLabels([position], reader)).get(position) ?? position
        : undefined;
      const submitterName = (await this.display.resolveUserNames([String(raw.submitter_id)])).get(String(raw.submitter_id));
      const err = new Error(message) as Error & { userMessage?: string };
      err.userMessage = reassignSubmitterRefusalUserMessage(refusal, { position: positionLabel }, submitterName, reader?.sentence);
      throw err;
    };
    if (handsBack && excludes) {
      const named = position !== undefined
        ? `the only holder of position '${position}' in this request's organization is`
        : 'it names';
      await refuse('excludeSubmitter',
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
        await refuse('overrideOwnRequest',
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
    await refuse('override',
      `VALIDATION_FAILED: cannot reassign to '${to}' — ${named} the request's submitter, and a reassign made `
      + `through the administrator override never hands a request to the person who submitted it. The request `
      + `and its approvers are unchanged. Reassign to someone else.`,
    );
  }

  /**
   * [#46497] Refuse a reassign to somebody the step's `excludeUsersInFields`
   * keeps from approving, by any address of theirs, or to a position nobody
   * else holds in the request's organization, the submitter not counted where
   * the step excludes them too. Who may reassign makes no difference: the
   * override hands these people a slot no more than an approver does.
   */
  private async assertReassignTargetIsNotExcluded(raw: any, to: string, context: ExecutionContext): Promise<void> {
    const excluded = await slotsOfUsers(this.excludedUsersDeps, excludedUserIdsOf(raw));
    if (!excluded.length) return;
    const position = addressedPosition(to);
    const org = raw.organization_id ?? null;
    if (position !== undefined) {
      const kept = [...excluded, ...(stepExcludesSubmitter(raw) ? await this.actors.submitterSlots(raw.submitter_id) : [])];
      const holders = await this.holders.expandPositionUsers(position, org, subjectOfRequest(raw));
      if (!holders.length || !holders.every((holder) => slotsName(kept, holder))) return;
    } else if (!slotsName(excluded, to)) {
      return;
    }
    const reader = this.display.readerLabels(context);
    const target = position !== undefined
      ? { position: (await this.display.notePositionLabels([position], reader)).get(position) ?? position }
      : { person: (await this.display.resolveUserNames([to])).get(to) };
    const err = new Error(
      `VALIDATION_FAILED: cannot reassign to '${to}' — ${position !== undefined
        ? `everyone who holds position '${position}' in this request's organization is`
        : 'it names'} somebody this approval step keeps from approving (excludeUsersInFields). The request and its `
      + 'approvers are unchanged. Reassign to someone else.',
    ) as Error & { userMessage?: string };
    err.userMessage = reassignUserExcludedUserMessage(target, reader?.sentence);
    throw err;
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
    const actorId = await this.actors.resolveActor(input?.actorId, context);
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
      // The submitter's half, in their language: the same refusal and how long
      // until the next reminder is accepted, from the cool-down and the last
      // reminder tested above. The `message` is unchanged byte for byte.
      const err = new Error('THROTTLED: a reminder was already sent recently') as Error & { userMessage?: string };
      err.userMessage = remindThrottledUserMessage(
        Date.parse(last.created_at) + REMIND_COOLDOWN_MS - now.getTime(), this.display.readerLabels(context)?.sentence,
      );
      throw err;
    }

    const pending = pendingSlateOf(raw);
    const nowIso = now.toISOString();
    await this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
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
      notified += await this.notifier.notify({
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
      notified += await this.notifier.notify({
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

  /**
   * Issue one-tap approve/reject tokens for one approver on one pending
   * request. Raw tokens are returned ONCE; only SHA-256 hashes are stored
   * (`sys_approval_token`), so a DB leak yields no usable links.
   *
   * ⛔ [#24564] That guarantee holds only as far as the CALLER keeps it: a raw
   * token — or a link that carries one — is never written to a persisted
   * row. Not a notification payload (messaging stores those, see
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
    if (!decidingSlateOf(raw).includes(approverId)) {
      throw new Error(`FORBIDDEN: '${approverId}' is not a pending approver on this request`);
    }
    const now = this.clock.now();
    // Issued only for a slot whose link would be accepted, by the one check the
    // pages make: a link decides as a person, so the slot has to name one.
    if (!await linkMayDecideFor(this.linkDirectory, approverId, raw.organization_id, now.getTime())) {
      throw new Error(`FORBIDDEN: '${approverId}' names nobody who may decide on this request by a link`);
    }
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
    const standing = await this.linkStanding(token);
    if (!standing.ok) return standing;
    if (approveNeedsOutputs(token.action, standing.request)) {
      return { ok: false, reason: 'outputs_required', request: standing.request };
    }
    return { ok: true, token, request: standing.request };
  }

  /**
   * Is the request a link names still pending, with the link's slot still on
   * it, and may the person it was sent to decide on it ({@link linkMayDecideFor}:
   * a current member of its organization, not banned)?
   *
   * The person is asked about first of all: one who may not decide is answered
   * as for a request that does not exist, whatever became of the request, and
   * the answer carries no request, so neither page names anything of it. The
   * token is not spent.
   */
  private async linkStanding(token: any): Promise<
    { ok: true; request: ApprovalRequestRow } | Extract<ActionTokenOutcome, { ok: false }>
  > {
    const request = await this.getRequest(token.request_id, SYSTEM_CTX);
    if (!request || !await linkMayDecideFor(
      this.linkDirectory, String(token.approver_id), request.organization_id, this.clock.now().getTime(),
    )) {
      return { ok: false, reason: 'not_pending' };
    }
    if (request.status !== 'pending') return { ok: false, reason: 'not_pending', request };
    // The slate that decides: a slot on it only to hand the request on is no longer one a link decides for.
    const [raw] = await this.engine.find('sys_approval_request', { where: { id: token.request_id }, limit: 1, context: SYSTEM_CTX });
    if (!decidingSlateOf(raw).includes(token.approver_id)) {
      // Reassigned away / slot consumed by a unanimous round — the link died
      // with the slot (ADR-0043 invalidation row).
      return { ok: false, reason: 'not_approver', request };
    }
    return { ok: true, request };
  }

  /** What the link checks read with (`approval-service/action-link-slot.ts`). */
  private get linkDirectory() {
    return { engine: this.engine, logger: this.logger, systemContext: SYSTEM_CTX };
  }

  /** GET confirm page: validate WITHOUT consuming — never mutates. */
  async peekActionToken(rawToken: string): Promise<ActionTokenOutcome> {
    const res = await this.resolveActionToken(rawToken);
    if (!res.ok) return res;
    return { ok: true, action: res.token.action, request: res.request, approverId: res.token.approver_id };
  }

  /**
   * POST redemption: consume the token FIRST, then decide as the bound
   * approver. The consuming write is conditional on the token being unspent,
   * so of two POSTs at once one decides and the other is told `consumed`.
   *
   * A link is spent by a decision and by nothing else: when `decide` fails and
   * the request still waits on this slot, the token is given back
   * ({@link settleFailedRedemption}).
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
    const consumedAt = this.clock.now().toISOString();
    try {
      await this.engine.update('sys_approval_token', { id: res.token.id, consumed_at: consumedAt }, {
        expect: { consumed_at: null }, context: SYSTEM_CTX,
      });
    } catch (err: any) {
      if (err?.code === 'CONCURRENT_UPDATE') return { ok: false, reason: 'consumed' };
      throw err;
    }
    // The token IS the authentication (#3783): it is single-use, hashed at rest
    // and bound to one approver SLOT, which `resolveActionToken` has just
    // re-checked is still pending. The person behind that slot goes on the
    // context — so the action row's `actor_id`, the status mirror and every
    // flow it cascades into are attributed exactly like a decision made
    // through the UI — and the slot stays the acting address, so the decision
    // takes that slot (`takenSlot`) and records it as `acted_as` (#21411).
    // Elevation is unchanged: `isSystem` still stands in for the missing
    // session. [ruling 6271152775] The person's context names the request's
    // organization (`tenantId`) and carries no `positions` / `permissions`, the
    // shape `attributedMirrorContext` hands the status mirror: a consumer
    // reading as that person (a `runAs:'user'` hook on the decision's writes)
    // keeps carried arrays verbatim, so empty ones would leave it on the member
    // baseline, and resolves an organization-less envelope without a
    // `tenantId`. That organization also scopes the decision's own reads and
    // writes (`buildDriverOptions`), which all address this request's rows in
    // it; a request stamped with none keeps the decision unscoped.
    const person = await this.personForTokenSlot(String(res.token.approver_id));
    const requestOrg = typeof res.request.organization_id === 'string' && res.request.organization_id !== ''
      ? res.request.organization_id
      : undefined;
    try {
      const out = await this.decide(res.token.request_id, {
        decision: res.token.action,
        actorId: res.token.approver_id,
        comment: rejecting ? (input!.comment as string) : 'Via action link',
      }, person
        ? withDeciderCredential({ isSystem: true, userId: person, ...(requestOrg ? { tenantId: requestOrg } : {}) }, 'action_link')
        : SYSTEM_CTX);
      return { ok: true, action: res.token.action, request: out.request, approverId: res.token.approver_id };
    } catch (err) {
      return this.settleFailedRedemption(res.token, err);
    }
  }

  /**
   * A link's decision failed after its token was consumed. While the request
   * still waits on the link's slot, nothing was decided: the token is given
   * back. A refusal is then answered as a page; any other failure is thrown,
   * as is one whose decision was recorded (a run that did not resume).
   */
  private async settleFailedRedemption(token: any, err: unknown): Promise<ActionTokenOutcome> {
    let standing: Awaited<ReturnType<ApprovalService['linkStanding']>>;
    try {
      standing = await this.linkStanding(token);
      if (standing.ok) {
        await this.engine.update('sys_approval_token', { id: token.id, consumed_at: null }, { context: SYSTEM_CTX });
      }
    } catch {
      throw err;
    }
    if (!isDecisionRefusal(err)) throw err;
    // The page only says that nothing was recorded, so the reason is kept here. ⛔ Never the token.
    this.logger?.warn?.('[approvals] a decision through an approval link was refused', {
      request: token.request_id, action: token.action, refusal: (err as Error).message,
    });
    return standing.ok ? { ok: false, reason: 'refused', request: standing.request } : standing;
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
      if (!peek.ok) return actionPageResponse(renderResultPage(peek.reason, peek.request, this.notifier.approvalsInboxLink()));
      return actionPageResponse(renderConfirmPage({
        request: peek.request, action: peek.action,
        approverName: await confirmPageApproverNameOf(this)(peek.approverId),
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
      const page = await actionRedemptionPage(out, {
        token, actPath: ACTION_PAGE_PATH, inboxHref: this.notifier.approvalsInboxLink(),
        approverName: confirmPageApproverNameOf(this),
      });
      return actionPageResponse(page.html, page.status);
    }
    return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  }

  /**
   * The person an action-link token's slot belongs to — the `sys_user` id to
   * vouch for on the decision's context — or `null` when no person can be
   * named without guessing.
   *
   * The reading is the link check's own ({@link personOfLinkSlot}), so the person
   * a decision records is the person whose membership and ban were asked about.
   *
   * Before this the slot itself went on the context, so an email-bound link
   * recorded the email as the acting user — on the action row and in the
   * status mirror alike (#21411).
   */
  private async personForTokenSlot(slot: string): Promise<string | null> {
    try {
      return await personOfLinkSlot(this.linkDirectory, slot);
    } catch (err) {
      // The check that admitted the link has already read this directory: a
      // read that fails only now names nobody, and the decision still takes its
      // slot. Said once here, because the row it leads to reads exactly like a
      // decision whose decider was never known.
      this.logger?.warn?.('[approvals] action link: could not resolve the account for an email-bound token — the decision records no person', {
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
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
    const actorId = await this.actors.resolveActor(input?.actorId, context);
    if (!input?.comment?.trim()) throw new Error('VALIDATION_FAILED: comment is required');
    const raw = await this.loadPendingRow(requestId, context);
    const slot = await this.slotTakenOn(raw, actorId, context);
    if (!context.isSystem && slot === undefined) {
      throw new Error(`FORBIDDEN: actor '${actorId}' is not a pending approver`);
    }

    const now = this.clock.now().toISOString();
    await this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
      id: uid('aact'), request_id: requestId, organization_id: raw.organization_id ?? null,
      step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'request_info',
      actor_id: recordedActor(context), acted_as: slot ?? null,
      comment: input.comment.trim(), created_at: now,
    }), { context: SYSTEM_CTX });

    if (raw.submitter_id) {
      await this.notifier.notify({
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
    const actorId = await this.actors.resolveActor(input?.actorId, context);
    if (!input?.comment?.trim()) throw new Error('VALIDATION_FAILED: comment is required');
    const raw = await this.loadPendingRow(requestId, context);
    const pending = pendingSlateOf(raw);
    const isSubmitter = raw.submitter_id && String(raw.submitter_id) === String(actorId);
    // The submitter speaks as themselves; anyone else speaks from the slot
    // they take (`takenSlot`).
    const slot = isSubmitter ? undefined : await this.slotTakenOn(raw, actorId, context, pendingSlateOf);
    if (!context.isSystem && !isSubmitter && slot === undefined) {
      throw new Error(`FORBIDDEN: actor '${actorId}' is not on this request`);
    }
    // A comment attaches only files its caller uploaded, refused before any write.
    await this.assertAttachmentsUploadedByCaller(input.attachments, raw.organization_id ?? null, context);

    const now = this.clock.now().toISOString();
    await this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
      id: uid('aact'), request_id: requestId, organization_id: raw.organization_id ?? null,
      step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'comment',
      actor_id: recordedActor(context), acted_as: slot ?? null,
      comment: input.comment.trim(),
      attachments: input.attachments?.length ? input.attachments : null,
      created_at: now,
      // Acts in the request's organization, as the decision row does.
    }), { context: { ...SYSTEM_CTX, ...(raw.organization_id ? { tenantId: raw.organization_id } : {}) } });

    // Notify the other side of the thread.
    const audience = isSubmitter ? pending : [String(raw.submitter_id ?? '')].filter(Boolean);
    await this.notifier.notify({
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
        const deadline = await this.actors.slaDeadline(raw, cfg);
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
    // Two status writers and FOUR continuation behaviours, three of which issue
    // no continuation at all: `recall` on a `pending` request resumes down
    // `reject`, or cancels the run where the step has no edge labelled `reject`;
    // `recall` inside a revision window calls `cancelRun` too (a revise-window
    // node has no reject edge); and the dead-run sweep marks a request `recalled`
    // for a run that is already gone. Nothing on the row distinguishes which of
    // the four wrote it, and the three silent ones have no branch
    // that SHOULD be walked — so any rebuild here is a guess whose failure mode
    // is opening a fresh pending round on a request somebody deliberately
    // withdrew, which was measured on the pre-guard build.
    //
    // A recall stranded by a build that HAS the journal replays exactly, from
    // the stash above; this refusal is the pre-journal population only, and it
    // names what the operator can do instead.
    if (status === 'recalled') {
      throw new Error(
        `INVALID_STATE: request ${requestId} is 'recalled' and carries no journalled continuation, so the ` +
        `signal cannot be rebuilt: a recall reaches this state four ways (resumed down 'reject', ` +
        `cancelled where the step has no edge labelled 'reject', cancelled inside a revision window, or ` +
        `swept as a dead run) and three of them issue no continuation at all — replaying the wrong one ` +
        `would re-open a request that was deliberately withdrawn. Refusing to guess: cancel the ` +
        `run with the engine's cancelRun('${raw.flow_run_id}') if the withdrawal should stand, or resume it by hand with the signal the flow expects.`,
      );
    }

    throw new Error(
      `INVALID_STATE: request is ${status || 'unknown'} — only a request whose recorded outcome already ` +
      `resumed its run can have that continuation re-issued (approved, rejected, returned, recalled)`,
    );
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
   * `ApprovalRuns.serviceResume` like every other, so the marker is
   * still stamped in exactly one place.
   * ⛔ It grants no capability that in-process code did not already have:
   * `RESUME_AUTHORITY_SERVICE` is importable by anything in the host, so the
   * raw form of this call was always available. What this adds is the GUARDED
   * form, and the guards are the substance of it — three, each with its own
   * reverse-control pin, because the raw marker is not a guard and an
   * unguarded repair verb advances flows nobody decided:
   *
   *  1. {@link assertLatestForRun} — no later request on its run supersedes
   *     this one, so a superseded row cannot drive a later round or a later node;
   *  2. `hasSuspendedRun` — a pause exists at all (strict: an unreadable store
   *     throws rather than reading as "not suspended");
   *  3. node identity — that pause is parked where THIS request's recorded
   *     outcome was issued from: its own approval node for `approve`,
   *     `reject`, `revise` and `recall`, and — for a `resubmit`, which is only
   *     reachable from a revise window — the `approval_revise` node its own
   *     `revise` edge leads to. `ApprovalRuns.expectedPauseNode`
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

    // ── GUARD 1. No later request on its run may supersede this one.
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
    if (signal.decision === 'resubmit') await this.assertNoNewerApprovalDecided(raw);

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
    // `ApprovalRuns.expectedPauseNode`. A `resubmit` is issued from the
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
    const expected = await this.runs.expectedPauseNode(raw, signal, requestId, runId);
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
    let outcome: Awaited<ReturnType<ApprovalRuns['resumeRecordedOutcome']>>;
    try {
      outcome = await this.runs.resumeRecordedOutcome(
        runId, requestId, signal.what,
        // The outputs a replay carries are the request's own, and so is who sent them.
        suppliedBy({
          branchLabel: signal.branchLabel, output: signal.output,
          // The journalled decider (ruling A): the replayed nodes after the
          // decision run as the person who decided, not as the run's trigger.
          ...(typeof signal.resumedBy === 'string' && signal.resumedBy ? { resumedBy: signal.resumedBy } : {}),
          // The journalled impersonator beside that decider: the replayed
          // segment is stamped exactly as the decision's own resume would have.
          ...(typeof signal.resumedBy === 'string' && signal.resumedBy
            && typeof signal.impersonatedBy === 'string' && signal.impersonatedBy.trim()
            ? { impersonatedBy: signal.impersonatedBy.trim() } : {}),
          // [ADR-0090 D10] The journalled delegation beside that decider: the
          // replayed segment is bounded exactly as the decision's own was.
          ...(typeof signal.resumedBy === 'string' && signal.resumedBy && signal.onBehalfOf
            ? delegationMembersOf(signal) : {}),
          // [ADR-0165 D6] And the journalled credential, so the replay ends the agent chain as the decision did.
          ...(typeof signal.resumedBy === 'string' && signal.resumedBy && deciderCredentialOfJournal(signal.deciderCredential)
            ? { deciderCredential: signal.deciderCredential } : {}),
          // [ADR-0165 D6] And a send-back's journalled credential, beside no decider.
          ...(signal.resumedBy === undefined && deciderCredentialOfJournal(signal.chainEndedBy)
            ? { chainEndedBy: signal.chainEndedBy } : {}),
        }, outputSuppliersOf(parseJson(raw.node_config_json, {}))),
        signal.decision, signal.decision === 'resubmit' ? { nodes: [expected.nodeId], stored: false } : undefined, true,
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
    try {
      ({ rows, cursor: this.reconcileScanCursor } = await this.markedToRead(limit, this.reconcileScanCursor));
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
   * One whose run stands at a step that opened no request is ended with that
   * run instead (`approval-service/stopped-approval.ts`).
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
      fields: ['id', 'status', 'created_at', 'unjudged_since', 'node_config_json'], limit: 500, context: SYSTEM_CTX,
    });
    const rows: any[] = Array.isArray(found) && found.length > 0 ? found : [row];
    const at = (r: any): number => {
      const t = new Date(r?.created_at ?? '').getTime();
      return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
    };
    const latest = rows.reduce<any>((best, r) => (best === undefined || at(r) > at(best) ? r : best), undefined);
    // One that a newer approval stopped still has a run to end.
    if (isStopped(latest)) {
      await this.judgeApproval(latest, 'the deletion of its record', undefined, { ageBoundMs: RECONCILER_AGE_BOUND_MS });
      return;
    }
    const abandoned = rows.some((r) => parseJson<Record<string, unknown>>(r?.node_config_json, {})[ABANDONED_KEY] !== undefined);
    // One that was recalled is over already: only its put-back was still to be done.
    if (latest && !abandoned && latest.status !== 'recalled') {
      const now = this.clock.now().toISOString();
      const snapshot = parseJson<Record<string, unknown>>(latest.node_config_json, {});
      await this.engine.update('sys_approval_request', {
        id: latest.id, updated_at: now,
        node_config_json: JSON.stringify({ ...snapshot, [ABANDONED_KEY]: { at: now, reason: RECORD_DELETED_ABANDON_REASON } }),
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

        if (await this.abandonForDeadRun(raw, runId, status)) released++;
      } catch (err: any) {
        // One bad row never stops the sweep (mirrors runEscalations).
        this.logger?.warn?.('[approvals] dead-run release failed for request', {
          request: raw?.id, error: err?.message ?? String(err),
        });
      }
    }
    // [#40803] A request a send-back left `returned` whose run ended in the
    // revise window (`run-liveness.ts`).
    const window = await releaseDeadReviseWindows({
      listReturned: () => this.returnedRequestsToSweep(),
      runStatus: async (runId) => {
        const run = await this.automation!.getRun!(runId);
        return typeof run?.status === 'string' ? run.status : undefined;
      },
      olderOutcomeWaits: (raw) => this.olderOutcomeWaits(raw),
      runGone: async (runId) => {
        if (typeof this.automation?.hasSuspendedRun !== 'function' || await this.automation.hasSuspendedRun(runId)) return false;
        const run = await this.automation.getRun!(runId, { strict: true });
        return !run || run.status === 'paused';
      },
      goneBefore: this.runsGoneBefore,
      overdue: (raw) => this.clock.now().getTime() - new Date(raw.updated_at ?? raw.created_at).getTime() >= RECONCILER_AGE_BOUND_MS,
      superseded: async (raw) => (await supersededReturnedIds(this.engine, [raw])).has(String(raw.id)),
      resubmitted: async (requestId) => {
        const rows = await this.engine.find('sys_approval_action', {
          where: { request_id: requestId, action: 'resubmit' }, fields: ['id'], limit: 1, context: SYSTEM_CTX,
        });
        return Array.isArray(rows) && rows.length > 0;
      },
      abandonForDeadRun: (raw, runId, runStatus) => this.abandonForDeadRun(raw, runId, runStatus),
      logger: this.logger,
    });
    const scanned = rows.length + window.scanned;
    released += window.released;
    if (released > 0) {
      this.logger?.info?.('[approvals] dead-run sweep', { scanned, released });
    }
    return { scanned, released };
  }

  /**
   * The marked requests one pass reads: the `limit` oldest marks, and the next
   * page of a walk over all of them by id, from `cursor`. Answers where the
   * next pass goes on, `null` for the start.
   */
  private async markedToRead(limit: number, cursor: string | null, fields?: string[]): Promise<{ rows: any[]; cursor: string | null }> {
    const marked = { $null: false };
    const page = { limit, context: SYSTEM_CTX, ...(fields ? { fields } : {}) };
    const oldest: any[] = (await this.engine.find('sys_approval_request', {
      where: { unjudged_since: marked },
      orderBy: [{ field: 'unjudged_since', order: 'asc' }, { field: 'id', order: 'asc' }], ...page,
    })) ?? [];
    const walked: any[] = (await this.engine.find('sys_approval_request', {
      where: cursor ? { unjudged_since: marked, id: { $gt: cursor } } : { unjudged_since: marked },
      orderBy: [{ field: 'id', order: 'asc' }], ...page,
    })) ?? [];
    const inOldest = new Set(oldest.map((r) => String(r?.id)));
    return {
      rows: [...oldest, ...walked.filter((r) => !inOldest.has(String(r?.id)))],
      cursor: walked.length < limit ? null : String(walked[walked.length - 1].id),
    };
  }

  /**
   * The `returned` requests the dead-run sweep looks at: the newest, and, where
   * there are more than one read takes, every one on a record that a marked
   * request stands on, however old: an older outcome may wait for one of them.
   * The marks are walked as the reconciler walks them, so that each is reached
   * however many stand.
   */
  private async returnedRequestsToSweep(): Promise<any[]> {
    const limit = 500;
    const rows: any[] = await this.engine.find('sys_approval_request', {
      where: { status: 'returned' }, orderBy: [{ field: 'created_at', order: 'desc' }], limit, context: SYSTEM_CTX,
    }) ?? [];
    if (rows.length < limit) return rows;
    const marked = await this.markedToRead(limit, this.returnedScanCursor, ['id', 'object_name', 'record_id']);
    this.returnedScanCursor = marked.cursor;
    const recordsOf = new Map<string, Set<string>>();
    for (const r of marked.rows) recordsOf.set(String(r.object_name), (recordsOf.get(String(r.object_name)) ?? new Set()).add(String(r.record_id)));
    const read = new Set(rows.map((r) => String(r.id)));
    for (const [object, records] of recordsOf) {
      for (let page: any[] | undefined; !page || page.length === limit;) {
        page = await this.engine.find('sys_approval_request', {
          where: {
            status: 'returned', object_name: object, record_id: { $in: [...records] }, ...(page ? { id: { $gt: page[page.length - 1].id } } : {}),
          },
          orderBy: [{ field: 'id', order: 'asc' }], limit, context: SYSTEM_CTX,
        }) ?? [];
        rows.push(...page.filter((r) => !read.has(String(r.id))));
      }
    }
    return rows;
  }

  /**
   * Whether the outcome of an older approval waits on `raw`'s record for
   * `raw`'s approval to end, with `raw` as its open request: a request that
   * opened before `raw` and is marked, on an object that declares
   * `closedStates`. A read that fails answers no.
   */
  private async olderOutcomeWaits(raw: any): Promise<boolean> {
    if (!raw?.root_run_id) return false;
    const marked = await passageRequestsFor(this.engine as any, String(raw.object_name), [String(raw.record_id)]);
    const at = (r: any) => new Date(r?.created_at).getTime();
    if (!marked.some((r) => String(r.root_run_id ?? '') !== String(raw.root_run_id) && at(r) < at(raw))) return false;
    const since = await this.engine.find('sys_approval_request', {
      where: { root_run_id: raw.root_run_id, object_name: raw.object_name, record_id: raw.record_id, created_at: { $gte: raw.created_at } },
      fields: ['id', 'status', 'flow_run_id', 'flow_node_id', 'created_at'],
      orderBy: [{ field: 'created_at', order: 'asc' }], limit: 500, context: SYSTEM_CTX,
    });
    if (!Array.isArray(since)) return false;
    const newer = since.filter((r) => String(r.id) !== String(raw.id));
    // What opened since may be a parallel branch's, closed as it opened.
    return newer.every((r) => r.status === 'recalled')
      && (newer.length === 0 || !(await supersededReturnedIds(this.engine, [raw])).has(String(raw.id)));
  }

  /**
   * [#43144] What other approvals opened on `raw`'s record leave to `raw` as it
   * ends (`approval-service/late-outcome.ts`).
   *
   *  - `open`: whether another approval that opened a request there since
   *    `raw`'s approval opened its first one still has one open. Then no value
   *    is put back; the approval that ends last puts back those of all
   *    (`overlapping-approvals.ts`). The state `raw` closes in does not matter:
   *    none opens beside a `pending` request, but one can open while the
   *    approval is sent back or stands between two steps, before its next
   *    request opens.
   *  - `undecided`: a request of an approval opened after `raw` itself that is
   *    not over; a held-back outcome waits for it.
   *  - `statusFields`: the status fields the approvals opened after `raw`
   *    itself mirror onto; `raw` does not write those (ADR-0162 D5). A
   *    `pending` request writes its own: none opens beside it.
   *
   * Another approval is one of another root run; where either request records
   * no root run, one of another run. A request of the same approval does not
   * count: closing one of them abandons the approval as a whole. Nor does an
   * approval that ended with no decision (recalled, cancelled, abandoned
   * between two steps): it leaves the status field to the others.
   *
   * Read as the system, before the close's first write: a read that fails
   * fails the close with nothing written.
   */
  private leftToOtherApprovals(raw: any): Promise<LeftToOthers> {
    return leftToOthers({ engine: this.engine, systemContext: SYSTEM_CTX }, raw);
  }

  /**
   * The submit snapshot an abandoned request's mirror falls back to
   * ({@link mirroredStatusValue}, {@link abandonedValueOnClosingField}): what
   * the record read before the request and before the approvals it was opened
   * over that ended with no decision since (`snapshotBeforeOverlap`). Read only
   * where the field cannot take `recalled`.
   */
  private async abandonedSnapshot(raw: any, field: string): Promise<{ payloadJson: unknown }> {
    let declared: string[] | undefined;
    try {
      const schema = this.engine.getSchema?.(String(raw.object_name)) as { fields?: Record<string, unknown> } | undefined;
      declared = declaredOptionValues(schema?.fields?.[field] as any);
    } catch { /* schema unavailable — no declared value set */ }
    const takesRecalled = (!declared || declared.includes('recalled')) && !this.closedValuesOf(String(raw.object_name), field).includes('recalled');
    if (takesRecalled) return { payloadJson: raw.payload_json };
    return { payloadJson: await snapshotBeforeOverlap({ engine: this.engine, systemContext: SYSTEM_CTX }, raw, field) };
  }

  /**
   * Finalise one pending request whose owning run is terminal. Mirrors the
   * shape of {@link recall} — the claim on the request, then its audit row,
   * approver-index sync and the optional status-field mirror. No resume/cancel of the run: it is already
   * terminal, which is precisely why we are here.
   *
   * [#43144] What another approval on the record since holds is left to it
   * ({@link leftToOtherApprovals}); the request is closed the same way.
   *
   * [#43127] Answers whether it closed the request: `false` where another
   * action moved it first, and nothing was written.
   */
  private async abandonForDeadRun(raw: any, runId: string, runStatus: string): Promise<boolean> {
    const org = raw.organization_id ?? null;
    const nodeId: string | null = raw.flow_node_id ?? raw.current_step ?? null;
    const now = this.clock.now().toISOString();
    const left = await this.leftToOtherApprovals(raw);
    // [ADR-0019 R8 ▲9, #40399] A request swept in its revise window grows the
    // held set as a recall from the window does, and the restore reads it.
    const windowHeld = raw.status === 'returned'
      ? await heldReadingsAtWindowClose(this.engine, raw, parseJson<any>(raw.node_config_json, {})?.approvalStatusField ?? null, this.logger)
      : undefined;

    const mark = this.putBackMark(raw, now);
    let claim: TransitionClaim;
    try {
      claim = await claimTransition(this.transitions, raw, {
        status: 'recalled', pending_approvers: null, pending_approver_labels: null, completed_at: now, updated_at: now,
        ...mark,
        ...(windowHeld !== undefined ? { prior_values_json: windowHeld } : {}),
      });
    } catch (err) {
      if (!(err instanceof LostTransitionClaim)) throw err;
      // [#42744] Another action moved the request since this read it, and owns
      // what follows. One that is still open is read again by the next sweep.
      this.logger?.info?.('[approvals] a request of an ended run was moved by another action first; it was not closed here', {
        request: raw.id, run: runId, runStatus,
      });
      return false;
    }
    await recordClaimedAction(this.transitions, claim, { kind: 'recall', actorId: null }, async () =>
      this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
        id: uid('aact'), request_id: raw.id, organization_id: org,
        step_name: nodeId, step_index: 0, action: 'recall',
        // ADR-0118 D1: no person did this, so `actor_id` is null — never a
        // sentinel in the `sys_user` lookup. The row still reads apart from a
        // submitter's withdrawal, which records the submitter: this one records
        // nobody and names the dead run and its status below.
        actor_id: null,
        comment: `owning flow run ${runId} is ${runStatus} — request abandoned and record lock released`,
        created_at: now,
      }), { context: SYSTEM_CTX }));
    await this.syncApproverIndex(raw.id, [], org, now);

    // No human did this: a sweep did. Left user-less on purpose (#3783): a
    // flow that wants to react to a dead-run release declares runAs:'system'.
    // [#24577] It abandons the request, as a recall does: a field whose
    // options do not declare `recalled` goes back to its value at submit.
    // [ADR-0019 amendment R1 ▲11, #40399] The platform abandons the approval:
    // the record is put back, a request in its revise window as a recall from
    // the window puts it back. Nobody is at the door.
    const { done, restore } = await this.putBackRecord(raw, left, {
      mark: mark.unjudged_since, step: raw.current_step ?? null,
      restore: {
        request: windowHeld !== undefined ? { ...raw, prior_values_json: windowHeld } : raw, movedTest: raw.status !== 'returned', actorId: null,
        claimedFromPending: raw.status === 'pending',
      },
    });
    await this.noticeRefusedRestore(raw, restore);
    // [ADR-0162 Execution item 8] The sweep abandons the approval at its open
    // request: the marks its earlier decisions left are cleared, and its own.
    if (done) {
      await this.clearEarlierMarks(raw, 'clear');
      await this.judgeWaitingApprovals(raw, 'the release of a dead run');
    }

    this.logger?.warn?.('[approvals] released a record held by a dead approval run', {
      request: raw.id, run: runId, runStatus, object: raw.object_name, record: raw.record_id,
      ...(left.open ? { valuesLeftToAnotherApproval: true } : {}),
    });
    return true;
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
   * comment), the status mirror `recalled` and the earlier marks
   * cleared. The older approvals that waited for it are judged after it.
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
    // What another approval on the record since holds is left to it, as the sweep leaves it.
    const left = await this.leftToOtherApprovals(latest);
    const statusLeft = !!config.approvalStatusField && left.statusFields.has(config.approvalStatusField);
    const wasLeft = left.open && statusLeft ? 'the record' : statusLeft ? 'its status' : left.open ? 'its values' : undefined;

    const org = latest.organization_id ?? null;
    const now = this.clock.now().toISOString();
    await this.engine.insert('sys_approval_action', await this.display.actionRow(latest, {
      id: uid('aact'), request_id: latest.id, organization_id: org,
      // The request's own node, as the sweep's row: `actionRow` labels the step from the request.
      step_name: latest.flow_node_id ?? latest.current_step ?? null, step_index: 0, action: 'recall',
      // ADR-0118 D1: no person did this, as in `abandonForDeadRun`.
      actor_id: null,
      comment: `owning flow run ${input.runId} is ${input.runStatus}: step '${input.nodeId}' opened no request, `
        + `so the approval was abandoned and ${wasLeft ? `${wasLeft} left to the approval opened on it since` : 'the record put back'}`,
      created_at: now,
    }), { context: SYSTEM_CTX });
    if (config.approvalStatusField && !statusLeft) {
      // As the sweep: no human did this, and a field whose options do not
      // declare `recalled` goes back to its value at submit (#24577).
      await this.mirrorStatusField(
        latest.object_name, latest.record_id, config.approvalStatusField, 'recalled', null, org, requestAgentChain(latest),
        await this.abandonedSnapshot(latest, config.approvalStatusField), { request: latest, step: latest.current_step ?? null },
      );
    }
    // [ADR-0019 amendment R1 ▲11, R4, #40399] Abandoned with no request open:
    // put back off the latest request, its opening reading the moved test's.
    await this.noticeRefusedRestore(latest, await this.restoreUnlessOpen(
      left.open, { request: latest, movedTest: true, actorId: null }, requestAgentChain(latest),
    ));
    await this.clearEarlierMarks(latest, 'clear');
    await this.judgeWaitingApprovals(latest, 'a step refused on an ended run');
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

  /**
   * [#40803] Close the `returned` request whose run the engine failed or
   * cancelled while it stood in the revise window, as the dead-run sweep
   * closes one. Called by the revise node's `onSuspensionReleased`; the body
   * and its answers live in `approval-ended-run-close.ts`.
   */
  closeReturnedForEndedRun(input: {
    runId: string; runStatus: EndedRunStatus;
  }): Promise<Extract<EndedRunCloseAnswer, 'closed-now' | 'moved' | 'none'>> {
    return closeReturnedRequestForEndedRun({
      readRequestsInReviseWindow: async (runId) => {
        const rows = await this.engine.find('sys_approval_request', {
          where: { flow_run_id: runId, status: 'returned' }, limit: 500, context: SYSTEM_CTX,
        });
        const returned: any[] = Array.isArray(rows) ? rows : [];
        const superseded = await supersededReturnedIds(this.engine, returned);
        return returned.filter((raw) => !superseded.has(String(raw.id)));
      },
      abandonForDeadRun: (raw, runId, runStatus) => this.abandonForDeadRun(raw, runId, runStatus),
    }, input);
  }

  /**
   * [#39155] Is the request the sweep's auto-decision just failed on still
   * `pending`, re-read as the system? A read that fails answers with the
   * decision's own failure, so the sweep logs that and no fallback runs on a
   * request whose state is unknown.
   */
  private async stillPending(requestId: string, failure: unknown): Promise<boolean> {
    let rows: unknown;
    try {
      rows = await this.engine.find('sys_approval_request', {
        where: { id: requestId }, fields: ['id', 'status'], limit: 1, context: SYSTEM_CTX,
      });
    } catch {
      throw failure;
    }
    return Array.isArray(rows) && (rows[0] as { status?: unknown } | undefined)?.status === 'pending';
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
    // [#46537] Only a read that answered is an empty expansion. One that failed
    // throws here, before the audit row that would spend the escalation, so the
    // sweep logs it and the next one asks again, whatever the action.
    let escalatees: string[] = [];
    let literalTarget = false;
    if (escalateTo) {
      escalatees = withoutPlatformAdminAddress(await this.holders.expandPositionUsers(
        escalateTo, raw.organization_id ?? null, subjectOfRequest(raw),
      ));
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
      ? await this.holders.reassignTargetRefusal(escalateTo!, raw.organization_id ?? null, subjectOfRequest(raw))
      : undefined;
    if (unresolved !== undefined) escalatees = [];
    // An email names its account in any letter case, and the slot stores the
    // account's own spelling, as a reassign's does.
    else if (action === 'reassign' && literalTarget) escalatees = [await this.holders.storedSlotAddress(escalateTo!)];
    // [#25573] A step that sets `excludeSubmitter: true` is never escalated
    // onto its submitter: they are left off the new slate (a position they
    // hold with others hands the slot to the others), and a target that is
    // the submitter alone hands it to no one, so the slate stays and is told
    // the SLA lapsed, as for a target that resolves to no one.
    let submitterLeftOff = false;
    let leftOff: string[] = [];
    if (action === 'reassign' && escalatees.length) {
      const submitterSlots = await this.actors.excludedSubmitterSlots(
        parseJson<{ excludeSubmitter?: unknown } | null>(raw.node_config_json, null), raw.submitter_id,
      );
      const kept = escalatees.filter((slot) => !submitterSlots.includes(slot));
      submitterLeftOff = kept.length !== escalatees.length;
      // [#46497] And never onto the people its `excludeUsersInFields` keeps out.
      const excluded = await slotsOfUsers(this.excludedUsersDeps, excludedUserIdsOf(raw));
      escalatees = kept.filter((slot) => !slotsName(excluded, slot));
      leftOff = kept.filter((slot) => slotsName(excluded, slot));
    }
    /** What the escalation writes of the tally's snapshot on `row`: the number the step asks is counted with those left off. */
    const handedOn = (row: any) =>
      handedOnSnapshot(row.node_config_json, pendingSlateOf(row), escalatees, { withOpenPlaces: true, leftOff });
    // The action this sweep TAKES: a reassign with no one to hand to notifies.
    const taken = action === 'reassign' && !escalatees.length ? 'notify' : action;

    // Audit first — this row IS the idempotency marker (ADR-0042 §1), and the
    // marker is its KIND (`escalate`), not its actor. A machine has no
    // `sys_user` id, so `actor_id` is null (ADR-0118 D1); the configured
    // action is in the comment. The notifications below forward no actor for
    // the same reason, and the auto-decision runs under SYSTEM_CTX, which
    // vouches for nobody, so it records nobody either.
    await this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
      id: uid('aact'), request_id: raw.id, organization_id: raw.organization_id ?? null,
      step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'escalate',
      actor_id: null,
      comment: `${action}${escalateTo ? ` → ${escalateTo}` : ''}`
        + (unresolved !== undefined ? `${ESCALATION_NOT_APPLIED}${unresolved} The pending approvers were kept and notified.` : '')
        + (leftOff.length
          ? escalatees.length
            ? ' — people this step does not let approve were left off the new slate.'
              + (openPlacesOf(parseJson<SlotSnapshot>(handedOn(raw).node_config_json, {}))
                ? ' The step asks for more approvals than the people left on it can give.' : '')
            : `${ESCALATION_NOT_APPLIED}the step does not let anyone the target names approve. The pending approvers were kept `
              + 'and notified.'
          : submitterLeftOff
          ? escalatees.length
            ? " — the request's submitter was left off the new slate: the step sets excludeSubmitter."
            : `${ESCALATION_NOT_APPLIED}the target is the request's submitter, whom the step's excludeSubmitter keeps off `
              + 'the slate. The pending approvers were kept and notified.'
          : ''),
      created_at: now,
    }), { context: SYSTEM_CTX });

    if (taken === 'reassign') {
      const slate = {
        pending_approvers: escalatees.join(','), updated_at: now,
        pending_approver_labels: await this.display.slateLabels(escalatees),
      };
      // [#42744] The marker above is single-shot, so a claim lost to a move of
      // the slate alone is taken again on the row as it reads now. Where
      // somebody ended the request as the sweep reached it, their action stands.
      let row: any = raw;
      for (let attempt = 1; ; attempt++) {
        try {
          // As in `reassign`, the tally's snapshot moves with the slate: the new
          // approvers hold the slots of everyone pending on the row claimed.
          await claimTransition(this.transitions, row, {
            ...slate,
            ...handedOn(row),
          });
          break;
        } catch (err) {
          if (!(err instanceof LostTransitionClaim)) throw err;
          row = await this.pendingRowOf(raw.id);
          if (row && attempt < CLAIM_ATTEMPTS) continue;
          this.logger?.[row ? 'warn' : 'info']?.(
            '[approvals] an overdue request was moved by another action first; it was not reassigned', { request: raw.id },
          );
          return;
        }
      }
      await this.syncMovedSlate(raw.id, raw.organization_id ?? null, now);
      await this.notifier.notify({
        topic: 'approval.escalated',
        organizationId: raw.organization_id,
        audience: escalatees,
        source: { object: 'sys_approval_request', id: raw.id },
        about,
        text: (subject) => approvalNotificationText({
          title: 'approvalEscalatedTitle', body: 'approvalEscalatedBody', params: subject,
        }),
      });
      // [#40977] As in `reassign`: whoever was replaced can no longer act on it.
      await this.notifier.clearActNoticesOfLeavers(raw.id, pendingSlateOf(row), escalatees);
    }
    const autoDecision = action === 'auto_approve' || action === 'auto_reject';
    // [#39155, ruling 7447189384] The auto-decision the sweep could not apply.
    let notApplied = false;
    if (taken !== 'reassign' && autoDecision) {
      // [#24753] The submitter hears this outcome from the submitter notice
      // below (`notifySubmitter`), which names the action taken — not a second
      // time from the decision's `approval.approved` / `approval.rejected`.
      try {
        await this.decideAndResume(raw.id, {
          decision: action === 'auto_approve' ? 'approve' : 'reject',
          actorId: SLA_ACTOR_ID,
          comment: 'SLA escalation',
        }, SYSTEM_CTX, 'escalation');
      } catch (err: any) {
        // [#39155, ruling 7447189384] An auto-decision refused before it was
        // recorded (the owning service's admission, a required decision
        // output, a refused output type, a run that can no longer resume)
        // leaves the request pending, and the single-shot marker above means
        // no later sweep asks again. So the sweep takes the `notify` action
        // instead, as for a reassign with no one to hand to: the pending
        // approvers and the submitter are told the SLA lapsed, and the
        // timeline says the automatic decision was not applied and why. The
        // marker stays first and unchanged (ADR-0042 §1), and the action log
        // is append-only, so the reason is a system line after it. Only a
        // request that is STILL pending falls back: a decision recorded before
        // its resume failed is decided, and throws as it always did.
        if (!(await this.stillPending(raw.id, err))) throw err;
        notApplied = true;
        // Nobody at the clock's door reads a refusal, and only a change of the
        // flow ends this one. Said once: the marker above keeps every later
        // sweep off the request.
        if (err instanceof BranchMissingError) {
          this.logger?.error?.(
            `[approvals] SLA escalation '${action}' was not applied: the approval step has no branch for it. The `
            + 'request stays pending past its deadline until a person acts on it, and every request of this flow meets '
            + `the same. Give the step an out-edge with the missing label. ${WAITING_REQUEST_FLOW}`,
            undefined,
            { request: String(raw.id), node: err.nodeId, missingBranch: err.branch },
          );
        }
        await this.engine.insert('sys_approval_action', await this.display.actionRow(raw, {
          id: uid('aact'), request_id: raw.id, organization_id: raw.organization_id ?? null,
          step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'comment',
          actor_id: null,
          comment: autoDecisionNotAppliedText(action, err),
          created_at: this.clock.now().toISOString(),
        }), { context: SYSTEM_CTX });
      }
    }
    if (taken !== 'reassign' && (!autoDecision || notApplied)) {
      // 'notify' (and a reassign with no one to hand to: no target, or one
      // that resolves to no one; and an auto-decision that was not applied)
      await this.notifier.notify({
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
      await this.notifier.notify({
        topic: 'approval.sla_breached',
        organizationId: raw.organization_id,
        audience: [String(raw.submitter_id)],
        source: { object: 'sys_approval_request', id: raw.id },
        about,
        text: (subject) => approvalNotificationText({
          title: 'approvalSlaBreachedSubmitterTitle', body: 'approvalSlaBreachedSubmitterBody',
          params: { ...subject, action: notApplied ? 'notify' : taken },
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
      // [#42744, #43193] A row another call has already taken out is no rows,
      // never a 404 that stops the door between its claim and its resume. ⛔ Not
      // a plain `where.id`: the engine reads that as a delete by id, `multi` or
      // not, and answers an absent row with `RECORD_NOT_FOUND`.
      else await this.engine.delete('sys_approval_approver', { where: { id: { $in: [row.id] } }, multi: true, context: SYSTEM_CTX });
    }
    for (const approver of desired) {
      await this.engine.insert('sys_approval_approver', {
        id: uid('aapr'), request_id: requestId, approver,
        organization_id: org, created_at: now,
      }, { context: SYSTEM_CTX });
    }
  }

  /** [#42744] The request as it reads now while it is still `pending`, else `undefined`. Never throws. */
  private async pendingRowOf(requestId: string): Promise<any | undefined> {
    try {
      const rows = await this.engine.find('sys_approval_request', {
        where: { id: requestId, status: 'pending' }, limit: 1, context: SYSTEM_CTX,
      });
      return Array.isArray(rows) ? rows[0] : undefined;
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read a request again after another action moved it', {
        request: requestId, error: err?.message ?? String(err),
      });
      return undefined;
    }
  }

  /**
   * [#42744] {@link syncApproverIndex} after a door that moved the slate of a
   * request it left `pending`, from the row as it reads now: a later action may
   * have ended the request already, and its approvers are not listed again.
   */
  private async syncMovedSlate(requestId: string, org: string | null, now: string): Promise<void> {
    let stored = await this.storedSlate(requestId);
    for (let attempt = 1; ; attempt++) {
      await this.syncApproverIndex(requestId, stored.slate, org, now, stored.platformSlotOpened);
      // [#43127] A door that moved the slate between that read and that write
      // may have written its index first: the older slate then stands in it. So
      // the slate is read once more, and written again when it moved.
      let latest: typeof stored;
      try {
        latest = await this.storedSlate(requestId);
      } catch (err: any) {
        this.logger?.warn?.('[approvals] could not read a request again after its approvers were listed; if they changed meanwhile, the inbox lists the earlier ones until the next change', {
          request: requestId, error: err?.message ?? String(err),
        });
        return;
      }
      if (latest.slate.join() === stored.slate.join() && latest.platformSlotOpened === stored.platformSlotOpened) return;
      if (attempt >= CLAIM_ATTEMPTS) {
        this.logger?.warn?.('[approvals] the approvers of a request kept changing while they were listed; the inbox may list earlier ones until the next change', {
          request: requestId,
        });
        return;
      }
      stored = latest;
    }
  }

  /** What the approver index lists for the request as it reads now: nothing unless it is still `pending`. */
  private async storedSlate(requestId: string): Promise<{ slate: string[]; platformSlotOpened: boolean }> {
    const rows = await this.engine.find('sys_approval_request', {
      where: { id: requestId }, limit: 1, context: SYSTEM_CTX,
    });
    const row: any = Array.isArray(rows) ? rows[0] : undefined;
    return {
      slate: row?.status === 'pending' ? indexEntriesOf(row) : [],
      platformSlotOpened: platformAdminSlotOpened(row?.node_config_json),
    };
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
          approvers: new Set(indexEntriesOf(r)),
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
        // [#43193] As in `syncApproverIndex`: a decision, or another process that
        // starts now, may have taken the row out since the walk above read it.
        await this.engine.delete('sys_approval_approver', { where: { id: { $in: [row.id] } }, multi: true, context: SYSTEM_CTX });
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
    orgScope: ApprovalOrgScope,
    reach?: ReadonlySet<string>,
  ): Promise<{ where: any }> {
    const f: any = {};
    if (filter?.object) f.object_name = filter.object;
    if (filter?.recordId) f.record_id = filter.recordId;
    if (filter?.submitterId) f.submitter_id = filter.submitterId;
    // Tenant isolation: the caller's organization scope (`approvalOrgScope`):
    // the active organization, or with none active the organizations the caller
    // is a member of. SYSTEM callers see all rows. This prevents the bespoke
    // endpoint from leaking other-tenant rows since we deliberately query with
    // SYSTEM_CTX to bypass RLS on the engine (the approver-visibility rule
    // spans three identity forms, which RLS can't model cleanly).
    Object.assign(f, orgScope.where);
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
      if (await this.display.freeTextMayMatchSnapshot(filter?.object, context)) {
        arms.push({ payload_json: { $contains: q } });
      }
      // The text the row SHOWS this caller — title, process label, object
      // label, requester name — each resolved to the machine values it names
      // first, as this caller is served it. See `servedTextArms`.
      // [#34409] Its scope is the organization the list serves: the caller's,
      // widened by the platform slot's reach (`reach`, from the list's and the
      // count's own `platformSlotScope`), so a request the list serves without
      // a term is found by the text it shows.
      const scope = { ...f };
      if (reach) widenOrgScope(scope, orgScope.tenantOrg, reach);
      arms.push(...await this.servedTextArms(q, scope, context));
      f.$or = arms;
    }
    return { where: f };
  }

  /**
   * The organizations `context`'s reads are narrowed to
   * ({@link approvalOrgScope}). Not bounded by memberships: a platform actor by
   * the context's own word ({@link ApprovalActors.isPlatformActor}), and a
   * `caller` in live platform standing, which is what the platform slot is
   * taken and reached by. Reads nothing: a door that has not resolved its
   * caller asks by the context alone.
   */
  private orgScopeOf(context: ExecutionContext, caller?: ActingCaller | null): ApprovalOrgScope {
    return approvalOrgScope(context, caller?.platformAdmin === true || this.actors.isPlatformActor(context));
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
   * when the row is served (`ApprovalDisplay.enrichRows`, `localizeRequestLabels`) — so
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
   *  - **requester name** — `ApprovalDisplay.resolveUserNames`, the row's
   *    `submitter_name` resolver, over the scope's submitters;
   *  - **record title** — {@link recordsTitledWith}, per subject object.
   *
   * ## The invariant
   *
   * A request is never found by text the same caller is not served for it.
   * Every label is computed by the function the serve path computes it with,
   * for the same caller; the title is narrowed by
   * `resolveReadableSnapshotFields`, asked as the CALLER, the answer
   * `ApprovalDisplay.redactPayloads` and the served `record_title` read. A label this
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
    const labels = this.display.readerLabels(context);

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
      (labels?.objectLabel(object) ?? this.display.objectLabelOf(object))?.includes(q));
    if (objects.length) arms.push({ object_name: oneOf(objects) });

    // Requester name: the resolver `submitter_name` is served from.
    if (submitters.size) {
      const names = await this.display.resolveUserNames(Array.from(submitters));
      const named = Array.from(submitters).filter((s) => names.get(s)?.includes(q));
      if (named.length) arms.push({ submitter_id: oneOf(named) });
    }

    // Record title: as served to this caller, per subject object.
    const served = new Map<string, SnapshotFieldAnswer>();
    for (const [object, ids] of records) {
      const answer = (await this.display.servedFields([object], context, served)).get(object) ?? WITHHELD;
      const titled = await this.recordsTitledWith(object, ids, answer, q);
      if (titled.length) arms.push({ object_name: object, record_id: oneOf(titled) });
    }
    return arms;
  }

  /**
   * The `ids` of `object` whose title AS SERVED to the reader holds `q`:
   * `ApprovalDisplay.titleAsServed` over the reader's field answer (`answer`;
   * `unnarrowed` passes the title through, `withheld` serves none, so finds
   * nothing), the function the served
   * `record_title` is picked by (`ApprovalDisplay.titlesAsServed`). So a title field the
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
    answer: SnapshotFieldAnswer,
    q: string,
  ): Promise<string[]> {
    const list = Array.from(ids);
    if (!list.length || answer.kind === 'withheld') return [];
    const displayField = this.display.resolveDisplayField(object);
    const served = answer.kind === 'unnarrowed' ? undefined : new Set(answer.fields.map(String));
    const candidates = ApprovalDisplay.titleCandidates(displayField)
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
      if (ApprovalDisplay.titleAsServed(rec, displayField, answer)?.includes(q)) out.push(String(rec.id));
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
   *
   * [ADR-0117 D6] A slot addressed to a position `caller` holds counts only
   * where they may take it ({@link requestsAt}).
   */
  private async approverRequestIds(
    targets: string[],
    scope: ApprovalOrgScope,
    caller: ActingCaller | null,
  ): Promise<string[] | null> {
    const where = this.approverIndexWhere(targets, scope);
    if (!where) return null;
    const rows = await this.engine.find('sys_approval_approver', {
      where, fields: ['request_id', 'approver', 'organization_id'],
      limit: ApprovalService.APPROVER_INDEX_CAP, context: SYSTEM_CTX,
    });
    const list: any[] = Array.isArray(rows) ? rows : [];
    if (list.length >= ApprovalService.APPROVER_INDEX_CAP) {
      this.logger?.warn?.('[approvals] approver index probe hit its window — results may be truncated', {
        cap: ApprovalService.APPROVER_INDEX_CAP, targets: targets.length,
      });
    }
    return [...await this.requestsAt(list.map((r) => ({ ...r, slot: String(r.approver ?? '') })), caller)];
  }

  /**
   * [ADR-0117 D6] The request ids of `rows`, each a slot of a request: all of
   * them, less those reached only by the address of a position `caller` holds
   * and may not take there. In an organization with several companies such a
   * slot is for the people the position is looked up to for the record
   * ({@link ApproverHolders.positionSlotsOpenTo}); with fewer, or where an entry
   * naming another organization left it, for every holder.
   */
  private async requestsAt(
    rows: readonly { request_id?: unknown; organization_id?: unknown; slot: string }[], caller: ActingCaller | null,
  ): Promise<Set<string>> {
    const ids = new Set<string>();
    const asked: Array<{ id: string; org: string; position: string }> = [];
    for (const row of rows) {
      const position = heldPositionAt(addressOfEntry(row.slot), caller);
      if (position === undefined) ids.add(String(row.request_id));
      else asked.push({ id: String(row.request_id), org: String(row.organization_id ?? ''), position });
    }
    const open = asked.filter(({ id }) => !ids.has(id));
    for (const [org, slots] of groupedBy(open, (slot) => slot.org)) {
      if (!await this.holders.companyLevels(org)) {
        for (const { id } of slots) ids.add(id);
        continue;
      }
      const wanted = [...new Set(slots.map(({ id }) => id))];
      const requests = new Map<string, any>();
      for (let at = 0; at < wanted.length; at += 500) {
        const found = await this.engine.find('sys_approval_request', {
          where: { id: { $in: wanted.slice(at, at + 500) } }, fields: ['id', 'organization_id', 'object_name', 'record_id', 'node_config_json'],
          limit: 500, context: SYSTEM_CTX,
        });
        for (const request of found ?? []) requests.set(String(request.id), request);
      }
      const located = slots.flatMap(({ id, position }) => (requests.has(id) ? [{ request: requests.get(id), position }] : []));
      for (const { request } of await this.holders.positionSlotsOpenTo(caller!.userId, located)) ids.add(String(request.id));
    }
    return ids;
  }

  /**
   * [ADR-0117 D6] The slate that decides each request ({@link decidingSlateOf}), less the slots addressed to
   * a position `caller` holds and may not take there ({@link requestsAt} is the
   * same rule for a list of ids). What a slot is compared with the caller on.
   * `slateOf` names another slate of the request: its stand-by approvers, or
   * those who may only hand it on.
   */
  private async slatesOpenTo(
    raws: readonly any[], caller: ActingCaller | null, slateOf: (raw: any) => string[] = decidingSlateOf,
  ): Promise<string[][]> {
    const slates = raws.map((raw) => slateOf(raw));
    const asked = slates.flatMap((slate, at) => slate.flatMap((address) => {
      const position = heldPositionAt(address, caller);
      return position === undefined ? [] : [{ request: raws[at], at, address, position }];
    }));
    if (!asked.length) return slates;
    const open = new Set(await this.holders.positionSlotsOpenTo(caller!.userId, asked));
    const closed = asked.filter((slot) => !open.has(slot));
    return slates.map((slate, at) => slate.filter((address) => !closed.some((slot) => slot.at === at && slot.address === address)));
  }

  /** The slot `actorId` takes on the request ({@link ApprovalActors.takenSlot}), of those open to the caller. */
  private async slotTakenOn(
    raw: any, actorId: string, context: ExecutionContext, slateOf: (raw: any) => string[] = decidingSlateOf,
  ): Promise<string | undefined> {
    const caller = await this.actors.actingCaller(context);
    const [open] = await this.slatesOpenTo([raw], caller, slateOf);
    return this.actors.takenSlot(open!, actorId, context, caller);
  }

  /**
   * The `sys_approval_approver` filter for "a pending slot one of `targets`
   * holds", inside the caller's organization scope; `null` when `targets` is empty. One filter
   * for both of its readers: {@link approverRequestIds} and the current-approver
   * probe of {@link participantProbes}, which also asks for the requests one of
   * them is a stand-by approver of (`standby`): those they may open, and none of
   * them waits on them.
   */
  private approverIndexWhere(targets: string[], scope: ApprovalOrgScope, standby = false): Record<string, unknown> | null {
    if (!targets.length) return null;
    const slots = [...new Set(targets.flatMap(equivalentApproverAddresses))];
    const addresses = standby ? [...slots, ...slots.map(standbyEntry)] : slots;
    const where: any = addresses.length === 1
      ? { approver: addresses[0] }
      : { approver: { $in: addresses } };
    return Object.assign(where, scope.where);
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
   *     addresses, via the normalized `sys_approval_approver` index, or
   *     [#47725] a place there as a stand-by approver;
   *   - submitter — the request row itself;
   *   - already acted — the person (`actor_id` = the caller's user id) or the
   *     slot (`acted_as` among the caller's acting addresses). ⛔ Neither is a
   *     fallback for the other (#21411).
   *
   * `orgScoped` says whether `where` already carries the caller's active
   * organization. The already-acted probe does not: the door scopes the ids it
   * collects on the request row instead. It carries the caller's memberships,
   * so what a person did in an organization they are no member of is no fact.
   */
  private participantProbes(who: ActingCaller, scope: ApprovalOrgScope): ParticipantProbe[] {
    const uid = who.userId;
    const acting = actingAddresses(who);
    const probes: ParticipantProbe[] = [];
    const approverWhere = this.approverIndexWhere(acting, scope, true);
    if (approverWhere) {
      probes.push({ object: 'sys_approval_approver', where: approverWhere, key: 'request_id', orgScoped: true });
    }
    probes.push({
      object: 'sys_approval_request',
      where: { submitter_id: uid, ...scope.where },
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
        ...scope.memberships,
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
    scope: ApprovalOrgScope,
    target?: { object?: string | null; recordId?: string | null },
    caller?: ActingCaller | null,
  ): Promise<Set<string> | null> {
    // Who reads a request is a member of its organization, before any rule about
    // what they are to it.
    if (scope.empty) return new Set<string>();
    if (this.actors.isOverrideActor(context, scope.tenantOrg)) return null;
    const who = caller === undefined ? await this.actors.actingCaller(context) : caller;
    // A tokenless/anonymous caller participates in nothing. Fail closed.
    if (!who) return new Set<string>();

    const ids = new Set<string>();
    const cap = ApprovalService.APPROVER_INDEX_CAP;
    const add = async (rows: unknown, { object, key }: ParticipantProbe) => {
      const list: any[] = Array.isArray(rows) ? rows : [];
      const slots: Array<{ request_id: string; organization_id?: unknown; slot: string }> = [];
      for (const r of list) {
        if (r?.[key] == null) continue;
        // The submitter, and who acted, are so by their person; anyone else by a slot.
        if (object === 'sys_approval_request' || r.actor_id === who.userId) ids.add(String(r[key]));
        else slots.push({ request_id: String(r[key]), organization_id: r.organization_id, slot: String(r.approver ?? r.acted_as ?? '') });
      }
      for (const id of await this.requestsAt(slots.filter(({ request_id }) => !ids.has(request_id)), who)) ids.add(id);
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
      for (const probe of this.participantProbes(who, scope)) {
        await add(
          await this.engine.find(probe.object, {
            where: probe.where, fields: [probe.key, ...PROBE_SLOT_COLUMNS[probe.object]], limit: cap, context: SYSTEM_CTX,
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
    await this.addRecordReaderVisibleIds(ids, context, scope, target);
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
   * approver slate, the submitter, or {@link ApprovalActors.isOverrideActor},
   * none of which this tier touches. Seeing a request confers nothing.
   */
  private async addRecordReaderVisibleIds(
    ids: Set<string>,
    context: ExecutionContext,
    scope: ApprovalOrgScope,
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

      // Admitted: every request on that record, inside the caller's scope.
      const rows = await this.engine.find('sys_approval_request', {
        where: { object_name: object, record_id: recordId, ...scope.where },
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

  /**
   * [#34409 · ruling 7626577500, letter A] The list and the count, as one
   * caller asks them: the approver filter with the caller's own id folded to
   * the addresses they act under (`foldOwnApproverId`), and the platform
   * slot's reach outside the caller's organization (`platformSlotReach`),
   * already applied to the filter's organization narrowing and to the scope
   * its free-text arms resolve labels over. One reading for both doors, so
   * the count agrees with the list it paginates.
   */
  private async platformSlotScope(
    filter: Parameters<IApprovalService['listRequests']>[0],
    context: ExecutionContext,
    caller: ActingCaller | null,
  ): Promise<{
    where: any;
    scope: ApprovalOrgScope;
    approverTargets: string[];
    reach: Awaited<ReturnType<typeof platformSlotReach>>;
  }> {
    const sent = (Array.isArray(filter?.approverId) ? filter!.approverId : filter?.approverId ? [filter.approverId] : [])
      .map(t => String(t).trim())
      .filter(Boolean);
    const scope = this.orgScopeOf(context, caller);
    const { tenantOrg } = scope;
    const reach = await platformSlotReach(this.engine, caller, tenantOrg, ApprovalService.APPROVER_INDEX_CAP, this.logger);
    // A caller served nothing is answered before their filter is read.
    const { where } = scope.empty ? { where: {} } : await this.buildRequestWhere(filter, context, scope, reach.all);
    widenOrgScope(where, tenantOrg, reach.all);
    return { where, scope, approverTargets: foldOwnApproverId(sent, caller), reach };
  }

  /**
   * {@link approverRequestIds} for the list and the count: the index read
   * inside the caller's organization, plus the requests outside it that wait
   * on the platform slot when the filter asks for the slot (`pending`, from
   * {@link platformSlotScope}; empty for a caller the slot does not reach).
   */
  private async approverIdsWithinReach(
    targets: string[],
    scope: ApprovalOrgScope,
    pending: ReadonlySet<string>,
    caller: ActingCaller | null,
  ): Promise<string[] | null> {
    const ids = await this.approverRequestIds(targets, scope, caller);
    if (!ids || pending.size === 0 || !filterAsksForPlatformSlot(targets)) return ids;
    return [...new Set([...ids, ...pending])];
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
    const caller = await this.actors.actingCaller(context);
    const { where, scope, approverTargets, reach } = await this.platformSlotScope(filter, context, caller);
    if (scope.empty) return [];

    // Every filter now pushes into the engine (issue #1745): approver via
    // the normalized index, status arrays via $in — so the page window is
    // always engine-side and correct at any table size.
    const ids = await this.approverIdsWithinReach(approverTargets, scope, reach.pending, caller);
    if (ids) {
      if (ids.length === 0) return [];
      where.id = ids.length === 1 ? ids[0] : { $in: ids };
    }

    // #3590: the caller-supplied `approverId` is a FILTER, not authorization —
    // omitting it used to return every request in the tenant. Intersect with
    // what this caller actually participates in.
    // [#8652] The filter's own `object`/`recordId` is what names the target
    // record the read-only tier anchors on; without them nothing is widened.
    // [#34409] The platform slot's reach joins what this caller may see.
    const visible = withReach(await this.visibleRequestIds(context, scope, {
      object: filter?.object, recordId: filter?.recordId,
    }, caller), reach.all);
    // [#46496] And, on the list of ONE record, what they may take back as
    // someone who may edit it: served as the row alone.
    const mayRecallAsEditor = filter?.object && filter.recordId ? this.recordEditorQuestion(context) : undefined;
    const asEditor = await this.seenAsRecordEditor(filter, visible, scope, mayRecallAsEditor);
    if (!this.applyVisibility(where, visible && new Set([...visible, ...asEditor]))) return [];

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
    if (Array.isArray(rows)) await this.actors.projectWorkingTimeDue(rows, list);
    // [#10749] Redact before enrichment — see `redactPayloads`. [#23594] The
    // snapshot and the subject title are narrowed by ONE answer for the reader;
    // [#23618] the lookup targets' titles by the same reader's answers for them.
    const served = await this.display.servedSubjectFields(list, context);
    this.display.redactPayloads(list, served, context);
    await this.display.enrichRows(list, served, context);
    const labels = this.display.readerLabels(context);
    if (labels) for (const row of list) localizeRequestLabels(row, labels);
    list.forEach((row, i) => { if (asEditor.has(row.id)) list[i] = requestRowAlone(row); });
    const raws = Array.isArray(rows) ? rows : [];
    const openSlates = await this.slatesOpenTo(raws, caller);
    this.attachViewers(
      list, context, caller, raws, await supersededReturnedIds(this.engine, raws), openSlates,
      await this.namedApproverFacts(raws, context, caller, openSlates, !!(filter?.object && filter.recordId)),
    );
    await attachCanRecallAsEditor(list, raws, mayRecallAsEditor);
    // [#43126] The runs behind the rows, read once for the page.
    const page = await this.runs.readPage(askedToSendBack(list, raws));
    await attachCanSendBack(list, raws, (r, node) => this.runs.assertReviseEdge(r, node, undefined, page));
    return list;
  }

  async countRequests(
    filter: Parameters<IApprovalService['listRequests']>[0],
    context: ExecutionContext,
  ): Promise<number> {
    const caller = await this.actors.actingCaller(context);
    const { where, scope, approverTargets, reach } = await this.platformSlotScope(filter, context, caller);
    if (scope.empty) return 0;

    const ids = await this.approverIdsWithinReach(approverTargets, scope, reach.pending, caller);
    if (ids) {
      if (ids.length === 0) return 0;
      where.id = ids.length === 1 ? ids[0] : { $in: ids };
    }

    // #3590 — the count must agree with the list it paginates, so it reads the
    // same target (#8652), the same platform-slot reach (#34409) and the same
    // record-editor rule (#46496) as `listRequests` above.
    const visible = withReach(await this.visibleRequestIds(context, scope, {
      object: filter?.object, recordId: filter?.recordId,
    }, caller), reach.all);
    const asEditor = await this.seenAsRecordEditor(filter, visible, scope, this.recordEditorQuestion(context));
    if (!this.applyVisibility(where, visible && new Set([...visible, ...asEditor]))) return 0;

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
    return this.loadRequest(requestId, context, true, this.recordEditorQuestion(context));
  }

  /**
   * [#46496] The `recallBy: 'record_editors'` rule for one caller and one call
   * (`approval-service/record-editor-recall.ts`). ⛔ Handed to the three doors
   * that follow it and to no other: {@link getRequest}, the list and the count
   * of one record, and {@link recall}. The history, the files, the generic
   * data door and every other acting door read without it.
   */
  private recordEditorQuestion(context: ExecutionContext): RecordEditorQuestion {
    return recordEditorQuestion({ security: this.objectReadAdmission, logger: this.logger }, context);
  }

  /** The requests of the one record `filter` names that this caller sees by {@link recordEditorQuestion} alone. */
  private async seenAsRecordEditor(
    filter: Parameters<IApprovalService['listRequests']>[0],
    visible: ReadonlySet<string> | null,
    scope: ApprovalOrgScope,
    mayRecallAsEditor: RecordEditorQuestion | undefined,
  ): Promise<Set<string>> {
    if (!mayRecallAsEditor) return new Set();
    return requestsSeenAsRecordEditor(this.engine, filter, visible, mayRecallAsEditor, {
      organization: scope.where, limit: ApprovalService.APPROVER_INDEX_CAP, context: SYSTEM_CTX,
    });
  }

  /**
   * The stored row request `requestId` names, as the READ door finds it for
   * this caller — the one rule {@link getRequest} serves by and every door
   * that acts on a request asks ({@link refuseUnreadableRequest}), so the two
   * cannot disagree about who may see a request.
   *
   * The row is read inside the caller's organization (`findRequestRow` — the
   * tenancy wall), and with `enforceVisibility` it is kept only when the caller
   * is a current member of its organization (`admitsOrganizationRecord`,
   * whether or not an organization is active) and it is among the requests this
   * caller may see ({@link visibleRequestIds}). `null`
   * alike for an id this store does not hold and for a request the caller may
   * not read — ⛔ no path tells the two apart. `caller` comes back because the
   * read path also attaches the viewer block with it.
   *
   * Without `enforceVisibility` only the tenancy wall applies: the echo a write
   * path builds ({@link readBackRequest}) has already been authorized by the
   * operation's own rule.
   *
   * [#46496] With `mayRecallAsEditor` a request the caller may not read is
   * still found where they may take it back as someone who may edit its
   * record; `rowAlone` then says that is all they are served of it
   * (`requestRowAlone`).
   */
  private async requestRowForCaller(
    requestId: string,
    context: ExecutionContext,
    enforceVisibility: boolean,
    mayRecallAsEditor?: RecordEditorQuestion,
  ): Promise<{ raw: any; caller: ActingCaller | null; rowAlone?: boolean } | null> {
    // `organizationId` is not on the envelope — see isOverrideActor().
    const tenantOrg = (context as any)?.organizationId ?? context?.tenantId;
    let raw = await findRequestRow(this.engine, requestId, tenantOrg ?? null);
    let caller = raw || !tenantOrg ? undefined : await this.actors.actingCaller(context);
    // [#34409 · ruling 7626577500] A request the platform slot reaches is
    // served outside the caller's organization to a caller in live platform
    // standing: found anywhere, then kept only when its slate holds the slot
    // or a decision was taken under it. That is the reach rule itself, so the
    // participant rule below is not asked of it.
    let reached = false;
    if (!raw && tenantOrg && caller?.platformAdmin === true) {
      const anywhere = await findRequestRow(this.engine, requestId, null);
      reached = await platformSlotReachesRequest(this.engine, caller, tenantOrg ?? null, anywhere);
      if (reached) raw = anywhere;
    }
    if (!raw) return null;
    if (caller === undefined) caller = await this.actors.actingCaller(context);
    // #3590: tenant scoping alone let any authenticated user read any request
    // — and, once decision attachments derived their access from the request
    // (#3580), its files too. Participation is the rest of the rule.
    if (enforceVisibility && !reached) {
      // [#8652] The row itself names the target record, so a request loaded by
      // id carries its own anchor — which is what makes `listActions` and the
      // decision-attachment gate follow this rule without a second copy of it.
      const scope = this.orgScopeOf(context, caller);
      const bounded = Object.keys(scope.memberships).length > 0;
      if (bounded && !admitsOrganizationRecord(context, raw.organization_id)) return null;
      const visible = await this.visibleRequestIds(context, scope, {
        object: raw.object_name, recordId: raw.record_id,
      }, caller);
      if (visible && !visible.has(String(raw.id))) {
        const rowAlone = !scope.empty && !!mayRecallAsEditor && await mayRecallAsEditor(raw);
        return rowAlone ? { raw, caller, rowAlone } : null;
      }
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
   * The override actor ({@link ApprovalActors.isOverrideActor}, judged against the REQUEST's
   * organization, exactly as each door judges it) is not asked: a platform
   * admin's override crosses the tenancy wall the read door keeps, and a system
   * context (the SLA sweep, the action link) acts on behalf of no reader. Both
   * act exactly as before. Everyone else a door admits — a pending approver,
   * the submitter — is a participant of the request, and so can read it.
   *
   * [#46496] `recall` alone also hands `mayRecallAsEditor`: a colleague who may
   * edit the record is judged by that door's own rule. ⛔ No other door does,
   * so to every other one they are a caller who may not read the request.
   */
  private async refuseUnreadableRequest(
    raw: any,
    requestId: string,
    context: ExecutionContext,
    mayRecallAsEditor?: RecordEditorQuestion,
  ): Promise<void> {
    if (this.actors.isOverrideActor(context, raw?.organization_id ?? null)) return;
    if (await this.requestRowForCaller(requestId, context, true, mayRecallAsEditor)) return;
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
    mayRecallAsEditor?: RecordEditorQuestion,
  ): Promise<ApprovalRequestRow | null> {
    if (!requestId) return null;
    const read = await this.requestRowForCaller(requestId, context, enforceVisibility, mayRecallAsEditor);
    if (!read) return null;
    const { raw, caller, rowAlone } = read;
    let row = rowFromRequest(raw);
    await this.actors.projectWorkingTimeDue([raw], [row]);
    // [#10749] Redact before enrichment — see `redactPayloads`. [#23594] The
    // snapshot and the subject title are narrowed by ONE answer for the reader;
    // [#23618] the lookup targets' titles by the same reader's answers for them.
    const served = await this.display.servedSubjectFields([row], context);
    this.display.redactPayloads([row], served, context);
    await this.display.enrichRows([row], served, context);
    const labels = this.display.readerLabels(context);
    if (labels) localizeRequestLabels(row, labels);
    if (rowAlone) {
      row = requestRowAlone(row);
    } else {
      await this.attachFlowSteps(row, labels, raw);
      await this.attachDecisionProgress(row, labels, raw);
    }
    const openSlates = await this.slatesOpenTo([raw], caller);
    this.attachViewers(
      [row], context, caller, [raw], await supersededReturnedIds(this.engine, [raw]), openSlates,
      await this.namedApproverFacts([raw], context, caller, openSlates, true),
    );
    await attachCanRecallAsEditor([row], [raw], mayRecallAsEditor);
    await attachCanSendBack([row], [raw], (r, node) => this.runs.assertReviseEdge(r, node));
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
   * A group the reader's translations name carries that name as `label`,
   * beside its key `group`.
   * Display-only and best-effort — errors leave the row untouched.
   */
  private async attachDecisionProgress(row: ApprovalRequestRow, labels: ReaderLabels | undefined, raw: any): Promise<void> {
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
        progress.need = quorumNeed(cfg, total);
      } else if (behavior === 'per_group' && snapshot) {
        const needs = groupNeeds(cfg, snapshot);
        const got: Record<string, number> = {};
        for (const a of approved) for (const g of (snapshot[a] ?? [])) got[g] = (got[g] ?? 0) + 1;
        const flow = flowNameOfProcess(row.process_name);
        progress.groups = Object.keys(needs).sort().map(g => {
          const need = needs[g];
          const label = flow && row.current_step ? labels?.groupLabel(flow, row.current_step, g) : undefined;
          return { group: g, ...(label ? { label } : {}), got: Math.min(got[g] ?? 0, need), need, satisfied: (got[g] ?? 0) >= need };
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
          const named = openGroupsOf(cfg, a).filter((g) => !/^#\d+$/.test(g));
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
   *
   * [Maintainer ruling 7722908200, 「D 服务端给出「不能转给谁」」]
   * `reassign_refused_user_id` is the user id the reassign door refuses as
   * this caller's target ({@link reassignRefusedUserIdOf}), read off the
   * stored row (`raws[i]`, the row `rows[i]` was served from, for its step's
   * config snapshot) and the two flags computed here — no further read.
   * `reassign_refused_user_ids` is that id and the people already on the
   * pending slate, whom the door refuses as well
   * ({@link reassignRefusedUserIdsOf}): the one list the Reassign picker
   * leaves out.
   *
   * [#41042] `superseded` is true on a `returned` request the approval went
   * on past, to a later round or a later node — the requests the recall and
   * resubmit doors refuse through {@link assertLatestForRun} — and false on
   * every other row, of any status. The caller reads it beforehand with
   * `supersededReturnedIds` (bounded limit-1 reads, none when there is no
   * `returned` row), the same module that guard reads through; Recall's
   * submitter arm and Resubmit read it, so neither button is offered where the
   * door refuses.
   *
   * [#42272] `can_send_back` is served beside this block by both of its
   * callers, right after it (`attachCanSendBack`, `approval-service/send-back-offer.ts`):
   * `can_act` on a step whose flow the send-back door accepts
   * (`assertReviseEdge`). It reads the flow, so it is not computed here.
   *
   * [#46496] `can_recall_as_editor` is served beside it by the same two callers
   * (`attachCanRecallAsEditor`, `approval-service/record-editor-recall.ts`): it
   * asks the security service about the record, so it is not computed here.
   */
  private attachViewers(
    rows: ApprovalRequestRow[],
    context: ExecutionContext,
    caller: ActingCaller | null,
    raws: readonly any[],
    superseded: ReadonlySet<string>,
    openSlates: readonly string[][],
    facts: readonly NamedApproverFacts[] = [],
  ): void {
    const uid = context?.userId != null ? String(context.userId) : null;
    const person = recordedActor(context);
    rows.forEach((row, i) => {
      const pending = row.pending_approvers ?? [];
      const { namedOnly, standby, rescue } = facts[i] ?? NO_NAMED_APPROVER_FACTS;
      const canOverride = row.status === 'pending' && !namedOnly
        && this.actors.isOverrideActor(context, (row as any).organization_id ?? null, pending);
      const canAct = row.status === 'pending' && !!caller && heldSlot(openSlates[i]!, caller.userId, caller) !== undefined;
      const refusedUserId = reassignRefusedUserIdOf(raws[i], rescue ? { canAct: false, canOverride: true } : { canAct, canOverride });
      // [#46497] Whom the step keeps from approving; a request that does not say who they are is approved by nobody.
      const excluded = row.status === 'pending' && (canAct || canOverride || rescue) ? excludedUserIdsShown(raws[i]) : [];
      (row as any).viewer = {
        can_act: canAct,
        is_submitter: !!uid && row.submitter_id != null && String(row.submitter_id) === uid,
        can_override: canOverride,
        can_override_approve: canOverride && !overrideApprovesOwnRequest(row, person)
          && excluded !== undefined && !(person !== null && excluded.includes(person)),
        reassign_refused_user_id: refusedUserId,
        reassign_refused_user_ids: reassignRefusedUserIdsOf(
          row.status, namedOnly ? decidingSlateOf(raws[i]) : pending, refusedUserId,
          rescue && person !== null ? [...(excluded ?? []), person] : excluded),
        named_approvers_only: namedOnly,
        can_decide_as_standby: standby,
        can_override_reassign: rescue,
        superseded: superseded.has(String(row.id)),
      };
    });
  }

  /**
   * [#47665, #47725] What the caller may do on each stored request by
   * `namedApproversOnly` and `standbyApprovers`, for {@link attachViewers}: the
   * doors' own questions, asked only of the rows that use the options. A
   * question that cannot be read offers nothing; the door says why.
   *
   * `openSlates` is {@link slatesOpenTo} of the same rows. `asksRescue` is false
   * on a list that names no record, the inbox: whether somebody can still decide
   * a request takes several reads each, so such a list does not ask, as it does
   * not for `can_recall_as_editor`. It serves `can_override_reassign` only where
   * the row says it all: somebody on the slate to hand the request on, and no
   * stand-by approver.
   */
  private async namedApproverFacts(
    raws: readonly any[], context: ExecutionContext, caller: ActingCaller | null,
    openSlates: readonly string[][], asksRescue: boolean,
  ): Promise<NamedApproverFacts[]> {
    const waiting = (raw: any): boolean => raw?.status === 'pending';
    const standbyOf = (raw: any): string[] => (waiting(raw) ? standbySlateOf(raw) : []);
    const askedToHandOn = (raw: any): string[] => (waiting(raw) ? handingOnOf(raw) : []);
    const places = raws.some((raw) => standbyOf(raw).length) ? await this.slatesOpenTo(raws, caller, standbyOf) : [];
    return Promise.all(raws.map(async (raw, i): Promise<NamedApproverFacts> => {
      const standby = !!caller && heldSlot(places[i] ?? [], caller.userId, caller) !== undefined
        && heldSlot(openSlates[i]!, caller.userId, caller) === undefined;
      const namedOnly = waiting(raw) && namedApproversOnly(raw);
      const handsOn = !!caller && heldSlot(askedToHandOn(raw), caller.userId, caller) !== undefined;
      const rescue = namedOnly && (handsOn || this.actors.isOverrideActor(context, raw.organization_id ?? null, pendingSlateOf(raw)))
        && (handsOn && !standbyOf(raw).length
          || asksRescue && await this.placesToHandOn(raw).then((slots) => slots !== undefined, () => false));
      return { namedOnly, standby, rescue };
    }));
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
   *
   * [#38837] "The node's authored label" is the body armed NOW, and a run
   * started before a publish relabelled its flow (a package flow's override,
   * an edit) runs on, and its requests store, the body it started on. So
   * unless the run provably ran the armed body ({@link runStepRecord}), a step
   * one of the run's requests stored a label for is named by that stored
   * label, the label the request's own `step_label` serves; a run that did is
   * named as before.
   *
   * [#40337] A step no request of the run reached has no stored label. While
   * the run waits, the engine answers the body it resumes on
   * ({@link stepLineBody}), and both the route and the steps are drawn from
   * that body: its labels and its graph, so the steps ahead are the ones this
   * run will take. A run that is not waiting, or whose body cannot be read, is
   * drawn from the armed body, as before. The witness behind "ended" stays on
   * the armed body.
   */
  private async attachFlowSteps(row: ApprovalRequestRow, labels: ReaderLabels | undefined, raw: any): Promise<void> {
    try {
      const flowName = row.process_name?.startsWith('flow:') ? row.process_name.slice(5) : undefined;
      if (!flowName || typeof this.automation?.getFlow !== 'function') return;
      const armed: any = await this.runs.requestFlow(raw, flowName);
      if (!armed?.nodes?.length) return;
      const run = await this.runStepRecord(row, armed);
      // A run that provably ended on the armed body waits nowhere: there is no other body to ask for.
      const flow: any = run?.ranArmed ? armed : await stepLineBody(this.automation, row.flow_run_id, armed);
      const nodesById = new Map<string, any>(flow.nodes.map((n: any) => [n.id, n]));
      await this.attachFlowRoute(row, flowName, flow, nodesById, labels, raw, run);
      const steps: Array<{ id: string; label: string }> = [];
      const seen = new Set<string>();
      let cur: any = flow.nodes.find((n: any) => n.type === 'start');
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        if (cur.type === 'approval') {
          steps.push({ id: cur.id, label: labels?.stepLabel(flowName, cur.id) ?? runStoredLabel(run, cur.id) ?? (cur.label || cur.id) });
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
   * label its request stored. [#38837] And for a run not known to have run
   * the armed body, by the label its request stored first, as `flow_steps`
   * names it ({@link attachFlowSteps}). Display-only and best-effort.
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
   * "Ended" is asked of the run itself (`ApprovalRuns.runHasEnded`, the dead-run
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
    run: RunStepRecord | undefined,
  ): Promise<void> {
    try {
      if (!row.flow_run_id || !row.flow_node_id || !run) return;
      const { rows, stored } = run;
      const label = (nodeId: string): string =>
        labels?.stepLabel(flowName, nodeId) ?? runStoredLabel(run, nodeId)
          ?? (nodesById.get(nodeId)?.label || stored.get(nodeId) || nodeId);
      const runRoot = parseJson<any>(raw?.node_config_json, undefined)?.__runRoot === true;
      const ended = row.status !== 'pending' && runRoot && !flowHostsChildRuns(flow)
        && await this.runs.runHasEnded(row.flow_run_id, run.ranArmed);
      const route = flowRoute(row, flow, rows, label, ended);
      if (route) (row as any).flow_route = route;
    } catch { /* display-only — never fail the read */ }
  }

  /**
   * [#26668, #38837] What the run of request `row` recorded, read once for
   * both its route and its steps: the run's request rows (read as the system,
   * see {@link attachFlowRoute}), the label each stored for its node, and
   * whether the run provably ran `flow`, the body armed now
   * (`ApprovalRuns.ranArmedBody`; a paused run is never witnessed, so it reads as
   * not known). `undefined` for a request no run opened, or when the rows
   * cannot be read: display-only, so the steps are then named by the armed
   * body, as before, and no route is served.
   */
  private async runStepRecord(row: ApprovalRequestRow, flow: unknown): Promise<RunStepRecord | undefined> {
    if (!row.flow_run_id) return undefined;
    try {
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
      return { rows, stored, ranArmed: await this.runs.ranArmedBody(row.flow_run_id, flow) };
    } catch {
      return undefined;
    }
  }

  async listActions(requestId: string, context: ExecutionContext): Promise<ApprovalActionRow[]> {
    if (!requestId) return [];
    // Tenant gate: ensure the caller can see the parent request before
    // returning its action history. Skipping this would leak history rows
    // across tenants the same way the unscoped list-requests path did.
    // [#46496] ⛔ Not `getRequest`: whoever is served the row alone is served
    // no history.
    const req = await this.loadRequest(requestId, context, true);
    if (!req) return [];
    const rows = await this.engine.find('sys_approval_action', {
      where: { request_id: requestId },
      limit: 500,
      orderBy: [{ field: 'created_at', order: 'asc' }],
      context: SYSTEM_CTX,
    });
    const thread = Array.isArray(rows) ? rows.map(rowFromAction) : [];
    // [ADR-0019 amendment R5, #40399] A `restore` row names its fields
    // narrowed to the reader, as the snapshot. Read by index against the
    // stored rows, so before any row is left out.
    await this.attachRestoreFields(thread, Array.isArray(rows) ? rows : [], req.object_name, context);
    // [#44569] A later step's opening `submit` row is the system moving the
    // approval on, not the submitter acting: it is not served on the timeline
    // (`later-step-opening.ts`). The stored row stays.
    const actions = await withoutLaterStepOpening(this.engine, requestId, thread, this.logger);
    // Timeline display: resolve the PERSON in `actor_id` to a name so the
    // audit trail never shows a raw identifier. The slot the action was taken
    // as travels beside it in `acted_as`, as stored — the "acting as" half of
    // the line (#21411). The reassign hand-off parties (#4365) are slot
    // addresses, not people, and resolve through the same batch only where an
    // address names an account: a user id, or an email an account carries. A
    // `type:value` literal (a position) is skipped and shows as the address.
    const names = await this.display.resolveUserNames(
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
   * data door (`action-locale-middleware.ts`: Setup's Approval History list,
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
    return this.display.localizeActionRows(rows, context);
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
      // Same gate as listActions: visibility of the decision's parent request,
      // and as there not `getRequest`, which also serves the row alone (#46496).
      return !!(await this.loadRequest(requestId, context, true));
    } catch {
      return false;
    }
  }

  /**
   * [#46121] `IFileAccessDelegate` — the record a decision attachment's request
   * is about. Where an organization keeps people who only view a record from
   * downloading its files, that covers the files filed with its decisions: the
   * storage service asks who may edit this record. Read as the system, after
   * {@link authorizeFileRead} admitted the caller. An error propagates, and the
   * storage service refuses the download on it.
   */
  async downloadBasis(actionId: string): Promise<{ records: Array<{ object: string; recordId: string }> }> {
    const requestId = actionId ? await findChildRequestId(this.engine, 'sys_approval_action', actionId) : null;
    if (!requestId) return { records: [] };
    const [request] = await this.engine.find('sys_approval_request', {
      where: { id: requestId },
      fields: ['object_name', 'record_id'],
      limit: 1,
      context: SYSTEM_CTX,
    });
    return {
      records: request?.object_name && request.record_id
        ? [{ object: String(request.object_name), recordId: String(request.record_id) }]
        : [],
    };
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
   * organization. Asked under no active organization, every read is scoped to
   * the organizations the caller is a member of, as on the door.
   *
   * Errors as on the door: a failed participant probe reads as "nothing
   * collected" (logged, never widened), a failed request read propagates.
   */
  private async servesAnyRequest(context: ExecutionContext): Promise<boolean> {
    const { tenantOrg } = this.orgScopeOf(context);
    if (this.actors.isOverrideActor(context, tenantOrg)) return true;
    const who = await this.actors.actingCaller(context);
    // A tokenless/anonymous caller participates in nothing. Fail closed.
    if (!who) return false;
    const scope = this.orgScopeOf(context, who);
    if (scope.empty) return false;
    for (const probe of this.participantProbes(who, scope)) {
      const where = tenantOrg && !probe.orgScoped ? { ...probe.where, organization_id: tenantOrg } : probe.where;
      let hit: unknown;
      try {
        const rows = await this.engine.find(probe.object, {
          where, fields: [probe.key, ...PROBE_SLOT_COLUMNS[probe.object]], limit: 1, context: SYSTEM_CTX,
        });
        const row = Array.isArray(rows) ? rows[0] : undefined;
        hit = row?.[probe.key];
        // [ADR-0117 D6] A slot of a position they hold may not be theirs to
        // take: the door's own answer then says whether any request is.
        const slot = addressOfEntry(String(row?.approver ?? row?.acted_as ?? ''));
        if (hit != null && row.actor_id !== who.userId && heldPositionAt(slot, who) !== undefined
          && await this.holders.companyLevels(row.organization_id)) {
          return ((await this.visibleRequestIds(context, scope, undefined, who))?.size ?? 1) > 0;
        }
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
      const requests = await this.engine.find('sys_approval_request', {
        where: { id: String(hit), ...scope.where }, fields: ['id'], limit: 1, context: SYSTEM_CTX,
      });
      if (Array.isArray(requests) && requests.length > 0) return true;
    }
    return false;
  }
}
