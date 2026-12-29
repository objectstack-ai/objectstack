/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The object's `highlightFields` (ADR-0085) as an ORDERED pick list.
 *
 * Order is the whole meaning of the key. The spec: "Ordered most-important
 * fields; first entry wins where only one fits. Drives default list and
 * related-list columns, cards, hover cards, previews and the record picker;
 * the default record page draws no strip from it." Each of those surfaces
 * takes the fields in this order, as many as it has room for. So the editor
 * is a list, not a chip cloud:
 *
 *  - each row can be dragged to a new place, or moved with the up / down
 *    buttons (the keyboard path; the drag has no keyboard equivalent) — the
 *    rows are the shared `OrderedRowList`, which `RelatedListsEditor` uses too;
 *  - fields are added at the end, from the object's visible fields not already
 *    picked, up to {@link HIGHLIGHT_FIELDS_MAX}.
 *
 * The row order is the one rendering of the list here: no surface preview is
 * drawn, since no single surface shows the list the way every other does.
 *
 * Removing the last field removes the key: an empty list and an absent key
 * would both read "not declared" here, and only the absent key says it.
 */

import React from 'react';
import type { FieldEntry } from '../metadata-admin/previews/object-fields-io.js';
import { moveArray } from '../metadata-admin/inspectors/_shared.js';
import { OrderedRowList } from './OrderedRowList.js';
import { t, tFormat, type SupportedLocale } from '../metadata-admin/i18n.js';

/**
 * How many highlight fields the editor offers. The surfaces that read the key
 * show a handful of facts at a glance, each taking as many as fit; six is the
 * ruled ceiling for authoring here.
 * A stored list that is already longer is shown whole and never truncated.
 */
export const HIGHLIGHT_FIELDS_MAX = 6;

function labelOf(fields: readonly FieldEntry[], name: string): string {
  const def = fields.find((e) => e.name === name)?.def;
  return typeof def?.label === 'string' && def.label ? def.label : name;
}

export function HighlightFieldsEditor({
  value,
  fields,
  onChange,
  disabled,
  locale,
  renderAdd,
}: {
  /** The stored list, in order. */
  value: string[];
  /** The object's fields (labels for the rows). */
  fields: readonly FieldEntry[];
  /** The next list; `undefined` removes the key. */
  onChange: (next: string[] | undefined) => void;
  disabled?: boolean;
  locale?: SupportedLocale;
  /** The host's "add field" picker, offered while the list is under the cap. */
  renderAdd?: () => React.ReactNode;
}) {
  const write = (next: string[]) => onChange(next.length > 0 ? next : undefined);
  const atCap = value.length >= HIGHLIGHT_FIELDS_MAX;

  return (
    <div className="space-y-1.5" data-testid="highlight-fields-editor">
      <OrderedRowList
        items={value}
        ariaLabel={t('engine.studio.settings.highlightFields', locale)}
        rowTestId={(name) => `highlight-row-${name}`}
        renderRow={(name) => (
          <>
            {labelOf(fields, name)}
            <span className="ms-1 [unicode-bidi:isolate] font-mono text-[10px] text-muted-foreground">{name}</span>
          </>
        )}
        onMove={(from, to) => write(moveArray(value, from, to))}
        onRemove={(name) => write(value.filter((x) => x !== name))}
        removeLabel={(name) => tFormat('engine.studio.settings.removeField', locale, { field: name })}
        disabled={disabled}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        {!disabled && !atCap && renderAdd?.()}
        {atCap && (
          <span className="text-[11px] text-muted-foreground" data-testid="highlight-max-note">
            {tFormat('engine.studio.settings.highlightMax', locale, { max: HIGHLIGHT_FIELDS_MAX })}
          </span>
        )}
        {value.length === 0 && (
          <span className="text-[11px] text-muted-foreground">{t('engine.studio.settings.undeclared', locale)}</span>
        )}
      </div>
    </div>
  );
}
