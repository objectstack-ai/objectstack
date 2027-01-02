// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Approval-as-flow-node provider (ADR-0019).
 *
 * Registers an `approval` node executor on the automation engine so an approval
 * rides the one flow engine as a durable-pause node:
 *
 *   1. On entry the node opens a `sys_approval_request` (reusing the mature
 *      approver-resolution / audit / lock / status-mirror machinery) and returns
 *      `{ suspend: true }` — the engine persists the run and stops traversal.
 *   2. A decision (`ApprovalService.decide`) finalizes the request and resumes
 *      the run down the matching `approve` / `reject` out-edge.
 *
 * The approval *state* (request/action rows) stays first-class and owned by this
 * plugin — a flow-run log can't drive an inbox / recall / audit. Only the
 * orchestration (when to pause, which branch to take) moves onto the engine.
 */

import { isDeepStrictEqual } from 'node:util';

import {
  defineActionDescriptor,
  ApprovalNodeConfigSchema,
  getApprovalNodeConfigJsonSchema,
  APPROVAL_NODE_TYPE,
  type ApprovalNodeConfig,
} from '@objectstack/spec/automation';
// [#7135] The full `resolveAuthzContext` envelope — what
// `IApprovalService.openNodeRequest` declares for its context parameter since
// commit aa4b90d9a (the full-envelope ruling: no per-site subset contracts).
import type { ExecutionContext } from '@objectstack/spec/kernel';
import {
  RUN_STATUS_LIVENESS, type ApprovalRecordRun, type ApprovalResumeSurface, type ApprovalRootRun, type ApprovalService,
} from './approval-service.js';
import { registerApprovalReassignNode } from './approval-reassign-node.js';
import { registerApprovalReviseNode } from './approval-revise-node.js';
import type { ResumingRun } from './approval-service/flow-after-approval.js';
import { ApprovalStoppedError, StepNotJudgedError } from './approval-service/stopped-approval.js';

/** Minimal surface of the automation engine this provider depends on. */
export interface ApprovalAutomationSurface {
  registerNodeExecutor(executor: {
    type: string;
    descriptor?: unknown;
    execute(node: any, variables: Map<string, unknown>, context: any): Promise<{
      success: boolean;
      output?: Record<string, unknown>;
      error?: string;
      suspend?: boolean;
      correlation?: string;
      /**
       * #3447 P2: walk this labelled out-edge on normal (non-suspend)
       * completion — how an `onEmptyApprovers: 'auto_approve'` node continues
       * down `approve` without a decision. Mirrors NodeExecutionResult.
       */
      branchLabel?: string;
      /** `guard`: no `fault` edge handles the failure. Mirrors NodeExecutionResult. */
      errorClass?: 'guard' | 'runtime';
    }>;
    /**
     * [#39032] The engine's release of a pause this node type created
     * (`NodeExecutor.onSuspensionReleased` in `@objectstack/service-automation`):
     * called once the pause is consumed, with how it ended.
     */
    onSuspensionReleased?(release: {
      runId: string;
      nodeId: string;
      correlation?: string;
      reason: 'resumed' | 'failed' | 'cancelled';
    }): Promise<void> | void;
    /**
     * The engine's question before a run that passed an approval step goes on
     * from a pause (`NodeExecutor.judgeResume` in
     * `@objectstack/service-automation`). An engine without it never asks, and
     * the run goes on.
     */
    judgeResume?(resuming: Omit<ResumingRun, 'rootRunId' | 'recordRunId'>): Promise<{ ended: string } | undefined>;
  }): void;
  resume?(runId: string, signal?: { output?: Record<string, unknown>; branchLabel?: string }): Promise<unknown>;
  /** [#31696] The key the run `context`'s flow is filed under (`AutomationEngine.flowKeyOfRun`). */
  flowKeyOfRun?(context: unknown): string | undefined;
  /** [#47724] The identity the run `context` acts under (`AutomationEngine.dataContextOf`). */
  dataContextOf?(context: unknown): unknown;
  /** [#47724] A CEL value envelope evaluated in the run's scope (`AutomationEngine.evaluateValueEnvelope`). */
  evaluateValueEnvelope?(
    envelope: { dialect?: string; source?: string }, variables: Map<string, unknown>, where: string, context?: unknown,
  ): unknown;
  /**
   * [ADR-0162 Execution item 7] The root run of the run `context` belongs to
   * (`AutomationEngine.rootRunOf`): the run its tree was started on, at any
   * depth. `undefined` means the engine could not place the run in its tree;
   * the request it opens then records no root run, as on an engine without
   * this member.
   */
  rootRunOf?(context: unknown): ApprovalRootRun | undefined;
  /**
   * [ADR-0162 Execution item 7] The run that carries the record of the run
   * `context` belongs to (`AutomationEngine.recordRunOf`): the root run, or a
   * `map` item run whose item is a record. `undefined` exactly where
   * {@link rootRunOf} is.
   */
  recordRunOf?(context: unknown): ApprovalRecordRun | undefined;
  /**
   * [#38985] The run's log entry (`AutomationEngine.getRun`), read for its
   * status, its end and its steps' ends: a step refuses to open on a run that
   * has already ended while another branch went on ({@link runEndedAs}).
   * Absent, every step opens as it did before.
   */
  getRun?: ApprovalResumeSurface['getRun'];
  /**
   * [#39121] Whether a run still holds a pause (`AutomationEngine.hasSuspendedRun`),
   * read for a run above this step's own whose log reads ended: a parked
   * run is one a decision can still resume, so the step opens
   * ({@link treeEndedAt}). Absent, such a run is judged by its log alone.
   */
  hasSuspendedRun?: ApprovalResumeSurface['hasSuspendedRun'];
}

