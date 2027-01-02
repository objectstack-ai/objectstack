// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # QuickJS-backed ScriptRunner
 *
 * Implements `ScriptRunner` using `quickjs-emscripten` (pure-WASM, edge-safe).
 *
 * Responsibilities:
 * - L1 ExpressionBody — evaluated as a `return (<source>)` snippet.
 * - L2 ScriptBody    — wrapped in `(async (ctx) => { <source> })(ctx)` (hooks, jobs)
 *                      or `(async (input, ctx) => { <source> })(input, ctx)` (actions).
 * - Hard timeout via QuickJS interrupt handler.
 * - Capability gating — host-side `ctx.api`, `ctx.crypto`, `ctx.log` are only
 *   wired into the VM if the body declares the matching capability.
 * - Structured marshalling — JSON-serialisable values cross the VM boundary.
 *   Functions are exposed as host-resident proxies (the script calls
 *   `ctx.api.object('foo').count(...)` and the host method runs in node).
 *
 * Trade-offs:
 * - Per-invocation overhead is dominated by VM creation: every call instantiates
 *   a fresh **sync** WASM module via `newQuickJSWASMModule()` (no asyncify) and
 *   drops it on settle (see {@link QuickJSScriptRunner.execute}). Modules are
 *   deliberately NOT shared — no two running bodies share a memory, so a QuickJS
 *   heap bug can't reach another invocation's data (ADR-0102 D2/D4). A memory
 *   whose run ended in order is zeroed and serves a later run (`sandbox-memory.ts`).
 * - Budgeting is CPU-time, not wall-clock (ADR-0102 D1): the per-invocation
 *   `timeoutMs` bounds VM-active time (env defaults `OS_SANDBOX_HOOK_TIMEOUT_MS` /
 *   `OS_SANDBOX_ACTION_TIMEOUT_MS`; `OS_SANDBOX_WALL_CEILING_MS` the wall
 *   backstop), so host-await time and a nested hook's own run are not charged to
 *   the caller — the load flake that motivated this (framework#3259) cannot recur
 *   while a script is merely waiting on the host. Nor is the time in which the
 *   machine runs another process (`slice-clock.ts`).
 * - The VM is synchronous, so a body that computes holds its thread. A job's body
 *   may compute for minutes, so it runs on a worker thread of its own
 *   (`quickjs-job-worker-host.ts`); hooks and actions run on the caller's.
 * - A body's memory limit covers all the memory the body keeps, what the host
 *   hands in included (`body-memory.ts`). One block above it is refused, which a
 *   body may catch; a run that goes over in total ends with that same error.
 */

import {
  newQuickJSWASMModule,
  type QuickJSContext,
  type QuickJSDeferredPromise,
  type QuickJSHandle,
} from 'quickjs-emscripten';
import { resolveSandboxTimeoutMs, sandboxBusinessMessage, isEngineDuplicateRecordEnvelope, isNativeErrorName, INTERNAL_ERROR_MESSAGE } from '@objectstack/types';
import { runWithLockWaitLimit } from '@objectstack/core';
import type { ErrorCode } from '@objectstack/spec/api';
import type { HookBody, ScriptBody, ExpressionBody, HookBodyCapability } from '@objectstack/spec/data';
import { TransactionUnsupportedError, isUnlandedWriteRefusal, markHookTimeLimit } from '@objectstack/objectql';
import { INSTALL_BATCH_RECORDS, batchGlobals, readBatchWrites } from './batch-records.js';
import { SliceClock } from './slice-clock.js';
import { actionBodyFunctionExpression, hookBodyFunctionExpression } from '@objectstack/lint/runtime';
import type {
  ScriptContext,
  ScriptOrigin,
  ScriptResult,
  ScriptRunOptions,
  ScriptRunner,
} from './script-runner.js';
import {
  BODY_FILENAME,
  bodyErrorPositionOf,
  compileFrame,
  framesInBody,
  placeBody,
  rememberBodyErrorPosition,
  type BodyErrorPosition,
} from './body-error-position.js';
import { installSandboxIntl } from './sandbox-intl.js';
import { openHookResultCarry, type HookResultCarry } from './hook-result-carry.js';
import { isStoredWriteRefusal } from './stored-write-mark.js';
import { actionCrashMarker, isCalledByOther } from './action-crash-mark.js';
import { limitBodyMemory } from './body-memory.js';
import { maintainedSpanOf } from './maintained-span.js';
import { runJobInWorker } from './quickjs-job-worker-host.js';
import { SandboxMemoryPool, type CompiledWasm, type EngineLease } from './sandbox-memory.js';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const DEFAULT_HOOK_TIMEOUT_MS = 250;
const DEFAULT_ACTION_TIMEOUT_MS = 5000;
// [#21489] A job body whose job declares no `timeoutMs` gets the budget an
// action body gets. It is CPU time (ADR-0102 D1): the body's `ctx.api` awaits
// are not charged, so it bounds runaway script work, never a slow query. A job
// that needs more says so in `JobSchema.timeoutMs`, the one limit of a body job
// (uncapped, unlike `ScriptBody.timeoutMs`), which reaches this runner as
// `opts.timeoutMs` and wins. No env override, unlike the two above: those lift
// a floor on a loaded host for the per-request paths, and a job's own
// `timeoutMs` is already the declared place to state how long it needs.
const DEFAULT_JOB_TIMEOUT_MS = 5000;
// [#47329] A flow step's script gets what an action body gets: one step of a
// run, that nobody's write waits inside of. `ScriptBody.timeoutMs` raises it.
const DEFAULT_FLOW_TIMEOUT_MS = 5000;
const DEFAULT_MEMORY_MB = 32;
// Wall-clock backstop (ADR-0102 D1): the CPU budget bounds VM-active time, but a
// body parked forever on a host call that never settles burns no CPU — the
// interrupt handler can't fire while no VM code runs — so a separate, generous
// wall ceiling cuts it off. 30s matches the spec cap on `ScriptBody.timeoutMs`.
const DEFAULT_WALL_CEILING_MS = 30_000;
// [#45508] How long past its wall limit a run waits for its own commit. Nothing
// else ends one that never answers: a lock timeout covers waiting for a lock.
const COMMIT_WAIT_MS = 20_000;
// The floor of the time the `ctx.result` comparison may take at each end of a
// run. 5,000 records of 20 keys measure under 150 ms, so what this cuts off is a
// getter or a proxy that does not return; a body budget raised above it (a slow
// host) raises it too.
const RESULT_CARRY_BUDGET_MS = 2_000;
// [#23723] What the wrapper's reject handler records for a rejection no read
// can flatten (see REJECT_HANDLER), so the run still ends at once on the
// "threw" path instead of at the wall ceiling. A fixed sentence: it names no
// host detail and no stack, because there is nothing readable to name.
const UNREADABLE_REJECTION_SENTENCE = 'the script threw a value that could not be read';
// How the engine's own refusal of a block reads once flattened.
const OUT_OF_MEMORY = 'InternalError: out of memory';

// ADR-0102 D3: compile the engine's WebAssembly once per process and build every
// run's instance from that compiled `WebAssembly.Module`. Without this, every run
// re-read and re-compiled the .wasm, and every module object added its own
// external-memory accounting, which starts full V8 collections whose cost grows
// with the size of the host heap. `quickjs-runner.heap.bench.ts` measures it.
// The package compiles against lib ES2020 without DOM, which has no WebAssembly
// global; this names the one entry point used here (Node provides it).
export type { CompiledWasm };
declare const WebAssembly: { compile(bytes: Uint8Array): Promise<CompiledWasm> };
let compiledWasm: Promise<CompiledWasm | undefined> | undefined;
function compiledSandboxWasm(): Promise<CompiledWasm | undefined> {
  return (compiledWasm ??= (async () => {
    try {
      // Resolved from quickjs-emscripten's own location: the bytes of exactly the
      // release-sync build whose glue code RELEASE_SYNC carries.
      const fromQuickjs = createRequire(createRequire(import.meta.url).resolve('quickjs-emscripten'));
      const bytes = await readFile(fromQuickjs.resolve('@jitl/quickjs-wasmfile-release-sync/wasm'));
      return await WebAssembly.compile(bytes);
    } catch (err) {
      console.warn(
        `[sandbox] could not precompile the QuickJS WebAssembly (${err instanceof Error ? err.message : String(err)}); ` +
          'every sandboxed run will compile it again and take a new memory, which is slower and grows with the host heap. Hooks still run isolated.',
      );
      return undefined;
    }
  })());
}

/**
 * Take the engine code another thread compiled, so a job's worker does not
 * compile it again. Code only: the worker's runner has memories of its own (D2).
 */
export function adoptSandboxWasm(wasm: CompiledWasm | undefined): void {
  compiledWasm = Promise.resolve(wasm);
}

export interface QuickJSScriptRunnerOptions {
  /** Default per-invocation **CPU-time** budget for hooks (ms). */
  hookTimeoutMs?: number;
  /** Default per-invocation **CPU-time** budget for actions (ms). */
  actionTimeoutMs?: number;
  /**
   * Default per-invocation **CPU-time** budget for job bodies (ms), used only
   * when the job declares no `timeoutMs`. Default 5000.
   */
  jobTimeoutMs?: number;
  /** Default per-invocation **CPU-time** budget for the script of a flow step (ms). Default 5000. */
  flowTimeoutMs?: number;
  /**
   * Wall-clock ceiling (ms) — the backstop for a body stuck on a never-settling
   * host call. Effective ceiling is `max(this, cpuBudget)`, so it never cuts a
   * body that gets the processor to itself and is inside its CPU budget. Default
   * 30_000.
   */
  wallCeilingMs?: number;
  /** Default memory cap in MB. */
  memoryMb?: number;
}

/**
 * The host calls of one run: every deferred promise the VM was handed, kept so
 * the teardown can free the ones still pending, and what the pump loop sleeps on
 * while it waits for them.
 *
 * ## The wall limit and a commit
 *
 * [#45508] A run is stopped at its wall limit, but not while its own commit is
 * being carried out: stopped there, it would answer "timed out" for work that is
 * stored. It waits for the commit ({@link COMMIT_WAIT_MS} at most), and then the
 * body may run its last lines. Past the limit no other call is sent any more, a
 * commit included, so a run that asks for one is stopped with its transaction
 * still open, and the teardown rolls that back. {@link sendText} is the exception.
 */
class HostCalls extends Set<QuickJSDeferredPromise> {
  /** Ends the sleep in progress; `undefined` while the loop is not asleep. */
  private endSleep: (() => void) | undefined;
  /** Commits of this run the database has not answered yet. */
  private readonly commits = new Set<object>();
  /** The texts asked for after a commit that have not come yet. */
  private readonly texts = new Set<object>();
  /** A commit of this run was answered. */
  private committed = false;
  /** What the run waited for was answered, and the body has not run on yet. */
  private answered = false;
  /** The body asked for a call past the limit, and it was not sent. */
  askedPastLimit = false;

  constructor(private readonly wallDeadline: number) {
    super();
  }

  /** Carry out a call of the body. Past the wall limit it is not sent, and the run ends. */
  send(call: () => Promise<void>): void {
    if (Date.now() > this.wallDeadline) this.askedPastLimit = true;
    else void call();
  }

  /**
   * Carry out `ctx.text`. After the run's own commit it is sent past the limit
   * too, and waited for as the commit is: it reads the catalogue and writes
   * nothing, and what was done, in the user's language, is what such a body
   * answers last. `call` calls `onAnswer` when the body is given the text.
   */
  sendText(call: (onAnswer: () => void) => Promise<void>): void {
    if (!this.committed) return this.send(() => call(() => {}));
    this.texts.add(call);
    void call(() => {
      this.texts.delete(call);
      this.answered = true;
    });
  }

  /** The commit of a transaction this run opened goes out. The function answered is called when the body is given its outcome. */
  commitSent(): () => void {
    const commit = {};
    this.commits.add(commit);
    return () => {
      this.commits.delete(commit);
      this.committed = true;
      this.answered = true;
    };
  }

  get commitUnderWay(): boolean {
    return this.commits.size > 0;
  }

  /** The body has run on after the answer, as far as it comes without another call. */
  ranLastLines(): void {
    this.answered = false;
  }

  /** Is the run over its wall limit, with nothing left to wait for? */
  isOver(): boolean {
    const now = Date.now();
    if (this.commitUnderWay) return now > this.wallDeadline + COMMIT_WAIT_MS;
    if (this.askedPastLimit) return true;
    if (this.answered) return false;
    return now > this.wallDeadline + (this.texts.size > 0 ? COMMIT_WAIT_MS : 0);
  }

  /**
   * The run is over: an answer that comes from now on is dropped, before
   * anything of it reaches the VM. The call itself goes on, and a write that was
   * sent is not undone. Asked of the run, never of the context (`vm.alive`).
   */
  ended = false;

  override add(deferred: QuickJSDeferredPromise): this {
    void deferred.settled.then(() => this.endSleep?.());
    return super.add(deferred);
  }

  /**
   * [#44391] Resolves when a host call settles, or after `ms`, whichever is first.
   *
   * A call that settled before the sleep began needs no memory here: settling
   * queues its VM job, and the loop runs the queued jobs and goes to sleep in
   * one synchronous stretch, so no call can settle between the two unseen.
   */
  sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const wake = (): void => {
        clearTimeout(timer);
        this.endSleep = undefined;
        resolve();
      };
      const timer = setTimeout(wake, ms);
      this.endSleep = wake;
    });
  }
}

/** What one run of a body is given. */
interface BodyRun {
  isExpression: boolean;
  source: string;
  capabilities: HookBodyCapability[];
  timeoutMs: number;
  memoryMb: number;
  ctx: ScriptContext;
  origin: ScriptOrigin;
  resultChange?: ScriptRunOptions['resultChange'];
}

/**
 * Runs hook, action and job bodies in QuickJS. Make one per kernel: its runs take
 * turns in its memories, so a runner shared by two environments would let a
 * memory pass between them (ADR-0102 D2).
 */
export class QuickJSScriptRunner implements ScriptRunner {
  private opts: Required<QuickJSScriptRunnerOptions>;
  /** The memories this runner's runs take turns in. */
  private readonly memories = new SandboxMemoryPool();
  /**
   * The bodies already told that their `ctx.api.transaction` opened none: once
   * each, since a hook may run for every record of a large write. A job on its
   * worker thread has a runner of its own, so it is told once per run.
   */
  private readonly toldNoTransaction = new Set<string>();

  constructor(opts: QuickJSScriptRunnerOptions = {}) {
    // Precedence for the per-invocation timeout default: an explicit constructor
    // option wins; else the deployment's `OS_SANDBOX_{HOOK,ACTION}_TIMEOUT_MS`
    // env override (so a loaded/slow host — e.g. an oversubscribed CI runner —
    // can raise the floor without a code change, framework#3259); else the
    // built-in default. `resolveSandboxTimeoutMs` returns the built-in fallback
    // untouched when the env var is unset, so default behaviour is unchanged.
    this.opts = {
      hookTimeoutMs: opts.hookTimeoutMs ?? resolveSandboxTimeoutMs('hook', DEFAULT_HOOK_TIMEOUT_MS),
      actionTimeoutMs: opts.actionTimeoutMs ?? resolveSandboxTimeoutMs('action', DEFAULT_ACTION_TIMEOUT_MS),
      jobTimeoutMs: opts.jobTimeoutMs ?? DEFAULT_JOB_TIMEOUT_MS,
      flowTimeoutMs: opts.flowTimeoutMs ?? DEFAULT_FLOW_TIMEOUT_MS,
      wallCeilingMs: opts.wallCeilingMs ?? resolveSandboxTimeoutMs('wallCeiling', DEFAULT_WALL_CEILING_MS),
      memoryMb: opts.memoryMb ?? DEFAULT_MEMORY_MB,
    };
  }

  async evalExpression(
    body: ExpressionBody,
    ctx: ScriptContext,
    opts: ScriptRunOptions,
  ): Promise<ScriptResult> {
    return this.execute({
      isExpression: true,
      source: body.source,
      capabilities: [],
      timeoutMs: this.resolveTimeout(opts, undefined),
      memoryMb: this.opts.memoryMb,
      ctx,
      origin: opts.origin,
    });
  }

  async runScript(
    body: ScriptBody,
    ctx: ScriptContext,
    opts: ScriptRunOptions,
  ): Promise<ScriptResult> {
    return this.execute({
      isExpression: false,
      source: body.source,
      // `ScriptBody` is the AUTHOR state since ADR-0122 and `capabilities` carries
      // `.default([])`, so the runner states that default rather than passing
      // `undefined` into a Set constructor typed for an array.
      capabilities: body.capabilities ?? [],
      timeoutMs: this.resolveTimeout(opts, body.timeoutMs),
      memoryMb: body.memoryMb ?? this.opts.memoryMb,
      ctx,
      origin: opts.origin,
      resultChange: opts.resultChange,
    });
  }

  run(body: HookBody, ctx: ScriptContext, opts: ScriptRunOptions): Promise<ScriptResult> {
    return body.language === 'expression'
      ? this.evalExpression(body, ctx, opts)
      : this.runScript(body, ctx, opts);
  }

  async dispose(): Promise<void> {
    /* no-op — runtimes are per-invocation in v1 */
  }

  /**
   * Resolve the effective per-invocation timeout.
   *
   * The engine default (`hookTimeoutMs` / `actionTimeoutMs`) is a FALLBACK used
   * only when the caller supplies no explicit timeout — it is NOT a hard
   * ceiling. Whichever explicit timeout the caller *did* supply wins: the body's
   * own `timeoutMs` (the spec permits up to 30_000ms — see `ScriptBody.timeoutMs`)
   * and/or an enclosing hook/action timeout passed via `opts.timeoutMs`; when
   * both are present the smaller wins, matching the spec's "smaller of this and
   * the enclosing hook/action timeout wins".
   *
   * Previously the default was folded straight into `Math.min(...)`, so for
   * hooks — whose default is 250ms — it *always* dominated: a body that declared
   * `timeoutMs: 5000` to give a legitimate nested cross-object write room to
   * settle was silently clamped back to 250ms and killed mid-flight. That made
   * the spec's `ScriptBody.timeoutMs` a declared-but-unenforced knob for hooks
   * and pushed template authors toward denormalized rollup workarounds (#1867).
   */
  private resolveTimeout(opts: ScriptRunOptions, bodyTimeoutMs: number | undefined): number {
    // One default per origin kind, spelled per kind rather than as a
    // hook-or-else branch: a job body falling into the action branch would have
    // read the action's env override as its own (#21489).
    const def =
      opts.origin.kind === 'hook'
        ? this.opts.hookTimeoutMs
        : opts.origin.kind === 'job'
          ? this.opts.jobTimeoutMs
          : opts.origin.kind === 'flow'
            ? this.opts.flowTimeoutMs
            : this.opts.actionTimeoutMs;
    const explicit = [opts.timeoutMs, bodyTimeoutMs].filter((n): n is number => typeof n === 'number');
    return explicit.length > 0 ? Math.min(...explicit) : def;
  }

  private async execute(args: BodyRun): Promise<ScriptResult> {
    // A job may compute for minutes, so its body runs off this thread. No worker
    // here (`undefined`, said once at `warn`): it runs below, as every body does.
    if (args.origin.kind === 'job') {
      const { ctx, ...run } = args;
      const result = await runJobInWorker({ ...run, wallCeilingMs: this.opts.wallCeilingMs }, ctx, compiledSandboxWasm);
      if (result) return result;
    }

    // Each invocation gets its OWN WebAssembly instance via newQuickJSWASMModule()
    // — the sync release variant, no asyncify (ADR-0102 D2) — in a memory no other
    // running body reaches, so a QuickJS heap bug can't reach another invocation's
    // marshalled data (D4). The memory may have served an earlier run of this
    // runner; `sandbox-memory.ts` states what it is put through first. Asyncify was
    // dropped because nothing suspends the WASM stack anymore: host calls are
    // deferred QuickJS promises drained by the pump loop, never
    // `newAsyncifiedFunction`.
    const wasm = await compiledSandboxWasm();
    const lease = this.memories.lease(wasm);
    const mod = await newQuickJSWASMModule(lease.variant);
    const start = Date.now();
    const wallCeiling = Math.max(this.opts.wallCeilingMs, args.timeoutMs);
    // [#44798] What the body asks of the database gives up a lock in time for this
    // run to answer inside its limit, and is not carried out after the answer.
    return runWithLockWaitLimit(start + wallCeiling, () => this.executeIn(mod, lease, args, start, wallCeiling));
  }

