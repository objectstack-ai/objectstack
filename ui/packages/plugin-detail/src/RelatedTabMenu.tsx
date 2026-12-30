/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@object-ui/components';
import { MoreVertical, type LucideIcon } from 'lucide-react';
import { useDetailTranslation } from './useDetailTranslation';

/** One thing the head of a related list offers: its name, and what choosing it does. */
export interface RelatedHeadEntry {
  key: string;
  label: string;
  icon?: LucideIcon | React.ElementType | null;
  disabled?: boolean;
  onSelect: () => void;
  /** Marks its control carries, the same as a button and as a menu entry. */
  marks?: Record<`data-${string}`, string>;
}

/**
 * The `⋮` menu in the head of a related list: what the head offers beside its
 * one button, in the order given. On a related tab whose picker the
 * platform derived, the less used ways to add a row (objectstack#45922,
 * objectstack#45272); on a phone everything but
 * the one button (`RelatedPhoneActions`). Draws nothing without an entry.
 */
export const RelatedTabMenu: React.FC<{
  /** The list's title, for the trigger's accessible name. */
  title: string;
  entries: readonly RelatedHeadEntry[];
}> = ({ title, entries }) => {
  const { t } = useDetailTranslation();
  if (entries.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-11 w-11 shrink-0 p-0 md:h-8 md:w-8 text-muted-foreground"
          aria-label={t('detail.relatedCardMenu', { title, defaultValue: 'More for {{title}}' })}
          data-related-tab-menu=""
          // The head folds its list on a press; the menu's own presses are not that.
          onClick={(event) => event.stopPropagation()}
        >
          <MoreVertical className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36 max-w-[calc(100vw-1rem)]" onClick={(event) => event.stopPropagation()}>
        {entries.map(({ key, label, icon: Icon, disabled, onSelect, marks }) => (
          <DropdownMenuItem
            key={key}
            className="min-h-11 gap-2 md:min-h-0"
            disabled={disabled}
            onSelect={() => onSelect()}
            {...marks}
          >
            {Icon && <Icon className="h-3.5 w-3.5" />}
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