interface MinimalLogger {
  info?: (msg: any, ...rest: any[]) => void;
  warn?: (msg: any, ...rest: any[]) => void;
}

const SYSTEM_CTX: ExecutionContext = { isSystem: true, positions: [], permissions: [] };

/** The parts of a name that bind nothing in {@link nestVariables}. */
const SKIPPED_SEGMENTS: ReadonlySet<string> = new Set(['__proto__', '$answered']);

/** A container with no prototype, holding the own keys of `from` when given. */
function nameContainer(from?: object): Record<string, unknown> {
  return Object.assign(Object.create(null) as Record<string, unknown>, from);
}

/** Whether `segment` is a position `list` has, or the one right after its end. */
function isListPosition(list: readonly unknown[], segment: string): boolean {
  const position = Number(segment);
  return String(position) === segment && Number.isInteger(position) && position >= 0 && position <= list.length;
}

/**
 * Rebuild the nested object the engine's CEL conditions see from the flow's
 * flat variable Map — dotted keys (`get_rec.record`) become nested paths, so an
 * `expression` approver's `vars.get_rec.record.owner_id` reads exactly like a
 * condition's.
 *
 * It follows the rules `scope-key-segments.ts` of
 * `@objectstack/service-automation` states for every scope builder there: the
 * containers have no prototype, a name with a part in {@link SKIPPED_SEGMENTS}
 * binds nothing, no name writes into a value the run holds (the walk descends
 * into a copy of it), and a part of a name is a position in a list only inside
 * the list or right after its end. Kept local because this plugin deliberately
 * does not depend on service-automation; one table of cases in
 * `approval-node.test.ts` holds this walk and the engine's to the same answers.
 */
function nestVariables(variables: Map<string, unknown>): Record<string, unknown> {
  const vars = nameContainer();
  const owned = new WeakSet<object>([vars]);
  for (const [key, value] of variables) {
    const segs = key.split('.');
    if (!segs.some((seg) => SKIPPED_SEGMENTS.has(seg))) bindName(vars, segs, value, owned);
  }
  return vars;
}

