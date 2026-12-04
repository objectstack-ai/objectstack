// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two readings the local install confirm makes while it is open
 * (objectstack#39681), beside what the package body says it adds
 * (`installPreview.ts`):
 *
 * - **The language the sample records load in.** A package whose datasets are
 *   scoped by locale loads the ones for the language the install picks: the
 *   organization's language setting, then the installing user's language, then
 *   the app's declared default. The confirm asks the runtime which one an
 *   install now would pick (`GET …/install-local/seed-locale`, the install's
 *   own resolver), so it can name it, and say so when it is not the language
 *   the installer is reading the console in.
 * - **The grants already accepted.** A reinstall of a package whose suggested
 *   Everyone grant was accepted would otherwise suggest it again. The
 *   suggestions list says which were accepted (`status: 'confirmed'`); those
 *   are not offered again. A list that could not be read leaves the offer as
 *   the package body states it.
 */

import { useEffect, useState } from 'react';
import { getSeedLocalePreview, type SeedLocalePreview } from './marketplaceApi.js';
import { listSuggestedBindings } from '../../services/suggestedBindingsApi.js';
import type { InstallPreview } from './installPreview.js';

/** `reading` while the runtime is asked; `null` when it could not answer. */
export type SeedLocaleReading = SeedLocalePreview | 'reading' | null;

export interface InstallConfirmReadings {
  seedLocale: SeedLocaleReading;
  /** Suggested sets whose Everyone grant was already accepted for this package. */
  acceptedGrants: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The readings for an open confirm. `preview` is the package body's preview
 * (`null` or `undefined` when unread); `installedAs` is the manifest id of the
 * install this one goes over, `null` for a first install.
 */
export function useInstallConfirmReadings(
  open: boolean,
  preview: InstallPreview | null | undefined,
  installedAs: string | null,
): InstallConfirmReadings {
  const [seedLocale, setSeedLocale] = useState<SeedLocaleReading>(null);
  const [acceptedGrants, setAcceptedGrants] = useState<ReadonlySet<string>>(NONE);
  const asksLanguage = open && !!preview?.sampleRecordsByLanguage;
  const appDefaultLocale = preview?.appDefaultLocale;
  const asksGrants = open && !!installedAs && (preview?.suggestedGrants.length ?? 0) > 0;

  useEffect(() => {
    if (!asksLanguage) { setSeedLocale(null); return; }
    let cancelled = false;
    setSeedLocale('reading');
    void getSeedLocalePreview(appDefaultLocale).then((answer) => { if (!cancelled) setSeedLocale(answer); });
    return () => { cancelled = true; };
  }, [asksLanguage, appDefaultLocale]);

  useEffect(() => {
    if (!asksGrants || !installedAs) { setAcceptedGrants(NONE); return; }
    let cancelled = false;
    listSuggestedBindings({ packageId: installedAs, status: 'confirmed' })
      .then((rows) => {
        if (cancelled) return;
        setAcceptedGrants(new Set(rows
          .filter((r) => r.anchor === 'everyone' && r.status === 'confirmed')
          .map((r) => r.permission_set_name)));
      })
      .catch(() => { if (!cancelled) setAcceptedGrants(NONE); });
    return () => { cancelled = true; };
  }, [asksGrants, installedAs]);

  return { seedLocale, acceptedGrants };
}

/** The language part of a locale tag, lower-cased: `zh-CN` → `zh`. */
function languageOf(tag: string): string {
  return tag.trim().split(/[-_]/)[0]!.toLowerCase();
}

/**
 * Whether the samples load in a language other than the one the installer is
 * reading: compared by language, so `zh-CN` samples for a `zh-Hans` console
 * are no mismatch. `false` when either is unknown.
 */
export function seedLanguageDiffers(seedLocale: string | null | undefined, consoleLanguage: string | null | undefined): boolean {
  if (!seedLocale || !consoleLanguage) return false;
  return languageOf(seedLocale) !== languageOf(consoleLanguage);
}

/** A locale's name in the reader's language (`en` → 「英语」 for a zh reader), or the tag itself. */
export function languageName(tag: string, displayLocale: string): string {
  try {
    const names = new Intl.DisplayNames([displayLocale], { type: 'language' });
    return names.of(tag) ?? tag;
  } catch {
    return tag;
  }
}
