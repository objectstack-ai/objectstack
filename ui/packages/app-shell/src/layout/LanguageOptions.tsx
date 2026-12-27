// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * LanguageOptions — the one language list behind three shells
 * (objectstack#39902): the sign-in footer's globe (`LocaleSwitcher`), the
 * account menu's language dialog (`LanguageDialog`) and the Account app's
 * Preferences page.
 *
 * Two halves:
 *
 *  - {@link useLanguageOptions} — what every shell offers and what picking does:
 *    the offerable languages in the one fixed order, the current one compared
 *    through `resolveBuiltInLanguage` (a `zh-CN` session checks 简体中文), which
 *    of them the app's own content is not translated into, and a pick that asks
 *    a page holding unsaved edits first (every pick, the current one included:
 *    picking it still rewrites `sys_user.locale` and hands every reader a new
 *    `t`, objectui#13254) and then writes through `useLanguageSelection`
 *    (`sys_user.locale` while signed in, objectui#10059).
 *  - {@link LanguageOptions} — the grid the dialog and the Preferences page
 *    draw: three columns from 768 px, one below, each cell the language's own
 *    name above its English name, the current one tinted and checked.
 *
 * The order is fixed and does not follow the UI language: 简体中文, 繁體中文,
 * English, 日本語, 한국어, then the rest by English name, Arabic last. An RTL
 * name keeps the cell's left alignment; only its text runs right to left.
 *
 * @module
 */

import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { Input, cn } from '@object-ui/components';
import { isRTL, resolveBuiltInLanguage, useAppContentLanguages, useObjectTranslation } from '@object-ui/i18n';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { useLanguageSelection } from '../hooks/useUserLocale.js';
import { localeLabel } from './localeLabel.js';

/** The languages that lead the list, in this order, whatever the UI language. */
const LEADING_LANGUAGES: readonly string[] = ['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko'];

/** The languages that close the list, after every other one. */
const TRAILING_LANGUAGES: readonly string[] = ['ar'];

/** Past this many languages the grid carries a search box. */
export const LANGUAGE_SEARCH_THRESHOLD = 15;

/**
 * A language's English name (`Portuguese (Brazil)`), the second line of its
 * cell and the key the list's middle is sorted by. `Intl` in English, so it
 * reads the same in every UI language; a code it cannot name stays the code.
 */
export function englishLanguageName(code: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' }).of(code);
    return name && name !== code ? name : code;
  } catch {
    return code;
  }
}

/**
 * The fixed order: the leading five, then the rest by English name, then
 * Arabic. A code no group names sorts with the rest.
 */
export function orderLanguages(codes: readonly string[]): string[] {
  const rank = (code: string) => {
    const lead = LEADING_LANGUAGES.indexOf(code);
    if (lead >= 0) return lead;
    return TRAILING_LANGUAGES.includes(code) ? Number.MAX_SAFE_INTEGER : LEADING_LANGUAGES.length;
  };
  return [...codes].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    return englishLanguageName(a).localeCompare(englishLanguageName(b), 'en');
  });
}

export interface LanguageOptionsState {
  /** The offerable languages, as table tags, in the fixed order. */
  codes: string[];
  /** The language the session runs in, as the table tag the list carries. */
  current: string;
  /**
   * The languages the app's own content is not translated into. Empty while
   * the app's list is not known (signed out): "not known" marks none.
   */
  appContentInDefault: ReadonlySet<string>;
  /**
   * Pick a language: asks a page holding unsaved edits first, then switches and
   * stores it. `afterConfirm` runs once the person has said yes, before the
   * switch; `afterWrite` once the switch and the column write have settled
   * (a failed write has already shown its toast by then).
   */
  pick: (code: string, afterConfirm?: () => void, afterWrite?: () => void) => void;
}

