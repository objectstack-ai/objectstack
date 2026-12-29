/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useObjectTranslation } from '@object-ui/i18n';

/** What a ⌘K navigation entry's row shows beside its icon. */
export interface PaletteNavEntryTextProps {
  /** The entry's text, as the sidebar shows it. */
  label: string;
  /** The texts of the groups it sits in, outermost first. */
  groups: readonly string[];
  /** The search alias that found the entry, when none of its own terms did. */
  keyword?: string;
}

/**
 * A navigation entry's text in the ⌘K palette (objectstack#39055): its group
 * path before it, 「分组 › 页面」, so two entries of one name in different
 * groups are told apart and the reader sees where the page lives; and, when
 * the entry was found only through one of its search aliases, that alias
 * after it (「原名 X」), so the reader sees why a query that is not the
 * entry's name found it.
 */
export function PaletteNavEntryText({ label, groups, keyword }: PaletteNavEntryTextProps) {
  const { t } = useObjectTranslation();
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="flex min-w-0" data-testid="palette-nav-entry-path">
        {/* Where the row is too narrow the path is cut, not the page's own name (objectstack#46479). */}
        {groups.length > 0 && <span className="truncate whitespace-pre text-muted-foreground">{`${groups.join(' › ')} › `}</span>}
        <span className="max-w-full shrink-0 truncate">{label}</span>
      </span>
      {keyword !== undefined && (
        <span className="ms-auto shrink-0 text-xs text-muted-foreground" data-testid="palette-nav-entry-keyword">
          {t('console.commandPalette.formerName', { keyword, defaultValue: 'Formerly {{keyword}}' })}
        </span>
      )}
    </span>
  );
}
