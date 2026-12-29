/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ⌘K palette's `action` navigation entries (objectstack#39168): a menu
 * entry that runs an action is found like every other entry, by its label,
 * its action's name, its `keywords` and the groups it sits in, and is run from
 * the palette the way the sidebar runs it.
 *
 * - **One runner.** A picked entry goes to the sidebar's own dispatcher,
 *   `useNavActionDispatch`, with the entry. The package-scoped lookup, the
 *   runner's confirm and param dialogs and the server's permission check are
 *   the sidebar's; nothing here runs an action.
 * - **Asked first.** An action whose author declared no `confirmText` is asked
 *   before it runs from the palette, in the runner's own confirm dialog, whose
 *   initial focus is its Cancel button. One that declares its own keeps it.
 * - **Drawn apart.** The entries are drawn in their own group, after every
 *   place the palette goes to (the app's entries and reports, a Studio page's
 *   groups, the Studio's lists, the apps to switch to), so a query that finds
 *   a place and an action puts the place first; only commands (theme, create,
 *   full search) follow. Each row says that it runs something, and the footer
 *   reads "Run" on it (`NAV_ACTION_KIND`).
 */

import type { ReactNode } from 'react';
import { CommandGroup, CommandItem, CommandSeparator } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { resolveNavKindIcon } from '@object-ui/layout';
import type { NavigationItem } from '@object-ui/types';
import { useNavActionDispatch } from '../hooks/useNavActionDispatch.js';
import { getIcon } from '../utils/getIcon.js';
import { NAV_ACTION_KIND } from './PaletteEnterHint.js';

/** The name of the action an `action` entry runs (`actionDef.actionName`), matched like a machine name. */
export function navActionName(item: NavigationItem): string | undefined {
  const name = (item as { actionDef?: { actionName?: unknown } }).actionDef?.actionName;
  return typeof name === 'string' && name !== '' ? name : undefined;
}

/**
 * Runs a picked `action` entry: the sidebar's dispatcher for the app's
 * package, plus the palette's confirm question for an action that declares
 * none. `label` is the entry's text as the palette shows it.
 */
export function usePaletteNavActionRunner(
  packageId: string | undefined,
  label: (item: NavigationItem) => string,
): (item: NavigationItem) => void {
  const { t } = useObjectTranslation();
  return useNavActionDispatch(packageId, {
    confirmUndeclared: (item) =>
      t('console.commandPalette.runActionConfirm', {
        action: label(item),
        defaultValue: 'Run "{{action}}" now?',
      }),
  });
}

/** The `action` entries a query found, in their own group. */
export function PaletteNavActionGroup({
  items,
  label,
  entryText,
  rowId,
  onRun,
}: {
  items: readonly NavigationItem[];
  /** The entry's text, as the palette shows it. */
  label: (item: NavigationItem) => string;
  /** The row's text: the entry's group path and the alias that found it. */
  entryText: (item: NavigationItem) => ReactNode;
  /** The entry's id among all rows: two areas of an app may each hold an entry of one id (objectstack#46479). */
  rowId: (item: NavigationItem) => string;
  onRun: (item: NavigationItem) => void;
}) {
  const { t } = useObjectTranslation();
  if (items.length === 0) return null;
  return (
    <>
      <CommandSeparator />
      <CommandGroup heading={t('console.commandPalette.navActions', { defaultValue: 'Run an action' })}>
        {items.map((item) => {
          const Icon = getIcon(resolveNavKindIcon(item));
          return (
            <CommandItem
              key={rowId(item)}
              value={`${NAV_ACTION_KIND} ${label(item)} ${navActionName(item) ?? ''} ${rowId(item)}`}
              onSelect={() => onRun(item)}
            >
              <Icon className="me-2 h-4 w-4" />
              {entryText(item)}
              <span
                data-testid="palette-nav-action-runs"
                className="ms-2 shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground"
              >
                {t('console.commandPalette.runsMarker', { defaultValue: 'Runs' })}
              </span>
            </CommandItem>
          );
        })}
      </CommandGroup>
    </>
  );
}
