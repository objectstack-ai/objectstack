// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41380 — the open install request's elapsed-time hint.
 *
 * The time ticks once a second while the request is open; after
 * `INSTALL_SLOW_HINT_AFTER_MS` the slow-install sentence appears, in a live
 * region of its own (the ticking time is not one). `t` echoes the key.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, renderHook, screen, act, cleanup, waitFor } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, opts?: { time?: string; step?: number; total?: number; phase?: string }) => (
      opts?.time
        ? `«${key}|${opts.time}»`
        : opts?.step !== undefined
          ? `«${key}|${opts.step}/${opts.total}|${opts.phase}»`
          : `«${key}»`
    ),
    language: 'en',
  }),
}));

import {
  formatElapsed,
  InstallElapsedHint,
  INSTALL_SLOW_HINT_AFTER_MS,
  useInstallLocalProgress,
  useServedInstallation,
} from '../InstallProgress';
import type { InstallLocalProgress } from '../installLocalProgress';
import type { ServedInstallReading } from '../waitForServedInstallation';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('formatElapsed', () => {
  it('is m:ss', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(9_999)).toBe('0:09');
    expect(formatElapsed(65_000)).toBe('1:05');
    expect(formatElapsed(-5)).toBe('0:00');
  });
});

describe('InstallElapsedHint', () => {
  it('draws nothing with no open request', () => {
    render(<InstallElapsedHint startedAt={null} />);
    expect(screen.queryByTestId('install-elapsed')).toBeNull();
  });

  it('ticks, and says the install can take a while only past the threshold', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    render(<InstallElapsedHint startedAt={Date.now()} />);
    expect(screen.getByTestId('install-elapsed')).toHaveTextContent('«marketplace.install.progressElapsed|0:00»');
    const slow = screen.getByTestId('install-elapsed-slow');
    expect(slow).toHaveAttribute('role', 'status');
    expect(slow).toBeEmptyDOMElement();

    act(() => { vi.advanceTimersByTime(INSTALL_SLOW_HINT_AFTER_MS - 1_000); });
    expect(screen.getByTestId('install-elapsed')).toHaveTextContent('«marketplace.install.progressElapsed|0:09»');
    expect(slow).toBeEmptyDOMElement();

    act(() => { vi.advanceTimersByTime(1_000); });
    expect(screen.getByTestId('install-elapsed')).toHaveTextContent('«marketplace.install.progressElapsed|0:10»');
    expect(slow).toHaveTextContent('«marketplace.install.progressSlow»');
  });
});

describe('useServedInstallation', () => {
  /** A read the test answers by hand, counting the reads sent. */
  function heldRead() {
    let answer: ((r: ServedInstallReading) => void) | null = null;
    let reads = 0;
    return {
      reads: () => reads,
      answer: (r: ServedInstallReading) => answer?.(r),
      read: () => { reads += 1; return new Promise<ServedInstallReading>((resolve) => { answer = resolve; }); },
    };
  }

  it('settles on what the environment reports', async () => {
    const { result } = renderHook(() => useServedInstallation());
    const held = heldRead();
    let started!: Promise<boolean>;
    act(() => { started = result.current.start(held.read, null); });
    expect(result.current.state?.phase).toBe('waiting');
    await act(async () => { held.answer({ state: 'live' }); expect(await started).toBe(true); });
    expect(result.current.state?.phase).toBe('live');
  });

  it('reset drops the state, and the stopped wait never writes back or reads again', async () => {
    const { result } = renderHook(() => useServedInstallation());
    const held = heldRead();
    act(() => { void result.current.start(held.read, null); });
    expect(result.current.state?.phase).toBe('waiting');
    act(() => { result.current.reset(); });
    expect(result.current.state).toBeNull();
    await act(async () => { held.answer({ state: 'failed', error: 'stale' }); });
    expect(result.current.state).toBeNull();
    expect(held.reads()).toBe(1);
  });

  it('a new start replaces the wait in flight', async () => {
    const { result } = renderHook(() => useServedInstallation());
    const first = heldRead();
    const second = heldRead();
    act(() => { void result.current.start(first.read, null); });
    act(() => { void result.current.start(second.read, '2.0.0'); });
    await act(async () => { first.answer({ state: 'failed', error: 'from the first environment' }); });
    expect(result.current.state).toMatchObject({ phase: 'waiting', updatedTo: '2.0.0' });
    await act(async () => { second.answer({ state: 'live' }); });
    await waitFor(() => expect(result.current.state?.phase).toBe('live'));
  });

  it('an unreadable answer leaves no state and tells the caller', async () => {
    const { result } = renderHook(() => useServedInstallation());
    let readable: boolean | undefined;
    await act(async () => { readable = await result.current.start(async () => ({ state: 'unreadable' }), null); });
    expect(readable).toBe(false);
    expect(result.current.state).toBeNull();
  });
});

