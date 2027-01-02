// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The service's reads of the automation engine around a request's run, the
// leaves of its gateway: which package's body a flow runs (`flowPackageOf`),
// which engine slot and body a request's flow is filed under
// (`requestFlowSlot`, `requestFlow`, `requestFlowKey`), whether the step
// being opened is a node of the armed body (`stepRunsInArmedBody`), the
// `revise` edge send-back needs (`assertReviseEdge`), whether a step has a
// branch for the action asked of it (`missingBranch`), which flows give a
// rejection no path of its own (`noticeRegisteredFlows`,
// `noticeOpeningStep`), the pause a recorded
// continuation was refused on (`expectedPauseNode`), whether a run ended
// having run the armed body (`runHasEnded`, `ranArmedBody`), and how a
// refused resume and a stranded subflow parent are read (the static
// `resumeCodeOf`, `resumeStatusOf`, `resumeRefusalOf`, `recognisedRefusal`,
// `parentStrandReport`), and the resume itself: the one service-authority
// resume (`serviceResume`), its pre-flight (`assertRunResumable`), the report
// of a composition with no engine to advance a run (`missingRunCapability`)
// and the resume of an outcome already written down (`resumeRecordedOutcome`),
// and the runs around a request that ends with no decision: the batch above a
// revise-window item (`batchAboveItem`) and its wake once the item is
// cancelled (`resumeBatchOfRecalledItem`), and the cancel of the run a
// record delete or a recall left with no decision to wait for, with the chain
// above it (`cancelRunsOfVoidedRequest`, `voidedRunChain`).
// `ApprovalService` builds exactly one `ApprovalRuns` and asks it at every one
// of those reads. A module of the service: it imports nothing from
// `../approval-service.ts`, declares no execution context, and reads and
// writes no record: the cancels and resumes it asks the engine for are the
// run gateway's. The engine is the service's late-bound automation slot,
// asked on every read through the getter the host hands in, never kept from
// construction. The one write a stranded resume owes, journalling the
// continuation it was carrying, stays the host's: the module calls it through
// the callback the host hands in.

