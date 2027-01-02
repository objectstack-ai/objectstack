// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The worker thread one job body runs on (`quickjs-job-worker-host.ts` says why
 * and is the other side). It runs the body on the same `QuickJSScriptRunner`
 * the server uses, over a context whose every host member asks the server's
 * thread and waits for the answer.
 */

import { parentPort } from 'node:worker_threads';

import { bodyErrorPositionOf } from './body-error-position.js';
import { configureJobWorkerEntry, decodeError, encodeError } from './quickjs-job-worker-host.js';
import type { JobHostAnswer, JobHostCall, JobHostMessage, JobRunRequest, JobWorkerMessage } from './quickjs-job-worker-host.js';
import { EncodedJson, QuickJSScriptRunner, adoptSandboxWasm, markEngineRefusal, safeJsonStringify } from './quickjs-runner.js';
import type { ScriptContext, ScriptResult } from './script-runner.js';

const port = parentPort;
if (port) {
  // This thread is the one the run was given: the runner here never starts another.
  configureJobWorkerEntry('in-process');
  // Anything printed here is a diagnostic, and stdout is the protocol stream on
  // a stdio transport, so what would go to stdout goes to stderr.
  process.stdout.write = process.stderr.write.bind(process.stderr);
  /** Resolves once the server has taken everything this thread printed: the server ends the thread on its answer. */
  const printed = (): Promise<void> => new Promise((resolve) => process.stderr.write('', () => resolve()));

  const send = (message: JobWorkerMessage): void => {
    try {
      port.postMessage(message);
    } catch {
      // A body handed over a value no thread can (a promise it forgot to await):
      // it crosses as its JSON, which is all of it the engine could store.
      port.postMessage(JSON.parse(safeJsonStringify(message)));
    }
  };

  let calls = 0;
  const waiting = new Map<number, (answer: JobHostAnswer) => void>();
  const refs = new WeakMap<object, number>();
  const ask = async (call: JobHostCall): Promise<Exclude<JobHostAnswer, { error: string }>> => {
    const id = ++calls;
    const answer = await new Promise<JobHostAnswer>((resolve) => {
      waiting.set(id, resolve);
      send({ type: 'call', id, call });
    });
    if (!('error' in answer)) return answer;
    const err = decodeError(answer.error);
    if (answer.ref !== undefined) {
      refs.set(err, answer.ref);
      markEngineRefusal(err);
    }
    throw err;
  };
  const askJson = async (call: JobHostCall): Promise<unknown> => {
    const answer = await ask(call);
    return 'json' in answer ? new EncodedJson(answer.json) : undefined;
  };

  /** `ctx.api`, or the api of a transaction the server holds: every method asks, and the server says which exist. */
  const apiOver = (tx?: number): Record<string, unknown> => ({
    object: (object: string) =>
      new Proxy({}, { get: (_, method) => (...args: unknown[]) => askJson({ on: 'api', object, method: String(method), args, tx }) }),
  });

  const contextOf = ({ values, seams }: JobRunRequest): ScriptContext => {
    const ctx = Object.fromEntries(Object.entries(values).map(([k, json]) => [k, JSON.parse(json)])) as unknown as ScriptContext;
    if (seams.api) {
      const api = apiOver();
      if (seams.transaction) {
        api.beginTransaction = async () => {
          const opened = await ask({ on: 'begin' });
          return 'tx' in opened
            ? { ctx: apiOver(opened.tx), handle: opened.hasHandle ? opened.tx : null, owned: opened.owned }
            : null;
        };
        api.commitTransaction = (tx: number) => ask({ on: 'commit', tx });
        api.rollbackTransaction = (tx: number) => ask({ on: 'rollback', tx });
      }
      ctx.api = api;
    }
    if (seams.log) {
      const at = (level: 'debug' | 'info' | 'warn' | 'error') => (message: string, data?: unknown) =>
        send({ type: 'log', level, message, data });
      ctx.log = { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') };
    }
    if (seams.email) ctx.email = { send: (input: unknown) => askJson({ on: 'email', input }) } as ScriptContext['email'];
    if (seams.activity) ctx.activity = { append: (input: unknown) => askJson({ on: 'activity', input }) } as ScriptContext['activity'];
    if (seams.workCalendar) ctx.workCalendar = { workingDays: (input: unknown) => askJson({ on: 'workCalendar', input }) };
    if (seams.notification) ctx.notification = { send: (input: unknown) => askJson({ on: 'notification', input }) } as ScriptContext['notification'];
    if (seams.settings) ctx.settings = { read: (input?: unknown) => askJson({ on: 'settings', input }) };
    return ctx;
  };

  const execute = (request: JobRunRequest): Promise<ScriptResult> => {
    const { isExpression, source, capabilities, timeoutMs, memoryMb, wallCeilingMs, origin } = request.run;
    adoptSandboxWasm(request.wasm);
    const runner = new QuickJSScriptRunner({ memoryMb, wallCeilingMs });
    const ctx = contextOf(request);
    return isExpression
      ? runner.evalExpression({ language: 'expression', source }, ctx, { origin, timeoutMs })
      : runner.runScript({ language: 'js', source, capabilities }, ctx, { origin, timeoutMs });
  };

  port.on('message', (message: JobHostMessage) => {
    if (message.type === 'answer') {
      const resolve = waiting.get(message.id);
      waiting.delete(message.id);
      resolve?.(message.answer);
      return;
    }
    void execute(message)
      .then(
        (result): JobWorkerMessage => ({ type: 'done', result }),
        (err: unknown): JobWorkerMessage => {
          const ref = typeof err === 'object' && err !== null ? refs.get(err) : undefined;
          return ref === undefined ? { type: 'threw', error: encodeError(err) } : { type: 'threw', ref, position: bodyErrorPositionOf(err) };
        },
      )
      .then(async (outcome) => {
        await printed();
        send(outcome);
      });
  });
  send({ type: 'ready' });
}
