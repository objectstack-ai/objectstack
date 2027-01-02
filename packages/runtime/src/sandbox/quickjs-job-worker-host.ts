// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # A job body's run, on a worker thread of its own
 *
 * The QuickJS VM is synchronous: while a body computes, the thread it runs on
 * does nothing else. A hook or an action body is short by its budget; a job may
 * compute for minutes, and on the server's thread nobody is answered until it
 * ends or awaits. So a job body runs in a `worker_threads` worker, and this
 * module is the server's side of that run.
 *
 *  - **One worker per run**, started for it and ended with it: no pool. The
 *    worker (`quickjs-job-worker.ts`) runs the SAME `QuickJSScriptRunner`, so
 *    the budget, the capability gates, the wrapper and the errors are the ones
 *    every body gets, and every run still builds a module and a memory of its
 *    own (ADR-0102 D2). Only the compiled engine code is handed over (D3).
 *  - **Host calls are answered here**, in the async context the run was started
 *    in, so an ambient transaction is still joined. `ctx.api`, the transaction
 *    handles, `ctx.log` and the three doors never leave this thread; the worker
 *    holds a number for a transaction and an error, never the object. Waiting
 *    for an answer is idle time on the worker, so it is not charged to the CPU
 *    budget (ADR-0102 D1), as in process.
 *  - **A worker that ends early** (a crash, `process.exit`, out of memory)
 *    fails the run. It is never started again: what the body already wrote
 *    stays written. A transaction it left open is rolled back here.
 *  - **No worker here** (the entry is not beside this module, as in a host that
 *    bundled the package into one file, or it cannot start): the body runs in
 *    process, as hooks and actions do, said once at `warn` with the reason.
 *
 * What crosses is the surface a job body has: `api`, `log`, `crypto`, `email`,
 * `activity`, `workCalendar`, `notification`, `settings` and the plain values of its
 * context. `ctx.crypto.randomUUID()` answers from the worker's own generator, because the call is synchronous.
 */

import { AsyncResource } from 'node:async_hooks';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { runWithLockWaitLimit } from '@objectstack/core';
import type { HookBodyCapability } from '@objectstack/spec/data';

import { maintainedSpanOf, type MaintainedSpan } from './maintained-span.js';
import { rememberBodyErrorPosition, type BodyErrorPosition } from './body-error-position.js';
import type { ScriptContext, ScriptOrigin, ScriptResult } from './script-runner.js';
import {
  callApiMethod,
  isEngineRefusal,
  readSandboxErrorMarks,
  restoreSandboxErrorMarks,
  safeJsonStringify,
  SandboxError,
  type CompiledWasm,
  type SandboxErrorMarks,
} from './quickjs-runner.js';

/** What the runner resolved for one run: the body and the limits it runs under. */
export interface JobRun {
  isExpression: boolean;
  source: string;
  capabilities: HookBodyCapability[];
  timeoutMs: number;
  memoryMb: number;
  wallCeilingMs: number;
  origin: ScriptOrigin;
}

/** The context members that are plain values. Each crosses as JSON, which is how it enters the VM. */
const PLAIN_MEMBERS = [
  'input', 'previous', 'user', 'session', 'timezone', 'currency', 'event', 'object', 'recordId', 'record', 'recordLoadDenied', 'result',
  'dispatch', 'inputOptions', 'provenance', 'referentialFieldClear', 'referentialCascadeDelete',
] as const satisfies ReadonlyArray<keyof ScriptContext>;

/** Which host seams this run's context has, so the worker answers an absent one as the runner does in process. */
export interface JobRunSeams {
  api: boolean;
  transaction: boolean;
  log: boolean;
  email: boolean;
  activity: boolean;
  workCalendar: boolean;
  notification: boolean;
  settings: boolean;
}

/** The one message a worker is started for. */
export interface JobRunRequest {
  type: 'run';
  run: JobRun;
  values: Record<string, string>;
  seams: JobRunSeams;
  wasm: CompiledWasm | undefined;
}

/** A host call the body made. `tx` names a transaction this side holds. */
export type JobHostCall =
  | { on: 'api'; object: string; method: string; args: unknown[]; tx?: number }
  | { on: 'begin' }
  | { on: 'commit' | 'rollback'; tx: number }
  | { on: 'email' | 'activity' | 'workCalendar' | 'notification' | 'settings'; input: unknown };