import { APPROVAL_BRANCH_LABELS, APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { FlowInnerRefusalSchema } from '@objectstack/spec/api';
import { RESUME_AUTHORITY_SERVICE, type DeciderCredential, type ResumeFailureReport } from '@objectstack/spec/contracts';
import { PackageScopedNameRefusedError } from '@objectstack/core';
import { declaredUserMessage, strandedDecisionFailure } from '@objectstack/types';
import type { ApprovalSentenceRender } from '../admin-rescue-note.js';
import { ranArmedBody as runRanArmedBody } from '../run-body-witness.js';
import { APPROVAL_REVISE_CORRELATION_PREFIX } from '../approval-revise-node.js';
import { sendBackNodeOf, sendBackRefused } from './send-back-offer.js';
import type {
  ApprovalResumeSurface,
  ApprovalServiceOptions,
  BatchLookup,
  ResumeRefusal,
  SubflowParentStrandReport,
} from './options.js';
import { delegationMembersOf } from './actors.js';
import {
  type ApprovalDecisionDelegation,
  type DeletionWake,
  deletionWakeForRunOwner,
} from './decision-delegation.js';
import {
  isWithdrawnRequestFlow,
  type WithdrawnRequestFlow,
  withdrawnRequestFlowRefusal,
} from './package-scoped-refusal.js';
import { type StrandedContinuationSignal, TERMINAL_RUN_STATUSES } from './run-liveness.js';
import { bodyHoldsNode } from './between-steps.js';
import { sayingWhoSupplied } from './decision-outputs.js';
import { RejectPathNotice } from './reject-path-notice.js';
import { BranchMissingError, branchesNotNaming, WAITING_REQUEST_FLOW } from './decision-branch.js';
import { VOIDED_RUN_CHAIN_MAX_HOPS } from './limits.js';
import { REQUEST_ID_PREFIX } from './request-transition.js';
import { type PageRunFlows, readPageRunFlows } from './page-run-flows.js';

/** Where a resubmit may resume its run ({@link ApprovalRuns.reviseWindowsOf}). */
export interface ResubmitWindows {
  /** The ids of the nodes that are its revise window. */
  readonly nodes: readonly string[];
  /** The run goes on in a stored flow with no `approval_revise` step, so `nodes` are steps of another type. */
  readonly stored: boolean;
}

const NO_WINDOW: ResubmitWindows = { nodes: [], stored: false };

/** The node types that are no revise window of a stored flow: an approval step, and a step that waits for another run. */
const NEVER_A_STORED_WINDOW: ReadonlySet<unknown> = new Set(['approval', 'subflow', 'map']);

/** The `correlation` of a pause that waits for a request, a revise window or another run. */
const NEVER_AT_A_STORED_WINDOW = new RegExp(`^(${REQUEST_ID_PREFIX}_|${APPROVAL_REVISE_CORRELATION_PREFIX}|subflow:|map:)`);

/** Where a run waits; `paused` is absent where that cannot be told. */
interface RunPause { paused?: boolean; nodeId?: string; correlation?: string }

/** What `ApprovalService` hands its one {@link ApprovalRuns}. */
export interface ApprovalRunsDeps {
  /**
   * The host's automation slot, asked on every read: the host attaches its
   * engine after construction (`attachAutomation`), and may have none, so the
   * module never keeps the engine it saw when it was built.
   */
  readonly automation: () => ApprovalResumeSurface | undefined;
  readonly logger?: ApprovalServiceOptions['logger'];
  /**
   * The host's own journal of a stranded continuation: the one write a
   * stranded resume owes, made by the host under its own system context and
   * asked on every call, never held by the module.
   */
  readonly journalStrandedContinuation: (requestId: string, signal: StrandedContinuationSignal) => Promise<void>;
}

/**
 * How a recall left its runs with nothing to wait for: the step has no `reject`
 * branch ({@link ApprovalRuns.missingBranch}'s answer), or the request was
 * recalled from its revise window, which has no such branch to go down.
 */
export type RecallEndingRuns = BranchMissingError | 'revise-window';

/**
 * The runs of an approval that opens no further request: `newerRequest` is the
 * one a newer approval was decided on. Or, with `flow`, those that go on after
 * an approval that is over: the one a newer approval opened.
 */
export interface RunsStoppedByNewer { newerRequest: string; flow?: boolean }

/** A resume of a recorded outcome that is under way, as the judge of the resume reads it and answers on it. */
export interface RecordedResume {
  /** The run was put back at a step that was decided before. */
  putBack: boolean;
  /** Why the run was ended instead. */
  ended?: string;
}

/**
 * [#43127] Who can recall a request whose run cannot be moved on. Every action
 * but a resubmit is on a `pending` request, which an administrator can recall
 * too; a resubmit is on a `returned` one, which only its submitter can
 * (`ApprovalService.recall`).
 */
function recallWayOut(decision: string | undefined): string {
  return decision === 'resubmit'
    ? 'Only its submitter can recall the request.'
    : 'An administrator can recall the request to release the record.';
}

export class ApprovalRuns {
  private readonly automationSlot: () => ApprovalResumeSurface | undefined;
  private readonly logger?: ApprovalServiceOptions['logger'];
  private readonly journalStrandedContinuation: ApprovalRunsDeps['journalStrandedContinuation'];
  /** Has {@link resumedFlow} said that the attached engine cannot name the body a run goes on in? Said once per service. */
  private saidEngineLacksRunFlow = false;
  /** The flows, by package and name, {@link reviseWindowsOf} has said resume a stored window. */
  private readonly saidStoredWindow = new Set<string>();

  private readonly rejectPath: RejectPathNotice;
  /** The recorded outcomes that are resuming their runs in this process, by run ({@link resumeRecordedOutcome}). */
  readonly recordedResumes = new Map<string, RecordedResume>();

  constructor(deps: ApprovalRunsDeps) {
    this.automationSlot = deps.automation;
    this.logger = deps.logger;
    this.journalStrandedContinuation = deps.journalStrandedContinuation;
    this.rejectPath = new RejectPathNotice(deps.logger);
  }

  /** The automation engine the host's slot holds now; `undefined` while none is attached. */
  private get automation(): ApprovalResumeSurface | undefined {
    return this.automationSlot();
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
  async stepRunsInArmedBody(
    node: unknown,
    flowSlot: { packageId: string | null; key: string } | undefined,
    flowName: string | undefined,
  ): Promise<boolean> {
    if (!node || typeof node !== 'object' || !flowName) return false;
    try {
      return bodyHoldsNode(await this.armedBody(flowSlot, flowName), node);
    } catch {
      return false;
    }
  }

  /** The body armed under the flow's slot, else under its bare name; `null` where the engine names none. */
  private async armedBody(flowSlot: { packageId: string | null } | undefined, flowName: string): Promise<any | null> {
    const automation = this.automation;
    if (flowSlot && typeof automation?.getFlowSlot === 'function') return automation.getFlowSlot(flowSlot.packageId, flowName);
    return typeof automation?.getFlow === 'function' ? automation.getFlow(flowName) : null;
  }

  /**
   * Tell of every registered flow with an approval step that gives a rejection
   * no path of its own ({@link RejectPathNotice}). Asked once the server has
   * started and its flows are registered; a flow registered later is told of
   * when its step opens ({@link noticeOpeningStep}). Never throws.
   */
  async noticeRegisteredFlows(): Promise<void> {
    try {
      for (const name of new Set(await this.automation?.listFlows?.() ?? [])) {
        const slots = this.automation?.getFlowSlots?.(name) ?? [];
        for (const slot of slots.length > 0 ? slots : [undefined]) {
          this.rejectPath.flow(await this.armedBody(slot, name), name, slot?.packageId ?? null);
        }
      }
    } catch (err: any) {
      this.logger?.warn?.('[approvals] the look at the registered flows for approval steps with no reject out-edge did not finish', {
        error: err?.message ?? String(err),
      });
    }
  }

  /** {@link noticeRegisteredFlows} for the one step being opened. Never throws: a notice does not stop an approval. */
  async noticeOpeningStep(flowSlot: { packageId: string | null } | undefined, flowName: string | undefined, nodeId: string): Promise<void> {
    if (!flowName) return;
    try {
      this.rejectPath.flow(await this.armedBody(flowSlot, flowName), flowName, flowSlot?.packageId ?? null, nodeId);
    } catch { /* The flow is told of at the next opening the engine can name its body for. */ }
  }

  /** The step the run `runId` waits at, when a rejection goes on from it along out-edges with no label. Never throws. */
  private async unlabelledRejectStep(runId: string): Promise<{ flow: string; node: string } | undefined> {
    try {
      const parked = await this.automation?.suspensionOf?.(runId);
      const body = parked && await this.automation?.suspendedRunFlow?.(runId);
      return body && branchesNotNaming(body, parked.nodeId, APPROVAL_BRANCH_LABELS.reject, true)?.length === 0
        ? { flow: String(body.name ?? ''), node: parked.nodeId }
        : undefined;
    } catch {
      return undefined;
    }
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
  flowPackageOf(flowKey: string | null | undefined): string | null {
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
   * ⛔ Never a pick between holders. The run is read only where its key can
   * change the answer ({@link lonePackagelessSlot}).
   *
   * [ADR-0150 D8 row R7, #32647] A request stamped with a package belongs to
   * that package's flow and to no other: when the stamped package holds no
   * slot of `name` (it was uninstalled, or stopped shipping the flow), the
   * answer is {@link WithdrawnRequestFlow}, naming the slots that DO hold the
   * name — never the run's key and never the bare name, both of which would
   * read another package's flow (the run's key is the bare name again once a
   * second package holds it alone).
   */
  async requestFlowSlot(
    name: string,
    request: { packageId?: unknown; runId?: unknown; runKey?: string },
    page?: PageRunFlows,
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
      const lone = await this.lonePackagelessSlot(name, slots);
      if (lone) return lone;
      try {
        const parked = page ? page.of(request.runId) : await automation.suspensionOf?.(request.runId);
        key = (parked && 'flowName' in parked ? parked.flowName : undefined) ?? (await automation.getRun?.(request.runId))?.flowName;
      } catch { /* unread: the bare name decides */ }
    }
    const filed = slots.filter((slot) => slot.key === key);
    return filed.length === 1 ? filed[0] : undefined;
  }

  /**
   * [#42344] The one slot of `name` when no run's key can change the answer,
   * so a request that names no package needs no run read (a list read asks
   * per row): the name has one slot, no package holds it, and the bare read of
   * the name serves that slot's own body. The slot is then keyed by the bare
   * name, so whatever the run's key says, {@link requestFlowSlot}'s callers
   * read the same body under the same key, by the slot or by the bare name.
   * `undefined` otherwise, and the run is read: two slots, a package's slot, or
   * a name the bare read refuses or answers differently (the registry holds it
   * under two packages while the engine holds only this slot).
   */
  private async lonePackagelessSlot(
    name: string,
    slots: ReadonlyArray<{ packageId: string | null; key: string }>,
  ): Promise<{ packageId: string | null; key: string } | undefined> {
    const automation = this.automation;
    if (slots.length !== 1 || slots[0].packageId !== null || slots[0].key !== name) return undefined;
    if (typeof automation?.getFlow !== 'function' || typeof automation.getFlowSlot !== 'function') return undefined;
    try {
      const body = automation.getFlowSlot(null, name);
      return body && body === (await automation.getFlow(name)) ? slots[0] : undefined;
    } catch {
      return undefined; // The bare read refuses the name: the run's key decides.
    }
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
  async requestFlow(raw: any, name: string, page?: PageRunFlows): Promise<any | null> {
    const slot = await this.requestFlowSlot(name, { packageId: raw?.process_package, runId: raw?.flow_run_id }, page);
    if (isWithdrawnRequestFlow(slot)) {
      if (slot.holders.length === 0) return null;
      throw new PackageScopedNameRefusedError(withdrawnRequestFlowRefusal(name, slot));
    }
    if (slot && typeof this.automation?.getFlowSlot === 'function') return this.automation.getFlowSlot(slot.packageId, name);
    return this.automation!.getFlow!(name);
  }

  /**
   * The flow body the run of the request `raw` goes on in: while that run
   * waits, the body its resume runs on, as the engine resolves it
   * ({@link ApprovalResumeSurface.suspendedRunFlow}). What a door is about to
   * resume is judged on this body, never on another version of the flow.
   *
   * {@link requestFlow} is asked first, so its refusals of a withdrawn or
   * twice-held name stand; its body answers when nothing waits that the engine
   * could resume (no run on the request, none suspended under its id, or one
   * that can never resume, which {@link assertRunResumable} refuses), and for
   * an engine without the read, which is logged once per service.
   *
   * FAIL-CLOSED: a run whose body cannot be read is refused, `409
   * INVALID_STATE`, before its caller has written anything.
   *
   * [#43126] `page` is a list's one read of its rows' runs
   * ({@link readPageRunFlows}), which has already told what it could not read.
   */
  private async resumedFlow(raw: any, name: string, page?: PageRunFlows): Promise<any | null> {
    const runId = raw?.flow_run_id;
    const paged = page && typeof runId === 'string' && runId !== '' ? page.of(runId) : undefined;
    if (paged?.state === 'unread') throw this.runFlowUnread(raw);
    const named = await this.requestFlow(raw, name, page);
    if (paged) return (paged.state === 'waiting' ? paged.flow : undefined) ?? named;
    if (typeof runId !== 'string' || runId === '' || !this.automation) return named;
    if (typeof this.automation.suspendedRunFlow !== 'function') {
      if (!this.saidEngineLacksRunFlow) {
        this.saidEngineLacksRunFlow = true;
        this.logger?.warn?.(
          '[approvals] the automation engine has no `suspendedRunFlow`, so send-back is judged on the registered flow. ' +
          'Use the same release of @objectstack/service-automation and @objectstack/plugin-approvals.',
        );
      }
      return named;
    }
    try {
      return (await this.automation.suspendedRunFlow(runId)) ?? named;
    } catch (err: any) {
      this.logger?.warn?.('[approvals] the flow a waiting run resumes on could not be read, so send-back and resubmit are not open for its request', {
        request: raw?.id, run: runId, error: err?.message ?? String(err),
      });
      throw this.runFlowUnread(raw);
    }
  }

  /** [#43126] One read of the runs behind a page of requests, for each row's {@link assertReviseEdge}. */
  readPage(raws: readonly any[]): Promise<PageRunFlows | undefined> {
    return readPageRunFlows(this.automation, raws, this.logger);
  }

  /** The refusal of an action that needs the flow a waiting run goes on in while it cannot be read, before any write. */
  private runFlowUnread(raw: any): Error {
    return new Error(
      `INVALID_STATE: the flow that run '${raw?.flow_run_id}' behind request ${raw?.id} resumes on could not be read. ` +
      'Nothing was recorded. Try again once the run store and the flow history can be read.',
    );
  }

  /**
   * [#31696] The key the request `raw`'s flow is filed under ({@link requestFlowSlot}), else its name; `null` for none.
   * [#32647] `null` too for a request whose stamped package holds no slot of
   * the name ({@link WithdrawnRequestFlow}): its flow is gone, and the key
   * another package's slot is filed under is not its key.
   */
  async requestFlowKey(raw: any): Promise<string | null> {
    const name = typeof raw?.process_name === 'string' && raw.process_name.startsWith('flow:') ? raw.process_name.slice('flow:'.length) : '';
    if (!name) return null;
    const slot = await this.requestFlowSlot(name, { packageId: raw.process_package, runId: raw.flow_run_id });
    if (isWithdrawnRequestFlow(slot)) return null;
    return slot?.key ?? name;
  }

  /** The engine failure code behind a {@link serviceResume} rejection, if any. */
  static resumeCodeOf(err: unknown): string | undefined {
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
   * (`service-automation` `run-resume.ts`, the resume catch arm), so a door that
   * reads only the code sees an unnamed failure and cannot tell a repairable
   * strand from a dead run — which is how the platform's own repairability
   * signal had a producer and zero consumers until this call site.
   */
  static resumeStatusOf(err: unknown): string | undefined {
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
  static resumeRefusalOf(err: unknown): ResumeRefusal {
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
  static recognisedRefusal(source: { innerRefusal?: unknown; userMessage?: unknown }): ResumeRefusal {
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
  static parentStrandReport(strand: SubflowParentStrandReport): ResumeFailureReport {
    return {
      code: 'RESUME_FAILED',
      runId: strand.runId,
      status: 'stranded',
      repairable: strand.repairable,
      ...ApprovalRuns.recognisedRefusal(strand),
    };
  }

  /**
   * ADR-0044 guard: the approval node must declare a `revise` out-edge before
   * send-back is allowed, in the flow body the request's run goes on in
   * ({@link resumedFlow}): that is the branch the send-back moves it down.
   *
   * Since #3823 it also checks WHAT that edge targets: the revise window must
   * be an `approval_revise` node, the pause this service owns. ADR-0044 D3
   * pointed the edge at an ordinary `wait`, which is `resumeAuthority: 'any'`,
   * so a raw engine resume walked the resubmit back-edge with no submitter
   * check, no `resubmit` audit row, and — with a pending request colliding on
   * the record — destroyed the run by consuming the suspension before the
   * re-entry failed. Refused HERE, before any mutation, for the same reason the
   * missing-edge check is: a run must never be parked in a revise window that
   * something other than `ApprovalService.resubmit` can advance.
   *
   * Also refused at authoring time — `flow-approval-revise-target-not-service-owned`
   * in `@objectstack/lint` gates `os build` / `os validate` / `os lint` and the
   * runtime metadata publish path — so a flow reaching this check at all is one
   * published before that gate existed.
   *
   * [#42272] Both flow refusals carry the approver's sentence as `userMessage`
   * (in the reader's language with `render`; `send-back-offer.ts`), beside the
   * English `message`, unchanged. The served `viewer.can_send_back` asks this
   * same check, so Send back is hidden wherever it refuses. A list hands in
   * `page`, its one read of the runs behind its rows ({@link readPage}).
   */
  async assertReviseEdge(raw: any, nodeId: string | null, render?: ApprovalSentenceRender, page?: PageRunFlows): Promise<void> {
    const processName = String(raw.process_name ?? '');
    const flowName = processName.startsWith('flow:') ? processName.slice('flow:'.length) : undefined;
    if (!flowName || !nodeId || typeof this.automation?.getFlow !== 'function') {
      throw new Error('VALIDATION_FAILED: send-back requires the owning flow definition (automation engine unavailable)');
    }
    const flow: any = await this.resumedFlow(raw, flowName, page);
    const reviseEdges = Array.isArray(flow?.edges)
      ? flow.edges.filter((e: any) => e?.source === nodeId && e?.label === APPROVAL_BRANCH_LABELS.revise)
      : [];
    if (reviseEdges.length === 0) {
      throw sendBackRefused(
        `VALIDATION_FAILED: approval node '${nodeId}' has no '${APPROVAL_BRANCH_LABELS.revise}' out-edge — ` +
        `the flow does not support send-back for revision. ${WAITING_REQUEST_FLOW}`,
        render,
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
      throw sendBackRefused(
        `VALIDATION_FAILED: approval node '${nodeId}' has a '${APPROVAL_BRANCH_LABELS.revise}' out-edge into ` +
        `node '${target || '(unknown)'}'` +
        (targetType === undefined ? ' which the flow does not declare' : ` of type '${targetType || '(untyped)'}'`) +
        `, but the revise window must be an '${APPROVAL_REVISE_NODE_TYPE}' node — that pause continues only ` +
        'through this service (submitter-only, audited, and refusing a colliding pending request), and any ' +
        `other node type there is resumable by anyone with the run id (amended ADR-0044). Fix the flow: ` +
        `set node '${target || '<revise target>'}' to type '${APPROVAL_REVISE_NODE_TYPE}'. ${WAITING_REQUEST_FLOW}`,
        render,
      );
    }
  }

  /**
   * Rule: a decision is taken only when the approval step has a branch for it
   * (`decision-branch.ts`). The refusal for `branch` when the step of the
   * request `raw` has no such branch in the flow body its run goes on in, else
   * `undefined`. Every door asks before its first write and throws the answer;
   * a recall ends the run on it instead.
   *
   * Judged on the body the engine resumes the run on
   * ({@link ApprovalResumeSurface.suspendedRunFlow}) and on no other version of
   * the flow. The step is the request's own approval node; for a `resubmit`,
   * the revise window the run is parked at.
   *
   * A recall asks with `recall`: it is the submitter's withdrawal and no
   * verdict, so it goes on only down an out-edge labelled `reject`, and an
   * out-edge with no label is not one ({@link branchesNotNaming}).
   *
   * Not judged, so the action goes on: a request with no run waiting that the
   * engine could resume (the read answers `undefined`), and an engine without
   * the read. A recall is recorded there too, or its record would stay locked.
   *
   * A read that THROWS is logged, and the action goes on: as in
   * {@link assertRunResumable}, an outage does not hold every decision, and the
   * resume then judges the branch. A recall is refused instead, `409
   * INVALID_STATE` as send-back is: whether its run goes on or is cancelled
   * hangs on that read.
   */
  async missingBranch(raw: any, branch: string, render?: ApprovalSentenceRender, recall = false): Promise<BranchMissingError | undefined> {
    const runId = raw?.flow_run_id;
    if (typeof runId !== 'string' || runId === '' || typeof this.automation?.suspendedRunFlow !== 'function') return undefined;
    try {
      const nodeId = branch === APPROVAL_BRANCH_LABELS.resubmit
        ? (await this.automation.suspensionOf?.(runId))?.nodeId
        : sendBackNodeOf(raw);
      if (!nodeId) return undefined;
      const branches = branchesNotNaming(await this.automation.suspendedRunFlow(runId), nodeId, branch, recall);
      return branches && new BranchMissingError(nodeId, branch, branches, render);
    } catch (err: any) {
      this.logger?.warn?.(recall
        ? '[approvals] could not read the flow a waiting run goes on in — the recall is refused, and can be sent again'
        : '[approvals] could not read the flow a waiting run goes on in — proceeding, and the resume judges the branch', {
        request: raw?.id, run: runId, branch, error: err?.message ?? String(err),
      });
      if (recall) throw this.runFlowUnread(raw);
      return undefined;
    }
  }

  /** The nodes of `flow` the `revise` out-edges of the approval node `nodeId` lead to, that `isWindow` takes by their type. */
  private static reviseTargetsIn(flow: any, nodeId: string, isWindow: (type: unknown) => boolean): string[] {
    const typeOf = new Map<string, unknown>(
      (Array.isArray(flow?.nodes) ? flow.nodes : []).map((n: any) => [n?.id, n?.type]),
    );
    return Array.from(new Set<string>(
      (Array.isArray(flow?.edges) ? flow.edges : [])
        .filter((e: any) => e?.source === nodeId && e?.label === APPROVAL_BRANCH_LABELS.revise)
        .map((e: any) => e.target)
        .filter((t: unknown) => typeof t === 'string' && typeOf.has(t) && isWindow(typeOf.get(t))),
    ));
  }

  /** The revise windows `flow` has for the approval node `nodeId`: the `approval_revise` nodes its `revise` out-edges lead to. */
  private static reviseWindowsIn(flow: any, nodeId: string): string[] {
    return ApprovalRuns.reviseTargetsIn(flow, nodeId, (type) => type === APPROVAL_REVISE_NODE_TYPE);
  }

  /**
   * The revise windows a resubmit of `raw` may resume, in the flow body its
   * run goes on in.
   *
   * A stored flow with no `approval_revise` step at all is resumed as before
   * (`stored`): its window is the step its `revise` edge leads to, and no
   * approval step and no step that waits for another run is one. Said once per
   * flow.
   *
   * FAIL-CLOSED: a body that cannot be read, or is not there, says nothing about
   * its windows, so the resubmit is refused, `409 INVALID_STATE`, before anything is written.
   * An engine without the read names no window: the resubmit is refused at
   * every pause that engine can tell of.
   */
  async reviseWindowsOf(raw: any): Promise<ResubmitWindows> {
    const nodeId = sendBackNodeOf(raw);
    const runId = raw?.flow_run_id;
    if (!nodeId || !runId || typeof this.automation?.suspendedRunFlow !== 'function') return NO_WINDOW;
    let flow: any;
    try {
      flow = await this.automation.suspendedRunFlow(String(runId));
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not read the revise window of a waiting run — the resubmit is refused, and can be sent again', {
        request: raw?.id, run: runId, error: err?.message ?? String(err),
      });
      throw this.runFlowUnread(raw);
    }
    if (!Array.isArray(flow?.nodes)) {
      throw new Error(
        `INVALID_STATE: there is no flow that run '${runId}' behind request ${raw.id} could resume on. Nothing was recorded. ` +
        'Read the request again: while it is still returned, sending it again does not help, and a recall ends it.',
      );
    }
    if (flow.nodes.some((n: any) => n?.type === APPROVAL_REVISE_NODE_TYPE)) {
      return { nodes: ApprovalRuns.reviseWindowsIn(flow, nodeId), stored: false };
    }
    const name = String(flow.name ?? raw.process_name);
    const packageId = raw.process_package || null;
    const key = JSON.stringify([packageId, name]);
    if (!this.saidStoredWindow.has(key)) {
      this.saidStoredWindow.add(key);
      this.logger?.warn?.(
        `[approvals] flow '${name}' has no '${APPROVAL_REVISE_NODE_TYPE}' step, so a resubmit resumes the step its 'revise' edge leads to. ` +
        `Resubmit or recall the requests already returned there, then make that step an '${APPROVAL_REVISE_NODE_TYPE}' node: ` +
        'send-back is refused without one, and for a request still returned at the step you replaced a recall may be the only way to end it.',
        { request: raw.id, run: runId, package: packageId },
      );
    }
    return { nodes: ApprovalRuns.reviseTargetsIn(flow, nodeId, (type) => !NEVER_A_STORED_WINDOW.has(type)), stored: true };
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
   * definition the same way {@link ApprovalRuns.assertReviseEdge} derives it
   * — a `revise` out-edge of this request's node into a node the flow declares
   * as `{@link APPROVAL_REVISE_NODE_TYPE}`, which is the pause only this service
   * can continue. No engine, no flow, no such edge, or more than one candidate
   * ⇒ refuse. Both read the flow through {@link resumedFlow}.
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
   * `ApprovalService.resolveRecordedContinuation` — see
   * `CONTINUATIONS_A_STATUS_CAN_ISSUE` — which runs BEFORE this method
   * and never hands it a signal the row's status cannot have issued.
   */
  async expectedPauseNode(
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
    const flow: any = await this.resumedFlow(raw, flowName);
    const windows = ApprovalRuns.reviseWindowsIn(flow, ownNode);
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
   * [#35863] Whether the flow run `runId` has stopped for good, having run
   * the body armed now: its status is one of {@link TERMINAL_RUN_STATUSES}
   * and `ranArmed`, the run's durable body checksum equals the armed body's
   * (`ranArmedBody`, `./run-body-witness.ts`, read by `ApprovalService.runStepRecord`).
   * `false` when there is no `getRun`, no such run, or a read throws:
   * display-only, so an unreadable run is only ever "not known to have
   * ended", never a failed read.
   */
  async runHasEnded(runId: string, ranArmed: boolean): Promise<boolean> {
    if (!ranArmed || typeof this.automation?.getRun !== 'function') return false;
    try {
      const run = await this.automation.getRun(runId);
      const status = run?.status;
      return !!status && TERMINAL_RUN_STATUSES.has(status);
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
  ranArmedBody(runId: string, flow: unknown): Promise<boolean> {
    return runRanArmedBody(this.automation, runId, flow);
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
   * stranded forever (#4420). The thrown error carries `ApprovalRuns.resumeCodeOf`'s
   * `resumeCode` so callers can tell a benign duplicate from a dead run.
   *
   * [#15556; the #16472 family ruling] On the SUCCESS path this also asks
   * {@link ApprovalResumeSurface.takeSubflowParentStrand} whether resuming
   * `runId` bubbled into a parent that then stranded — a fact the engine's
   * own `resume()` answer never carries (its `AutomationResult` is unchanged
   * by this card, on purpose: that value can also reach a raw REST resume
   * caller verbatim, and this is not a wire member). `undefined` on every
   * other outcome, exactly like the surface member itself.
   *
   * Every caller names the pause its signal answers (`correlation`), so the
   * engine takes that one and no other the run has moved to since.
   *
   * A rejection that went on along an out-edge with no label is told at `warn`
   * ({@link RejectPathNotice.rejection}): every door that rejects, the SLA
   * sweep included, resumes here. Read before the resume, which consumes the
   * suspension. A recall says `labelled`: it resumes only down an out-edge
   * that carries the label ({@link missingBranch} with `recall`), so there is
   * no such rejection to tell of, and nothing is read for it.
   */
  async serviceResume(
    runId: string,
    signal: { output?: Record<string, unknown>; branchLabel?: string; correlation?: string; locale?: string; resumedBy?: string; impersonatedBy?: string; deciderCredential?: DeciderCredential; chainEndedBy?: DeciderCredential } & Partial<ApprovalDecisionDelegation>,
    branch?: 'labelled',
  ): Promise<SubflowParentStrandReport | undefined> {
    const unlabelled = signal.branchLabel === APPROVAL_BRANCH_LABELS.reject && branch !== 'labelled' ? await this.unlabelledRejectStep(runId) : undefined;
    const result = await this.automation!.resume!(runId, { ...sayingWhoSupplied(signal), [RESUME_AUTHORITY_SERVICE]: true });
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
      // `ApprovalRuns.recognisedRefusal`: two channels read this value — the thrown
      // envelope (whose recogniser in `@objectstack/types` reads it again)
      // and the success channel's own strand reports (`recall`,
      // `resumeBatchOfRecalledItem`), which have no recogniser after this line.
      const refusal = ApprovalRuns.recognisedRefusal(reported);
      if (refusal.innerRefusal !== undefined || refusal.userMessage !== undefined) err.resumeRefusal = refusal;
      throw err;
    }
    if (unlabelled) this.rejectPath.rejection(String(signal.output?.requestId ?? ''), runId, unlabelled);
    return this.automation?.takeSubflowParentStrand?.(runId);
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
  async assertRunResumable(runId: string | null | undefined, requestId: string, decision?: string): Promise<void> {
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
        `Nothing was recorded. ${recallWayOut(decision)}`,
      );
    }
    if (lostCause !== undefined) {
      throw new Error(
        `RESUME_TARGET_LOST: the flow run '${runId}' behind request ${requestId} can never be resumed: ` +
        `${lostCause}. ` +
        `Nothing was recorded. ${recallWayOut(decision)}`,
      );
    }
  }

  /**
   * The pause the run is at: whether it is `paused`, the pause's node and its
   * `correlation`. `paused` is absent where it cannot be told: the read failed
   * (`error`), or the engine has no such read.
   */
  private async pauseOf(runId: string): Promise<RunPause & { error?: string }> {
    if (typeof this.automation?.suspensionOf !== 'function') return {};
    try {
      const at = await this.automation.suspensionOf(runId);
      return { paused: at !== undefined && at !== null, nodeId: at?.nodeId, correlation: at?.correlation };
    } catch (err: any) {
      return { error: err?.message ?? String(err) };
    }
  }

  /**
   * [#42744] A request acts only on a run that waits on it. What the run waits
   * on, by the `correlation` of its pause, when that is not `requestId`, else
   * `undefined`, also where it cannot be told. A resubmit waits at one of the
   * revise `windows` of its request's step, and at no other pause: at the
   * window's own `correlation`, or in a stored flow at the window's node, never
   * at a pause that waits for a request, a revise window or another run.
   */
  private static otherThan(at: RunPause, requestId: string, decision?: string, windows: ResubmitWindows = NO_WINDOW): string | undefined {
    const { correlation } = at;
    if (decision === 'resubmit') {
      if (!at.paused) return undefined;
      const waitsHere = windows.stored
        ? windows.nodes.some((w) => at.nodeId === w) && !NEVER_AT_A_STORED_WINDOW.test(correlation ?? '')
        : windows.nodes.some((w) => correlation === `${APPROVAL_REVISE_CORRELATION_PREFIX}${w}`);
      return waitsHere ? undefined : correlation || 'a pause that names nothing';
    }
    return !correlation || correlation === requestId ? undefined : correlation;
  }

  private warnPauseUnread(runId: string, requestId: string, error: string): void {
    this.logger?.warn?.('[approvals] could not read which request the flow run waits on — proceeding', {
      request: requestId, run: runId, error,
    });
  }

  /**
   * [#42744] A request acts only on a run that waits on it: refuses with 409
   * `INVALID_STATE`, before anything is written.
   */
  async assertRunWaitsOn(
    runId: string | null | undefined, requestId: string, decision?: string, windows?: ResubmitWindows,
  ): Promise<void> {
    if (!runId) return;
    const at = await this.pauseOf(runId);
    if (at.error !== undefined) this.warnPauseUnread(runId, requestId, at.error);
    const other = ApprovalRuns.otherThan(at, requestId, decision, windows);
    if (other === undefined) return;
    throw new Error(
      `INVALID_STATE: the flow run '${runId}' does not wait on this request (${requestId}). `
      + `Nothing was recorded. ${recallWayOut(decision)}`,
    );
  }

  /**
   * [#42744] A request acts only on a run that waits on it: asked where the
   * outcome is already recorded, so it answers why the run is not resumed, and
   * tells it at `error`.
   */
  async waitsElsewhere(runId: string, requestId: string, what: string, decision?: string): Promise<string | undefined> {
    return (await this.pauseAnswered(runId, requestId, what, decision)).elsewhere;
  }

  /**
   * {@link waitsElsewhere}, and the pause the resume of the recorded outcome
   * answers (`ResumeSignal.correlation`), so the engine takes no other: the
   * request's own, or for a resubmit the revise window the run was read at,
   * which names no request.
   *
   * A resubmit whose window cannot be read is not resumed: the request stays
   * `returned`, so it can be sent again. One that finds the run at no pause
   * names the request, which no window carries. A stored flow's window with no
   * `correlation` is named by the empty one, which only such a pause answers
   * to. It names nothing only on an engine that cannot be asked.
   */
  private async pauseAnswered(
    runId: string, requestId: string, what: string, decision?: string, windows?: ResubmitWindows,
  ): Promise<{ elsewhere?: string; correlation?: string }> {
    const at = await this.pauseOf(runId);
    if (at.error !== undefined && decision === 'resubmit') {
      this.logger?.error?.('[approvals] could not read which pause the flow run is at — it was not resumed', undefined, {
        request: requestId, run: runId, outcome: what, error: at.error,
      });
      return {
        elsewhere: `resume of run '${runId}' failed [STORE_UNAVAILABLE]: ${what} was recorded on request ${requestId}, but `
          + `the pause of the run could not be read, so it was not resumed; send it again once the store is available: ${at.error}`,
      };
    }
    if (at.error !== undefined) this.warnPauseUnread(runId, requestId, at.error);
    const other = ApprovalRuns.otherThan(at, requestId, decision, windows);
    if (other === undefined) {
      const named = decision !== 'resubmit' || at.paused === false ? requestId : at.paused ? at.correlation ?? '' : undefined;
      return named === undefined ? {} : { correlation: named };
    }
    this.logger?.error?.('[approvals] the flow run does not wait on this request — it was not resumed', undefined, {
      request: requestId, run: runId, outcome: what, waitsOn: other,
    });
    return {
      elsewhere: `resume of run '${runId}' failed [RESUME_FAILED]: ${what} was recorded on request ${requestId}, but the `
        + `run does not wait on this request, so it was not resumed`,
    };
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
  missingRunCapability(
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
   * suspension and then failed downstream (`SubflowBubbleModule.bubbleToParent`,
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
   * @param windows - for a resubmit, the revise windows it may resume
   *   ({@link reviseWindowsOf}).
   * @param putBack - the run was put back at the step the outcome was recorded
   *   on, so a newer approval may have opened on the record since. A run that
   *   was ended for that (`flow-after-approval.ts`) is no failure: it is
   *   answered as not resumed, with the reason.
   */
  async resumeRecordedOutcome(
    runId: string,
    requestId: string,
    what: string,
    signal: { output?: Record<string, unknown>; branchLabel?: string; locale?: string; resumedBy?: string; impersonatedBy?: string; deciderCredential?: DeciderCredential; chainEndedBy?: DeciderCredential } & Partial<ApprovalDecisionDelegation>,
    decision: string,
    windows?: ResubmitWindows,
    putBack = false,
  ): Promise<{ resumed: boolean; resumeError?: string; resumeFailure?: ResumeFailureReport }> {
    const missing = this.missingRunCapability(runId, requestId, what, 'resume');
    if (missing) return { resumed: false, resumeError: missing };
    const { elsewhere, correlation } = await this.pauseAnswered(runId, requestId, what, decision, windows);
    if (elsewhere) {
      // No suspension was consumed, so there is none to put back.
      throw strandedDecisionFailure(`RESUME_FAILED: ${elsewhere}`, { finalized: true, decision, runId, repairable: false });
    }
    const resuming: RecordedResume = { putBack };
    this.recordedResumes.set(runId, resuming);
    try {
      const bubbleStrand = await this.serviceResume(runId, { ...signal, ...(correlation !== undefined ? { correlation } : {}) });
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
          resumeFailure: ApprovalRuns.parentStrandReport(bubbleStrand),
        };
      }
      return { resumed: true };
    } catch (err: any) {
      if (resuming.ended !== undefined) return { resumed: false, resumeError: `${what} was recorded on request ${requestId}, but ${resuming.ended}` };
      const reason = err?.message ?? String(err);
      if (ApprovalRuns.resumeCodeOf(err) === 'RESUME_IN_PROGRESS') {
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
      const status = ApprovalRuns.resumeStatusOf(err);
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
          // [ADR-0090 D10] The decider's delegation, so a replay bounds the segment as the decision did.
          ...(signal.resumedBy && signal.onBehalfOf ? delegationMembersOf(signal) : {}),
          // [ADR-0165 D6] The decider's credential, so a replay ends the agent chain as the decision did.
          ...(signal.resumedBy && signal.deciderCredential ? { deciderCredential: signal.deciderCredential } : {}),
          // [ADR-0165 D6] A send-back's credential, so a replay ends the agent chain as the send-back did.
          ...(!signal.resumedBy && signal.chainEndedBy ? { chainEndedBy: signal.chainEndedBy } : {}),
        });
      }
      // [#34579] The refusal the continuation met rides the same envelope —
      // the status code still does not move (#13807 B), but an approver whose
      // decision stranded on a record hook's refusal is told WHICH refusal.
      // The recogniser drops anything not in the declared shape.
      throw strandedDecisionFailure(
        `RESUME_FAILED: ${what} was recorded on request ${requestId}, but its flow run '${runId}' ` +
        `could not be resumed and is now stranded: ${reason}`,
        { finalized: true, decision, runId, repairable, ...ApprovalRuns.resumeRefusalOf(err) },
      );
    } finally {
      if (this.recordedResumes.get(runId) === resuming) this.recordedResumes.delete(runId);
    }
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
  async batchAboveItem(itemRunId: string): Promise<BatchLookup> {
    if (typeof this.automation?.suspendedMapParentOf !== 'function') return {};
    try {
      return { parent: await this.automation.suspendedMapParentOf(itemRunId) };
    } catch (err) {
      return { lookupFailure: err };
    }
  }

  /**
   * Whether the batch whose wake the engine refused no longer waits for the
   * item: it is paused elsewhere, or it has ended. The wake then has nothing
   * left to do and nothing is told. `false` while it still waits for the item,
   * while it has no pause and no end (another resume holds it, or its pause was
   * lost), where that cannot be read, for a wake that ran and failed, and for a
   * batch that ended as failed because it can never be resumed.
   */
  private async batchWentOn(batchRunId: string, itemRunId: string, refusal: unknown): Promise<boolean> {
    const code = ApprovalRuns.resumeCodeOf(refusal);
    if (code !== 'RESUME_IN_PROGRESS' && code !== 'RESUME_CHILD_PENDING' && code !== 'RUN_NOT_FOUND') return false;
    if (typeof this.automation?.suspensionOf !== 'function' || typeof this.automation.getRun !== 'function') return false;
    try {
      const at = await this.automation.suspensionOf(batchRunId);
      if (at) return at.correlation !== `map:${itemRunId}`;
      const status = (await this.automation.getRun(batchRunId, { strict: true }))?.status;
      return status === 'completed' || status === 'refused' || status === 'cancelled'
        || (status === 'failed' && code !== 'RUN_NOT_FOUND');
    } catch {
      return false;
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
   * this door's own resume is, except one refused because the batch no longer
   * waits for the item ({@link batchWentOn}).
   *
   * Only a run parked at the built-in `map` node on that item is woken: the
   * engine records the marker for no other node, and re-running any other
   * node would advance it past the item with nothing recorded. Whatever is
   * missing to prove that — no `suspendedMapParentOf`, no `getFlow`, no
   * such parent — leaves things exactly as they were before, which for a
   * recall with no batch above it is the whole answer. The parent is the one
   * {@link batchAboveItem} read before the cancel.
   *
   * [#37763] The record-delete void (`ApprovalService.cancelForDeletedRecord`) cancels
   * a batch item's run for the same want of a decision, and wakes its batch
   * through this same call; `cause` only names, in what this tells, which of
   * the two cancelled the item.
   *
   * [ADR-0090 D10] A recall or a record delete an OAuth-delegated agent
   * asked for wakes the batch bounded as that delegation: `delegated` is the
   * act's own continuation members (`continuationDelegationOf`,
   * `deletionDelegationOf`), `{}` for one made in person or by the
   * system. A delete whose delegation cannot be bound (`unbindable`) leaves
   * the batch parked, told at `warn`: a batch a delegated act wakes is woken
   * only bounded as that delegation.
   */
  async resumeBatchOfRecalledItem(
    itemRunId: string,
    requestId: string,
    batch: BatchLookup,
    cause: 'recall' | 'record-delete' | 'stop' = 'recall',
    delegated: DeletionWake = {},
  ): Promise<{ resumeError?: string; resumeFailure?: ResumeFailureReport }> {
    const recorded = cause === 'recall'
      ? `the recall was recorded on request ${requestId}`
      : cause === 'stop'
        ? `the approval of request ${requestId} did not go on because of a newer approval on its record`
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
      if ('unbindable' in delegated) {
        this.logger?.warn?.(
          '[approvals] the batch above a voided item was not resumed: the act that voided it came through an '
          + 'agent whose delegation names no person, so its next steps cannot be bounded — the batch stays parked',
          { request: requestId, run: itemRunId, batchRun: batchRunId },
        );
        return {};
      }
      const bubbleStrand = await this.serviceResume(batchRunId, { ...delegated, correlation: `map:${itemRunId}` });
      if (!bubbleStrand) return {};
      // The batch advanced; a run above it (a subflow parent) did not.
      return {
        resumeError:
          `RESUME_FAILED: ${recorded} and cancelled its run '${itemRunId}', ` +
          `and the batch run '${batchRunId}' above it resumed, but the subflow parent above that — run ` +
          `'${bubbleStrand.runId}' — consumed its suspension and is now stranded: ${bubbleStrand.error}`,
        resumeFailure: ApprovalRuns.parentStrandReport(bubbleStrand),
      };
    } catch (err: any) {
      if (batchRunId && await this.batchWentOn(batchRunId, itemRunId, err)) return {};
      const message = err?.message ?? String(err);
      this.logger?.error?.(
        cause === 'recall'
          ? '[approvals] resuming the batch after a revise-window recall of its item failed — the batch may stay parked'
          : cause === 'stop' ? '[approvals] resuming the batch after the approval of its item was stopped failed: the batch may stay parked'
          : '[approvals] resuming the batch after its item\'s record was deleted failed — the batch may stay parked',
        { request: requestId, run: itemRunId, batchRun: batchRunId, error: message },
      );
      const at = batchRunId ? `resuming the batch run '${batchRunId}' above it` : 'looking up the batch run above it';
      return {
        resumeError: `${recorded} and cancelled its run '${itemRunId}', but ${at} failed: ${message}`,
        // Only the engine's own stranded exit is told in fields, as in `recall`.
        ...(batchRunId && ApprovalRuns.resumeStatusOf(err) === 'stranded'
          ? {
            resumeFailure: {
              code: 'RESUME_FAILED' as const, runId: batchRunId, status: 'stranded' as const, repairable: true,
              ...ApprovalRuns.resumeRefusalOf(err),
            },
          }
          : {}),
      };
    }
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
   *
   * ## A recall with no branch to go on
   *
   * A recall (`recalled`, {@link RecallEndingRuns}) of a pending request whose
   * step has no `reject` branch, or of a request in its revise window, leaves
   * the same runs with nothing to wait for, so it ends them here too and goes
   * on along no other branch. Every run it cancels carries that recall as the
   * reason in its run log. It also reads how the batch it woke went on
   * (`resumeError`, `resumeFailure`), which a record delete has nobody to tell.
   *
   * ## An approval that opens no further request
   *
   * One that a newer approval stopped ({@link RunsStoppedByNewer}), and the flow
   * after one, ends its runs here as such a recall does. Its chain goes through
   * a `map` whose items are not records, as {@link voidedRunChain}'s
   * `throughMap` says: the next item would be a step of the same approval.
   */
  async cancelRunsOfVoidedRequest(
    requestId: string,
    runId: string,
    recordRunId: string | undefined,
    wake: DeletionWake = {},
    recalled?: RecallEndingRuns | RunsStoppedByNewer,
  ): Promise<{ cancelled: string[]; left: string[]; resumeError?: string; resumeFailure?: ResumeFailureReport }> {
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
    const stopped = typeof recalled === 'object' && 'newerRequest' in recalled ? recalled : undefined;
    const chain = await this.voidedRunChain(
      requestId, runId, recordRunId, stopped ? 'whose approval was stopped' : recalled && 'whose approval was recalled',
      stopped && { throughMap: true },
    );
    // Read the batch above the top while its suspension still carries the
    // linkage: `cancelRun` removes it (#28230).
    const batch = await this.batchAboveItem(chain[0]);
    // Rule: an agent never moves another person's run — read with the batch, before the cancel.
    const wakeAs = await deletionWakeForRunOwner(wake, this.automation, chain[0]);
    const reason = !recalled
      ? `approval request ${requestId} was cancelled because the record it is about was deleted`
      : recalled === 'revise-window'
        ? `approval request ${requestId} recalled during revision`
        : 'newerRequest' in recalled
          ? `${recalled.flow ? 'the flow after ' : ''}the approval of request ${requestId} did not go on: a newer approval was ${recalled.flow ? 'opened' : 'decided'} on the record (request '${recalled.newerRequest}')`
          : `approval request ${requestId} was recalled, and its step '${recalled.nodeId}' has no '${recalled.branch}' out-edge for the recall to go on`;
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
        this.logger?.error?.(stopped
          ? '[approvals] cancelRun after a newer approval stopped this one failed: the run may stay parked'
          : recalled
          ? '[approvals] cancelRun after a recall failed — the run may stay parked'
          : '[approvals] cancelRun after a record delete voided its approval failed — the run may stay parked', {
          request: requestId, run: id, notCancelled: left, error: err?.message ?? String(err),
        });
        return { cancelled, left };
      }
    }
    // A record delete does not read the wake's answer: a failed wake is logged
    // there, and a strand above the batch by the engine. Nothing THIS door
    // cancels stays parked.
    const woken = topCancelled ? await this.resumeBatchOfRecalledItem(chain[0], requestId, batch, stopped ? 'stop' : recalled ? 'recall' : 'record-delete', wakeAs) : {};
    return { cancelled, left: [], ...woken };
  }

  /**
   * [#37763] The runs {@link cancelRunsOfVoidedRequest} cancels, top first and
   * ending with `runId`: the walk down from `recordRunId` described there, cut
   * below its lowest `map:` link. `[runId]` alone when there is nothing to
   * walk (no record run, silently), or when the walk cannot be completed
   * (told at `warn`).
   *
   * `throughMap` is `ApprovalService.cancelStoppedRun`'s: the chain is not cut at a
   * `map:` link, so the batch and the runs above it are in it.
   */
  async voidedRunChain(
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
}
