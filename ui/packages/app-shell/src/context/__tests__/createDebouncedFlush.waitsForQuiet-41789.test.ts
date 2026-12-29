/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41789 — a debounced user-state write (the recent-items entry a
 * record open writes) waits, once its delay is up, until the page's own
 * requests have gone quiet (`whenQuiet` over the settle counter), so it never
 * shares the link with the page it records. Pinned against the real counter:
 *  - with a page request in flight, nothing is written until it settles and
 *    the quiet window has passed; then the newest value is written once;
 *  - a page that never goes quiet still gets the write at the cap;
 *  - an explicit `flush()` writes at once, and a `cancel()` during the wait
 *    writes nothing;
 *  - CONTROL: with no request in flight the write goes out after the delay
 *    and the quiet window, as before plus the window.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createDebouncedFlush,
  USER_STATE_WRITE_MAX_WAIT_MS,
  USER_STATE_WRITE_QUIET_MS,
} from '../UserStateAdapters';
import { __resetSettleSignal, beginRequest, endRequest } from '../../observability/settleSignal';

const DELAY = 500;

beforeEach(() => {
  vi.useFakeTimers();
  __resetSettleSignal();
});
afterEach(() => {
  vi.useRealTimers();
  __resetSettleSignal();
});

describe('[#41789] createDebouncedFlush waits for the page to go quiet', () => {
  it('holds the write while a page request is in flight, then writes the newest value once', async () => {
    const write = vi.fn();
    const flusher = createDebouncedFlush<string>(write, DELAY);
    beginRequest(); // the record page's own read
    flusher.schedule('a');
    flusher.schedule('b');
    await vi.advanceTimersByTimeAsync(DELAY + 2_000);
    expect(write).not.toHaveBeenCalled();

    endRequest();
    await vi.advanceTimersByTimeAsync(USER_STATE_WRITE_QUIET_MS - 1);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith('b');
  });

  it('a page that never goes quiet still gets the write at the cap', async () => {
    const write = vi.fn();
    const flusher = createDebouncedFlush<string>(write, DELAY);
    beginRequest();
    flusher.schedule('a');
    await vi.advanceTimersByTimeAsync(DELAY + USER_STATE_WRITE_MAX_WAIT_MS - 1);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(write).toHaveBeenCalledWith('a');
    endRequest();
  });

  it('flush() writes at once, and the wait it cut short writes nothing more', async () => {
    const write = vi.fn();
    const flusher = createDebouncedFlush<string>(write, DELAY);
    beginRequest();
    flusher.schedule('a');
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    await flusher.flush();
    expect(write).toHaveBeenCalledTimes(1);
    endRequest();
    await vi.advanceTimersByTimeAsync(USER_STATE_WRITE_MAX_WAIT_MS);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('cancel() during the wait writes nothing', async () => {
    const write = vi.fn();
    const flusher = createDebouncedFlush<string>(write, DELAY);
    beginRequest();
    flusher.schedule('a');
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    flusher.cancel();
    endRequest();
    await vi.advanceTimersByTimeAsync(USER_STATE_WRITE_MAX_WAIT_MS);
    expect(write).not.toHaveBeenCalled();
  });

  it('a schedule during the wait restarts the delay and writes once', async () => {
    const write = vi.fn();
    const flusher = createDebouncedFlush<string>(write, DELAY);
    beginRequest();
    flusher.schedule('a');
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    flusher.schedule('b');
    endRequest();
    await vi.advanceTimersByTimeAsync(USER_STATE_WRITE_MAX_WAIT_MS);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith('b');
  });

  it('CONTROL: with nothing in flight the write goes out after the delay and the quiet window', async () => {
    const write = vi.fn();
    const flusher = createDebouncedFlush<string>(write, DELAY);
    beginRequest();
    endRequest(); // a data layer counts requests, none is in flight
    flusher.schedule('a');
    await vi.advanceTimersByTimeAsync(DELAY + USER_STATE_WRITE_QUIET_MS - 1);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(write).toHaveBeenCalledWith('a');
  });
});
