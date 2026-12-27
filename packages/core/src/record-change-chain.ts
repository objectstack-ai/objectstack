// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record-change chain: how many record-change flow runs the code being
 * executed descends from.
 *
 * A record-change run starts because a record was written. When that write was
 * itself made on behalf of a record-change run, the two runs are links of one
 * chain. `@objectstack/service-automation` counts the links and refuses a run
 * past its limit; this module only carries the chain.
 *
 * ## How it is carried
 *
 *  - **Within the process**, by an async scope
 *    ({@link runInRecordChangeChain}): the writes made while a run executes are
 *    inside it, whatever context they are made under.
 *  - **Across a stored step**, by whoever stores it. The writer saves
 *    {@link currentRecordChangeChain} beside its row, as plain data, and the
 *    reader opens a scope from it ({@link readRecordChangeChain}): a paused run
 *    does this on its run context, a delivery queue on the delivery row.
 *
 * ## When a chain ends
 *
 * The age of a link is the time from the write that started it to the write
 * that starts the next one, never the age of the whole chain. A link of
 * {@link RECORD_CHANGE_CHAIN_WINDOW_MS} or more is not counted, so a flow that
 * waits a day before it writes the record that starts the next run is a
 * schedule, not a chain.
 *
 * Something long-lived that is first created inside a run (a timer, a listener,
 * a connection) keeps that run's async scope, so what it does later counts
 * towards that run's chain until the hour is over.
 *
 * It lives here because its readers (`@objectstack/service-automation` and
 * `@objectstack/service-messaging`) cannot import each other.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/** How long after its newest link started a chain is still counted: one hour. A constant, not an option. */
export const RECORD_CHANGE_CHAIN_WINDOW_MS = 60 * 60 * 1000;

/** A run's place in a record-change chain. Plain data: it is stored. */
export interface RecordChangeChain {
  /** Record-change runs in the chain, the newest included. */
  readonly depth: number;
  /** The newest flows of the chain, oldest first. */
  readonly flows: readonly string[];
  /** When the newest link started, in epoch milliseconds. */
  readonly at: number;
}

/** One open scope. A holder, so that code inside it can adopt a chain it loads. */
interface Scope {
  chain: RecordChangeChain | undefined;
}

/**
 * One store per process, on `globalThis`: an ESM and a CJS copy of this package
 * read the same scope, so a chain opened through one is seen through the other.
 */
const STORE_KEY = Symbol.for('objectstack.core.recordChangeChain');
const scopes = ((globalThis as Record<symbol, unknown>)[STORE_KEY] ??=
  new AsyncLocalStorage<Scope>()) as AsyncLocalStorage<Scope>;

/** `chain` while its newest link is inside the window, else `undefined`. */
function live(chain: RecordChangeChain | undefined): RecordChangeChain | undefined {
  return chain !== undefined && Date.now() - chain.at < RECORD_CHANGE_CHAIN_WINDOW_MS ? chain : undefined;
}

/** The chain the current code runs in, or `undefined` outside every chain. */
export function currentRecordChangeChain(): RecordChangeChain | undefined {
  return live(scopes.getStore()?.chain);
}

/** Run `fn` inside `chain`, and inside no chain when it is `undefined`. */
export function runInRecordChangeChain<T>(chain: RecordChangeChain | undefined, fn: () => T): T {
  return scopes.run({ chain }, fn);
}

/** The deepest of `chains` that still counts, or `undefined` when none does. */
export function deepestRecordChangeChain(
  chains: Iterable<RecordChangeChain | undefined>,
): RecordChangeChain | undefined {
  let deepest: RecordChangeChain | undefined;
  for (const chain of chains) {
    const counted = live(chain);
    if (counted && counted.depth > (deepest?.depth ?? 0)) deepest = counted;
  }
  return deepest;
}

/**
 * Take up `chain` for the rest of the current scope. The deeper of it and the
 * current one is kept, so work resumed from inside a chain does not shorten
 * that chain. Outside every scope it does nothing.
 */
export function adoptRecordChangeChain(chain: RecordChangeChain | undefined): void {
  const scope = scopes.getStore();
  if (scope) scope.chain = deepestRecordChangeChain([scope.chain, chain]);
}

/**
 * A stored chain, as an object or as JSON text. A value of any other shape is
 * none, and so is a depth that is not a whole number of at least 1.
 */
export function readRecordChangeChain(value: unknown): RecordChangeChain | undefined {
  let stored = value;
  if (typeof stored === 'string') {
    try {
      stored = JSON.parse(stored);
    } catch {
      return undefined;
    }
  }
  if (stored === null || typeof stored !== 'object') return undefined;
  const { depth, flows, at } = stored as Partial<RecordChangeChain>;
  if (typeof depth !== 'number' || !Number.isInteger(depth) || depth < 1) return undefined;
  if (typeof at !== 'number' || !Array.isArray(flows)) return undefined;
  return { depth, flows, at };
}
