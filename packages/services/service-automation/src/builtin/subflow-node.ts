// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { PluginContext } from '@objectstack/core';
import { defineActionDescriptor, SubflowConfigSchema } from '@objectstack/spec/automation';
import type { SubflowConfigParsed } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { AutomationEngine } from '../engine.js';
import { resolveValueSlotMap } from './value-slot-map.js';
import { refuseNode } from '../guard-refusal.js';
import { carriedRefusalOfResult } from '../inner-refusal.js';
import { takeChildRunFailure } from '../child-run-failure.js';
import { foldWriteReports } from '../run-refused-writes.js';
import { parseNodeConfig } from './parse-config.js';
import { childStartRefusedResult } from '../child-flow-start-admission.js';

/** Hard cap on subflow nesting — turns an accidental cycle into a clean error. */
const MAX_SUBFLOW_DEPTH = 16;

/**
 * `subflow` built-in node — invoke another flow as a step (reuse / DRY).
 *
 * Resolves `config.input` — a value-slot map (#19939): each value a CEL value
 * envelope evaluated against the parent's variables, or a literal — runs
 * `config.flowName` via the engine, and writes the child's output back to
 * the parent — under `${nodeId}.output`, and under `config.outputVariable` as a
 * bare variable when given.
 *
 * **Who may start the child.** A child flow started from this step admits the
 * acting user against the child's `requiredPermissions`, as a door that starts
 * a flow by name does: a user missing a named capability fails the step, and
 * the child never starts (`child-flow-start-admission.ts`).
 *
 * **Nested durable pause (linked-runs model).** If the child *suspends* (a
 * nested `approval` / `screen` / `wait`), the child's continuation is already
 * persisted by the engine as its own run; this node then suspends the PARENT
 * run at this node with `correlation: 'subflow:<childRunId>'`, so both rows
 * survive a restart and stay linked. The engine's resume boundary completes
 * the chain in both directions:
 *
 *  - resuming the CHILD directly (approval service / wait timer hold the child
 *    `$runId`) bubbles UP on completion — the engine auto-resumes the parent
 *    with the child's output, mapped exactly like the synchronous path;
 *  - resuming the PARENT (a UI holds the parent run id from the original
 *    `execute()` response) delegates DOWN to the suspended child.
 *
 * The linkage rides on the child's context (`$parentRunId` / `$parentNodeId` /
 * `$parentOutputVariable`), which the engine persists with the child run — no
 * schema change. A depth guard ({@link MAX_SUBFLOW_DEPTH}) turns an accidental
 * recursive cycle into a clean error instead of a stack overflow.
 */