  /** One run in its own module, begun at `start` and cut off `wallCeiling` later. */
  private async executeIn(
    mod: Awaited<ReturnType<typeof newQuickJSWASMModule>>,
    lease: EngineLease,
    args: BodyRun,
    start: number,
    wallCeiling: number,
  ): Promise<ScriptResult> {
    // The runtime is made apart from the context, so that `vm.dispose()` does not
    // free it (see the end of this method): `mod.newContext()` would tie the two.
    const runtime = mod.newRuntime();
    const vm = runtime.newContext();
    runtime.setMemoryLimit(args.memoryMb * 1024 * 1024);
    runtime.setMaxStackSize(512 * 1024);
    const memory = limitBodyMemory(mod, vm, args.memoryMb);

    // Budget accounting (ADR-0102 D1). `args.timeoutMs` is a CPU-time budget: the
    // sum of VM-active slices (the initial eval + each `executePendingJobs`), NOT
    // wall clock. Idle pump yields, host-promise settle time, and nested-hook
    // execution (which runs host-side while this VM is parked) are excluded — so a
    // slow/loaded host or a deep nested-write chain no longer trips the budget
    // while the script is merely waiting. A separate wall ceiling bounds a body
    // stuck forever on a host call that never settles.
    const cpuBudget = args.timeoutMs;
    const wallDeadline = start + wallCeiling;
    let cpuMs = 0; // sum of completed VM slices
    // Begun here and not at the first real slice: the interrupt handler also asks
    // it during `installCtx`, whose steps are charged to the body.
    const slice = new SliceClock();
    // The wall ceiling passed while the body computed, so it was not waiting.
    let stoppedComputing = false;
    // Set while the runner's own code runs in the VM on a budget of its own (the
    // `ctx.result` comparison): the body's budget is then neither read nor spent.
    let ownDeadline: number | undefined;
    // The runner's own setup runs on the body's limit. `cut` is the limit's error
    // once it stopped a step of the setup. The step cannot tell: one throws a
    // message of its own, another goes on without the value it was marshalling.
    const setup: { running: boolean; cut: SandboxError | null } = { running: true, cut: null };
    // Every host call hands the VM a `vm.newPromise()` deferred; the newPromise
    // contract requires each be `dispose()`d. On the settled path the runner
    // already lets them go; one still pending (a timed-out never-settling host
    // call) is a survivor. We track them and dispose any survivors in the
    // finally, before `vm.dispose()`.
    const deferreds = new HostCalls(wallDeadline);
    // Shared, per-invocation transaction state. `ctx.api.transaction(fn)` opens
    // it (routing subsequent ctx.api ops through the tx-scoped context) and
    // closes it on commit/rollback. The execute() finally consults it to roll
    // back a transaction the body left open (threw mid-tx, or timed out before
    // its commit/rollback settled).
    // [#46713] An action that a handler or a hook runs cannot say "nothing was
    // saved" to a door: its caller may have written before it.
    const calledByOther = isCalledByOther(args.ctx);
    const txState: TxState = {
      api: null, handle: null, open: false, owned: true, wrote: false, stored: calledByOther, askedInside: false, mayBeStored: calledByOther,
    };

    // Fires only while VM code runs, so `slice.charge()` is the in-flight slice;
    // added to finished `cpuMs` it is total CPU. Cuts a runaway synchronous loop
    // the instant the CPU budget (or the wall ceiling) is exceeded.
    runtime.setInterruptHandler(() => {
      if (memory.over) return true;
      if (ownDeadline !== undefined) return Date.now() > ownDeadline;
      const inFlight = slice.charge(cpuBudget - cpuMs);
      if (cpuMs + inFlight <= cpuBudget) {
        if (!deferreds.isOver()) return false;
        stoppedComputing = true;
      }
      if (setup.running) {
        // Charged here: no step of the setup adds its own slice to `cpuMs`.
        cpuMs += inFlight;
        slice.begin();
        setup.cut ??= budgetError(0);
      }
      return true;
    });
    // Map a settled-VM state to the right budget error, or null if the body is
    // simply still progressing. Callers add the just-run slice to `cpuMs` first,
    // so `cpuMs` here is inclusive.
    //
    // An ACTION's timeout carries a caller sentence naming the action and its
    // limit ({@link actionTimeoutSentence}) and a code that says whether what it
    // wrote may be stored ({@link actionTimeoutAnswer}); a hook's or a job's does
    // not, and keeps the bare fault every door answers with the sanitised 500. Each
    // construction keeps its message a literal template, which is what the core
    // sandbox-fault census renders. The action's is marked as the runner's own
    // fault ({@link isRunnerOwnFault}), so an action's refusal catalogue passes
    // it through rather than reading its sentence as the body's code-less throw.
    const budgetError = (pumps: number): SandboxError | null => {
      if (cpuMs > cpuBudget) {
        if (args.origin.kind === 'action') {
          return markRunnerOwnFault(new SandboxError(
            `action '${args.origin.name}' exceeded CPU budget of ${cpuBudget}ms (after ${pumps} pump iterations)`,
            actionTimeoutSentence(args.origin.name, cpuBudget, false, txState.mayBeStored),
            actionTimeoutAnswer(txState.mayBeStored),
          ));
        }
        return markHookTimeLimit(new SandboxError(
          `${args.origin.kind} '${args.origin.name}' exceeded CPU budget of ${cpuBudget}ms (after ${pumps} pump iterations)`,
        ));
      }
      if (deferreds.isOver()) {
        if (deferreds.commitUnderWay) {
          if (args.origin.kind === 'action') {
            return markRunnerOwnFault(new SandboxError(
              `action '${args.origin.name}' exceeded wall-clock ceiling of ${wallCeiling}ms and its commit did not answer in the time it was given after that, so it is not known whether its work is stored`,
              unknownCommitSentence(args.origin.name, wallCeiling),
              actionTimeoutAnswer(true),
            ));
          }
          return markHookTimeLimit(new SandboxError(
            `${args.origin.kind} '${args.origin.name}' exceeded wall-clock ceiling of ${wallCeiling}ms and its commit did not answer in the time it was given after that, so it is not known whether its work is stored`,
          ));
        }
        const waiting = stoppedComputing ? '' : ' while awaiting host calls';
        if (args.origin.kind === 'action') {
          return markRunnerOwnFault(new SandboxError(
            `action '${args.origin.name}' exceeded wall-clock ceiling of ${wallCeiling}ms${waiting} (after ${pumps} pump iterations)`,
            actionTimeoutSentence(args.origin.name, wallCeiling, !stoppedComputing, txState.mayBeStored),
            actionTimeoutAnswer(txState.mayBeStored),
          ));
        }
        return markHookTimeLimit(new SandboxError(
          `${args.origin.kind} '${args.origin.name}' exceeded wall-clock ceiling of ${wallCeiling}ms${waiting} (after ${pumps} pump iterations)`,
        ));
      }
      return null;
    };

    // [#46713] An action whose own code crashed says so to the actions door, with
    // what is known of its writes (`action-crash-mark.ts`).
    const crash = actionCrashMarker(args.origin, !calledByOther, () => txState.mayBeStored);

    // [#23702] The L2 body's OWN promise — the wrapper's completion value. The
    // pump loop reads its rejection reason to ask whether the body let an
    // engine refusal leave unchanged ({@link relayedEngineRefusal}). Held, so
    // it is disposed in the finally, before `vm.dispose()`.
    let bodyPromise: QuickJSHandle | undefined;
    // The encoder a data call's query argument crosses through; disposed with
    // the other handles below, before the context.
    let crossing: QueryArgumentCrossing | undefined;
    // An `after*` hook's `ctx.result`: shown through the comparison that carries
    // the body's change back (`hook-result-carry.ts`), never as a plain copy.
    let resultCarry: HookResultCarry | undefined;

    try {
      // Every step that runs before the body belongs in here: when the limit stops
      // one, the run ends with the limit's message, whatever the step made of it. A
      // step that fails for another reason keeps its own message.
      try {
        crossing = openQueryArgumentCrossing(vm);
        this.installCtx(
          vm, args.resultChange ? { ...args.ctx, result: undefined } : args.ctx,
          new Set(args.capabilities), args.origin, txState, deferreds, crossing,
        );
        if (args.resultChange) {
          const ctxH = vm.getProp(vm.global, '__ctx');
          try {
            resultCarry = openHookResultCarry(vm, ctxH, args.ctx.result, {
              offBodyBudget(run) {
                ownDeadline = Date.now() + Math.max(RESULT_CARRY_BUDGET_MS, cpuBudget);
                try {
                  return run();
                } finally {
                  ownDeadline = undefined;
                  slice.begin();
                }
              },
              allowExtraMemory: (bytes) => {
                runtime.setMemoryLimit(args.memoryMb * 1024 * 1024 + bytes);
                memory.allowExtra(bytes);
              },
              faultMark: SANDBOX_FAULT_PROP,
              refusal: (reason) => new SandboxError(
                `${args.origin.kind} '${args.origin.name}' changed ctx.result, but the change cannot be carried back: ${reason}. `
                  + 'The caller gets this error rather than an answer without the change.',
              ),
            });
          } finally {
            ctxH.dispose();
          }
        }
        // [#28898] `Intl.DateTimeFormat`, host-backed through plain values only.
        // Every body kind runs through here, so hooks, actions and jobs share one
        // global set (see `sandbox-intl.ts`).
        installSandboxIntl(vm);
      } catch (err) {
        if (!setup.cut) throw err;
      }
      setup.running = false;
      if (setup.cut) throw setup.cut;

      // L1 expressions are pure-sync: evaluate and read __result.
      if (args.isExpression) {
        const wrapped = `globalThis.__result = JSON.stringify((function(){ return (${args.source}); })());`;
        slice.begin();
        const result = memory.runBody(() => crash.watch(() => vm.evalCode(wrapped)));
        cpuMs += slice.charge();
        if (result.error) {
          const budget = budgetError(0);
          if (budget) {
            result.error.dispose();
            throw budget;
          }
          const err = vm.dump(result.error);
          result.error.dispose();
          throw crash.mark(new SandboxError(
            `${args.origin.kind} '${args.origin.name}' threw: ${formatErr(err)}`,
            userFacingMessage(formatErr(err)),
          ));
        }
        result.value.dispose();
        const resH = vm.getProp(vm.global, '__result');
        const resStr = vm.dump(resH);
        resH.dispose();
        memory.settle();
        const value = resStr === undefined || resStr === null || resStr === 'null'
          ? undefined
          : safeJsonParse(resStr);
        return { value, durationMs: Date.now() - start };
      }

      // L2 scripts: wrap as async IIFE and use a side-channel + pump loop.
      // Each pump iteration:
      //   1. yield to the host event loop (lets host promises settle)
      //   2. drain QuickJS pending jobs (advances the .then chain)
      //   3. read __result/__error from the VM
      // `__error` stays EXACTLY the flattened `<name>: <message>` string it has
      // always been — it is what the SandboxError message/innerMessage are built
      // from, and every existing consumer reads it. `__errorInfo` is a strictly
      // additive side-channel carrying the structured bits
      // (SANDBOX_ERROR_PASSTHROUGH) that the flattening discards, so a record
      // `ValidationError` keeps its `fields[]` on the way back out to the host.
      // [#22588] `__errorRefusal` is the third channel, and as additive as the
      // second: a NESTED refusal's sentence, relayed only when the body
      // re-threw that error unchanged (see SANDBOX_REFUSAL_PROP).
      //
      // [#23718] A thrown value that is NOT an `Error` — the plain
      // `{ code, message }` object metadata app bodies throw — has no class
      // name, so `<name>: <message>` flattened it to `undefined: <message>`,
      // and with no `message` `String(e)` gave `[object Object]`; both became
      // the `innerMessage` every door serves as the caller's sentence. Such a
      // value is flattened under the default name `Error` (the one
      // `userFacingMessage` strips), so its `message` is the sentence byte for
      // byte; a `name` on it is a field, never a frame. With no usable
      // `message` and no `toString` of its own, the sentence is
      // `INTERNAL_ERROR_MESSAGE`, what every door answers for a fault with no
      // business message. `code` and the rest still ride `__errorInfo`. An
      // `Error`, a primitive, and a value whose reads throw keep the
      // flattening below unchanged.
      //
      // [#23723] …and every rejection is RECORDED, even one no read can
      // flatten. The pump loop ends the run only when `__error` is a
      // non-empty string; a `message` getter that throws, a null-prototype
      // object whose `String()` throws, or a read that yields `''`
      // (`throw ''`) used to leave it unset or empty, so the run waited out
      // the wall-clock ceiling and every door answered a `500` naming no
      // refusal. Such a value is recorded as the fixed
      // {@link UNREADABLE_REJECTION_SENTENCE} instead, through the same
      // "threw" path as any other rejection. It names no host detail and no
      // stack. Every value a read can flatten keeps its flattening byte for
      // byte: the fallback expression is unchanged, only guarded.
      const REJECT_HANDLER =
        `function(e){
              var flat;
              try {
                if (e !== null && typeof e === 'object' && !(e instanceof Error)) {
                  var m = e.message;
                  if (typeof m === 'string' && m.trim() !== '') flat = 'Error: ' + m;
                  else {
                    var s = String(e);
                    flat = (s !== '' && s !== Object.prototype.toString.call(e)) ? s : ${JSON.stringify(`Error: ${INTERNAL_ERROR_MESSAGE}`)};
                  }
                }
              } catch (_) { flat = undefined; }
              try {
                if (flat === undefined) flat = (e && e.message) ? (e.name + ': ' + e.message) : String(e);
              } catch (_) { flat = undefined; }
              globalThis.__error = (typeof flat === 'string' && flat !== '') ? flat : ${JSON.stringify(`Error: ${UNREADABLE_REJECTION_SENTENCE}`)};
              try {
                var __refusalParams;
                try { __refusalParams = (e && e.params !== undefined) ? JSON.parse(JSON.stringify(e.params)) : undefined; } catch (_) { __refusalParams = undefined; }
                var __refusalReasons, __hasReasons = false;
                try { __hasReasons = !!e && e.reasons !== undefined; __refusalReasons = __hasReasons ? JSON.parse(JSON.stringify(e.reasons)) : undefined; } catch (_) { __refusalReasons = null; }
                globalThis.__errorInfo = (e && (e.code || e.fields || e.status || e.userMessage || e['${SANDBOX_FAULT_PROP}']))
                  ? JSON.stringify({ code: e.code, fields: e.fields, status: e.status, userMessage: e.userMessage, sandboxFault: e['${SANDBOX_FAULT_PROP}'] === true, reason: typeof e.reason === 'string' ? e.reason : undefined, params: __refusalParams, hasReasons: __hasReasons || undefined, reasons: __hasReasons ? (__refusalReasons === undefined ? null : __refusalReasons) : undefined })
                  : undefined;
              } catch (_) { globalThis.__errorInfo = undefined; }
              try {
                globalThis.__errorRefusal = (e && typeof e['${SANDBOX_REFUSAL_PROP}'] === 'string' && e.message === e['${SANDBOX_REFUSAL_OF_PROP}'])
                  ? e['${SANDBOX_REFUSAL_PROP}']
                  : undefined;
              } catch (_) { globalThis.__errorRefusal = undefined; }
              try {
                globalThis.__errorFromHost = (e && typeof e['${SANDBOX_HOST_ERROR_OF_PROP}'] === 'string'
                  && e['${SANDBOX_HOST_ERROR_OF_PROP}'] === JSON.stringify([e.message, typeof e.code === 'string' ? e.code : null]))
                  ? true
                  : undefined;
              } catch (_) { globalThis.__errorFromHost = undefined; }
              try { globalThis.__errorStack = e.stack; } catch (_) { globalThis.__errorStack = undefined; }
            }`;
      // A job body takes the hook's `(ctx)` wrapper (#21489): it has no input to
      // hand in as a first parameter, and `JobSchema.body` documents `ctx` as
      // the whole surface. Only an action body is `(input, ctx)`.
      //
      // Both wrappers come from `@objectstack/lint/runtime`:
      // `hookBodyFunctionExpression` (hooks, jobs) and
      // `actionBodyFunctionExpression`, the expressions the author-time rules
      // `hook-body-does-not-compile` / `job-body-does-not-compile` and
      // `action-body-does-not-compile` compile a body inside, so the check and
      // the run cannot disagree about a wrapper. ⛔ Never spell either inline
      // here again.
      //
      // [#23702] `SETTLE` attaches the same two handlers the bare `.then(…)`
      // did and hands back the BODY's own promise as the script's completion
      // value, so the host holds that promise ({@link relayedEngineRefusal}
      // reads its rejection reason). The arrow is evaluated before the body is
      // called and is no binding the body can name; the body source stays on
      // the wrapper's second line.
      const SETTLE = '((p, onOk, onErr) => (p.then(onOk, onErr), p))';
      const wrapped = args.origin.kind !== 'action'
        ? `globalThis.__result = undefined; globalThis.__error = undefined; globalThis.__errorInfo = undefined; globalThis.__errorRefusal = undefined; globalThis.__errorFromHost = undefined;
            ${SETTLE}(${hookBodyFunctionExpression(args.source)}(globalThis.__ctx),
              function(v){ globalThis.__result = JSON.stringify(v === undefined ? null : v); },
              ${REJECT_HANDLER}
            );`
        : `globalThis.__result = undefined; globalThis.__error = undefined; globalThis.__errorInfo = undefined; globalThis.__errorRefusal = undefined; globalThis.__errorFromHost = undefined;
            ${SETTLE}(${actionBodyFunctionExpression(args.source)}(globalThis.__input, globalThis.__ctx),
              function(v){ globalThis.__result = JSON.stringify(v === undefined ? null : v); },
              ${REJECT_HANDLER}
            );`;

      // Where the body failed is remembered beside the error for the log, never
      // put on it (`body-error-position.ts`). A body stopped at its budget has no
      // place: the engine names the start of the function, not the running line.
      const located = <E>(err: E, stack: unknown, framesOf = framesInBody): E => {
        const { kind, name } = args.origin;
        const placement = placeBody(wrapped, kind === 'action' ? actionBodyFunctionExpression : hookBodyFunctionExpression, args.source);
        rememberBodyErrorPosition(err, { kind, name, frames: framesOf(stack, placement) });
        return err;
      };

      slice.begin();
      const evalRes = memory.runBody(() => crash.watch(() => vm.evalCode(wrapped, BODY_FILENAME)));
      cpuMs += slice.charge();
      if (evalRes.error) {
        const budget = budgetError(0);
        if (budget) {
          evalRes.error.dispose();
          throw budget;
        }
        const err = vm.dump(evalRes.error);
        evalRes.error.dispose();
        if (isCompileFailure(err)) {
          throw located(bodyCompileFailure(args.origin, formatErr(err)), err.stack, compileFrame);
        }
        throw located(crash.mark(new SandboxError(
          `${args.origin.kind} '${args.origin.name}' threw: ${formatErr(err)}`,
          userFacingMessage(formatErr(err)),
        )), err?.stack);
      }
      bodyPromise = evalRes.value;

      // Drive the script's async continuations to completion. Each iteration
      // yields to the host event loop (so in-flight host promises settle and
      // resolve their VM-side deferred handles) and then drains the QuickJS job
      // queue. Two bounds apply (ADR-0102 D1): the CPU budget (VM-active time,
      // via `budgetError` below) and the wall ceiling. A slow but progressing
      // script — many sequential host writes, or one write that synchronously
      // drives a downstream record-change automation — burns little CPU per pump
      // and must be allowed to finish; a stuck / never-settling host call (the
      // interrupt handler can't fire while we are parked on a host promise) is
      // cut off by the wall ceiling, which this loop's `budgetError` checks.
      // The previous fixed `pumps < 1000` cap fired in ~tens of ms on legitimate
      // work and surfaced as "did not resolve after 1000 pump iterations".
      // Adaptive idle backoff (#3233): while the script is progressing we pump
      // on setImmediate (near-zero latency); once it is only *waiting* on an
      // in-flight host promise — 0 VM jobs executed per pump — we ramp the yield
      // up to a small capped setTimeout instead of spinning setImmediate
      // ~200k×/s doing nothing. Any executed job (a settled host call, a resumed
      // continuation) resets the fast path, so sequential host calls and
      // multi-turn work keep their low latency; only a genuinely idle wait backs
      // off, and by at most IDLE_BACKOFF_CAP_MS.
      //
      // [#44391] The host call that settles ends the sleep ({@link HostCalls.sleep}),
      // so its answer does not wait for the timer: a database call of 2 to 5 ms
      // used to cost the body the rest of the current sleep as well. The timer
      // stays: it is what brings a call that never settles back to `budgetError`.
      const FAST_PUMPS = 4;
      const IDLE_BACKOFF_CAP_MS = 8;
      let pumps = 0;
      let idle = 0;
      for (;;) {
        // Yield to the host event loop so in-flight host promises can settle.
        if (idle < FAST_PUMPS) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        } else {
          const backoffMs = Math.min(IDLE_BACKOFF_CAP_MS, 1 << Math.min(idle - FAST_PUMPS, 3));
          await deferreds.sleep(backoffMs);
        }

        slice.begin();
        const pending = memory.runBody(() => crash.watch(() => runtime.executePendingJobs()));
        cpuMs += slice.charge();
        if (pending.error) {
          // An interrupt (CPU budget / wall ceiling hit mid-slice) surfaces here
          // as an error too — map it to the clean budget message rather than
          // dumping `InternalError: interrupted`.
          const budget = budgetError(pumps);
          if (budget) {
            pending.error.dispose();
            throw budget;
          }
          const err = vm.dump(pending.error);
          pending.error.dispose();
          throw located(crash.mark(new SandboxError(
            `${args.origin.kind} '${args.origin.name}' threw: ${formatErr(err)}`,
            userFacingMessage(formatErr(err)),
          )), err?.stack);
        }

        // First, for the body may have ended without awaiting a call that was not sent.
        const unsent = deferreds.askedPastLimit ? budgetError(pumps) : null;
        if (unsent) throw unsent;
        const errH = vm.getProp(vm.global, '__error');
        const errStr = vm.dump(errH);
        errH.dispose();
        if (errStr) {
          // An interrupt (CPU budget / wall ceiling) raised inside the async body
          // rejects its promise, surfacing here as __error rather than
          // pending.error — map it to the budget message instead of the raw
          // "InternalError: interrupted".
          const budget = budgetError(pumps);
          if (budget) throw budget;
          const stack = readErrorStack(vm);
          const info = readErrorInfo(vm);
          // [#4431] A SANDBOX fault that crossed `__error` — an unavailable
          // `ctx.api`, a marshalling failure, any other host-side fault thrown
          // synchronously inside a host function. It is not an outcome the body
          // chose to report, so it gets neither the `<kind> '<name>' threw:`
          // wrapper (nothing threw — the sandbox refused) nor an
          // `innerMessage` (there is no business message; `SandboxError`'s own
          // contract says so). Leaving `innerMessage` unset is what makes the
          // #3951 contract hold: the dispatcher's classifier reads its absence
          // as a CRASH and answers 500 through `errorFromThrown`, instead of
          // the 400 a denial used to get — and the client sees the capability
          // text without the `SandboxError: ` debug prefix.
          // [#26903/#26965] A capability denial does not arrive here, whatever
          // the body's origin: it crosses as a coded refusal
          // (`throwCapabilityDenial`) and takes the relay below like a body's
          // own coded throw.
          // The refusal of a stored write a nested hook raised is one as well, and
          // leaves as itself when the body passes it on.
          if (info?.sandboxFault) {
            throw relayedEngineRefusal(vm, bodyPromise) ?? located(new SandboxError(withoutSandboxErrorPrefix(String(errStr))), stack);
          }
          // [#23702] The body let an ENGINE refusal leave unchanged — the very
          // error a host call rejected with, nothing that crosses the VM
          // rewritten — so what leaves this runner is the engine's own error,
          // not a `SandboxError` speaking its code. Every door keys that class
          // by its declared contract and answers it with the ruled wire
          // spelling; a body that threw its own error carrying the code is
          // never matched here and keeps the relay below.
          const engineRefusal = relayedEngineRefusal(vm, bodyPromise);
          if (engineRefusal !== undefined) throw located(engineRefusal, stack);
          // [#17265] The `.message` wrapper keeps the WHOLE flattened chain for
          // the log — `action 'x' threw: SandboxError: hook 'g' threw: <msg>`
          // names every frame that refused. The client-facing sentence drops the
          // inner `SandboxError: ` token by the same rule the fault branch above
          // applies: the VM's name prefix is a debug artefact and never reached
          // the wire before a nested refusal stopped being classified as a
          // fault.
          //
          // [#22588] …and the client-facing sentence of a NESTED refusal is
          // the nested body's own sentence, relayed across the hop
          // (SANDBOX_REFUSAL_PROP) — never the `hook 'g' threw: Error: …`
          // wrapper the VM error carried, which #17265 left in place on
          // purpose ("moves the STATUS, not the sentence") and which every
          // door then served verbatim as the author's words.
          const relayed = readRelayedRefusal(vm);
          const thrown = new SandboxError(
            `${args.origin.kind} '${args.origin.name}' threw: ${errStr}`,
            lostLockSentence(vm, args.origin, txState, info)
              ?? relayed
              ?? refusalSentence(userFacingMessage(withoutSandboxErrorPrefix(String(errStr))), info),
            info,
          );
          if (relayed !== undefined) relayedRefusals.add(thrown);
          // [#26170] …and an error a HOST call raised that the body let leave
          // unchanged is remembered as such, so a hook's refusal catalogue
          // answers only the body's own throws (`isHostRelayedSandboxError`).
          if (readErrorFromHost(vm)) hostRelayedErrors.add(thrown);
          else crash.mark(thrown);
          // [#33214] …and the refusal address the body's throw named beside its
          // code (`reason`, `params`), for a hook's refusal catalogue.
          const address = readRefusalAddress(vm);
          if (address !== undefined) refusalAddresses.set(thrown, address);
          throw located(thrown, stack);
        }

        const resH = vm.getProp(vm.global, '__result');
        const resStr = vm.dump(resH);
        resH.dispose();
        if (resStr !== undefined && resStr !== null) {
          const value = resStr === 'null' ? undefined : safeJsonParse(resStr);
          // Capture mutated ctx.input so the host can write through.
          const mutatedRecords = args.ctx.records && readBatchWrites(vm, args.ctx.records.length, () => new SandboxError(
            `${args.origin.kind} '${args.origin.name}' ran, but what it did to ctx.records cannot be read back.`,
          ));
          const mutatedInput = mutatedRecords ? undefined : readCtxInputJson(vm);
          // …and, on the hook path, WHICH of those keys the body actually
          // wrote (commit 84199cb87), so the write-back carries the body's own key set
          // rather than re-asserting the whole dump onto the engine's payload.
          const mutatedInputKeys =
            args.origin.kind === 'hook' && !mutatedRecords ? readInputWritesJson(vm) : undefined;
          // …and the ctx.record writes the host will NOT write through, so it
          // can say so instead of dropping them silently (#4345).
          const droppedRecordWrites =
            args.ctx.record !== undefined ? readRecordWritesJson(vm) : undefined;
          // What the body kept is judged here: the comparison below is the runner's.
          memory.settle();
          // …and, last, what the body did to `ctx.result`: worked out here in
          // full, applied by the caller. Throws when it cannot be carried.
          const resultChange = args.resultChange === 'carry' ? resultCarry?.close() : undefined;
          const resultChanged = args.resultChange === 'detect' ? resultCarry?.changed() : undefined;
          return {
            value,
            resultChange,
            resultChanged,
            mutatedInput,
            mutatedInputKeys,
            mutatedRecords,
            droppedRecordWrites,
            durationMs: Date.now() - start,
          };
        }

        deferreds.ranLastLines();
        const budget = budgetError(pumps);
        if (budget) throw budget;
        // Progress this pump → reset to the fast path; genuinely idle → ramp the
        // counter so the next yield backs off.
        idle = pending.value > 0 ? 0 : idle + 1;
        pumps++;
      }
    } catch (err) {
      // A run that went over its memory ends as one block above the limit does,
      // whatever else came of it. Both name the limit in the message, which the
      // log and a job's run history keep; the caller's sentence stays short.
      if (memory.over) {
        throw crash.mark(new SandboxError(`${args.origin.kind} '${args.origin.name}' threw: ${OUT_OF_MEMORY} (its memory limit is ${args.memoryMb} MB)`, OUT_OF_MEMORY));
      }
      if (err instanceof SandboxError && err.message === `${args.origin.kind} '${args.origin.name}' threw: ${OUT_OF_MEMORY}`) {
        err.message += ` (its memory limit is ${args.memoryMb} MB)`;
      }
      throw crash.left(err);
    } finally {
      // First, before anything here waits or frees: no answer is taken any more.
      deferreds.ended = true;
      // If the body left a transaction open — it threw between begin and
      // commit/rollback, or the deadline cut the pump loop off while a tx was
      // live — roll it back before tearing down the VM, so the driver
      // connection isn't leaked with a half-applied transaction. Best-effort:
      // the script result (success or the original error) is already decided;
      // a rollback failure here must not mask it.
      //
      // Only for a transaction this runner OPENED (#6406). A JOINED one belongs
      // to the host `engine.transaction()` that is still in flight above us:
      // rolling it back from a VM teardown would discard writes the outer caller
      // has not finished with. There is nothing to leak either — the connection
      // is the outer one, and the error that cut this body off propagates to the
      // outer owner, which decides commit vs rollback for the whole unit.
      if (txState.open && txState.owned && txState.handle != null) {
        const apiTx = args.ctx.api as Record<string, unknown> | undefined;
        const rollback = apiTx?.rollbackTransaction;
        if (typeof rollback === 'function') {
          const rolledBack = (async () => (rollback as (h: unknown) => Promise<void>).call(apiTx, txState.handle))().catch(() => {
            /* best-effort cleanup — swallow so the real outcome surfaces */
          });
          // [#44798] Past the wall limit a statement of the body may still be
          // running, and the rollback waits behind it on the connection. The
          // answer does not: nothing of this transaction can be stored any more.
          if (Date.now() <= wallDeadline) await rolledBack;
        }
      }
      // Free every host-side deferred (settled or not), before the context: the
      // `newPromise` contract. Best-effort so one bad handle can't mask the real
      // outcome.
      for (const d of deferreds) {
        if (d.alive) {
          try {
            d.dispose();
          } catch {
            /* already gone / VM aborted — ignore */
          }
        }
      }
      deferreds.clear();
      // [#23702] The body promise and every held engine-refusal handle, under
      // the same rule: no handle may outlive the context. Synchronous from here
      // to `vm.dispose()`, so no late host rejection can register a new one in
      // between.
      releaseEngineRefusalHandles(vm, bodyPromise);
      // Dispose the context, and never the runtime. Freeing the runtime runs an
      // assertion of the engine (`list_empty(&rt->gc_obj_list)`) that aborts when
      // the engine's own collector has left something behind, as it does once a
      // body has built well over 100,000 objects after an `await`. The abort,
      // thrown from here, would replace what the body answered or threw. Nothing
      // is lost by not freeing it: all it holds lives in the linear memory of this
      // run, which is zeroed before a later run gets it, or dropped. The sync
      // `QuickJSWASMModule` has no dispose(); GC reclaims its instance. The memory
      // goes back to the runner last: a teardown that throws never gets here, and
      // its memory is not used again.
      // After a run that went over its memory not even the context: an engine that
      // had no room may have lost track of what it holds. It is cut off all the
      // same, and its memory is dropped.
      if (!memory.over) {
        crossing?.dispose();
        resultCarry?.dispose();
        vm.dispose();
      }
      lease.release();
    }
  }

  /**
   * Install ctx onto the VM's globalThis. Each capability is wired in only if
   * the body declared it; missing methods throw at call-time inside the VM
   * with a clear diagnostic.
   *
   * Host API methods are installed as deferred-promise functions (see
   * {@link installApiMethod}) so they may return Promises (real ObjectQL
   * `find/count/insert/...` are async) without asyncify's single-unwind limit.
   */
  private installCtx(
    vm: QuickJSContext,
    ctx: ScriptContext,
    caps: Set<HookBodyCapability>,
    origin: ScriptOrigin,
    txState: TxState,
    deferreds: HostCalls,
    crossing: QueryArgumentCrossing,
  ): void {
    setGlobalJson(vm, '__input', ctx.input);
    setGlobalJson(vm, '__previous', ctx.previous);

    const ctxObj = vm.newObject();
    // [#46004] Where `title` and `notice` go: on `ctx`, or, for a batch hook, on
    // each of its records (`batch-records.ts`).
    const perRecord = ctx.records ? vm.newObject() : ctxObj;
    setObjectJson(vm, ctxObj, 'input', ctx.input);
    setObjectJson(vm, ctxObj, 'previous', ctx.previous);
    setObjectJson(vm, ctxObj, 'user', ctx.user);
    setObjectJson(vm, ctxObj, 'session', ctx.session);
    if (typeof ctx.event === 'string') {
      const evH = vm.newString(ctx.event);
      vm.setProp(ctxObj, 'event', evH);
      evH.dispose();
    }
    if (typeof ctx.object === 'string') {
      const obH = vm.newString(ctx.object);
      vm.setProp(ctxObj, 'object', obH);
      obH.dispose();
    }
    if (typeof ctx.recordId === 'string') {
      const idH = vm.newString(ctx.recordId);
      vm.setProp(ctxObj, 'recordId', idH);
      idH.dispose();
    }
    if (typeof ctx.timezone === 'string') {
      const tzH = vm.newString(ctx.timezone);
      vm.setProp(ctxObj, 'timezone', tzH);
      tzH.dispose();
    }
    if (typeof ctx.currency === 'string') {
      const currencyH = vm.newString(ctx.currency);
      vm.setProp(ctxObj, 'currency', currencyH);
      currencyH.dispose();
    }
    if (ctx.record !== undefined) {
      setObjectJson(vm, ctxObj, 'record', ctx.record);
    }
    if (ctx.result !== undefined) {
      setObjectJson(vm, ctxObj, 'result', ctx.result);
    }
    // [commit 34ce8e7db] The declared referential-cleanup marker — installed only in its
    // declared shape (`true`), absent otherwise, so a body reads
    // `ctx.referentialFieldClear === true` with the spec's own back-compatible
    // absence semantics. A plain boolean: no freeze/graft ceremony needed —
    // a VM-side reassignment cannot travel anywhere (what is written
    // back is `ctx.input`, and `ctx.result` on an `after*` event).
    if (ctx.referentialFieldClear === true) {
      vm.setProp(ctxObj, 'referentialFieldClear', vm.true);
    }
    // [#48491] Its restore twin, installed the same way.
    if (ctx.referentialFieldRestore === true) {
      vm.setProp(ctxObj, 'referentialFieldRestore', vm.true);
    }
    // [#23221] Its delete twin, the declared cascade-delete marker — the same
    // true-only installation for the same reasons: a body reads
    // `ctx.referentialCascadeDelete === true`, an absent key means "not a delete
    // the cascade issued", and a plain boolean needs no freeze/graft ceremony.
    if (ctx.referentialCascadeDelete === true) {
      vm.setProp(ctxObj, 'referentialCascadeDelete', vm.true);
    }
    // [commit f19475c0a] The action face's caller-scope load verdict — same true-only
    // installation, same reason: a body reads `ctx.recordLoadDenied === true`
    // and an absent key means "nothing was refused". A plain boolean, so no
    // freeze/graft ceremony is needed (only `ctx.input` and, on an
    // `after*` event, `ctx.result` are written back, so a VM-side
    // reassignment travels nowhere).
    if (ctx.recordLoadDenied === true) {
      vm.setProp(ctxObj, 'recordLoadDenied', vm.true);
    }

    const apiObj = vm.newObject();
    const objectFn = vm.newFunction('object', (nameH) => {
      const objectName = vm.getString(nameH);
      const wrap = vm.newObject();
      const READ = ['find', 'findOne', 'count', 'aggregate'] as const;
      // `updateById` is the id-first single-record write `HookObjectApi` and
      // `IScopedObjectRepository` declare; its id argument is judged at the
      // crossing ({@link ID_ARGUMENT_INDEX}). `updateMany`, `deleteMany` and
      // `upsert` are installed only to answer with the form that works
      // ({@link UNRUNNABLE_WRITE_FORMS}): no repository implements them.
      const WRITE = ['insert', 'update', 'updateById', 'updateEach', 'delete', 'updateMany', 'deleteMany', 'upsert'] as const;
      for (const m of READ) installApiMethod(vm, wrap, m, objectName, ctx, caps, 'api.read', origin, txState, deferreds, crossing);
      for (const m of WRITE) installApiMethod(vm, wrap, m, objectName, ctx, caps, 'api.write', origin, txState, deferreds, crossing);
      return wrap;
    });
    vm.setProp(apiObj, 'object', objectFn);
    objectFn.dispose();

    // Transaction control. The VM-facing surface is a single `ctx.api.transaction(fn)`
    // (defined as JS sugar below); under the hood it drives three host leaves so
    // begin / commit / rollback each settle through the same deferred-promise +
    // pump mechanism every other host call uses (asyncify can't unwind twice).
    //
    // The handle is threaded EXPLICITLY through `txState` rather than via the
    // engine's ambient AsyncLocalStorage: the body runs across many host
    // event-loop turns with no single closure spanning begin→commit, so there
    // is nothing to hand `txStore.run` and a transaction opened here can never
    // be published into that store. While a tx is open, `installApiMethod`
    // resolves its repository from `txState.api` (the tx-scoped ScopedContext)
    // so every op reuses the one connection.
    //
    // Reading the store is a different matter, and is what `beginTransaction`
    // does on the engine side to JOIN a host transaction already in flight
    // (ADR-0067 D2, #6406) — a hook body that runs inside `engine.transaction()`
    // must not open a second driver transaction. `txState.owned` carries that
    // verdict back to the three close paths below.
    const apiTx = ctx.api as Record<string, unknown> | undefined;
    // `onAnswer`: what to do in the same breath as the VM is given the leaf's outcome.
    const installTxLeaf = (name: string, run: (flag: boolean, onAnswer: (then: () => void) => void) => Promise<boolean | void>): void => {
      const fn = vm.newFunction(name, (flagH) => {
        if (!caps.has('api.transaction')) {
          throwCapabilityDenial(
            vm,
            origin,
            'api.transaction',
            `capability 'api.transaction' not granted to ${origin.kind} '${origin.name}' (called ctx.api.transaction)`,
          );
        }
        // Read before the async work: the VM frees argument handles on return.
        const flag = flagH !== undefined && vm.dump(flagH) === true;
        const deferred = vm.newPromise();
        deferreds.add(deferred);
        deferreds.send(async () => {
          let answered: (() => void) | undefined;
          try {
            const settled = await run(flag, (then) => { answered = then; });
            answered?.();
            if (deferreds.ended) return;
            deferred.resolve(settled === undefined ? vm.undefined : settled ? vm.true : vm.false);
          } catch (err) {
            answered?.();
            if (deferreds.ended) return;
            const errH = hostErrorToVm(vm, err);
            deferred.reject(errH);
            errH.dispose();
          }
        });
        return deferred.handle;
      });
      vm.setProp(apiObj, name, fn);
      fn.dispose();
    };

    installTxLeaf('__txBegin', async (require) => {
      if (txState.open) throw new SandboxError('nested ctx.api.transaction is not supported');
      const begin = apiTx?.beginTransaction;
      txState.owned = true;
      let opened = false;
      let inTransaction = false;
      if (typeof begin === 'function') {
        const r = (await (begin as () => Promise<{ ctx: unknown; handle: unknown; owned?: boolean } | null>).call(apiTx)) ?? null;
        // [#44521] The run ended while this waited for a connection, so its
        // teardown found nothing open: give the connection back here.
        if (r && deferreds.ended) {
          const rollback = apiTx?.rollbackTransaction;
          if (r.owned !== false && typeof rollback === 'function') {
            await (rollback as (h: unknown) => Promise<void>).call(apiTx, r.handle);
          }
          return;
        }
        if (r) {
          inTransaction = true;
          txState.api = r.ctx as Record<string, unknown>;
          txState.handle = r.handle;
          // ADR-0067 D2 (#6406): `begin` JOINS a host transaction that is
          // already open rather than nesting a second driver one, and says so.
          // Absent (a foreign `ctx.api` that predates the signal) reads as
          // owned — the same answer this file gave before the bit existed.
          txState.owned = r.owned !== false;
          opened = txState.owned;
        }
      }
      // No transaction, opened or joined. `{ require: true }` refuses here, as
      // `ScopedContext.transaction` does in process and with the same error:
      // the sugar awaits this leaf before it calls the callback, so nothing has
      // been written. `begin` answers `null` without saying which datasource
      // it asked, so the error names it by role.
      if (require && !inTransaction) throw new TransactionUnsupportedError('<default datasource>');
      // Without `require`: driver without tx support → degrade to
      // non-transactional execution, same as ScopedContext.transaction(), and
      // said in the log as that one says it (#44521).
      const body = `${origin.kind} '${origin.name}'`;
      if (!inTransaction && !this.toldNoTransaction.has(body)) {
        this.toldNoTransaction.add(body);
        ctx.log?.warn(
          'ctx.api.transaction opened no transaction: the default datasource has none to give. Each write in the ' +
            'callback is stored as it runs, and a later throw does not take it back. Pass { require: true } to refuse instead.',
        );
      }
      txState.open = true;
      // The `owned` the sugar hands its callback: `true` only when this call
      // opened a transaction. NOT `txState.owned`, which stays `true` on the
      // degrade, where there is no transaction for the callback to own.
      return opened;
    });

    installTxLeaf('__txCommit', async (_flag, onAnswer) => {
      const { handle, open, owned, wrote, askedInside } = txState;
      txState.api = null;
      txState.handle = null;
      txState.open = false;
      txState.owned = true;
      txState.wrote = false;
      txState.askedInside = false;
      // Whatever it answers: a commit that failed may have been carried out.
      txState.mayBeStored ||= askedInside;
      const commit = apiTx?.commitTransaction;
      // A JOINED transaction is committed by whoever opened it, not here
      // (#6406): committing early would land the body's writes outside the
      // outer caller's control and let them survive its rollback.
      if (open && owned && handle != null && typeof commit === 'function') {
        onAnswer(deferreds.commitSent());
        await (commit as (h: unknown) => Promise<void>).call(apiTx, handle);
        txState.stored ||= wrote;
      }
    });

    installTxLeaf('__txRollback', async () => {
      const { handle, open, owned } = txState;
      txState.api = null;
      txState.handle = null;
      txState.open = false;
      txState.owned = true;
      txState.askedInside = false;
      const rollback = apiTx?.rollbackTransaction;
      // Joined: abstain here too, exactly as the callback faces do (#6406).
      // This leaf is reached from the `ctx.api.transaction` sugar's catch
      // branch, which RE-THROWS afterwards, so the body's failure travels out
      // to the host and the outer owner rolls the whole unit of work back.
      if (open && owned && handle != null && typeof rollback === 'function') {
        await (rollback as (h: unknown) => Promise<void>).call(apiTx, handle);
      }
      txState.wrote = false;
    });

    vm.setProp(ctxObj, 'api', apiObj);
    apiObj.dispose();

    const logObj = vm.newObject();
    // [#7661] FOUR levels, not three. `debug` was granted by the CLI's
    // capability extractor (`ctx\.log\.(?:info|warn|error|debug)` → `log`) and
    // taught by the docs table while this loop installed only the first three,
    // so a body that followed the documentation threw `TypeError: not a
    // function` here — and under `onError: 'abort'` that aborted the write.
    // Enforced rather than retired from the other two surfaces (ADR-0049): the
    // `crypto.hash` precedent this shape echoes (#4391) was removed because
    // implementing it widened the sandbox's SECURITY surface, and emitting a
    // debug-level diagnostic carries no such argument — `--log-level debug` is
    // exactly what such a body is for. `Logger.debug(message, meta)` is on the
    // contract (`packages/spec/src/contracts/logger.ts`), so nothing new is
    // required of the host logger either.
    for (const level of ['debug', 'info', 'warn', 'error'] as const) {
      const fn = vm.newFunction(level, (msgH, dataH) => {
        if (!caps.has('log')) {
          throwCapabilityDenial(vm, origin, 'log', `capability 'log' not granted to ${origin.kind} '${origin.name}'`);
        }
        const msg = vm.getString(msgH);
        // [#7448] `vm.dump`, NOT `vm.getString` — the marshalling every other
        // host-call bridge in this file already uses (`ctx.api`'s
        // `argHandles.map((h) => vm.dump(h))`, and the return-value paths).
        // `getString` on a non-string handle applies JS string coercion INSIDE
        // the VM, so the `data` object a body passes arrives as the literal
        // `"[object Object]"` — which `safeJsonParse` then fails to parse and
        // returns verbatim, so every structured field of every body log call
        // was lost. That is the payload half of the same declared-capability
        // gap #7448 recorded, surfaced by its reproduction; `dump`
        // deserialises the handle into a real value.
        const data = dataH ? vm.dump(dataH) : undefined;
        ctx.log?.[level]?.(msg, data);
        return vm.undefined;
      });
      vm.setProp(logObj, level, fn);
      fn.dispose();
    }
    vm.setProp(ctxObj, 'log', logObj);
    logObj.dispose();

    const cryptoObj = vm.newObject();
    const uuidFn = vm.newFunction('randomUUID', () => {
      if (!caps.has('crypto.uuid')) {
        throwCapabilityDenial(
          vm,
          origin,
          'crypto.uuid',
          `capability 'crypto.uuid' not granted to ${origin.kind} '${origin.name}'`,
        );
      }
      const v = ctx.crypto?.randomUUID?.() ?? cryptoRandomUUID();
      return vm.newString(v);
    });
    vm.setProp(cryptoObj, 'randomUUID', uuidFn);
    uuidFn.dispose();
    vm.setProp(ctxObj, 'crypto', cryptoObj);
    cryptoObj.dispose();

    // ── The platform doors: `ctx.email.send`, `ctx.activity.append`, `ctx.workCalendar.workingDays` and `ctx.notification.send` ──
    //
    // Each behind its own token, checked before anything else. The host seam
    // (`body-doors.ts`) is built with the caller the HOST resolved, so a body
    // cannot name another user or organization by editing its copy of
    // `ctx.user`. Installed on every body, like `log` and `crypto`: a body that
    // declared the token on a host built without kernel services is told the
    // door is unavailable, never handed `undefined is not a function`. Settled
    // through the same deferred-promise pump every other host call uses.
    //
    // A door call inside `ctx.api.transaction` is refused (`409
    // RESOURCE_CONFLICT`): a door reads and writes outside the body's
    // transaction, so what it wrote would outlive a rollback and what the body
    // wrote inside it is not yet readable to it. Called after the transaction
    // settles, it acts on what was committed. The calendar door only reads, and
    // is refused there too: its read would ask for a connection beside the one
    // the transaction holds.
    const installDoor = (
      member: 'email' | 'activity' | 'workCalendar' | 'notification',
      fnName: 'send' | 'append' | 'workingDays',
      token: 'email.send' | 'activity.append' | 'calendar.read' | 'notification.send',
    ): void => {
      const reads = token === 'calendar.read';
      const doorObj = vm.newObject();
      const doorFn = vm.newFunction(fnName, (inputH) => {
        if (!caps.has(token)) {
          throwCapabilityDenial(
            vm,
            origin,
            token,
            `capability '${token}' not granted to ${origin.kind} '${origin.name}' (called ctx.${member}.${fnName})`,
          );
        }
        const input = inputH === undefined ? undefined : vm.dump(inputH);
        const deferred = vm.newPromise();
        deferreds.add(deferred);
        deferreds.send(async () => {
          try {
            if (txState.open) {
              throw Object.assign(
                new Error(
                  `ctx.${member}.${fnName} cannot be called inside ctx.api.transaction: ` +
                    (reads
                      ? 'its read cannot join the transaction. Call it before the transaction starts, and use the days inside it.'
                      : 'the door acts outside the transaction, so a rollback would not undo it. Call it after the transaction commits.'),
                ),
                { code: 'RESOURCE_CONFLICT', status: 409, statusCode: 409 },
              );
            }
            const seam = (ctx[member] as Record<string, ((i: unknown) => Promise<unknown>) | undefined> | undefined)?.[fnName];
            if (typeof seam !== 'function') {
              throw Object.assign(
                new Error(`ctx.${member}.${fnName} is not available here: the host provides no ${member} door.`),
                { code: 'NOT_IMPLEMENTED', status: 501, statusCode: 501 },
              );
            }
            if (!reads) txState.mayBeStored = true;
            const value = await seam(input);
            if (!reads) txState.stored = true;
            if (deferreds.ended) return;
            const h = jsonToHandle(vm, value ?? null);
            deferred.resolve(h);
            h.dispose();
          } catch (err) {
            if (deferreds.ended) return;
            const errH = hostErrorToVm(vm, err);
            deferred.reject(errH);
            errH.dispose();
          }
        });
        return deferred.handle;
      });
      vm.setProp(doorObj, fnName, doorFn);
      doorFn.dispose();
      vm.setProp(ctxObj, member, doorObj);
      doorObj.dispose();
    };
    installDoor('email', 'send', 'email.send');
    installDoor('activity', 'append', 'activity.append');
    installDoor('workCalendar', 'workingDays', 'calendar.read');
    installDoor('notification', 'send', 'notification.send');

    // ── [#11293] `ctx.title(field?)` — "what is this record called?" ────────
    //
    // Installed only when the host built the seam (hook bodies; the action face
    // does not). It settles through the SAME deferred-promise + pump mechanism
    // every other host call uses — never `newAsyncifiedFunction` — because a
    // body will routinely `await ctx.title()` next to an `await
    // ctx.api.object(...).findOne()`, and asyncify forbids a second unwind
    // while one is in flight (ADR-0102 D2, the defect that moved this runner
    // off the asyncify build).
    //
    // ## Why the capability gate is on the ARGUMENT, not on the function
    //
    // The two forms cost different things, and the token gates the cost:
    //
    //   ctx.title()             → this record. Resolved from the record state
    //                             the hook is already firing on, formula title
    //                             included. No `api.read`: no read over the
    //                             record's own columns, and [#24197] the hop a
    //                             title formula reads through a reference is
    //                             the declaration's, read on the body's channel.
    //   ctx.title('account_id') → a related record. Exactly one `findOne`
    //                             through the body's own read channel, so
    //                             `api.read` — the same token the equivalent
    //                             hand-written `ctx.api.object(...).findOne()`
    //                             needs, gating the same read.
    //
    // Requiring `api.read` for the no-argument form would tax the majority case
    // with a grant it never exercises, and the whole point of this accessor is
    // that naming a record correctly must be CHEAPER to reach than `record.id`
    // — which is what a body writes when the right answer is inconvenient.
    // Declared = enforced, per form.
    if (typeof ctx.title === 'function') {
      const titleFn = vm.newFunction('title', (fieldH, atH) => {
        const at = atH === undefined ? undefined : vm.dump(atH);
        const field = fieldH === undefined ? undefined : vm.dump(fieldH);
        // `vm.dump`, like every other host bridge here — `getString` on a
        // non-string handle coerces INSIDE the VM and would turn a mistaken
        // `ctx.title({})` into a lookup for a field literally named
        // "[object Object]".
        const fieldName = field === undefined || field === null ? undefined : String(field);
        if (fieldName !== undefined && !caps.has('api.read')) {
          throwCapabilityDenial(
            vm,
            origin,
            'api.read',
            `capability 'api.read' not granted to ${origin.kind} '${origin.name}' ` +
              `(called ${ctx.records ? 'record' : 'ctx'}.title('${fieldName}'), which reads the related record). ` +
              `${ctx.records ? 'record' : 'ctx'}.title() with no argument needs no capability.`,
          );
        }
        const deferred = vm.newPromise();
        deferreds.add(deferred);
        deferreds.send(async () => {
          try {
            // Read `txState` HERE, at call time: a related-title read must ride
            // a transaction the body opened after this function was installed,
            // or it asks the pool for a second connection — a deadlock on
            // `pool max=1` (SQLite, the `objectstack dev` default).
            const source = txState.api ?? (ctx.api as Record<string, unknown> | undefined);
            const value = await ctx.title!(fieldName, source, at);
            if (deferreds.ended) return;
            const h = jsonToHandle(vm, value ?? null);
            deferred.resolve(h);
            h.dispose();
          } catch (err) {
            if (deferreds.ended) return;
            const errH = hostErrorToVm(vm, err);
            deferred.reject(errH);
            errH.dispose();
          }
        });
        return deferred.handle;
      });
      vm.setProp(perRecord, 'title', titleFn);
      titleFn.dispose();
    }

    // ── [#34374] `ctx.text(key, params?)` — a declared text, in the
    // organization's language ────────────────────────────────────────────────
    //
    // Installed when the host built the seam (hook bodies and, #34374 PR2,
    // action bodies — `hook-text.ts`). The
    // same deferred-promise pump as `title`, never `newAsyncifiedFunction`, for
    // the same reason: a body awaits it beside `ctx.api` calls. No capability:
    // it reads no record, and the language it reads is the platform's.
    // `vm.dump` for both arguments, like every other bridge here; a `params`
    // that is not a plain object is handed over as no params.
    if (typeof ctx.text === 'function') {
      const textFn = vm.newFunction('text', (keyH, paramsH) => {
        const key = keyH === undefined ? undefined : vm.dump(keyH);
        const rawParams = paramsH === undefined ? undefined : vm.dump(paramsH);
        const params = rawParams !== null && typeof rawParams === 'object' && !Array.isArray(rawParams)
          ? (rawParams as Record<string, unknown>)
          : undefined;
        const deferred = vm.newPromise();
        deferreds.add(deferred);
        deferreds.sendText(async (onAnswer) => {
          try {
            const value = await ctx.text!(String(key), params);
            onAnswer();
            if (deferreds.ended) return;
            const h = jsonToHandle(vm, value);
            deferred.resolve(h);
            h.dispose();
          } catch (err) {
            onAnswer();
            if (deferreds.ended) return;
            const errH = hostErrorToVm(vm, err);
            deferred.reject(errH);
            errH.dispose();
          }
        });
        return deferred.handle;
      });
      vm.setProp(ctxObj, 'text', textFn);
      textFn.dispose();
    }

    // ── [#28251] `ctx.notice(message)` — tell the saver what the save did ───
    //
    // Installed only when the host handed the engine's member over (the hook
    // face, on an insert / update dispatch). Synchronous: the listener only
    // records the message, so there is nothing to await and no deferred to
    // pump. `vm.dump`, like every other host bridge here, so the member sees
    // what the body passed — and refuses anything but a non-empty string
    // itself, with a `TypeError` relayed into the VM by `hostErrorToVm`. No
    // capability gate: the call reads nothing and writes nothing but the
    // requester's own answer.
    if (typeof ctx.notice === 'function') {
      const noticeFn = vm.newFunction('notice', (messageH, atH) => {
        const message = messageH === undefined ? undefined : vm.dump(messageH);
        try {
          ctx.notice!(message as string, atH === undefined ? undefined : vm.dump(atH));
        } catch (err) {
          throw hostErrorToVm(vm, err);
        }
        return vm.undefined;
      });
      vm.setProp(perRecord, 'notice', noticeFn);
      noticeFn.dispose();
    }

    vm.setProp(vm.global, '__ctx', ctxObj);
    ctxObj.dispose();

    if (ctx.records) {
      vm.setProp(vm.global, '__batchCalls', perRecord);
      perRecord.dispose();
      for (const [name, value] of Object.entries(batchGlobals(ctx.records, ctx.recordRefusals))) setGlobalJson(vm, name, value);
      const installed = vm.evalCode(INSTALL_BATCH_RECORDS);
      if (installed.error) {
        const msg = vm.dump(installed.error);
        installed.error.dispose();
        throw new SandboxError(`failed to install ctx.records: ${formatErr(msg)}`);
      }
      installed.value.dispose();
    }

    // [#11552] Per-row dispatch signal + D2 options visibility. Grafted AFTER
    // `__ctx` is bound, via evalCode, because both need property semantics the
    // JSON marshalling above cannot express:
    //
    //  - `ctx.dispatch` must be FROZEN — the marker is the engine's verdict
    //    (`hook.zod.ts` #6966: produced where the dispatch ladder decides,
    //    never re-derived), so a body must not be able to drift its own copy;
    //  - `input.options` must be NON-ENUMERABLE — invisible to
    //    `Object.keys(ctx.input)` (the flat-record enumeration contract the
    //    #7254 witness pins) and, load-bearingly, to `readCtxInputJson`'s
    //    `JSON.stringify` dump, so the write-back path (`applyMutationsToInput`)
    //    can never overwrite the engine's live options bag with a JSON copy.
    //
    // The snippet interpolates no caller data (values cross via setGlobalJson),
    // so a failure here means the VM is broken — fatal, like the tx sugar.
    if (ctx.dispatch !== undefined || ctx.inputOptions !== undefined) {
      setGlobalJson(vm, '__dispatch', ctx.dispatch);
      setGlobalJson(vm, '__inputOptions', ctx.inputOptions);
      const graft = vm.evalCode(
        `(function () {
           var d = globalThis.__dispatch;
           var o = globalThis.__inputOptions;
           delete globalThis.__dispatch;
           delete globalThis.__inputOptions;
           var deepFreeze = function (v) {
             if (v && typeof v === 'object') {
               Object.getOwnPropertyNames(v).forEach(function (k) { deepFreeze(v[k]); });
               Object.freeze(v);
             }
             return v;
           };
           if (d !== null && d !== undefined) {
             Object.defineProperty(__ctx, 'dispatch', {
               value: deepFreeze(d), enumerable: true, writable: false, configurable: false,
             });
           }
           if (o !== null && o !== undefined) {
             deepFreeze(o);
             [globalThis.__input, __ctx.input].forEach(function (t) {
               if (t && typeof t === 'object') {
                 Object.defineProperty(t, 'options', {
                   value: o, enumerable: false, writable: false, configurable: false,
                 });
               }
             });
           }
         })();`,
      );
      if (graft.error) {
        const msg = vm.dump(graft.error);
        graft.error.dispose();
        throw new SandboxError(`failed to install ctx.dispatch / ctx.input.options: ${formatErr(msg)}`);
      }
      graft.value.dispose();
    }

    // [#25905] The declared write provenance, grafted FROZEN for the reason
    // `ctx.dispatch` is: it is the engine's server-stamped verdict on where the
    // write came from, so a body must not be able to drift its own copy — not
    // the members (`ctx.provenance.flowRunId = …`) and not the key itself
    // (`ctx.provenance = …`). Installed only when the host side carried one
    // (`buildSandboxContext` leaves it absent on a write with no origin), so
    // `ctx.provenance?.flowRunId` reads `undefined` there with the spec's own
    // absence semantics. Same no-caller-data rule as the graft above. The one
    // nested member, the agent chain (ADR-0165 D6), is frozen too.
    if (ctx.provenance !== undefined) {
      setGlobalJson(vm, '__provenance', ctx.provenance);
      const graft = vm.evalCode(
        `(function () {
           var p = globalThis.__provenance;
           delete globalThis.__provenance;
           if (p !== null && typeof p === 'object') {
             if (p.agentChain !== null && typeof p.agentChain === 'object') Object.freeze(p.agentChain);
             Object.defineProperty(__ctx, 'provenance', {
               value: Object.freeze(p), enumerable: true, writable: false, configurable: false,
             });
           }
         })();`,
      );
      if (graft.error) {
        const msg = vm.dump(graft.error);
        graft.error.dispose();
        throw new SandboxError(`failed to install ctx.provenance: ${formatErr(msg)}`);
      }
      graft.value.dispose();
    }

    // VM-side sugar: `ctx.api.transaction(async () => { … })`. Begin runs
    // OUTSIDE the try so a begin failure (e.g. missing capability) propagates
    // without attempting a rollback there is no transaction for. The body's
    // return value is forwarded; any throw triggers rollback then re-throws,
    // so the caller observes the original error.
    //
    // The callback gets the two arguments `HookApi.transaction` declares and
    // `ScopedContext.transaction` passes, `(tx, { owned })`, so one handler
    // source runs the same in process and as a body. `tx` is this very
    // `ctx.api`: while the transaction is open the host routes every
    // `object(…)` op through the transaction-scoped context (`txState.api`),
    // so both names reach the same transaction.
    //
    // `opts.require` is judged by the begin leaf, outside the `try`: a refused
    // begin opened nothing, so there is nothing to roll back. `=== true` is the
    // test `ScopedContext.transaction` applies.
    const sugar = vm.evalCode(
      `__ctx.api.transaction = async function (fn, opts) {
         var owned = await __ctx.api.__txBegin(!!opts && opts.require === true);
         var r;
         try {
           r = await fn(__ctx.api, { owned: owned });
         } catch (e) {
           await __ctx.api.__txRollback();
           throw e;
         }
         await __ctx.api.__txCommit();
         return r;
       };`,
    );
    if (sugar.error) {
      const msg = vm.dump(sugar.error);
      sugar.error.dispose();
      throw new SandboxError(`failed to install ctx.api.transaction: ${formatErr(msg)}`);
    }
    sugar.value.dispose();

    // [commit 84199cb87] The hook path's INPUT write-recorder — the instrument that lets
    // `applyMutationsToInput` carry back the keys the body wrote instead of
    // every key it could see.
    //
    // ## What it repairs
    //
    // The write-back's only witness used to be `readCtxInputJson`'s dump, which
    // is the WHOLE `ctx.input`, touched or not. Every key of that dump was then
    // re-assigned onto the engine's flat-input proxy, and every one of those
    // assignments is a `set` the #14088 provenance recorder
    // (`objectql/src/hook-write-provenance.ts`) records. So on the shipped
    // hook-body path a body that touched NOTHING still "wrote" every payload
    // key — and #14099's per-row divergence refusal, whose whole criterion is
    // that recorded key set, could not see a divergence that was there. On D3's
    // one shared batch payload the outcome depended on the driver's row order:
    // the row that transitions writes `completed_at` onto the payload, the next
    // row inherits it, the blanket write-back re-asserts it, both observation
    // windows match, and the batch proceeds.
    //
    // ## Shape copied from the `ctx.record` recorder below, with one inversion
    //
    // Same reason it is a recorder and not a post-run dump diff: the traps fire
    // for computed keys, `Object.assign(ctx.input, …)`, and aliases
    // (`const i = ctx.input; i.x = 1`), and an idempotent write
    // (`ctx.input.status = 'done'` on a row already `done`) is a write — which
    // is exactly the #14088 distinction a value diff cannot make.
    //
    // ⛔ The ESCAPE branch is inverted on purpose. `__recordEscaped ⇒ []` is
    // fail-safe for `record`, where the worst case is an unreported discarded
    // write. Here `[]` is a TRUSTWORTHY reading — "the recorder was armed and
    // saw no write" — and narrowing to nothing is the correct answer for it.
    // The untrustworthy reading is the ABSENT one (`__inputWrites` null or
    // unreadable), and the host answers that by falling back to today's full
    // `Object.assign`: narrowing on a key set that cannot speak would silently
    // drop a write the body really made.
    //
    // Installed AFTER the `ctx.dispatch` / `ctx.input.options` graft above, so
    // the graft's own `defineProperty` is not recorded as a body write. Hooks
    // only: the action path has no `applyMutationsToInput` counterpart
    // (`ScriptContext.record`), so there is nothing for a recorder to inform.
    //
    // The snippet interpolates no caller data (values crossed via
    // `setObjectJson`), so a failure here means the VM is broken — fatal, like
    // the graft and the tx sugar.
    if (origin.kind === 'hook' && ctx.input !== undefined) {
      const inputGuard = vm.evalCode(
        `globalThis.__inputWrites = [];
         (function () {
           var snapshot = __ctx.input;
           if (!snapshot || typeof snapshot !== 'object') {
             // Nothing to record through; the host falls back to its dump.
             globalThis.__inputWrites = null;
             return;
           }
           var note = function (k) {
             if (globalThis.__inputWrites === null) return;
             // Symbol keys are never payload fields; forward them unrecorded.
             if (typeof k === 'symbol') return;
             if (globalThis.__inputWrites.indexOf(k) < 0) globalThis.__inputWrites.push(k);
           };
           // Every trap forwards through Reflect and records only what the
           // forward REPORTED, so a refused write (the frozen, non-writable
           // 'options' the graft defines) records nothing and still behaves
           // exactly as it did untrapped.
           var wrap = function (target) {
             return new Proxy(target, {
               set: function (t, k, v) { var ok = Reflect.set(t, k, v); if (ok) note(k); return ok; },
               defineProperty: function (t, k, d) {
                 var ok = Reflect.defineProperty(t, k, d); if (ok) note(k); return ok;
               },
               deleteProperty: function (t, k) {
                 var ok = Reflect.deleteProperty(t, k); if (ok) note(k); return ok;
               },
             });
           };
           var current = wrap(snapshot);
           // An accessor, not a plain assignment, for the same reason the
           // record recorder uses one: replacing the input WHOLESALE
           // ('ctx.input = { status: "done" }') would otherwise swap the proxy
           // out and leave every later write unrecorded. The replacement's own
           // keys ARE the write the author is making, so they are noted; keys
           // the replacement drops are carried by the host's
           // absence-from-dump deletion leg, unchanged.
           Object.defineProperty(__ctx, 'input', {
             configurable: true,
             enumerable: true,
             get: function () { return current; },
             set: function (v) {
               if (v && typeof v === 'object') {
                 Object.keys(v).forEach(note);
                 current = wrap(v);
               } else {
                 // Not an object: there is no key set to speak of and the dump
                 // will not be one either. Say so rather than guess.
                 globalThis.__inputWrites = null;
                 current = v;
               }
             },
           });
         })();`,
      );
      if (inputGuard.error) {
        const msg = vm.dump(inputGuard.error);
        inputGuard.error.dispose();
        throw new SandboxError(`failed to install the ctx.input write recorder: ${formatErr(msg)}`);
      }
      inputGuard.value.dispose();
    }

    // `ctx.record` is a READ-ONLY snapshot: the action path returns the script's
    // value and never writes the record back, so `ctx.record.x = …` is discarded
    // — for a declared field exactly as much as for an unknown one (#4345). The
    // write still WORKS inside the VM (the trap forwards it, so a body using the
    // snapshot as scratch keeps its reads coherent); what changes is that it is
    // no longer SILENT. Recording it here rather than diffing a post-run dump is
    // what makes the signal exact: the trap fires for computed keys,
    // `Object.assign`, and aliases (`const r = ctx.record; r.x = 1`) — the cases
    // both a dump-diff and the author-time lint miss — and costs nothing on the
    // hook path, which carries no `record` and so installs no proxy.
    if (ctx.record === undefined) return;
    const recordGuard = vm.evalCode(
      `globalThis.__recordWrites = []; globalThis.__recordEscaped = false;
       (function () {
         var snapshot = __ctx.record;
         if (!snapshot || typeof snapshot !== 'object') return;
         var note = function (k) {
           // Symbol keys are never record fields; forward them unrecorded.
           if (typeof k === 'symbol') return;
           if (globalThis.__recordWrites.indexOf(k) < 0) globalThis.__recordWrites.push(k);
         };
         var wrap = function (target) {
           return new Proxy(target, {
             set: function (t, k, v) { note(k); t[k] = v; return true; },
             deleteProperty: function (t, k) { note(k); delete t[k]; return true; },
             defineProperty: function (t, k, d) { note(k); Object.defineProperty(t, k, d); return true; },
             // Escape detection. A write is only DEAD if the snapshot never
             // leaves the body as a value — this is live, and reporting it
             // would be a false statement, not just noise:
             //   ctx.record.stage = 'won';
             //   await ctx.api.object('d').update(ctx.record);   // it lands
             // Consuming the object whole (marshalling it to a host call,
             // JSON.stringify, spread, Object.keys, returning it) enumerates
             // its keys; a plain property READ does not. So an ownKeys AFTER a
             // write means the written value may have gone somewhere, and the
             // recorder goes quiet. Same direction the author-time rule takes:
             // treat ambiguity as live, because a wrong "discarded" is worse
             // than a missed one.
             ownKeys: function (t) {
               if (globalThis.__recordWrites.length > 0) globalThis.__recordEscaped = true;
               return Reflect.ownKeys(t);
             },
           });
         };
         var current = wrap(snapshot);
         // An accessor, not a plain assignment, so that replacing the snapshot
         // WHOLESALE (\`ctx.record = { stage: 'won' }\`) is caught too. A bare
         // proxy would be swapped out by that write and every later field write
         // would go unrecorded — the one shape where the recorder could have
         // gone quiet exactly when the author was most sure they had persisted.
         Object.defineProperty(__ctx, 'record', {
           configurable: true,
           enumerable: true,
           get: function () { return current; },
           set: function (v) {
             if (v && typeof v === 'object') {
               // Report the replacement's own keys: that is what the author
               // believed they were writing.
               Object.keys(v).forEach(note);
               current = wrap(v);
             } else {
               note('(whole record replaced)');
               current = v;
             }
           },
         });
       })();`,
    );
    if (recordGuard.error) {
      const msg = vm.dump(recordGuard.error);
      recordGuard.error.dispose();
      // Fatal, like the sugar above: the snippet interpolates no caller data, so
      // a failure here means the VM is broken, not that some record shape defeated
      // it. Falling back would silently restore the very blind spot this closes.
      throw new SandboxError(`failed to install the ctx.record write recorder: ${formatErr(msg)}`);
    }
    recordGuard.value.dispose();
  }
}

