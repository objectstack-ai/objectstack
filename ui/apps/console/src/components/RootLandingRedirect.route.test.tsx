// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#4233 — the ENTRY PATH into `/`, not the landing policy.
 *
 * `RootLandingRedirect.test.ts` pins `resolveLandingPath` as a pure function
 * and stays green no matter how badly the entry path behaves — which is
 * precisely why the live bug survived it. QA reported four cold sign-ins
 * landing on `/_console/home` with an `isDefault: true` app published, while
 * the same navigation from an ALREADY-AUTHENTICATED session landed correctly.
 * A policy test cannot see that gap: the policy is handed a list, and the
 * defect is about which list it is handed and who gets to bake its answer into
 * the URL.
 *
 * So this file renders the REAL `/` route element — `ProtectedRoute` (the real
 * `AuthGuard` composition and the real `LoginRedirect`) wrapping the real
 * `RootLandingRedirect` — against the two things that vary underneath it: the
 * auth verdict and the app-list load status. Only `@object-ui/app-shell`'s
 * chrome and the `useMetadata` value are stubbed; the redirect logic under test
 * is imported, never transcribed.
 *
 * ## Two doors, one principle
 *
 * The QA chain had two amplifying stages, and they were closed by two different
 * changes:
 *
 *   1. The pre-auth door. On the vendored console QA ran (objectui `09987b68`,
 *      2026-08-09) `/` mounted as `<ConnectedShell><RootLandingRedirect /></…>`
 *      with NO guard above it, so an unauthenticated visitor DID run the
 *      resolver against a list emptied by a 401, `Navigate`d to `/home`, and the
 *      guard on `/home` then captured that already-wrong path into
 *      `?redirect=%2Fhome`. objectui#4042 (commit `41d602274`, 2026-08-10 —
 *      one day after that build, one day before the card was filed) wrapped `/`
 *      in `ProtectedRoute`, which closes it: an unauthenticated visitor to `/`
 *      never mounts the resolver, and `LoginRedirect` declines to capture the
 *      bare `/`. The `cold sign-in` cases below are the regression guard for
 *      that door — they are GREEN on `main` before this change, and they are in
 *      this file because nothing else pins them.
 *
 *   2. The post-auth door, still open, and what this card actually fixes. The
 *      guard only proves a SESSION resolved; it does not prove `GET /meta/app`
 *      succeeded. When that fetch fails behind a valid session (server restart,
 *      5xx, a request that raced a session refresh), `ensureType` catches and
 *      resolves `[]`, `loading` goes false, and the resolver reports "no
 *      default app" about a deployment it never managed to ask — then fossilizes
 *      it, because `Navigate … replace` rewrites `/` to `/home` and a reload
 *      re-enters at `/home`. `app fetch failed` below is the red-first case.
 *
 * ## Reverse verification (predicted, then run — RUN, and the count corrected)
 *
 * Predicted: reverting the gate (`if (loading) return <LoadingFallback />`,
 * `unresolved` computed but unread) turns the two CONCLUSION cases red and
 * leaves everything else green. Measured: **three** red — 11 passed / 3 failed.
 * The third is `re-asks the metadata layer exactly once`, and it goes red for a
 * mechanism worth writing down rather than papering over: without the gate the
 * component `Navigate`s away on its first render, unmounts, and the effect
 * cleanup clears the pending timer, so the re-ask never fires. The retry is not
 * an independent behaviour bolted on beside the gate — it is only reachable
 * BECAUSE the gate keeps the component mounted. One fix, one seam, three pins.
 *
 * Every other case stayed green, which is the property that matters: the
 * cold-sign-in and deep-link cases cannot go red for this change's reason, so
 * they remain independent evidence that door 1 is still shut.
 */

import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { AuthProvider, type AuthClient } from '@object-ui/auth';

