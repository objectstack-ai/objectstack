/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What an approval request changed, each field as "before → requested"
 * (objectstack#40400, part of the maintainer's option A, 「A」 2026-12-08).
 *
 * Two faces:
 *
 * - {@link ChangedFieldsCard}: on the request's page, above the "As
 *   submitted" card, one row per changed field.
 * - {@link ChangedFieldLine}: in an inbox row, the first changed field and
 *   how many more there are.
 *
 * ## Where the two values come from
 *
 * Both come from what the request itself holds (ADR-0019 R3, objectstack#40399),
 * never from the record as it reads now:
 *
 * - the prior value is the request's `prior_values`: for each field the save
 *   that started the approval changed, the value it held before that save;
 * - the requested value is the request's `opening_reading` (the record as this
 *   request opened), else its `payload` (the record as submitted).
 *
 * `prior_values` is served narrowed per reader, as the snapshot is. `null`
 * (no update started the run: a create, a manual submit), absent (not
 * recorded, or withheld from this reader) and `{}` all draw nothing. Which
 * fields are listed, and in which order, is `changedFieldsOf` in
 * `./changedFieldsPlan`.
 *
 * ## How a value is drawn
 *
 * On the request page each value goes through the record page's own cell for
 * its type ({@link FieldFace}): a percent as a percent, a currency with its
 * symbol, an option as its label. Only the fields the "As submitted" card
 * draws for this reader are listed. Where the object's definition is withheld
 * from the reader, the values are drawn as text, as that card draws them.
 *
 * An inbox row has the same choice: through the field's cell when the
 * object's definition answers, else as text under the label the service sent
 * (`payload_labels`).
 *
 * Module-internal: nothing re-exports it from the package entry.
 */

import * as React from 'react';
import { EmptyValue, cn } from '@object-ui/components';
import { quantityUnitReadField } from '@object-ui/core';
import { useSafeFieldLabel } from '@object-ui/i18n';
import { useMetadataItem, useObjectTranslation } from '@object-ui/react';
import { ArrowRight } from 'lucide-react';
import { changedFieldsOf, type ChangedField, type ChangedFieldsSource } from './changedFieldsPlan.js';
import { FieldFace, isBlank, servedValueText } from './submittedFieldFace.js';
import type { SubmittedRecordModel } from './SubmittedRecord.js';
import { submittedValues, valuesDiffer, type FieldDef, type FieldDefs } from './submittedRecordPlan.js';

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The field types an inbox row draws through the field's cell. A row is one
 * button, so a type whose cell may draw a link or a control (a reference, a
 * file, an image) is drawn as text there.
 */
const INLINE_CELL_TYPES: ReadonlySet<string> = new Set([
  'text', 'textarea', 'email', 'phone', 'url', 'number', 'currency', 'percent', 'rating',
  'select', 'multiselect', 'radio', 'checkboxes', 'boolean', 'toggle', 'date', 'datetime', 'time',
]);

/** One value of a changed field, through the field's cell, or as text with no definition. */
function ChangedValue({ objectName, fields, fieldKey, value, record }: {
  objectName: string;
  fields: FieldDefs | null;
  fieldKey: string;
  value: unknown;
  record: Record<string, unknown>;
}) {
  if (isBlank(value)) return <EmptyValue />;
  const def = fields?.[fieldKey];
  if (!fields || !def) return <>{servedValueText(value)}</>;
  return (
    <FieldFace
      objectName={objectName}
      def={{ ...(def as FieldDef), name: fieldKey }}
      value={value}
      record={record}
      fields={fields}
    />
  );
}

/**
 * A request row, with the round it opened at (1 when the server names none) and
 * the prior values it names as first read at a send-back.
 */
type ChangedRequest = ChangedFieldsSource & { round?: unknown; prior_values_from_send_back?: unknown };

/**
 * The record as it stood before the save that started the approval, as far as
 * the request shows it: the row an old value is drawn against. An old quantity
 * takes its unit from this row, and an old deadline is judged by its state.
 *
 * It is the save's own record (`payload`) with the prior values put back. A
 * prior value the request names as read at a send-back
 * (`prior_values_from_send_back`, objectstack#45266) is not put back: the save
 * left that field alone, so `payload` holds what it was before the save.
 *
 * The unit is left out of the row where it is not known to be the old number's
 * own, and the number then stands alone:
 *
 * - The old number was itself read at a send-back, and is not the submitted
 *   one: a step wrote it in between, and may have written its unit too.
 * - The request does not say which prior values came from a send-back (it was
 *   opened before requests recorded that). The unit then stands only where the
 *   request shows no change to it after the save, and, after a revision, where
 *   it is no prior value.
 *
 * ⛔ Never fill the unit from another reading: a unit from the wrong one makes
 * the old number wrong. Every other field stays in the row.
 *
 * A field this reader may not read is in none of the answers, so it is not here.
 */
function recordBefore(
  request: ChangedRequest,
  requested: Record<string, unknown>,
  key: string,
  def: FieldDef | undefined,
): Record<string, unknown> {
  const payload = isPlainObject(request.payload) ? request.payload : {};
  const prior = isPlainObject(request.prior_values) ? request.prior_values : {};
  const names = request.prior_values_from_send_back;
  const readAtSendBack = Array.isArray(names) ? new Set<unknown>(names) : undefined;
  const before: Record<string, unknown> = { ...payload };
  for (const [field, value] of Object.entries(prior)) if (!readAtSendBack?.has(field)) before[field] = value;

  const unitField = quantityUnitReadField(def);
  if (unitField === undefined) return before;
  const same = (field: string, a: Record<string, unknown>, b: Record<string, unknown>) =>
    field in a && field in b && !valuesDiffer(undefined, a[field], b[field]);
  const revised = typeof request.round === 'number' && request.round > 1;
  const unitIsItsOwn = readAtSendBack
    ? !readAtSendBack.has(key) || same(key, prior, payload)
    : same(unitField, payload, requested) && !(revised && unitField in prior);
  if (!unitIsItsOwn) delete before[unitField];
  return before;
}

/**
 * The request page's "Changed in this request" card: one row per field the
 * request changed, before and requested. Nothing when it changed none.
 */
export function ChangedFieldsCard({ model, request, className }: {
  model: SubmittedRecordModel;
  request: ChangedRequest;
  className?: string;
}) {
  const { t } = useObjectTranslation();
  const { fieldLabel } = useSafeFieldLabel();
  const headingId = React.useId();
  const order = React.useMemo(
    () => [
      ...model.plan.sections.flatMap((s) => s.fields.map((f) => f.key)),
      ...model.plan.attachments.map((f) => f.key),
    ],
    [model],
  );
  const changed = React.useMemo(() => {
    const drawn = new Set(order);
    return changedFieldsOf(request, { order, fields: model.objectDef.fields, drawable: (key) => drawn.has(key) });
  }, [request, order, model]);
  if (changed.length === 0 || model.noFieldAccess) return null;

  const tr = (key: string, defaultValue: string) => String(t(`approvalsInbox.${key}`, { defaultValue }));
  const fields = model.face === 'declared' ? model.objectDef.fields : null;
  // The model's snapshot is the record as this request opened, over the submitted one.
  const requested = model.snapshot;
  const labelOf = (key: string) => {
    const declared = model.objectDef.fields[key]?.label;
    const fallback = typeof declared === 'string' && declared !== '' ? declared : key;
    return model.face === 'declared' ? fieldLabel(model.objectName, key, fallback) : fallback;
  };
  // A reference the service named is drawn by that name, when the requested value is the submitted one.
  const requestedFace = (field: ChangedField) => {
    const named = model.display?.[field.key];
    if (named && !isBlank(field.requested) && servedValueText(field.requested) === servedValueText(model.snapshot[field.key])) {
      return <>{named}</>;
    }
    return <ChangedValue objectName={model.objectName} fields={fields} fieldKey={field.key} value={field.requested} record={requested} />;
  };

  return (
    <section
      className={cn('@container rounded-lg border bg-card', className)}
      aria-labelledby={headingId}
      data-testid="changed-fields"
    >
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <h3 id={headingId} className="text-sm font-medium">{tr('changedFieldsTitle', 'Changed in this request')}</h3>
        <span className="rounded-full bg-muted px-1.5 text-xs leading-5 text-muted-foreground" data-testid="changed-fields-count">
          {changed.length}
        </span>
      </div>
      <div
        className="hidden gap-x-4 px-4 pb-1 pt-2 text-xs text-muted-foreground @md:grid @md:grid-cols-[minmax(7rem,1fr)_minmax(0,2fr)_1rem_minmax(0,3fr)]"
        aria-hidden
      >
        <span />
        <span className="text-end">{tr('changedFieldsBefore', 'Before')}</span>
        <span />
        <span>{tr('changedFieldsRequested', 'Requested')}</span>
      </div>
      <dl className="divide-y text-sm">
        {changed.map((field) => (
          <div
            key={field.key}
            className="grid grid-cols-1 gap-x-4 gap-y-1 px-4 py-2.5 @md:grid-cols-[minmax(7rem,1fr)_minmax(0,2fr)_1rem_minmax(0,3fr)] @md:items-baseline"
            data-changed-field={field.key}
          >
            <dt className="text-xs text-muted-foreground">{labelOf(field.key)}</dt>
            <dd className="contents">
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 @md:contents">
                <span className="min-w-0 break-words text-muted-foreground @md:text-end" data-changed-before>
                  <span className="sr-only">{tr('changedFieldsBefore', 'Before')}: </span>
                  <ChangedValue objectName={model.objectName} fields={fields} fieldKey={field.key} value={field.prior} record={recordBefore(request, requested, field.key, fields?.[field.key])} />
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 self-center text-muted-foreground" aria-hidden />
                <span className="min-w-0 break-words font-medium" data-changed-requested>
                  <span className="sr-only">{tr('changedFieldsRequested', 'Requested')}: </span>
                  {requestedFace(field)}
                </span>
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * An inbox row's line: the request's first changed field, before and
 * requested, and how many more it changed. Nothing when it changed none.
 */
export function ChangedFieldLine({ request, className }: {
  request: ChangedRequest & { object_name?: unknown; payload_labels?: unknown };
  className?: string;
}) {
  const { t } = useObjectTranslation();
  const { fieldLabel } = useSafeFieldLabel();
  const objectName = typeof request.object_name === 'string' && request.object_name !== '' ? request.object_name : null;
  const hasSet = isPlainObject(request.prior_values) && Object.keys(request.prior_values).length > 0;
  const { item } = useMetadataItem('object', hasSet ? objectName : null);
  const def = isPlainObject(item) && (item.name === undefined || item.name === objectName) && isPlainObject(item.fields)
    ? (item.fields as FieldDefs)
    : null;
  // The definition the cells are drawn through: only the types drawn inline.
  const inline = React.useMemo(() => {
    if (!def) return null;
    const out: Record<string, FieldDef | undefined> = {};
    for (const [key, field] of Object.entries(def)) {
      if (INLINE_CELL_TYPES.has(String(field?.type))) out[key] = field;
    }
    return out as FieldDefs;
  }, [def]);
  const changed = React.useMemo(
    () => changedFieldsOf(request, def ? { order: Object.keys(def), fields: def, drawable: (key) => !def[key]?.hidden } : {}),
    [request, def],
  );
  if (!objectName || changed.length === 0) return null;
  const first = changed[0];
  const labels = isPlainObject(request.payload_labels) ? request.payload_labels : {};
  const served = typeof labels[first.key] === 'string' && labels[first.key] !== '' ? String(labels[first.key]) : first.key;
  const declared = def?.[first.key]?.label;
  const label = def ? fieldLabel(objectName, first.key, typeof declared === 'string' && declared !== '' ? declared : served) : served;
  const requested = submittedValues(isPlainObject(request.payload) ? request.payload : {}, request.opening_reading);
  const before = recordBefore(request, requested, first.key, def?.[first.key]);
  const more = changed.length - 1;
  return (
    <span
      className={cn('flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs', className)}
      data-testid="inbox-changed-field"
      data-changed-field={first.key}
    >
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-muted-foreground" data-changed-before>
        <span className="sr-only">{String(t('approvalsInbox.changedFieldsBefore', { defaultValue: 'Before' }))}: </span>
        <ChangedValue objectName={objectName} fields={inline} fieldKey={first.key} value={first.prior} record={before} />
      </span>
      <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 truncate font-medium text-foreground" data-changed-requested>
        <span className="sr-only">{String(t('approvalsInbox.changedFieldsRequested', { defaultValue: 'Requested' }))}: </span>
        <ChangedValue objectName={objectName} fields={inline} fieldKey={first.key} value={first.requested} record={requested} />
      </span>
      {more > 0 && (
        <span className="text-muted-foreground" data-testid="inbox-changed-field-more">
          {String(t('approvalsInbox.changedFieldsMore', { defaultValue: '· {{count}} more changes', count: more }))}
        </span>
      )}
    </span>
  );
}
