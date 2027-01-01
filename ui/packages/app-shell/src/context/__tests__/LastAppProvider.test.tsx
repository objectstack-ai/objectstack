// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The browser copy of the person's last app (`ui.app.last`) is kept per
 * (user, organization), like the server row it mirrors (objectstack#36244):
 * an app opened in one organization is no landing in another. The
 * organization is the one the real `ActiveOrganizationStorage` holds; a switch
 * reloads the console, so each organization is a fresh mount.
 *
 * The server row is written only when the last app changed, however late the
 * first read of it answers (objectstack#46925). Those cases mount the opener
 * `ConsoleLayout` is: an effect that records the open app, and records it again
 * whenever `rememberApp` changes.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, renderHook } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';

const { session } = vi.hoisted(() => ({
  /** The signed-in user the mocked `useAuth` reports; switched per test. */
  session: { userId: 'user-1' },
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: session.userId }, isAuthenticated: true, isLoading: false }),
}));

import { ActiveOrganizationStorage } from '@object-ui/auth';
import { LastAppProvider, useLastApp } from '../LastAppProvider';
import {
  UserStateAdaptersProvider,
  useAttachUserStateAdapters,
  type UserDataAdapter,
} from '../UserStateAdapters';

function wrapper({ children }: { children: ReactNode }) {
  return (
    <UserStateAdaptersProvider>
      <LastAppProvider>{children}</LastAppProvider>
    </UserStateAdaptersProvider>
  );
}

/** Boot the console in `orgId`; `firstPaint` is what the first render answered. */
function bootIn(orgId: string) {
  ActiveOrganizationStorage.set(orgId);
  const paints: Array<{ lastApp: string | null; settled: boolean }> = [];
  const view = renderHook(
    () => {
      const value = useLastApp();
      paints.push({ lastApp: value.lastApp, settled: value.settled });
      return value;
    },
    { wrapper },
  );
  return { view, firstPaint: paints[0] };
}

beforeEach(() => {
  session.userId = 'user-1';
  localStorage.clear();
  localStorage.setItem('auth-session-user-id', 'user-1');
});

afterEach(() => {
  ActiveOrganizationStorage.clear();
  localStorage.clear();
});

describe('LastAppProvider — kept per organization (objectstack#36244)', () => {
  it("the app opened in A is not B's first answer, and A keeps it", () => {
    const a = bootIn('org_a');
    act(() => a.view.result.current.rememberApp('a_app'));
    a.view.unmount();

    // B has no copy of its own: it waits for its server row instead of
    // landing in A's app.
    expect(bootIn('org_b').firstPaint).toEqual({ lastApp: null, settled: false });
    expect(bootIn('org_a').firstPaint).toEqual({ lastApp: 'a_app', settled: true });
  });

  it('a single organization keeps the copy kept before the organization was part of the key', () => {
    localStorage.setItem('ui.app.last:u:user-1', JSON.stringify(['crm']));
    expect(bootIn('org_a').firstPaint).toEqual({ lastApp: 'crm', settled: true });
    expect(localStorage.getItem('ui.app.last:u:user-1')).toBeNull();
  });

  it('with no organization the copy stays the user-only one', () => {
    localStorage.setItem('ui.app.last:u:user-1', JSON.stringify(['crm']));
    const { result } = renderHook(() => useLastApp(), { wrapper });
    expect(result.current.lastApp).toBe('crm');
    act(() => result.current.rememberApp('hr'));
    expect(JSON.parse(localStorage.getItem('ui.app.last:u:user-1')!)).toEqual(['hr']);
  });
});

/** A server row whose first read answers only when the test says so. */
function lateRow() {
  let answer!: (items: string[]) => void;
  let fail!: (error: Error) => void;
  const read = new Promise<string[]>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  const saves: string[][] = [];
  const adapter: UserDataAdapter<string> = {
    load: () => read,
    save: async (items) => {
      saves.push(items);
    },
  };
  return { adapter, saves, answer, fail };
}

/** `ConsoleShell`'s bridge: plugs the adapter in from an effect. */
function Bridge({ adapter }: { adapter: UserDataAdapter<string> }) {
  const attach = useAttachUserStateAdapters();
  useEffect(() => {
    attach('lastApp', adapter);
    return () => attach('lastApp', null);
  }, [attach, adapter]);
  return null;
}

/** `ConsoleLayout`'s part: the open app is recorded, again when the writer changes. */
function OpenApp({ name }: { name: string | null }) {
  const { rememberApp } = useLastApp();
  useEffect(() => {
    if (name) rememberApp(name);
  }, [name, rememberApp]);
  return null;
}

function Page({ adapter, app }: { adapter: UserDataAdapter<string>; app: string | null }) {
  return (
    <UserStateAdaptersProvider>
      <LastAppProvider>
        <OpenApp name={app} />
      </LastAppProvider>
      <Bridge adapter={adapter} />
    </UserStateAdaptersProvider>
  );
}

/** Long enough for a due write to go out: its delay, the quiet wait, the wait for the read. */
const LONG_MS = 30_000;
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** Past the write's delay and quiet wait, well before the wait for the read is over. */
const WRITE_DUE_MS = 2_000;

