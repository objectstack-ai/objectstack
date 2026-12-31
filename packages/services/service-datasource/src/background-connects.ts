// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The connects a start does not wait for: outside datasources, so one that does
 * not answer never decides whether the server starts.
 *
 * `DatasourceConnectionService` holds one of these. A name is RESERVED before
 * its connect begins ({@link BackgroundConnects.reserve}); from then until the
 * connect has a verdict it reads as pending, and a request that reaches the
 * datasource is refused with {@link PENDING_CONNECT_REASON}.
 *
 * A reservation can be RELEASED before its connect ended: an edit, a delete or
 * the server's stop. The connect then ends at once, records nothing and
 * registers nothing, and whatever it still opens is closed.
 */

import type { DatasourceDriverHandle, DatasourceDriverOwnership } from './contracts/datasource-driver-factory.js';

/** How many of these connects run at one time. */
export const BACKGROUND_CONNECT_CONCURRENCY = 8;

/**
 * How long one of them may take to open. Every shipped driver gives up sooner
 * by itself; this is for one that never does, which would hold its place among
 * the {@link BACKGROUND_CONNECT_CONCURRENCY} for good.
 */
export const BACKGROUND_CONNECT_LIMIT_MS = 30_000;

/** What a request, a Test and a schema read are told while the connect is pending. */
export const PENDING_CONNECT_REASON =
  'The server is still connecting to this datasource. Try again in a moment.';

/** One reserved name, until its connect has a verdict or it is released. */
export class PendingConnect {
  /** Its driver is in the engine: a later connect finds that driver and must not end this one. */
  registered = false;
  /** Whose the registered driver is to close, until the verdict carries it. */
  ownership?: DatasourceDriverOwnership;
  released = false;
  /** Settles when the name is no longer pending. Never rejects. */
  readonly settled: Promise<void>;
  private settle!: () => void;
  private abandon?: () => void;

  constructor(private readonly limitMs: number) {
    this.settled = new Promise((resolve) => { this.settle = resolve; });
  }

  /** Open `handle`, giving up at the limit or at the release; a connection that opens after that is closed. */
  async open(handle: DatasourceDriverHandle): Promise<void> {
    if (this.released) throw new Error('released');
    const opening = Promise.resolve().then(() => handle.connect?.());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const givenUp = new Promise<never>((_, reject) => {
      this.abandon = () => reject(new Error('released'));
      timer = setTimeout(
        () => reject(new Error(`the connect did not finish within ${this.limitMs} ms`)),
        this.limitMs,
      );
    });
    try {
      await Promise.race([opening, givenUp]);
    } catch (err) {
      void opening.then(() => closeUnlessHosts(handle)).catch(() => undefined);
      throw err;
    } finally {
      clearTimeout(timer);
      this.abandon = undefined;
    }
  }

  release(): void {
    this.released = true;
    this.abandon?.();
    this.settle();
  }

  finish(): void {
    this.settle();
  }
}

/** Close a connection nothing will use; an adopted instance is the host's to close (ADR-0062 D5). */
export async function closeUnlessHosts(handle: DatasourceDriverHandle): Promise<void> {
  if (handle.ownership !== 'host') await handle.disconnect?.();
}

export class BackgroundConnects {
  private readonly pending = new Map<string, PendingConnect>();

  constructor(private readonly limitMs: number = BACKGROUND_CONNECT_LIMIT_MS) {}

  reserve(name: string): PendingConnect {
    this.release(name);
    const slot = new PendingConnect(this.limitMs);
    this.pending.set(name, slot);
    return slot;
  }

  get(name: string): PendingConnect | undefined {
    return this.pending.get(name);
  }

  release(name: string): void {
    this.pending.get(name)?.release();
    this.pending.delete(name);
  }

  /** Release every name whose driver is not in the engine yet. */
  releaseUnregistered(): void {
    for (const [name, slot] of [...this.pending]) if (!slot.registered) this.release(name);
  }

  /** The names whose driver is in the engine and whose connect has no verdict yet. */
  registeredNames(): string[] {
    return [...this.pending].filter(([, slot]) => slot.registered).map(([name]) => name);
  }

  /** Run the connect that takes `name` over from a pending one: the name stays pending until this one's verdict. */
  takeOver<T>(name: string, connect: (slot: PendingConnect) => Promise<T>): Promise<T> {
    const slot = this.reserve(name);
    return this.settle(name, slot, () => connect(slot));
  }

  private async settle<T>(name: string, slot: PendingConnect, connect: () => Promise<T>): Promise<T> {
    try {
      return await connect();
    } finally {
      slot.finish();
      if (this.pending.get(name) === slot) this.pending.delete(name);
    }
  }

  /** Run `connect` for each reserved name, a bounded number at a time. Never rejects for a connect that failed. */
  async run(names: readonly string[], connect: (name: string, slot: PendingConnect) => Promise<void>): Promise<void> {
    const queue = names.flatMap((name) => {
      const slot = this.pending.get(name);
      return slot ? [{ name, slot }] : [];
    });
    const worker = async (): Promise<void> => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { name, slot } = next;
        if (slot.released) continue;
        // A failed `connect` recorded its verdict and reported it; the next one runs.
        await this.settle(name, slot, () => connect(name, slot)).catch(() => undefined);
      }
    };
    await Promise.all(Array.from({ length: Math.min(BACKGROUND_CONNECT_CONCURRENCY, queue.length) }, worker));
  }
}