/** Bind `value` at the path `segs` below `root`; every object on the way is one `owned` lists. */
function bindName(root: Record<string, unknown>, segs: readonly string[], value: unknown, owned: WeakSet<object>): void {
  let cursor = root;
  for (const [i, seg] of segs.entries()) {
    if (Array.isArray(cursor) && !isListPosition(cursor, seg)) return;
    if (i === segs.length - 1) {
      cursor[seg] = value;
      return;
    }
    const held = cursor[seg];
    let next: object;
    if (typeof held !== 'object' || held === null) next = nameContainer();
    else if (owned.has(held)) next = held;
    else next = Array.isArray(held) ? held.slice() : nameContainer(held);
    owned.add(next);
    cursor[seg] = next;
    cursor = next as Record<string, unknown>;
  }
}

/**
 * The user who TRIGGERED the run — every step's submitter, whoever resumed the
 * run onto it (`ApprovalEscalationSchema.notifySubmitter`: "Notify the
 * original submitter on escalation").
 *
 * After an approval decision the engine runs the next segment as the DECIDER
 * (`ResumeSignal.resumedBy`, ruling A on `FlowSchema.runAs`), so
 * `context.userId` on a later step is the previous step's decider, never the
 * submitter. The engine keeps who started the run on the same context: at the
 * first switch it records `triggerUserId` (`null` when the trigger resolved no
 * user) and every later switch keeps it, persisted through each pause. Absent,
 * no switch happened and `userId` is still the trigger user. This is the
 * engine's own reading, `runTriggerUserId` in `@objectstack/service-automation`'s
 * `runtime-identity.ts`, mirrored here because this plugin deliberately does not
 * depend on service-automation (as {@link nestVariables} mirrors its condition
 * scope). The two-step pins in `later-step-original-submitter.integration.test.ts`
 * run it against the real engine.
 *
 * ⛔ Not `triggerUserId ?? userId`: a recorded `null` means nobody triggered
 * the run, and falling through would name the decider as its submitter.
 */
function runTriggerUser(context: { userId?: string; triggerUserId?: unknown } | undefined): string | null {
  if (context && Object.prototype.hasOwnProperty.call(context, 'triggerUserId')) {
    return typeof context.triggerUserId === 'string' && context.triggerUserId !== '' ? context.triggerUserId : null;
  }
  return context?.userId ?? null;
}

/**
 * The node's config against its contract, with an approver's retired
 * `organization` (ADR-0105 D9) carried past the parse: a stored flow that has
 * the key runs until an approver is looked up by it, and the look-up is what
 * refuses it (`ApproverResolver.refuseRetiredOrganization`). Anything that is
 * not text was never a value of the key, and stays for the parse to refuse.
 */
function parseNodeConfig(
  raw: unknown,
): { success: true; data: ApprovalNodeConfig } | { success: false; error: { issues: ReadonlyArray<{ path: PropertyKey[]; message: string }> } } {
  const config = { ...(raw as Record<string, unknown>) };
  const carried: Array<{ list: string; index: number; organization: string }> = [];
  for (const list of ['approvers', 'fallbackApprovers']) {
    const entries = config[list];
    if (!Array.isArray(entries)) continue;
    config[list] = entries.map((entry, index) => {
      if (typeof entry?.organization !== 'string') return entry;
      const { organization, ...rest } = entry;
      carried.push({ list, index, organization });
      return rest;
    });
  }
  const parsed = ApprovalNodeConfigSchema.safeParse(config);
  if (!parsed.success) return parsed;
  const data = parsed.data as ApprovalNodeConfig;
  for (const { list, index, organization } of carried) {
    (data as unknown as Record<string, Array<Record<string, unknown>>>)[list]![index]!.organization = organization;
  }
  return { success: true, data };
}

