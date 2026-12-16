// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Preferences — the Account app's `account:preferences_card` page
 * (objectstack#39902). Two sections:
 *
 *  - **This account** — the language, stored on the person's own
 *    `sys_user.locale`: the shared language list (`LanguageOptions`, the same
 *    one the account menu's dialog draws) plus "Use the deployment default",
 *    which clears the column. Whether the person may change it is the field's
 *    edit affordance (`resolveFieldAffordance`); when they may not, the list
 *    is read-only and says the administrator manages it. A failed read of the
 *    row hides the section: a control that cannot state the current value is
 *    worse than no control.
 *  - **When you sign in** — where a sign-in starts: the workbench or the app
 *    used last (objectstack#39887), the person's `ui.landing` preference row,
 *    which both landing resolvers read after the product's `isDefault` and a
 *    permission set's `default_on`. Shown only where the person is served the
 *    workbench: elsewhere the choice could not change where they land.
 *  - **This browser** — the theme and the two inbox announcement switches,
 *    kept in this browser's storage.
 *
 * A language pick goes through `useLanguageOptions`, the account menu's own
 * path: it asks a page holding unsaved edits first, then switches the
 * interface and writes the column. The console remounts its pages under the
 * new language, so this page reads the stored value again and shows it.
 *
 * "Use the deployment default" also forgets the language this browser cached
 * for the person (objectstack#40297): the explicit choice, the server seed and
 * the boot language, each still holding the language picked before. Left in
 * place they decide every later boot, because an unset column applies nothing
 * on its own (`useSignedInUserLocale`), and the every-boot localization read
 * states the cached choice as its `Accept-Language`, so the server answers it
 * back. Once they are gone the page asks the server what a person with no
 * language of their own is served, caches that as the seed, and switches the
 * interface to it, exactly as a boot of the emptied storage would.
 *
 * @module
 */

import { useCallback, useEffect, useState } from 'react';
import { History, LayoutGrid, Monitor, Moon, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn } from '@object-ui/components';
import {
  ConsoleColumnPage,
  LanguageOptions,
  NotificationPreferencesMenu,
  confirmUnsavedLeave,
  WORKBENCH_APP_PACKAGE_ID,
  useLandingPreference,
  useLastApp,
  useLanguageOptions,
  useLauncherApps,
  useMetadata,
  useTheme,
} from '@object-ui/app-shell';
import type { LandingPreference } from '@object-ui/app-shell';
import { useAuth } from '@object-ui/auth';
import {
  LOCALE_SEED_STORAGE_KEY,
  LOCALE_STORAGE_KEY,
  cacheLanguageSeed,
  readStoredLanguage,
  resolveBootstrapLanguage,
  resolveBuiltInLanguage,
  useObjectTranslation,
} from '@object-ui/i18n';
import { useAdapter, extractWriteErrorMessage } from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';
import { resolveFieldAffordance } from '@object-ui/core';
import { sharedGetJson } from '@object-ui/types';
import { loadPreferredLocale, meLocalizationInit } from '../../languageSeed';

/** The stored column as the list carries it: a table tag, or `null` when unset. */
type StoredLocale = string | null;

/** The server origin every console read goes to, as `main.tsx` spells it. */
const SERVER_BASE = (import.meta.env.VITE_SERVER_URL || '').replace(/\/+$/, '');

/**
 * The keys this browser caches a person's language under: the explicit choice
 * and the server seed (`@object-ui/i18n`), and the language the last load
 * booted in (`os:boot:lang`, which `main.tsx` keeps for `index.html`'s
 * parse-time reads and writes again on every later language switch).
 */
const CACHED_LANGUAGE_KEYS = [LOCALE_STORAGE_KEY, LOCALE_SEED_STORAGE_KEY, 'os:boot:lang'] as const;

/**
 * Forget the language this browser cached for the person, and return what puts
 * it back. Blocked storage holds nothing to forget and nothing to restore.
 */
function forgetCachedLanguage(): () => void {
  const kept: Array<[string, string]> = [];
  try {
    for (const key of CACHED_LANGUAGE_KEYS) {
      const value = window.localStorage.getItem(key);
      if (value !== null) kept.push([key, value]);
      window.localStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: nothing was cached.
  }
  return () => {
    try {
      for (const [key, value] of kept) window.localStorage.setItem(key, value);
    } catch {
      // Storage blocked: nothing to put back.
    }
  };
}

/**
 * Ask the server what this person is served now that they have no language of
 * their own, through the request a boot with no choice sends, and cache the
 * answer as the seed. `false` when the answer says nothing about this person
 * (signed out). Rejects when the read fails.
 *
 * Its own request, never one already in flight: a request that left before
 * the column was cleared answers the old language (`sharedGetJson` does not
 * share a request that carries a signal).
 */
async function refreshLanguageSeed(): Promise<boolean> {
  const preferred = await loadPreferredLocale(SERVER_BASE);
  const json = await sharedGetJson<{ authenticated?: boolean; locale?: string | null }>(
    `${SERVER_BASE}/api/v1/auth/me/localization`,
    { ...meLocalizationInit(preferred), signal: new AbortController().signal },
  );
  if (json?.authenticated === false) return false;
  cacheLanguageSeed(json?.locale);
  return true;
}

export function PreferencesPage() {
  const { t } = useObjectTranslation();
  return (
    // ADR-0167 D1 (objectstack#41436): a settings page is a column page, its
    // title the one `h1` in a centred 720px column (a form); the bar names it.
    <ConsoleColumnPage
      title={t('user.preferences', { defaultValue: 'Preferences' })}
      subtitle={t('user.preferencesPage.subtitle', { defaultValue: 'Your language, theme and notifications' })}
      width={720}
    >
      {/* The same column as the profile page beside it (`ProfilePage`), so the two read as one app. */}
      <div className="flex flex-col gap-4 sm:gap-6" data-testid="preferences-body">
        <AccountLanguageCard />
        <LandingPreferenceCard />
        <BrowserPreferencesCard />
      </div>
    </ConsoleColumnPage>
  );
}

function AccountLanguageCard() {
  const { t, language, changeLanguage } = useObjectTranslation();
  const { user } = useAuth();
  const adapter = useAdapter();
  const perms = usePermissions();
  const { codes, appContentInDefault, pick } = useLanguageOptions();
  const userId = user?.id ? String(user.id) : null;

  // `undefined` until the row is read; the section stays hidden until then.
  const [stored, setStored] = useState<StoredLocale | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  // Reads the stored column. A stored spelling of a table language (`zh-CN`)
  // is read as its table tag (`zh-Hans`), the value the list carries; any
  // other tag stays.
  const readStored = useCallback(
    () =>
      adapter && userId
        ? adapter.findOne('sys_user', userId).then((row) => {
            const raw = (row as { locale?: unknown } | null)?.locale;
            return typeof raw === 'string' && raw.length > 0 ? (resolveBuiltInLanguage(raw) ?? raw) : null;
          })
        : Promise.resolve(undefined),
    [adapter, userId],
  );

  useEffect(() => {
    let cancelled = false;
    readStored()
      .then((value) => {
        if (!cancelled && value !== undefined) setStored(value);
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('[preferences] Could not read your language preference:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [readStored]);

  // A pick of the language the interface already runs in does not remount the
  // page, so the page reads the column again once the write has settled: an
  // unset column picked to the current language must stop checking "Use the
  // deployment default", and a failed write must leave the old value checked.
  const pickLanguage = (code: string) =>
    pick(code, undefined, () => {
      readStored()
        .then((value) => {
          if (value !== undefined) setStored(value);
        })
        .catch((err) => console.warn('[preferences] Could not read your language preference:', err));
    });

  if (!adapter || !userId || stored === undefined) return null;

  const writable = resolveFieldAffordance('editFormFields', perms, 'sys_user', 'locale');
  // A stored tag the deployment no longer offers is still this account's
  // truth: it is listed first so the list can say what is stored.
  const listed = stored !== null && !codes.includes(stored) ? [stored, ...codes] : codes;

  const useDeploymentDefault = () =>
    confirmUnsavedLeave(async () => {
      setBusy(true);
      // Forgotten BEFORE the write: the write re-runs the every-boot
      // localization read, which states a cached choice as its
      // `Accept-Language` and would cache the old language as the seed again.
      const restoreCachedLanguage = forgetCachedLanguage();
      try {
        // `null`, not `''`: an unset column is the documented "use the
        // deployment default".
        await adapter.update('sys_user', userId, { locale: null });
        setStored(null);
      } catch (err) {
        restoreCachedLanguage();
        toast.error(t('form.saveError', { defaultValue: 'Failed to save' }), {
          description: extractWriteErrorMessage(err) ?? (err instanceof Error ? err.message : String(err)),
        });
        setBusy(false);
        return;
      }
      try {
        await followDeploymentLanguage(language, changeLanguage);
      } catch (err) {
        // The caches stay empty, so the next boot asks the server.
        console.warn('[preferences] Could not read the deployment language:', err);
      } finally {
        setBusy(false);
      }
    });

  return (
    <Card data-testid="preferences-account">
      <CardHeader>
        <CardTitle className="text-base sm:text-lg">
          {t('user.preferencesPage.accountTitle', { defaultValue: 'This account' })}
        </CardTitle>
        <CardDescription>
          {t('user.preferencesPage.accountDescription', {
            defaultValue:
              'The language of the interface and of the notifications and messages sent to you, wherever you sign in.',
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <LanguageOptions
          codes={listed}
          current={stored}
          appContentInDefault={appContentInDefault}
          onPick={pickLanguage}
          leading={{
            label: t('profile.language.systemDefault', { defaultValue: 'Use the deployment default' }),
            selected: stored === null,
            onPick: useDeploymentDefault,
          }}
          disabled={!writable || busy}
          testId="preferences-language"
        />
        {!writable && (
          <p className="text-xs text-muted-foreground" data-testid="preferences-language-read-only">
            {t('profile.language.readOnly', {
              defaultValue: 'Your administrator manages the language for your account.',
            })}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Switch the interface to the language a person with no language of their own
 * is served, once the column is cleared and the caches are forgotten: the
 * language a boot of that storage resolves (`resolveBootstrapLanguage`, now
 * the fresh seed). The switch persists itself as an explicit choice, as every
 * switch does, so that choice is forgotten again after it: it is nobody's.
 */
async function followDeploymentLanguage(current: string, changeLanguage: (lang: string) => Promise<void>) {
  if (!(await refreshLanguageSeed())) return;
  const target = resolveBootstrapLanguage({ hasLoader: true });
  if (current === target) return;
  await changeLanguage(target);
  if (readStoredLanguage() !== target) return; // a pick made meanwhile is the person's to keep
  try {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  } catch {
    // Storage blocked: nothing was persisted either.
  }
}

const LANDINGS = [
  { value: 'workbench', icon: LayoutGrid, key: 'user.preferencesPage.landingWorkbench', fallback: 'The workbench' },
  { value: 'last_app', icon: History, key: 'user.preferencesPage.landingLastApp', fallback: 'The app I used last' },
] as const satisfies ReadonlyArray<{ value: LandingPreference; icon: unknown; key: string; fallback: string }>;

/**
 * objectstack#39887 — 「登录后进入：工作台 / 上次使用的应用」. No stored
 * choice checks where such a person lands: "the app I used last" while they
 * have a last app, else the workbench, so the page shows what is true.
 */
function LandingPreferenceCard() {
  const { t } = useObjectTranslation();
  const { apps } = useMetadata();
  const { apps: offered } = useLauncherApps(apps as Array<{ name?: string; _packageId?: string }> | undefined);
  const { landing, setLanding } = useLandingPreference();
  const { lastApp } = useLastApp();
  if (!offered.some((app) => app?._packageId === WORKBENCH_APP_PACKAGE_ID)) return null;
  // No stored choice: show where this person actually lands — their last
  // app while they have one, else the workbench.
  const current: LandingPreference = landing ?? (lastApp ? 'last_app' : 'workbench');
  return (
    <Card data-testid="preferences-landing">
      <CardHeader>
        <CardTitle className="text-base sm:text-lg" id="preferences-landing-label">
          {t('user.preferencesPage.landingTitle', { defaultValue: 'When you sign in' })}
        </CardTitle>
        <CardDescription>
          {t('user.preferencesPage.landingDescription', {
            defaultValue:
              'Where you start after signing in to this organization. A landing app your administrator sets comes first.',
          })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap gap-2 px-2" role="radiogroup" aria-labelledby="preferences-landing-label">
          {LANDINGS.map(({ value, icon: Icon, key, fallback }) => (
            <Button
              key={value}
              type="button"
              variant="outline"
              role="radio"
              aria-checked={current === value}
              className={cn('min-h-11 gap-2 md:min-h-9', current === value && 'border-primary/40 bg-primary/10')}
              onClick={() => setLanding(value)}
              data-testid={`preferences-landing-${value}`}
            >
              <Icon className="h-4 w-4" aria-hidden />
              {t(key, { defaultValue: fallback })}
            </Button>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

const THEMES = [
  { value: 'light', icon: Sun, key: 'console.theme.light', fallback: 'Light' },
  { value: 'dark', icon: Moon, key: 'console.theme.dark', fallback: 'Dark' },
  { value: 'system', icon: Monitor, key: 'console.theme.system', fallback: 'System' },
] as const;

function BrowserPreferencesCard() {
  const { t } = useObjectTranslation();
  const { theme, setTheme } = useTheme();
  return (
    <Card data-testid="preferences-browser">
      <CardHeader>
        <CardTitle className="text-base sm:text-lg">
          {t('user.preferencesPage.browserTitle', { defaultValue: 'This browser' })}
        </CardTitle>
        <CardDescription>
          {t('user.preferencesPage.browserDescription', {
            defaultValue: 'Kept in this browser only. Another browser or device keeps its own.',
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2 px-2">
          <span className="text-sm text-foreground/80" id="preferences-theme-label">
            {t('user.theme', { defaultValue: 'Theme' })}
          </span>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="preferences-theme-label">
            {THEMES.map(({ value, icon: Icon, key, fallback }) => (
              <Button
                key={value}
                type="button"
                variant="outline"
                aria-pressed={theme === value}
                className={cn('min-h-11 gap-2 md:min-h-9', theme === value && 'border-primary/40 bg-primary/10')}
                onClick={() => setTheme(value)}
                data-testid={`preferences-theme-${value}`}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {t(key, { defaultValue: fallback })}
              </Button>
            ))}
          </div>
        </div>
        <NotificationPreferencesMenu />
      </CardContent>
    </Card>
  );
}
