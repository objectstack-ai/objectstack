/**
 * LocalizationFetchProvider — loads the caller's resolved regional defaults
 * (currency / locale / timezone) from `GET /api/v1/auth/me/localization`
 * (ADR-0053) and feeds the pure `LocalizationProvider` so every field /
 * measure renderer can resolve a currency code down to the org default, and
 * every date face renders an instant in the served zone (objectui#11693).
 *
 * Cosmetic, NOT fail-closed: while loading or on error it renders children with
 * an empty value (no tenant default → renderers show a plain number), so a slow
 * or missing endpoint never blocks the app.
 *
 * That posture is why it retries QUIETLY. On a multi-tenant host this endpoint
 * is served by the environment kernel that owns the session, and a cold one
 * answers `503` + `Retry-After` while it warms (objectstack#4159) — so a
 * transient failure is a normal part of a cold start, not an exception. A single
 * attempt meant one 503 during warm-up degraded currency and locale for the
 * WHOLE session, silently and permanently, long after the kernel was ready.
 *
 * It also refreshes the UI-language seed cache from the same answer
 * (objectui#4035) — see the write inside the success branch. That is a cache
 * write only: it never changes this boot's language, and it leaves the fetch's
 * cosmetic / never-fail-closed / retried-in-the-background contract untouched.
 *
 * It shares the "is this transient / how long to wait" primitives with
 * `MePermissionsProvider` but not its policy: that one is fail-closed and holds
 * its loading state across the waits, this one keeps rendering throughout and
 * simply fills the value in if and when an attempt succeeds.
 *
 * ## One request per cold load (objectstack#35455)
 *
 * On a device's first visit `seedTenantLanguage()` asks this endpoint before
 * React mounts, and its request usually settles inside the seed's race —
 * before this provider mounts, so the in-flight sharing above no longer
 * covers it. The boot read's first attempt therefore takes that settled answer
 * (`takeSettledSeedAnswer`), once, when it answered this very request for the
 * browser's current owner; otherwise it asks as before.
 *
 * ## Read again after the signed-in user's own row changes (objectstack#27498)
 *
 * The answer's `locale` is the caller's language: their own `sys_user.locale`
 * when set, else the request's `Accept-Language`, else the deployment default.
 * `useDisplayLocale` ranks it above the active UI language, so every date and
 * number renderer formats with whatever this provider last read. The language
 * switch changes the UI language first and writes the column second
 * (`useLanguageSelection`), and the switch reads again because the stated
 * language is part of the request (below; this provider sits above the console
 * shell's `key={language}` since objectstack#41268, so the switch no longer
 * remounts it). That read can reach the server
 * before the column write commits; it then answers the OLD language (on a user
 * with no column yet, the browser's `Accept-Language`), and nothing read again,
 * so under 中文 the grid's date cells said `Oct 11` until a full page load.
 *
 * So the read re-runs on every mutation of the signed-in user's `sys_user` row
 * that reaches the data-invalidation bus, which every adapter write does
 * (`useMutationInvalidationBridge`): the language switch's own write, and the
 * profile page's. That re-read starts after the write has settled, and it does
 * not join a request still in flight from before it (the shared in-flight
 * registry would hand back the stale answer), so it is the one that lands.
 *
 * ## Read again when another organization becomes active (objectstack#43356)
 *
 * The answer is the active organization's. An organization's management pages
 * make the one they show active with no page load, so its currency and zone are
 * read again then. That includes the first one of a session that held none: its
 * read was answered for no organization. An organization the session already
 * named is the one the read answered for, and asks nothing more.
 *
 * ## State the device's chosen language (objectstack#27625)
 *
 * Every other console API call carries the active UI language as its
 * `Accept-Language` (`createAuthenticatedFetch` stamps `<html lang>`), but this
 * read goes through `sharedGetJson`'s bare `fetch`, so it carried the BROWSER's
 * header instead. A user with no `sys_user.locale` who picked 中文 on the
 * sign-in page therefore got the `Accept-Language` rung answered in the
 * browser's language, and every date cell said `Nov 18` under Chinese headers,
 * on every load.
 *
 * So when the device holds an explicit language choice, this read states that
 * language. The server's rungs are unchanged: a stored `sys_user.locale` still
 * answers first, and the header only decides the rung below it. Without a
 * choice, see the next section: that is exactly the boot on which
 * `seedTenantLanguage()` asks this endpoint too, and the two share one request
 * only while their headers match (objectui#5544). The stated language is part
 * of the request, so a change of it reads again, and the new read cannot join
 * one still in flight under the old language: the in-flight key includes the
 * headers.
 *
 * ## With no choice, state a supported browser language (objectstack#33985, objectstack#34392)
 *
 * With no explicit choice on the device, this read states the browser's
 * language when the app lists it in discovery `locale.supported` — the rung
 * the maintainer's ruling (letter B, record 6915665005) puts right below the
 * user's own `sys_user.locale`. It is the same value `seedTenantLanguage()`
 * states (`loadPreferredLocale`), so the two still share one request on a
 * first visit.
 *
 * Otherwise it states nothing: the app does not list the browser's language,
 * or discovery failed or was never asked (outside the console's boot). The
 * browser's own header goes out, and the server answers it only when the app
 * lists that language; else the organization's `localization.locale`, then
 * the app's declared default, decide — the rungs the same ruling puts below
 * the browser's language, which only the server can read.
 *
 * ## The stored Bearer rides it (objectstack#37225)
 *
 * Under a session held by its bearer token alone, a cookie-only read was
 * answered `{ authenticated: false }`: no currency, locale or zone of the
 * user's. The read's init is `meLocalizationInit` (`languageSeed.ts`), which
 * states the stored Bearer exactly as the seed and `index.html`'s parse-time
 * request do, so the three still share one request; why the Bearer goes in the
 * init rather than through `createAuthenticatedFetch` is written there.
 *
 * ## The control plane shows each viewer their own zone (objectstack#42495)
 *
 * A host that declares `viewerTimeZone` in its runtime config (the cloud
 * control plane) gets the browser's zone in place of the served `timezone`,
 * from the first render on. The zone is handed on by NAME, not left out: a
 * reader that counts days (`calendarZone`) takes an absent zone as UTC. Only a
 * browser that reports no zone leaves it out, and then the date faces render
 * in the runtime's own zone. Currency and locale are the served ones either
 * way, and every other host keeps the served zone.
 *
 * The served zone still travels beside it as `organizationTimezone`, for the
 * readers that mirror the server instead of drawing a time: the zone a create
 * form pre-fills (ADR-0157 D7) and the day an exchange-rate preview uses.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  LocalizationProvider,
  cacheLanguageSeed,
  readStoredLanguage,
  useObjectTranslation,
  type LocalizationValue,
} from '@object-ui/i18n';
import { getSessionOwnerChangeCount, useAuth } from '@object-ui/auth';
import { meLocalizationInit, startedPreferredLocale, takeEarlySeedRequest, takeSettledSeedAnswer } from './languageSeed';
import { isViewerTimeZoneDeclared } from '@object-ui/app-shell';
import { readBrowserTimeZone } from '@object-ui/core';
import { useDataInvalidation } from '@object-ui/react';
import {
  HttpFetchError,
  backoffMs,
  isTransientFailure,
  sharedGetJson,
  sleep,
} from '@object-ui/types';

interface MeLocalizationResponse {
  authenticated?: boolean;
  currency?: string | null;
  locale?: string | null;
  timezone?: string | null;
  /** The organization's own language; absent from a server older than the key (objectstack#47387). */
  organizationLocale?: string | null;
}