/**
 * Per-invocation transaction state shared between {@link QuickJSScriptRunner.execute}
 * (which rolls back a tx the body left open) and the `ctx.api.transaction`
 * host leaves (which open/close it). `api` is the tx-scoped ScopedContext that
 * `installApiMethod` routes repository ops through while a tx is live; `handle`
 * is the driver transaction handle; `open` guards against nesting and tells the
 * finally block whether cleanup is owed.
 */
interface TxState {
  api: Record<string, unknown> | null;
  handle: unknown;
  open: boolean;
  /**
   * Did `__txBegin` OPEN this transaction, or JOIN one the host already had
   * open (ADR-0067 D2, #6406)? `false` means the outer caller owns the one and
   * only commit/rollback, so every close path here abstains — the commit leaf,
   * the rollback leaf, and the teardown cleanup in `execute`'s finally.
   *
   * `ScopedContext` abstains for a joined handle on its own side too, so a
   * caller that ignored this bit still could not close someone else's
   * transaction. Honouring it here is what makes THIS file's intent readable:
   * the runner closes what the runner opened.
   */
  owned: boolean;
  /** A write of the body succeeded inside the transaction now open. */
  wrote: boolean;
  /**
   * Something the body wrote is stored, or will be by whoever owns the transaction it joined.
   * `true` from the start for an action no door called ({@link isCalledByOther}).
   */
  stored: boolean;
  /** The body asked for a write inside the transaction now open, whatever became of it. */
  askedInside: boolean;
  /**
   * The body asked for a write that no rollback of this runner takes back: one
   * outside a transaction it opened, one whose commit went out, or a mail, a
   * timeline entry or a notification (`ctx.email.send`, `ctx.activity.append`,
   * `ctx.notification.send`), which act outside
   * any transaction. Set as the call is sent, before its answer, for a run
   * stopped at its time limit does not wait for the answer. `false` is what lets a timeout say that nothing was
   * saved ({@link actionTimeoutAnswer}); `stored` is about answered calls only.
   * `true` from the start for an action no door called ({@link isCalledByOther}).
   */
  mayBeStored: boolean;
}