/** What every language shell offers, and what picking does. */
export function useLanguageOptions(): LanguageOptionsState {
  const { language, offerableLanguages } = useObjectTranslation();
  const appContentLanguages = useAppContentLanguages();
  // ⛔ Not the i18n context's bare `changeLanguage`: while signed in a switch
  // has to reach `sys_user.locale` (objectui#10059). Signed out it IS the bare
  // switch.
  const selectLanguage = useLanguageSelection();

  const codes = useMemo(() => orderLanguages(offerableLanguages), [offerableLanguages]);
  const appContentInDefault = useMemo(
    () =>
      new Set(
        appContentLanguages === null ? [] : offerableLanguages.filter((code) => !appContentLanguages.includes(code)),
      ),
    [appContentLanguages, offerableLanguages],
  );
  // The entries are table tags (`zh-Hans`); the session may run in a stored
  // spelling of one (`zh-CN`).
  const current = resolveBuiltInLanguage(language) ?? language;

  // objectui#13254 — a switch drops a page's unsaved edits (the console shell
  // remounts every page under `key={language}`), so it asks that page's own
  // question first; Cancel keeps the language and the edits. `afterConfirm`
  // runs once the person has said yes, before the switch: the dialog closes
  // there, so a Cancel leaves it open. The promise is returned so the
  // tab-close prompt does not ask a second time while the switch is under way.
  const pick = (code: string, afterConfirm?: () => void, afterWrite?: () => void) =>
    confirmUnsavedLeave(() => {
      afterConfirm?.();
      const switching = selectLanguage(code);
      return afterWrite ? switching.then(afterWrite) : switching;
    });

  return { codes, current, appContentInDefault, pick };
}

/** A cell drawn ahead of the languages, such as 「使用部署默认」. */
export interface LanguageLeadingOption {
  label: string;
  selected: boolean;
  onPick: () => void;
}

export interface LanguageOptionsProps {
  codes: readonly string[];
  /** The selected language's table tag, or `null` when none is (the leading cell is). */
  current: string | null;
  appContentInDefault: ReadonlySet<string>;
  onPick: (code: string) => void;
  leading?: LanguageLeadingOption;
  disabled?: boolean;
  /** Prefix of every cell's `data-testid`. */
  testId?: string;
  className?: string;
}

const CELL_CLASS =
  'flex min-h-11 w-full items-center gap-2 rounded-md border px-3 py-2 text-start text-sm transition-colors ' +
  'hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
  'disabled:cursor-not-allowed disabled:opacity-60';
const CELL_SELECTED = 'border-primary/40 bg-primary/10';

/** The language grid: three columns from 768 px, one below. */
export function LanguageOptions({
  codes,
  current,
  appContentInDefault,
  onPick,
  leading,
  disabled,
  testId = 'language-option',
  className,
}: LanguageOptionsProps) {
  const { t } = useObjectTranslation();
  const [query, setQuery] = useState('');
  const searchable = codes.length > LANGUAGE_SEARCH_THRESHOLD;
  const needle = query.trim().toLocaleLowerCase();
  const shown =
    searchable && needle
      ? codes.filter((code) =>
          [localeLabel(code), englishLanguageName(code), code].some((s) => s.toLocaleLowerCase().includes(needle)),
        )
      : codes;
  const anyInDefault = codes.some((code) => appContentInDefault.has(code));

  return (
    <div className={cn('flex min-h-0 flex-col gap-3', className)}>
      {searchable && (
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('user.languageSearch', { defaultValue: 'Search languages' })}
          aria-label={t('user.languageSearch', { defaultValue: 'Search languages' })}
          data-testid={`${testId}-search`}
        />
      )}
      {leading && (
        <button
          type="button"
          className={cn(CELL_CLASS, leading.selected && CELL_SELECTED)}
          aria-pressed={leading.selected}
          disabled={disabled}
          onClick={leading.onPick}
          data-testid={`${testId}-leading`}
        >
          <span className="min-w-0 flex-1">{leading.label}</span>
          {leading.selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
        </button>
      )}
      <div className="grid grid-cols-1 gap-2 md:grid-cols-3" role="group" data-testid={`${testId}-grid`}>
        {shown.map((code) => {
          const selected = current === code;
          const native = localeLabel(code);
          const english = englishLanguageName(code);
          const inDefault = appContentInDefault.has(code);
          return (
            <button
              key={code}
              type="button"
              lang={code}
              className={cn(CELL_CLASS, selected && CELL_SELECTED)}
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => onPick(code)}
              data-testid={`${testId}-${code}`}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">
                  <bdi dir={isRTL(code) ? 'rtl' : undefined}>{native}</bdi>
                  {inDefault && (
                    <span className="ms-0.5 text-muted-foreground" data-testid={`${testId}-${code}-default-mark`} aria-hidden>
                      *
                    </span>
                  )}
                </span>
                {english !== native && (
                  <span className="truncate text-xs text-muted-foreground" lang="en">
                    {english}
                  </span>
                )}
              </span>
              {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
            </button>
          );
        })}
      </div>
      {anyInDefault && (
        <p className="text-xs text-muted-foreground" data-testid={`${testId}-app-content-default`}>
          *{' '}
          {t('console.localeSwitcher.appContentDefault', {
            defaultValue: 'App content shows in the default language',
          })}
        </p>
      )}
    </div>
  );
}
