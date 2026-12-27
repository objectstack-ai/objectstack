// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # A body's memory limit covers all the memory the body keeps
 *
 * Two bounds hold the limit. The engine refuses one block above it. What a body
 * keeps in total is the size of the run's WebAssembly memory, and every growth
 * of it goes through `grow` of the object the module was given.
 * So the memories a runner hands to its runs (`sandbox-memory.ts`, ADR-0102 D2)
 * are of a class whose `grow` knows the limit of the run that has it.
 *
 * It starts at the engine's 256 pages and grows as the run needs. One that
 * started at its full size would cost every run more, whatever the body keeps
 * (`quickjs-runner.heap.bench.ts`).
 */

import type { QuickJSContext, QuickJSHandle, QuickJSSyncVariant, QuickJSWASMModule } from 'quickjs-emscripten';

// The package compiles against lib ES2020 without DOM, which has no WebAssembly
// global; this names the one class used here (Node provides it).
declare const WebAssembly: {
  Memory: new (size: { initial: number; maximum: number }) => { readonly buffer: ArrayBuffer; grow(pages: number): number };
};

export const PAGE_BYTES = 64 * 1024;
const MB = 1024 * 1024;
/** The sizes the engine's binary declares for its memory, in pages; it refuses a smaller one. */
export const INITIAL_PAGES = 256;
const MAXIMUM_PAGES = 32_768;
/**
 * For one request the engine's glue asks to grow up to this many times, each
 * time for less, all at the same size. Only the last refusal reaches the engine.
 */
const ASKS_PER_REQUEST = 3;
/** The last ask is for this much of the current size, or for the request if that is more. */
const SMALLEST_ASK = 1.05;
/** How far above the cap the runner's own work for the body may go, as a multiple of it. */
const HOST_ROOM = 2;
/** The smallest block worth setting aside. */
const SMALLEST_ASIDE = 1024;

interface EngineModule {
  _malloc(size: number): number;
  _free(pointer: number): void;
}

type DoorFunction = Parameters<QuickJSContext['newFunctionWithOptions']>[0]['fn'];

/** The engine did not give a block. */
class OutOfMemory extends Error {
  override readonly name = 'InternalError';
  constructor() {
    super('out of memory');
  }
}
const outOfMemory = (): Error => new OutOfMemory();

/** A memory that serves one run at a time. Without a cap, as while the engine starts, it grows as any other does. */
export class RunMemory extends WebAssembly.Memory {
  engine: EngineModule | undefined;
  capPages = MAXIMUM_PAGES;
  /** Whose work the VM is doing: the body's code, the runner's for the body, or the runner's after the body has settled. */
  work: 'body' | 'host' | 'settled' = 'host';
  /** The body went over its limit. Stays true. */
  over = false;
  private refused = 0;

  constructor() {
    super({ initial: INITIAL_PAGES, maximum: MAXIMUM_PAGES });
  }

  /** Forget the limit of the run before. Its engine was let go of when its hold ended. */
  startRun(): void {
    this.capPages = MAXIMUM_PAGES;
    this.work = 'host';
    this.over = false;
    this.refused = 0;
  }

  override grow(pages: number): number {
    const wanted = this.buffer.byteLength / PAGE_BYTES + pages;
    if (wanted > this.capPages) {
      if (++this.refused < ASKS_PER_REQUEST) throw new RangeError('above the memory limit');
      this.refused = 0;
      if (this.work !== 'settled') this.over = true;
      if (this.work !== 'host' || wanted > this.capPages * HOST_ROOM) throw new RangeError('above the memory limit');
    }
    this.refused = 0;
    return super.grow(pages);
  }
}

/** `variant`, which builds its module on `memory`, with the module and the memory made known to each other. */
export function withRunMemory(variant: QuickJSSyncVariant, memory: RunMemory): QuickJSSyncVariant {
  type Load = (options?: unknown) => Promise<EngineModule>;
  const importModuleLoader = async (): Promise<Load> => async (options) => {
    const engine = await ((await variant.importModuleLoader()) as unknown as Load)(options);
    // A request that is refused is an error here.
    const malloc = engine._malloc;
    engine._malloc = (size) => {
      const pointer = malloc(size);
      if (pointer === 0 && size !== 0) throw outOfMemory();
      return pointer;
    };
    memory.engine = engine;
    return engine;
  };
  return { ...variant, importModuleLoader: importModuleLoader as unknown as QuickJSSyncVariant['importModuleLoader'] };
}

/** One run's limit, as the runner uses it. */
export interface BodyMemory {
  /** Did the body go over its limit? The run then ends with the out-of-memory error, whatever the body did about it. */
  readonly over: boolean;
  /** Run the body's own code. Throws when the body is over its limit, before or after. */
  runBody<T extends { dispose(): void }>(run: () => T): T;
  /**
   * Room for what the runner itself keeps in the VM, on top of the body's limit.
   * Give no more than that takes: until the body has settled, the rest would be
   * the body's to use, and it is never more than the limit once again. A run that
   * is larger than its new cap already is over.
   */
  allowExtra(bytes: number): void;
  /** The body has settled: throws when it went over. What the VM does from here on is the runner's, and never ends the run. */
  settle(): void;
}