/**
 * Register the `approval` node executor on the automation engine, plus the
 * `approval_revise` window the ADR-0044 send-back parks on. Idempotent at the
 * engine level (re-registering replaces). Safe to skip when no automation
 * service is present.
 *
 * The two register together deliberately (#3823): send-back resumes the run
 * down the `revise` edge onto the revise-window node, and `sendBack` refuses a
 * flow whose revise edge targets anything else — so an engine holding the
 * `approval` node without the revise window would accept approvals whose
 * send-back can never run.
 */
export function registerApprovalNode(
  automation: ApprovalAutomationSurface,
  service: ApprovalService,
  logger?: MinimalLogger,
): void {
  // [#40803] The service closes a request whose run ends in the revise window.
  registerApprovalReviseNode(automation, logger, service);
  registerApprovalReassignNode(automation, service);
  automation.registerNodeExecutor({
    type: APPROVAL_NODE_TYPE,
    descriptor: defineActionDescriptor({
      type: APPROVAL_NODE_TYPE,
      version: '1.0.0',
      name: 'Approval',
      // Palette and node-card text an admin reads, in business words. The run
      // suspends here until a decision, then resumes down the `approve` /
      // `reject` edge (see `resumeAuthority` below).
      description: 'Ask people to approve or reject a record. The flow waits for their decision, '
        + 'then continues down the approve or reject path.',
      icon: 'check-circle',
      category: 'human',
      paradigms: ['flow'],
      source: 'plugin',
      // Human decision: the run suspends here awaiting an external reply.
      supportsPause: true,  // (`isAsync` stood here — retired in #6748, ADR-0049: nothing read it)
      // #3801: this pause is NOT resumable through the generic run-resume
      // route. Continuing an approval is a side effect of a DECISION, and the
      // decision is the thing that must be authorized (the approver slate),
      // recorded (`sys_approval_action`) and mirrored (the status field) —
      // all of which lives in `ApprovalService.decide`. The engine now refuses
      // any resume of an approval suspension that does not carry the service's
      // in-process marker, so "decide via the approvals API, never a raw engine
      // resume" is enforced rather than merely documented.
      resumeAuthority: 'service',
      // Publish the node's config contract (ADR-0018 §configSchema) so the
      // Studio flow designer renders the Approval property form from the engine
      // rather than a hardcoded client form — the engine owns the shape.
      configSchema: getApprovalNodeConfigJsonSchema(),
    }),
    async execute(node, variables, context) {
      const parsed = parseNodeConfig(node.config ?? {});
      if (!parsed.success) {
        const msg = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
        return { success: false, error: `Approval node '${node.id}' has invalid config: ${msg}` };
      }
      const config = parsed.data;

      const runId = variables.get('$runId');
      const record = (variables.get('$record') ?? context?.record ?? {}) as Record<string, unknown>;
      // The run's own object. ⛔ Never a name the record carries.
      const object = context?.object as string | undefined;
      const recordId = (record as any)?.id as string | undefined;

      if (!runId) return { success: false, error: `Approval node '${node.id}': missing $runId` };
      if (!object) return { success: false, error: `Approval node '${node.id}': no target object in context` };
      if (!recordId) return { success: false, error: `Approval node '${node.id}': no record id in $record` };

      // [#38985, ruling 7329450068] A run that has already ended, while
      // another branch of it went on to this step, opens no request: no row,
      // no notice to the approver, nothing held pending. A fan-out reaches
      // here so: the engine runs a node's unconditional
      // out-edges together and does not stop the others when one fails, so a
      // branch can arrive at this step after the failure ended the run. The
      // record's outcome is then the fan-out judge's (abandoned, never
      // approved). Answered as this node answers its other refusals, a failed
      // step; the run's own status and error stay as the run ended.
      //
      // [#39121] The same holds a level up: a step in a child run (a
      // `subflow` body or a `map` item) whose parent or root run has already
      // ended runs for a tree that can never resume.
      const rootRunId = automation.rootRunOf?.(context)?.runId ?? null;
      const ended = await treeEndedAt(automation, String(runId), [parentRunOf(context), rootRunId]);
      if (ended) {
        const endedAs = ended.status;
        logger?.info?.('[approvals] approval node opened no request: its run had already ended', {
          node: node.id, run: String(runId), status: endedAs, ...(ended.runId !== String(runId) ? { endedRun: ended.runId } : {}),
        });
        const refusal = ended.runId === String(runId)
          ? `Approval node '${node.id}': its run '${String(runId)}' had already ended ${endedAs}, so no approval request was opened.`
          : `Approval node '${node.id}': the run '${ended.runId}' that its run '${String(runId)}' belongs to had already ended ${endedAs}, so no approval request was opened.`;
        // [#38985, seat ruling 7338562363] The record ends where the dead-run
        // sweep would put it, on every object: no request is left for that
        // sweep to find, and on an object the fan-out judge does not judge the
        // field still holds the last decision's value.
        //
        // A put-back that fails is said on the step's own error, the channel
        // every run carries whatever logger the host passed: the run's log
        // entry keeps it on the refused step. The log line beside it goes to
        // `warn`, else `info`, when the host's sink has one; a sink with
        // neither still leaves the step's error.
        try {
          await service.abandonAtRefusedStep({
            // The run that ended: this step's own, or the parent or root above it.
            runId: ended.runId, nodeId: node.id, object, recordId: String(recordId), runStatus: endedAs,
            // The approval is the run's whole tree: its root's request, a parent's or a sibling child's.
            rootRunId,
          });
        } catch (err: any) {
          (logger?.warn ?? logger?.info)?.call(
            logger,
            `[approvals] the approval of ${object}/${String(recordId)} was not put back after step '${node.id}' refused `
              + `to open because run '${ended.runId}' had ended: the record keeps the status its last decision wrote and `
              + 'looks decided, and no sweep revisits it. Recall or resubmit the approval on the record.',
            { node: node.id, run: String(runId), error: err?.message ?? String(err) },
          );
          return { success: false, error: `${refusal} The approval could not be put back: ${err?.message ?? String(err)}` };
        }
        return { success: false, error: refusal };
      }

      // [ADR-0162 Execution item 7] The run's root run and record run,
      // recorded on the request it opens. An engine that has none for this run
      // (it could not read the run's tree whole: a run parked before runs
      // recorded their root run, whose parent is no longer parked, or a child
      // of one) and an engine that hands none (`rootRunOf` absent) both leave
      // the columns empty: the step opens as it did before, and ADR-0162's
      // checks treat its request as one that records no root run (not judged
      // at open, down the order at abandonment).
      const rootRun = automation.rootRunOf?.(context) ?? null;
      const recordRun = automation.recordRunOf?.(context) ?? null;

      // Flow identity comes from engine-seeded variables (`$flowName` /
      // `$flowLabel`) so the request row can carry a human-readable origin;
      // `context.flowName` is a legacy fallback for direct callers.
      const flowName = (variables.get('$flowName') as string | undefined) ?? context?.flowName;
      const flowLabel = variables.get('$flowLabel') as string | undefined;

      try {
        const vars = nestVariables(variables);
        // The request's record carries what the flow assigned under a name of it
        // (`record.band`), read from the copy `vars` holds, as long as `record`
        // still holds the record the run started with (`$record`). They are
        // compared by value: a run that paused holds them as two objects. A flow
        // that bound another value as `record` names that one, not `$record`.
        const requestRecord = isDeepStrictEqual(variables.get('record'), record) ? (vars.record as Record<string, unknown>) : record;
        const request = await service.openNodeRequest({
          object,
          recordId: String(recordId),
          runId: String(runId),
          nodeId: node.id,
          config,
          flowName,
          flowKey: automation.flowKeyOfRun?.(context),
          flowLabel,
          nodeLabel: typeof node.label === 'string' ? node.label : undefined,
          // The run's trigger user, not `context.userId`: after a decision
          // that is the decider, who acts in this segment (the envelope below)
          // but did not submit the run.
          submitterId: runTriggerUser(context),
          record: requestRecord,
          // [ADR-0019 R3 ▲3, #40399] The pre-image of the save that started
          // the run, as the ENGINE holds it on the run's context (N3): never
          // the `previous` variable, which an `assignment` node may set, so
          // no node of the flow changes the set the restore writes back. A
          // `subflow` child run inherits its parent's; a `map` item's names
          // another record, and the store holds none for it (the id test).
          previous: context?.previous ?? null,
          organizationId: context?.organizationId ?? context?.tenantId ?? null,
          // #3447 P2: flow variables (nested, as CEL conditions see them) — the
          // `vars.*` root for `expression` approvers; `record` above doubles as
          // their `trigger.*` snapshot root.
          variables: vars,
          // [ADR-0053 D-D1 item 16] The zone the engine seeded on this run or
          // resumed segment, which the flow's own CEL names days in.
          timezone: typeof context?.timezone === 'string' ? context.timezone : undefined,
          // The node object this run executes: a step naming the platform
          // administrators opens only when it belongs to the armed body.
          node,
          // [#35863] Whether this run is the record's whole approval run or a
          // child of another (a `subflow` body or a `map` item: the engine
          // links those upward by `$parentRunId`). A child run's end is not
          // the end of the record's approval, so a decided route may say
          // "ended" only for a root run's request.
          runRoot: !hasParentRun(context),
          rootRun,
          recordRun,
          // [ADR-0162 Execution item 7] A refused opening is worded in the run's locale.
          locale: typeof context?.locale === 'string' ? context.locale : undefined,
          segment: context,
        }, {
          ...SYSTEM_CTX,
          userId: context?.userId,
          // [#7135] ⚠️ This assertion SURVIVES the annotation widening, and it
          // is `as ExecutionContext` rather than the `as unknown as
          // SharingExecutionContext` double cast it replaces. The sole reason
          // a cast is still needed is `organizationId`, which is not a field
          // of the envelope at ALL — that spelling has its own history (#5858
          // / `check:org-identifier`) and was explicitly held out of this
          // change (#7070), so removing the key here would be a RUNTIME change
          // belonging to that card. Dropping the second hop matters: `as
          // unknown as` erases the value entirely, while a single assertion
          // still requires the literal to be comparable to the envelope, so a
          // `userId: 42` here is once again a compile error.
          organizationId: context?.organizationId,
          tenantId: context?.tenantId,
          // [ADR-0165 D6] The run's agent chain: the request keeps it, and
          // the approval's own writes on the record carry it, as the run's
          // other writes do (`approval-service/agent-chain-carry.ts`).
          ...(context?.agentChain !== undefined ? { agentChain: context.agentChain } : {}),
        } as ExecutionContext);

        // #3447 P2: empty slate + onEmptyApprovers: 'auto_approve' — nobody to
        // ask, no request row. Complete (don't suspend) straight down the
        // `approve` edge; `autoApproved` on the output keeps the waved-through
        // hop distinguishable from a human decision in the run trace.
        if ('autoApproved' in request) {
          logger?.info?.('[approvals] approval node auto-approved (empty approver slate)', {
            node: node.id, run: String(runId),
          });
          return {
            success: true,
            branchLabel: 'approve',
            output: { decision: 'approve', autoApproved: true },
          };
        }

        logger?.info?.('[approvals] approval node suspended run', {
          node: node.id, request: request.id, run: String(runId),
        });
        // Suspend the run; the request id is the correlation key surfaced on
        // the suspended-run record for lookup.
        return { success: true, suspend: true, correlation: request.id };
      } catch (err: any) {
        // A newer approval was decided on the record, so this one opens no
        // further request. The run parks where nothing resumes it, so that no
        // edge of the step is followed, and the judgement of the approval
        // cancels it (`approval-service/stopped-approval.ts`).
        if (err instanceof ApprovalStoppedError) {
          logger?.info?.('[approvals] approval node opened no request: a newer approval was decided on the record', {
            node: node.id, run: String(runId), request: err.requestId,
          });
          return { success: true, suspend: true, correlation: err.correlation };
        }
        return {
          success: false, error: `Approval node '${node.id}': ${err?.message ?? String(err)}`,
          ...(err instanceof StepNotJudgedError ? { errorClass: err.errorClass } : {}),
        };
      }
    },
    // [#39032] The engine ended the run this step parked, without a decision:
    // it failed it (a branch or region refusal, a descendant failing under
    // it) or cancelled it. The request the step opened (its correlation) can
    // then never resume the run, so it is closed now, as the dead-run sweep
    // would close it on its next pass; a request a decision, a recall or a
    // cancel already ended is left as that act wrote it. A pause a decision
    // resumed (`resumed`) is the decision's. Best-effort: the engine catches
    // and logs a throw, and the sweep still closes a request this missed.
    async onSuspensionReleased({ runId, nodeId, correlation, reason }) {
      if (reason === 'resumed' || !correlation) return;
      const closed = await service.closeForEndedRun({ requestId: correlation, runId, runStatus: reason });
      if (closed === 'closed-now') {
        logger?.info?.('[approvals] the engine ended the run an approval step parked: its request was closed', {
          node: nodeId, run: runId, request: correlation, runStatus: reason,
        });
      }
    },
    // Whether the flow after an approval goes on (`approval-service/flow-after-approval.ts`).
    judgeResume: (resuming) => service.judgeResumingFlow({
      ...resuming,
      rootRunId: automation.rootRunOf?.(resuming.context)?.runId,
      recordRunId: automation.recordRunOf?.(resuming.context)?.runId,
    }),
  });

  logger?.info?.('[approvals] approval node executor registered');
}

