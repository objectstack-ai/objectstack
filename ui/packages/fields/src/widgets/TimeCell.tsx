/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { formatTimeOfDay, isEmptyValue } from '@object-ui/core';
import { EmptyValue } from '@object-ui/components';
import { useDisplayLocale } from '@object-ui/i18n';
import { coerceToSafeValue } from '../coerceToSafeValue.js';
import type { CellRendererProps } from '../index.js';

/**
 * The `time` field's read face, on the record page and in the list grid
 * (objectstack#39988): its clock time in the display locale, drawn by the rule
 * the compact `datetime` face draws its time half with (`formatTimeOfDay` in
 * `@object-ui/core`'s date-display module), so `2:30 pm` / `下午2:30` reads the
 * same beside a `datetime` as inside one. Seconds show only when the stored
 * value has some.
 *
 * A value that is not a stored time of day keeps the stored text, the face
 * every `time` value had before.
 */
export function TimeCellRenderer({ value }: CellRendererProps): React.ReactElement {
  // Hook before the early return: a value flipping between empty and set must
  // not change the hook count between renders.
  const locale = useDisplayLocale();
  const safe = coerceToSafeValue(value);
  // THE FLOOR, as `TextCellRenderer` (this type's face before) reads it.
  if (isEmptyValue(safe)) return <EmptyValue />;
  const formatted = typeof safe === 'string' ? formatTimeOfDay(safe, { locale }) : null;
  return <span className="tabular-nums whitespace-nowrap">{formatted ?? String(safe)}</span>;
}