/**
 * Host-bound API method, exposed to the VM as an async function.
 *
 * IMPORTANT: host calls settle through a real QuickJS promise (a deferred), NOT
 * an asyncified call. Asyncify unwound the WASM stack while a host call was in
 * flight and forbade one asyncified call running while another was unwound ("the
 * stack cannot be unwound twice"): a script awaiting two host calls in sequence —
 * e.g. the real `lead_apply_convert` action doing `findOne()` then `update()` —
 * tripped exactly that, corrupting the wasm heap (`memory access out of bounds` /
 * `p->ref_count == 0`) and blowing the pump budget. Shedding that dependency is
 * precisely what let the runner drop the asyncify build entirely and move to the
 * sync variant (ADR-0102 D2).
 *
 * We hand the VM a deferred promise and settle it from the host event loop.
 * Sequential `await`s are ordinary promises with no stack unwinding, so any
 * number of host calls compose safely; the pump loop in
 * {@link QuickJSScriptRunner.execute} drains the resulting jobs.
 *
 * The capability check runs synchronously at call time and surfaces inside the
 * VM as a thrown error with a clear diagnostic.
 */
function installApiMethod(
  vm: QuickJSContext,
  parent: QuickJSHandle,
  method: string,
  objectName: string,
  ctx: ScriptContext,
  caps: Set<HookBodyCapability>,
  required: HookBodyCapability,
  origin: ScriptOrigin,
  txState: TxState,
  deferreds: HostCalls,
  crossing: QueryArgumentCrossing,
): void {
  const queryAt = QUERY_ARGUMENT_INDEX.get(method);
  const idAt = ID_ARGUMENT_INDEX.get(method);
  const fn = vm.newFunction(method, (...argHandles) => {
    // Capability gate — throw synchronously so the VM sees a normal exception at
    // the call site (mirrors ctx.log / ctx.crypto gating).
    if (!caps.has(required)) {
      throwCapabilityDenial(
        vm,
        origin,
        required,
        `capability '${required}' not granted to ${origin.kind} '${origin.name}' (called ctx.api.object('${objectName}').${method})`,
      );
    }
    const apiAny = ctx.api as Record<string, unknown> | undefined;
    if (!apiAny || typeof apiAny.object !== 'function') {
      throwSandboxFault(vm, `ctx.api unavailable in ${origin.kind} '${origin.name}'`);
    }
    if (idAt !== undefined) refuseNonScalarIdArgument(vm, argHandles[idAt], objectName, method);
    // Dump args now, while the handles are alive — they are freed when this
    // function returns, long before the async work below runs. The query
    // argument keeps every filter key the body wrote ({@link dumpQueryArgument}).
    const args = argHandles.map((h, i) => (i === queryAt ? dumpQueryArgument(vm, crossing, h, objectName, method) : vm.dump(h)));
    // A read that holds its records makes every other writer of them wait, so
    // it takes the write grant beside the read one. Judged on the dumped
    // argument, which is what the host is handed.
    if (required === 'api.read' && !caps.has('api.write') && holdsRecords(queryAt === undefined ? undefined : args[queryAt])) {
      throwCapabilityDenial(
        vm,
        origin,
        'api.write',
        `capability 'api.write' not granted to ${origin.kind} '${origin.name}' (called ctx.api.object('${objectName}').${method} with lockRows)`,
      );
    }

    const deferred = vm.newPromise();
    deferreds.add(deferred);
    deferreds.send(async () => {
      try {
        // While a transaction is open, resolve the repository from the
        // tx-scoped context so this op reuses the transaction's connection;
        // otherwise use the base ctx.api. Read `txState` HERE (at call time,
        // inside the async body) — the tx may have opened after this method
        // was installed.
        const inOwnTransaction = txState.handle != null && txState.owned;
        if (required === 'api.write') {
          if (inOwnTransaction) txState.askedInside = true;
          else txState.mayBeStored = true;
        }
        const ret = await callApiMethod(txState.api ?? apiAny, objectName, method, args);
        if (required === 'api.write') {
          if (inOwnTransaction) txState.wrote = true;
          else txState.stored = true;
        }
        if (deferreds.ended) return; // The run ended (e.g. timed out) before we settled.
        const h = jsonToHandle(vm, ret);
        deferred.resolve(h);
        h.dispose();
      } catch (err) {
        // A write can be refused and stored all the same (`hook-result-stored.ts`).
        if (isStoredWriteRefusal(err)) txState.stored = true;
        if (deferreds.ended) return;
        // The load-bearing one: this is the `ctx.api.object(x).<op>()` rejection,
        // i.e. where a record `ValidationError` enters the VM.
        const errH = hostErrorToVm(vm, err);
        deferred.reject(errH);
        errH.dispose();
      }
    });
    // The pump loop is the sole driver of executePendingJobs, so the resolution
    // propagates into the VM on a subsequent pump iteration — no nudge here, to
    // avoid any re-entrant executePendingJobs.
    return deferred.handle;
  });
  vm.setProp(parent, method, fn);
  fn.dispose();
}

