// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39711 — a field group's column count (`fieldGroups[].columns`,
 * `@objectstack/spec`'s `ObjectFieldGroupSchema.columns`: 1 or 2, no default),
 * as the field-layout designer reads and writes it.
 *
 * The designer's canvas draws a group the way the record page draws it, so an
 * admin sees on the canvas the columns the page will show:
 *  - a declared count is drawn as declared (its container still narrows to one
 *    column, as the page's does);
 *  - a group that declares none is drawn in one column, the field list the
 *    record page shows wherever its details sit beside other tabs.
 *
 * The control writes the key or takes it off: "Auto" removes it, so the page
 * keeps its own choice. Shown in the canvas's section header (Studio and
 * design mode) and in Studio's group inspector.
 */

import * as React from 'react';
import { cn } from '@object-ui/components';
import { t } from '../metadata-admin/i18n.js';

/** A group's declared column count. */
export type GroupColumns = 1 | 2;

/** The declared count on a stored group, or `undefined` when it declares none (or a value the parse refuses). */
export function readGroupColumns(group: { columns?: unknown } | undefined): GroupColumns | undefined {
  const value = group?.columns;
  return value === 1 || value === 2 ? value : undefined;
}

/** How many columns the canvas draws a group in: its declared count, else one (the record page's field list). */
export function canvasGroupColumns(declared: GroupColumns | undefined): GroupColumns {
  return declared ?? 1;
}

/** The control's three choices: `undefined` is "Auto" (the key taken off). */
export const GROUP_COLUMNS_CHOICES: ReadonlyArray<{ value: GroupColumns | undefined; labelKey: string }> = [
  { value: undefined, labelKey: 'engine.studio.designer.group.columnsAuto' },
  { value: 1, labelKey: 'engine.studio.designer.group.columnsOne' },
  { value: 2, labelKey: 'engine.studio.designer.group.columnsTwo' },
];

/** The inspector select's value spelling: `''` is "Auto". */
export function groupColumnsSelectValue(declared: GroupColumns | undefined): string {
  return declared === undefined ? '' : String(declared);
}

/** The inspector select's value read back. */
export function groupColumnsFromSelect(value: string): GroupColumns | undefined {
  return value === '1' ? 1 : value === '2' ? 2 : undefined;
}

/**
 * The compact control in a canvas section's header: three toggle buttons in a
 * labelled group, the current choice pressed.
 */
export function GroupColumnsControl({
  value,
  onChange,
  locale,
  testId,
}: {
  value: GroupColumns | undefined;
  onChange: (next: GroupColumns | undefined) => void;
  locale?: string;
  testId?: string;
}): React.ReactElement {
  return (
    <div
      role="group"
      aria-label={t('engine.studio.designer.group.columnsOnRecordPage', locale)}
      title={t('engine.studio.designer.group.columnsOnRecordPageHint', locale)}
      data-testid={testId}
      className="mx-1 inline-flex h-7 items-center rounded-md border p-0.5"
    >
      {GROUP_COLUMNS_CHOICES.map((choice) => {
        const pressed = choice.value === value;
        return (
          <button
            key={choice.labelKey}
            type="button"
            aria-pressed={pressed}
            data-columns={choice.value ?? 'auto'}
            onClick={() => {
              if (!pressed) onChange(choice.value);
            }}
            className={cn(
              'h-6 rounded px-1.5 text-[11px] leading-none',
              pressed ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t(choice.labelKey, locale)}
          </button>
        );
      })}
    </div>
  );
}
