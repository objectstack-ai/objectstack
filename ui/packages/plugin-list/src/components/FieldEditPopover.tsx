/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The panel that edits a column's field in place (objectstack#45521), opened
 * from the column's own menu and placed under its header. The form is the
 * host's.
 *
 * The header is looked up each time it is measured, never held: entering the
 * mode the change is made in redraws the table around it.
 */

import * as React from 'react';
import { Button, Popover, PopoverAnchor, PopoverContent } from '@object-ui/components';
import { X } from 'lucide-react';

/** What a list needs to offer editing the field of a column (`ListViewProps.fieldEditing`). */
export interface ListFieldEditing {
  readonly label: string;
  /** Whom the change reaches, said beside the entry. */
  readonly note: string;
  readonly closeLabel: string;
  readonly offers: (fieldName: string) => boolean;
  /** Asks the host to enter the mode shared changes are made in; `false` opens nothing. */
  readonly onStart: () => boolean;
  readonly renderForm: (controls: { field: string; close: () => void }) => React.ReactNode;
}

function headerOf(field: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`th[data-column-key="${CSS.escape(field)}"]`);
}

export function FieldEditPopover({
  field,
  editing,
  onClose,
}: {
  field: string;
  editing: ListFieldEditing;
  onClose: () => void;
}): React.ReactElement {
  const anchor = React.useMemo(() => {
    let last = new DOMRect();
    return {
      current: {
        getBoundingClientRect: () => {
          last = headerOf(field)?.getBoundingClientRect() ?? last;
          return last;
        },
        get contextElement() {
          return headerOf(field) ?? undefined;
        },
      },
    };
  }, [field]);
  const titleId = React.useId();
  return (
    <Popover open onOpenChange={(open) => { if (!open) onClose(); }}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        align="start"
        collisionPadding={8}
        className="w-80 p-0"
        aria-labelledby={titleId}
        data-testid="field-edit-panel"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          headerOf(field)?.focus();
        }}
      >
        <div className="flex items-center justify-between gap-2 border-b py-1 pe-1 ps-3">
          <h2 id={titleId} className="truncate text-sm font-medium">{editing.label}</h2>
          <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label={editing.closeLabel} onClick={onClose}>
            <X aria-hidden="true" className="size-3.5" />
          </Button>
        </div>
        {editing.renderForm({ field, close: onClose })}
      </PopoverContent>
    </Popover>
  );
}
