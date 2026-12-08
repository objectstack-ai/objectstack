// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where a sign-in starts (`ui.landing`, objectstack#39887): the person's own
 * choice between the workbench and the app they used last.
 *
 *  - with nothing stored there is no choice, the answer is settled once the
 *    row is read, and nothing is written;
 *  - a pick writes the word through the attached adapter, once, and keeps a
 *    browser copy that the next mount (a reload) reads on its first render;
 *  - the server row wins over the browser copy once it is read, and a pick
 *    made before that read lands beats the read;
 *  - before the row is read, with no browser copy, the answer is not settled:
 *    the landing waits on it;
 *  - outside a provider there is no choice and the answer is settled.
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
  LANDING_PREFERENCE_KEY,
  LandingPreferenceProvider,
  readLandingPreference,
  useLandingPreference,
} from '../LandingPreferenceProvider';
import { UserStateAdaptersProvider, useAttachUserStateAdapters, type UserDataAdapter } from '../UserStateAdapters';

const COPY_KEY = `${LANDING_PREFERENCE_KEY}:u:user-1`;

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
    attach('landing', adapter);
  }, [attach, adapter]);
  return null;
}

function wrapperWith(adapter: UserDataAdapter<unknown> | null) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <UserStateAdaptersProvider>
        <Attach adapter={adapter} />
        <LandingPreferenceProvider>{children}</LandingPreferenceProvider>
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

describe('LandingPreferenceProvider (objectstack#39887)', () => {
  it('a person who never chose: no choice, settled once the row is read, nothing written', async () => {
    const { adapter } = fakeAdapter(null);
    const { result } = renderHook(() => useLandingPreference(), { wrapper: wrapperWith(adapter) });
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.landing).toBeNull();
    await flushWrites();
    expect(adapter.save).not.toHaveBeenCalled();
    expect(localStorage.getItem(COPY_KEY)).toBeNull();
  });

  it('is not settled while the row is out and the browser holds no copy', async () => {
    const { adapter, release } = fakeAdapter(['workbench'], { deferred: true });
    const { result } = renderHook(() => useLandingPreference(), { wrapper: wrapperWith(adapter) });
    await waitFor(() => expect(adapter.load).toHaveBeenCalled());
    expect(result.current.settled).toBe(false);
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.landing).toBe('workbench');
  });

  it('a pick writes the word once, and the next mount (a reload) starts from it', async () => {
    const { adapter } = fakeAdapter(null);
    const first = renderHook(() => useLandingPreference(), { wrapper: wrapperWith(adapter) });
    await waitFor(() => expect(adapter.load).toHaveBeenCalled());

    act(() => first.result.current.setLanding('workbench'));
    expect(first.result.current.landing).toBe('workbench');
    await flushWrites();
    expect(adapter.saves).toEqual([['workbench']]);
    first.unmount();

    // A reload with no adapter yet: the first render reads the browser copy, settled.
    const second = renderHook(() => useLandingPreference(), { wrapper: wrapperWith(null) });
    expect(second.result.current.landing).toBe('workbench');
    expect(second.result.current.settled).toBe(true);
  });

  it('a pick of the choice already shown writes nothing', async () => {
    const { adapter } = fakeAdapter(['last_app']);
    const { result } = renderHook(() => useLandingPreference(), { wrapper: wrapperWith(adapter) });
    await waitFor(() => expect(result.current.landing).toBe('last_app'));
    act(() => result.current.setLanding('last_app'));
    await flushWrites();
    expect(adapter.save).not.toHaveBeenCalled();
  });

  it("the person's row, once read, is what shows, on any device", async () => {
    localStorage.setItem(COPY_KEY, JSON.stringify(['last_app']));
    const { adapter } = fakeAdapter(['workbench']);
    const { result } = renderHook(() => useLandingPreference(), { wrapper: wrapperWith(adapter) });
    await waitFor(() => expect(result.current.landing).toBe('workbench'));
    expect(JSON.parse(localStorage.getItem(COPY_KEY)!)).toEqual(['workbench']);
    expect(adapter.save).not.toHaveBeenCalled();
  });

  it('a pick made before the row is read beats the read', async () => {
    const { adapter, release } = fakeAdapter(['last_app'], { deferred: true });
    const { result } = renderHook(() => useLandingPreference(), { wrapper: wrapperWith(adapter) });
    await waitFor(() => expect(adapter.load).toHaveBeenCalled());
    act(() => result.current.setLanding('workbench'));
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(result.current.landing).toBe('workbench');
  });

  it('outside a provider: no choice, settled, nothing kept', () => {
    const { result } = renderHook(() => useLandingPreference());
    expect(result.current).toMatchObject({ landing: null, settled: true });
    act(() => result.current.setLanding('workbench'));
    expect(localStorage.length).toBe(0);
  });

  it('reads only the two words it writes', () => {
    expect(readLandingPreference(['workbench'])).toBe('workbench');
    expect(readLandingPreference(['last_app'])).toBe('last_app');
    expect(readLandingPreference(['home'])).toBeNull();
    expect(readLandingPreference([])).toBeNull();
    expect(readLandingPreference(null)).toBeNull();
  });
});
