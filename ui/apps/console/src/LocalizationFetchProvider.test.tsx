/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * `/auth/me/localization` answers `503` + `Retry-After` while a cold environment
 * kernel warms (objectstack#4159), so a transient failure is a normal part of a
 * cold start on a multi-tenant host. This provider used to make ONE attempt and
 * `.catch()` into silence, which meant a single 503 during warm-up degraded
 * currency and locale for the whole session — silently, permanently, long after
 * the kernel was ready.
 *
 * These pin the recovery AND the posture it must not lose: unlike the permission
 * layer, this one is cosmetic, so it keeps rendering children throughout and
 * never gates the app on the answer.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import {
  I18nProvider,
  LOCALE_SEED_STORAGE_KEY,
  LOCALE_STORAGE_KEY,
  useDisplayLocale,
  useLocalization,
  useObjectTranslation,
} from '@object-ui/i18n';
import { formatDate, formatDateTime, resolveDateMacros, setDisplayTimeZone } from '@object-ui/core';
import { notifyDataChanged } from '@object-ui/react';
// Test-only and off the `@object-ui/types` barrel; the vitest alias makes this
// the same module instance the provider's `sharedGetJson` uses.
import { resetInflightGetsForTesting } from '../../../packages/types/src/http-inflight';
import { clearSharedDiscoveryCache } from '../../../packages/data-objectstack/src/sharedDiscovery';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../packages/app-shell/src/runtime-config';
import { LocalizationFetchProvider } from './LocalizationFetchProvider';
import { __resetPreferredLocaleForTests, loadPreferredLocale, seedTenantLanguage } from './languageSeed';
// Not on the `@object-ui/auth` barrel; the vitest alias maps that barrel to
// `packages/auth/src`, so this deep path is the SAME module instance the
// provider's `getSessionOwnerChangeCount` reads.
import { SessionUserScope } from '../../../packages/auth/src/ActiveOrganizationStorage';

const ENDPOINT = '/api/v1/auth/me/localization';

/** The signed-in user, swapped per test; `null` = signed out (the default). */
let authUser: { id: string } | null = null;
/** The active organization, swapped per test; `null` = none known (the default). */
let authOrganization: { id: string } | null = null;
/** The session, and whether the membership has been read, swapped per test. */
let authSession: { activeOrganizationId?: string | null } | null = null;
let membershipResolved = false;
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: authUser,
    session: authSession,
    activeOrganization: authOrganization,
    isMembershipResolved: membershipResolved,
  }),
}));

const ok = (body: unknown) => ({
  ok: true,
  status: 200,
  headers: new Headers(),
  json: async () => body,
});
const fail = (status: number, headers: Record<string, string> = {}) => ({
  ok: false,
  status,
  headers: new Headers(headers),
  json: async () => ({}),
});

function renderProvider() {
  return render(
    <LocalizationFetchProvider endpoint={ENDPOINT}>
      <span data-testid="child">child</span>
    </LocalizationFetchProvider>,
  );
}

