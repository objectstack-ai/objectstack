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
// `parentStrandReport`). `ApprovalService` builds exactly one `ApprovalRuns`
// and asks it at every one of those reads. A module of the service: it
// imports nothing from `../approval-service.ts`, declares no execution
// context, reads no record and writes nothing. The engine is the service's
// late-bound automation slot, asked on every read through the getter the host
// hands in, never kept from construction.

import { APPROVAL_BRANCH_LABELS, APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { FlowInnerRefusalSchema } from '@objectstack/spec/api';
import type { ResumeFailureReport } from '@objectstack/spec/contracts';
import { PackageScopedNameRefusedError } from '@objectstack/core';
import { declaredUserMessage } from '@objectstack/types';
import { ranArmedBody as runRanArmedBody } from '../run-body-witness.js';
import type { ApprovalResumeSurface, ResumeRefusal, SubflowParentStrandReport } from './options.js';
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
}

export class ApprovalRuns {
  private readonly automationSlot: () => ApprovalResumeSurface | undefined;

  constructor(deps: ApprovalRunsDeps) {
    this.automationSlot = deps.automation;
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
}