const { passthrough } = vi.hoisted(() => ({
  passthrough: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

/** The app-list facts each case varies. Mutated per test, read by the stub. */
const metadata = vi.hoisted(() => ({
  value: {
    apps: [] as any[],
    loading: false,
    status: 'ready' as string | undefined,
    refresh: vi.fn(async () => {}),
  },
}));

/** objectstack#35881 — the width and the person's last app, varied by the phone cases. */
const phone = vi.hoisted(() => ({
  value: { isPhone: false, lastApp: null as string | null, settled: true },
}));

/**
 * objectstack#36732 — the member's `/me/apps` answer, as the launcher hooks
 * serve it: the names a permission set hides, and whether the first read is
 * still out. The real narrowing is pinned beside `useLauncherApps`.
 */
const served = vi.hoisted(() => ({ value: { hidden: [] as string[], pending: false } }));

/** objectstack#39887 — the person's landing choice (`ui.landing`), and whether it has been read. */
const choice = vi.hoisted(() => ({
  value: { landing: null as 'workbench' | 'last_app' | null, settled: true },
}));

/** The auth verdict each case varies. */
const auth = vi.hoisted(() => ({
  value: { isAuthenticated: false, isLoading: false, user: null as any },
}));

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // Chrome, stubbed to nothing — this file measures routing, not painting.
  ConnectedShell: passthrough,
  RequireOrganization: passthrough,
  LoadingFallback: () => <div data-testid="loading-fallback" />,
  // objectui#6378 — what `LoginRedirect` and `RootLandingRedirect` now
  // render instead of a bare `<Navigate>`. Stubbed to the SAME navigation
  // plus its own marker, so every location assertion below keeps measuring
  // exactly what it measured before and `loading-fallback` keeps meaning
  // "a gate is waiting". That the real component also paints the splash is
  // pinned where the real component lives —
  // `packages/app-shell/src/chrome/RedirectWithSplash.test.tsx` — and
  // end-to-end by `e2e/console-boot-indicator.spec.ts`.
  RedirectWithSplash: ({ to, replace, state }: { to: string; replace?: boolean; state?: unknown }) => (
    <>
      <div data-testid="redirect-splash" />
      <Navigate to={to} replace={replace} state={state} />
    </>
  ),
  usePhoneViewport: () => phone.value.isPhone,
  useServedApps: (apps: any[]) => (apps ?? []).filter((app) => !served.value.hidden.includes(app?.name)),
  useLauncherApps: (apps: any[] | undefined) => ({
    apps: (apps ?? []).filter((app) => !served.value.hidden.includes(app?.name)),
    pending: served.value.pending,
  }),
  useLastApp: () => ({ lastApp: phone.value.lastApp, settled: phone.value.settled, rememberApp: () => {} }),
  useLandingPreference: () => ({ landing: choice.value.landing, settled: choice.value.settled, setLanding: () => {} }),
  SETUP_APP_PACKAGE_ID: 'com.objectstack.setup',
  SETUP_APP_NAME: 'setup',
  useMetadata: () => ({
    apps: metadata.value.apps,
    loading: metadata.value.loading,
    refresh: metadata.value.refresh,
    getTypeStatus: (type: string) => (type === 'app' ? metadata.value.status : 'ready'),
  }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // The REAL AuthGuard composition is what `ProtectedRoute` builds; only the
  // session source is stubbed, so the loading/fallback/children branches under
  // test are the shipped ones.
  AuthGuard: ({ children, fallback, loadingFallback }: any) => {
    if (auth.value.isLoading) return <>{loadingFallback}</>;
    if (!auth.value.isAuthenticated) return <>{fallback}</>;
    return <>{children}</>;
  },
}));

const { ProtectedRoute } = await import('./ProtectedRoute');
const { RootLandingRedirect } = await import('./RootLandingRedirect');

/** Reports where the router ended up, so assertions read the real location. */
function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <div data-testid="location">{location.pathname + location.search}</div>
      <div data-testid="location-hash">{location.hash}</div>
      <div data-testid="location-state">{JSON.stringify(location.state ?? null)}</div>
    </>
  );
}

/**
 * Mount the real `/` route element inside a route table that can receive every
 * destination it might produce, so a redirect is observed as a LOCATION rather
 * than as a mocked call.
 */
