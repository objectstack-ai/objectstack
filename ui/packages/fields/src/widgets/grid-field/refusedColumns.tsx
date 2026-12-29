/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Why a line's cell is grey (objectstack#45310): the person may not write its
 * field on that line.
 *
 * The grid locks such a cell ({@link LineFieldAccess}), so a price nobody typed
 * read as an empty box and a total of 0, with nothing to say it was no mistake.
 * The cell now says so on hover and to a screen reader, and one line under the
 * grid names the columns: a phone has no hover, a tooltip does not open on a
 * tap, and a disabled control takes no focus.
 *
 * Only the person's own right is a reason here. What nobody fills in this grid
 * carries none: a computed column, a field the server works out for everyone, a
 * column locked for all (`readonly`, `uiReadonly`), an object the grid only draws.
 */

import React from 'react';
import type { GridColumn, LineFieldAccess } from '../GridField.js';
import { useFieldTranslation } from '../useFieldTranslation.js';
import { objectTypeOf } from './GridObjectValue.js';

type Line = Record<string, unknown>;

export interface RefusedColumnsContext {
  fieldAccess: LineFieldAccess | undefined;
  columnFields: Readonly<Record<string, unknown>> | undefined;
  isStored: (line: Line) => boolean;
}

/** Would the grid let somebody with every right fill this cell? */
function takesInput(c: GridColumn, line: Line, { fieldAccess, columnFields }: RefusedColumnsContext): boolean {
  if (c.computed || (c as { uiReadonly?: boolean }).uiReadonly === true) return false;
  if (fieldAccess?.serverComputes(c.name) || fieldAccess?.lockedForAll?.(c.name)) return false;
  const objectType = objectTypeOf(c, line[c.name], columnFields);
  return !objectType || objectType === 'address';
}

/** May this person not write the cell, where somebody else may? */
export function isRefusedCell(c: GridColumn, line: Line, context: RefusedColumnsContext): boolean {
  return (
    context.fieldAccess?.mayWrite(c.name, context.isStored(line) ? 'stored' : 'new') === false &&
    takesInput(c, line, context)
  );
}

/** The line under the grid that names the columns refused on the lines drawn. */
export function RefusedColumnsNote({ columns, lines, context }: {
  columns: readonly GridColumn[];
  lines: readonly Line[];
  context: RefusedColumnsContext;
}) {
  const { t } = useFieldTranslation();
  if (!context.fieldAccess) return null;
  const refused = columns.filter((c) => lines.some((line) => isRefusedCell(c, line, context)));
  if (refused.length === 0) return null;
  // Nothing on any line is theirs to fill: one sentence, not the whole header again.
  const all =
    refused.length > 1 &&
    lines.every((line) => columns.every((c) => !takesInput(c, line, context) || isRefusedCell(c, line, context)));
  return (
    <p className="px-1 text-xs text-muted-foreground" data-testid="line-items-refused-columns">
      {all
        ? t('grid.readOnlyReason.noPermission', { defaultValue: 'You don\'t have permission to edit these records.' })
        : t('fields.grid.refusedColumns', {
            columns: refused.map((c) => c.label || c.name).join(t('validation.formInvalidJoiner', { defaultValue: ', ' })),
            defaultValue: 'You don’t have permission to edit: {{columns}}.',
          })}
    </p>
  );
}
