// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * SharedRecordFields — the read-only field list a share link to a non-chat
 * record renders (objectstack#26767), in place of the raw JSON dump it showed.
 *
 * What it draws from is exactly what the resolve answer carries: the record's
 * own keys, after the server stripped the link's redacted fields. ⛔ It never
 * adds a key the record does not carry, and never fetches anything to widen it.
 *
 * Labels and types come from the resolve answer's `fields` projection
 * (objectstack#27121), and from nowhere else. The one door to the object
 * schema, `GET /meta/object/:name`, refuses an anonymous caller, and this
 * page's visitor is anonymous by design (its requests carry no bearer token),
 * so the server projects the display facts of exactly the fields `record`
 * carries — a redacted field is absent from both. ⛔ Nothing here fetches.
 *
 * - The label is the field's authored `label`; a key with no `fields` entry
 *   (or an answer from a server that predates the projection) keeps the record
 *   key humanized.
 * - The value goes through the record detail view's own read-only cell
 *   renderer for its type, but only a renderer measured to draw from the value
 *   and the projected field alone: see {@link NO_FETCH_CELL_RENDERERS}.
 * - A quantity shows its unit by name, and a field that holds a unit code shows
 *   that name in place of the code (objectstack#45179). The server names the
 *   unit in the projection (`unit`), as this visitor may read neither the
 *   organization's units nor the platform's translated names. A quantity whose
 *   unit the link hides carries no `unit`, and shows the number alone.
 * - Every other value is formatted by its JSON shape: an ISO date or date-time
 *   string through the console's one date-display path, a number through its
 *   one number-display path, a boolean as Yes / No (the detail view's
 *   read-only word), and an array or object as short text — never raw JSON.
 * - A lookup, master-detail or user value is the stored id of ANOTHER record
 *   (a user field's is a `sys_user` id), and neither that id nor the target's
 *   name is anything the visitor should read: a filled one shows a neutral,
 *   localized "Linked record" ("Linked user" for a user field) and an empty
 *   one the empty face. Which field is one is read from the type the
 *   projection serves, never guessed from the value's shape; nothing reads the
 *   target.
 *
 * Which keys are listed follows the record page's own body rule
 * (objectstack#33346), read from the same two sources it reads
 * (`record-detail-system-fields.ts`, `@object-ui/app-shell`): the framework's
 * system columns (`FIELD_GROUP_SYSTEM_FIELDS`, `@objectstack/spec/data`) and
 * the audit-provenance columns (`AUDIT_FIELD_NAMES`, `@object-ui/types`) are
 * never listed, and — when the answer carries the `fields` projection — only
 * a key the object declares is, as the record page lists only the object's
 * declared fields. A key with no projection entry (the record's `id`, an
 * injected column the schema does not declare) therefore stays off the page,
 * and so does a field the projection marks `hidden` (objectstack#33552) —
 * the record panel's own rule (`RecordDetailPanel`, `@object-ui/plugin-detail`),
 * which leaves off every field its schema declares hidden.
 * An answer with no projection (a server that predates it) or an empty one
 * (the server could not read the schema) keeps every non-system key,
 * labelled from the key.
 */

import type * as React from 'react';
import { EmptyValue } from '@object-ui/components';
import { formatDate, formatDateTime, formatDisplayNumber, humanizeLabel, nullLabelOf } from '@object-ui/core';
import {
  CurrencyCellRenderer,
  getCellRenderer,
  QuantityFace,
  SelectCellRenderer,
  type CellRendererProps,
} from '@object-ui/fields';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { AUDIT_FIELD_NAMES, type FieldMetadata } from '@object-ui/types';
import { FIELD_GROUP_SYSTEM_FIELDS, standardUnitOf } from '@objectstack/spec/browser-safe';
import type { SharedFieldDisplay } from './shared-record-shape';

/** An empty value's face — the date-display path's own placeholder. */
const EMPTY = '—';

/** How deep a nested value is spelled out before it is elided. */
const MAX_DEPTH = 2;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

type Translate = ReturnType<typeof useObjectTranslation>['t'];

function formatString(value: string, locale: string): string {
  if (value === '') return EMPTY;
  if (DATE_ONLY.test(value)) {
    const text = formatDate(value, undefined, { locale });
    return text === EMPTY ? value : text;
  }
  if (DATE_TIME.test(value)) {
    const text = formatDateTime(value, { locale });
    return text === EMPTY ? value : text;
  }
  return value;
}

/** One value as display text, by its JSON shape. */
function formatValue(value: unknown, locale: string, t: Translate, depth = 0): string {
  if (value === null || value === undefined) return EMPTY;
  if (typeof value === 'string') return formatString(value, locale);
  if (typeof value === 'number') return Number.isFinite(value) ? formatDisplayNumber(value, { locale }) : String(value);
  if (typeof value === 'boolean') {
    return value ? t('common.yes', { defaultValue: 'Yes' }) : t('common.no', { defaultValue: 'No' });
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return EMPTY;
    if (depth >= MAX_DEPTH) return '…';
    return value.map((item) => formatValue(item, locale, t, depth + 1)).join(', ');
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return EMPTY;
    if (depth >= MAX_DEPTH) return '…';
    return entries.map(([k, v]) => `${humanizeLabel(k)}: ${formatValue(v, locale, t, depth + 1)}`).join('; ');
  }
  return String(value);
}

/**
 * The detail view's read-only cell renderers this page may draw with — matched
 * by renderer IDENTITY, the way the detail view matches its own boolean and
 * text faces, so a host that registered its own face for a type (one that may
 * read records) is never picked up here.
 *
 * Each was read for what it touches: `SelectCellRenderer` draws the option's
 * authored label and colour from `field.options`; `CurrencyCellRenderer`
 * resolves its code with `resolveFieldCurrency` from the field's
 * `currencyConfig` and the tenant default the localization context holds
 * (none on this page) — and, for a `record`-mode amount, from the record's own
 * code field, which it reads off `dependentValues` (the shared record itself). Neither fetches. ⛔ Never add `LookupCellRenderer` or
 * `UserCellRenderer`: both read the referenced record through the data source,
 * which an anonymous visitor cannot.
 */
const NO_FETCH_CELL_RENDERERS: ReadonlySet<React.FC<CellRendererProps>> = new Set([
  SelectCellRenderer,
  CurrencyCellRenderer,
]);

/**
 * The field types whose value is the stored id of another record, as the
 * projection serves `type`; a `user` field's is a `sys_user` id. The value
 * never reaches the page as text.
 */
const RECORD_REFERENCE_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail', 'user']);

function isRecordReference(field: SharedFieldDisplay | undefined): boolean {
  return !!field?.type && RECORD_REFERENCE_TYPES.has(field.type);
}

/** The neutral face of a filled reference: a person for a user field, a record otherwise. */
function referencePlaceholder(field: SharedFieldDisplay | undefined, t: Translate): string {
  return field?.type === 'user'
    ? t('sharedRecord.linkedUser', { defaultValue: 'Linked user' })
    : t('sharedRecord.linkedRecord', { defaultValue: 'Linked record' });
}

/** A value with nothing in it: no id was stored, so there is no link to name. */
function isEmptyValue(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
}

/** The detail view's renderer for `field`'s type, when it is one this page may use. */
function noFetchRendererOf(field: SharedFieldDisplay | undefined): React.FC<CellRendererProps> | undefined {
  if (!field?.type) return undefined;
  const renderer = getCellRenderer(field.type);
  return NO_FETCH_CELL_RENDERERS.has(renderer) ? renderer : undefined;
}

/**
 * The face of a value whose unit the projection names, or `undefined` when it
 * names none (or the value is no number: an empty or a masked one).
 */
function unitFaceOf(name: string, value: unknown, field: SharedFieldDisplay | undefined): React.ReactNode {
  const unit = field?.unit;
  if (!unit || isEmptyValue(value)) return undefined;
  if (field.type === 'text') return unit.label ?? unit.code;
  // A driver may answer a decimal column as text.
  const quantity = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) return undefined;
  return (
    <QuantityFace
      value={quantity}
      field={{ name, ...field } as unknown as FieldMetadata}
      unit={{ ...unit, standard: standardUnitOf(unit.code) !== undefined }}
    />
  );
}

export interface SharedRecordFieldsProps {
  /** The record as the resolve answer carried it, redacted fields already stripped. */
  record: Record<string, unknown>;
  /** The resolve answer's display projection, keyed by field name; absent from an older server. */
  fields?: Record<string, SharedFieldDisplay>;
}

export function SharedRecordFields({ record, fields }: SharedRecordFieldsProps) {
  const { t } = useObjectTranslation();
  const locale = useDisplayLocale();
  // objectstack#33346 — the record page's body rule: no system or audit
  // column, and only a declared field once the projection says which are. An
  // EMPTY projection is what the server answers when it could not read the
  // object's schema, so it says nothing about which keys are declared.
  const declaredOnly = fields !== undefined && Object.keys(fields).length > 0;
  const keys = Object.keys(record).filter(
    (key) =>
      !FIELD_GROUP_SYSTEM_FIELDS.has(key) &&
      !AUDIT_FIELD_NAMES.has(key) &&
      (!declaredOnly || Object.prototype.hasOwnProperty.call(fields, key)) &&
      fields?.[key]?.hidden !== true,
  );

  if (keys.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('common.noData', { defaultValue: 'No data' })}</p>;
  }

  const rows = (group: string[]) =>
    group.map((key) => {
      const field = fields?.[key];
      const Renderer = noFetchRendererOf(field);
      // The author's word for an empty amount, as the record page draws it.
      const nullWord = nullLabelOf(record[key], field);
      return (
        <div key={key} className="grid grid-cols-1 gap-1 py-2 sm:grid-cols-[minmax(8rem,1fr)_2fr] sm:gap-4">
          <dt className="text-xs font-medium text-muted-foreground">{field?.label || humanizeLabel(key)}</dt>
          <dd className="min-w-0 whitespace-pre-wrap break-words text-sm text-foreground">
            {nullWord !== undefined ? (
              <EmptyValue nullLabel={nullWord} />
            ) : isRecordReference(field) ? (
              isEmptyValue(record[key]) ? (
                EMPTY
              ) : (
                <span className="text-muted-foreground">{referencePlaceholder(field, t)}</span>
              )
            ) : Renderer ? (
              <Renderer
                value={record[key]}
                field={{ name: key, ...field } as unknown as FieldMetadata}
                // The shared record: a record-mode amount reads its currency
                // from the code field beside it (ADR-0144 D2).
                dependentValues={record}
              />
            ) : (
              (unitFaceOf(key, record[key], field) ?? formatValue(record[key], locale, t))
            )}
          </dd>
        </div>
      );
    });

  return (
    <div className="rounded-md border bg-card px-4">
      <dl className="divide-y">{rows(keys)}</dl>
    </div>
  );
}