/**
 * [#38985] The terminal status `runId` already ended in while another branch
 * of it went on, or `null`: the run is live, or its status cannot be told, or
 * nothing says it is still going on past its end.
 *
 * Two facts, both read off the run's log entry:
 *
 *  - its status is terminal, {@link RUN_STATUS_LIVENESS}'s classification
 *    (the one the dead-run sweep acts on);
 *  - and the run logged a step after that end: a step completed after the
 *    run's `completedAt`, strictly, as the plugin's other readers of a
 *    fan-out read a late step. That is the engine going on with another
 *    branch after a failure (or an `end` that refuses) ended the run, the
 *    traversal that has now reached this step.
 *
 * The status alone is not enough. A repaired strand is resumed again while
 * its log still reads the end it stranded with: a restore records `paused`
 * in this process, but the durable terminal row wins once the resume has
 * consumed the pause (measured: the restored-continuation and resubmit
 * replays read `failed` at their next step). That row is the snapshot of the
 * strand, written at its end, so it carries no step after it, and the step
 * opens. Every other answer opens the step as before too: a live status (a
 * run being resumed onto this step reads `paused` until the resume ends), an
 * unknown status, no entry, no readable end, an engine with no `getRun`, or a
 * read that throws. An unreadable run is not an ended one, and the dead-run
 * sweep still recalls a request a dead run left behind; so does it where a
 * branch reaches this step before it has logged any step past the end (the
 * step is the first node after the fan-out and the failure landed first).
 */