describe('a running local install names its phase (objectstack#40908)', () => {
  it('the phase line is a live region holding step, total and the phase\'s own label', () => {
    render(<InstallElapsedHint startedAt={Date.now()} progress={{ phase: 'migrate', step: 4, total: 6 }} />);
    const line = screen.getByTestId('install-phase');
    expect(line).toHaveAttribute('role', 'status');
    expect(line).toHaveTextContent('«marketplace.install.progressStep|4/6|«marketplace.install.progressPhase.migrate»»');
  });

  it('CONTROL: with no reading the line is empty and the elapsed time stands alone', () => {
    render(<InstallElapsedHint startedAt={Date.now()} progress={null} />);
    expect(screen.getByTestId('install-phase')).toBeEmptyDOMElement();
    expect(screen.getByTestId('install-elapsed')).toHaveTextContent('«marketplace.install.progressElapsed|0:00»');
  });

  it('reads at once and then on its interval, keeps the last reading over a miss, and stops when the id is dropped', async () => {
    // Each read waits until the test answers it, so no reading can be skipped past.
    const pending: Array<(answer: InstallLocalProgress | null) => void> = [];
    const asked: string[] = [];
    const read = vi.fn((id: string) => {
      asked.push(id);
      return new Promise<InstallLocalProgress | null>((resolve) => { pending.push(resolve); });
    });
    const answerNext = async (answer: InstallLocalProgress | null) => {
      await waitFor(() => expect(pending.length).toBeGreaterThan(0));
      await act(async () => { pending.shift()!(answer); });
    };
    const { result, rerender } = renderHook(({ id }) => useInstallLocalProgress(id, read, 5), {
      initialProps: { id: 'progress-1' as string | null },
    });
    await answerNext(null);
    expect(result.current).toBeNull();
    await answerNext({ phase: 'check', step: 2, total: 6 });
    expect(result.current).toEqual({ phase: 'check', step: 2, total: 6 });
    await answerNext(null);
    expect(result.current).toEqual({ phase: 'check', step: 2, total: 6 });
    await answerNext({ phase: 'seed', step: 5, total: 6 });
    expect(result.current).toEqual({ phase: 'seed', step: 5, total: 6 });
    expect(new Set(asked)).toEqual(new Set(['progress-1']));

    await waitFor(() => expect(pending.length).toBeGreaterThan(0));
    rerender({ id: null });
    expect(result.current).toBeNull();
    // The read in flight when the id was dropped never writes back.
    await act(async () => { pending.shift()!({ phase: 'finish', step: 6, total: 6 }); });
    const readsAtStop = read.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(read.mock.calls.length).toBe(readsAtStop);
    expect(result.current).toBeNull();
  });

  it('CONTROL: a runtime that answers nothing (an older one\'s 404) leaves no reading', async () => {
    const read = vi.fn(async () => null);
    const { result, unmount } = renderHook(() => useInstallLocalProgress('progress-2', read, 5));
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(2));
    expect(result.current).toBeNull();
    unmount();
  });
});