/** Does a read's query ask to hold its records? Any value but `false`, and `null` withdraws the key, as in the engine. */
function holdsRecords(query: unknown): boolean {
  const lockRows = (query as { lockRows?: unknown } | null | undefined)?.lockRows;
  return lockRows != null && lockRows !== false;
}

/** Call `ctx.api.object(objectName)[method](...args)` on the host's own api. */
export async function callApiMethod(
  source: Record<string, unknown>,
  objectName: string,
  method: string,
  args: unknown[],
): Promise<unknown> {
  const proxy = (source.object as (n: string) => Record<string, unknown>)(objectName);
  const m = proxy[method] as ((...a: unknown[]) => unknown) | undefined;
  if (typeof m !== 'function') {
    throw unrunnableWriteRefusal(objectName, method) ?? new SandboxError(`ctx.api.object('${objectName}').${method} not implemented`);
  }
  return m.apply(proxy, args);
}

/**
 * The argument of each `ctx.api.object(name)` verb that carries its query or
 * options bag: the one argument a filter can sit in. A verb not listed here
 * takes no such argument on any repository a body reaches, so every argument
 * of it crosses by {@link QuickJSContext.dump}, unchanged.
 */
const QUERY_ARGUMENT_INDEX: ReadonlyMap<string, number> = new Map([
  ['find', 0],
  ['findOne', 0],
  ['count', 0],
  ['aggregate', 0],
  ['delete', 0],
  ['update', 1],
  ['updateEach', 0],
]);

/**
 * The argument of each `ctx.api.object(name)` verb that carries a record id:
 * `updateById(id, data)`. The declared type is `string | number`
 * (`HookObjectApi.updateById`), and no filter key is read out of it, so
 * {@link QUERY_ARGUMENT_INDEX} does not reach it. The host repository puts it
 * into `where: { id }`, where an object, an array or a missing value is a
 * filter shape rather than an address. {@link refuseNonScalarIdArgument} refuses
 * such an id before the host is called.
 */
const ID_ARGUMENT_INDEX: ReadonlyMap<string, number> = new Map([['updateById', 0]]);

/** The code and status a refused id argument is answered with: the caller's input is invalid. */
const ID_ARGUMENT_REFUSAL_CODE = 'VALIDATION_ERROR';
const ID_ARGUMENT_REFUSAL_STATUS = 400;

/**
 * Refuse an id argument that is not a record id: anything but a non-empty
 * string or a finite non-zero number. `0` and `''` are of the declared type,
 * and `HookObjectApi.updateById` already declares them a refusal (they identify
 * no row). Thrown at the call site, before any host call, as a refusal of the
 * body's own input (a coded error, like a capability denial), never as a
 * sandbox fault.
 */
function refuseNonScalarIdArgument(
  vm: QuickJSContext,
  h: QuickJSHandle | undefined,
  objectName: string,
  method: string,
): void {
  const kind = h === undefined ? 'undefined' : vm.typeof(h);
  if (kind === 'string' && vm.getString(h!).length > 0) return;
  const n = kind === 'number' ? vm.getNumber(h!) : Number.NaN;
  if (Number.isFinite(n) && n !== 0) return;
  const shown =
    kind === 'string' ? 'an empty string'
      : kind === 'number' ? (n === 0 ? '0' : 'a number that is not finite')
        : kind === 'object' ? (h !== undefined && vm.dump(h) === null ? 'null' : 'an object or array')
          : kind;
  const refusal = Object.assign(
    new Error(
      `ctx.api.object('${objectName}').${method}(id, data) needs the id of one record (a non-empty string or a ` +
        `non-zero number) and was given ${shown}, so nothing was written. To write every row a filter matches, ` +
        `call update(data, { where, multi: true }).`,
    ),
    { code: ID_ARGUMENT_REFUSAL_CODE, status: ID_ARGUMENT_REFUSAL_STATUS },
  );
  throw hostErrorToVm(vm, refusal);
}

/**
 * The installed write names no repository implements, each with the call that
 * does its work. A body reaches the engine's `ObjectRepository`, which has none
 * of the three, so a call can only be refused; the publish gate refuses the
 * body first (`body-unrunnable-write`, `@objectstack/lint`).
 */
const UNRUNNABLE_WRITE_FORMS: ReadonlyMap<string, string> = new Map([
  ['updateMany', 'To write every record a filter matches, call update({ … }, { where, multi: true }).'],
  ['deleteMany', 'To delete every record a filter matches, call delete({ where, multi: true }).'],
  [
    'upsert',
    'Read the record with findOne, then call update({ id, … }) when there is one or insert({ … }) when there is none, ' +
      'and declare the field you match on unique.',
  ],
]);

/** The code and status an unrunnable write is answered with: the body's own call is invalid, as a refused id argument is. */
const UNRUNNABLE_WRITE_REFUSAL_CODE = 'VALIDATION_ERROR';
const UNRUNNABLE_WRITE_REFUSAL_STATUS = 400;

/**
 * The refusal of a write the sandbox installs and no repository implements, or
 * `undefined` for any other name. A plain coded error, for the reasons
 * {@link throwCapabilityDenial} gives: the call is the body's mistake, not a
 * sandbox fault, so the caller is told what it was and what to write instead.
 */
function unrunnableWriteRefusal(objectName: string, method: string): Error | undefined {
  const form = UNRUNNABLE_WRITE_FORMS.get(method);
  if (form === undefined) return undefined;
  return Object.assign(
    new Error(`ctx.api.object('${objectName}').${method} is not a method a script can run, so the call did nothing. ${form}`),
    { code: UNRUNNABLE_WRITE_REFUSAL_CODE, status: UNRUNNABLE_WRITE_REFUSAL_STATUS },
  );
}

/**
 * The keys whose value is a filter, wherever they sit in a query or options
 * bag: `where`, the `filter` spelling the engine folds into it, `having`, and
 * an aggregation's own `filter`. A nested query (an `expand` entry) carries the
 * same keys, so the rule holds at every depth.
 */
const FILTER_KEYS: ReadonlySet<string> = new Set(['where', 'filter', 'having']);

/**
 * Writes a plain object or array as JSON text with each `undefined` value
 * written as the call's `mark` string, or answers `undefined` when the value is
 * not a plain object or array, or cannot be written. Evaluated before the body
 * runs, so it holds the VM's own `JSON.stringify`.
 */
const UNDEFINED_KEEPING_ENCODER = `(function (stringify, isArray, getPrototypeOf, objectPrototype) {
  return function (value, mark) {
    if (typeof value !== 'object' || value === null) return undefined;
    if (!isArray(value)) {
      var proto = getPrototypeOf(value);
      if (proto !== objectPrototype && proto !== null) return undefined;
    }
    try {
      return stringify(value, function (key, v) { return v === undefined ? mark : v; });
    } catch (e) {
      return undefined;
    }
  };
})(JSON.stringify, Array.isArray, Object.getPrototypeOf, Object.prototype)`;

/**
 * One invocation's crossing for a data call's query argument: the encoder
 * above, and the mark it writes for `undefined`, unique per invocation so no
 * value a body writes can be read as one.
 */
interface QueryArgumentCrossing {
  encode: QuickJSHandle;
  mark: QuickJSHandle;
  markText: string;
  dispose(): void;
}

function openQueryArgumentCrossing(vm: QuickJSContext): QueryArgumentCrossing {
  const markText = `objectstack:undefined:${cryptoRandomUUID()}`;
  const made = vm.evalCode(UNDEFINED_KEEPING_ENCODER);
  if (made.error) {
    const msg = vm.dump(made.error);
    made.error.dispose();
    throw new SandboxError(`failed to install the query argument encoder: ${formatErr(msg)}`);
  }
  const encode = made.value;
  const mark = vm.newString(markText);
  return {
    encode,
    mark,
    markText,
    dispose() {
      if (encode.alive) encode.dispose();
      if (mark.alive) mark.dispose();
    },
  };
}