async function runEndedAs(automation: ApprovalAutomationSurface, runId: string): Promise<string | null> {
  const end = await runEnd(automation, runId);
  return end?.wentOn ? end.status : null;
}

/**
 * The terminal status `runId`'s log entry reads, and whether the run logged a
 * step after that end ({@link runEndedAs}'s two facts); `null` where the
 * status is not terminal or cannot be told, or the end cannot be read.
 */
async function runEnd(
  automation: ApprovalAutomationSurface, runId: string,
): Promise<{ status: string; wentOn: boolean } | null> {
  if (typeof automation.getRun !== 'function') return null;
  let run: Awaited<ReturnType<NonNullable<ApprovalAutomationSurface['getRun']>>>;
  try {
    run = await automation.getRun(runId);
  } catch {
    return null;
  }
  const status = run?.status;
  if (typeof status !== 'string'
    || !Object.prototype.hasOwnProperty.call(RUN_STATUS_LIVENESS, status)
    || RUN_STATUS_LIVENESS[status as keyof typeof RUN_STATUS_LIVENESS] !== 'terminal') return null;
  const ended = instantOf(run?.completedAt);
  if (!Number.isFinite(ended)) return null;
  // `completedAt` is on every step the engine logs; the surface this reads
  // through declares the step fields its other readers use.
  const wentOn = (run?.steps ?? []).some((step) => instantOf((step as { completedAt?: unknown } | null)?.completedAt) > ended);
  return { status, wentOn };
}