/** The one function of each door. */
const DOOR_FUNCTION = { email: 'send', activity: 'append', workCalendar: 'workingDays', notification: 'send', settings: 'read' } as const;

/** What a host call came to. */
export type JobHostAnswer =
  | { json: string }
  | { tx: number; hasHandle: boolean; owned?: boolean }
  | { none: true }
  | { error: string; ref?: number };

export type JobWorkerMessage =
  | { type: 'ready' }
  | { type: 'call'; id: number; call: JobHostCall }
  | { type: 'log'; level: 'debug' | 'info' | 'warn' | 'error'; message: string; data: unknown }
  | { type: 'done'; result: ScriptResult }
  | { type: 'threw'; error: string }
  | { type: 'threw'; ref: number; position?: BodyErrorPosition };

export type JobHostMessage = JobRunRequest | { type: 'answer'; id: number; answer: JobHostAnswer };

/** The worker entry to start, and the `execArgv` it starts with. */
export interface JobWorkerEntry {
  url: URL;
  execArgv?: string[];
}

let configured: JobWorkerEntry | 'in-process' | undefined;
let started = 0;
const warned = new Set<string>();

/**
 * Point job runs at another worker entry, or back at the built one
 * (`undefined`). `'in-process'` runs them on this thread and says nothing: what
 * the worker itself asks for, since it is already the thread the run was given.
 */
export function configureJobWorkerEntry(entry: JobWorkerEntry | 'in-process' | undefined): void {
  configured = entry;
  started = 0;
  warned.clear();
}

/** How many job workers this copy of the module has started since it was last configured. */
export function jobWorkersStarted(): number {
  return started;
}

/**
 * The built worker entry beside this module: `quickjs-job-worker.js` beside
 * `index.js`, `.cjs` beside `index.cjs` (the CJS build's `import.meta.url` is
 * tsup's `shims` rewrite). Anything else names why there is none.
 */
function builtWorkerEntry(): JobWorkerEntry | string {
  const here: unknown = import.meta.url;
  if (typeof here !== 'string' || here === '') return 'this module has no import.meta.url to find the worker entry from';
  const { pathname } = new URL(here);
  const ext = /\.(c?js|mjs)$/.exec(pathname)?.[0];
  if (!ext) return `this module runs from ${pathname}, not a built .js or .cjs file, so there is no built worker entry beside it`;
  const url = new URL(`./quickjs-job-worker${ext}`, here);
  if (url.protocol === 'file:' && !existsSync(fileURLToPath(url))) {
    return `the worker entry ${fileURLToPath(url)} is not there (was @objectstack/runtime bundled into one file? Ship its dist/quickjs-job-worker file beside the bundle)`;
  }
  return { url };
}

/** How long a new worker may take to say it is ready. Not charged to the job's budget. */
const WORKER_START_TIMEOUT_MS = 30_000;

/** A worker that said it is ready, or the reason there is none. */
function startWorker(entry: JobWorkerEntry): Promise<Worker | string> {
  let worker: Worker;
  try {
    // Neither output stream is read here. The worker sends what it would print
    // on stdout to stderr itself (`quickjs-job-worker.ts`): stdout is the
    // protocol stream on a stdio transport.
    worker = new Worker(entry.url, { execArgv: entry.execArgv });
  } catch (err) {
    return Promise.resolve(`the worker entry could not start: ${messageOf(err)}`);
  }
  started++;
  // An error after the run has settled must not be an unhandled 'error' event.
  worker.on('error', () => {});
  return new Promise((resolve) => {
    const finish = (outcome: Worker | string): void => {
      clearTimeout(timer);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
      if (typeof outcome === 'string') void worker.terminate();
      resolve(outcome);
    };
    const onMessage = (message: JobWorkerMessage): void => {
      if (message?.type === 'ready') finish(worker);
    };
    const onError = (err: unknown): void => finish(`the worker entry failed to start: ${messageOf(err)}`);
    const onExit = (code: number): void => finish(`the worker entry exited (code ${code}) before it was ready`);
    const timer = setTimeout(
      () => finish(`the worker entry did not start within ${WORKER_START_TIMEOUT_MS} ms`),
      WORKER_START_TIMEOUT_MS,
    );
    worker.on('message', onMessage);
    worker.once('error', onError);
    worker.once('exit', onExit);
  });
}