/**
 * A sandboxed data call reaches the engine with every filter key it was
 * written with, so the engine's refusal of an absent comparand applies inside
 * the sandbox too.
 *
 * Under a {@link FILTER_KEYS} key, at any depth, the query argument crosses
 * with every key and value the body wrote, `undefined` included: the engine
 * judges the filter the body wrote, by its own door and with its own refusal.
 * Every value outside a filter crosses exactly as `vm.dump` crosses it, so
 * nothing else about the argument changes, save the one case
 * {@link namesNoCondition} names. A value the encoder does not take
 * (not a plain object or array, or one it cannot write) crosses by `vm.dump`.
 *
 * Fails closed: when the encoder itself does not complete, the call is refused
 * before anything reaches the host, never sent on another crossing.
 */
function dumpQueryArgument(
  vm: QuickJSContext,
  crossing: QueryArgumentCrossing,
  h: QuickJSHandle,
  objectName: string,
  method: string,
): unknown {
  const encoded = vm.callFunction(crossing.encode, vm.undefined, h, crossing.mark);
  if (encoded.error) {
    encoded.error.dispose();
    throwSandboxFault(vm, `ctx.api.object('${objectName}').${method}: its query argument could not cross into the host`);
  }
  const text = vm.typeof(encoded.value) === 'string' ? vm.getString(encoded.value) : undefined;
  encoded.value.dispose();
  if (text === undefined) return vm.dump(h);
  const value: unknown = JSON.parse(text);
  if (!text.includes(crossing.markText)) return value;
  if (method === 'updateEach' && Array.isArray(value)) settleEntryData(value, crossing.markText);
  return settleUndefinedMarks(value, crossing.markText, namesNoCondition(method, value, crossing.markText));
}

/**
 * The `data` of each `updateEach` entry is a record's values and holds no
 * filter, so it crosses as the payload of `update` does: a field of it named
 * `where` is a field. Settled before the entries' own filters are.
 */
function settleEntryData(entries: readonly unknown[], mark: string): void {
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    settleUndefinedMarks((entry as { data?: unknown }).data, mark, false, NO_FILTER_KEYS);
  }
}

const NO_FILTER_KEYS: ReadonlySet<string> = new Set();

/**
 * Do these options belong to a write and give it no condition? Then an unset
 * key at their top level (`delete({ id: undefined, multi: true })`) crosses as
 * the body wrote it: dropped here, the call would reach the engine as
 * `{ multi: true }`, every row, and the engine could not refuse it.
 */
function namesNoCondition(method: string, options: unknown, mark: string): boolean {
  if (method !== 'update' && method !== 'delete') return false;
  if (options === null || typeof options !== 'object' || Array.isArray(options)) return false;
  return !Object.entries(options).some(([key, v]) => FILTER_KEYS.has(key) && v !== null && v !== mark);
}

/**
 * Settle each `mark` in a parsed query argument: under a `filterKeys`
 * ({@link FILTER_KEYS}) key, at any depth, it becomes the `undefined` the body wrote; elsewhere it
 * becomes what `vm.dump` would have answered there. `keepTop` also keeps the
 * root's own keys, not what is nested under them. Iterative, so nesting depth
 * costs no host stack.
 */
function settleUndefinedMarks(root: unknown, mark: string, keepTop: boolean, filterKeys: ReadonlySet<string> = FILTER_KEYS): unknown {
  if (root === null || typeof root !== 'object') return root;
  const pending: Array<{ node: Record<string, unknown> | unknown[]; keep: boolean }> = [
    { node: root as Record<string, unknown> | unknown[], keep: false },
  ];
  while (pending.length > 0) {
    const { node, keep } = pending.pop()!;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const v = node[i];
        if (v === mark) node[i] = keep ? undefined : null;
        else if (v !== null && typeof v === 'object') pending.push({ node: v as Record<string, unknown> | unknown[], keep });
      }
      continue;
    }
    for (const key of Object.keys(node)) {
      const v = node[key];
      const keepHere = keep || filterKeys.has(key);
      if (v === mark) {
        // An own key of a `JSON.parse` result, so these touch that key only.
        if (keepHere || (keepTop && node === root)) node[key] = undefined;
        else delete node[key];
      } else if (v !== null && typeof v === 'object') {
        pending.push({ node: v as Record<string, unknown> | unknown[], keep: keepHere });
      }
    }
  }
  return root;
}

/** A host value already written as JSON on another thread: it enters the VM as that text. */
export class EncodedJson {
  constructor(readonly json: string) {}
}

/** An array, or an object with no class of its own: what a record is on every driver this platform ships. */
function isPlainData(value: object): boolean {
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value);
  // The second half is `Object.prototype`, of this realm or another.
  return proto === null || Object.getPrototypeOf(proto) === null;
}

/**
 * Serialise a host value for marshalling into the VM, tolerating shapes that
 * plain `JSON.stringify` chokes on. Only JSON-safe leaves cross the sandbox
 * boundary anyway, so anything unserialisable is dropped rather than fatal:
 *
 * - **An object that is its own ancestor**: `JSON.stringify` throws
 *   `TypeError: Converting circular structure to JSON`, which took the whole
 *   hook down (#2674). The link back is dropped; `path` holds the ancestors.
 *   An object met twice WITHOUT a cycle is data, and is written in both places:
 *   rows read with `expand` share one parent object, and each keeps it.
 * - **A host object linked from other host objects** (a live `setTimeout`
 *   handle, a socket) is written once, wherever they link to it. Following
 *   every path instead grows with the square of the links: 80 open requests of
 *   one HTTP agent came to 14.8 MB, against 0.2 MB. A host object that data
 *   holds is still written at each place that holds it.
 * - **BigInt**: `JSON.stringify` throws outright; we coerce to a string.
 *
 * Known limit: any class instance found under another class instance is written
 * once, whether or not it is a live host object. No driver this platform ships
 * reads a record as a class instance.
 */
export function safeJsonStringify(v: unknown): string {
  const path: object[] = [];
  const hostObjects = new WeakSet<object>();
  const json = JSON.stringify(v ?? null, function (this: unknown, _key, value) {
    if (typeof value === 'bigint') return value.toString();
    if (typeof value !== 'object' || value === null) return value;
    // `this` holds the key being written, so whatever follows it on the path is finished.
    while (path.length > 0 && path[path.length - 1] !== this) path.pop();
    if (path.includes(value)) return undefined;
    if (!isPlainData(value)) {
      if (hostObjects.has(value) && !path.every(isPlainData)) return undefined;
      hostObjects.add(value);
    }
    path.push(value);
    return value;
  });
  // `JSON.stringify` returns `undefined` when the top-level value is itself
  // unserialisable (e.g. a bare function); normalise to a JSON literal so the
  // downstream `vm.evalCode` never receives `(undefined)`.
  return json ?? 'null';
}

/**
 * Structured properties a HOST error may carry ACROSS the sandbox boundary,
 * in addition to `name`/`message`.
 *
 * This is an explicit ALLOWLIST, and that is a security decision rather than a
 * style one: everything placed on the handle below becomes readable by
 * untrusted sandboxed code, and host errors routinely hang driver state,
 * connection details, or whole record payloads off themselves. Copying the
 * error's own enumerable keys would leak all of it. Only these three are safe
 * and useful — they are already destined for the HTTP client.
 *
 * Why they need to cross at all: a record `ValidationError` reaching a body via
 * `ctx.api.object(x).update(...)` used to arrive as bare `name`/`message`, so
 * its `fields[]` was gone before any dispatcher exit could map it (#3918
 * follow-up) — a form action could only ever show prose, never highlight the
 * offending input.
 *
 * [#7867] `status` joined for the same reason one card later, on the same call
 * shape. `ctx.api.object(x).update({ id, … })` against an id that names no row
 * now throws the repo's one `RECORD_NOT_FOUND` — `code` 'RECORD_NOT_FOUND',
 * `status` 404 — and `code` alone crossed, so the action surface answered
 * `{ code: 'RECORD_NOT_FOUND', httpStatus: 400 }`: the right diagnosis served
 * with the wrong status, which is the half-fix a client cannot act on (404 and
 * 400 mean different things to a retry policy and to a cache).
 *
 * `domains/actions.ts`'s classifier already honours a `.status` FIRST — "an
 * error that NAMES its own HTTP status is asking to be served with it" — so
 * nothing downstream needed teaching; the number simply never arrived. A
 * number, like `code`, carries no host state.
 *
 * [commit 79c46da90] `userMessage` is the fourth member — the producer-side user-facing
 * marking (see `declaredUserMessage` in `@objectstack/types`). A hook or
 * action BODY is the authoring surface the marking exists for: an app author
 * writes `const e = new Error(msg); e.userMessage = msg; throw e`, and the
 * text must survive the VM flattening the throw to a string, or the marking
 * dies exactly where its primary producers live. Crossing INTO the VM is safe
 * for the same reason `code` is: the value is text its producer authored for
 * the end user (an application hook's, or a platform refusal's static
 * guidance such as the packaged-permission-set lock's, which names no set,
 * package, id or path), and platform and driver diagnostics never set the
 * field, so it carries no host state a sandboxed body could exfiltrate — and
 * it keeps the
 * established property that a body which catches, inspects and re-throws a
 * host error does not lose the structured payload.
 */
const SANDBOX_ERROR_PASSTHROUGH = ['code', 'fields', 'status', 'userMessage'] as const;

/**
 * Marshal a HOST error into the VM as a rejectable QuickJS error handle,
 * carrying {@link SANDBOX_ERROR_PASSTHROUGH} when present.
 *
 * The caller owns the returned handle and must dispose it.
 */
function hostErrorToVm(vm: QuickJSContext, err: unknown): QuickJSHandle {
  const e = err as { name?: string; message?: string; code?: unknown; fields?: unknown; status?: unknown; userMessage?: unknown };
  const vmMessage = err instanceof Error ? (e.message ?? '') : String(err);
  const errH = vm.newError({ name: err instanceof Error ? (e.name || 'Error') : 'Error', message: vmMessage });
  // Best-effort: a malformed `fields` must never turn an ordinary rejection
  // into a marshalling failure, which would replace the body's real error.
  try {
    if (typeof e?.code === 'string' && e.code) {
      const h = vm.newString(e.code);
      vm.setProp(errH, 'code', h);
      h.dispose();
    }
    if (Array.isArray(e?.fields)) {
      const h = jsonToHandle(vm, e.fields);
      vm.setProp(errH, 'fields', h);
      h.dispose();
    }
    // [#7867] Finite numbers only — a status is a small integer or it is not a
    // status, and `NaN`/`Infinity` would not survive the JSON side-channel that
    // carries it back out.
    if (typeof e?.status === 'number' && Number.isFinite(e.status)) {
      const h = vm.newNumber(e.status);
      vm.setProp(errH, 'status', h);
      h.dispose();
    }
    // The maintained span on the calendar's refusal (ADR-0157 D8), so a body can ask again for that part.
    for (const [bound, day] of Object.entries(maintainedSpanOf(err) ?? {})) {
      const h = vm.newString(day);
      vm.setProp(errH, bound, h);
      h.dispose();
    }
    // [commit 79c46da90] Non-empty strings only, same one-read rule as every other
    // boundary (`declaredUserMessage`): a blank or non-string value is not a
    // declaration and must not become one by crossing the VM.
    if (typeof e?.userMessage === 'string' && e.userMessage.trim().length > 0) {
      const h = vm.newString(e.userMessage);
      vm.setProp(errH, 'userMessage', h);
      h.dispose();
    }
    // [#4431] Mark the sandbox's OWN faults so the pump loop can tell them
    // apart from a user throw after the VM has flattened both to a string.
    //
    // [#17265] …asked as a QUESTION about the error, never as a bare
    // `instanceof`. A NESTED sandboxed body's refusal is a `SandboxError` too:
    // the `beforeUpdate` hook that `engine.update()` dispatched underneath this
    // body's `ctx.api` write was wrapped by this very runner one level down. So
    // the type test marked a deliberate business refusal as the sandbox
    // faulting, the pump branch that reads the marker then dropped its
    // `innerMessage` (and its `code`/`status`/`fields`), and
    // `domains/actions.ts` read that absence as a CRASH — answering
    // `500 INTERNAL_ERROR` for a refusal `/data` has answered `400` with the
    // sentence verbatim since #11588. {@link sandboxRefusalMessage} is that
    // door's own question, so the two doors answer one refusal once.
    const refusal = sandboxRefusalMessage(err);
    if (err instanceof SandboxError && refusal === undefined) {
      const h = vm.true;
      vm.setProp(errH, SANDBOX_FAULT_PROP, h);
    }
    // [#22588] …and the refusal's SENTENCE travels beside it. The VM error's
    // `.message` stays the nested body's debug wrapper — that is what a body
    // that catches the error has always read, and what keeps the whole chain
    // in this body's own log-only `.message` — so without this the pump loop
    // could only build the outer `innerMessage` from that wrapper, and the
    // caller was handed `hook 'g' threw: Error: <sentence>` as the sentence.
    // The wrapper it was marshalled with rides too, so the relay holds only
    // while the body re-throws this error UNCHANGED: see the reject handler.
    if (refusal !== undefined) {
      const sentence = vm.newString(refusal);
      vm.setProp(errH, SANDBOX_REFUSAL_PROP, sentence);
      sentence.dispose();
      const of = vm.newString(vmMessage);
      vm.setProp(errH, SANDBOX_REFUSAL_OF_PROP, of);
      of.dispose();
    }
    // [#26170] Every marshalled host error carries the `message` and `code` it
    // crossed with, so the reject handler can tell it leaving unchanged from
    // an error the body made (see SANDBOX_HOST_ERROR_OF_PROP). Not enumerable:
    // the body reads the same keys off a host error as before (#3918's allowlist).
    const hostOf = vm.newString(JSON.stringify([vmMessage, typeof e?.code === 'string' && e.code ? e.code : null]));
    vm.defineProp(errH, SANDBOX_HOST_ERROR_OF_PROP, { value: hostOf, configurable: true, enumerable: false });
    hostOf.dispose();
  } catch {
    /* keep the bare name/message error */
  }
  // [#23702] An engine refusal is remembered by the VM object it became, so
  // the pump loop can tell it leaving unchanged from a body's own throw.
  holdEngineRefusal(vm, errH, err);
  return errH;
}

/**
 * [#23702] An ENGINE refusal a host call handed into the VM, held so the pump
 * loop can recognise it if the body lets it leave unchanged.
 *
 * ## The defect it closes
 *
 * A sandboxed body that calls `ctx.api.object(o).insert(…)` with a value a
 * unique key already holds, and does not catch, is refused by the engine's
 * `DuplicateRecordError` (`@objectstack/objectql`): `409`, `DUPLICATE_RECORD`.
 * The engine raises it on the HOST side of the bridge; {@link hostErrorToVm}
 * marshals it in; the body lets it propagate; and the pump loop rebuilt it as a
 * `SandboxError`, lifting `code` and `status` and dropping the class. Every
 * door keys the engine's class by its declared contract, the registered code
 * AND the class name (`isEngineDuplicateRecordEnvelope`, `@objectstack/types`),
 * so none recognised the relay: `POST /api/v1/actions/:object/:action` on a
 * `type: 'script'` action answered `409 DUPLICATE_RECORD` with the message
 * `DuplicateRecordError: Duplicate record refused …`, where the maintainer
 * ruling recorded in commit 65846bc46 gives one wire spelling on every route,
 * `UNIQUE_VIOLATION`.
 *
 * ## The line, and why it is drawn on the OBJECT
 *
 * The ruling's own docblock (`metadata-protocol`'s `protocol.ts`) keeps the
 * code for "a producer that merely SPEAKS `DUPLICATE_RECORD`". So the relay
 * answers one question — is what left the body the engine's error, or a value
 * the body made? — and answers it by identity, never by text: the flattened
 * `<name>: <message>` string and every field are things a body can write
 * (`e.name = 'DuplicateRecordError'` included), while the VM object a host call
 * rejected with is something only the host can hand out. Read against the
 * body's own promise, which the host holds, so no global a body can write is
 * consulted.
 *
 *  - uncaught, `catch (e) { throw e }`, or caught and thrown later — the same
 *    object, unchanged: the engine's refusal. The first two are not even
 *    distinguishable, being the same object in the same state;
 *  - a body that rewrote anything that crosses the VM boundary on that object
 *    (`name`, `message`, or a {@link SANDBOX_ERROR_PASSTHROUGH} field) before
 *    throwing it is speaking for itself — the "re-thrown unchanged" line the
 *    nested-refusal relay ({@link SANDBOX_REFUSAL_OF_PROP}) already draws —
 *    and keeps today's relay;
 *  - a body that constructs its own error carrying the code, whatever its
 *    `name`, is a different object: a speaker, relayed as before.
 *
 * Held only for the class a door keys by its contract, asked through that same
 * shared predicate on the HOST-side error, so the runner and the doors cannot
 * disagree about which errors are the engine's. Every other host error crosses
 * exactly as it did.
 *
 * [#29527] …and for objectql's converted stale-roll-up refusal, a write that
 * did not land because a nested write's roll-up could not be recomputed
 * (`isUnlandedWriteRefusal`, objectql's own predicate). Its reader is not a
 * door but the hook-dispatch seam a sandboxed hook body returns to: that seam
 * converts again and re-leads an earlier conversion, so the outer write's
 * caller reads the outer write and `cause` keeps the original refusal. Crossing
 * as a `SandboxError` it was neither recognised nor carried its `cause`. Its
 * status and code are the ones the `SandboxError` lifted, `500
 * INTERNAL_ERROR`, so no door's answer moves.
 *
 * And for the refusal of a stored write (`hook-result-stored.ts`): its readers,
 * the actions door and the hook-dispatch seam, know it by a mark on the object.
 */
interface HeldEngineRefusal {
  /** A dup of the VM error {@link hostErrorToVm} built; released before `vm.dispose()`. */
  readonly handle: QuickJSHandle;
  /** The host-side error the engine raised — what leaves the runner when the body re-throws it unchanged. */
  readonly host: unknown;
  /** {@link crossingSnapshot} of the VM error as it was handed in. */
  readonly snapshot: string;
}

/** [#23702] Per invocation: a VM is created and disposed by one `execute()`. */
const HELD_ENGINE_REFUSALS = new WeakMap<QuickJSContext, HeldEngineRefusal[]>();

/** An engine refusal rebuilt on a job's worker, where the engine's own object is not. */
const engineRefusalStandIns = new WeakSet<object>();

export function markEngineRefusal(standIn: object): void {
  engineRefusalStandIns.add(standIn);
}

/** Is `err` one of the engine refusals a body relays as the engine's own error ({@link HeldEngineRefusal})? */
export function isEngineRefusal(err: unknown): boolean {
  return isEngineDuplicateRecordEnvelope(err) || isUnlandedWriteRefusal(err) || isStoredWriteRefusal(err)
    || (typeof err === 'object' && err !== null && engineRefusalStandIns.has(err));
}

/**
 * [#23702] Remember `errH` when `err` is the engine's unique-constraint
 * envelope, [#29527] objectql's converted stale-roll-up refusal, or the refusal
 * of a stored write.
 * Best-effort: a failure leaves the error crossing as it always did.
 */
function holdEngineRefusal(vm: QuickJSContext, errH: QuickJSHandle, err: unknown): void {
  if (!isEngineRefusal(err)) return;
  try {
    const snapshot = crossingSnapshot(vm, errH);
    if (snapshot === undefined) return;
    const held = HELD_ENGINE_REFUSALS.get(vm) ?? [];
    held.push({ handle: errH.dup(), host: err, snapshot });
    HELD_ENGINE_REFUSALS.set(vm, held);
  } catch {
    /* not held — the relay below answers it, as before this card */
  }
}

/**
 * [#23702] Everything about a VM error that crosses OUT of the VM — the `name`
 * and `message` the reject handler flattens into `__error`, and the
 * {@link SANDBOX_ERROR_PASSTHROUGH} fields it carries in `__errorInfo` — as one
 * comparable string, or `undefined` when a read fails (a getter that throws).
 */
function crossingSnapshot(vm: QuickJSContext, h: QuickJSHandle): string | undefined {
  try {
    const read = (key: string): unknown => {
      const p = vm.getProp(h, key);
      try {
        return vm.dump(p);
      } finally {
        p.dispose();
      }
    };
    return JSON.stringify(['name', 'message', ...SANDBOX_ERROR_PASSTHROUGH].map(read));
  } catch {
    return undefined;
  }
}

/**
 * [#23702] The engine's own error, when the body's promise rejected with an
 * engine refusal {@link holdEngineRefusal} held and nothing that crosses the
 * VM changed on it; otherwise `undefined`, and the caller relays as before.
 */
function relayedEngineRefusal(vm: QuickJSContext, bodyPromise: QuickJSHandle | undefined): unknown {
  const held = HELD_ENGINE_REFUSALS.get(vm);
  if (!held || held.length === 0 || !bodyPromise?.alive) return undefined;
  let state: ReturnType<QuickJSContext['getPromiseState']>;
  try {
    state = vm.getPromiseState(bodyPromise);
  } catch {
    return undefined;
  }
  if (state.type !== 'rejected') {
    // `__error` without a rejected body promise is a body writing the global
    // itself: never the engine's refusal. A non-promise answers with the SAME
    // handle, which is not this function's to dispose.
    if (state.type === 'fulfilled' && !state.notAPromise) state.value.dispose();
    return undefined;
  }
  const reason = state.error;
  try {
    for (const h of held) {
      if (vm.eq(reason, h.handle) && crossingSnapshot(vm, reason) === h.snapshot) return h.host;
    }
    return undefined;
  } finally {
    reason.dispose();
  }
}