/**
 * [#39121] The run of this step's tree that has already ended, and how, or
 * `null`: the step's own run ({@link runEndedAs}), else a run above it,
 * `above` (its parent and its root, in that order; empty or repeated ids are
 * skipped).
 *
 * A run above this one is ended when its log reads a terminal status and
 * either it logged a step after that end, or it holds no pause. A step of a
 * child run is reached while its parent's `subflow` or `map` step is still
 * in flight, so a parent that a failing sibling branch ended has logged
 * nothing past its end yet; what tells it from a live parent is that nothing
 * can resume it. A parent whose log reads an end it has been put back from
 * (a restored strand that parked again on this child, read on another
 * replica or after a restart, where its old terminal row answers) still holds
 * that pause, and the step opens. So does it wherever the pause cannot be
 * asked: an engine with no `hasSuspendedRun`, or a read that throws. A run the
 * engine is advancing reads `running`, and one still on its first execution
 * has no entry: both open, as before.
 */
async function treeEndedAt(
  automation: ApprovalAutomationSurface, runId: string, above: ReadonlyArray<string | null>,
): Promise<{ runId: string; status: string } | null> {
  const own = await runEndedAs(automation, runId);
  if (own) return { runId, status: own };
  const seen = new Set<string>([runId]);
  for (const id of above) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const end = await runEnd(automation, id);
    if (!end) continue;
    if (end.wentOn || await holdsNoPause(automation, id)) return { runId: id, status: end.status };
  }
  return null;
}

