/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { formatDate, formatDateTime, toDisplayDate } from '@object-ui/core';
import { formatDisplayNumber, resolveFieldCurrency, useDisplayLocale, useLocalization, useObjectTranslation } from '@object-ui/i18n';
import { useSafeFieldLabel } from '@object-ui/react';
import type { FieldChangeEntry } from '@object-ui/types';
import type { ActivityFieldChange } from './renderers/recordActivityFeed';
import { fieldValuePlainText } from './renderers/fieldValuePlainText';
import { useDetailTranslation } from './useDetailTranslation';

/**
 * A `date` / `datetime` side as the server stores it: an ISO date, or an ISO
 * date and time. Only that shape is re-drawn. A side its caller already wrote
 * for the reader (the record page's audit history hands `4.3.2020` in `de-CH`)
 * stays as written: `Date`'s parser reads such text month-first, so it would
 * name another day.
 */
const STORED_DATE_SHAPE = /^\d{4}-\d{2}-\d{2}(?:$|[T ]\d{2}:\d{2})/;

/** A money side as the server stores it: a plain number. A side already written for the reader stays as written. */
const STORED_NUMBER_SHAPE = /^-?\d+(?:\.\d+)?$/;

/** The stored amount of a money side; `undefined` where the side holds none, or was already written for the reader. */
function storedAmount(stored: unknown): number | undefined {
  return typeof stored === 'number' || (typeof stored === 'string' && STORED_NUMBER_SHAPE.test(stored)) ? Number(stored) : undefined;
}

/** The option types that hold several values; a `select` does with `multiple`. */
const SEVERAL_OPTIONS_TYPES: ReadonlySet<unknown> = new Set(['multiselect', 'checkboxes']);

interface ObjectSchemaFields {
  fields?: Record<string, { label?: unknown; type?: unknown; multiple?: unknown; options?: Array<{ value?: unknown; label?: unknown }> }>;
}

/** The money face of a stored amount: the currency's own decimals, or the stored ones where no currency is known. */
function moneyText(amount: number, currency: string | undefined, locale: string | undefined): string {
  const plain = () => formatDisplayNumber(amount, { locale, minimumFractionDigits: 2, maximumFractionDigits: 20 });
  if (!currency) return plain();
  try {
    return formatDisplayNumber(amount, { locale, currency });
  } catch {
    // A code `Intl` refuses: the amount, with the code as given beside it.
    return `${currency} ${plain()}`;
  }
}

/** Right to left, a side keeps its place beside the arrow whatever script it is written in (U+2068, U+2069). */
const isolated = (text: string): string => `\u2068${text}\u2069`;

/**
 * How the record page words one changed field (objectstack#36290): its label,
 * and each side of the change as this reader reads it. One reading for every
 * surface that draws a change, the activity stream's lines and a field's
 * change-history card, so the two cannot word the same change apart.
 *
 * - The label: the object's field label through the translated `fieldLabel`
 *   the record's own sections use; the machine name where no schema names it.
 * - A side, `null` when it is empty: an option by the field's option label in
 *   the reader's language (the served text, the label the writer read, when
 *   the field declares none for it), several options by each one's label, an
 *   amount of money in its field's currency (as stored where the currency's
 *   decimals would draw both sides alike), a yes/no by the pack's word, a
 *   `markdown` / `html` / `richtext` value by its plain text
 *   (`fieldValuePlainText`, objectstack#40112), a `date` / `datetime` value by
 *   the face the record page's own cell draws it with in the display locale
 *   (`formatDate` with the year, `formatDateTime` compact; a side that is not
 *   a stored ISO value, {@link STORED_DATE_SHAPE}, stays as served), anything
 *   else by its served text.
 * - A whole line, `Label: old → new` with an empty side as the pack's word for
 *   empty (`←` in a right-to-left language): the record page's stream entry and the workbench home feed draw a
 *   change with this one composition. `fitSide` cuts a non-empty side for a
 *   surface with less room (the home feed); absent, each side is whole.
 */
