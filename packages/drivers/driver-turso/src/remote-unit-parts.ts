// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44542] The nested parts of a short transaction, and who waits for one.
 *
 * A part holds its own work and nothing else's: the promise `SqlDriver` makes
 * for a savepoint (`sql-driver-savepoint-turns.ts`, #45071), kept the same way
 * for a unit, which knex never sees. A statement waits while a part is open
 * that it is not inside. It is inside the part whose handle it names, the ones
 * around that, and those its code was called in: a hook that a part sets off
 * may still hold the unit's own handle, and must not wait for its caller.
 *
 * The body of a part can itself wait for work that waits here, such as a read
 * two callers share. So a part that has sent nothing for {@link PART_QUIET_MS}
 * lets the others in. If it is then undone over a write it let in, that write
 * is gone although it was answered as done, so the unit is not committed.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { InStatement } from '@libsql/client';

/** How long an open part may send nothing before the statements that wait for it go on. The same as `SqlDriver`'s. */
export const PART_QUIET_MS = 1_000;

/** The parts the running code was called in, of whichever unit. */
const calledIn = new AsyncLocalStorage<ReadonlySet<UnitPart>>();

/** A savepoint's part of a unit, or the unit itself (`name` is then `null`). */
export class UnitPart {
  open = true;
  /** Parts opened on one handle run one after another. */
  tail: Promise<void> = Promise.resolve();
  /** It went quiet, and lets the others in. */
  shared = false;
  /** A write of code outside it went into it. */
  tookIn = false;
  /** Settles when it has ended, or lets the others in. */
  private readonly letIn: Promise<void>;
  private giveWay!: () => void;
  private running = 0;
  private quietSince = 0;
  /** Set once somebody waits, so a part nobody waits for starts no timer. */
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly name: string | null, private readonly outer?: UnitPart) {
    this.letIn = new Promise((resolve) => { this.giveWay = resolve; });
  }

  /** The parts a statement on this part's handle is inside, asked where it is made. */
  inside(): ReadonlySet<UnitPart> {
    const inside = new Set(calledIn.getStore());
    for (let at: UnitPart | undefined = this; at; at = at.outer) inside.add(at);
    return inside;
  }

  /** Run the body of this part. */
  call<T>(body: () => Promise<T>): Promise<T> {
    return calledIn.run(this.inside(), body);
  }

  /** Its opening had its turn, so its body starts now. */
  opened(): void {
    this.quietSince = performance.now();
  }

  /** A statement in it is under way, until {@link answered}. */
  began(): void {
    this.running += 1;
  }

  answered(): void {
    this.running -= 1;
    this.quietSince = performance.now();
  }

  endedOrQuiet(): Promise<void> {
    if (this.timer === undefined) this.look();
    return this.letIn;
  }

  private look(): void {
    const quietFor = this.running > 0 ? 0 : performance.now() - this.quietSince;
    if (quietFor < PART_QUIET_MS) {
      this.timer = setTimeout(() => this.look(), PART_QUIET_MS - quietFor);
      return;
    }
    this.shared = true;
    this.giveWay();
  }

  /** It has ended, or its unit has. */
  over(): void {
    clearTimeout(this.timer);
    this.giveWay();
  }
}

/** A read leaves nothing that undoing a part could take away. */
export const isPlainRead = (statement: InStatement): boolean =>
  /^\s*select\b/i.test(typeof statement === 'string' ? statement : statement.sql);
