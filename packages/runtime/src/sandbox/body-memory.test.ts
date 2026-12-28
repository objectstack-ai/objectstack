// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A body's memory limit covers all the memory the body keeps: the module's own
 * cases, on a bare context. What a body and its caller see of it is in
 * `quickjs-runner.test.ts`.
 */

import { newQuickJSWASMModule } from 'quickjs-emscripten';
import { describe, expect, it } from 'vitest';
import { limitBodyMemory, type RunMemory } from './body-memory.js';
import { openHookResultCarry } from './hook-result-carry.js';
import { SandboxMemoryPool } from './sandbox-memory.js';

const MB = 1024 * 1024;
const pool = new SandboxMemoryPool();

async function open(memoryMb: number) {
  const mod = await newQuickJSWASMModule(pool.lease(undefined).variant);
  // As the runner does: the context is disposed, the runtime never.
  const vm = mod.newRuntime().newContext();
  const memory = limitBodyMemory(mod, vm, memoryMb);
  const size = (): number => mod.getWasmMemory().buffer.byteLength / MB;
  /** Run `code` as the body and answer its value. */
  const body = (code: string): unknown => {
    const r = memory.runBody(() => vm.evalCode(code));
    const h = r.error ?? r.value;
    const value = vm.dump(h);
    h.dispose();
    return value;
  };
  /** Run `code` as the runner does. */
  const runner = (code: string): boolean => {
    const r = vm.evalCode(code);
    (r.error ?? r.value).dispose();
    return r.error === undefined;
  };
  const door = (name: string, fn: Parameters<typeof vm.newFunction>[1]): void => {
    const h = vm.newFunction(name as string, fn as never);
    vm.setProp(vm.global, name, h);
    h.dispose();
  };
  return { mod, vm, memory, size, body, runner, door };
}

const keep = (mb: number, name = 'kept'): string =>
  `globalThis.${name} = []; for (let i = 0; i < ${mb * 10}; i++) ${name}.push(new Uint8Array(${MB / 10})); ${name}.length`;

