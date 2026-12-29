/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41786 — which app name a route segment's bundle is asked under,
 * kept for the next load's parse-time bundle read.
 *
 * The console's `index.html` (`startEarlyBootReads`) asks the app's metadata
 * bundle during parse, and only knows the URL: `/apps/SEGMENT/…`, where the
 * segment is the app's package id (ADR-0048). The console asks the same bundle
 * by the app's NAME (`loadAppBundle(app.name)`), which only the app list
 * answers. Where the two differ (HotCRM: `app.objectstack.hotcrm` and
 * `crm_enterprise`) the parse-time answer was never adopted, and every full
 * load downloaded the bundle twice.
 *
 * So the console keeps, per segment it entered, the name it asked the bundle
 * under; the next load's script asks by that name, and `earlyBootReads.ts`
 * adopts it because it is the same URL. A segment that IS the app's name keeps
 * no entry (the script already asks by it). A wrong or stale entry costs one
 * request, never a wrong answer: adoption is by exact URL and headers.
 *
 * ⛔ The key and the value's shape are spelled by hand in `index.html` too (a
 * classic inline script cannot import). The console's
 * `earlyBootReads-39929.test.ts` writes through {@link keepEarlyBootAppBundle}
 * and executes the shipped script, so a drift between the two fails a test.
 *
 * What it holds is route segments and app names the signed-in user entered;
 * the sign-out purge (`ActiveOrganizationStorage`) does not allowlist it, so a
 * sign-out or a change of owner clears it.
 */

/** The `localStorage` key: a JSON object `{ [segment]: appName }`. */
export const EARLY_BOOT_APP_BUNDLE_KEY = 'os:boot:app-bundle';

/** At most this many segments are kept; the oldest written goes first. */
const MAX_ENTRIES = 20;

function readEntries(): Record<string, string> {
  try {
    const raw = localStorage.getItem(EARLY_BOOT_APP_BUNDLE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return Object.create(null);
    // No prototype: a segment spelled `__proto__` is an entry like any other.
    const out: Record<string, string> = Object.create(null);
    for (const [segment, name] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof name === 'string' && name) out[segment] = name;
    }
    return out;
  } catch {
    return Object.create(null);
  }
}

/**
 * Keep that the bundle of the app the route segment `segment` opens is asked
 * under `appName`. Storage blocked or full: nothing is kept, and the next load
 * asks as it did before.
 */
export function keepEarlyBootAppBundle(segment: string | undefined, appName: string | undefined): void {
  if (!segment || !appName) return;
  const entries = readEntries();
  if (segment === appName) {
    if (!(segment in entries)) return;
    delete entries[segment];
  } else {
    if (entries[segment] === appName) return;
    // Re-inserted last, so the cap drops the segments entered longest ago.
    delete entries[segment];
    entries[segment] = appName;
  }
  const segments = Object.keys(entries);
  for (const stale of segments.slice(0, Math.max(0, segments.length - MAX_ENTRIES))) delete entries[stale];
  try {
    if (Object.keys(entries).length === 0) localStorage.removeItem(EARLY_BOOT_APP_BUNDLE_KEY);
    else localStorage.setItem(EARLY_BOOT_APP_BUNDLE_KEY, JSON.stringify(entries));
  } catch {
    /* storage blocked or full: the next load asks as before */
  }
}