/**
 * Attempts for a transient failure, and the base for the exponential backoff.
 * Deliberately more patient than the permission layer's: nothing is waiting on
 * this, so it can afford to still be trying when a slow environment finishes
 * warming, and a user who never sees a currency symbol is better served by a
 * late answer than by no answer.
 */
const MAX_RETRIES = 4;
const BASE_DELAY_MS = 1_000;

export function LocalizationFetchProvider({
  endpoint,
  children,
}: {
  endpoint: string;
  children: React.ReactNode;
}) {
  const [value, setValue] = useState<LocalizationValue>({});
  const { user, session, activeOrganization, isMembershipResolved } = useAuth();
  const userId = user?.id ? String(user.id) : undefined;
  // Counts the changes away from the organization the first read answers for:
  // the active one, else the one the session names (`null` = it holds none). A
  // sign-in response names neither; once the membership has been read, no active
  // one means none, and before that the first one known is the server's own.
  const organizationId = activeOrganization?.id;
  const [organization, setOrganization] = useState<{ id: string | null | undefined; changes: number }>(() => ({
    id: organizationId ?? (session?.activeOrganizationId === undefined && isMembershipResolved
      ? null
      : session?.activeOrganizationId),
    changes: 0,
  }));
  if (organizationId && organizationId !== organization.id) {
    setOrganization({ id: organizationId, changes: organization.changes + (organization.id === undefined ? 0 : 1) });
  }
  const organizationChanges = organization.changes;
  // Bumps on every write to the signed-in user's own row (objectstack#27498).
  const userRowWrites = useDataInvalidation(userId ? 'sys_user' : undefined, userId);
  // The device's chosen UI language, stated as this read's `Accept-Language`
  // (objectstack#27625); none chosen, a supported browser language is stated
  // inside the effect (objectstack#33985), else nothing (objectstack#34392).
  const { language } = useObjectTranslation();
  const statedLanguage = readStoredLanguage() ? language : undefined;

  useEffect(() => {
    let cancelled = false;
    // A re-read must not join a request that left before the change it answers
    // to: `sharedGetJson` opts a request with a signal out of sharing. The
    // boot read keeps sharing with `seedTenantLanguage()` (objectui#5544).
    const reread = userRowWrites > 0 || organizationChanges > 0 ? new AbortController() : undefined;

    // Read when the effect runs, not at render: `seedTenantLanguage()` starts it
    // before the app mounts, and nothing in it is React state.
    const preferredRead = statedLanguage ? null : startedPreferredLocale();

    void (async () => {
      // No explicit choice ⇒ a supported browser language decides the rung
      // below the user's own locale; otherwise the browser's own header goes
      // out and the server's deployment default decides (objectstack#34392).
      const preference = statedLanguage ?? (preferredRead ? await preferredRead : undefined);
      if (cancelled) return;
      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        // Whose answer this attempt will be (objectui#10193). The request
        // carries whatever session this browser holds right now; if
        // `SessionUserScope.adopt` hands the browser to a different user while
        // it is in flight, the answer describes the PREVIOUS owner and must
        // not be written into the slot the new owner's boot will read.
        const ownerAtRequest = getSessionOwnerChangeCount();
        try {
          // Shared in flight with `seedTenantLanguage()` (objectui#5544): on a
          // device's first visit that seed asks this same endpoint, and its
          // request is still running when this one starts. `sharedGetJson`
          // rejects with the same `HttpFetchError` a non-2xx produced here
          // before — including `Retry-After` — so the retry policy below is
          // untouched, and a shared 503 reaches BOTH callers rather than
          // resolving one of them empty.
          // The seed's own init (the stored Bearer included), plus this read's
          // signal, which is no part of the in-flight key.
          const init: RequestInit = { ...meLocalizationInit(preference), signal: reread?.signal };
          // The boot read's first attempt takes the seed's answer to this very
          // request when it settled earlier in this page load
          // (objectstack#35455); a re-read never does.
          const handed = !reread && attempt === 0
            ? (takeSettledSeedAnswer(endpoint, init) as MeLocalizationResponse | null)
            : null;
          // Else, on a boot with no seed to wait for, `index.html` asked this
          // very request at parse time (objectstack#41808): taken once, and a
          // request that failed outright is asked again at once.
          const early = !reread && attempt === 0 && handed === null ? takeEarlySeedRequest(endpoint, init) : null;
          const transport = early
            ? (input: RequestInfo | URL, sent?: RequestInit) => early.catch(() => fetch(input, sent))
            : undefined;
          const json = handed !== null
            ? handed
            : await sharedGetJson<MeLocalizationResponse>(endpoint, init, transport);
          // Refresh the UI-language seed cache (objectui#4035) — the
          // "revalidate" half of stale-while-revalidate. This boot has already
          // committed to a language; what this write buys is the NEXT one, so a
          // change to the caller's resolved locale (their own
          // `sys_user.locale`, else `Accept-Language`, else the deployment
          // default) reaches this device without either an extra request or an
          // old seed pinning it there.
          //
          // Outside the `cancelled` guard on purpose: the answer is about the
          // signed-in caller, not about this component instance, so it is
          // worth keeping even if we unmounted while it was in flight — but
          // only while that caller still owns this browser. A change of owner
          // since the request left (objectui#10193) means the answer is the
          // previous owner's language; the slot stays as the purge left it and
          // the new owner's own answer fills it. An unauthenticated reply is
          // not authoritative and must not clear a good seed.
          if (json.authenticated !== false && getSessionOwnerChangeCount() === ownerAtRequest) {
            cacheLanguageSeed(json.locale);
          }
          if (cancelled) return;
          // Every key of the answer. `timezone` used to be dropped here
          // (objectui#11693), so no face could render in the zone the server
          // resolved; `LocalizationProvider` hands it to the date faces.
          setValue({
            currency: json.currency ?? undefined,
            locale: json.locale ?? undefined,
            timezone: json.timezone ?? undefined,
            organizationLocale: json.organizationLocale ?? undefined,
          });
          return;
        } catch (err) {
          // Superseded by a later read (or unmounted): its abort is no failure.
          if (cancelled) return;
          // A real answer about this caller (401/403/404/500) will not change on
          // a retry, and neither will the last attempt — either way, stop and
          // leave the empty value. Cosmetic: renderers show plain numbers.
          if (!isTransientFailure(err) || attempt === MAX_RETRIES) return;

          const stated = err instanceof HttpFetchError ? err.retryAfterMs : undefined;
          await sleep(backoffMs(attempt, BASE_DELAY_MS, stated));
          if (cancelled) return;
        }
      }
    })();

    return () => {
      cancelled = true;
      reread?.abort();
    };
  }, [endpoint, userRowWrites, organizationChanges, statedLanguage]);

  // Read at render: the console awaits the runtime config before it mounts.
  const viewerTimeZone = isViewerTimeZoneDeclared();
  const shown = useMemo<LocalizationValue>(
    () => (viewerTimeZone ? { ...value, timezone: readBrowserTimeZone(), organizationTimezone: value.timezone } : value),
    [value, viewerTimeZone],
  );

  return <LocalizationProvider value={shown}>{children}</LocalizationProvider>;
}