/**
 * Put the limit on a new context of a {@link withRunMemory} module. Call it
 * before anything is installed on the context: every host function made after it
 * is refused once the body is over.
 */
export function limitBodyMemory(mod: QuickJSWASMModule, vm: QuickJSContext, memoryMb: number): BodyMemory {
  const memory = mod.getWasmMemory() as unknown as RunMemory;
  const engine = memory.engine!;

  // What the engine itself takes ends where a small block lands now. A limit
  // that fits into the first pages beside it is reached by setting aside, and
  // never touching, what the body may not have of them. It is one block, or a few
  // where something else already lies between: what does not fit is in use, and
  // counts as the body's.
  const probe = engine._malloc(16);
  engine._free(probe);
  let aside: number[] = [];
  const setAside = (bytes: number): void => {
    const before = memory.work;
    memory.work = 'settled'; // It does not grow for this, and the run does not end for it.
    try {
      let left = bytes;
      for (let block = left; block >= SMALLEST_ASIDE; block = Math.min(block, left)) {
        try {
          aside.push(engine._malloc(block));
          left -= block;
        } catch (err) {
          if (!(err instanceof OutOfMemory)) throw err;
          block = Math.floor(block / 2);
        }
      }
    } finally {
      memory.work = before;
    }
  };
  const allow = (extra: number): void => {
    const most = (probe + memoryMb * MB + extra) * SMALLEST_ASK;
    memory.capPages = Math.max(INITIAL_PAGES, Math.ceil(most / PAGE_BYTES));
    for (const at of aside) engine._free(at);
    aside = [];
    setAside(Math.floor(INITIAL_PAGES * PAGE_BYTES - most));
  };
  allow(0);

  // `executePendingJobs` reads which context ran from a view it made before the
  // jobs. When a job grew the memory that view is gone, and it would start a
  // second context for the answer; this run has one.
  vm.runtime.newContext = () => vm;

  const refuseWhenOver = (): void => {
    if (memory.over) throw outOfMemory();
  };
  const during = <T>(work: 'body' | 'host', run: () => T): T => {
    const before = memory.work;
    if (before !== 'settled') memory.work = work;
    try {
      return run();
    } finally {
      memory.work = before;
    }
  };
  const { newFunctionWithOptions, newError, newPromise, dump, getString } = vm;
  const vmError = (error: unknown): QuickJSHandle => (newError as (error: unknown) => QuickJSHandle).call(vm, error);
  // A failure the VM has no room for any more goes nowhere: the run ends on its
  // own, so not being able to hand it in is no error of its own.
  const unlessOver = <T>(run: () => T, otherwise: T): T => {
    if (memory.over) return otherwise;
    try {
      return run();
    } catch (err) {
      if (!memory.over) throw err;
      return otherwise;
    }
  };
  vm.newError = ((error: unknown) => unlessOver(() => vmError(error), vm.null)) as typeof vm.newError;

  let inDoor = false;
  // Every door of the body goes through here. Once the body is over, a door
  // refuses before it does anything, also when it was reading the arguments that
  // went over.
  const door = (fn: DoorFunction): DoorFunction =>
    function (...args) {
      const outer = inDoor;
      return during('host', () => {
        inDoor = true;
        try {
          refuseWhenOver();
          return fn.apply(this, args);
        } catch (err) {
          // Made into the VM's error here, where there is room for it.
          throw err instanceof Error ? vmError(err) : err;
        } finally {
          inDoor = outer;
        }
      });
    };
  vm.newFunctionWithOptions = (options) => newFunctionWithOptions.call(vm, { ...options, fn: door(options.fn) });
  const read = <T>(value: T): T => {
    if (inDoor) refuseWhenOver();
    return value;
  };
  vm.dump = (handle) => read(dump.call(vm, handle));
  vm.getString = (handle) => read(getString.call(vm, handle));
  vm.newPromise = ((settles?: unknown) => {
    const deferred = newPromise.call(vm, settles as never);
    const { reject } = deferred;
    deferred.reject = (value) => unlessOver(() => reject(value), undefined);
    return deferred;
  }) as typeof vm.newPromise;

  return {
    get over() {
      return memory.over;
    },
    runBody(run) {
      refuseWhenOver();
      const result = during('body', run);
      if (memory.over) {
        result.dispose();
        throw outOfMemory();
      }
      return result;
    },
    allowExtra(bytes) {
      const settled = memory.work === 'settled';
      allow(settled ? bytes : Math.min(bytes, memoryMb * MB));
      if (!settled && memory.buffer.byteLength > memory.capPages * PAGE_BYTES) memory.over = true;
    },
    settle() {
      refuseWhenOver();
      memory.work = 'settled';
    },
  };
}
