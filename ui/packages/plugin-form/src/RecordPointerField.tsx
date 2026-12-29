/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record form's control for a `referenceVia` pointer pair
 * (`recordPointerPair.ts` folds the pair into it).
 *
 * Invariants:
 * - The record is drawn with the face registered under `@object-ui/fields`'
 *   `RECORD_POINTER_CARD_TYPE`, the one the record page's details grid draws
 *   the same pair with; the console registers its record card there. No second
 *   record face lives here.
 * - The pair drawn is the one the form now holds (`liveRecordPointerOf`): the
 *   id half's value and the object half's live value, read from the form's
 *   record (`dependentValues`). A host that hands no live record draws the
 *   pair the form opened with, and only while the id half still holds that
 *   id. A blank id draws the empty value; an id with no object draws as the
 *   stored text.
 * - An editor clears the pair with one control. Where the host hands the
 *   sibling writer (`onAutofill`), the clear writes both halves in one change;
 *   otherwise the save writes both (`withClearedPointerObjects`).
 * - An empty pair is set with the cross-object picker (`RecordPointerPicker`),
 *   and only where the host hands the sibling writer: a pick writes both
 *   halves in one change, never one alone. A locked or read-only field draws
 *   no clear and no picker.
 * - Registered by the package barrel as `field:record-pointer`
 *   (`RECORD_POINTER_WIDGET_TYPE`), labelled by the host as a display: the
 *   control is not one labelable element.
 */

import React from 'react';
import { X } from 'lucide-react';
import { Button } from '@object-ui/components';
import { getCellRenderer, RECORD_POINTER_CARD_TYPE, type FieldWidgetComponentProps } from '@object-ui/fields';
import { createSafeTranslation } from '@object-ui/i18n';
import {
  isBlankPointerHalf,
  liveRecordPointerOf,
  openingRecordPointerOf,
  pickedRecordPointerPatch,
} from './recordPointerPair';
import { RecordPointerPicker } from './RecordPointerPicker';

// Rows byte-identical to the `en` pack (`pnpm check:i18n-keys`).
const useRecordPointerTranslation = createSafeTranslation(
  { 'lookup.remove': 'Remove {{label}}', 'detail.noValue': 'No value' },
  'lookup.remove',
);

export function RecordPointerField({
  value,
  onChange,
  field,
  disabled,
  readonly,
  dataSource,
  dependentValues,
  onAutofill,
}: FieldWidgetComponentProps) {
  const { t } = useRecordPointerTranslation();
  const stamp = openingRecordPointerOf(field);
  const label = typeof (field as { label?: unknown })?.label === 'string' ? (field as { label: string }).label : '';
  const editable = !disabled && !readonly;
  // Both halves are written in one change only through the host's sibling writer.
  const writePair = stamp && typeof onAutofill === 'function'
    ? (picked: { objectName: string; recordId: string } | null) => onAutofill(pickedRecordPointerPatch(stamp, picked))
    : null;

  if (isBlankPointerHalf(value)) {
    if (editable && writePair) {
      return <RecordPointerPicker label={label} dataSource={dataSource} onPick={writePair} />;
    }
    return (
      <div
        data-record-pointer-field="empty"
        className="flex min-h-9 w-full max-w-md items-center rounded-md border border-dashed px-3 text-sm text-muted-foreground"
      >
        {String(t('detail.noValue'))}
      </div>
    );
  }

  const recordId = String(value);
  const pointer = stamp ? liveRecordPointerOf(stamp, value, dependentValues) : null;
  const canClear = editable;
  const removeLabel = String(t('lookup.remove', { label }));

  return (
    <div data-record-pointer-field={pointer ? 'set' : 'unresolved'} className="flex w-full min-w-0 items-start gap-2">
      <div className="min-w-0 flex-1">
        {pointer ? (
          React.createElement(getCellRenderer(RECORD_POINTER_CARD_TYPE), { value: pointer, field: field as never })
        ) : (
          <span className="block truncate py-2 text-sm" title={recordId}>
            {recordId}
          </span>
        )}
      </div>
      {canClear && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 shrink-0 text-muted-foreground"
          aria-label={removeLabel}
          title={removeLabel}
          data-record-pointer-clear=""
          onClick={() => (writePair ? writePair(null) : onChange(null))}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
