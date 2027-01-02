// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An answer that comes after a run has ended is dropped.
 *
 * A body may leave a host call unanswered: it did not wait for it, or it was cut
 * off while it waited. The call goes on in the host; only its answer has nowhere to
 * go. A write that was sent is stored, unless the transaction it belongs to was
 * rolled back (#48296). That is decided by the end of the
 * run, however the run ended, and not by what the context says of itself.
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { QuickJSScriptRunner } from './quickjs-runner.js';
import type { ScriptContext } from './script-runner.js';

// Lets one case hand the runner a context that still reads as alive after it was
// freed. Everything else runs on the real module, unchanged.
const context = vi.hoisted(() => ({ staysAlive: false }));
vi.mock('quickjs-emscripten', async (importOriginal) => {
  const real = await importOriginal<typeof import('quickjs-emscripten')>();
  return {
    ...real,
    newQuickJSWASMModule: async (...args: Parameters<typeof real.newQuickJSWASMModule>) => {
      const mod = await real.newQuickJSWASMModule(...args);
      const newRuntime = mod.newRuntime.bind(mod);
      mod.newRuntime = (...opts) => {
        const runtime = newRuntime(...opts);
        const newContext = runtime.newContext.bind(runtime);
        runtime.newContext = (...o) => {
          const vm = newContext(...o);
          if (context.staysAlive) Object.defineProperty(vm, 'alive', { value: true });
          return vm;
        };
        return runtime;
      };
      return mod;
    },
  };
});

const ANSWERS_AFTER_MS = 600;

/** What reached the process as an unhandled rejection; vitest's own listener would fail the file without naming the case. */
const escaped: unknown[] = [];
const record = (reason: unknown): void => { escaped.push(reason); };
let others: NodeJS.UnhandledRejectionListener[] = [];

beforeEach(() => {
  escaped.length = 0;
  context.staysAlive = false;
  others = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', record);
});
afterEach(() => {
  process.off('unhandledRejection', record);
  for (const listener of others) process.on('unhandledRejection', listener);
});

/** Runs `body` after a write nobody waits for, which the host answers once the run is over. */
async function leaveUnanswered(body: string, answer: 'success' | 'error') {
  const stored: string[] = [];
  let answered = (): void => {};
  const late = new Promise<void>((resolve) => { answered = resolve; });
  const api = {
    object: () => ({
      insert: async (row: { name: string }) => {
        await new Promise((r) => setTimeout(r, ANSWERS_AFTER_MS));
        stored.push(row.name);
        answered();
        if (answer === 'error') throw new Error('refused late');
        return { id: '1', name: row.name };
      },
      count: async () => 7,
      find: () => new Promise<never>(() => {}),
    }),
  };
  const ended = await new QuickJSScriptRunner({ hookTimeoutMs: 150, wallCeilingMs: body === 'for (;;);' ? 30_000 : 200 })
    .runScript(
      { language: 'js', source: `ctx.api.object('note').insert({ name: 'sent' }); await ctx.api.object('note').count({}); ${body}`, capabilities: ['api.read', 'api.write'] },
      { input: {}, api } as ScriptContext,
      { origin: { kind: 'hook', name: 'late' } },
    )
    .then((r) => `answered ${String(r.value)}`, (e: Error) => e.message);
  const storedAtTheEnd = [...stored];
  await late;
  // An unhandled rejection is reported after the microtasks of its turn.
  await new Promise((r) => setTimeout(r, 20));
  return { ended, storedAtTheEnd, stored };
}

describe.each(['success', 'error'] as const)('an answer (%s) that comes after a run has ended is dropped', (answer) => {
  it.each([
    ['returned', 'return 1;', /^answered 1$/],
    ['threw', "throw new Error('own');", /threw: Error: own$/],
    ['was cut off at its CPU budget', 'for (;;);', /exceeded CPU budget/],
    ['was cut off while it waited', "await ctx.api.object('note').find({});", /exceeded wall-clock ceiling/],
  ])('when the run %s', async (_, body, ending) => {
    const { ended, storedAtTheEnd, stored } = await leaveUnanswered(body, answer);

    expect(ended).toMatch(ending);
    expect(storedAtTheEnd).toEqual([]);
    // The call itself went on: what was sent is stored.
    expect(stored).toEqual(['sent']);
    expect(escaped).toEqual([]);
  });

  it('whatever the context says of itself', async () => {
    context.staysAlive = true;
    const { ended, stored } = await leaveUnanswered('return 1;', answer);

    expect(ended).toBe('answered 1');
    expect(stored).toEqual(['sent']);
    expect(escaped).toEqual([]);
  });
});