/** [#23702] Release the handles the engine-refusal relay holds for `vm`. */
function releaseEngineRefusalHandles(vm: QuickJSContext, bodyPromise: QuickJSHandle | undefined): void {
  const handles = [...(HELD_ENGINE_REFUSALS.get(vm) ?? []).map((h) => h.handle), ...(bodyPromise ? [bodyPromise] : [])];
  HELD_ENGINE_REFUSALS.delete(vm);
  for (const h of handles) {
    if (!h.alive) continue;
    try {
      h.dispose();
    } catch {
      /* already gone / VM aborted — ignore */
    }
  }
}

/**
 * [#4431] The marker a sandbox-internal fault carries THROUGH the VM.
 *
 * ## The problem it solves
 *
 * A capability gate throws `SandboxError` **synchronously inside a QuickJS host
 * function**. That rejects the async IIFE *inside* the VM, so it comes back
 * through the `__error` side-channel — and the pump loop presumed that anything
 * arriving there was user code throwing deliberately:
 *
 * ```ts
 * throw new SandboxError(
 *   `${kind} '${name}' threw: ${errStr}`,
 *   userFacingMessage(String(errStr)),   // ← innerMessage SET
 * );
 * ```
 *
 * `SandboxError`'s own contract says the opposite — `innerMessage` is
 * "undefined for the sandbox's own internal errors (capability denials,
 * timeouts, marshalling failures), which have no user-meaningful inner
 * message" — and the #3951 crash contract pins the consequence: *"`SandboxError`
 * with no `innerMessage` — timeout, **capability denial** → crash → 500"*.
 * With `innerMessage` set, `domains/actions.ts`'s classifier read the denial as
 * a deliberate rejection and answered **400**, leaving every capability denial
 * invisible to gateway error rates, APM and alerting. The client also received
 * the `SandboxError: ` debug prefix, which only ever belonged in server logs.
 *
 * The jsdoc's claim only held for denials detected OUTSIDE evaluation (a
 * timeout, which takes the separate `budgetError` path). In-VM host-call
 * denials — `ctx.api.*`, `ctx.log`, `ctx.crypto`, `ctx.api.transaction` — were
 * misclassified.
 *
 * [#26903/#26965] Capability denials have since left this marker for every
 * origin: they cross as a coded `403` refusal ({@link throwCapabilityDenial}).
 * The marker still carries the other host-side faults (an unavailable
 * `ctx.api`, a marshalling failure).
 *
 * ## Why a marker and not the name
 *
 * `__error` is a FLATTENED `<name>: <message>` string by design (every existing
 * consumer reads it that way), and quickjs-emscripten's host-throw conversion
 * copies only `name` and `message` onto the VM error — which is exactly why the
 * denial's identity was lost. Matching on the `SandboxError:` text would be
 * matching on a string user code can produce. The marker is a real property set
 * on the VM error object and read back through the additive `__errorInfo`
 * channel, so the classification survives the flattening it is meant to outlive.
 */
const SANDBOX_FAULT_PROP = '__objectstackSandboxFault';

/**
 * [#22588] The caller-addressed sentence of a NESTED sandboxed refusal, carried
 * THROUGH the VM on the marshalled error — the refusal counterpart of
 * {@link SANDBOX_FAULT_PROP}.
 *
 * ## The defect it closes
 *
 * A script action's body writes through `ctx.api`, and a sandboxed
 * `beforeUpdate` hook refuses that write. The hook's runner builds
 * `SandboxError("hook 'g' threw: Error: <sentence>", "<sentence>")`, and
 * {@link hostErrorToVm} hands it to the ACTION's VM — but a VM error carries
 * only `name` and `message`, so the sentence was left behind on the host and
 * the wrapper crossed in its place. When the body let it escape, the pump loop
 * built the outer `innerMessage` — the field every door serves as the caller's
 * sentence — from that wrapper. `POST /actions/:object/:action/:id` answered
 * `hook 'g' threw: Error: <sentence>`, and so did `/data` when the write came
 * from a hook rather than an action body (a hook that writes another object
 * through `ctx.api`). Each door was reading the right field; the producer had
 * filled it with the wrong text, one VM hop before any door saw it.
 *
 * ## Why a relay and not a different VM `message`
 *
 * Marshalling the sentence AS the VM error's `.message` would also fix the
 * wire, and would silently change what every body that catches a host error
 * reads, and drop the inner frame (`hook 'g' threw:`) from the outer error's
 * log-only `.message`, which keeps the whole chain on purpose (#17265). The
 * relay changes neither: it is read only when the error leaves the body, and
 * only while {@link SANDBOX_REFUSAL_OF_PROP} still equals the VM error's
 * `.message` — a body that rewrote the message before re-throwing is speaking
 * for itself, and its own words are what it threw.
 *
 * ⛔ The sentence is `sandboxBusinessMessage`'s answer, never a pattern-strip of
 * the wrapper: a nested CRASH has no sentence, so it carries no relay and stays
 * the sandbox fault {@link SANDBOX_FAULT_PROP} marks it as.
 */
const SANDBOX_REFUSAL_PROP = '__objectstackRefusalSentence';

/**
 * [#22588] The VM `message` a relayed refusal was marshalled with — the
 * "re-thrown unchanged" test {@link SANDBOX_REFUSAL_PROP} is gated on.
 */
const SANDBOX_REFUSAL_OF_PROP = '__objectstackRefusalOf';

/**
 * [#26170] The `[message, code]` a marshalled HOST error crossed into the VM
 * with, as one JSON string — the "re-thrown unchanged" test the
 * `__errorFromHost` channel is gated on.
 *
 * A hook that declares a refusal catalogue (`HookSchema.refusals`) refuses by
 * code only, and its catalogue answers the throws the BODY made. An error a
 * host call raised — a `ctx.api` write the engine refused (`VALIDATION_FAILED`,
 * `RECORD_NOT_FOUND`, `PERMISSION_DENIED`), a nested hook's refusal — that the
 * body lets leave is the platform speaking, not the body, and passes through
 * the catalogue untouched. Both arrive at the body runner as a `SandboxError`
 * with an `innerMessage` and a `code`, so the difference is recorded here,
 * where it is still visible: a body that rewrote the error's `message` or
 * `code` before throwing it is speaking for itself, the line
 * {@link SANDBOX_REFUSAL_OF_PROP} draws for the nested-refusal relay.
 */
const SANDBOX_HOST_ERROR_OF_PROP = '__objectstackHostErrorOf';

/**
 * [#17265] The caller-addressed BUSINESS sentence a sandboxed body threw, or
 * `undefined` when this error is not a body's deliberate refusal.
 *
 * This IS `sandboxBusinessMessage` (`@objectstack/types`, #11588) — the read
 * the `/data` door and, since #11684, the `/analytics/dataset/query` door both
 * make instead of open-coding a local opinion. [#22588] It is now that function
 * itself rather than a re-statement of its two conditions, and it is asked at a
 * second point in this file: {@link hostErrorToVm} relays the answer across the
 * VM hop ({@link SANDBOX_REFUSAL_PROP}). Both of its conditions are
 * load-bearing HERE:
 *
 *  - a non-empty string `.innerMessage` — the sandbox's own mark for "user code
 *    threw this deliberately", and by {@link SandboxError}'s contract the thing
 *    a capability denial, a timeout and a marshalling failure all lack. Its
 *    absence is what keeps every #4431 case marked as a fault;
 *  - NOT a native error name (#7543) — {@link isNativeErrorName}
 *    (`@objectstack/types`, #17681), the ONE reader `packages/rest`'s
 *    `isScriptFaultMessage` and `packages/objectql`'s `isScriptCrash` also
 *    call. A nested body that CRASHED arrives in the identical shape carrying
 *    `TypeError: …`, which is an internal fault and not a sentence addressed to
 *    anyone. Dropping this half would turn a nested crash into a 400 and move
 *    the `an unexpected FAULT is a 500` line that
 *    `domains/actions-fault-vs-rejection.test.ts` pins. ⛔ Do not re-inline the
 *    pattern: this file used to keep the THIRD copy of it, because the rule
 *    lived in `@objectstack/rest` and that package publishes one subpath which
 *    re-exports nothing from `error-response` — a reason about reaching rest,
 *    which the shared home in a package all three already depend on removes.
 *
 * ⛔ A READ of the field the runner populated, never a pattern-strip of the
 * `<kind> '<name>' threw:` wrapper off `.message` — the sibling's rule, for the
 * sibling's reason: a plain error whose own prose contains `threw:` must not be
 * rewritten.
 */
function sandboxRefusalMessage(error: unknown): string | undefined {
  return sandboxBusinessMessage(error);
}

/**
 * [#4431] Throw a sandbox-internal fault OUT OF a host function so it reaches
 * the VM carrying {@link SANDBOX_FAULT_PROP}.
 *
 * quickjs-emscripten's `errorToHandle` passes a thrown HANDLE through as the VM
 * exception verbatim (`error instanceof Lifetime ? error : this.newError(error)`),
 * and it is `newError` — the non-handle path — that drops everything but
 * `name`/`message`. Building the handle here is therefore what preserves the
 * marker. The handle is consumed by `QTS_Throw`, so it must NOT be disposed
 * here.
 *
 * The host-side `SandboxError` is still constructed: it is what carries the
 * message, and it keeps this helper's call sites reading like the plain
 * `throw new SandboxError(...)` they replaced.
 */
function throwSandboxFault(vm: QuickJSContext, message: string): never {
  throw hostErrorToVm(vm, new SandboxError(message));
}

/**
 * [#26903/#26965] The code and status a body's capability denial is answered
 * with, for every origin: the standard catalog's `INSUFFICIENT_PRIVILEGES`
 * ("operation requires higher privileges", `@objectstack/spec`
 * `errors.zod.ts`), at its 403.
 */
const CAPABILITY_REFUSAL_CODE = 'INSUFFICIENT_PRIVILEGES';
const CAPABILITY_REFUSAL_STATUS = 403;

/**
 * [#26903] Throw a capability gate's denial OUT OF a host function.
 *
 * The denial is a REFUSAL, not the sandbox faulting: the body's own metadata
 * did not grant what it called, and the caller (whose save fired the hook, or
 * who invoked the action) is owed a coded answer naming the body and the
 * capability, not the sanitised `500 INTERNAL_ERROR` {@link throwSandboxFault}
 * reaches. So the VM
 * error carries `code` and `status` the way a body's own
 * `throw Object.assign(new Error(…), { code, status })` does, and the pump loop
 * builds the same `SandboxError` (with `innerMessage`) it builds for that
 * throw. Every door then answers it through `mapDataError`'s sandbox unwrap
 * arm — `403 INSUFFICIENT_PRIVILEGES` with this sentence — and the BodyRunner
 * logs it on the refusal side of its band, and `onError: 'log'` records it
 * where it records any hook error.
 *
 * ⛔ The gate is exactly as strict as before: only how its denial is answered
 * changed. ⛔ A plain `Error`, never a `SandboxError` instance: an instance is
 * what {@link hostErrorToVm} marks as a fault, and a host error with an
 * `innerMessage` is what it relays as a NESTED body's refusal (which the outer
 * catch then does not log). Neither is true of this denial.
 *
 * [#26965] One gate, one answer: an action or job body's denial is the same
 * refusal (it was the #4431 fault, a bare 500, until that card). The remedy
 * names the owner from the origin — the hook's, the action's or the job's
 * `body.capabilities` — here, once. A job reaches no HTTP caller; its run
 * records this sentence, and the BodyRunner keeps its `error` line for it.
 */
function throwCapabilityDenial(
  vm: QuickJSContext,
  origin: ScriptOrigin,
  capability: HookBodyCapability,
  message: string,
): never {
  const refusal = Object.assign(
    new Error(`${message.replace(/\.$/, '')}. Grant it by adding '${capability}' to the ${origin.kind}'s body.capabilities.`),
    { name: 'SandboxError', code: CAPABILITY_REFUSAL_CODE, status: CAPABILITY_REFUSAL_STATUS },
  );
  // [#47329] A capability this kind of body is never granted: its owner says what to do instead.
  const instead = origin.ungrantable?.(capability);
  if (instead) refusal.message = `${message.replace(/\.$/, '')}. ${instead}`;
  throw hostErrorToVm(vm, refusal);
}

/**
 * Strip the `SandboxError: ` name prefix the VM's flattening prepends.
 *
 * The runner's own doc says only the business message should reach a client;
 * for a sandbox fault there is no business message at all, so what reaches the
 * client is this text — the capability, the origin and the call that tripped
 * the gate — with the debug prefix removed.
 *
 * [#17265] Named for the OPERATION rather than for one of its callers, because
 * it now has two: the same flattened prefix appears on the REJECTION path once
 * a nested body's refusal stops being marked a fault, and the prefix belongs in
 * the log there for exactly the same reason. One strip, two readers — the
 * alternative was a second helper doing the same thing, which is the
 * local-opinion shape this card exists to remove.
 */
function withoutSandboxErrorPrefix(raw: string): string {
  return raw.startsWith('SandboxError: ') ? raw.slice('SandboxError: '.length) : raw;
}

/** Marshal a host JSON-serializable value into a QuickJS handle. */
function jsonToHandle(vm: QuickJSContext, v: unknown): QuickJSHandle {
  const json = v instanceof EncodedJson ? v.json : safeJsonStringify(v);
  const r = vm.evalCode(`(${json})`);
  if (r.error) {
    const msg = vm.dump(r.error);
    r.error.dispose();
    throw new SandboxError(`failed to marshal host value: ${formatErr(msg)}`);
  }
  return r.value;
}

function setGlobalJson(vm: QuickJSContext, name: string, v: unknown): void {
  const json = safeJsonStringify(v);
  const result = vm.evalCode(`(${json})`);
  if (result.error) {
    result.error.dispose();
    return;
  }
  vm.setProp(vm.global, name, result.value);
  result.value.dispose();
}

function setObjectJson(vm: QuickJSContext, parent: QuickJSHandle, key: string, v: unknown): void {
  const json = safeJsonStringify(v);
  const result = vm.evalCode(`(${json})`);
  if (result.error) {
    result.error.dispose();
    vm.setProp(parent, key, vm.null);
    return;
  }
  vm.setProp(parent, key, result.value);
  result.value.dispose();
}

/**
 * After the script has settled, dump `globalThis.__ctx.input` so the host can
 * write through any direct property mutations the script performed (e.g.
 * `ctx.input.account_number = 'ABC'`).
 *
 * Returns `undefined` if the read fails for any reason — callers fall back to
 * the script's return value in that case.
 */
