// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build, type Options } from 'tsup';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { lockWaitLimit } from '@objectstack/core';

import { bodyErrorPositionOf } from './body-error-position.js';
import { configureJobWorkerEntry, jobWorkersStarted, type JobWorkerEntry } from './quickjs-job-worker-host.js';
import { QuickJSScriptRunner, SandboxError, isHostRelayedSandboxError, sandboxRefusalAddressOf } from './quickjs-runner.js';
import type { ScriptContext, ScriptResult } from './script-runner.js';

/**
 * A job body computes on a worker thread of its own, so the server keeps
 * answering; and what the body reads, writes, returns and throws is what it
 * was in process.
 *
 * Under vitest this package runs from its TypeScript source, with no built
 * entry beside it, so the worker is bundled once, with the options tsup.config.ts
 * ships it with, and runs are pointed at that file. It is written under this
 * package's node_modules, where its imports resolve and nothing is committed.
 * Starting a worker is most of what a case costs, so cases run side by side.
 */
let workdir: string;
let worker: JobWorkerEntry;
beforeAll(async () => {
  workdir = mkdtempSync(fileURLToPath(new URL('../../node_modules/.job-worker-test-', import.meta.url)));
  // Outside the type-check program's `rootDir`, so loaded by URL.
  const { jobWorkerConfig } = (await import(new URL('../../tsup.config.ts', import.meta.url).href)) as { jobWorkerConfig: Options };
  await build({ ...jobWorkerConfig, outDir: workdir, sourcemap: false, config: false, silent: true });
  worker = { url: pathToFileURL(join(workdir, 'quickjs-job-worker.js')) };
}, 60_000);
afterAll(() => rmSync(workdir, { recursive: true, force: true }));

const ALL = ['api.read', 'api.write', 'api.transaction', 'log', 'crypto.uuid', 'email.send', 'calendar.read', 'settings.read'] as const;
const NOTHING: ScriptContext = { input: undefined };

function job(source: string, ctx: ScriptContext = NOTHING, over: { timeoutMs?: number; capabilities?: string[] } = {}): Promise<ScriptResult> {
  return new QuickJSScriptRunner().run(
    { language: 'js', source, capabilities: (over.capabilities ?? [...ALL]) as never },
    ctx,
    { origin: { kind: 'job', name: 'nightly' }, timeoutMs: over.timeoutMs ?? 20_000 },
  );
}

const thrownBy = (run: Promise<unknown>): Promise<unknown> => run.then(() => expect.unreachable('the job resolved'), (err: unknown) => err);

/** A worker entry that is only what a case needs of one. */
const standIn = (lines: string[]): JobWorkerEntry => ({
  url: new URL(`data:text/javascript,${encodeURIComponent(["import { parentPort as port } from 'node:worker_threads';", ...lines].join('\n'))}`),
});

afterEach(() => {
  configureJobWorkerEntry(undefined);
  vi.restoreAllMocks();
});