/** [#39121] Whether `runId` holds no pause; `false` where that cannot be asked or the read throws. */
async function holdsNoPause(automation: ApprovalAutomationSurface, runId: string): Promise<boolean> {
  if (typeof automation.hasSuspendedRun !== 'function') return false;
  try {
    return (await automation.hasSuspendedRun(runId)) === false;
  } catch {
    return false;
  }
}

/** [#39121] The parent run `context` names (`$parentRunId`, as {@link hasParentRun} reads it), or `null`. */
function parentRunOf(context: unknown): string | null {
  const parent = (context as { $parentRunId?: unknown } | undefined)?.$parentRunId;
  return typeof parent === 'string' && parent !== '' ? parent : null;
}

/** An ISO 8601 instant as epoch milliseconds; `NaN` where it is not one. */
function instantOf(value: unknown): number {
  return typeof value === 'string' ? Date.parse(value) : Number.NaN;
}

/**
 * [#35863] Whether `context` is a child run's: the engine starts a `subflow`
 * body or a `map` item with the parent's run id as `$parentRunId`. Read the
 * way the engine's own readers read it (a non-empty string).
 */
function hasParentRun(context: unknown): boolean {
  const parent = (context as { $parentRunId?: unknown } | undefined)?.$parentRunId;
  return typeof parent === 'string' && parent !== '';
}
