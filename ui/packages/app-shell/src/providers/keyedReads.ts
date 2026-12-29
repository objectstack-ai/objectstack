/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42692 — one kind of metadata read, one entry per object:
 * `MetadataProvider`'s reads that ask the server about ONE object (its pages,
 * its views, the objects that point at it) in place of a whole list.
 *
 *  - A read starts when it is first asked for and is asked once.
 *  - An answer stays while it is asked again ({@link KeyedReads.refetch}), so a
 *    drawn route never goes back to its skeleton for a refresh; a refetch that
 *    fails keeps it too.
 *  - A read that failed without ever answering is reported `failed` and not
 *    asked again until a refetch or a {@link KeyedReads.clear}: the reader takes
 *    the whole list instead.
 *  - {@link KeyedReads.clear} forgets every entry: an answer on the wire for one
 *    lands nowhere.
 */

export type KeyedRead<T> = { state: 'pending' } | { state: 'ready'; value: T } | { state: 'failed' };

interface Entry<T> {
  read: KeyedRead<T>;
  ask: () => Promise<T>;
  /** Counts the asks, so an answer a later ask overtook is dropped. */
  asked: number;
  /** The last ask, settled once its answer or its failure is in; it never rejects. */
  sent?: Promise<void>;
}

const PENDING: KeyedRead<never> = Object.freeze({ state: 'pending' as const });
const FAILED: KeyedRead<never> = Object.freeze({ state: 'failed' as const });

export class KeyedReads<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private held: readonly T[] | null = null;

  constructor(
    /** An answer or a failure landed: the readers look again. */
    private readonly landed: () => void,
    /** Whether a new answer says what the one held says; the held one then keeps its identity. */
    private readonly same: (held: T, next: T) => boolean = () => false,
  ) {}

  /** The read for `key`, started with `ask` when it was never asked. */
  read(key: string, ask: () => Promise<T>): KeyedRead<T> {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { read: PENDING, ask, asked: 0 };
      this.entries.set(key, entry);
      void this.send(key, entry);
    }
    return entry.read;
  }

  /** The read for `key` as it stands, or `undefined` when it was never asked. Starts nothing. */
  peek(key: string): KeyedRead<T> | undefined {
    return this.entries.get(key)?.read;
  }

  /**
   * Settles once the read for `key` has answered or failed; at once when it is
   * not kept. Starts nothing, never rejects.
   */
  async atRest(key: string): Promise<void> {
    // The answer to an ask that a later one overtook is dropped, and one for an
    // entry cleared meanwhile too: after it, the read is looked at again.
    while (this.entries.get(key)?.read.state === 'pending') await this.entries.get(key)?.sent;
  }

  /** Every answer in hand, one array until one of them changes. */
  answers(): readonly T[] {
    if (!this.held) {
      const held: T[] = [];
      for (const { read } of this.entries.values()) if (read.state === 'ready') held.push(read.value);
      this.held = held;
    }
    return this.held;
  }

  /** Ask every entry again, in place. */
  refetch(): Promise<void>[] {
    return [...this.entries].map(([key, entry]) => this.send(key, entry));
  }

  clear(): void {
    this.entries.clear();
    this.held = null;
  }

  private send(key: string, entry: Entry<T>): Promise<void> {
    const turn = (entry.asked += 1);
    const current = () => this.entries.get(key) === entry && entry.asked === turn;
    const sent = entry.ask().then(
      (value) => {
        if (!current()) return;
        if (entry.read.state === 'ready' && this.same(entry.read.value, value)) return;
        entry.read = { state: 'ready', value };
        this.held = null;
        this.landed();
      },
      () => {
        if (!current() || entry.read.state === 'ready') return;
        entry.read = FAILED;
        this.landed();
      },
    );
    entry.sent = sent;
    return sent;
  }
}