export function registerSubflowNode(engine: AutomationEngine, ctx: PluginContext): void {
  engine.registerNodeExecutor({
    type: 'subflow',
    descriptor: defineActionDescriptor({
      type: 'subflow',
      version: '1.0.0',
      name: 'Subflow',
      description: 'Invoke another flow as a reusable step and capture its output.',
      icon: 'workflow',
      category: 'logic',
      source: 'builtin',
      // A child that suspends (approval/screen/wait) suspends this node too —
      // the parent run pauses here and resumes when the child completes.
      supportsPause: true,
      // `'any'` on this node is not the authority that ends up applying: the
      // #3801 gate follows the `subflow:` correlation down to the CHILD and
      // judges the node the signal actually lands on (#3853), so a parent parked
      // above a pending approval is still refused. Stated rather than inherited
      // so the omission-warning's silence here is a decision, not a gap (#5561).
      resumeAuthority: 'any',
    }),
    async execute(node, variables, context) {
      // #4343 — the contract is parsed before anything runs, the same seam the
      // flat builtins got in #4277: a missing or empty `flowName` refuses this
      // node as a GUARD (wrong metadata; a rerun cannot supply it), with the
      // path named, instead of the hand-written check this replaces.
      //
      // The historical `flow` alias is canonicalized at load by the ADR-0087 D2
      // conversion 'flow-node-subflow-flow-alias' (#4278), so only the
      // canonical key reaches the parse.
      const parsed = parseNodeConfig<SubflowConfigParsed>('subflow', node.id, SubflowConfigSchema, node.config);
      if (!parsed.ok) return parsed.refusal;
      const cfg = parsed.config;
      const flowName = cfg.flowName;

      // The child paused, and failed after that: the engine runs this step again
      // with its failure (`child-run-failure.ts`). The same answer as the
      // failure arm below gives. The child's totals are on the step that paused.
      const failed = takeChildRunFailure(variables, node.id);
      if (failed) {
        return {
          success: false,
          error: `subflow '${flowName}' failed: ${failed.error}`,
          ...carriedRefusalOfResult(failed),
          childRunIds: [failed.runId],
        };
      }

      // Cycle guard: depth rides on the context so it accumulates across nesting.
      const depth = Number((context as { $subflowDepth?: number } | undefined)?.$subflowDepth ?? 0);
      if (depth >= MAX_SUBFLOW_DEPTH) {
        // A graph that recurses past the ceiling is a metadata defect, not a
        // transient condition — the next run nests exactly as deep (#3863).
        return refuseNode(
          `subflow '${flowName}': max nesting depth (${MAX_SUBFLOW_DEPTH}) exceeded — recursive subflow?`,
        );
      }

      // [#19939] Map inputs — `input.*` is a value slot (#11182 ruling D): an
      // envelope is evaluated in the PARENT's scope and handed over as the raw
      // value it computes (a list stays a list); every other value is a
      // literal. `parseNodeConfig` above has already refused a `{token}` of the
      // retired template dialect. A key handed over is SUPPLIED — `null`
      // included — so it wins over the child variable's `defaultValue`; a key
      // left out lets the default apply (`seedDeclaredVariables`).
      const params = resolveValueSlotMap(engine, cfg.input, variables, 'input', context ?? ({} as AutomationContext));

      const outVar = cfg.outputVariable || undefined;

      // Parent linkage for nested durable pause: should the child suspend, the
      // engine persists these with the child run and uses them to bubble the
      // child's eventual completion back into THIS run (resume at this node).
      // `$runId` is injected by the engine at run start (ADR-0019).
      const parentRunId = variables.get('$runId');
      const childContext = {
        ...(context ?? {}),
        $subflowDepth: depth + 1,
        params,
        ...(parentRunId != null
          ? {
              $parentRunId: String(parentRunId),
              $parentNodeId: node.id,
              $parentOutputVariable: outVar,
            }
          : {}),
      } as AutomationContext & { $parentOutputVariable?: string };
      // The caller's own link names the variable of ITS caller's step. A step
      // that names none hands none down: its result is at `${node.id}.output`.
      if (!outVar) delete childContext.$parentOutputVariable;
      // [#19846] `callerParamKeys` names keys of the PARENT's params bag, and
      // `params` was just replaced by this node's mapped inputs — inherited, a
      // child screen would judge its own bag against the parent caller's list.
      // Dropped, so the child carries no signal and its screens infer.
      delete childContext.callerParamKeys;
      // [#28251] A child run is not started by the write that started this one,
      // so it never holds that write's save-notice channel.
      delete childContext.saveNotice;

      // The child's `requiredPermissions`, asked of the acting user before the
      // child starts — the check a door that starts a flow by name asks
      // (`child-flow-start-admission.ts`). A refused start runs no child.
      const refused = await engine.childFlowStartRefusal(flowName, childContext);
      if (refused) return childStartRefusedResult(`subflow '${flowName}'`, refused);

      // The ids among the inputs, asked of everybody whose values can be in
      // them (`../handed-on-record-ids.ts`).
      const admitted = await engine.calledFlowRecords({ label: `subflow '${flowName}'`, flowName, config: cfg as unknown as Record<string, unknown> }, context).inputs.admit([{ params }]);
      if ('refused' in admitted) return admitted.refused;
      childContext.params = admitted.params[0];

      const child = await engine.execute(flowName, childContext);
      // [ADR-0162 Execution item 8] The child run, on every exit below that
      // has one: the engine copies it onto this node's step (`childRunIds`).
      // A child that ended inside the call answers no `runId`: the engine
      // names the run it started for this context. A child that started no
      // run (missing, disabled, skipped by its start condition) and a pause
      // with no run id name none.
      const childRunId = child.runId ?? engine.runStartedFor(childContext);
      const childRuns = childRunId ? { childRunIds: [String(childRunId)] } : {};

      if (child.status === 'paused') {
        // Nested durable pause: the child's continuation is persisted under its
        // own run id; suspend the parent here, linked via the correlation key.
        // A nested screen surfaces on the parent's paused result so a UI runner
        // can render it against the parent run id (the engine delegates the
        // parent's resume down to the child).
        if (!child.runId) {
          return { success: false, error: `subflow '${flowName}' paused without a run id — cannot link the runs` };
        }
        return {
          success: true,
          suspend: true,
          correlation: `subflow:${child.runId}`,
          screen: child.screen,
          ...childRuns,
        };
      }
      // #4354 — roll the child's totals up into this node's step. The child's
      // steps live in the CHILD's run log, so without this a parent that
      // delegates its writes to a subflow reports `acted: 0` and reads as a
      // broken sweep. The child keeps its own run row with its own summary;
      // the parent's answers "what did this run cause", subflows included.
      //
      // These three ride up from a child that completed AND one that failed
      // alike — a child that wrote rows before it died really did write them.
      // `failures` (#15617) does NOT, which is why it is added past the failure
      // exit below and not here; the two rules are deliberately different and
      // `ExecutionStepMetrics.failures` names `acted` as the contrast.
      const rolled = child.summary
        ? {
            selected: child.summary.selected,
            acted: child.summary.acted,
            // An uncountable effect inside the child is uncountable for the
            // parent too — the parent's `acted` cannot be read as complete.
            ...(child.summary.unmeasured ? { unmeasuredEffect: true } : {}),
          }
        : undefined;

      if (!child.success) {
        // A failed child may still have written rows before it died — carry its
        // counts so the parent's summary does not understate what happened.
        //
        // ⛔ And no `failures`: a child that FAILED — whether or not it also
        // contained failures before it failed — is THIS step's own failure,
        // counted once through `nodes[].failures` as it always was. Its own
        // `failed`, contained and fatal alike, stays on the child's run row;
        // rolling it up here would count one loss twice.
        return {
          success: false,
          error: `subflow '${flowName}' failed: ${child.error ?? 'unknown error'}`,
          // The child's refusal, carried beside the re-worded `error`
          // (`inner-refusal.ts`); `{}` for a child that met none.
          ...carriedRefusalOfResult(child),
          ...(rolled ? { metrics: rolled } : {}),
          ...childRuns,
        };
      }

      // #15617 — the child went on and CONTAINED its failures. Those steps
      // live in the child's log, so until this slot existed the parent's fold
      // could not see them and a parent whose child lost a row read
      // `failed: 0` — the misreading the run-level `failed` was added to
      // prevent (commit 18d816a50), one level up. Rolled up here, it folds into this
      // node's `failures` and so into the run-level `failed`.
      //
      // Deliberately the SAME exit the three totals above already leave by, so
      // this adds one total to an existing rollup and decides nothing new
      // about which child outcomes reach it. (A `refused` child — the run
      // OUTCOME sense, an `end` node saying no — used to reach this exit as an
      // ordinary success; #18110 answered the open question this comment left
      // and gives it the arm below, which leaves by this same exit with the
      // same totals.)
      //
      // Absent, never zero: a child summary with no `failed` is a row recorded
      // before the count existed, and `0` would claim it was measured.
      const metrics = rolled && child.summary?.failed !== undefined
        ? { ...rolled, failures: child.summary.failed }
        : rolled;

      // Bare output variable (like the assignment node, the executor may write
      // directly to the parent variable map).
      if (outVar) variables.set(outVar, child.output ?? null);

      const rollup = {
        success: true as const,
        output: { output: child.output ?? null },
        ...(metrics ? { metrics } : {}),
        ...childRuns,
        // #32861 — the values the child's write steps did not store ride up
        // onto this step, so the parent's answer (`AutomationResult.droppedFields`)
        // tells the caller about a drop its delegated write met. Set by the
        // child's terminal success only, so a failed child carries none. So do
        // the records its steps were refused (`refusedWrites`).
        ...foldWriteReports([child]),
      };

      // [#18110] The child REFUSED — an `end` inside it declared
      // `outcome: 'refused'`, which is a successful evaluation that says NO.
      //
      // Until this arm existed every child status other than `paused` fell
      // through the success exit below, so the parent walked straight down this
      // node's out-edges, recorded `completed` and fired its OWN
      // `successMessage` over the child's refusal: the author got the opposite
      // of what they wrote, and fail-open — a refusing gate (approval,
      // eligibility, a precondition) that lets the run through is the one kind
      // of wrong nobody notices, because the flow finishes green.
      //
      // ⛔ NOT folded into the failure arm above. A refusal is not a failure:
      // it must not consume retry budget, must not be routable by a `fault`
      // edge, and must not be counted in `nodes[].failures` — all of which it
      // would inherit from `success: false`. `refuse` is the channel for
      // exactly this (`NodeExecutionResult.refuse`), and the engine throws its
      // signal only after this step and these `metrics` are already in the run
      // log — which is why the child's #4354 totals survive on the refusal path
      // instead of being lost to the unwind.
      //
      // The envelope is the success one PLUS the refusal, deliberately: the
      // child's output really was produced and the nodes before its refusing
      // `end` really ran, so withholding them here would make the parent's
      // answer depend on how the child ended rather than on what it did —
      // the same reasoning `finishRefusedRun` applies to a refused run's own
      // declared outputs.
      if (child.status === 'refused') {
        return { ...rollup, refuse: true, refusalMessage: child.refusalMessage };
      }

      return rollup;
    },
  });

  ctx.logger.info('[Subflow Node] 1 built-in node executor registered');
}