describe('LastAppProvider — the row is written only when the app changed (objectstack#46925)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a late first read that answers the open app: no write', async () => {
    const row = lateRow();
    render(<Page adapter={row.adapter} app="crm" />);
    await pass(WRITE_DUE_MS);
    await act(async () => row.answer(['crm']));
    await pass(LONG_MS);
    expect(row.saves).toEqual([]);
  });

  it('a first read that answers before the write is due: no write for the same app', async () => {
    const row = lateRow();
    render(<Page adapter={row.adapter} app="crm" />);
    await act(async () => row.answer(['crm']));
    await pass(LONG_MS);
    expect(row.saves).toEqual([]);
  });

  it.each([
    ['before the write is due', 0],
    ['after the write is due', WRITE_DUE_MS],
  ])('a first read that answers another app, %s: one write', async (_when, ms) => {
    const row = lateRow();
    render(<Page adapter={row.adapter} app="crm" />);
    await pass(ms);
    await act(async () => row.answer(['sales']));
    await pass(LONG_MS);
    expect(row.saves).toEqual([['crm']]);
  });

  it('leaving the app and opening it again writes nothing more', async () => {
    const row = lateRow();
    const view = render(<Page adapter={row.adapter} app="crm" />);
    await act(async () => row.answer(['sales']));
    await pass(LONG_MS);
    view.rerender(<Page adapter={row.adapter} app={null} />);
    view.rerender(<Page adapter={row.adapter} app="crm" />);
    await pass(LONG_MS);
    expect(row.saves).toEqual([['crm']]);
  });

  it('a first read that fails keeps the pick: one write', async () => {
    const row = lateRow();
    render(<Page adapter={row.adapter} app="crm" />);
    await pass(WRITE_DUE_MS);
    await act(async () => row.fail(new Error('offline')));
    await pass(LONG_MS);
    expect(row.saves).toEqual([['crm']]);
  });

  it('a first read that never answers keeps the pick: one write', async () => {
    const row = lateRow();
    render(<Page adapter={row.adapter} app="crm" />);
    await pass(LONG_MS);
    expect(row.saves).toEqual([['crm']]);
  });

  it('two apps opened while the read is out: only the last is written', async () => {
    const row = lateRow();
    const view = render(<Page adapter={row.adapter} app="crm" />);
    await pass(WRITE_DUE_MS);
    view.rerender(<Page adapter={row.adapter} app="hr" />);
    await pass(WRITE_DUE_MS);
    await act(async () => row.answer(['sales']));
    await pass(LONG_MS);
    expect(row.saves).toEqual([['hr']]);
  });

  it('another app and back while the read is out: no write when the row holds it', async () => {
    const row = lateRow();
    const view = render(<Page adapter={row.adapter} app="crm" />);
    await pass(WRITE_DUE_MS);
    view.rerender(<Page adapter={row.adapter} app="hr" />);
    await pass(WRITE_DUE_MS);
    view.rerender(<Page adapter={row.adapter} app="crm" />);
    await act(async () => row.answer(['crm']));
    await pass(LONG_MS);
    expect(row.saves).toEqual([]);
  });

  it.each([
    ['another app: one write', 'sales', [['crm']]],
    ['the open app: no write', 'crm', []],
  ])('leaving the console while the read is out, and it answers %s', async (_what, held, saves) => {
    const row = lateRow();
    const view = render(<Page adapter={row.adapter} app="crm" />);
    await pass(0);
    view.unmount();
    await act(async () => row.answer([held]));
    await pass(LONG_MS);
    expect(row.saves).toEqual(saves);
  });

  it('an app another tab opened since is written over by this tab opening its own again', async () => {
    const row = lateRow();
    const view = render(<Page adapter={row.adapter} app="crm" />);
    await act(async () => row.answer(['crm']));
    view.rerender(<Page adapter={row.adapter} app={null} />);
    const key = 'ui.app.last:u:user-1';
    act(() => {
      localStorage.setItem(key, JSON.stringify(['hr']));
      window.dispatchEvent(
        new StorageEvent('storage', { key, newValue: JSON.stringify(['hr']), storageArea: localStorage }),
      );
    });
    view.rerender(<Page adapter={row.adapter} app="crm" />);
    await pass(LONG_MS);
    expect(row.saves).toEqual([['crm']]);
  });

  it("signing in as another person writes neither row with the other's app", async () => {
    const first = lateRow();
    const second = lateRow();
    const view = render(<Page adapter={first.adapter} app="crm" />);
    await pass(WRITE_DUE_MS);

    session.userId = 'user-2';
    // The user changes first; the bridge plugs their adapter in after that.
    view.rerender(<Page adapter={first.adapter} app={null} />);
    view.rerender(<Page adapter={first.adapter} app="hr" />);
    await pass(WRITE_DUE_MS);
    view.rerender(<Page adapter={second.adapter} app="hr" />);
    await act(async () => {
      first.answer(['sales']);
      second.answer(['sales']);
    });
    await pass(LONG_MS);
    expect(first.saves).toEqual([]);
    expect(second.saves).toEqual([['hr']]);
    expect(localStorage.getItem('ui.app.last:u:user-2')).toBe(JSON.stringify(['hr']));
  });

  it("switching organization drops the app waiting for the former one's row", async () => {
    ActiveOrganizationStorage.set('org_a');
    const row = lateRow();
    const view = render(<Page adapter={row.adapter} app="a_app" />);
    await pass(WRITE_DUE_MS);

    // The adapter stays: its requests carry whichever organization is active.
    ActiveOrganizationStorage.set('org_b');
    view.rerender(<Page adapter={row.adapter} app={null} />);
    await act(async () => row.answer(['b_app']));
    await pass(LONG_MS);
    expect(row.saves).toEqual([]);
    expect(localStorage.getItem('ui.app.last:u:user-1:o:org_a')).toBe(JSON.stringify(['a_app']));
  });
});
