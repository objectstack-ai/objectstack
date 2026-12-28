// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The linear memories one runner hands to its runs (ADR-0102 D2/D3).
 *
 * A run needs a 16 MB WebAssembly memory. Allocating one per run makes V8
 * collect the whole server heap about every fifth run, because it counts each
 * against a fixed limit on memory held outside its heap (#41727). So a runner
 * keeps a few memories and gives a returned one to a later run.
 *
 * What a run is still promised:
 *
 * - A new engine instance, and a memory no other running body can reach: one
 *   memory serves one run at a time, a nested or concurrent run gets another.
 * - Nothing an earlier run left behind. The whole memory is zeroed when it comes
 *   back, and the engine writes its own initial data again when it starts.
 * - Nothing an earlier run does later. Its engine is cut off before the memory
 *   is given back: its exports refuse, the views it wrote through are detached, and
 *   the memory lets go of it.
 * - Only a memory whose run ended in order. One that grew, whose run went over
 *   its memory limit, or whose engine threw (a trap, an abort, a failed
 *   teardown), is dropped for V8 to reclaim.
 * - A memory limit of its own: what an earlier run was allowed, or refused, is
 *   forgotten when the next one starts (`body-memory.ts`).
 *
 * The pool belongs to one runner, so to one kernel: a memory never passes from
 * one environment to another.
 */

import { newVariant, RELEASE_SYNC, type QuickJSSyncVariant } from 'quickjs-emscripten';
import { INITIAL_PAGES, PAGE_BYTES, RunMemory, withRunMemory } from './body-memory.js';

type VariantOptions = Parameters<typeof newVariant>[1];
type Loaded<T> = Exclude<T, undefined | ((...args: never[]) => unknown)>;
/** The engine's compiled code: stateless, shared by every run of a process. */
export type CompiledWasm = Loaded<VariantOptions['wasmModule']>;
type EngineExports = Record<string, unknown>;
// The package compiles against lib ES2020 without DOM, which has no WebAssembly
// global; this names what is used here (Node provides it).
declare const WebAssembly: {
  Instance: new (code: CompiledWasm, imports: unknown) => { exports: EngineExports };
};

/** Memories kept for later runs. More are made when more bodies run at once. */
const MAX_IDLE = 4;
/** An idle runner gives its memories up after this long. */
const IDLE_MS = 10_000;

const ZEROES = new Uint8Array(PAGE_BYTES);
/**
 * Make every byte zero, and write only to the pages that are not. A run touches a
 * small part of its memory; writing the rest would make the system hold all 16 MB
 * of every kept memory. Linux does not count a page that was only read; another
 * system may.
 */
function zero(buffer: ArrayBuffer): void {
  for (let at = 0; at < buffer.byteLength; at += PAGE_BYTES) {
    const page = Buffer.from(buffer, at, PAGE_BYTES);
    if (!page.equals(ZEROES)) page.fill(0);
  }
}

/** One run's hold on a memory. */
export interface EngineLease {
  /** The engine variant to build this run's module from. */
  readonly variant: QuickJSSyncVariant;
  /**
   * End the hold, after the run's context was disposed without an error, or
   * after a run that went over its memory limit. A run that never gets this far
   * leaves its memory to V8, and no later run sees it.
   */
  release(): void;
}

export class SandboxMemoryPool {
  private readonly idle: RunMemory[] = [];
  private trimTimer: ReturnType<typeof setTimeout> | undefined;

  /** Without the engine's compiled code, each run compiles it again and its memory is never kept. */
  lease(wasm: CompiledWasm | undefined): EngineLease {
    const memory = this.idle.pop() ?? new RunMemory();
    memory.startRun();
    const wasmMemory = memory as unknown as VariantOptions['wasmMemory'];
    if (!wasm) return { variant: withRunMemory(newVariant(RELEASE_SYNC, { wasmMemory }), memory), release: () => {} };
    let live = true;
    let faulted = false;

    const fence = (name: string, call: (...args: unknown[]) => unknown) => (...args: unknown[]): unknown => {
      if (!live) throw new Error(`[sandbox] ${name} was called on the engine of a run that has ended`);
      try {
        return call(...args);
      } catch (err) {
        // Whatever left the engine by a throw left its memory half-written.
        faulted = true;
        throw err;
      }
    };

    const variant = withRunMemory(newVariant(RELEASE_SYNC, {
      wasmMemory,
      emscriptenModule: {
        instantiateWasm(imports: unknown, started: (instance: { exports: EngineExports }) => void) {
          // Synchronous: a throw here rejects the module's promise, where one in a
          // promise of its own would leave the run waiting for an engine.
          const { exports } = new WebAssembly.Instance(wasm, imports);
          const fenced: EngineExports = {};
          for (const [name, value] of Object.entries(exports)) {
            if (typeof value === 'function') {
              fenced[name] = fence(name, value as (...args: unknown[]) => unknown);
            } else {
              // A table or a memory cannot be cut off, so what it opens is never
              // used again. The engine in use exports functions only.
              fenced[name] = value;
              faulted = true;
            }
          }
          started({ exports: fenced });
        },
      } as VariantOptions['emscriptenModule'],
    }), memory);

    return {
      variant,
      release: () => {
        if (!live) return;
        live = false;
        // Else a kept memory would hold the ended run's engine until the next run.
        memory.engine = undefined;
        if (!faulted && !memory.over) this.takeBack(memory);
      },
    };
  }

  private takeBack(memory: RunMemory): void {
    if (memory.buffer.byteLength !== INITIAL_PAGES * PAGE_BYTES || this.idle.length >= MAX_IDLE) return;
    // Growing by nothing detaches the buffer the ended engine's views look at.
    memory.grow(0);
    zero(memory.buffer);
    this.idle.push(memory);
    this.trimLater();
  }

  /** Drop the kept memories once no run has returned one for {@link IDLE_MS}. */
  private trimLater(): void {
    if (this.trimTimer) {
      this.trimTimer.refresh();
      return;
    }
    this.trimTimer = setTimeout(() => {
      this.trimTimer = undefined;
      this.idle.length = 0;
    }, IDLE_MS);
    this.trimTimer.unref();
  }
}
