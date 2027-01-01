/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * LocalizationContext — the tenant's resolved REGIONAL defaults (currency,
 * locale, time zone) for the current request, surfaced to every renderer.
 *
 * This is the client half of ADR-0053: the framework resolves a workspace
 * `localization.currency` / `locale` / `timezone` onto each request's
 * ExecutionContext and exposes them at `GET /api/v1/auth/me/localization`. A
 * fetching wrapper (in app-shell) loads them once and feeds this PURE context,
 * so low-level field / measure renderers can resolve a currency code down to
 * the org default — instead of hard-coding `$`/`¥`/`USD` or degrading to a
 * bare number — without any of them depending on app-shell or making their own
 * fetch.
 *
 * Undefined values mean "no tenant default known" → consumers render a plain
 * number (the existing safe behavior), and instants render in the viewer's
 * own zone.
 */

import * as React from 'react';
import { getDisplayTimeZone, setDisplayTimeZone, subscribeDisplayTimeZone } from '@object-ui/core';

export interface LocalizationValue {
  /** Tenant default currency (ISO 4217), or undefined when unconfigured. */
  currency?: string;
  /** Tenant/display locale (BCP-47) for Intl formatting, or undefined. */
  locale?: string;
  /**
   * The zone instants render in (an IANA name), or undefined for the viewer's
   * own (objectui#11693). The provider hands it to the central date faces in
   * `@object-ui/core`; read back from {@link useLocalization}, it is the zone
   * those faces render in, so a name the runtime does not know reads back
   * `undefined`.
   */
  timezone?: string;
  /**
   * The organization's zone as the server resolves it: the zone for a value
   * that must match what the server stores or computes (a pre-filled time-zone
   * field, the day an exchange rate is taken on), never for drawing a time.
   *
   * It is the same zone as {@link timezone} unless the host shows each viewer
   * their own (`viewerTimeZone`, objectstack#42495); that host states the key,
   * `undefined` while the served zone is not known yet. A provider value
   * without the key reads back {@link timezone}.
   */
  organizationTimezone?: string;
  /**
   * The organization's language (BCP-47) as the server resolves it: the one set
   * in Setup → Localization, else the app's declared default. It is the language
   * for a value the organization stores (a pre-filled language field), never for
   * drawing text or formatting a number: that is {@link locale}, the VIEWER's
   * language, and the two differ whenever a member picked their own.
   *
   * Undefined when the server names none, which includes a server older than
   * this key. {@link locale} does not stand in for it.
   */
  organizationLocale?: string;
}

const LocalizationCtx = React.createContext<LocalizationValue>({});

/**
 * Pure provider — the fetching/loading concern lives in the app shell.
 *
 * It is also the ONE place the display zone enters the date faces
 * (objectui#11693): `value.timezone` is handed to `setDisplayTimeZone` in
 * `@object-ui/core`, which every date and datetime face reads, so no renderer
 * threads a zone of its own. The hand-off runs in a layout effect, and the
 * zone the context carries is read back from core through
 * `useSyncExternalStore`, so the context changes only AFTER the faces have the
 * new zone: every consumer then re-renders in it, before the browser paints.
 *
 * The display zone is one per page, as the date faces are: a second provider
 * with a different zone would race this one for it, and unmounting clears it.
 */
export function LocalizationProvider({
  value,
  children,
}: {
  value: LocalizationValue;
  children: React.ReactNode;
}) {
  const { timezone } = value;
  React.useLayoutEffect(() => {
    setDisplayTimeZone(timezone);
    return () => setDisplayTimeZone(undefined);
  }, [timezone]);
  const appliedZone = React.useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, getDisplayTimeZone);

  // The KEY decides, not its value: a host that shows another zone must not have
  // that zone read as the organization's before the served one arrives.
  const organizationZone = 'organizationTimezone' in value ? value.organizationTimezone : appliedZone;

  // Stable identity unless the resolved values actually change.
  const memo = React.useMemo<LocalizationValue>(
    () => ({
      currency: value.currency,
      locale: value.locale,
      timezone: appliedZone,
      organizationTimezone: organizationZone,
      organizationLocale: value.organizationLocale,
    }),
    [value.currency, value.locale, appliedZone, organizationZone, value.organizationLocale],
  );
  return <LocalizationCtx.Provider value={memo}>{children}</LocalizationCtx.Provider>;
}

/**
 * Read the tenant regional defaults. Safe outside a provider — returns `{}`
 * (no tenant default), so a renderer mounted standalone degrades gracefully.
 */
export function useLocalization(): LocalizationValue {
  return React.useContext(LocalizationCtx);
}
