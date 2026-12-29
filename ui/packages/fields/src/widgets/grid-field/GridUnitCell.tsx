/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { declaresUnitCode, type UnitPickerOption } from '@object-ui/core';
import type { GridColumn } from '../GridField.js';
import { GridPanelCell } from '../gridCellPanels.js';
import { UnitCodeField, UnitCodeList, useUnitCodeOptions } from '../UnitCodeField.js';

/** The unit code field a text column stands for, as the unit faces read one. */
export interface GridUnitField {
  name: string;
  type: 'text';
  unitConfig: unknown;
}

/**
 * `c`'s unit code field, when its host carried one onto the column
 * (`@object-ui/plugin-form`'s column derivation; the spec's inline column
 * declares no `unitConfig`), else `undefined`.
 */
export function unitCodeFieldOf(c: GridColumn): GridUnitField | undefined {
  const { unitConfig } = c as { unitConfig?: unknown };
  if (unitConfig === undefined || (c.type ?? 'text') !== 'text') return undefined;
  const field: GridUnitField = { name: c.name, type: 'text', unitConfig };
  return declaresUnitCode(field) ? field : undefined;
}

/**
 * The code pasted text names: a code as it is stored, else the one unit whose
 * code or name is that text in another letter case. Text that names no unit,
 * or several, is `undefined`: the platform never guesses a unit.
 */
function pastedUnitCode(options: readonly UnitPickerOption[], text: string): string | undefined {
  if (options.some((o) => o.code === text)) return text;
  const needle = text.toLocaleLowerCase();
  const named = options.filter((o) => o.code.toLocaleLowerCase() === needle || o.label.toLocaleLowerCase() === needle);
  return named.length === 1 ? named[0].code : undefined;
}

/**
 * The line grid's unit cell (objectstack#44333): the closed cell shows the
 * unit's name, and the record form's own list (`UnitCodeList`) opens under it
 * on a click, Enter or a typed letter, which starts the search. A pick writes
 * the code and hands the focus back to the cell, so Tab goes on. A code the
 * list does not offer (a unit retired since, or unknown) stays shown until
 * another is picked.
 */
export function GridUnitCell({
  field,
  value,
  row,
  onWrite,
  ...cell
}: {
  field: GridUnitField;
  value: unknown;
  row: Record<string, unknown>;
  onWrite: (code: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  label: string;
  onNavKeyDown: (e: React.KeyboardEvent) => void;
  'data-cell': string;
}) {
  const options = useUnitCodeOptions(!cell.disabled, field, row);
  const current = typeof value === 'string' && value !== '' ? value : undefined;
  return (
    <GridPanelCell<string | undefined>
      {...cell}
      value={current}
      onWrite={(code) => code !== undefined && onWrite(code)}
      display={
        current === undefined ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="truncate">
            <UnitCodeField value={current} onChange={() => {}} readonly field={field as any} dependentValues={row} />
          </span>
        )
      }
      onPasteText={(text) => {
        const code = pastedUnitCode(options(), text);
        if (code === undefined) return false;
        onWrite(code);
        return true;
      }}
      panelTestId="line-items-unit-panel"
    >
      {({ setDraft, commit, initialQuery }) => (
        <UnitCodeList
          options={options()}
          current={current}
          initialQuery={initialQuery}
          onPick={(code) => {
            setDraft(code);
            commit();
          }}
        />
      )}
    </GridPanelCell>
  );
}
