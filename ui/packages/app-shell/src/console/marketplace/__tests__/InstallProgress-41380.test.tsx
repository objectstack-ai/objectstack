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
    t: (key: string, opts?: { time?: string }) => (opts?.time ? `«${key}|${opts.time}»` : `«${key}»`),
    language: 'en',
  }),
}));

import { formatElapsed, InstallElapsedHint, INSTALL_SLOW_HINT_AFTER_MS, useServedInstallation } from '../InstallProgress';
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
