// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44542] One short transaction of this process at the database at a time
 * (ADR-0119 D4).
 *
 * The database has one write lock, so units that open together wait for each
 * other wherever they wait. Waiting at the server, each keeps a request open
 * that cannot be taken back: one whose caller has given up still gets the lock
 * in its turn, and if this process stops meanwhile, the server holds the lock
 * for it until it ends the transaction itself. Waiting here costs nothing and
 * can be given up at once.
 */

/** How many units may wait for their turn. One more is refused at once. */
export const MAX_WAITING_UNITS = 10;

/** A unit's turn: `ready` resolves when it has come, and `giveUp` ends it, come or not. */
export interface RemoteUnitPlace {
  readonly ready: Promise<void>;
  giveUp(): void;
}

export class RemoteUnitPlaces {
  /** The unit whose turn it is, then those that wait, first come, first served. */
  private readonly line: Array<{ come: () => void }> = [];

  constructor(private readonly maxWaiting: number = MAX_WAITING_UNITS) {}

  /** Join the line, or `undefined` when it is full. */
  take(): RemoteUnitPlace | undefined {
    if (this.line.length > this.maxWaiting) return undefined;
    let come!: () => void;
    const ready = new Promise<void>((resolve) => { come = resolve; });
    const entry = { come };
    this.line.push(entry);
    if (this.line[0] === entry) come();
    return {
      ready,
      giveUp: () => {
        const at = this.line.indexOf(entry);
        if (at < 0) return;
        this.line.splice(at, 1);
        if (at === 0) this.line[0]?.come();
      },
    };
  }
}
