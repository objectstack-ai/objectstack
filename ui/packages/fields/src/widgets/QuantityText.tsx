/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import type { ResolvedUnit } from '@object-ui/core';
import type { FieldMetadata } from '@object-ui/types';
import { useDisplayLocale } from '@object-ui/i18n';
import { useQuantityUnit } from './useQuantityUnit.js';
import { formatQuantity } from './quantity-format.js';

/**
 * A quantity with its unit (ADR-0158 R1 display): the face `NumberCellRenderer`
 * draws in a grid or detail row and `NumberField`'s read-only branch draws in
 * a form, so the three surfaces show one quantity identically.
 *
 * `record` is the row or form values the quantity sits in: a `record`-mode
 * quantity reads its code from it, and its organization picks the setting row.
 */
export function QuantityText({
  value,
  field,
  record,
  className,
}: {
  value: number;
  field: FieldMetadata;
  record?: Readonly<Record<string, unknown>> | null;
  className?: string;
}): React.ReactElement {
  return <QuantityFace value={value} field={field} unit={useQuantityUnit(field, record)} className={className} />;
}

/**
 * The face of {@link QuantityText} for a unit the caller already knows, and
 * nothing is read for it: the shared-record page, whose server names the unit
 * because its visitor may not read the units (objectstack#45179).
 */
export function QuantityFace({
  value,
  field,
  unit,
  className,
}: {
  value: number;
  field: FieldMetadata;
  unit: ResolvedUnit | undefined;
  className?: string;
}): React.ReactElement {
  const locale = useDisplayLocale();
  const display = formatQuantity(value, field, unit, locale);
  return (
    <span className={className} data-quantity-unit={unit?.code}>
      {display.number}
      {display.unit ? (
        <>
          {'\u00a0'}
          <span className="text-muted-foreground">{display.unit}</span>
        </>
      ) : null}
    </span>
  );
}

/**
 * A unit-code field (`text` with `unitConfig: { unitMode: 'code' }`, ADR-0158
 * Open item 8 ruled A): the code's label, or the bare code when the unit has
 * no label to show. No hint carries the code: the reader has never seen it
 * (objectstack#44685).
 */
export function UnitCodeText({
  value,
  field,
  record,
  className,
}: {
  value: string;
  field: FieldMetadata;
  record?: Readonly<Record<string, unknown>> | null;
  className?: string;
}): React.ReactElement {
  const unit = useQuantityUnit(field, record, value);
  return (
    <span className={className} data-quantity-unit={unit?.code}>
      {unit?.label ?? value}
    </span>
  );
}
