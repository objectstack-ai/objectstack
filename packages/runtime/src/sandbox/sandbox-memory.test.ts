// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a run is promised about the memory it is given (ADR-0102 D2/D3): it may
 * have served an earlier run of the same runner, and nothing of that run is in
 * it, reaches it later, or runs in it at the same time.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { RunMemory } from './body-memory.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';
import type { ScriptContext, ScriptRunOptions } from './script-runner.js';

type Memory = { readonly buffer: ArrayBuffer; grow(pages: number): number };
type Built = { memory: Memory; image: Uint8Array; engine: Record<string, (...a: number[]) => number>; context: () => number };

// A pass-through spy on module construction: every module a runner builds, its
// memory, a copy of that memory as it was before the run touched it, the
// engine's own functions, and the address of the run's context.
const built = vi.hoisted(() => [] as Built[]);
// Run right before a run's context is freed; set by the test that breaks it.
const teardown = vi.hoisted(() => ({ before: undefined as (() => void) | undefined }));
vi.mock('quickjs-emscripten', async (importOriginal) => {
  const real = await importOriginal<typeof import('quickjs-emscripten')>();
  return {
    ...real,
    newQuickJSWASMModule: async (...args: Parameters<typeof real.newQuickJSWASMModule>) => {
      const mod = await real.newQuickJSWASMModule(...args);
      const memory = mod.getWasmMemory() as unknown as Memory;
      const engine = (mod as unknown as { module: Built['engine'] }).module;
      let address = 0;
      const newRuntime = mod.newRuntime.bind(mod);
      mod.newRuntime = (...options) => {
        const runtime = newRuntime(...options);
        const newContext = runtime.newContext.bind(runtime);
        runtime.newContext = (...contextOptions) => {
          const context = newContext(...contextOptions);
          address = (context as unknown as { ctx: { value: number } }).ctx.value;
          const dispose = context.dispose.bind(context);
          context.dispose = () => {
            teardown.before?.();
            dispose();
          };
          return context;
        };
        return runtime;
      };
      built.push({ memory, image: new Uint8Array(memory.buffer).slice(), engine, context: () => address });
      return mod;
    },
  };
});

const hook: ScriptRunOptions = { origin: { kind: 'hook', name: 'mem' } };
const js = (source: string, capabilities: string[] = []) => ({ language: 'js' as const, source, capabilities: capabilities as never[] });
const run = (r: QuickJSScriptRunner, source: string, over: Partial<ScriptContext> = {}, caps: string[] = []) =>
  r.runScript(js(source, caps), { input: {}, ...over } as ScriptContext, hook);
const runner = (over = {}) => {
  built.length = 0;
  return new QuickJSScriptRunner({ hookTimeoutMs: 10_000, ...over });
};
const holds = (memory: Memory, text: string) => Buffer.from(memory.buffer).includes(Buffer.from(text));
/** Compared as buffers: `toEqual` on 16 MB arrays takes seconds. */
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

afterEach(() => vi.useRealTimers());