/**
 * Run one job body on a worker of its own. `undefined` means no worker can
 * start here and nothing ran, so the caller runs the body in process.
 */
export async function runJobInWorker(
  run: JobRun,
  ctx: ScriptContext,
  compiledWasm: () => Promise<CompiledWasm | undefined>,
): Promise<ScriptResult | undefined> {
  if (configured === 'in-process') return undefined;
  const entry = configured ?? builtWorkerEntry();
  const worker = typeof entry === 'string' ? entry : await startWorker(entry);
  if (typeof worker === 'string') {
    if (!warned.has(worker)) {
      warned.add(worker);
      console.warn(
        `[sandbox] job '${run.origin.name}' runs on the server's own thread, not on a worker: ${worker}. ` +
          'While a job body computes there, no request is answered.',
      );
    }
    return undefined;
  }
  try {
    return await serveRun(worker, run, ctx, await compiledWasm());
  } finally {
    void worker.terminate();
  }
}

/** Hand the run to a ready worker and answer its host calls until it settles. */
function serveRun(worker: Worker, run: JobRun, ctx: ScriptContext, wasm: CompiledWasm | undefined): Promise<ScriptResult> {
  const api = ctx.api as Record<string, unknown> | undefined;
  const seamIs = (owner: unknown, member: string): boolean =>
    typeof (owner as Record<string, unknown> | undefined)?.[member] === 'function';
  const transactions = new Map<number, { api: Record<string, unknown>; handle: unknown; owned: boolean }>();
  // The engine's own errors a host call rejected with, for the one relay that
  // hands the error object itself back out of the run (`relayedEngineRefusal`).
  const engineRefusals = new Map<number, unknown>();
  let settled = false;

  const closeTransaction = async (how: 'commitTransaction' | 'rollbackTransaction', id: number): Promise<void> => {
    const tx = transactions.get(id);
    transactions.delete(id);
    const close = api?.[how];
    if (tx?.owned && tx.handle != null && typeof close === 'function') {
      await (close as (h: unknown) => Promise<void>).call(api, tx.handle);
    }
  };
  /** The worker's own teardown closes what the body left open; this closes what a worker that ended early could not. */
  const rollBackLeftOpen = async (): Promise<void> => {
    for (const id of [...transactions.keys()]) {
      try {
        await closeTransaction('rollbackTransaction', id);
      } catch {
        /* best-effort, as the in-process teardown: the run's outcome is already decided */
      }
    }
  };

  const perform = async (id: number, call: JobHostCall): Promise<JobHostAnswer> => {
    switch (call.on) {
      case 'api': {
        const source = call.tx === undefined ? api : transactions.get(call.tx)?.api;
        if (source === undefined) throw new SandboxError('the transaction this call belongs to is closed');
        return { json: safeJsonStringify(await callApiMethod(source, call.object, call.method, call.args)) };
      }
      case 'begin': {
        const begin = api?.beginTransaction as () => Promise<{ ctx: unknown; handle: unknown; owned?: boolean } | null>;
        const opened = await begin.call(api);
        if (!opened) return { none: true };
        transactions.set(id, { api: opened.ctx as Record<string, unknown>, handle: opened.handle, owned: opened.owned !== false });
        if (settled) await rollBackLeftOpen();
        return { tx: id, hasHandle: opened.handle != null, owned: opened.owned };
      }
      case 'commit':
      case 'rollback':
        await closeTransaction(call.on === 'commit' ? 'commitTransaction' : 'rollbackTransaction', call.tx);
        return { none: true };
      default: {
        const door = ctx[call.on] as unknown as Record<string, (input: unknown) => Promise<unknown>>;
        return { json: safeJsonStringify(await door[DOOR_FUNCTION[call.on]](call.input)) };
      }
    }
  };

  const answer = async (id: number, call: JobHostCall): Promise<void> => {
    let reply: JobHostAnswer;
    try {
      reply = await perform(id, call);
    } catch (err) {
      reply = { error: encodeError(err) };
      if (isEngineRefusal(err)) {
        engineRefusals.set(id, err);
        reply.ref = id;
      }
    }
    worker.postMessage({ type: 'answer', id, answer: reply } satisfies JobHostMessage);
  };

  const scope = new AsyncResource('OBJECTSTACK_JOB_RUN');
  // [#44798] The limit the worker's runner is about to begin, for the host calls that run here.
  const lockWaitUntil = Date.now() + Math.max(run.wallCeilingMs, run.timeoutMs);
  return new Promise<ScriptResult>((resolve, reject) => {
    const settle = (outcome: () => void): void => {
      if (settled) return;
      settled = true;
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
      void rollBackLeftOpen().then(outcome);
    };
    const endedEarly = (how: string): void =>
      settle(() => reject(new SandboxError(`${run.origin.kind} '${run.origin.name}' did not finish: its worker thread ${how}`)));
    const onMessage = (message: JobWorkerMessage): void => {
      switch (message.type) {
        case 'call':
          scope.runInAsyncScope(() => runWithLockWaitLimit(lockWaitUntil, () => void answer(message.id, message.call)));
          break;
        case 'log':
          scope.runInAsyncScope(() => ctx.log?.[message.level]?.(message.message, message.data as Record<string, unknown> | undefined));
          break;
        case 'done':
          settle(() => resolve(message.result));
          break;
        case 'threw': {
          const err = 'ref' in message ? engineRefusals.get(message.ref) : decodeError(message.error);
          if ('ref' in message) rememberBodyErrorPosition(err, message.position);
          settle(() => reject(err));
          break;
        }
      }
    };
    const onError = (err: unknown): void => endedEarly(`failed: ${messageOf(err)}`);
    const onExit = (code: number): void => endedEarly(`exited (code ${code})`);
    worker.on('message', onMessage);
    worker.once('error', onError);
    worker.once('exit', onExit);

    const values: Record<string, string> = {};
    for (const key of PLAIN_MEMBERS) if (ctx[key] !== undefined) values[key] = safeJsonStringify(ctx[key]);
    worker.postMessage({
      type: 'run',
      run,
      values,
      seams: {
        api: seamIs(api, 'object'),
        transaction: seamIs(api, 'beginTransaction'),
        log: ctx.log !== undefined,
        email: seamIs(ctx.email, 'send'),
        activity: seamIs(ctx.activity, 'append'),
        workCalendar: seamIs(ctx.workCalendar, 'workingDays'),
        notification: seamIs(ctx.notification, 'send'),
        settings: seamIs(ctx.settings, 'read'),
      },
      wasm,
    } satisfies JobHostMessage);
  });
}

