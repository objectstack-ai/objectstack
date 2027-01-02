// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The time limits of the tests that start a stand-in agent command
 * (`external-driver`, `codex-driver` and `units`).
 *
 * A short limit measures how fast the machine starts Node, not what the runner
 * does: on a busy one the child was ended before it had run a line, and a
 * crash was recorded as `signal SIGTERM`.
 */

import { existsSync } from 'node:fs';

import { vi } from 'vitest';

/** For a turn that ends by itself: a limit a busy machine keeps, and under a case's own 60 s, so a child that never ends is named by its turn. */
export const STAND_IN_TURN_LIMIT_MS = 30_000;
/** How long {@link endedByLimit} waits for the child to say that it is up. */
const UP_WITHIN_MS = 30_000;
/** The limit of a case that waits for one, where its suite sets a lower one. */
export const ENDED_BY_LIMIT_TEST_TIMEOUT_MS = 60_000;

// Taken before any case fakes the clock.
const realSetTimeout = globalThis.setTimeout;

/**
 * A turn that the runner's own limit ends: `start` begins it, the child writes
 * `upFile` once it is running and will not end by itself, and only then does
 * the clock pass `limitMs`. The clock the runner sets its limit on is the
 * test's, so the child's start-up is never part of what is measured.
 *
 * A turn that ends before its child is up is answered as it ended, for the
 * case to judge.
 */
export async function endedByLimit<T>(limitMs: number, upFile: string, start: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  try {
    let ended = false;
    const turn = start().finally(() => (ended = true));
    turn.catch(() => {}); // awaited below; a rejection during the wait is not an unhandled one
    const from = performance.now();
    while (!ended && !existsSync(upFile) && performance.now() - from < UP_WITHIN_MS) await new Promise((r) => realSetTimeout(r, 10));
    const up = ended || existsSync(upFile);
    const pending = vi.getTimerCount();
    vi.advanceTimersByTime(limitMs - 1);
    const early = !ended && vi.getTimerCount() !== pending;
    vi.advanceTimersByTime(1); // also when the child never came up: it is ended, not left behind
    const result = await turn;
    if (early) throw new Error(`the runner's limit of ${limitMs} ms fired before ${limitMs} ms had passed`);
    if (!up) throw new Error(`waited ${UP_WITHIN_MS / 1000} s for the stand-in to start and write ${upFile}, and it did not; the ${limitMs} ms limit was never put to the test`);
    return result;
  } finally {
    vi.useRealTimers();
  }
}