export function useFieldChangeWording(objectName: string | undefined, objectSchema: unknown) {
  const { t } = useDetailTranslation();
  const { fieldLabel, fieldOptionLabel } = useSafeFieldLabel();
  const locale = useDisplayLocale();
  const { currency: tenantCurrency } = useLocalization();
  const { direction } = useObjectTranslation();
  const fields = (objectSchema as ObjectSchemaFields | undefined)?.fields;

  const labelOfField = React.useCallback(
    (name: string): string => {
      const def = fields?.[name];
      const authored = typeof def?.label === 'string' && def.label ? def.label : name;
      return objectName ? fieldLabel(objectName, name, authored) : authored;
    },
    [objectName, fields, fieldLabel],
  );

  const changeSideText = React.useCallback(
    (change: FieldChangeEntry, side: 'old' | 'new'): string | null => {
      const facts = change as ActivityFieldChange;
      const option = side === 'old' ? facts.oldOption : facts.newOption;
      const value = side === 'old' ? change.oldValue : change.newValue;
      const display = side === 'old' ? change.oldDisplayValue : change.newDisplayValue;
      if (option !== undefined) {
        const options = fields?.[change.field]?.options;
        const declared = Array.isArray(options) ? options.find((o) => String(o?.value) === option) : undefined;
        const authored = typeof declared?.label === 'string' && declared.label ? declared.label : (display ?? option);
        return objectName ? fieldOptionLabel(objectName, change.field, option, authored) : authored;
      }
      const type = fields?.[change.field]?.type;
      const def = fields?.[change.field];
      const stored = display !== undefined && display !== '' ? display : value;
      // Several options are served as their stored values, one comma between
      // them (`String` of the array). Named only when every part is declared:
      // an option that is gone, or a value with a comma in it, stays as served.
      if (Array.isArray(def?.options) && (SEVERAL_OPTIONS_TYPES.has(type) || def.multiple === true) && typeof stored === 'string') {
        const labels = stored.split(',').map((part) => {
          const declared = def.options?.find((o) => String(o?.value) === part);
          if (!declared) return null;
          const authored = typeof declared.label === 'string' && declared.label ? declared.label : part;
          return objectName ? fieldOptionLabel(objectName, change.field, part, authored) : authored;
        });
        if (labels.every((label) => label !== null)) return labels.join(', ');
      }
      const amount = type === 'currency' ? storedAmount(stored) : undefined;
      if (amount !== undefined) {
        const currency = resolveFieldCurrency(def as Parameters<typeof resolveFieldCurrency>[0], tenantCurrency);
        const text = moneyText(amount, currency, locale);
        // A change smaller than the currency's decimals would read as none
        // (`$10.10 → $10.10`): both sides are then drawn as stored.
        const otherDisplay = side === 'old' ? change.newDisplayValue : change.oldDisplayValue;
        const other = storedAmount(otherDisplay !== undefined && otherDisplay !== '' ? otherDisplay : side === 'old' ? change.newValue : change.oldValue);
        const readsAsNoChange = other !== undefined && other !== amount && moneyText(other, currency, locale) === text;
        return readsAsNoChange ? String(stored) : text;
      }
      if (type === 'date' || type === 'datetime') {
        const served = display !== undefined && display !== '' ? display : value;
        const readable = (typeof served === 'string' && STORED_DATE_SHAPE.test(served)) || typeof served === 'number';
        if (readable && !isNaN(toDisplayDate(served).getTime())) {
          // The record page section's faces: a date with its year, a datetime compact.
          return type === 'date'
            ? formatDate(served, undefined, { locale, alwaysShowYear: true })
            : formatDateTime(served, { style: 'compact', locale });
        }
      }
      if (display !== undefined && display !== '') {
        const text = fieldValuePlainText(display, fields?.[change.field]?.type);
        return text === '' ? null : text;
      }
      if (typeof value === 'boolean') {
        return value ? t('common.yes', { defaultValue: 'Yes' }) : t('common.no', { defaultValue: 'No' });
      }
      if (value === null || value === undefined || value === '') return null;
      const text = fieldValuePlainText(String(value), fields?.[change.field]?.type);
      return text === '' ? null : text;
    },
    [objectName, fields, fieldOptionLabel, locale, tenantCurrency, t],
  );

  const changeLineText = React.useCallback(
    (change: FieldChangeEntry, fitSide: (text: string) => string = (text) => text): string => {
      const label = t('detail.fieldChangeLabel', { field: change.fieldLabel || labelOfField(change.field) });
      const empty = t('detail.fieldChangeEmpty');
      const side = (which: 'old' | 'new') => {
        const text = changeSideText(change, which);
        return text === null ? empty : fitSide(text);
      };
      if (direction === 'rtl') return `${label} ${isolated(side('old'))} ← ${isolated(side('new'))}`;
      return `${label} ${side('old')} → ${side('new')}`;
    },
    [labelOfField, changeSideText, direction, t],
  );

  return { labelOfField, changeSideText, changeLineText };
}
