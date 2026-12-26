// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An `AsyncLocalStorage` that a kernel-lived owner can give back.
 *
 * ## Why an owner has to
 *
 * On Node 22 a storage that ran once stays on a process-wide list until
 * `disable()` is called on it, and every storage on that list is copied onto
 * each new promise. A storage held in an instance field therefore outlives its
 * instance: a process that shuts a kernel down and builds it again pays for the
 * storages of every kernel it ever had, on every `await`, until it restarts.
 * (Node 24, and Node 22 under `--experimental-async-context-frame`, keep the
 * context elsewhere and have no such list; `disable()` is harmless there. On
 * Cloudflare Workers there is no list either, and `disable()` always throws:
 * there a release does nothing.)
 *
 * ## Why not just `disable()`
 *
 * `disable()` drops the store from work that is still running. For the engine's
 * ambient transaction that is a write which leaves its transaction half way,
 * with no error. So {@link release} never disables under a run:
 *
 * - no run in flight: the storage leaves the list at once;
 * - a run in flight: it leaves the list when the last one settles, and until
 *   then every reader inside those runs reads what it read before;
 * - a `run` that arrives after the release works like any other: Node puts the
 *   storage back on the list, and it leaves again when that run settles.
 *
 * A run is in flight until its callback returned and, for a callback that
 * answered a native `Promise`, until that promise settled. Any other thenable
 * counts as finished when the callback returns, so wrap one in an `async`
 * callback.
 *
 * Work a callback started and did not await is outside its run. Before a
 * release it keeps reading the store after the run settled; once the storage is
 * released and idle it reads none. An owner has to be content with that answer:
 * such a write then reads as one nothing encloses. A release is for good, so an
 * owner used again afterwards keeps this behaviour.
 *
 * For instance fields only. A storage at module scope is shared by every kernel
 * of the process and is never released.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export class ReleasableAsyncLocalStorage<T> extends AsyncLocalStorage<T> {
  /** Runs (and synchronous exits) whose callback has not finished yet. */
  private inFlight = 0;
  private released = false;

  override run<R>(store: T, callback: () => R): R;
  override run<R, TArgs extends unknown[]>(store: T, callback: (...args: TArgs) => R, ...args: TArgs): R;
  override run<R, TArgs extends unknown[]>(store: T, callback: (...args: TArgs) => R, ...args: TArgs): R {
    this.inFlight += 1;
    let result: R;
    try {
      result = super.run(store, callback, ...args);
    } catch (error) {
      this.settled();
      throw error;
    }
    if (!(result instanceof Promise)) {
      this.settled();
      return result;
    }
    // The caller gets the promise this derives, never the original beside a
    // side branch: a side branch would mark a rejection nobody handled as handled.
    return result.then(
      (value: unknown) => { this.settled(); return value; },
      (error: unknown) => { this.settled(); throw error; },
    ) as R;
  }

  /**
   * On Node 22 `exit` is `disable()`, the callback, then back on the list, so a
   * release that lands inside it has to be repeated afterwards.
   */
  override exit<R, TArgs extends unknown[]>(callback: (...args: TArgs) => R, ...args: TArgs): R {
    this.inFlight += 1;
    try {
      return super.exit(callback, ...args);
    } finally {
      this.settled();
    }
  }

  /**
   * The owner is done with this storage. Idempotent, and safe while runs are in
   * flight (see the module docblock).
   */
  release(): void {
    this.released = true;
    this.disableWhenIdle();
  }

  private settled(): void {
    this.inFlight -= 1;
    this.disableWhenIdle();
  }

  private disableWhenIdle(): void {
    if (!this.released || this.inFlight > 0) return;
    try {
      this.disable();
    } catch {
      // Cloudflare Workers: `disable()` is there and always throws, and there is
      // no list to leave. The owner's teardown and later runs must not fail for it.
      this.released = false;
    }
  }
}
