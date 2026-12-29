/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { Button } from '@object-ui/components';
import { RelatedTabMenu, type RelatedHeadEntry } from './RelatedTabMenu';

/**
 * What the head of a related list offers on a phone: one button and the `⋮`,
 * in one line with the title. The button is New; where the list has no New,
 * its own way to add; where it has neither, the one entry a menu would hold
 * alone. Everything else is in the menu, in the order given.
 */
export const RelatedPhoneActions: React.FC<{
  title: string;
  /** New, else the list's own way to add (Add, Link existing). */
  lead?: RelatedHeadEntry;
  entries: readonly RelatedHeadEntry[];
}> = ({ title, lead, entries }) => {
  const button = lead ?? (entries.length === 1 ? entries[0] : undefined);
  const rest = lead ? entries : button ? [] : entries;
  if (!button && rest.length === 0) return null;
  const Icon = button?.icon;
  return (
    <div className="ms-auto flex shrink-0 items-center gap-1" data-related-phone-actions="">
      {button && (
        <Button
          variant="outline"
          size="sm"
          disabled={button.disabled}
          onClick={(event) => { event.stopPropagation(); button.onSelect(); }}
          className="h-11 max-w-[50vw] gap-1 text-xs shadow-none"
          {...button.marks}
        >
          {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{button.label}</span>
        </Button>
      )}
      <RelatedTabMenu title={title} entries={rest} />
    </div>
  );
};
