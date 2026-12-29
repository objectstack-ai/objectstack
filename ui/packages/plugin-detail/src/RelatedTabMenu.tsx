/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@object-ui/components';
import { Link2, MoreVertical, Upload } from 'lucide-react';
import { useDetailTranslation } from './useDetailTranslation';

/** One entry of the menu: what it does and whether it can be chosen now. */
export interface RelatedTabMenuEntry {
  disabled?: boolean;
  onSelect: () => void;
}

/**
 * The related tab's own `⋮` menu (objectstack#45922), beside its one button
 * where the child is linked by a plain lookup: the less used ways to add a
 * row, Link existing and Import. Draws nothing when neither is offered.
 */
export const RelatedTabMenu: React.FC<{
  /** The list's title, for the trigger's accessible name. */
  title: string;
  linkExisting?: RelatedTabMenuEntry & { label: string };
  importRows?: RelatedTabMenuEntry;
}> = ({ title, linkExisting, importRows }) => {
  const { t } = useDetailTranslation();
  if (!linkExisting && !importRows) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-11 w-11 shrink-0 p-0 sm:h-8 sm:w-8 text-muted-foreground"
          aria-label={t('detail.relatedCardMenu', { title, defaultValue: 'More for {{title}}' })}
          data-related-tab-menu=""
        >
          <MoreVertical className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        {linkExisting && (
          <DropdownMenuItem
            className="min-h-11 gap-2 sm:min-h-0"
            disabled={linkExisting.disabled}
            onSelect={() => linkExisting.onSelect()}
            data-related-link-existing=""
          >
            <Link2 className="h-3.5 w-3.5" />
            {linkExisting.label}
          </DropdownMenuItem>
        )}
        {importRows && (
          <DropdownMenuItem
            className="min-h-11 gap-2 sm:min-h-0"
            disabled={importRows.disabled}
            onSelect={() => importRows.onSelect()}
            data-testid="related-list-import"
          >
            <Upload className="h-3.5 w-3.5" />
            {t('common.import')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
