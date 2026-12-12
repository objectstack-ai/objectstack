/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
 * - The pair drawn is the one the form opened with, and only while the id
 *   half still holds that id. A blank id draws the empty value; an id the form
 *   did not open with draws as the stored text.
 * - An editor clears the pair with one control; the save writes both halves
 *   (`withClearedPointerObjects`). A locked or read-only field draws no clear.
 * - Registered as `field:record-pointer`, labelled by the host as a display:
 *   the control is not one labelable element.
 */

import React from 'react';
import { X } from 'lucide-react';
import { ComponentRegistry } from '@object-ui/core';
import { Button } from '@object-ui/components';
import { getCellRenderer, RECORD_POINTER_CARD_TYPE, type FieldWidgetComponentProps } from '@object-ui/fields';
import { createSafeTranslation } from '@object-ui/i18n';
import { RECORD_POINTER_WIDGET_TYPE, isBlankPointerHalf, openingRecordPointerOf } from './recordPointerPair';

// Rows byte-identical to the `en` pack (`pnpm check:i18n-keys`).
const useRecordPointerTranslation = createSafeTranslation(
  { 'lookup.remove': 'Remove {{label}}', 'detail.noValue': 'No value' },
  'lookup.remove',
);

export function RecordPointerField({ value, onChange, field, disabled, readonly }: FieldWidgetComponentProps) {
  const { t } = useRecordPointerTranslation();
  const opening = openingRecordPointerOf(field)?.pointer ?? null;
  const label = typeof (field as { label?: unknown })?.label === 'string' ? (field as { label: string }).label : '';

  if (isBlankPointerHalf(value)) {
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
  const pointer = opening && opening.recordId === recordId ? opening : null;
  const PointerFace = getCellRenderer(RECORD_POINTER_CARD_TYPE);
  const canClear = !disabled && !readonly;
  const removeLabel = String(t('lookup.remove', { label }));

  return (
    <div data-record-pointer-field={pointer ? 'set' : 'unresolved'} className="flex w-full min-w-0 items-start gap-2">
      <div className="min-w-0 flex-1">
        {pointer ? (
          <PointerFace value={pointer} field={field as never} />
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
          onClick={() => onChange(null)}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

ComponentRegistry.register(RECORD_POINTER_WIDGET_TYPE, RecordPointerField, {
  namespace: 'field',
  skipFallback: true,
  labelling: 'display',
});