describe('the memory of a sandboxed run', () => {
  it('serves the next run, which finds exactly what a run in a new memory finds', async () => {
    const r = runner();
    await run(r, 'const a = []; for (let i = 0; i < 5000; i++) a.push({ i, s: "row " + i }); return a.length;');
    await run(r, 'return 1;');
    const fresh = built[0].image;
    const reused = built[1];

    expect(reused.memory).toBe(built[0].memory);
    expect(fresh.some((byte) => byte !== 0)).toBe(true);
    expect(same(reused.image, fresh)).toBe(true);
  });

  it('holds nothing of the run before it', async () => {
    const r = runner();
    const secret = 'secret-of-the-first-run-5f1c';
    let seenWhileRunning = false;
    const api = { object: () => ({ count: async () => { seenWhileRunning = holds(built[0].memory, secret); return 1; } }) };
    await run(r, "globalThis.kept = ctx.input.note + '!'; await ctx.api.object('x').count({}); return 1;", { input: { note: secret }, api }, ['api.read']);

    expect(seenWhileRunning).toBe(true);
    expect(new Uint8Array(built[0].memory.buffer).every((byte) => byte === 0)).toBe(true);
    const next = await run(r, 'return typeof globalThis.kept;');
    expect(built[1].memory).toBe(built[0].memory);
    expect(next.value).toBe('undefined');
  });

  it('is used again after a body that threw: the engine itself ended in order', async () => {
    const r = runner();
    await expect(run(r, "throw new Error('no');")).rejects.toThrow('no');
    await run(r, 'return 1;');
    expect(built[1].memory).toBe(built[0].memory);
  });

  it('is dropped when the run made it grow', async () => {
    const r = runner({ memoryMb: 64 });
    await run(r, "const a = []; for (let i = 0; i < 24; i++) a.push(new Uint8Array(1024 * 1024)); return a.length;");
    expect(built[0].memory.buffer.byteLength).toBeGreaterThan(16 * 1024 * 1024);
    await run(r, 'return 1;');
    expect(built[1].memory).not.toBe(built[0].memory);
    expect(same(built[1].image, built[0].image)).toBe(true);
  });

  it('is dropped when its run went over the memory limit, also where it did not have to grow for that', async () => {
    const r = runner({ memoryMb: 1 });
    const over = 'const a = []; for (let i = 0; i < 40; i++) a.push(new Uint8Array(100 * 1024)); return a.length;';
    await expect(run(r, over)).rejects.toThrow('out of memory (its memory limit is 1 MB)');
    expect(built[0].memory.buffer.byteLength).toBe(16 * 1024 * 1024);
    await run(r, 'return 1;');
    expect(built[1].memory).not.toBe(built[0].memory);
  });

  it('brings the next run no limit of the run before it: each is held to its own', async () => {
    const r = runner();
    const keep = (blocks: number, memoryMb?: number) => r.runScript(
      { ...js(`const a = []; for (let i = 0; i < ${blocks}; i++) a.push(new Uint8Array(100 * 1024)); return a.length;`), memoryMb },
      { input: {} } as ScriptContext, hook,
    );
    // Each pair on one memory: the first run leaves it at the engine's first size.
    for (const [first, second] of [[1, undefined], [256, undefined], [256, 1]] as const) {
      built.length = 0;
      expect((await keep(2, first)).value).toBe(2);
      const limit = second ?? 32;
      await expect(keep(limit * 10 + 80, second)).rejects.toThrow(`out of memory (its memory limit is ${limit} MB)`);
      expect(built[1].memory).toBe(built[0].memory);
      built.length = 0;
      expect((await keep(2, first)).value).toBe(2);
      expect((await keep(limit * 10 - 5, second)).value).toBe(limit * 10 - 5);
      expect(built[1].memory).toBe(built[0].memory);
    }
  });

  it('is dropped when the engine trapped, even if the run answered', async () => {
    const r = runner();
    const api = {
      object: () => ({
        count: async () => {
          // An address outside the memory: a real trap, raised by the engine's own code.
          expect(() => built[0].engine._free(0x7fff_fff0)).toThrow(/out of bounds/);
          return 1;
        },
      }),
    };
    await run(r, "return await ctx.api.object('x').count({});", { api }, ['api.read']);
    await run(r, 'return 1;');
    expect(built[1].memory).not.toBe(built[0].memory);
  });

  it('is dropped when the engine aborted while the run was torn down', async () => {
    const r = runner();
    // The context's reference count, its first field: freeing a context nobody
    // holds fails the engine's own assertion.
    teardown.before = () => { new Int32Array(built[0].memory.buffer)[built[0].context() / 4] = 0; };
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(run(r, 'return 1;')).rejects.toThrow(/Aborted\(Assertion failed/);
    } finally {
      teardown.before = undefined;
      said.mockRestore();
    }

    await run(r, 'return 1;');
    expect(built[1].memory).not.toBe(built[0].memory);
  });

  it('is used again after a run that left an object behind, and holds nothing of it', async () => {
    const r = runner();
    const api = {
      object: () => ({
        count: async () => {
          // An object nobody frees, as the engine's collector leaves some behind.
          built[0].engine._QTS_NewObject(built[0].context());
          return 1;
        },
      }),
    };
    expect((await run(r, "return await ctx.api.object('x').count({});", { api }, ['api.read'])).value).toBe(1);

    await run(r, 'return 1;');
    expect(built[1].memory).toBe(built[0].memory);
    expect(same(built[1].image, built[0].image)).toBe(true);
  });

  it('is dropped when the engine exports something that cannot be cut off', async () => {
    const wasm = (globalThis as unknown as { WebAssembly: { Instance: new (...a: unknown[]) => { exports: object } } }).WebAssembly;
    const Real = wasm.Instance;
    wasm.Instance = function (...a: unknown[]) { return { exports: { ...new Real(...a).exports, table: {} } }; } as never;
    const r = runner();
    try {
      await run(r, 'return 1;');
      await run(r, 'return 1;');
    } finally {
      wasm.Instance = Real;
    }
    expect(built[1].memory).not.toBe(built[0].memory);
  });

  it('is out of reach of the run that ended: a late host answer changes no byte of the next run', async () => {
    const r = runner({ hookTimeoutMs: 50, wallCeilingMs: 60 });
    let answerLate!: (n: number) => void;
    const slow = { object: () => ({ count: () => new Promise<number>((resolve) => { answerLate = resolve; }) }) };
    await expect(run(r, "return await ctx.api.object('x').count({});", { api: slow }, ['api.read'])).rejects.toThrow(/wall-clock ceiling/);

    let changed: boolean | undefined;
    const api = {
      object: () => ({
        count: async () => {
          // Out of this run's own engine call first; then microtasks only, since
          // its pump goes round on an immediate and would write its own stack.
          await new Promise((resolve) => setImmediate(resolve));
          const before = new Uint8Array(built[1].memory.buffer).slice();
          answerLate(4242);
          for (let i = 0; i < 100; i++) await Promise.resolve();
          changed = !same(new Uint8Array(built[1].memory.buffer), before);
          return 7;
        },
      }),
    };
    const next = await run(r, "return await ctx.api.object('x').count({});", { api }, ['api.read']);

    expect(built[1].memory).toBe(built[0].memory);
    expect(changed).toBe(false);
    expect(next.value).toBe(7);
  });

  it('refuses the ended run\'s engine, and detaches what it wrote through', async () => {
    const r = runner();
    let view!: Uint8Array;
    const api = { object: () => ({ count: async () => { view = (built[0].engine as unknown as { HEAPU8: Uint8Array }).HEAPU8; return 1; } }) };
    await run(r, "return await ctx.api.object('x').count({});", { api }, ['api.read']);

    expect(() => built[0].engine._malloc(8)).toThrow(/a run that has ended/);
    expect(view.byteLength).toBe(0);
    // While it waits for the next run, the memory holds nothing of that engine.
    expect((built[0].memory as unknown as RunMemory).engine).toBeUndefined();
  });

  it('is never shared by a run and the run nested in it, nor by runs side by side', async () => {
    const r = runner();
    const nested = { object: () => ({ count: async () => (await run(r, 'return 5;')).value }) };
    await run(r, "return await ctx.api.object('x').count({});", { api: nested }, ['api.read']);
    expect(built[1].memory).not.toBe(built[0].memory);

    built.length = 0;
    await Promise.all(Array.from({ length: 6 }, () => run(r, 'return 1;')));
    expect(new Set(built.map((b) => b.memory)).size).toBe(6);
  });

  it('is kept for later runs up to four at a time', async () => {
    const r = runner();
    const burst = () => Promise.all(Array.from({ length: 7 }, () => run(r, 'return 1;')));
    await burst();
    const first = new Set(built.map((b) => b.memory));
    built.length = 0;
    await burst();
    expect(first.size).toBe(7);
    expect(built.filter((b) => first.has(b.memory))).toHaveLength(4);
  });

  it('never passes from one runner to another', async () => {
    const one = runner();
    const other = new QuickJSScriptRunner({ hookTimeoutMs: 10_000 });
    await run(one, 'return 1;');
    await run(other, 'return 1;');
    expect(built[1].memory).not.toBe(built[0].memory);
  });

  it('is given up when the runner has been idle', async () => {
    const r = runner();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await run(r, 'return 1;');
    vi.advanceTimersByTime(9_000);
    await run(r, 'return 1;');
    vi.advanceTimersByTime(9_000);
    await run(r, 'return 1;');
    expect(built[2].memory).toBe(built[0].memory);
    vi.advanceTimersByTime(10_000);
    await run(r, 'return 1;');
    expect(built[3].memory).not.toBe(built[0].memory);
  });
});
