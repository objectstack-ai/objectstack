/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Guards of a write: asked before the data source sends an update of records
 * (objectstack#44086), so that a host can put a question to the person wherever
 * the write comes from — a form, an inline edit, a list cell, a bulk edit. An
 * import is no such write: the server reads its file and decides row by row what
 * is an update.
 *
 * A guard decides nothing about permission. The server judges the write as it
 * always does.
 */

/** An update that is about to be sent: records of one object. */
export interface PendingWrite {
  resource: string;
  records: Array<{ id: string; data: Record<string, unknown> }>;
}

/**
 * Told once what became of the write: per record, in the order asked, whether it
 * was stored. Called before the write's own caller hears the answer, and not
 * waited for.
 */
export type WriteSettled = (stored: boolean[]) => void;

/**
 * Resolves to let the write pass; rejects with a {@link WriteCancelledError} to
 * keep it from being sent. Any other failure of a guard is its own: it is
 * logged and the write passes, because a guard is a courtesy and no rule.
 */
export type WriteGuard = (write: PendingWrite) => Promise<WriteSettled | void>;

/** What a guard rejects with when the person took the save back. Its message is for them. */
export class WriteCancelledError extends Error {
  readonly code = 'WRITE_CANCELLED';

  constructor(message: string) {
    super(message);
    this.name = 'WriteCancelledError';
  }
}

export class WriteGuards {
  private readonly guards = new Set<WriteGuard>();

  add(guard: WriteGuard): () => void {
    this.guards.add(guard);
    return () => { this.guards.delete(guard); };
  }

  /**
   * Ask every guard about each of `writes`, then `send` them.
   * `storedOf` reads the answer: per write, which of its records were stored.
   */
  async around<R>(writes: PendingWrite[], send: () => Promise<R>, storedOf: (answer: R) => boolean[][]): Promise<R> {
    if (this.guards.size === 0) return send();
    const listeners: Array<{ at: number; settled: WriteSettled }> = [];
    const settle = (stored?: boolean[][]): void => {
      for (const { at, settled } of listeners) settled(stored?.[at] ?? writes[at].records.map(() => false));
    };
    let answer: R;
    try {
      for (const [at, write] of writes.entries()) {
        if (write.records.length === 0) continue;
        for (const guard of [...this.guards]) {
          const settled = await guard(write).catch((err: unknown) => {
            if (err instanceof WriteCancelledError) throw err;
            console.warn('[data-objectstack] a write guard failed; the write is sent without its answer', err);
          });
          if (settled) listeners.push({ at, settled });
        }
      }
      answer = await send();
    } catch (err) {
      settle();
      throw err;
    }
    settle(storedOf(answer));
    return answer;
  }
}