function renderAt(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <LocationProbe />
      <Routes>
        <Route
          path="/"
          element={
            <ProtectedRoute requireOrganization={false}>
              <RootLandingRedirect />
            </ProtectedRoute>
          }
        />
        {/* The destinations. Each is a sink: reaching it IS the assertion. */}
        {/* `/home` as App.tsx's HomeRoute mounts it: the one resolver, which
            `/` hands off to at every width (objectstack#39872). Its page is a
            sink. */}
        <Route path="/home" element={<RootLandingRedirect home={<div data-testid="home-launcher" />} />} />
        <Route path="/apps/*" element={<div data-testid="app-surface" />} />
        <Route path="/login" element={<div data-testid="login-page" />} />
        {/* A protected deep link, so redirect CAPTURE can be measured too. */}
        <Route
          path="/apps/:appName/record/:id"
          element={
            <ProtectedRoute requireOrganization={false}>
              <div data-testid="record-page" />
            </ProtectedRoute>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

const location = () => screen.getByTestId('location').textContent;

const DEFAULT_APP = { name: 'crm_app', isDefault: true };
const OTHER_APP = { name: 'showcase_app' };

beforeEach(() => {
  metadata.value = { apps: [], loading: false, status: 'ready', refresh: vi.fn(async () => {}) };
  auth.value = { isAuthenticated: false, isLoading: false, user: null };
  phone.value = { isPhone: false, lastApp: null, settled: true };
  served.value = { hidden: [], pending: false };
  choice.value = { landing: null, settled: true };
});

// ── (b) The control QA used to isolate the defect ────────────────────────
describe('CONTROL — an already-authenticated visit to `/` lands on the default app', () => {
  it('resolves `isDefault` and redirects into that app', () => {
    auth.value.isAuthenticated = true;
    metadata.value.apps = [OTHER_APP, DEFAULT_APP];

    renderAt('/');

    expect(location()).toBe('/apps/crm_app');
    expect(screen.getByTestId('app-surface')).toBeTruthy();
  });
});

// ── (a) The cold sign-in QA measured 4/4 wrong ───────────────────────────
describe('cold sign-in — the unauthenticated entry never reaches the resolver', () => {
  it('sends an unauthenticated visitor at `/` to /login with NO `?redirect=` to honor', () => {
    // The whole defect was a WRONG path being captured here. `LoginRedirect`
    // declines to capture the bare `/` (`redirect !== '/'`), and — since
    // objectui#4042 put `ProtectedRoute` above the resolver — `/home` is never
    // produced pre-auth for it to capture instead.
    renderAt('/');

    expect(location()).toBe('/login');
    expect(location()).not.toContain('redirect');
    expect(screen.queryByTestId('home-launcher')).toBeNull();
  });

  it('⛔ never mounts the landing resolver while unauthenticated (no empty-because-401 list)', () => {
    // The resolver mounting at all is the first link of the QA chain: it is
    // what turns a 401 into a `/home` conclusion. Its absence is observable —
    // it would otherwise have rendered either the fallback or a redirect.
    renderAt('/');

    expect(screen.queryByTestId('loading-fallback')).toBeNull();
    expect(screen.getByTestId('login-page')).toBeTruthy();
  });

  it('THE 4/4 CASE: the post-auth resolution lands on the `isDefault` app, not /home', () => {
    // Post-login, `LoginPage` navigates to the `?redirect=` target when there is
    // one and to `/` when there is not — and the case above proves there is not.
    // So the cold journey re-enters at `/`, WITH a real app list this time.
    auth.value.isAuthenticated = true;
    metadata.value.apps = [OTHER_APP, DEFAULT_APP];

    renderAt('/');

    expect(location()).toBe('/apps/crm_app');
  });
});

// ── (d) The fallthrough is CORRECT when the emptiness is real ────────────
describe('a genuinely empty app list still falls through to /home', () => {
  it('lands on the launcher when the fetch SUCCEEDED and returned nothing', () => {
    auth.value.isAuthenticated = true;
    metadata.value.apps = [];
    metadata.value.status = 'ready';

    renderAt('/');

    expect(location()).toBe('/home');
    expect(screen.getByTestId('home-launcher')).toBeTruthy();
  });

  it('objectstack#39872 — a phone lands by the same order as a desktop, not on its old app list', () => {
    auth.value.isAuthenticated = true;
    phone.value = { isPhone: true, lastApp: null, settled: true };
    metadata.value.apps = [OTHER_APP, { name: 'ops_app' }];

    renderAt('/');

    expect(location()).toBe('/apps/showcase_app');
  });

  it('objectstack#36732 — a desktop lands in the first app of a multi-app deployment with no isDefault', () => {
    auth.value.isAuthenticated = true;
    metadata.value.apps = [OTHER_APP, { name: 'ops_app' }];

    renderAt('/');

    expect(location()).toBe('/apps/showcase_app');
  });
});

// ── THE FIX (red-first) — an error-state list is UNKNOWN, not empty ──────
describe('app fetch failed — the resolver produces no conclusion', () => {
  it('THE FIX: a failed `GET /meta/app` does NOT resolve /home', () => {
    // Same observable inputs as the "genuinely empty" case above — `loading`
    // false, `apps` `[]` — and that is exactly the collision this card is
    // about. Only `getTypeStatus('app')` separates them.
    auth.value.isAuthenticated = true;
    metadata.value.apps = [];
    metadata.value.status = 'error';

    renderAt('/');

    // objectstack#36732 — from 768 px up `/` hands off to `/home`, the desktop
    // resolver, which is the address a reload re-resolves; it draws no page.
    expect(location()).toBe('/home');
    expect(screen.queryByTestId('home-launcher')).toBeNull();
    expect(screen.getByTestId('loading-fallback')).toBeTruthy();
  });

  it('⛔ does not fossilize a guess — `/home` is itself the resolver at every width, so a reload re-resolves', () => {
    // `Navigate … replace` once made a wrong answer permanent by rewriting `/`
    // to a PAGE. `/` now hands off to `/home` on a phone too, and `/home`
    // resolves rather than draws: with a failed list it waits, so the address
    // it leaves in history re-runs the policy on reload (objectstack#39872).
    phone.value.isPhone = true;
    auth.value.isAuthenticated = true;
    metadata.value.apps = [];
    metadata.value.status = 'error';

    renderAt('/');

    expect(location()).toBe('/home');
    expect(screen.queryByTestId('home-launcher')).toBeNull();
    expect(screen.getByTestId('loading-fallback')).toBeTruthy();
  });

  it('re-asks the metadata layer exactly once, so the unresolved state is recoverable', async () => {
    vi.useFakeTimers();
    try {
      auth.value.isAuthenticated = true;
      metadata.value.apps = [];
      metadata.value.status = 'error';

      renderAt('/');

      expect(metadata.value.refresh).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(5000);
      expect(metadata.value.refresh).toHaveBeenCalledTimes(1);
      expect(metadata.value.refresh).toHaveBeenCalledWith('app');

      // Still failing: the retry is bounded by design, not a poll against a
      // server that is already down.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(metadata.value.refresh).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('CONTROL: the initial loading window is unchanged — still the fallback, still no redirect', () => {
    auth.value.isAuthenticated = true;
    metadata.value.loading = true;
    metadata.value.status = 'loading';

    renderAt('/');

    // From 768 px up the wait is `/home`'s, which `/` hands off to (objectstack#36732).
    expect(location()).toBe('/home');
    expect(screen.queryByTestId('home-launcher')).toBeNull();
    expect(screen.getByTestId('loading-fallback')).toBeTruthy();
  });

  it('CONTROL: a list that loaded fine is still trusted once the failure clears', () => {
    auth.value.isAuthenticated = true;
    metadata.value.apps = [DEFAULT_APP];
    metadata.value.status = 'ready';

    renderAt('/');

    expect(location()).toBe('/apps/crm_app');
  });
});

// ── (e) `?redirect=` capture, pinned in BOTH polarities ──────────────────
describe('redirect capture — a real deep link is honored, a bare entry is not captured', () => {
  it('DOES capture a legitimate deep link so sign-in returns the visitor to it', () => {
    renderAt('/apps/crm_app/record/1');

    expect(location()).toBe('/login?redirect=%2Fapps%2Fcrm_app%2Frecord%2F1');
  });

  it('DOES NOT capture the bare `/` — there is no user intent in "I opened the console"', () => {
    renderAt('/');

    expect(location()).toBe('/login');
  });

  it('preserves the query string of a deep link, not just its path', () => {
    renderAt('/apps/crm_app/record/1?tab=history');

    expect(location()).toBe('/login?redirect=%2Fapps%2Fcrm_app%2Frecord%2F1%3Ftab%3Dhistory');
  });
});

// ── objectstack-ai/objectstack#27450 — a deep link's query survives `/` ────
describe('the landing carries the query and hash `/` arrived with', () => {
  it('lands on the default app with `?palette=1` and the hash kept', () => {
    auth.value.isAuthenticated = true;
    metadata.value.apps = [OTHER_APP, DEFAULT_APP];

    renderAt('/?palette=1#top');

    expect(location()).toBe('/apps/crm_app?palette=1');
    expect(screen.getByTestId('location-hash').textContent).toBe('#top');
  });

  it('lands on the launcher with the query kept too', () => {
    auth.value.isAuthenticated = true;
    metadata.value.apps = [{ name: 'setup', _packageId: 'com.objectstack.setup' }];

    renderAt('/?palette=1');

    expect(location()).toBe('/home?palette=1');
  });

  it('CONTROL: a bare `/` still lands on the bare path', () => {
    auth.value.isAuthenticated = true;
    metadata.value.apps = [DEFAULT_APP];

    renderAt('/');

    expect(location()).toBe('/apps/crm_app');
    expect(screen.getByTestId('location-hash').textContent).toBe('');
  });
});

// ── objectstack#39872 — one order at every width ─────────────────────────
describe('every width lands by one order: isDefault, default_on, the last app, the workbench', () => {
  const WORKBENCH = { name: 'workbench', _packageId: 'com.objectstack.workbench' };
  const WIDTHS = [false, true];

  beforeEach(() => {
    auth.value.isAuthenticated = true;
  });

  it.each(WIDTHS)('phone=%s: the declared default beats the last-used app', (isPhone) => {
    metadata.value.apps = [OTHER_APP, DEFAULT_APP, WORKBENCH];
    phone.value = { isPhone, lastApp: 'showcase_app', settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/crm_app');
  });

  it.each(WIDTHS)('phone=%s: no declaration — the last-used app beats the workbench', (isPhone) => {
    metadata.value.apps = [OTHER_APP, WORKBENCH];
    phone.value = { isPhone, lastApp: 'showcase_app', settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/showcase_app');
  });

  it.each(WIDTHS)('phone=%s: a first sign-in lands on the workbench', (isPhone) => {
    metadata.value.apps = [{ name: 'setup', _packageId: 'com.objectstack.setup' }, OTHER_APP, WORKBENCH];
    phone.value = { isPhone, lastApp: null, settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/com.objectstack.workbench');
  });

  // objectstack#40049 — a phone's app root draws the app's menu, so a phone
  // opening the environment on the workbench goes on to the workbench HOME,
  // where the desktop's app root already ends. Every other app keeps its root.
  const WORKBENCH_SHIPPED = {
    ...WORKBENCH,
    navigation: [
      { id: 'nav_workbench_home', type: 'component', componentRef: 'workbench:home' },
      { id: 'nav_workbench_tasks', type: 'object', objectName: 'sys_task' },
    ],
  };

  it('objectstack#40049 — phone: a first sign-in opens the workbench home, not its menu list', () => {
    metadata.value.apps = [{ name: 'setup', _packageId: 'com.objectstack.setup' }, OTHER_APP, WORKBENCH_SHIPPED];
    phone.value = { isPhone: true, lastApp: null, settled: true };
    renderAt('/?palette=1');
    expect(location()).toBe('/apps/com.objectstack.workbench/component/workbench/home?palette=1');
  });

  it('objectstack#40049 CONTROL — desktop: the workbench root, whose own landing opens the home', () => {
    metadata.value.apps = [OTHER_APP, WORKBENCH_SHIPPED];
    phone.value = { isPhone: false, lastApp: null, settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/com.objectstack.workbench');
  });

  it('objectstack#40049 — phone: another landing app keeps its root (its menu page, objectstack#35881)', () => {
    metadata.value.apps = [OTHER_APP, WORKBENCH_SHIPPED];
    phone.value = { isPhone: true, lastApp: 'showcase_app', settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/showcase_app');
  });

  it('objectstack#40049 — phone: a workbench served with no home entry keeps its root', () => {
    metadata.value.apps = [OTHER_APP, { ...WORKBENCH, navigation: [{ id: 'nav_workbench_tasks', type: 'object', objectName: 'sys_task' }] }];
    phone.value = { isPhone: true, lastApp: null, settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/com.objectstack.workbench');
  });

  it.each(WIDTHS)('phone=%s: a workbench a permission set hides is skipped — the first app the member can see', (isPhone) => {
    metadata.value.apps = [{ name: 'setup', _packageId: 'com.objectstack.setup' }, WORKBENCH, OTHER_APP];
    served.value = { hidden: ['workbench'], pending: false };
    phone.value = { isPhone, lastApp: null, settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/showcase_app');
  });

  it('a workbench a permission set hides is still where a member who can open no app lands (objectstack#46560)', () => {
    metadata.value.apps = [{ name: 'setup', _packageId: 'com.objectstack.setup' }, WORKBENCH];
    served.value = { hidden: ['workbench', 'setup'], pending: false };
    phone.value = { isPhone: false, lastApp: null, settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/com.objectstack.workbench');
  });

  it.each(WIDTHS)('phone=%s: waits while the record is still being read, then resolves without it', (isPhone) => {
    vi.useFakeTimers();
    try {
      metadata.value.apps = [OTHER_APP, WORKBENCH];
      phone.value = { isPhone, lastApp: null, settled: false };
      renderAt('/');
      expect(location()).toBe('/home');
      expect(screen.getByTestId('loading-fallback')).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(location()).toBe('/apps/com.objectstack.workbench');
    } finally {
      vi.useRealTimers();
    }
  });
});

// ── objectstack#39887 — the person's own choice: the workbench or the last app ──
describe('the landing choice orders the workbench and the last app, after isDefault and default_on', () => {
  const WORKBENCH = { name: 'workbench', _packageId: 'com.objectstack.workbench' };
  const WIDTHS = [false, true];

  beforeEach(() => {
    auth.value.isAuthenticated = true;
  });

  it.each(WIDTHS)('phone=%s: "the workbench" lands on the workbench even with a last app', (isPhone) => {
    metadata.value.apps = [OTHER_APP, WORKBENCH];
    phone.value = { isPhone, lastApp: 'showcase_app', settled: true };
    choice.value = { landing: 'workbench', settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/com.objectstack.workbench');
  });

  it.each(WIDTHS)('phone=%s: "the app I used last" lands on the last app', (isPhone) => {
    metadata.value.apps = [OTHER_APP, WORKBENCH];
    phone.value = { isPhone, lastApp: 'showcase_app', settled: true };
    choice.value = { landing: 'last_app', settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/showcase_app');
  });

  it.each(WIDTHS)('phone=%s: the declared default still beats "the workbench"', (isPhone) => {
    metadata.value.apps = [OTHER_APP, DEFAULT_APP, WORKBENCH];
    phone.value = { isPhone, lastApp: 'showcase_app', settled: true };
    choice.value = { landing: 'workbench', settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/crm_app');
  });

  it.each(WIDTHS)('phone=%s: "the workbench" with the workbench hidden by a set falls to the last app', (isPhone) => {
    metadata.value.apps = [WORKBENCH, { name: 'crm' }, OTHER_APP];
    served.value = { hidden: ['workbench'], pending: false };
    phone.value = { isPhone, lastApp: 'showcase_app', settled: true };
    choice.value = { landing: 'workbench', settled: true };
    renderAt('/');
    expect(location()).toBe('/apps/showcase_app');
  });

  it('waits while the choice is still being read, then resolves without it', () => {
    vi.useFakeTimers();
    try {
      metadata.value.apps = [OTHER_APP, WORKBENCH];
      phone.value = { isPhone: false, lastApp: 'showcase_app', settled: true };
      choice.value = { landing: null, settled: false };
      renderAt('/');
      expect(location()).toBe('/home');
      expect(screen.getByTestId('loading-fallback')).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(location()).toBe('/apps/showcase_app');
    } finally {
      vi.useRealTimers();
    }
  });
});

// ── objectstack#36732 — the retired `/home` address on a desktop ────────────
describe('the retired /home address redirects into an app (objectstack#36732)', () => {
  /** The `/home` route as App.tsx mounts it on a desktop: the resolver with the no-apps page. */
  function renderHome(entry: string | { pathname: string; state?: unknown }) {
    return render(
      <MemoryRouter initialEntries={[entry]}>
        <LocationProbe />
        <Routes>
          <Route
            path="/home"
            element={<RootLandingRedirect home={<div data-testid="home-no-apps-page" />} />}
          />
          <Route path="/apps/*" element={<div data-testid="app-surface" />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  beforeEach(() => {
    auth.value.isAuthenticated = true;
  });

  it('opening /home lands in the last-used app, keeping the query', () => {
    metadata.value.apps = [OTHER_APP, { name: 'ops_app' }];
    phone.value = { isPhone: false, lastApp: 'showcase_app', settled: true };
    renderHome('/home?palette=1');
    expect(location()).toBe('/apps/showcase_app?palette=1');
    expect(screen.queryByTestId('home-no-apps-page')).toBeNull();
  });

  it('carries the visit\'s navigation state on to the app (an old /ai address\'s Builder handoff)', () => {
    // `AiAddressRedirect` and the chrome's Home outside the `/me/apps`
    // provider name `/home`; what their visit carries must survive the hop.
    metadata.value.apps = [OTHER_APP, DEFAULT_APP];
    renderHome({ pathname: '/home', state: { handoff: { prompt: 'Build a CRM' } } });
    expect(location()).toBe('/apps/crm_app');
    expect(screen.getByTestId('location-state').textContent).toBe('{"handoff":{"prompt":"Build a CRM"}}');
  });

  it('with no record it lands in the declared default, else the first app', () => {
    metadata.value.apps = [OTHER_APP, DEFAULT_APP];
    renderHome('/home');
    expect(location()).toBe('/apps/crm_app');
  });

  it('a viewer with no product app stays on /home and is drawn the no-apps page', () => {
    metadata.value.apps = [{ name: 'setup', _packageId: 'com.objectstack.setup' }];
    renderHome('/home');
    expect(location()).toBe('/home');
    expect(screen.getByTestId('home-no-apps-page')).toBeInTheDocument();
  });

  it('never lands in an app a permission set hides: the first app it shows instead', () => {
    // The contract review's case: `[hr, sales]`, no default, `hr` hidden by the sales rep's set.
    metadata.value.apps = [{ name: 'hr' }, { name: 'sales' }];
    served.value = { hidden: ['hr'], pending: false };
    renderAt('/');
    expect(location()).toBe('/apps/sales');
  });

  it('skips a last app a permission set now hides', () => {
    metadata.value.apps = [{ name: 'hr' }, { name: 'sales' }];
    served.value = { hidden: ['hr'], pending: false };
    phone.value = { isPhone: false, lastApp: 'hr', settled: true };
    renderHome('/home');
    expect(location()).toBe('/apps/sales');
  });

  it('a member whose sets hide every product app gets the no-apps page, not a hidden app', () => {
    metadata.value.apps = [{ name: 'setup', _packageId: 'com.objectstack.setup' }, { name: 'hr' }];
    served.value = { hidden: ['hr'], pending: false };
    renderHome('/home');
    expect(location()).toBe('/home');
    expect(screen.getByTestId('home-no-apps-page')).toBeInTheDocument();
  });

  it('waits while the `/me/apps` answer is out, then lands', () => {
    metadata.value.apps = [{ name: 'hr' }, { name: 'sales' }];
    served.value = { hidden: [], pending: true };
    const { rerender } = renderHome('/home');
    expect(location()).toBe('/home');
    expect(screen.getByTestId('loading-fallback')).toBeInTheDocument();
    served.value = { hidden: ['hr'], pending: false };
    rerender(<></>);
    renderHome('/home');
    expect(location()).toBe('/apps/sales');
  });

  it('CONTROL: an app list that failed to load draws neither — it waits, as `/` does', () => {
    metadata.value.apps = [];
    metadata.value.status = 'error';
    renderHome('/home');
    expect(location()).toBe('/home');
    expect(screen.queryByTestId('home-no-apps-page')).toBeNull();
    expect(screen.getByTestId('loading-fallback')).toBeInTheDocument();
  });
});

/**
 * objectstack#42893 — the tab signed out through the identity provider with a
 * page to come back to (`signOut({ returnTo })`), and the sign-in that followed
 * landed on `/`. The real `AuthProvider` reads the tab's note; the note is what
 * `createAuthClient.signOut` writes (pinned beside it).
 */
describe('back at `/` from a sign-out that asked for a page', () => {
  const NOTE = 'objectui:auth:signed-out-via-provider';
  const INVITATION = '/accept-invitation/inv-1';
  const client = {
    getSession: async () => ({ user: { id: 'u', name: 'Ada', email: 'ada@example.com' }, session: { token: 't' } }),
    listOrganizations: async () => [],
    getActiveOrganization: async () => null,
  } as unknown as AuthClient;

  function land() {
    return render(
      <AuthProvider authUrl="/api/v1/auth" client={client}>
        <MemoryRouter initialEntries={['/']}>
          <LocationProbe />
          <Routes>
            <Route path="/" element={<ProtectedRoute requireOrganization={false}><RootLandingRedirect /></ProtectedRoute>} />
            <Route path="/home" element={<RootLandingRedirect home={<div data-testid="home-launcher" />} />} />
            <Route path="/apps/*" element={<div data-testid="app-surface" />} />
            <Route path="/accept-invitation/:id" element={<div data-testid="invitation-page" />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
  }

  beforeEach(() => {
    window.history.replaceState({}, '', '/');
    auth.value.isAuthenticated = true;
    metadata.value.apps = [DEFAULT_APP];
  });
  afterEach(() => sessionStorage.clear());

  it('opens that page instead of the landing, once', async () => {
    sessionStorage.setItem(NOTE, JSON.stringify({ at: Date.now(), returnTo: INVITATION, returnAt: ['/', '/login'] }));
    const first = land();
    // Settled: the provider has dropped the path, and the page is still open.
    await act(async () => {});
    expect(location()).toBe(INVITATION);
    expect(screen.getByTestId('invitation-page')).toBeInTheDocument();
    expect(sessionStorage.getItem(NOTE)).toBeNull();
    first.unmount();

    land();
    await act(async () => {});
    expect(location()).toBe('/apps/crm_app');
  });

  // `/` is the route this redirect is on: following it goes nowhere, and the
  // splash would stay up. The landing order answers instead.
  it.each(['/', '/?x=1', '/#top', '/x/..'])('a return path of `%s` reaches the landing', async (returnTo) => {
    sessionStorage.setItem(NOTE, JSON.stringify({ at: Date.now(), returnTo, returnAt: ['/', '/login'] }));
    land();
    await act(async () => {});
    expect(location()).toBe('/apps/crm_app');
    expect(screen.getByTestId('app-surface')).toBeInTheDocument();
    expect(sessionStorage.getItem(NOTE)).toBeNull();
  });

  it.each([
    ['no note', null],
    ['a note without a return path', { at: Date.now(), path: '/login' }],
    ['an absolute URL in the note', { at: Date.now(), returnTo: 'https://elsewhere.example', returnAt: ['/'] }],
    ['a return path that is no string', { at: Date.now(), returnTo: { path: INVITATION }, returnAt: ['/'] }],
    ['landing pages that are no list', { at: Date.now(), returnTo: INVITATION, returnAt: '/' }],
    ['a note cut short', '{"at":1,"returnTo":"/accept-inv'],
  ])('CONTROL: %s keeps the landing order', async (_label, note) => {
    if (note) sessionStorage.setItem(NOTE, typeof note === 'string' ? note : JSON.stringify(note));
    land();
    await act(async () => {});
    expect(location()).toBe('/apps/crm_app');
  });
});