describe('LocalizationFetchProvider', () => {
  beforeEach(() => { vi.spyOn(globalThis, 'fetch' as never); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('recovers from a warming 503 instead of degrading for the session', async () => {
    (globalThis.fetch as never as ReturnType<typeof vi.fn>)
      // `Retry-After: 0` keeps the test timer-free while still exercising the
      // server-stated-delay path.
      .mockResolvedValueOnce(fail(503, { 'Retry-After': '0' }))
      .mockResolvedValueOnce(ok({ authenticated: true, currency: 'CNY', locale: 'zh-CN' }));

    renderProvider();

    await waitFor(() =>
      expect((globalThis.fetch as never as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(2),
    );
    // The point of the retry: the tenant default actually arrives.
    expect(screen.getByTestId('child')).toBeTruthy();
  });

  it('retries a thrown fetch (offline / DNS / aborted) too', async () => {
    (globalThis.fetch as never as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(ok({ authenticated: true, currency: 'EUR' }));

    renderProvider();

    // A thrown fetch carries no `Retry-After`, so this one waits out the real
    // exponential backoff (BASE_DELAY_MS) rather than a server-stated 0.
    await waitFor(
      () => expect((globalThis.fetch as never as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(2),
      { timeout: 4000 },
    );
  }, 10_000);

  it.each([401, 403, 404, 500])(
    'does NOT retry %i — a real answer about this caller will not change',
    async (status) => {
      (globalThis.fetch as never as ReturnType<typeof vi.fn>).mockResolvedValue(fail(status));

      renderProvider();

      // Give any (wrongly scheduled) retry a chance to fire before asserting.
      await new Promise((r) => setTimeout(r, 50));
      expect((globalThis.fetch as never as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1);
    },
  );

  it('never blocks: children render while the fetch is still failing', async () => {
    (globalThis.fetch as never as ReturnType<typeof vi.fn>).mockResolvedValue(
      fail(503, { 'Retry-After': '0' }),
    );

    renderProvider();

    // The posture that separates this provider from MePermissionsProvider — it
    // is cosmetic, so nothing waits on the answer, not even mid-retry.
    expect(screen.getByTestId('child')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByTestId('child')).toBeTruthy();
  });

  it('stops after the retry budget rather than hammering forever', async () => {
    (globalThis.fetch as never as ReturnType<typeof vi.fn>).mockResolvedValue(
      fail(503, { 'Retry-After': '0' }),
    );

    renderProvider();

    // 1 attempt + MAX_RETRIES(4); waitFor settles once the count stops moving.
    await waitFor(() =>
      expect((globalThis.fetch as never as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(5),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect((globalThis.fetch as never as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(5);
  });

  // The UI-language seed cache (objectui#4035). This provider is the
  // "revalidate" half of stale-while-revalidate: it already fetches the tenant
  // locale on every boot, so refreshing the cache here costs no extra request
  // and keeps a tenant reconfiguration reaching choice-less devices.
  describe('tenant language seed cache', () => {
    beforeEach(() => { window.localStorage.clear(); });

    it('refreshes the seed cache from a successful answer', async () => {
      (globalThis.fetch as never as ReturnType<typeof vi.fn>).mockResolvedValue(
        ok({ authenticated: true, currency: 'CNY', locale: 'zh-CN' }),
      );

      renderProvider();

      await waitFor(() =>
        expect(window.localStorage.getItem(LOCALE_SEED_STORAGE_KEY)).toBe('zh-CN'),
      );
      // A cache write only — this boot's language is already decided, and the
      // explicit-choice slot is never touched by a server value.
      expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
    });

    it('clears the seed when the tenant unsets its locale', async () => {
      window.localStorage.setItem(LOCALE_SEED_STORAGE_KEY, 'zh-CN');
      (globalThis.fetch as never as ReturnType<typeof vi.fn>).mockResolvedValue(
        ok({ authenticated: true, currency: 'USD', locale: null }),
      );

      renderProvider();

      // An old seed must never pin a device past a tenant reconfiguration.
      await waitFor(() =>
        expect(window.localStorage.getItem(LOCALE_SEED_STORAGE_KEY)).toBeNull(),
      );
    });

    it('keeps a good seed when the fetch never succeeds', async () => {
      window.localStorage.setItem(LOCALE_SEED_STORAGE_KEY, 'zh-CN');
      (globalThis.fetch as never as ReturnType<typeof vi.fn>).mockResolvedValue(
        fail(503, { 'Retry-After': '0' }),
      );

      renderProvider();

      // Revalidation that cannot complete leaves the stale value in place —
      // that is the whole point of stale-while-revalidate.
      await waitFor(() =>
        expect((globalThis.fetch as never as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(5),
      );
      expect(window.localStorage.getItem(LOCALE_SEED_STORAGE_KEY)).toBe('zh-CN');
    });

    // objectui#10193: the write sits outside the `cancelled` guard on purpose,
    // so an answer requested for the PREVIOUS owner could land after
    // `SessionUserScope.adopt` handed the browser to someone else, and seed
    // the new owner's next boot with the previous owner's language.
    it('drops an answer that lands after the browser changed owner', async () => {
      SessionUserScope._resetForTests();
      window.localStorage.setItem('auth-session-user-id', 'u_alice');
      let answer!: (value: unknown) => void;
      (globalThis.fetch as never as ReturnType<typeof vi.fn>).mockImplementation(
        () => new Promise((resolve) => { answer = resolve; }),
      );

      renderProvider();
      await waitFor(() => expect(answer).toBeTypeOf('function'));

      // The browser changes hands while Alice's request is in flight…
      expect(SessionUserScope.adopt('u_bob')).toBe(true);
      // …and then her answer arrives.
      answer(ok({ authenticated: true, currency: 'JPY', locale: 'ja' }));
      await new Promise((r) => setTimeout(r, 20));

      expect(window.localStorage.getItem(LOCALE_SEED_STORAGE_KEY)).toBeNull();
      // One request, answered — not a request that never came back.
      expect((globalThis.fetch as never as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1);
    });
  });

  // objectui#11693: the answer carries `timezone` beside `currency` and
  // `locale`, and this provider used to keep only those two. The probe renders
  // a datetime through the central face the way a cell does — locale threaded,
  // zone not — so the served zone has to arrive through the provider alone.
  // The suite runs in UTC (objectui#8366), so UTC is the viewer's zone here.
  describe('the served time zone', () => {
    /** 03:00 on Sep 2nd in UTC, 11:00 on Sep 2nd in Shanghai. */
    const INSTANT = '2026-09-02T03:00:00.000Z';

    function ZoneProbe() {
      const { timezone } = useLocalization();
      return <span data-testid="zone">{`${timezone ?? '∅'}|${formatDateTime(INSTANT, { locale: 'en-US' })}`}</span>;
    }

    function renderZoneProbe() {
      return render(
        <LocalizationFetchProvider endpoint={ENDPOINT}>
          <ZoneProbe />
        </LocalizationFetchProvider>,
      );
    }

    afterEach(() => { setDisplayTimeZone(undefined); });

    it('renders a datetime in the zone the server answers', async () => {
      (globalThis.fetch as never as ReturnType<typeof vi.fn>).mockResolvedValue(
        ok({ authenticated: true, currency: null, locale: 'en-US', timezone: 'Asia/Shanghai' }),
      );

      renderZoneProbe();

      // Before the answer the viewer's zone renders, as it always did.
      expect(screen.getByTestId('zone')).toHaveTextContent('∅|Sep 2, 2026, 03:00 AM');
      await waitFor(() =>
        expect(screen.getByTestId('zone')).toHaveTextContent('Asia/Shanghai|Sep 2, 2026, 11:00 AM'),
      );
    });

    it('an answer with no zone leaves the viewer\'s zone in place', async () => {
      (globalThis.fetch as never as ReturnType<typeof vi.fn>).mockResolvedValue(
        ok({ authenticated: true, currency: 'CNY', locale: 'en-US', timezone: null }),
      );

      renderZoneProbe();

      await waitFor(() =>
        expect((globalThis.fetch as never as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1),
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.getByTestId('zone')).toHaveTextContent('∅|Sep 2, 2026, 03:00 AM');
    });

    // objectstack#47387: beside the viewer's own `locale`, never in its place.
    it.each([
      ['the organization language the server answers', { organizationLocale: 'zh-CN' }, 'en-US|zh-CN'],
      ['none when the server names none', { organizationLocale: null }, 'en-US|∅'],
      ['none from a server older than the key', {}, 'en-US|∅'],
    ])('hands on %s', async (_label, answer, expected) => {
      (globalThis.fetch as never as ReturnType<typeof vi.fn>).mockResolvedValue(
        ok({ authenticated: true, currency: null, locale: 'en-US', timezone: 'UTC', ...answer }),
      );
      function LocaleProbe() {
        const { locale, organizationLocale } = useLocalization();
        return <span data-testid="org-locale">{`${locale ?? '∅'}|${organizationLocale ?? '∅'}`}</span>;
      }
      render(<LocalizationFetchProvider endpoint={ENDPOINT}><LocaleProbe /></LocalizationFetchProvider>);
      await waitFor(() => expect(screen.getByTestId('org-locale')).toHaveTextContent(expected));
    });

    describe('is the active organization’s (objectstack#43356)', () => {
      afterEach(() => {
        authOrganization = null;
        authSession = null;
        membershipResolved = false;
      });

      const fetchMock = () => globalThis.fetch as never as ReturnType<typeof vi.fn>;
      const page = () => (
        <LocalizationFetchProvider endpoint={ENDPOINT}>
          <ZoneProbe />
        </LocalizationFetchProvider>
      );
      /** The first read answers UTC, every later one Shanghai. */
      async function open() {
        fetchMock()
          .mockResolvedValueOnce(ok({ authenticated: true, currency: null, locale: 'en-US', timezone: 'UTC' }))
          .mockResolvedValue(ok({ authenticated: true, currency: null, locale: 'en-US', timezone: 'Asia/Shanghai' }));
        const view = render(page());
        await waitFor(() => expect(screen.getByTestId('zone')).toHaveTextContent('UTC|Sep 2, 2026, 03:00 AM'));
        return async (organizationId: string, reads: number) => {
          authOrganization = { id: organizationId };
          view.rerender(page());
          await new Promise((r) => setTimeout(r, 20));
          expect(fetchMock()).toHaveBeenCalledTimes(reads);
        };
      }

      it('is read once for the organization the session names, and again when another becomes active', async () => {
        authSession = { activeOrganizationId: 'org_a' };
        const activate = await open();
        await activate('org_a', 1);
        await activate('org_b', 2);
        await waitFor(() => expect(screen.getByTestId('zone')).toHaveTextContent('Asia/Shanghai|Sep 2, 2026, 11:00 AM'));
      });

      it.each([
        { why: 'the session names none', session: { activeOrganizationId: null }, resolved: false },
        { why: 'the session is a sign-in response and the membership holds none', session: {}, resolved: true },
      ])('is read again for the first organization a page makes active: $why', async ({ session, resolved }) => {
        authSession = session;
        membershipResolved = resolved;
        const activate = await open();
        await activate('org_a', 2);
        await waitFor(() => expect(screen.getByTestId('zone')).toHaveTextContent('Asia/Shanghai|Sep 2, 2026, 11:00 AM'));
      });

      it('is read once after a sign-in whose membership lands later', async () => {
        authSession = {};
        const activate = await open();
        await activate('org_a', 1);
      });
    });
  });

  // objectstack#27498 — the language switch writes `sys_user.locale` AFTER it
  // remounts this provider, so the remount's read can answer the old language.
  // objectstack#42495: the cloud control plane declares `viewerTimeZone` in its
  // runtime config, and each viewer reads instants in their browser's zone. The
  // config goes through the real `initRuntimeConfig`, as at boot.
  describe('the zone a host that declares `viewerTimeZone` shows', () => {
    /** 08:29 on Dec 21st in Shanghai. */
    const SIGN_UP = '2026-12-21T00:29:00.000Z';
    /** Still Dec 20th in UTC, already Dec 21st in Shanghai. */
    const LATE = '2026-12-20T18:00:00.000Z';
    const fetchMock = () => globalThis.fetch as never as ReturnType<typeof vi.fn>;

    function ZoneProbe() {
      const { currency, timezone, organizationTimezone } = useLocalization();
      return (
        <span data-testid="zone">
          {`${currency ?? '∅'}|${timezone ?? '∅'}|${formatDateTime(SIGN_UP, { locale: 'en-US' })}`}
          {`|org ${organizationTimezone ?? '∅'}|today ${resolveDateMacros('{today}', new Date(LATE))}`}
        </span>
      );
    }

    async function boot(runtimeConfig: Record<string, unknown>, browserZone: string | undefined) {
      const real = Intl.DateTimeFormat.prototype.resolvedOptions;
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
        return { ...real.call(this), timeZone: browserZone as string };
      });
      fetchMock().mockResolvedValueOnce(ok(runtimeConfig));
      await initRuntimeConfig();
      fetchMock().mockResolvedValue(ok({ authenticated: true, currency: 'CNY', locale: 'en-US', timezone: 'UTC' }));
      render(
        <LocalizationFetchProvider endpoint={ENDPOINT}>
          <ZoneProbe />
        </LocalizationFetchProvider>,
      );
    }

    afterEach(() => {
      resetRuntimeConfigForTesting();
      setDisplayTimeZone(undefined);
    });

    it('declared: a sign-up at 08:29 in Shanghai reads 08:29 there, before and after the served UTC arrives', async () => {
      await boot({ viewerTimeZone: true }, 'Asia/Shanghai');

      expect(screen.getByTestId('zone')).toHaveTextContent('∅|Asia/Shanghai|Dec 21, 2026, 08:29 AM|org ∅|today 2026-12-21');
      // The served currency lands. The served zone is kept as the organization's,
      // never shown, and until it lands the viewer's zone does not stand in for it.
      await waitFor(() =>
        expect(screen.getByTestId('zone')).toHaveTextContent('CNY|Asia/Shanghai|Dec 21, 2026, 08:29 AM|org UTC|today 2026-12-21'),
      );
    });

    it('declared: a viewer in another zone reads the same instant in theirs', async () => {
      await boot({ viewerTimeZone: true }, 'America/New_York');

      await waitFor(() =>
        expect(screen.getByTestId('zone')).toHaveTextContent('CNY|America/New_York|Dec 20, 2026, 07:29 PM'),
      );
    });

    it('declared, but the browser reports no zone: the served zone is still not taken', async () => {
      await boot({ viewerTimeZone: true }, undefined);

      await waitFor(() => expect(screen.getByTestId('zone')).toHaveTextContent('CNY|∅|'));
    });

    it('not declared (a workspace or environment console): the served zone renders, whatever the browser says', async () => {
      await boot({ singleEnvironment: true }, 'Asia/Shanghai');

      await waitFor(() =>
        expect(screen.getByTestId('zone')).toHaveTextContent('CNY|UTC|Dec 21, 2026, 12:29 AM|org UTC|today 2026-12-20'),
      );
    });
  });

  describe('re-reads after a write to the signed-in user\'s own row', () => {
    const fetchMock = () => globalThis.fetch as never as ReturnType<typeof vi.fn>;

    /** The date face a grid cell paints, with the locale `useDisplayLocale` hands it. */
    function DisplayProbe() {
      const locale = useDisplayLocale();
      return (
        <span data-testid="display">
          {`${locale}|${formatDate('2026-10-11', undefined, { locale, alwaysShowYear: true })}`}
        </span>
      );
    }

    function renderDisplayProbe() {
      return render(
        <LocalizationFetchProvider endpoint={ENDPOINT}>
          <DisplayProbe />
        </LocalizationFetchProvider>,
      );
    }

    const write = (recordId: string) =>
      act(() => { notifyDataChanged({ objectName: 'sys_user', recordId }); });

    // A request a failing case left pending would otherwise be joined by the
    // next case's boot read through the shared in-flight registry.
    afterEach(() => { authUser = null; resetInflightGetsForTesting(); });

    it('a read that lost the race with the language write is replaced after the write', async () => {
      authUser = { id: 'u1' };
      fetchMock()
        .mockResolvedValueOnce(ok({ authenticated: true, currency: null, locale: 'en-US', timezone: 'UTC' }))
        .mockResolvedValueOnce(ok({ authenticated: true, currency: null, locale: 'zh-CN', timezone: 'UTC' }));

      renderDisplayProbe();
      await waitFor(() => expect(screen.getByTestId('display')).toHaveTextContent('en-US|Oct 11, 2026'));

      write('u1');

      await waitFor(() => expect(screen.getByTestId('display')).toHaveTextContent('zh-CN|2026年10月11日'));
      expect(fetchMock()).toHaveBeenCalledTimes(2);
    });

    it('a boot read answered by the seed\'s hand-off still reads again after a write (objectstack#35455)', async () => {
      authUser = { id: 'u1' };
      window.localStorage.clear();
      __resetPreferredLocaleForTests();
      clearSharedDiscoveryCache();
      fetchMock().mockImplementation(async (url: string) =>
        String(url).endsWith('/api/v1/discovery')
          ? fail(404)
          : ok({ authenticated: true, currency: null, locale: 'en-US', timezone: 'UTC' }));
      // The seed's request settles before the mount, and the boot read takes it.
      await seedTenantLanguage('', 1_000);
      const localizationCalls = () =>
        fetchMock().mock.calls.filter(([url]) => !String(url).endsWith('/api/v1/discovery')).length;
      expect(localizationCalls()).toBe(1);

      renderDisplayProbe();
      await waitFor(() => expect(screen.getByTestId('display')).toHaveTextContent('en-US|Oct 11, 2026'));
      expect(localizationCalls()).toBe(1);

      fetchMock().mockImplementation(async (url: string) =>
        String(url).endsWith('/api/v1/discovery')
          ? fail(404)
          : ok({ authenticated: true, currency: null, locale: 'zh-CN', timezone: 'UTC' }));
      write('u1');

      await waitFor(() => expect(screen.getByTestId('display')).toHaveTextContent('zh-CN|2026年10月11日'));
      expect(localizationCalls()).toBe(2);
      window.localStorage.clear();
      __resetPreferredLocaleForTests();
      clearSharedDiscoveryCache();
    });

    it('the re-read does not join a request still in flight from before the write', async () => {
      authUser = { id: 'u1' };
      let answerStale: (v: unknown) => void = () => {};
      fetchMock()
        .mockImplementationOnce(() => new Promise((resolve) => { answerStale = resolve; }))
        .mockResolvedValueOnce(ok({ authenticated: true, currency: null, locale: 'zh-CN', timezone: 'UTC' }));

      renderDisplayProbe();
      await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(1));

      write('u1');

      // A second request went out of its own, and its answer is the one that lands.
      await waitFor(() => expect(screen.getByTestId('display')).toHaveTextContent('zh-CN|2026年10月11日'));
      expect(fetchMock()).toHaveBeenCalledTimes(2);
      // The request that left before the write settles late and is dropped.
      await act(async () => {
        answerStale(ok({ authenticated: true, currency: null, locale: 'en-US', timezone: 'UTC' }));
      });
      expect(screen.getByTestId('display')).toHaveTextContent('zh-CN|2026年10月11日');
    });

    it('a write to another user\'s row reads nothing again', async () => {
      authUser = { id: 'u1' };
      fetchMock().mockResolvedValue(ok({ authenticated: true, currency: null, locale: 'en-US', timezone: 'UTC' }));

      renderDisplayProbe();
      await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(1));

      write('u2');
      await new Promise((r) => setTimeout(r, 20));
      expect(fetchMock()).toHaveBeenCalledTimes(1);
    });

    it('signed out, a sys_user write reads nothing again', async () => {
      fetchMock().mockResolvedValue(ok({ authenticated: false }));

      renderDisplayProbe();
      await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(1));

      write('u1');
      await new Promise((r) => setTimeout(r, 20));
      expect(fetchMock()).toHaveBeenCalledTimes(1);
    });
  });

  describe('states the device\'s chosen language (objectstack#27625)', () => {
    const fetchMock = () => globalThis.fetch as never as ReturnType<typeof vi.fn>;
    /** The `Accept-Language` the Nth request stated; `null` = none, the browser's own goes out. */
    const statedOn = (n: number) =>
      (fetchMock().mock.calls[n]?.[1]?.headers as Record<string, string> | undefined)?.['Accept-Language'] ?? null;

    let switchTo: (code: string) => Promise<void> = async () => {};

    /** The date face a grid cell paints, plus a handle on the language switch. */
    function DisplayProbe() {
      const { changeLanguage } = useObjectTranslation();
      switchTo = changeLanguage;
      const locale = useDisplayLocale();
      return (
        <span data-testid="display">
          {`${locale}|${formatDate('2026-10-11', undefined, { locale, alwaysShowYear: true })}`}
        </span>
      );
    }

    function renderUnderLanguage(language: string) {
      return render(
        <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
          <LocalizationFetchProvider endpoint={ENDPOINT}>
            <DisplayProbe />
          </LocalizationFetchProvider>
        </I18nProvider>,
      );
    }

    beforeEach(() => { window.localStorage.clear(); authUser = { id: 'u1' }; });
    afterEach(() => {
      authUser = null;
      window.localStorage.clear();
      resetInflightGetsForTesting();
      __resetPreferredLocaleForTests();
      vi.restoreAllMocks();
      clearSharedDiscoveryCache();
    });

    /**
     * Discovery serving `locale`, and a server answering the `Accept-Language`
     * rung with what it was told — or, told nothing, with `deploymentDefault`
     * (the organization's language, else the app's declared default).
     */
    function serveDiscovery(locale: { default: string; supported: string[] }, deploymentDefault = 'en-US') {
      fetchMock().mockImplementation(async (url: string, init: RequestInit) =>
        String(url).endsWith('/api/v1/discovery')
          ? ok({ success: true, data: { locale: { ...locale, timezone: 'UTC' } } })
          : ok({
              authenticated: true,
              currency: null,
              locale: (init.headers as Record<string, string>)['Accept-Language'] ?? deploymentDefault,
              timezone: 'UTC',
            }),
      );
    }

    it('with no choice on this device, the read states a browser language the app ships (objectstack#33985)', async () => {
      serveDiscovery({ default: 'en', supported: ['en', 'zh-CN'] });
      vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('zh-CN');
      // The boot starts this read before the app mounts (`seedTenantLanguage`).
      void loadPreferredLocale('');

      renderUnderLanguage('zh-CN');

      await waitFor(() => expect(screen.getByTestId('display')).toHaveTextContent('zh-CN|2026年10月11日'));
      expect(statedOn(1)).toBe('zh-CN');
      expect(fetchMock()).toHaveBeenCalledTimes(2);
      // The seed the next boot reads is the browser's supported language.
      expect(window.localStorage.getItem(LOCALE_SEED_STORAGE_KEY)).toBe('zh-CN');
    });

    it('with no choice on this device, a browser language the app does not ship states nothing, and the server decides (objectstack#34392)', async () => {
      // The organization's language is zh-CN; the app's declared default is en.
      serveDiscovery({ default: 'en', supported: ['en', 'zh-CN'] }, 'zh-CN');
      vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('fr');
      void loadPreferredLocale('');

      renderUnderLanguage('zh-CN');

      await waitFor(() => expect(screen.getByTestId('display')).toHaveTextContent('zh-CN|2026年10月11日'));
      // Stating the app's `en` would have answered the request rung and hidden the organization's language.
      expect(statedOn(1)).toBeNull();
      expect(fetchMock()).toHaveBeenCalledTimes(2);
      expect(window.localStorage.getItem(LOCALE_SEED_STORAGE_KEY)).toBe('zh-CN');
    });

    it('a language picked before sign-in is the one the read states, and the dates follow it', async () => {
      // The sign-in page's pick: the explicit-choice slot, no `sys_user.locale`.
      window.localStorage.setItem(LOCALE_STORAGE_KEY, 'zh');
      // The server answers the `Accept-Language` rung with what it was told.
      fetchMock().mockImplementation(async (_url: string, init: RequestInit) =>
        ok({
          authenticated: true,
          currency: null,
          locale: (init.headers as Record<string, string>)['Accept-Language'] ?? 'en-US',
          timezone: 'UTC',
        }),
      );

      renderUnderLanguage('zh');

      await waitFor(() => expect(screen.getByTestId('display')).toHaveTextContent('zh|2026年10月11日'));
      expect(statedOn(0)).toBe('zh');
      expect(fetchMock()).toHaveBeenCalledTimes(1);
    });

    it('with no choice on this device, the read states nothing and the browser\'s header goes out', async () => {
      fetchMock().mockResolvedValue(ok({ authenticated: true, currency: null, locale: 'en-US', timezone: 'UTC' }));

      renderUnderLanguage('en');

      await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(1));
      expect(statedOn(0)).toBeNull();
    });

    it('a change of the chosen language reads again, stating the new one', async () => {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
      fetchMock()
        .mockResolvedValueOnce(ok({ authenticated: true, currency: null, locale: 'en', timezone: 'UTC' }))
        .mockResolvedValueOnce(ok({ authenticated: true, currency: null, locale: 'zh', timezone: 'UTC' }));

      renderUnderLanguage('en');
      await waitFor(() => expect(screen.getByTestId('display')).toHaveTextContent('en|Oct 11, 2026'));

      await act(async () => { await switchTo('zh'); });

      await waitFor(() => expect(screen.getByTestId('display')).toHaveTextContent('zh|2026年10月11日'));
      expect(fetchMock()).toHaveBeenCalledTimes(2);
      expect(statedOn(0)).toBe('en');
      expect(statedOn(1)).toBe('zh');
    });

    it('a stored sys_user.locale still wins over the stated language', async () => {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, 'zh');
      // The column's rung answers first, whatever the header says.
      fetchMock().mockResolvedValue(ok({ authenticated: true, currency: null, locale: 'de-DE', timezone: 'UTC' }));

      renderUnderLanguage('zh');

      await waitFor(() => expect(screen.getByTestId('display').textContent).toMatch(/^de-DE\|/));
      expect(screen.getByTestId('display').textContent).not.toContain('年');
      expect(statedOn(0)).toBe('zh');
    });
  });
});
