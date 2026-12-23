/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useId } from 'react';
import { CommandInput, cn } from '@object-ui/components';

/**
 * The ⌘K palette's input, with a chip before it that says what the rows under
 * it act on (objectstack#43809): the record's name, or how many rows are
 * ticked. The chip takes the magnifier's place; without one the input is the
 * plain `CommandInput`. The chip is what the input is described by.
 */
export function PaletteInput({ chip, placeholder, value, onValueChange }: {
  chip: string | undefined;
  placeholder: string;
  value: string;
  onValueChange: (value: string) => void;
}) {
  const chipId = useId();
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
      <CommandInput
        placeholder={placeholder}
        value={value}
        onValueChange={onValueChange}
        aria-describedby={chip ? chipId : undefined}
      />
    </div>
  );
}
