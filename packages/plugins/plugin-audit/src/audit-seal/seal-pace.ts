// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { performance } from 'node:perf_hooks';
import { setImmediate, setTimeout } from 'node:timers';
import { AUDIT_SEAL_LOCK_WAIT_MS } from './seal-lock.js';

/**
 * How a sealer pass (`sealer.ts`) shares its process with the people that
 * process answers.
 *
 * A pass is seconds of parsing, hashing and encoding, and a request is many
 * short steps with a wait for the database between them. Work in slices alone
 * does not help such a request: while it waits for the database the next slice
 * runs, so each of its steps waits for one. So a pass works for
 * {@link SLICE_MS}, then gives the event loop a turn; and once that turn shows
 * that somebody else has work here, it rests for {@link REST_MS} after each
 * slice, until a whole rest passes with the process idle.
 *
 * Alone in the process, a pass took 20 s over an hour of 60,000 rows, and one
 * that never stops 10.5 s. A pass that never works for a slice, one with
 * nothing to seal, never stops.
 *
 * Work is counted as the time the event loop was active, so time spent waiting
 * for the database is not work, and the loop's other work during a wait is.
 *
 * ⛔ Nothing here decides what is sealed. A step after which the pace is asked
 * must stand on what it already read, or read again: rows, chains and locks may
 * change over a rest.
 */

/** How long a pass works before it gives the event loop a turn, unless one step of it takes longer. */
export const SLICE_MS = 5;
/** How long it rests after a slice while others use the process: they then have it for some 95% of the time. */
export const REST_MS = 100;
/** Others are at work when they were active this long over a turn, which is one round of the event loop. */
const OTHERS_IN_A_TURN_MS = 0.5;
/** Others are still at work when they were active this long over a rest. Below it are the timers of an idle server. */
const OTHERS_IN_A_REST_MS = 5;
/**
 * The longest one pass rests in all: half of what an `os migrate audit-*` run
 * waits for a pass to let go of the audit seal lock (ADR-0154 D3 as amended,
 * {@link AUDIT_SEAL_LOCK_WAIT_MS}). It is the time that passed, not the rests
 * asked for: a busy loop ends a rest late. The rest that crosses the limit is
 * still finished. A pass that has rested so long, one over a long backlog,
 * still gives turns.
 */
export const MAX_RESTED_MS = AUDIT_SEAL_LOCK_WAIT_MS / 2;
/** How often a resting pass renews its lease, which stands for a minute: a part's hashing may outlast it. */
const RENEW_EVERY_MS = 10_000;

/** The event loop, as the pace reads and waits on it. A test hands in one of its own. */
export interface PacedLoop {
  /** The milliseconds this loop has been active, since any fixed point. */
  active(): number;
  /** The monotonic clock, in milliseconds. */
  now(): number;
  /** One round of the loop: everything that waits for it now runs before this resolves. */
  turn(): Promise<void>;
  /** A rest of `ms`, and what ends it early. */
  rest(ms: number): { readonly over: Promise<void>; end(): void };
}

const processLoop: PacedLoop = {
  active: () => performance.eventLoopUtilization().active,
  now: () => performance.now(),
  turn: () => new Promise((resolve) => setImmediate(resolve)),
  rest(ms) {
    let end = (): void => undefined;
    const over = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      end = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    return { over, end };
  },
};

/** The pace of one pass. */
export class SealPace {
  /** {@link PacedLoop.active} when the slice began. */
  private sliceAt: number;
  private renewedAt: number;
  private othersAtWork = false;
  private restedMs = 0;
  private hurried = false;
  private endRest: (() => void) | undefined;

  constructor(
    /** Renews the lease the pass holds; a refusal ends the pass, as any lapse of the lock does. */
    private readonly renew: () => Promise<void>,
    private readonly loop: PacedLoop = processLoop,
  ) {
    this.sliceAt = loop.active();
    this.renewedAt = loop.now();
  }

  /** Whether the slice is used up. Cheap enough to ask after every row: `if (pace.due()) await pace.pause()`. */
  due(): boolean {
    return this.loop.active() - this.sliceAt >= SLICE_MS;
  }

  /** Let others have the process: a turn, or a rest while they are at work. */
  async pause(): Promise<void> {
    const before = this.loop.active();
    if (this.othersAtWork && !this.hurried && this.restedMs < MAX_RESTED_MS) {
      const restedFrom = this.loop.now();
      const { over, end } = this.loop.rest(REST_MS);
      this.endRest = end;
      await over;
      this.endRest = undefined;
      this.restedMs += this.loop.now() - restedFrom;
      this.othersAtWork = this.loop.active() - before >= OTHERS_IN_A_REST_MS;
    } else {
      await this.loop.turn();
      this.othersAtWork = this.loop.active() - before >= OTHERS_IN_A_TURN_MS;
    }
    if (this.loop.now() - this.renewedAt >= RENEW_EVERY_MS) {
      await this.renew();
      this.renewedAt = this.loop.now();
    }
    this.sliceAt = this.loop.active();
  }

  /** The process is stopping and waits for this pass: rest no more, and end the rest it is in. Turns go on. */
  hurry(): void {
    this.hurried = true;
    this.endRest?.();
  }
}