function messageOf(err: unknown): string {
  return (err as Error | undefined)?.message ?? String(err);
}

/**
 * An error, across the thread boundary. A structured clone keeps an error's
 * `message` and drops its class and every field the runner reads, so an error
 * crosses as JSON holding what `hostErrorToVm` reads on the way into a body and
 * what a `SandboxError` holds on the way out, with the facts the runner keeps
 * beside the object. It is an allowlist: nothing else a host error carries
 * reaches the worker.
 */
interface CrossingError {
  /** What the value was: a `SandboxError`, another `Error`, or a thrown non-error. */
  is: 'sandbox' | 'error' | 'value';
  message: string;
  own: { name?: unknown; code?: unknown; fields?: unknown; status?: unknown; userMessage?: unknown; innerMessage?: unknown } & Partial<MaintainedSpan>;
  marks?: SandboxErrorMarks;
}

export function encodeError(err: unknown): string {
  const e = err as (CrossingError['own'] & { message?: string }) | null | undefined;
  const isError = err instanceof Error;
  return safeJsonStringify({
    is: err instanceof SandboxError ? 'sandbox' : isError ? 'error' : 'value',
    message: isError ? (e?.message ?? '') : String(err),
    own: {
      name: isError ? e?.name : undefined,
      code: e?.code,
      fields: e?.fields,
      status: e?.status,
      userMessage: e?.userMessage,
      innerMessage: e?.innerMessage,
      ...maintainedSpanOf(err),
    },
    marks: readSandboxErrorMarks(err),
  } satisfies CrossingError);
}

export function decodeError(encoded: string): object {
  const { is, message, own, marks } = JSON.parse(encoded) as CrossingError;
  // JSON writes an absent member as nothing and an unwritable number as `null`; neither is a value the error had.
  const members = Object.fromEntries(Object.entries(own).filter(([, v]) => v !== null && v !== undefined));
  const err: object = is === 'sandbox' ? new SandboxError(message) : is === 'error' ? new Error(message) : { toString: () => message };
  Object.assign(err, members);
  if (marks) restoreSandboxErrorMarks(err, marks);
  return err;
}
