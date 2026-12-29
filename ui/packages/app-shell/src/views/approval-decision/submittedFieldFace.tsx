/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * How one value of an approval request's record is drawn: through the record
 * page's own cell for its type, or as text where no definition is served.
 * Shared by the "As submitted" card (`./SubmittedRecord.tsx`) and the changed
 * fields (`./ChangedFields.tsx`). Kept apart from both so an inbox row can
 * draw a value without loading the request page's modules.
 */

import { declaresQuantityUnit, isDeadlineSettled, withObjectUnitCode } from '@object-ui/core';
import { getCellRenderer, resolveCellRendererType } from '@object-ui/fields';
import { useSafeFieldLabel } from '@object-ui/i18n';
import { usePredicateScope } from '@object-ui/react';
import type { FieldMetadata } from '@object-ui/types';
import type { FieldDef } from './submittedRecordPlan.js';

/**
 * A served value as text, for the face drawn without a definition: no field
 * type is known there, so no typed cell can be chosen.
 */
export function servedValueText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(servedValueText).filter((v) => v !== '').join(', ');
  if (value && typeof value === 'object') {
    const named = value as Record<string, unknown>;
    for (const key of ['name', 'label', 'title']) {
      if (typeof named[key] === 'string' && named[key] !== '') return named[key] as string;
    }
    return JSON.stringify(value);
  }
  return '';
}

/**
 * A declared field's value, through the record page's own cell. A declared
 * deadline's `settledWhen` is judged against `record`, the row the value comes from
 * (objectui#11815): the snapshot's date against the snapshot's own state, the
 * current date against the current row's. A quantity's unit is read off the same
 * row, and a unit code reads by its unit's name (ADR-0158).
 */
export function FieldFace({ objectName, def, value, record, fields }: {
  objectName: string;
  def: FieldDef;
  value: unknown;
  record: Record<string, unknown>;
  fields: Record<string, FieldDef | undefined>;
}) {
  const { translateOptions } = useSafeFieldLabel();
  const predicateScope = usePredicateScope();
  const options = def.options;
  const translated = Array.isArray(options) && options.length > 0
    ? { ...def, options: translateOptions(objectName, def.name as string, options) }
    : def;
  const field = withObjectUnitCode(translated, def.name as string, fields);
  const Cell = getCellRenderer(resolveCellRendererType(field as { type?: string; format?: string }));
  const deadlineSettled = isDeadlineSettled(def, record, { scope: predicateScope, fields });
  return (
    // eslint-disable-next-line react-hooks/static-components -- getCellRenderer returns the registry's module-level renderer for the type, not a component created during render
    <Cell
      value={value}
      field={field as unknown as FieldMetadata}
      deadlineSettled={deadlineSettled}
      {...(declaresQuantityUnit(field as { type?: string }) ? { dependentValues: record } : {})}
    />
  );
}

/** No value to draw: absent, empty text, or an empty list. */
export function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  return Array.isArray(value) && value.length === 0;
}
