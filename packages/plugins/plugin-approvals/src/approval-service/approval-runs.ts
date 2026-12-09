// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The service's reads of the automation engine around a request's run, the
// leaves of its gateway: which package's body a flow runs (`flowPackageOf`),
// which engine slot and body a request's flow is filed under
// (`requestFlowSlot`, `requestFlow`, `requestFlowKey`), whether the step
// being opened is a node of the armed body (`stepRunsInArmedBody`), the
// `revise` edge send-back needs (`assertReviseEdge`), the pause a recorded
// continuation was refused on (`expectedPauseNode`), whether a run ended
// having run the armed body (`runHasEnded`, `ranArmedBody`), and how a
// refused resume and a stranded subflow parent are read (the static
// `resumeCodeOf`, `resumeStatusOf`, `resumeRefusalOf`, `recognisedRefusal`,
// `parentStrandReport`), and the resume itself: the one service-authority
// resume (`serviceResume`), its pre-flight (`assertRunResumable`), the report
// of a composition with no engine to advance a run (`missingRunCapability`)
// and the resume of an outcome already written down (`resumeRecordedOutcome`).
// `ApprovalService` builds exactly one `ApprovalRuns` and asks it at every one
// of those reads. A module of the service: it imports nothing from
// `../approval-service.ts`, declares no execution context, reads no record and
// writes nothing. The engine is the service's late-bound automation slot,
// asked on every read through the getter the host hands in, never kept from
// construction. The one write a stranded resume owes, journalling the
// continuation it was carrying, stays the host's: the module calls it through
// the callback the host hands in.

import { APPROVAL_BRANCH_LABELS, APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { FlowInnerRefusalSchema } from '@objectstack/spec/api';
import { RESUME_AUTHORITY_SERVICE, type ResumeFailureReport } from '@objectstack/spec/contracts';
import { PackageScopedNameRefusedError } from '@objectstack/core';
import { declaredUserMessage, strandedDecisionFailure } from '@objectstack/types';
import { ranArmedBody as runRanArmedBody } from '../run-body-witness.js';
import type {
  ApprovalResumeSurface,
  ApprovalServiceOptions,
  ResumeRefusal,
  SubflowParentStrandReport,
} from './options.js';
import { delegationMembersOf } from './actors.js';
import type { ApprovalDecisionDelegation } from './decision-delegation.js';
import {
  isWithdrawnRequestFlow,
  type WithdrawnRequestFlow,
  withdrawnRequestFlowRefusal,
} from './package-scoped-refusal.js';
import { type StrandedContinuationSignal, TERMINAL_RUN_STATUSES } from './run-liveness.js';
import { bodyHoldsNode } from './between-steps.js';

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

export class ApprovalRuns {
  private readonly automationSlot: () => ApprovalResumeSurface | undefined;
  private readonly logger?: ApprovalServiceOptions['logger'];
  private readonly journalStrandedContinuation: ApprovalRunsDeps['journalStrandedContinuation'];

  constructor(deps: ApprovalRunsDeps) {
    this.automationSlot = deps.automation;
    this.logger = deps.logger;
    this.journalStrandedContinuation = deps.journalStrandedContinuation;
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
  async requestFlowSlot(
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
  async requestFlow(raw: any, name: string): Promise<any | null> {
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
  async requestFlowKey(raw: any): Promise<string | null> {
    const name = typeof raw?.process_name === 'string' && raw.process_name.startsWith('flow:') ? raw.process_name.slice('flow:'.length) : '';
    if (!name) return null;
    const slot = await this.requestFlowSlot(name, { packageId: raw.process_package, runId: raw.flow_run_id });
    if (isWithdrawnRequestFlow(slot)) return null;
    return slot?.key ?? name;
  }

  /** The engine failure code behind a `ApprovalService.serviceResume` rejection, if any. */
  static resumeCodeOf(err: unknown): string | undefined {
    return (err as { resumeCode?: string } | undefined)?.resumeCode;
  }

  /**
   * The engine's own run-state discriminator behind a `ApprovalService.serviceResume`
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
  static resumeStatusOf(err: unknown): string | undefined {
    return (err as { resumeStatus?: string } | undefined)?.resumeStatus;
  }

  /**
   * The refusal behind a `ApprovalService.serviceResume` rejection — the engine's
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
   * `ApprovalService.serviceResume` (a rejected resume) and {@link parentStrandReport}.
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
   * something other than `ApprovalService.resubmit` can advance.
   *
   * Also refused at authoring time — `flow-approval-revise-target-not-service-owned`
   * in `@objectstack/lint` gates `os build` / `os validate` / `os lint` and the
   * runtime metadata publish path — so a flow reaching this check at all is one
   * published before that gate existed.
   */
  async assertReviseEdge(raw: any, nodeId: string | null): Promise<void> {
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
   */
  async serviceResume(
    runId: string,
    signal: { output?: Record<string, unknown>; branchLabel?: string; resumedBy?: string; impersonatedBy?: string } & Partial<ApprovalDecisionDelegation>,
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
      // `ApprovalRuns.recognisedRefusal`: two channels read this value — the thrown
      // envelope (whose recogniser in `@objectstack/types` reads it again)
      // and the success channel's own strand reports (`recall`,
      // `resumeBatchOfRecalledItem`), which have no recogniser after this line.
      const refusal = ApprovalRuns.recognisedRefusal(reported);
      if (refusal.innerRefusal !== undefined || refusal.userMessage !== undefined) err.resumeRefusal = refusal;
      throw err;
    }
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
  async assertRunResumable(runId: string | null | undefined, requestId: string): Promise<void> {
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
  async resumeRecordedOutcome(
    runId: string,
    requestId: string,
    what: string,
    signal: { output?: Record<string, unknown>; branchLabel?: string; resumedBy?: string; impersonatedBy?: string } & Partial<ApprovalDecisionDelegation>,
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
          resumeFailure: ApprovalRuns.parentStrandReport(bubbleStrand),
        };
      }
      return { resumed: true };
    } catch (err: any) {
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
    }
  }
}
