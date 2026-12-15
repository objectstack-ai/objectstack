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
import { render, screen, act, cleanup } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, opts?: { time?: string }) => (opts?.time ? `«${key}|${opts.time}»` : `«${key}»`),
    language: 'en',
  }),
}));

import { formatElapsed, InstallElapsedHint, INSTALL_SLOW_HINT_AFTER_MS } from '../InstallProgress';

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
