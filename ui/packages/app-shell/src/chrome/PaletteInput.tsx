/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ReactNode } from 'react';
import { cn } from '@object-ui/components';

/**
 * The line of the ⌘K palette's input, with a chip before it that says what the
 * rows under it act on (objectstack#43809): the record's name, or how many rows
 * are ticked. The chip takes the magnifier's place; without one the input is
 * the plain `CommandInput`. The palette draws the input itself, beside its list
 * (the free-text census of objectstack#39560 reads the two in one file), and
 * names `chipId` as what describes it.
 */
export function PaletteInputLine({ chip, chipId, children }: {
  chip: string | undefined;
  chipId: string;
  /** The palette's `CommandInput`. */
  children: ReactNode;
}) {
  return (
    // One wrapper with or without a chip, so a chip that comes or goes never remounts the input.
    <div
      className={cn(
        'col-span-2 flex min-w-0 items-center border-b [&>[cmdk-input-wrapper]]:min-w-0 [&>[cmdk-input-wrapper]]:flex-1 [&>[cmdk-input-wrapper]]:border-b-0',
        chip && '[&>[cmdk-input-wrapper]>svg]:hidden',
      )}
    >
      {chip && (
        <span
          id={chipId}
          title={chip}
          data-testid="palette-context-chip"
          className="ms-3 max-w-[45%] shrink-0 truncate rounded-md bg-muted px-2 py-1 text-xs font-medium"
        >
          {chip}
        </span>
      )}
      {children}
    </div>
  );
}