function readCtxInputJson(vm: QuickJSContext): Record<string, unknown> | undefined {
  try {
    const r = vm.evalCode(`JSON.stringify(globalThis.__ctx && globalThis.__ctx.input || null)`);
    if (r.error) {
      r.error.dispose();
      return undefined;
    }
    const s = vm.dump(r.value);
    r.value.dispose();
    if (typeof s !== 'string' || s === 'null') return undefined;
    const parsed = safeJsonParse(s);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * After the script has settled, dump the keys the write-recorder proxy saw on
 * `ctx.record` (#4345). Those writes are discarded — the action path has no
 * record write-back — so the host reports them rather than staying silent.
 *
 * Returns `undefined` if the read fails or the recorder was never installed;
 * `[]` when the snapshot was present and untouched, which is the common case
 * and the one that must stay quiet.
 */
function readRecordWritesJson(vm: QuickJSContext): string[] | undefined {
  try {
    const r = vm.evalCode(
      `JSON.stringify(globalThis.__recordEscaped ? [] : (globalThis.__recordWrites || null))`,
    );
    if (r.error) {
      r.error.dispose();
      return undefined;
    }
    const s = vm.dump(r.value);
    r.value.dispose();
    if (typeof s !== 'string' || s === 'null') return undefined;
    const parsed = safeJsonParse(s);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : undefined;
  } catch {
    return undefined;
  }
}

/**
 * [commit 84199cb87] After the script has settled, dump the keys the write-recorder proxy
 * saw on `ctx.input` — the keys the BODY assigned, defined or deleted, as
 * opposed to every key `readCtxInputJson` can see.
 *
 * The escape branch is the INVERSE of {@link readRecordWritesJson}'s, and that
 * is the whole point of having two readers:
 *
 *  - `[]` is a real answer here — "the recorder was armed and the body wrote
 *    nothing" — and the host narrows the carry-back to nothing on it;
 *  - `undefined` means the recorder cannot speak (never installed, replaced
 *    with a non-object, or unreadable), and the host falls back to the full
 *    `Object.assign` it did before this card. Narrowing on a key set that is
 *    not trustworthy would silently drop a write the body really made.
 */
function readInputWritesJson(vm: QuickJSContext): string[] | undefined {
  try {
    const r = vm.evalCode(`JSON.stringify(globalThis.__inputWrites || null)`);
    if (r.error) {
      r.error.dispose();
      return undefined;
    }
    const s = vm.dump(r.value);
    r.value.dispose();
    if (typeof s !== 'string' || s === 'null') return undefined;
    const parsed = safeJsonParse(s);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : undefined;
  } catch {
    return undefined;
  }
}

function safeJsonParse(s: string | undefined): unknown {
  if (s === undefined || s === '') return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

function cryptoRandomUUID(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  // RFC 4122 v4 fallback
  const r = () => Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  return `${r()}-${r().slice(0, 4)}-4${r().slice(0, 3)}-${r().slice(0, 4)}-${r()}${r().slice(0, 4)}`;
}

/**
 * Did evaluating the wrapper fail because the body does not COMPILE?
 *
 * Evaluating the wrapper compiles it and runs one statement, which calls the
 * async arrow. An async function never throws synchronously: everything the
 * body does, a `throw new SyntaxError(…)` or a `JSON.parse` of bad text
 * included, rejects its promise and crosses `__error`, never `evalCode`'s
 * error. So a `SyntaxError` here is the compiler's: the body did not start.
 */
function isCompileFailure(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { name?: unknown }).name === 'SyntaxError';
}

/**
 * The error an action, a hook or a job whose body does not compile answers
 * with, on every run.
 *
 * Its `.message`, the operator line, keeps the runner's `KIND 'NAME' …` shape
 * and says `does not compile` where a body that ran and threw says `threw`, so
 * the log tells the two apart for every body kind and names the body's owner
 * and the compiler's reason.
 *
 * An ACTION's is not a crash, and not a refusal. A crash (`TypeError` in
 * `innerMessage`) is answered with the sanitised `500 Internal server error`,
 * because its text may carry the data the body was reading; a compile error
 * carries none, and the opaque answer was all an MCP caller of `run_action`
 * ever saw for a body that can never run. So its caller sentence names the
 * action and the compiler's reason, and the declared status is `500`: the
 * caller sent nothing wrong, the deployed metadata is broken, and no retry of
 * the same call can succeed. No code is declared, so the `/actions` door
 * answers the status's own `INTERNAL_ERROR` and relays the sentence (a declared
 * 5xx code would withhold it).
 *
 * A HOOK's and a JOB's keep the compiler's own text in `innerMessage` and
 * declare no status, exactly as before: no door that answers a hook or a job
 * relays a server-band sentence (the `/data` door withholds it, and answers a
 * declared `500` without its `INTERNAL_ERROR` code), so a caller sentence there
 * would reach nobody and the declared status would only cost the envelope its
 * code. The native `SyntaxError: …` keeps the doors' crash read, the sanitised
 * `500 INTERNAL_ERROR`, unchanged.
 *
 * The author-time rules `action-body-does-not-compile`,
 * `hook-body-does-not-compile` and `job-body-does-not-compile` refuse such a
 * body at `os validate` / `os build` / publish; this is the answer for one that
 * got past them (deployed before the rule, brought in from an artifact by the
 * boot or `os package install`, which run no author-time rule, or syntax the
 * author's host accepted).
 */
function bodyCompileFailure(origin: ScriptOrigin, compilerError: string): SandboxError {
  if (origin.kind !== 'action') {
    return new SandboxError(`${origin.kind} '${origin.name}' does not compile: ${compilerError}`, userFacingMessage(compilerError));
  }
  const reason = compilerError.split('\n')[0].slice(0, 240);
  return markRunnerOwnFault(new SandboxError(
    `${origin.kind} '${origin.name}' does not compile: ${compilerError}`,
    `Action '${origin.name}' cannot run: its body does not compile (${reason}). ` +
      'The action\'s author must fix its body.source and publish it again.',
    { status: 500 },
  ));
}

/**
 * The developer sentence an action that ran out of time answers with: the
 * action's name, the limit it hit in milliseconds, whether what it wrote may be
 * stored, and nothing the body was doing. The person who pressed the button
 * reads another one, in their language and with the action's label
 * (`action-timeout-message.ts`, set by the body runner).
 *
 * A timeout is neither a refusal nor a crash. It stays a server fault, so the
 * declared status is `500`; its code says which of two things is known
 * ({@link actionTimeoutAnswer}). A crash never serves its native text, which may
 * carry the data the body was reading; a limit and a name carry none. What the
 * door says of one instead is written from `action-crash-mark.ts`.
 *
 * Actions only. A hook's or a job's timeout keeps no `innerMessage` and no code,
 * so the `/data` door and the import rows answer it as the sandbox's own fault.
 * The declared `500` is also what keeps this sentence off the `/data` door
 * should an action's timeout ever reach it: that door relays an `innerMessage`
 * only below the server band.
 */
function actionTimeoutSentence(actionName: string, limitMs: number, waitingOnHostCalls: boolean, mayBeStored: boolean): string {
  const waiting = waitingOnHostCalls ? ' while waiting on platform calls,' : '';
  return `Action '${actionName}' timed out: it exceeded its ${limitMs} ms time limit${waiting} and was stopped. `
    + (mayBeStored ? 'What it wrote may be stored. Look at the record before you run it again.' : 'Nothing it wrote was saved.');
}

/**
 * [#45508] The developer sentence of an action whose commit did not answer in time.
 * It does not say "stopped": the work may be stored, or be stored a moment later.
 */
function unknownCommitSentence(actionName: string, limitMs: number): string {
  return `Action '${actionName}' reached its ${limitMs} ms time limit while its work was being saved, so the result is not known. `
    + 'Look at the record before you run it again.';
}

/** [#46424] The code of an action stopped at its time limit when nothing it wrote is stored. */
export const ACTION_TIMED_OUT = 'ACTION_TIMED_OUT' satisfies ErrorCode;
/** [#46424] The code of an action that reached its time limit when what it wrote may be stored. */
export const ACTION_OUTCOME_UNKNOWN = 'ACTION_OUTCOME_UNKNOWN' satisfies ErrorCode;
export type ActionTimeoutCode = typeof ACTION_TIMED_OUT | typeof ACTION_OUTCOME_UNKNOWN;

/**
 * [#46424] What an action's timeout declares. `ACTION_TIMED_OUT` promises that
 * nothing the body wrote is stored, so it may be pressed again. It is answered
 * only where the runner knows that: every write the body asked for was in a
 * transaction this run opened and never committed, which the teardown rolls back
 * ({@link TxState.mayBeStored}). Every other timeout is `ACTION_OUTCOME_UNKNOWN`.
 */
function actionTimeoutAnswer(mayBeStored: boolean): SandboxErrorInfo {
  return { code: mayBeStored ? ACTION_OUTCOME_UNKNOWN : ACTION_TIMED_OUT, status: 500 };
}

/**
 * [#44798] The caller sentence of an action that ended because another request
 * held what it needed, when nothing the action wrote is stored: `undefined` for
 * every other ending.
 *
 * The driver says that the one operation was not carried out, for it cannot
 * know what else the request did (`sql-driver-lock-conflict.ts`). This runner
 * does. If a write of the body did land, the driver's sentence stays. Only a
 * conflict that a host call raised and the body let leave unchanged is read
 * here, never a body's own throw of the same code.
 */
function lostLockSentence(
  vm: QuickJSContext,
  origin: ScriptOrigin,
  txState: TxState,
  info: SandboxErrorInfo | undefined,
): string | undefined {
  if (origin.kind !== 'action' || info?.code !== 'LOCK_CONFLICT' || txState.stored || !readErrorFromHost(vm)) return undefined;
  return 'Somebody else is working on the same records. Nothing was saved. Please try again.';
}

function formatErr(err: unknown): string {
  if (err && typeof err === 'object') {
    const o = err as { message?: string; name?: string; stack?: string };
    if (o.message) return `${o.name ?? 'Error'}: ${o.message}`;
    return JSON.stringify(err);
  }
  return String(err);
}

export class SandboxError extends Error {
  /**
   * For errors thrown by *user* script/hook/action code: the original business
   * message without the `<kind> '<name>' threw:` debug wrapper that lives in
   * `.message`. Safe to surface to end users (e.g. an action's error toast);
   * the wrapped `.message` stays for server logs. Undefined for the sandbox's
   * own internal errors (a hook's or a job's timeout, marshalling failures),
   * which have no user-meaningful inner message.
   *
   * An ACTION's timeout is not one of those either: it carries the sentence
   * naming the action and the limit it hit, at a declared `500`
   * (`actionTimeoutSentence`).
   *
   * [#26903/#26965] A capability denial is not one of those: it is a refusal
   * naming the body and the capability, so it carries this field and its
   * `code`/`status` (see `throwCapabilityDenial`), whatever the body's origin.
   */
  readonly innerMessage?: string;
  /**
   * The semantic code of the error that crossed OUT of the VM, when it carried
   * one — most usefully `'VALIDATION_FAILED'`.
   */
  readonly code?: string;
  /**
   * Per-field validation envelopes belonging to that error. Present only when a
   * record `ValidationError` reached the body (typically via
   * `ctx.api.object(x).update(...)`), so a caller can highlight the offending
   * input instead of showing the message alone.
   */
  readonly fields?: unknown[];
  /**
   * [#7867] The HTTP status the error that crossed OUT of the VM named for
   * itself — 404 for the engine's `RECORD_NOT_FOUND`, 403 for a permission
   * refusal. `domains/actions.ts` serves it directly ("an error that NAMES its
   * own HTTP status is asking to be served with it"); without it a by-id write
   * against a nonexistent record was answered `RECORD_NOT_FOUND` at status 400.
   */
  readonly status?: number;
  /**
   * [commit 79c46da90] The user-facing refusal text the error that crossed OUT of the VM
   * was marked with — the producer-side opt-in of the objectui#5210 ruling. A
   * body that throws `e.userMessage = '…'` is saying that exact text is
   * addressed to the END USER; the HTTP boundaries carry it to the wire's
   * `userMessage` channel and consumers render it verbatim, keeping the
   * generic #3821 substitution for everything unmarked. Absent unless the
   * body's own throw declared it — the sandbox never invents one.
   */
  readonly userMessage?: string;
  /**
   * [#36877, ruling 7178348458 term 3] The sentences of a declared refusal
   * thrown as a `reasons` list, each rendered in the caller's locale, in the
   * order thrown — the wire's `details.refusals` (`declaredRefusalLines` in
   * `@objectstack/types` reads it). Set only by the refusal catalogue
   * (`hook-refusal-catalogue.ts`), never read off the VM: a body cannot hand
   * the wire a list the catalogue did not render.
   */
  readonly refusals?: ReadonlyArray<{ reason: string; message: string }>;
  constructor(message: string, innerMessage?: string, info?: SandboxErrorInfo) {
    super(message);
    this.name = 'SandboxError';
    this.innerMessage = innerMessage;
    if (info?.code) this.code = info.code;
    if (info?.fields) this.fields = info.fields;
    if (typeof info?.status === 'number') this.status = info.status;
    if (info?.userMessage) this.userMessage = info.userMessage;
    if (Array.isArray(info?.refusals)) this.refusals = info.refusals;
  }
}

/** The structured payload carried out of the VM alongside the flattened message. */
export interface SandboxErrorInfo {
  code?: string;
  fields?: unknown[];
  /** [#7867] See {@link SandboxError.status}. */
  status?: number;
  /** [commit 79c46da90] See {@link SandboxError.userMessage}. */
  userMessage?: string;
  /** [#36877] See {@link SandboxError.refusals}. Never read off the VM's `__errorInfo` channel. */
  refusals?: ReadonlyArray<{ reason: string; message: string }>;
  /**
   * [#4431] The error that crossed `__error` was the SANDBOX's own fault — an
   * unavailable `ctx.api`, a marshalling failure — not
   * user code rejecting. Read by the pump loop, which then leaves
   * `innerMessage` undefined so the #3951 crash contract's "SandboxError with
   * no innerMessage → 500" holds for in-VM host-call denials too.
   */
  sandboxFault?: boolean;
}

/**
 * [#22588] Read the `__errorRefusal` side-channel the wrapper's reject handler
 * writes: a NESTED refusal's sentence, present only when the body re-threw the
 * marshalled error unchanged ({@link SANDBOX_REFUSAL_PROP}). `undefined` for
 * every error the body authored itself — the common case, which keeps the
 * `innerMessage` built from the body's own throw.
 *
 * Kept off {@link SandboxErrorInfo} deliberately: that shape is the exported
 * constructor argument of {@link SandboxError}, and this is a fact about the
 * hop, not a field a caller may hand the error.
 */
function readRelayedRefusal(vm: QuickJSContext): string | undefined {
  let raw: unknown;
  try {
    const h = vm.getProp(vm.global, '__errorRefusal');
    raw = vm.dump(h);
    h.dispose();
  } catch {
    return undefined;
  }
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

/**
 * [#26153] The errors this runner built from a {@link readRelayedRefusal}
 * sentence: a NESTED body's refusal the outer body re-threw unchanged.
 *
 * The nested body ran through a BodyRunner catch of its own, which already
 * logged it, so the outer catch asks {@link isRelayedSandboxRefusal} rather
 * than writing the same refusal a second time. Identity, not a field, for the
 * reason {@link readRelayedRefusal} stays off {@link SandboxErrorInfo}: this
 * is a fact about the hop, not something a caller may hand the error.
 */
const relayedRefusals = new WeakSet<object>();

/**
 * [#26170] The errors this runner built from a HOST error the body let leave
 * unchanged ({@link SANDBOX_HOST_ERROR_OF_PROP}). Identity, not a field, for
 * the reason {@link relayedRefusals} gives.
 */
const hostRelayedErrors = new WeakSet<object>();

/**
 * [#26170] Was this error raised by a host call (the engine, a nested hook)
 * and re-thrown by the body unchanged, rather than made by the body?
 */
export function isHostRelayedSandboxError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && hostRelayedErrors.has(err);
}

/**
 * The faults this runner made itself that still carry a caller sentence: an
 * action's timeout ({@link actionTimeoutSentence}) and an action body that does
 * not compile ({@link bodyCompileFailure}). A body's own throw can carry the
 * same fields, so no field tells them apart: identity does, for the reason
 * {@link relayedRefusals} gives. The runner's other faults carry no
 * `innerMessage` and need no mark.
 */
const runnerOwnFaults = new WeakSet<object>();

function markRunnerOwnFault(err: SandboxError): SandboxError {
  runnerOwnFaults.add(err);
  return err;
}

/** [#46424] The code of an action's own timeout; `undefined` for every other error, one a body threw with the same code included. */
export function actionTimeoutCodeOf(err: unknown): ActionTimeoutCode | undefined {
  if (!isRunnerOwnFault(err)) return undefined;
  const { code } = err as SandboxError;
  return code === ACTION_TIMED_OUT || code === ACTION_OUTCOME_UNKNOWN ? code : undefined;
}

/**
 * Was this error made by the runner itself (an action's timeout, an action
 * body that does not compile) rather than thrown by the body? A refusal
 * catalogue passes it through unchanged: it is the platform speaking, never a
 * refusal the body chose (`resolveActionRefusal`).
 */
export function isRunnerOwnFault(err: unknown): boolean {
  return typeof err === 'object' && err !== null && runnerOwnFaults.has(err);
}

/**
 * [#33214] What a body's throw named beside its `code` for a hook's refusal
 * catalogue: a `reason` (one of the code's declared sentences) and the
 * `params` its holes name. Carried across the VM on the `__errorInfo` channel,
 * and kept off {@link SandboxErrorInfo} and the error's own fields for the
 * reason {@link relayedRefusals} gives: it is a fact about the hop, read only
 * by `resolveHookRefusal`, and it never reaches the wire.
 */
export interface SandboxRefusalAddress {
  reason?: string;
  params?: Record<string, unknown>;
  /**
   * [#36877, ruling 7178348458 term 1] The ordered list of declared sentences
   * the throw named instead of one `reason`: `{ code, reasons: [{ reason,
   * params? }, …] }`. Present only when the list is readable; `listProblem`
   * says why it is not.
   */
  reasons?: SandboxRefusalLine[];
  /** [#36877] Why the throw's `reasons` cannot be answered — the run-time fault's subject. */
  listProblem?: 'both' | 'empty' | 'malformed';
}

/** [#36877] One sentence of a thrown `reasons` list: a reason and the params its holes name. */
export interface SandboxRefusalLine {
  reason: string;
  params?: Record<string, unknown>;
}

/**
 * [#36877] The refusal address read off a throw's `reason`, `params` and
 * `reasons` — the ONE reading both run paths make (the body path from the
 * VM's `__errorInfo` channel, the in-process path off the thrown value), so
 * the two cannot read a throw differently (ruling 7178348458 term 4).
 *
 *  - `reason` only as a non-empty string, `params` only as a non-array object
 *    (unchanged since #33214);
 *  - `reasons`, when the throw carries the key at all: a non-empty list whose
 *    every element is `{ reason: non-empty string, params?: non-array object }`;
 *    anything else is a `listProblem` (`malformed`, `empty`), and a list
 *    beside a single `reason` is `both` — each the loud fault, never a list
 *    quietly shortened.
 *
 * `hasReasons` says the key was present (a value JSON could not carry arrives
 * as `null`, which is `malformed`).
 */
export function refusalAddressFrom(raw: {
  reason?: unknown;
  params?: unknown;
  reasons?: unknown;
  hasReasons?: boolean;
}): SandboxRefusalAddress | undefined {
  const address: SandboxRefusalAddress = {};
  if (typeof raw.reason === 'string' && raw.reason.length > 0) address.reason = raw.reason;
  if (isPlainParams(raw.params)) address.params = raw.params;
  if (raw.hasReasons) {
    const list = raw.reasons;
    if (address.reason !== undefined) address.listProblem = 'both';
    else if (!Array.isArray(list)) address.listProblem = 'malformed';
    else if (list.length === 0) address.listProblem = 'empty';
    else {
      const lines: SandboxRefusalLine[] = [];
      for (const item of list as unknown[]) {
        const line = item as { reason?: unknown; params?: unknown } | null;
        if (line === null || typeof line !== 'object' || Array.isArray(line)
          || typeof line.reason !== 'string' || line.reason.length === 0
          || (line.params !== undefined && !isPlainParams(line.params))) {
          address.listProblem = 'malformed';
          break;
        }
        lines.push(line.params !== undefined ? { reason: line.reason, params: line.params as Record<string, unknown> } : { reason: line.reason });
      }
      if (address.listProblem === undefined) address.reasons = lines;
    }
  }
  return address.reason !== undefined || address.params !== undefined || address.reasons !== undefined
    || address.listProblem !== undefined
    ? address
    : undefined;
}

function isPlainParams(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** [#33214] The errors this runner built from a body throw that named a refusal address. */
const refusalAddresses = new WeakMap<object, SandboxRefusalAddress>();

/** [#33214] The refusal address a body's throw named ({@link SandboxRefusalAddress}), or `undefined`. */
export function sandboxRefusalAddressOf(err: unknown): SandboxRefusalAddress | undefined {
  return typeof err === 'object' && err !== null ? refusalAddresses.get(err) : undefined;
}

/** What this runner remembers about an error beside its fields, for an error that crosses a thread. */
export interface SandboxErrorMarks {
  relayedRefusal?: true;
  hostRelayed?: true;
  runnerOwnFault?: true;
  refusalAddress?: SandboxRefusalAddress;
  position?: BodyErrorPosition;
}

export function readSandboxErrorMarks(err: unknown): SandboxErrorMarks {
  return {
    relayedRefusal: isRelayedSandboxRefusal(err) || undefined,
    hostRelayed: isHostRelayedSandboxError(err) || undefined,
    runnerOwnFault: isRunnerOwnFault(err) || undefined,
    refusalAddress: sandboxRefusalAddressOf(err),
    position: bodyErrorPositionOf(err),
  };
}

export function restoreSandboxErrorMarks(err: object, marks: SandboxErrorMarks): void {
  if (marks.relayedRefusal) relayedRefusals.add(err);
  if (marks.hostRelayed) hostRelayedErrors.add(err);
  if (marks.runnerOwnFault) runnerOwnFaults.add(err);
  if (marks.refusalAddress) refusalAddresses.set(err, marks.refusalAddress);
  rememberBodyErrorPosition(err, marks.position);
}

/** [#33214] Read the `reason` / `params` the wrapper's reject handler wrote onto `__errorInfo`. */
function readRefusalAddress(vm: QuickJSContext): SandboxRefusalAddress | undefined {
  let raw: unknown;
  try {
    const h = vm.getProp(vm.global, '__errorInfo');
    raw = vm.dump(h);
    h.dispose();
  } catch {
    return undefined;
  }
  if (typeof raw !== 'string' || !raw) return undefined;
  let parsed: { reason?: unknown; params?: unknown; reasons?: unknown; hasReasons?: unknown };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== 'object') return undefined;
  return refusalAddressFrom({
    reason: parsed.reason,
    params: parsed.params,
    reasons: parsed.reasons,
    hasReasons: parsed.hasReasons === true,
  });
}

/** [#26170] Read the `__errorFromHost` channel the wrapper's reject handler writes. */
function readErrorFromHost(vm: QuickJSContext): boolean {
  try {
    const h = vm.getProp(vm.global, '__errorFromHost');
    const raw = vm.dump(h);
    h.dispose();
    return raw === true;
  } catch {
    return false;
  }
}

/** The engine's stack of the body's rejection, as the wrapper's reject handler left it. */
function readErrorStack(vm: QuickJSContext): unknown {
  const h = vm.getProp(vm.global, '__errorStack');
  try {
    return vm.typeof(h) === 'string' ? vm.getString(h) : undefined;
  } finally {
    h.dispose();
  }
}

/** [#26153] Was this error a nested body's refusal relayed across the VM hop? */
export function isRelayedSandboxRefusal(err: unknown): boolean {
  return typeof err === 'object' && err !== null && relayedRefusals.has(err);
}

/**
 * Read the `__errorInfo` side-channel the wrapper's reject handler writes.
 * Returns `undefined` when the body's error carried nothing structured — which
 * is the common case, and keeps `SandboxError` unchanged for it.
 */
function readErrorInfo(vm: QuickJSContext): SandboxErrorInfo | undefined {
  let raw: unknown;
  try {
    const h = vm.getProp(vm.global, '__errorInfo');
    raw = vm.dump(h);
    h.dispose();
  } catch {
    return undefined;
  }
  if (typeof raw !== 'string' || !raw) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const p = parsed as { code?: unknown; fields?: unknown; status?: unknown; userMessage?: unknown; sandboxFault?: unknown };
  const info: SandboxErrorInfo = {};
  if (typeof p?.code === 'string' && p.code) info.code = p.code;
  if (Array.isArray(p?.fields)) info.fields = p.fields;
  // [#7867] `Number.isFinite` rather than a bare `typeof`: an out-of-range
  // number JSON-round-trips to `null`, and `NaN` would satisfy `typeof` while
  // making `errorFromThrown` emit a nonsense status line.
  if (typeof p?.status === 'number' && Number.isFinite(p.status)) info.status = p.status;
  // [commit 79c46da90] Non-empty strings only — the same "what counts as marked" rule as
  // `declaredUserMessage` (`@objectstack/types`), applied at this boundary too.
  if (typeof p?.userMessage === 'string' && p.userMessage.trim().length > 0) info.userMessage = p.userMessage;
  if (p?.sandboxFault === true) info.sandboxFault = true;
  return info.code || info.fields || info.status !== undefined || info.userMessage !== undefined || info.sandboxFault
    ? info
    : undefined;
}

/**
 * Strip a leading default `Error: ` name prefix so a thrown business message
 * (`new Error('线索信息不完整…')`) reads as plain text for end users. Non-default
 * names (`TypeError:`, `RangeError:`) are kept — they signal a genuine bug
 * rather than a deliberately thrown business rule, which is useful context.
 */
function userFacingMessage(raw: string): string {
  return raw.startsWith('Error: ') ? raw.slice('Error: '.length) : raw;
}

/**
 * [#37533] A CODED refusal's sentence is its message, without the class name
 * the reject handler flattened in front of it. A record `ValidationError` a
 * host write rejected with (`code: 'VALIDATION_FAILED'`, `fields[]`) used to
 * reach the toast as `ValidationError: <localized message>`, where a form
 * save of the same refusal shows the message alone.
 *
 * Only a throw that carries `code` or `fields` (`__errorInfo`) is a refusal
 * the author or the engine meant, so only there is the name dropped, and only
 * a name ending in `Error` that is not a native constructor's: a crash
 * (`TypeError: …`) keeps its name, which is how every door tells it from a
 * refusal (`isNativeErrorName`). The class stays in `.message`, the log's
 * line, and the code in `.code`.
 */
const CODED_REFUSAL_NAME_RE = /^([A-Z][A-Za-z0-9_$]*Error): (?=\S)/;
function refusalSentence(sentence: string, info: SandboxErrorInfo | undefined): string {
  if (!info?.code && !info?.fields) return sentence;
  const named = CODED_REFUSAL_NAME_RE.exec(sentence);
  if (!named || isNativeErrorName(named[1])) return sentence;
  return sentence.slice(named[0].length);
}