describe('a job body runs on a worker thread of its own', { timeout: 60_000 }, () => {
  beforeEach(() => configureJobWorkerEntry(worker));

  it('the server thread keeps running while a job body computes, and every run gets a worker and a VM of its own', async () => {
    let last = performance.now();
    let longestGap = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      longestGap = Math.max(longestGap, now - last);
      last = now;
    }, 20);
    const compute = 'const fresh = globalThis.left === undefined; globalThis.left = 1; const t = Date.now(); while (Date.now() - t < 1500); return { fresh };';
    const runs = await Promise.all([job(compute), job(compute)]);
    clearInterval(timer);
    longestGap = Math.max(longestGap, performance.now() - last);
    // In process the gap is at least one body's 1500 ms: the VM never yields inside the loop.
    expect(longestGap).toBeLessThan(750);
    expect(runs.map((r) => r.value)).toEqual([{ fresh: true }, { fresh: true }]);
    expect(jobWorkersStarted()).toBe(2);
  });

  it('the worker loads the VM and nothing else: every run would pay for it at its start', () => {
    // No engine, no `@objectstack/lint`, and no `@objectstack/spec`, which brings zod.
    const built = readFileSync(fileURLToPath(worker.url), 'utf8');
    const loaded = [...built.matchAll(/^(?:import|export)\b[^;"']*["']([^"'\n]+)["'];$/gm)].map(([, from]) => from);
    expect(loaded).toContain('worker_threads');
    expect([...new Set(loaded.filter((from) => !isBuiltin(from)))]).toEqual(['quickjs-emscripten']);
    expect(built).not.toMatch(/\b(?:import|require)\(\s*["']/);
  });

  it('the CommonJS build of the worker starts too', async () => {
    const warn = vi.spyOn(console, 'warn');
    configureJobWorkerEntry({ url: pathToFileURL(join(workdir, 'quickjs-job-worker.cjs')) });
    expect((await job('return 6 * 7;')).value).toBe(42);
    expect({ started: jobWorkersStarted(), warned: warn.mock.calls }).toEqual({ started: 1, warned: [] });
  });

  it('a commit on its way when the time limit ends is waited for', async () => {
    const steps: string[] = [];
    const object = () => ({ insert: async () => (steps.push('insert'), {}) });
    const api = {
      object,
      beginTransaction: async () => ({ ctx: { object }, handle: 'tx', owned: true }),
      commitTransaction: async () => { await new Promise((resolve) => setTimeout(resolve, 900)); steps.push('committed'); },
      rollbackTransaction: async () => void steps.push('rollback'),
    };
    const { value } = await new QuickJSScriptRunner({ wallCeilingMs: 400 }).run(
      { language: 'js', source: `await ctx.api.transaction(async () => { await ctx.api.object('item').insert({}); }); return 'done';`, capabilities: ['api.write', 'api.transaction'], timeoutMs: 300 },
      { input: undefined, api },
      { origin: { kind: 'job', name: 'nightly' } },
    );
    expect({ value, steps, started: jobWorkersStarted() }).toEqual({ value: 'done', steps: ['insert', 'committed'], started: 1 });
  });

  it('a hook and an action run where they did: no worker starts for them', async () => {
    const run = (kind: 'hook' | 'action') => new QuickJSScriptRunner().run(
      { language: 'js', source: 'return 6 * 7;', capabilities: [] }, NOTHING, { origin: { kind, name: kind } },
    );
    expect([(await run('hook')).value, (await run('action')).value]).toEqual([42, 42]);
    expect(jobWorkersStarted()).toBe(0);
  });

  it('host calls are answered on the server thread, in the async context the run started in, and waiting for one is not charged to the CPU budget', async () => {
    const request = new AsyncLocalStorage<string>();
    const seen: unknown[] = [];
    const note = (what: string) => (...args: unknown[]): void => void seen.push([what, request.getStore(), ...args]);
    const ctx: ScriptContext = {
      input: undefined,
      api: {
        object: (name: string) => ({
          find: async (query: unknown) => {
            note(`${name}.find`)(query);
            await new Promise((resolve) => setTimeout(resolve, 900));
            return [{ id: 'a', at: new Date(0), qty: 2 }];
          },
        }),
      },
      log: { info: note('info') } as unknown as ScriptContext['log'],
      email: { send: async (input: unknown) => (note('email')(input), { sent: true }) } as unknown as ScriptContext['email'],
    };
    const { value } = await request.run('the run', () =>
      job(
        `const rows = await ctx.api.object('item').find({ where: { gone: undefined, kind: 'x' } });
         ctx.log.info('read', { rows: rows.length });
         const mail = await ctx.email.send({ to: 'u1' });
         return { rows, mail, uuid: ctx.crypto.randomUUID().length };`,
        ctx,
        { timeoutMs: 600 },
      ),
    );
    expect(value).toEqual({ rows: [{ id: 'a', at: '1970-01-01T00:00:00.000Z', qty: 2 }], mail: { sent: true }, uuid: 36 });
    expect(seen).toEqual([
      ['item.find', 'the run', { where: { gone: undefined, kind: 'x' } }],
      ['info', 'the run', 'read', { rows: 1 }],
      ['email', 'the run', { to: 'u1' }],
    ]);
  });

  it("the engine's own error leaves as the same object; every other outcome is the one the run has in process", async () => {
    const duplicate = Object.assign(new Error('Duplicate record refused'), {
      name: 'DuplicateRecordError', code: 'DUPLICATE_RECORD', status: 409,
    });
    const invalid = Object.assign(new Error('qty is required'), {
      name: 'ValidationError', code: 'VALIDATION_FAILED', status: 400, fields: [{ field: 'qty', code: 'required' }], secret: 'driver state',
    });
    const nested = new SandboxError("hook 'guard' threw: Error: Closed period", 'Closed period', { code: 'PERIOD_CLOSED', status: 409 });
    const ctx: ScriptContext = {
      input: { given: 1 },
      api: {
        object: () => ({
          insert: async (row: { as: string }) => {
            throw { duplicate, invalid, nested, fault: new SandboxError('no such seam'), text: 'plain text' }[row.as];
          },
          find: async () => [],
        }),
      },
    };
    const insert = (as: string): string => `await ctx.api.object('item').insert({ as: '${as}' });`;
    const refusedCalls = [
      ...['duplicate', 'invalid', 'nested', 'fault', 'text'].map(insert),
      "await ctx.api.object('item').upsert({});",
      'await ctx.api.transaction(async () => {}, { require: true });',
      'ctx.log.info("not granted");',
    ];
    const bodies = [
      // What a body reads off every refusal, and a value it forgot to await.
      `const seen = [ctx.input];
       ${refusedCalls.map((call) => `try { ${call} } catch (e) { seen.push([e.name, e.message, Object.keys(e), e.code, e.status, e.fields]); }`).join('\n')}
       seen.push(await ctx.api.object('item').find(ctx.api.object('item').find({})));
       return seen;`,
      insert('invalid'),
      insert('nested'),
      "throw { code: 'NO_STOCK', message: 'Nothing left', status: 409, reason: 'empty', params: { item: 'a' } };",
      'const kept = []; try { for (;;) kept.push(new Uint8Array(102400)); } catch (e) {} return kept.length;',
      'for (;;) {}',
    ];
    const outcomeOf = (source: string) =>
      job(source, ctx, { capabilities: ['api.read', 'api.write', 'api.transaction'], timeoutMs: 600 }).then(
        ({ value, mutatedInput }) => ({ value, mutatedInput }),
        (err: SandboxError) => ({
          isSandboxError: err instanceof SandboxError,
          own: { ...err },
          message: err.message,
          fromHost: isHostRelayedSandboxError(err),
          address: sandboxRefusalAddressOf(err),
          position: bodyErrorPositionOf(err),
        }),
      );

    const [relayed, onWorker] = await Promise.all([
      thrownBy(job(insert('duplicate'), ctx)),
      Promise.all(bodies.map(outcomeOf)),
    ]);
    expect(jobWorkersStarted()).toBe(bodies.length + 1);
    configureJobWorkerEntry('in-process');
    const inProcess = await Promise.all(bodies.map(outcomeOf));

    expect(relayed).toBe(duplicate);
    const place = { kind: 'job', name: 'nightly', frames: [{ line: 1, column: 36 }] };
    expect(bodyErrorPositionOf(relayed)).toEqual(place);
    expect(onWorker[1]).toMatchObject({ position: place });
    expect(onWorker).toEqual(inProcess);
    // Not equal by both being wrong: the refusals above did reach the body, with their fields.
    expect((onWorker[0] as { value: unknown[] }).value).toHaveLength(refusedCalls.length + 2);
    expect(onWorker.at(-1)).toMatchObject({ message: "job 'nightly' exceeded CPU budget of 600ms (after 0 pump iterations)" });
    expect(onWorker.at(-2)).toMatchObject({
      isSandboxError: true, message: "job 'nightly' threw: InternalError: out of memory (its memory limit is 32 MB)", own: { innerMessage: 'InternalError: out of memory' },
    });
    expect(onWorker[1]).toMatchObject({ isSandboxError: true, own: { code: 'VALIDATION_FAILED', status: 400, fields: invalid.fields }, fromHost: true });
  });

  it("reads the app's settings on the server thread", async () => {
    const ctx: ScriptContext = { input: undefined, settings: { read: async (input) => ({ auto_close_days: 21, asked: input === undefined || input === null }) } };
    expect((await job('return await ctx.settings.read();', ctx)).value).toEqual({ auto_close_days: 21, asked: true });
    expect(jobWorkersStarted()).toBe(1);
  });

  it('reads the working calendar on the server thread, and the refusal of a span keeps the two days it is maintained for', async () => {
    const asked: unknown[] = [];
    const ctx: ScriptContext = {
      input: undefined,
      workCalendar: {
        workingDays: async (input) => {
          asked.push(input);
          // adr0112-ok: D6b — a calendar's persisted `code` column, not an error code
          if (asked.length % 2 === 0) return { code: 'standard', days: ['2027-12-30', '2027-12-31'] };
          throw Object.assign(new Error('not that far'), {
            code: 'ERR_WORK_CALENDAR_NOT_MAINTAINED', status: 400, calendar: 'secret', maintained_from: '2027-01-01', maintained_through: '2027-12-31',
          });
        },
      },
    };
    const source = `const span = { from: '2027-12-30', through: '2028-01-03' };
      try { return await ctx.workCalendar.workingDays(span); }
      catch (e) { return { keys: Object.keys(e).sort(), from: e.maintained_from, ...await ctx.workCalendar.workingDays({ ...span, through: e.maintained_through }) }; }`;
    const onWorker = await job(source, ctx);
    expect(jobWorkersStarted()).toBe(1);
    configureJobWorkerEntry('in-process');
    const inProcess = await job(source, ctx);
    expect(onWorker.value).toEqual({
      // adr0112-ok: D6b — a calendar's persisted `code` column, not an error code
      keys: ['code', 'maintained_from', 'maintained_through', 'message', 'name', 'status'], from: '2027-01-01', code: 'standard', days: ['2027-12-30', '2027-12-31'],
    });
    expect(inProcess.value).toEqual(onWorker.value);
    expect(asked.slice(0, 2)).toEqual([{ from: '2027-12-30', through: '2028-01-03' }, { from: '2027-12-30', through: '2027-12-31' }]);
  });

  it('a transaction stays on the server thread: its own context serves the calls, and its own handle closes it', async () => {
    const steps: unknown[] = [];
    const handles = [1, 2].map((n) => ({ n, connection: () => 'never leaves' }));
    const apiNamed = (name: string) => ({ object: () => ({ insert: async (row: unknown) => (steps.push([name, row]), row) }) });
    let begun = 0;
    const api = {
      ...apiNamed('outside'),
      beginTransaction: async () => ({ ctx: apiNamed(`inside ${begun + 1}`), handle: handles[begun++], owned: true }),
      commitTransaction: async (h: unknown) => void steps.push(['commit', handles.indexOf(h as never)]),
      rollbackTransaction: async (h: unknown) => void steps.push(['rollback', handles.indexOf(h as never)]),
    };
    const refusal = await thrownBy(job(
      `const item = () => ctx.api.object('item');
       await ctx.api.transaction(async () => { await item().insert({ n: 1 }); });
       await item().insert({ n: 2 });
       await ctx.api.transaction(async () => { await item().insert({ n: 3 }); throw new Error('Stop here'); });`,
      { input: undefined, api },
    ));
    expect((refusal as SandboxError).innerMessage).toBe('Stop here');
    expect(steps).toEqual([['inside 1', { n: 1 }], ['commit', 0], ['outside', { n: 2 }], ['inside 2', { n: 3 }], ['rollback', 1]]);
  });

  it('every host call is made under the one limit of the run, the first and the last alike', async () => {
    const before = Date.now();
    const seen: unknown[] = [];
    await job(
      `for (let n = 0; n < 2; n++) await ctx.api.object('item').find({}); return 1;`,
      { input: undefined, api: { object: () => ({ find: async () => (seen.push(lockWaitLimit()), []) }) } },
      { timeoutMs: 60_000 },
    );
    expect(seen).toEqual([seen[0], seen[0]]);
    expect(seen[0]).toBeGreaterThanOrEqual(before + 60_000);
    expect(seen[0]).toBeLessThanOrEqual(Date.now() + 60_000);
  });
});

describe('a job worker that ends early, or is not there', () => {
  it('a worker that dies fails the run, once, and the transaction it left open is rolled back', async () => {
    configureJobWorkerEntry(standIn([
      "port.on('message', (m) => m.type === 'run' ? port.postMessage({ type: 'call', id: 1, call: { on: 'begin' } }) : process.exit(7));",
      "port.postMessage({ type: 'ready' });",
    ]));
    const rolledBack: unknown[] = [];
    const err = await thrownBy(job('return 1;', {
      input: undefined,
      api: {
        object: () => ({}),
        beginTransaction: async () => ({ ctx: {}, handle: 'tx-1' }),
        rollbackTransaction: async (h: unknown) => void rolledBack.push(h),
      },
    }));
    expect(err).toBeInstanceOf(SandboxError);
    expect((err as Error).message).toBe("job 'nightly' did not finish: its worker thread exited (code 7)");
    expect({ rolledBack, started: jobWorkersStarted() }).toEqual({ rolledBack: ['tx-1'], started: 1 });
  });

  it.each([
    ['there is no built entry beside the module', undefined, 'not a built .js or .cjs file'],
    ['the entry fails before it is ready', standIn(["throw new Error('no worker here');"]), 'no worker here'],
  ])('%s: the body runs in process, said once with the reason', async (_, entry, reason) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    configureJobWorkerEntry(entry);
    expect([(await job('return 6 * 7;')).value, (await job('return 6 * 7;')).value]).toEqual([42, 42]);
    expect(warn.mock.calls.map(([line]) => String(line))).toEqual([expect.stringContaining(reason)]);
  });
});
