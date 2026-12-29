// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which sidebar sections are open (`ui.sidebar.sections`, objectstack#39948):
 * one choice per person, the same in every app.
 *
 *  - with nothing stored, Favorites is open and Recent closed, and nothing is
 *    written: the row is written only on a toggle;
 *  - a toggle writes the whole state through the attached adapter, once, and
 *    keeps a browser copy that the next mount (a reload) reads on its first
 *    render;
 *  - the server row wins over the browser copy once it is read, and a toggle
 *    made before that read lands beats the read;
 *  - outside a provider the defaults apply and a toggle still works, kept by
 *    nobody.
 *
 * The adapter is attached through the real `UserStateAdaptersProvider`, as the
 * console's bridge attaches it; the one-shared-read budget with the real
 * bridge is pinned by `consoleUserPreferenceBudget.test.tsx`.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'user-1' }, isAuthenticated: true, isLoading: false }),
}));

import { ActiveOrganizationStorage } from '@object-ui/auth';
import {
  DEFAULT_SIDEBAR_SECTIONS,
  SIDEBAR_SECTIONS_PREFERENCE_KEY,
  SidebarSectionsProvider,
  readSidebarSections,
  useSidebarSections,
} from '../SidebarSectionsProvider';
import { UserStateAdaptersProvider, useAttachUserStateAdapters, type UserDataAdapter } from '../UserStateAdapters';

const COPY_KEY = `${SIDEBAR_SECTIONS_PREFERENCE_KEY}:u:user-1`;

/** An adapter whose load answers `stored` once `release` is called (or at once). */
function fakeAdapter(stored: unknown[] | null, opts: { deferred?: boolean } = {}) {
  let release: () => void = () => {};
  const gate = opts.deferred ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
  const adapter: UserDataAdapter<unknown> & { saves: unknown[][] } = {
    saves: [],
    load: vi.fn(async () => {
      await gate;
      return stored ?? [];
    }),
    save: vi.fn(async (items: unknown[]) => {
      adapter.saves.push(items);
    }),
  };
  return { adapter, release: () => release() };
}

function Attach({ adapter }: { adapter: UserDataAdapter<unknown> | null }) {
  const attach = useAttachUserStateAdapters();
  useEffect(() => {
    attach('sidebarSections', adapter);
  }, [attach, adapter]);
  return null;
}

function wrapperWith(adapter: UserDataAdapter<unknown> | null) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <UserStateAdaptersProvider>
        <Attach adapter={adapter} />
        <SidebarSectionsProvider>{children}</SidebarSectionsProvider>
      </UserStateAdaptersProvider>
    );
  };
}

/** Let the 500 ms write debounce run out. */
async function flushWrites() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 650));
  });
}

beforeEach(() => {
  ActiveOrganizationStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe('SidebarSectionsProvider (objectstack#39948)', () => {
  it('a fresh member: Favorites open, Recent closed, and no row is written', async () => {
    const { adapter } = fakeAdapter(null);
    const { result } = renderHook(() => useSidebarSections(), { wrapper: wrapperWith(adapter) });
    expect(result.current.sections).toEqual({ favorites: true, recent: false, apps: true });
    await waitFor(() => expect(adapter.load).toHaveBeenCalled());
    await flushWrites();
    expect(adapter.save).not.toHaveBeenCalled();
    expect(localStorage.getItem(COPY_KEY)).toBeNull();
  });

  it('a toggle writes the whole state once, and the next mount (a reload) starts from it', async () => {
    const { adapter } = fakeAdapter(null);
    const first = renderHook(() => useSidebarSections(), { wrapper: wrapperWith(adapter) });
    await waitFor(() => expect(adapter.load).toHaveBeenCalled());

    act(() => first.result.current.setSectionOpen('recent', true));
    expect(first.result.current.sections).toEqual({ favorites: true, recent: true, apps: true });
    act(() => first.result.current.setSectionOpen('favorites', false));
    await flushWrites();
    // Debounced: the two toggles are one write of the state they leave.
    expect(adapter.saves).toEqual([[{ favorites: false, recent: true, apps: true }]]);
    first.unmount();

    // A reload with no adapter yet: the first render reads the browser copy.
    const second = renderHook(() => useSidebarSections(), { wrapper: wrapperWith(null) });
    expect(second.result.current.sections).toEqual({ favorites: false, recent: true, apps: true });
  });

  it('a toggle to the state already shown writes nothing', async () => {
    const { adapter } = fakeAdapter(null);
    const { result } = renderHook(() => useSidebarSections(), { wrapper: wrapperWith(adapter) });
    act(() => result.current.setSectionOpen('favorites', true));
    await flushWrites();
    expect(adapter.save).not.toHaveBeenCalled();
  });

  it("the person's row, once read, is what shows, on any device", async () => {
    localStorage.setItem(COPY_KEY, JSON.stringify([{ favorites: true, recent: false }]));
    const { adapter } = fakeAdapter([{ favorites: false, recent: true }]);
    const { result } = renderHook(() => useSidebarSections(), { wrapper: wrapperWith(adapter) });
    await waitFor(() => expect(result.current.sections).toEqual({ favorites: false, recent: true, apps: true }));
    // The browser copy follows the row; reading it is not a write of the row.
    expect(JSON.parse(localStorage.getItem(COPY_KEY)!)).toEqual([{ favorites: false, recent: true, apps: true }]);
    expect(adapter.save).not.toHaveBeenCalled();
  });

  it('a toggle made before the row is read beats the read', async () => {
    const { adapter, release } = fakeAdapter([{ favorites: true, recent: false }], { deferred: true });
    const { result } = renderHook(() => useSidebarSections(), { wrapper: wrapperWith(adapter) });
    await waitFor(() => expect(adapter.load).toHaveBeenCalled());
    act(() => result.current.setSectionOpen('recent', true));
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(result.current.sections).toEqual({ favorites: true, recent: true, apps: true });
  });

  it('outside a provider the defaults apply and a toggle lasts as long as the caller', () => {
    const { result } = renderHook(() => useSidebarSections());
    expect(result.current.sections).toEqual(DEFAULT_SIDEBAR_SECTIONS);
    act(() => result.current.setSectionOpen('recent', true));
    expect(result.current.sections).toEqual({ favorites: true, recent: true, apps: true });
    expect(localStorage.length).toBe(0);
  });

  it('reads a stored value leniently: a section it does not name keeps its default', () => {
    expect(readSidebarSections([{ recent: true }])).toEqual({ favorites: true, recent: true, apps: true });
    expect(readSidebarSections([{ favorites: 'no', recent: false }])).toEqual({ favorites: true, recent: false, apps: true });
    expect(readSidebarSections([])).toBeNull();
    expect(readSidebarSections(null)).toBeNull();
  });
});