describe('body memory', () => {
  it('every run that holds a memory has one of its own, of the engine\'s first size', async () => {
    const [a, b] = await Promise.all([open(32), open(32)]);
    expect(a.mod.getWasmMemory()).not.toBe(b.mod.getWasmMemory());
    expect(a.body(keep(20))).toBe(200);
    expect([a.size() > 16, b.size()]).toEqual([true, 16]);
    a.vm.dispose();
    b.vm.dispose();
  });

  it.each([1, 4, 10, 11, 32])('a limit of %d MB: what fits is kept, what is clearly above it is not', async (memoryMb) => {
    const fits = await open(memoryMb);
    // Under a tenth of a MB goes to the blocks' own headers and objects.
    expect(fits.body(keep(memoryMb - 0.2))).toBe(Math.round((memoryMb - 0.2) * 10));
    fits.memory.settle();
    fits.vm.dispose();

    const above = await open(memoryMb);
    expect(() => above.body(keep(Math.ceil(memoryMb * 1.05) + 1.1))).toThrow('out of memory');
    expect(above.memory.over).toBe(true);
  });

  it('the runner\'s own work may pass the limit, up to twice the cap, and the run is over all the same', async () => {
    const run = await open(32);
    expect(run.runner(keep(45))).toBe(true);
    expect(run.memory.over).toBe(true);
    expect(run.runner(keep(60, 'more'))).toBe(false);
    expect(run.size()).toBeLessThanOrEqual(80);
    expect(() => run.body('1')).toThrow('out of memory');
  });

  it('a door works with room of its own, and the body has none of it back', async () => {
    const run = await open(32);
    let whole = false;
    run.door('answer', () => {
      const r = run.vm.evalCode(`'x'.padStart(${8 * MB}, String(Math.random()))`);
      whole = r.error === undefined;
      return run.vm.unwrapResult(r);
    });
    run.door('fails', () => { throw new TypeError('no such thing'); });
    expect(run.body(`${keep(28)}; try { fails(); } catch (e) { globalThis.said = String(e); } said`)).toBe('TypeError: no such thing');
    // The answer is handed in whole, and the run is over for it.
    let calls = 0;
    run.door('call', () => { calls++; });
    expect(() => run.body('globalThis.answered = answer(); try { call(); } catch (e) {}')).toThrow('out of memory');
    expect([whole, run.memory.over]).toEqual([true, true]);
    // No door does anything any more.
    const asked = run.vm.evalCode('try { call(); "made" } catch (e) { String(e) }');
    expect(run.vm.dump(asked.error ?? asked.value)).toBe('InternalError: out of memory');
    expect(calls).toBe(0);
  });

  it('a block the host asks for and does not get is an error', async () => {
    const run = await open(32);
    expect(() => run.vm.newString('y'.repeat(120 * MB))).toThrow('out of memory');
    expect(run.memory.over).toBe(true);
    // Handing in the failure must not fail as well, also with no room left for the smallest block.
    const deferred = run.vm.newPromise();
    expect(() => run.vm.newError({ name: 'Error', message: 'y'.repeat(120 * MB) })).not.toThrow();
    const { module: engine } = run.mod as unknown as { module: { _malloc(size: number): number } };
    for (const bytes of [MB, 1024, 1]) {
      expect(() => { for (;;) engine._malloc(bytes); }).toThrow('out of memory');
    }
    expect(() => deferred.reject(run.vm.null)).not.toThrow();
  });

  it('once the body has settled, growth past the limit is refused and ends nothing', async () => {
    const run = await open(32);
    run.memory.allowExtra(16 * MB);
    expect(run.body(keep(20))).toBe(200);
    run.memory.settle();
    expect(run.runner(keep(20, 'compared'))).toBe(true);
    expect(run.runner(keep(40, 'more'))).toBe(false);
    expect(run.memory.over).toBe(false);
    expect(run.size()).toBeLessThanOrEqual(60);
    run.vm.dispose();
  });

  it('room of the runner\'s own is no more than the limit once again, and the body has it only while it is given', async () => {
    const run = await open(8);
    run.memory.allowExtra(1000 * MB);
    expect(run.body(keep(14))).toBe(140);
    run.memory.allowExtra(0);
    expect(run.memory.over).toBe(true);

    const above = await open(8);
    above.memory.allowExtra(1000 * MB);
    expect(() => above.body(keep(19))).toThrow('out of memory');

    // On a limit that fits into the engine's first pages it is no more than was given.
    const small = await open(1);
    small.memory.allowExtra(0.4 * MB);
    expect(small.body(keep(1.4))).toBe(14);
    expect(() => small.body(keep(0.5, 'more'))).toThrow('out of memory');

    // Given and taken back unused, it leaves the limit where it was.
    const back = await open(1);
    back.memory.allowExtra(MB);
    back.memory.allowExtra(0);
    expect(back.body(keep(0.8))).toBe(8);
    expect(() => back.body(keep(0.7, 'more'))).toThrow('out of memory');
  });

  // At 1 MB, `above` is less than the room that was given for the comparison: it ends the run only where that is taken back.
  it.each([[1, 0.6], [32, 2.4]])('a ctx.result that cannot be shown leaves the body its whole limit of %d MB, and no more', async (memoryMb, above) => {
    const run = await open(memoryMb);
    // The time for the comparison is up while it takes the result in.
    let stopped = false;
    const offBodyBudget = <T>(work: () => T): T => {
      if (!stopped) run.vm.runtime.setInterruptHandler(() => (stopped = true));
      try {
        return work();
      } finally {
        run.vm.runtime.removeInterruptHandler();
      }
    };
    const ctxH = run.vm.newObject();
    run.vm.setProp(run.vm.global, 'ctx', ctxH);
    const carry = openHookResultCarry(run.vm, ctxH, Array.from({ length: 3_000 }, () => ({})), {
      offBodyBudget, allowExtraMemory: run.memory.allowExtra, faultMark: 'fault', refusal: (reason) => new Error(reason),
    });
    ctxH.dispose();
    expect([stopped, run.memory.over]).toEqual([true, false]);
    expect(run.body('let said; try { ctx.result } catch (e) { said = e.message } said')).toContain('too large or too deeply nested');
    expect(run.body(keep(memoryMb - 0.2))).toBe(Math.round((memoryMb - 0.2) * 10));
    expect(() => run.body(keep(above, 'more'))).toThrow('out of memory');
    carry.dispose();
  });

  it('while memory is set aside, only the engine\'s refusal of a block is passed over', async () => {
    const run = await open(1);
    const engine = (run.mod.getWasmMemory() as unknown as RunMemory).engine!;
    const malloc = engine._malloc;
    engine._malloc = () => { throw new Error('something else'); };
    expect(() => run.memory.allowExtra(0)).toThrow('something else');
    engine._malloc = malloc;
  });

  it('a queued job that grows the memory leaves the run its one context', async () => {
    const run = await open(64);
    expect(run.body(`Promise.resolve().then(() => { ${keep(30)} }); 1`)).toBe(1);
    const jobs = run.memory.runBody(() => run.vm.runtime.executePendingJobs());
    expect(jobs.error).toBeUndefined();
    jobs.dispose();
    expect(run.size()).toBeGreaterThan(30);
    expect(() => run.vm.dispose()).not.toThrow();
  });
});
