/**
 * LocaleSwitcher
 *
 * Dropdown menu for switching the application language.
 * Uses the i18n context to change language at runtime.
 *
 * The menu is not a list of its own (objectui#4039): it renders whatever the
 * i18n provider says is offerable — every language of the platform locale
 * table, as table tags, on the sign-in page and in the app alike
 * (objectstack#35425, which reversed the narrowing to the app's own locale
 * list). A language the app's own content is not translated into stays
 * selectable and carries one muted line saying that content shows in the
 * default language; `useAppContentLanguages()` says which those are,
 * and a page that does not know (signed out) marks none. This file owns the
 * *labels* and that hint, because the native
 * names are the one piece of that no API response supplies:
 * `GET /api/v1/i18n/locales` returns descriptors whose `label` is the code
 * echoed back (`toLocaleDescriptors` in @objectstack/spec), so a server label
 * would put `th` in the menu where `ไทย` belongs. The built-in packs are named
 * from the platform locale table instead, every other code by the runtime.
 *
 * It is also not a device-local setting any more (objectui#10059). A switch made
 * while signed in writes `sys_user.locale` — the column the Account
 * Preferences page writes — so the controls are faces of one
 * stored value instead of two settings sharing one word. `useLanguageSelection`
 * owns that; this file owns the menu.
 */

import { Globe } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { localeLabel } from './localeLabel.js';
import { useLanguageOptions } from './LanguageOptions.js';

export { localeLabel };

/**
 * The sign-in footer's globe: the shared language list
 * ({@link useLanguageOptions}, objectstack#39902) drawn as a dropdown. The
 * account menu opens the same list as a dialog instead (`LanguageDialog`).
 */
export function LocaleSwitcher() {
  const { t } = useObjectTranslation();
  const { codes, current, appContentInDefault, pick } = useLanguageOptions();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-8 w-8 max-md:size-11">
          <Globe className="h-4 w-4" />
          <span className="sr-only">{t('console.localeSwitcher.label')}</span>
        </Button>
      </DropdownMenuTrigger>
      {/* 44 px rows below `md`, as the top bar's menus (objectstack#29075). The
          width is bounded so a long hint (de, ru) wraps instead of widening the
          menu past a phone screen. */}
      <DropdownMenuContent
        align="end"
        className="max-h-72 max-w-[min(20rem,calc(100vw-2rem))] overflow-y-auto max-md:[&_[role=menuitem]]:min-h-11"
      >
        {codes.map((code) => (
          <DropdownMenuItem key={code} onClick={() => pick(code)} className="gap-2">
            <span className="flex min-w-0 flex-col">
              <span>{localeLabel(code)}</span>
              {appContentInDefault.has(code) && (
                <span className="text-xs text-muted-foreground" data-testid="locale-switcher-app-content-default">
                  {t('console.localeSwitcher.appContentDefault')}
                </span>
              )}
            </span>
            {current === code && <span className="ml-auto text-xs">✓</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
