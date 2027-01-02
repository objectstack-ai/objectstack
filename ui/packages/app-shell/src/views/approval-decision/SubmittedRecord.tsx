/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The business record an approval request is about, drawn whole on the
 * request's page (objectstack#34588; maintainer 2026-11-17: 「审批页应该直接显示
 * 完整的记录；「动态」在最后」). It replaces the "As submitted" summary that drew
 * the amount and at most six fields (objectui#12483), so the approver no longer
 * leaves the page to read the rest of the record.
 *
 * Three faces, each drawn by the decision panel where the page puts it:
 *
 * - {@link SubmittedRecordCard}: every field the reader may read, in the
 *   sections and the order of the object's DEFAULT record page.
 * - {@link SubmittedChildTables}: the record's child tables, read-only; a row
 *   opens to read in a sheet.
 * - {@link SubmittedAttachmentsCard}: the record's attachment fields, in the
 *   page's right rail.
 *
 * ## The values are the submitted ones
 *
 * The values are the record as it was SUBMITTED for THIS request, served
 * redacted per reader. The row's `payload` is the run's start copy, kept at
 * rest as the evidence of the first submission (objectstack#10749) and the
 * same on every request of the run; its `opening_reading` is the stored record
 * as this request opened (ADR-0019 R3). At a later step, or at a later round
 * after a send-back and a resubmission, only the opening reading holds what
 * was submitted then (objectstack#40819). So each field the opening reading
 * holds is drawn from it and every other field from the snapshot
 * (`submittedValues` in `./submittedRecordPlan`), and a display name the
 * service resolved from the snapshot is dropped where the drawn value differs
 * from it (`submittedDisplay`). The card stays headed "As submitted"
 * (`approvalsInbox.snapshotAsSubmitted`, ruling record 6499914328 on
 * objectstack#27502): a submitted value never reads as the record's current
 * one.
 *
 * A field changed after this request opened is marked "Changed", with its current value
 * beside it. The current values come from ONE read of the record
 * (`findOne`, no params, the read the record page sends), re-read when the
 * record is invalidated on the data bus. A read that is refused, fails or finds
 * nothing marks nothing, and the card says the current record could not be
 * read; it never says why (the platform answers a record outside the reader's
 * rows with the same 404 it gives a deleted one). How two values compare is
 * `valuesDiffer` in `./submittedRecordPlan`.
 *
 * ## The layout is the object's default record page
 *
 * The sections are `deriveRecordDetailSections`, the one derivation every
 * surface that builds the object's default record page reads (objectui#12442):
 * the object's field groups in declared order, else the primary section and
 * "More details". A `{ group }` section is resolved through
 * `deriveFieldGroupDetailSections`, the resolved form `record:details` draws,
 * and headed through the same per-object `sectionLabel` convention. Every
 * section is drawn open: the approver decides on all of it, so a group
 * declared collapsed is not folded here, and a group's `visibleWhen` is not
 * evaluated (it judges the live record's state, not the submitted one).
 *
 * Each titled section is headed the way the default record page heads it
 * (objectstack#34707): the frameless face of plugin-detail's `DetailSection`
 * (a semibold foreground title with the group's icon over a hairline), which
 * that package does not export apart from the field rendering it owns, so
 * {@link SectionHeading} repeats its classes. The heading wraps instead of
 * truncating: an approver on a phone reads the whole group name. With two or
 * more titled sections a strip of section links (the form section navigation's
 * face, objectstack#34605) jumps to each heading.
 *
 * ## Which fields are drawn
 *
 * A field is drawn when the object declares it, it is not `hidden: true`, it
 * is not framework bookkeeping (`isSystemManagedField`), and at least one of
 * the two rows serves it to this reader. The service has already redacted the
 * snapshot per reader by field, and the data API serves the current row the
 * same way. Where the reader's permissions grant read of the object, both rows
 * also pass through `withoutDeniedFields` with the reader's field
 * permissions, as every surface that draws a whole row does (objectui#10594):
 * those verdicts are the ones the service applied. Where they grant no read of
 * the object, the read comes from the pending approval (see "Read through the
 * approval" below), every client field verdict on the object fails closed
 * only because the reader's permission sets do not name it, and the rows are
 * drawn as served. So a field the service withholds is never drawn, from
 * either row. A field whose value is empty is drawn with the empty
 * placeholder, or the field's own word for it (`nullLabel`, objectstack#46047),
 * so the reader sees that it was submitted empty.
 *
 * Each value is drawn through the record page's own cell for its type. A
 * reference the service resolved is drawn by `payload_display`, the name the
 * service read for this reader; any other reference through the lookup cell,
 * which names it the way the record page does. Long-form types span the row
 * (`isWideFieldType`, the record page's own rule).
 *
 * ## Child tables are current values
 *
 * The snapshot keeps the record's own row only (the card's 不做: no change to
 * the snapshot's storage). So the child tables are the record's CURRENT rows,
 * each headed with that fact. They are the object's owned children
 * (`master_detail`) and its body tables (lists a field group places), from
 * `deriveRelatedLists`, the record page's derivation, gated on the reader's
 * read of the child object. Each is the plugin's `RelatedList` with no New,
 * Add, edit, delete or row action: the request page never edits the record.
 * They are drawn only once the record itself read.
 *
 * ## A child row opens to read
 *
 * A child table shows a few columns, and the approver may need the rest of a
 * line to decide (objectstack#42481). A click on a row opens that row in a
 * sheet over the request, read-only: the row read in full (`findOne`, the
 * record page's read; the row as listed until it lands, or when it fails),
 * drawn in the child's default record page sections with the reader's field
 * permissions applied, the way this card draws the record itself, with no
 * edit, delete or action. Not the record drawer: the inbox embeds the request
 * with no drawer host, and the drawer draws the child's own page with its
 * actions. Closing the sheet leaves the request where it was.
 *
 * ## Read through the approval: the snapshot as served
 *
 * A pending approver routinely holds no read of the object they approve; the
 * approval is what lets them read it (the snapshot, and the record itself
 * while the step is pending). The reader's own permissions then answer no
 * read of the object, and every field verdict on it fails closed. Those
 * verdicts describe the data API's rule for the reader's permission sets, not
 * the approval's door, so they narrow nothing here (objectstack#39709): the
 * served definition draws the rows as the service served them, already
 * redacted by field for this reader.
 *
 * ## A withheld definition: the snapshot as served
 *
 * The service serves the snapshot redacted by FIELD and does not gate it on
 * the reader's read of the object (`payload-redaction.ts` in
 * plugin-approvals): an approver routinely has no read on the object they
 * approve, and the snapshot is how they see what they decide on. The object's
 * DEFINITION is withheld from such a reader (the platform answers a schema
 * read of an object the reader may not read as for a name that names no
 * object). So when the definition is withheld while the reader's permissions
 * deny reading the object, the card draws the snapshot as served
 * (objectstack#39406): one untitled section, each served key under the label
 * the service sent for it (`payload_labels`), each value as plain text or the
 * name the service resolved for it (`payload_display`), headed with the
 * object label the service sent (`object_label`). Nothing is narrowed again
 * on the page: the reader's object permission would deny every field, and the
 * service has already withheld the fields this reader may not read. A
 * definition that is absent while the reader may read the object draws
 * nothing, as before.
 *
 * ## The notice: no served field is left to draw
 *
 * When no field of the snapshot is left for the reader (framework bookkeeping
 * aside), the card says so in place of the fields: "You don't have access to
 * this object's fields; ask an administrator." It appears when the service
 * served no field, with or without the definition, and when the reader's
 * field permissions withheld what it served so that nothing is left to draw
 * ({@link SubmittedRecordModel.noFieldAccess}): a pane narrowed to nothing is
 * never left blank. A snapshot that holds only keys the object does not
 * declare, with nothing withheld, is a served snapshot: the card draws
 * nothing for it and claims no gap.
 *
 * ## The values are withheld for now
 *
 * A row served with `payload_withheld: true` carries no snapshot and nothing
 * derived from it: the service could not say which of the record's fields this
 * reader may see, so it served none of them for now. That is not "no field is
 * yours to read", so the card above does not draw its notice; the decision
 * panel draws {@link SubmittedValuesWithheldCard} in its place instead: the
 * same "As submitted" card, saying the values are temporarily unavailable. A
 * row without the member is drawn exactly as above.
 *
 * Module-internal: nothing re-exports it from the package entry.
 */

import * as React from 'react';
import {
  Badge,
  EmptyValue,
  LazyIcon,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  type FormSectionNavItem,
} from '@object-ui/components';
import { getRecordDisplayName, nullLabelOf, withoutDeniedFields } from '@object-ui/core';
import { isSystemManagedField } from '@object-ui/types';
import { useSafeFieldLabel } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { deriveFieldGroupDetailSections, isWideFieldType } from '@object-ui/plugin-detail/core';
import {
  useAdapter,
  useDataInvalidation,
  useMetadataItem,
  useObjectTranslation,
  useRelatedRecordActions,
} from '@object-ui/react';
import { ExternalLink, Paperclip } from 'lucide-react';
import { deriveRecordDetailSections } from '../recordDetailSections.js';
import { deriveRelatedLists } from '../../utils/deriveRelatedLists.js';
import { useLinkedRecordObject, useLinkTargets, useObjectsReferencing, useStartObjectsReferencing } from '../../console/appObjectScope.js';
import { servedObjectLabel, servedObjectPluralLabel } from '../../hooks/servedObjectLabel.js';
import { useReportRecordRead } from './recordReadReport.js';
import { LazyRelatedList } from '../lazyDetailSurfaces.js';
import {
  distinctLabels,
  planSubmittedRecord,
  submittedDisplay,
  submittedValues,
  type FieldDef,
  type SubmittedField,
  type SubmittedRecordPlan,
  type SubmittedSectionInput,
} from './submittedRecordPlan.js';
import { FieldFace, isBlank, servedValueText } from './submittedFieldFace.js';

/** Rows each child table shows per page. */
const CHILD_TABLE_PAGE_SIZE = 10;

/** The record's current state, as one read answered it. */
export type CurrentRecordState =
  | { status: 'loading' }
  | { status: 'readable'; row: Record<string, unknown> }
  | { status: 'unreadable' };

/** Everything the three faces draw, from one definition read and one record read. */
export interface SubmittedRecordModel {
  objectName: string;
  recordId: string | null;
  objectDef: { name: string; label?: unknown; fields: Record<string, FieldDef | undefined> } & Record<string, unknown>;
  /** The snapshot narrowed for this reader: the values the faces draw. */
  snapshot: Record<string, unknown>;
  display: Record<string, string> | undefined;
  plan: SubmittedRecordPlan;
  current: CurrentRecordState;
  /**
   * No served field of the snapshot is left for the reader (see "The notice"
   * above): the card draws the notice in place of the fields.
   */
  noFieldAccess: boolean;
  /**
   * `declared`: drawn through the object's definition. `served`: the
   * definition is withheld, so the snapshot is drawn as served (see "A
   * withheld definition" above).
   */
  face: 'declared' | 'served';
}

/** The snapshot keys that are fields the service served: not the row id, not framework bookkeeping. */
function servedFieldKeys(payload: Record<string, unknown>): string[] {
  return Object.keys(payload).filter((key) => key !== 'id' && key !== '_id' && !isSystemManagedField(key));
}

/**
 * The model of a snapshot drawn as served (see "A withheld definition"
 * above): one untitled section of the served keys, labelled by the service.
 */
function servedModel(
  target: string,
  recordId: string | null,
  payload: Record<string, unknown>,
  labels: Record<string, string> | undefined,
  objectLabel: string | undefined,
  display: Record<string, string> | undefined,
  current: CurrentRecordState,
): SubmittedRecordModel {
  const keys = servedFieldKeys(payload);
  const fields: Record<string, FieldDef> = {};
  for (const key of keys) {
    const label = labels?.[key];
    fields[key] = { name: key, type: 'text', label: typeof label === 'string' && label !== '' ? label : key } as FieldDef;
  }
  return {
    objectName: target,
    recordId,
    objectDef: { name: target, ...(objectLabel ? { label: objectLabel } : {}), fields },
    snapshot: payload,
    display,
    plan: {
      sections: keys.length > 0
        ? [{ key: 'served', fields: keys.map((key) => ({ key, value: payload[key], changed: false, current: undefined })) }]
        : [],
      attachments: [],
      changedCount: 0,
    },
    current,
    noFieldAccess: keys.length === 0,
    face: 'served',
  };
}

/** An object's definition, when the one answered is `name`'s. */
function definitionOf(item: unknown, name: string): SubmittedRecordModel['objectDef'] | null {
  if (!item || typeof item !== 'object') return null;
  const def = item as { name?: unknown; fields?: unknown };
  // A definition answered for the PREVIOUS name is not drawn against this one.
  if (def.name !== undefined && def.name !== name) return null;
  const fields = def.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return null;
  return { ...(item as Record<string, unknown>), name, fields: fields as Record<string, FieldDef | undefined> };
}

/**
 * One read of the record as it is now. `findOne` with no params, the request
 * the record page sends, re-read in place when the record is invalidated.
 */
function useCurrentRecord(objectName: string | null, recordId: string | null): CurrentRecordState {
  const dataSource = useAdapter();
  const invalidation = useDataInvalidation(objectName ?? undefined);
  const key = objectName !== null && recordId !== null ? `${objectName}::${recordId}` : null;
  const canRead = typeof dataSource?.findOne === 'function';
  const [answer, setAnswer] = React.useState<{ key: string; row: Record<string, unknown> | null } | null>(null);

  React.useEffect(() => {
    if (key === null || objectName === null || recordId === null || !canRead) return;
    let cancelled = false;
    // The executor runs synchronously, so a source that THROWS lands with a rejection.
    new Promise<unknown>((resolve) => resolve(dataSource!.findOne(objectName, recordId))).then(
      (row) => {
        if (cancelled) return;
        setAnswer({
          key,
          row: row && typeof row === 'object' && !Array.isArray(row) ? (row as Record<string, unknown>) : null,
        });
      },
      () => {
        if (!cancelled) setAnswer({ key, row: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, objectName, recordId, canRead, dataSource, invalidation]);

  const state: CurrentRecordState =
    key === null || !canRead
      ? { status: 'unreadable' }
      : !answer || answer.key !== key
        ? { status: 'loading' }
        : answer.row
          ? { status: 'readable', row: answer.row }
          : { status: 'unreadable' };
  // What this read learned, for the page's title link (objectstack#35415).
  useReportRecordRead(objectName, recordId, state.status);
  return state;
}

/**
 * The submitted record of a request: its object's definition, the snapshot
 * and the current row narrowed for the reader, and the plan of what to draw.
 * Null until the definition answers, and when there is no snapshot or no
 * definition: without the declarations there is no label, face or `hidden`
 * to honour. The one exception is a definition withheld from a reader who may
 * not read the object: the snapshot is then drawn as served.
 */
export function useSubmittedRecord(request: {
  object_name?: string | null;
  record_id?: string | null;
  payload?: unknown;
  /** The stored record as this request opened (ADR-0019 R3), served beside `payload`. */
  opening_reading?: unknown;
  payload_display?: Record<string, string> | null;
  payload_labels?: Record<string, string> | null;
  object_label?: string | null;
}): SubmittedRecordModel | null {
  const target = typeof request.object_name === 'string' && request.object_name !== '' ? request.object_name : null;
  const recordId = typeof request.record_id === 'string' && request.record_id !== '' ? request.record_id : null;
  const payload = request.payload;
  const hasSnapshot = !!payload && typeof payload === 'object' && !Array.isArray(payload);
  // No snapshot, nothing to draw: neither the definition nor the record is asked for.
  const { item, loading: definitionLoading } = useMetadataItem('object', hasSnapshot ? target : null);
  const current = useCurrentRecord(hasSnapshot ? target : null, hasSnapshot ? recordId : null);
  const perms = usePermissions();
  const { t } = useObjectTranslation();
  const { sectionLabel } = useSafeFieldLabel();

  const objectDef = target === null ? null : definitionOf(item, target);
  const openingReading = request.opening_reading;
  const servedDisplay = request.payload_display ?? undefined;
  const labels = request.payload_labels ?? undefined;
  const objectLabel = typeof request.object_label === 'string' && request.object_label !== '' ? request.object_label : undefined;

  // The reader's permissions grant no read of the object: what they read of
  // it comes from the approval (see "Read through the approval" above).
  const readThroughApproval = target !== null && perms?.isLoaded === true && !perms.can(target, 'read');
  // objectstack#42692 — what points at the record's object is asked beside the
  // record, for the child tables drawn once it has read ({@link SubmittedChildTables}).
  useStartObjectsReferencing(hasSnapshot && recordId !== null && !readThroughApproval ? target : null);
  // "Open record", and the page title's link, need the record's own object in
  // the page's hands (objectstack#47919).
  useLinkedRecordObject(current.status === 'readable' ? target : null);
  // The definition is withheld because the reader may not read the object,
  // not because it is still loading or names no object.
  const definitionWithheld = target !== null && hasSnapshot && objectDef === null && !definitionLoading
    && readThroughApproval;

  return React.useMemo(() => {
    if (target === null || !hasSnapshot) return null;
    // The values this request was submitted with: its opening reading over the run's start copy.
    const snapshotRow = payload as Record<string, unknown>;
    const served = submittedValues(snapshotRow, openingReading);
    if (objectDef === null) {
      if (!definitionWithheld) return null;
      const display = submittedDisplay(servedDisplay, snapshotRow, served);
      return servedModel(target, recordId, served, labels, objectLabel, display, current);
    }
    const display = submittedDisplay(servedDisplay, snapshotRow, served, objectDef.fields);
    const asServed = <T,>(row: T): T => (readThroughApproval ? row : withoutDeniedFields(row, perms, target));
    const snapshot = asServed(served);
    const currentRow = current.status === 'readable' ? asServed(current.row) : null;
    const sections = resolveSections(objectDef, sectionLabel, t);
    const plan = planSubmittedRecord(sections, objectDef.fields, snapshot, currentRow);
    const left = servedFieldKeys(snapshot);
    const withheld = left.length < servedFieldKeys(served).length;
    const drawsNothing = plan.sections.length === 0 && plan.attachments.length === 0;
    const noFieldAccess = left.length === 0 || (withheld && drawsNothing);
    return { objectName: target, recordId, objectDef, snapshot, display, plan, current, noFieldAccess, face: 'declared' };
  }, [target, recordId, objectDef, definitionWithheld, readThroughApproval, hasSnapshot, payload, openingReading, perms, current, sectionLabel, t, servedDisplay, labels, objectLabel]);
}

/**
 * The object's default record page sections, resolved to headings and field
 * names (see "The layout is the object's default record page" above).
 */
function resolveSections(
  objectDef: SubmittedRecordModel['objectDef'],
  sectionLabel: (objectName: string, sectionName: string, fallback: string) => string,
  t: (key: string, options?: Record<string, unknown>) => unknown,
): SubmittedSectionInput[] {
  const tr = (key: string, defaultValue: string) => String(t(key, { defaultValue }));
  const derived = deriveRecordDetailSections(objectDef, {
    moreDetails: sectionLabel(objectDef.name, 'details', tr('detail.sectionMoreDetails', 'More details')),
    ungrouped: tr('common.ungroupedSection', 'Other'),
  });
  const groups = new Map<string, Record<string, unknown>>(
    (deriveFieldGroupDetailSections(objectDef as never) ?? []).map((s) => [String(s.name), s]),
  );
  const names = (list: unknown): string[] =>
    (Array.isArray(list) ? list : [])
      .map((f) => (typeof f === 'string' ? f : (f as { name?: unknown } | null)?.name))
      .filter((n): n is string => typeof n === 'string' && n !== '');
  const columnsOf = (value: unknown) => (typeof value === 'number' && value > 0 ? value : undefined);

  return derived.map((section, i) => {
    if (typeof section.group === 'string') {
      const group = groups.get(section.group);
      const fallback = typeof group?.label === 'string' ? group.label : section.group;
      return {
        key: `group:${section.group}`,
        label: sectionLabel(objectDef.name, section.group, fallback),
        ...(typeof group?.icon === 'string' && group.icon !== '' ? { icon: group.icon } : {}),
        columns: columnsOf(section.columns ?? group?.columns),
        fields: names(group?.fields),
      };
    }
    const label = typeof section.label === 'string' && section.label !== '' ? section.label : undefined;
    return {
      key: typeof section.name === 'string' ? section.name : `section:${i}`,
      ...(label ? { label } : {}),
      columns: columnsOf(section.columns),
      fields: names(section.fields),
    };
  });
}

/** The labels every drawn field is shown under, told apart where they collide. */
function useFieldLabels(model: SubmittedRecordModel): Map<string, string> {
  const { fieldLabel } = useSafeFieldLabel();
  return React.useMemo(() => {
    const keys = [
      ...model.plan.sections.flatMap((s) => s.fields.map((f) => f.key)),
      ...model.plan.attachments.map((f) => f.key),
    ];
    const declared = (key: string) => {
      const label = model.objectDef.fields[key]?.label;
      return fieldLabel(model.objectName, key, typeof label === 'string' && label !== '' ? label : key);
    };
    const labels = distinctLabels(keys.map((key) => ({ key, label: declared(key) })));
    return new Map(keys.map((key, i) => [key, labels[i]]));
  }, [model, fieldLabel]);
}

/** One field: its submitted value, and when it changed, the mark and the current value. */
function SubmittedValue({ model, field }: { model: SubmittedRecordModel; field: SubmittedField }) {
  const { t } = useObjectTranslation();
  const def = { ...(model.objectDef.fields[field.key] as FieldDef), name: field.key };
  const submitted = isBlank(field.value)
    ? <EmptyValue nullLabel={nullLabelOf(field.value, def)} />
    : model.display?.[field.key] ?? (model.face === 'served'
      ? <span data-submitted-served>{servedValueText(field.value)}</span>
      : <FieldFace objectName={model.objectName} def={def} value={field.value} record={model.snapshot} fields={model.objectDef.fields} />
    );
  if (!field.changed) return <>{submitted}</>;
  const currentRow = model.current.status === 'readable' ? model.current.row : {};
  return (
    <>
      {submitted}
      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs" data-submitted-current>
        <Badge
          variant="outline"
          className="border-amber-500/60 px-1.5 py-0 text-xs font-medium text-amber-700 dark:text-amber-400"
          data-testid="submitted-field-changed"
        >
          {String(t('approvalsInbox.snapshotChanged', { defaultValue: 'Changed' }))}
        </Badge>
        <span className="text-muted-foreground">
          {String(t('approvalsInbox.snapshotCurrentValue', { defaultValue: 'Current value' }))}:
        </span>
        <span className="min-w-0">
          {isBlank(field.current)
            ? <EmptyValue nullLabel={nullLabelOf(field.current, def)} />
            : <FieldFace objectName={model.objectName} def={def} value={field.current} record={currentRow} fields={model.objectDef.fields} />}
        </span>
      </div>
    </>
  );
}

/** The grid's column classes for a section's declared column count, clamped by the container's width. */
function gridColumns(columns: number | undefined): string {
  const n = Math.min(Math.max(columns ?? 3, 1), 4);
  if (n === 1) return 'grid-cols-1';
  if (n === 2) return 'grid-cols-1 @md:grid-cols-2';
  if (n === 3) return 'grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-3';
  return 'grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4';
}

/**
 * A section's heading icon: a declared Lucide name as the icon, anything else
 * (an emoji, a word) as text, the way the record page's section header draws it.
 */
function SectionIcon({ name }: { name: string }) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(name)) return <span className="text-muted-foreground" aria-hidden>{name}</span>;
  return <LazyIcon name={name} className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />;
}

/**
 * A titled section's heading, in the record page's frameless section face
 * (see "The layout is the object's default record page" above). A level below
 * the card's own "As submitted" heading. Never a disclosure: every section is
 * drawn open.
 */
function SectionHeading({ id, label, icon }: { id: string; label: string; icon?: string }) {
  return (
    <div className="border-b border-border" data-submitted-section-heading>
      <h4
        id={id}
        className="flex min-h-11 sm:min-h-9 w-full scroll-mt-3 items-center gap-2 py-1.5 text-start text-sm font-medium text-foreground"
      >
        {icon && <SectionIcon name={icon} />}
        <span className="min-w-0 break-words">{label}</span>
      </h4>
    </div>
  );
}

/**
 * The section links over a record with two or more titled sections: one
 * entry per heading, in page order; a click scrolls its heading into view.
 * The form section navigation's strip (objectstack#34605), named by the
 * card's own heading. Nothing to unfold and no error counts here, so an entry
 * carries the item's key, label and anchor only. It sits at the top of the
 * card and does not stick: the page's scroller pads its content, so a sticky
 * strip would let the scrolled fields show through above it.
 */
function SectionNav({ items, labelledBy }: {
  items: ReadonlyArray<Pick<FormSectionNavItem, 'key' | 'label' | 'anchorId'>>;
  labelledBy: string;
}) {
  if (items.length < 2) return null;
  return (
    <nav
      aria-labelledby={labelledBy}
      data-testid="submitted-record-section-nav"
      className="flex gap-1 overflow-x-auto border-b border-border px-2 sm:px-4"
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={() => document.getElementById(item.anchorId)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })}
          data-testid={`submitted-record-section-nav:${item.key}`}
          className={cn(
            '-mb-px inline-flex shrink-0 items-center gap-1 whitespace-nowrap border-b-2 border-transparent px-2 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
          )}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}

/**
 * A model's fields in its object's default record page sections: the section
 * links, then each section's heading and its fields. The "As submitted" card
 * and a child row's read-only sheet draw the same body.
 */
function FieldSections({ model, labelledBy }: { model: SubmittedRecordModel; labelledBy: string }) {
  const labels = useFieldLabels(model);
  const { plan } = model;
  const anchorOf = (index: number) => `${labelledBy}-section-${index}`;
  return (
    <>
      <SectionNav
        labelledBy={labelledBy}
        items={plan.sections.flatMap((section, i) =>
          section.label ? [{ key: section.key, label: section.label, anchorId: anchorOf(i) }] : [],
        )}
      />
      {plan.sections.length > 0 && <div className="space-y-6 px-4 py-3">
        {plan.sections.map((section, i) => (
          <div key={section.key} data-submitted-section={section.key}>
            {section.label && <SectionHeading id={anchorOf(i)} label={section.label} icon={section.icon} />}
            <dl className={cn('grid gap-x-6 gap-y-3 text-sm', section.label && 'pt-2.5', gridColumns(section.columns))}>
              {section.fields.map((field) => {
                const type = model.objectDef.fields[field.key]?.type;
                return (
                  <div
                    key={field.key}
                    className={cn('min-w-0', typeof type === 'string' && isWideFieldType(type) && 'col-span-full')}
                    data-submitted-field={field.key}
                    data-changed={field.changed ? 'true' : undefined}
                  >
                    <dt className="text-xs text-muted-foreground">{labels.get(field.key)}</dt>
                    <dd className="break-words" title={model.display?.[field.key]}>
                      <SubmittedValue model={model} field={field} />
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>
        ))}
      </div>}
    </>
  );
}

/**
 * The record as submitted, in its default record page's sections, headed "As
 * submitted" with the object's label, and a link to the record when it read.
 */
export function SubmittedRecordCard({ model, className }: { model: SubmittedRecordModel; className?: string }) {
  const { t, language } = useObjectTranslation();
  const { objectLabel } = useSafeFieldLabel() as unknown as {
    objectLabel: (def: { name: string; label: string }) => string;
  };
  const recordLinks = useRelatedRecordActions();
  const headingId = React.useId();
  const { plan, current } = model;
  if (plan.sections.length === 0 && !model.noFieldAccess) return null;

  // A snapshot drawn as served is headed with the label the service sent, and
  // never with the object's machine name in its place.
  const objectName = model.face === 'served' && model.objectDef.label === undefined
    ? null
    : servedObjectLabel(model.objectDef, language, objectLabel, model.objectName);
  const href =
    current.status === 'readable' && model.recordId !== null && recordLinks?.recordHref
      ? recordLinks.recordHref(model.objectName, model.recordId)
      : null;

  return (
    <section
      className={cn('@container rounded-lg border bg-card', className)}
      aria-labelledby={headingId}
      data-testid="submitted-record"
      data-current={current.status}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <h3 id={headingId} className="text-sm font-medium" data-submitted-heading>
            {String(t('approvalsInbox.snapshotAsSubmitted', { defaultValue: 'As submitted' }))}
          </h3>
          {objectName && <span className="truncate text-xs text-muted-foreground">{objectName}</span>}
        </div>
        {href && (
          <a
            href={href}
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            data-testid="submitted-record-open"
            onClick={(event) => {
              // A plain left click is the host's in-app navigation; a modifier
              // or middle click keeps the anchor's own new-tab behaviour.
              if (!recordLinks?.openRecord || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              recordLinks.openRecord(model.objectName, model.recordId!);
            }}
          >
            <ExternalLink className="h-3 w-3" aria-hidden />
            {String(t('approvalsInbox.snapshotOpenRecord', { defaultValue: 'Open record' }))}
          </a>
        )}
      </div>
      {model.noFieldAccess && (
        <p className="px-4 py-3 text-sm text-muted-foreground" data-testid="submitted-record-no-access">
          {String(t('approvalsInbox.snapshotNoFieldAccess', {
            defaultValue: "You don't have access to this object's fields; ask an administrator.",
          }))}
        </p>
      )}
      {current.status === 'unreadable' && !model.noFieldAccess && (
        <p className="px-4 pt-3 text-xs text-muted-foreground" data-testid="submitted-record-current-unreadable">
          {String(t('approvalsInbox.snapshotCurrentUnreadable', {
            defaultValue: 'The current record cannot be read, so changes made after submission are not marked.',
          }))}
        </p>
      )}
      <FieldSections model={model} labelledBy={headingId} />
    </section>
  );
}

/**
 * The "As submitted" card of a request whose values are withheld for now
 * (`payload_withheld`, see "The values are withheld for now" above): the
 * notice that they are temporarily unavailable, and no field.
 */
export function SubmittedValuesWithheldCard({ className }: { className?: string }) {
  const { t } = useObjectTranslation();
  const headingId = React.useId();
  return (
    <section
      className={cn('rounded-lg border bg-card', className)}
      aria-labelledby={headingId}
      data-testid="submitted-record-withheld"
    >
      <div className="border-b px-4 py-3">
        <h3 id={headingId} className="text-sm font-medium" data-submitted-heading>
          {String(t('approvalsInbox.snapshotAsSubmitted', { defaultValue: 'As submitted' }))}
        </h3>
      </div>
      <p className="px-4 py-3 text-sm text-muted-foreground" data-testid="submitted-record-withheld-notice">
        {String(t('approvalsInbox.snapshotWithheld', {
          defaultValue: 'The submitted values are temporarily unavailable; try again later.',
        }))}
      </p>
    </section>
  );
}

/** The record's attachment fields as submitted, for the page's right rail; nothing when none holds a file. */
export function SubmittedAttachmentsCard({ model, className }: { model: SubmittedRecordModel; className?: string }) {
  const { t } = useObjectTranslation();
  const labels = useFieldLabels(model);
  const { attachments } = model.plan;
  if (attachments.length === 0) return null;
  return (
    <section className={cn('rounded-lg border bg-card', className)} data-testid="submitted-attachments">
      <div className="flex items-center gap-2 border-b px-4 py-3 text-sm font-medium">
        <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span>{String(t('approvalsInbox.attachmentsTitle', { defaultValue: 'Attachments' }))}</span>
        <span className="text-xs font-normal text-muted-foreground">{attachments.length}</span>
      </div>
      <div className="space-y-3 px-4 py-3 text-sm">
        {attachments.map((field) => (
          <div
            key={field.key}
            className="min-w-0"
            data-submitted-attachment={field.key}
            data-changed={field.changed ? 'true' : undefined}
          >
            <div className="text-xs text-muted-foreground">{labels.get(field.key)}</div>
            <SubmittedValue model={model} field={field} />
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * The record's child tables, current rows, read-only (see "Child tables are
 * current values" above). Drawn once the record itself read.
 */
export function SubmittedChildTables({ model, className }: { model: SubmittedRecordModel; className?: string }) {
  const { t, language } = useObjectTranslation();
  const { objectPluralLabel } = useSafeFieldLabel() as unknown as {
    objectPluralLabel: (def: { name: string; label: string; pluralLabel?: string }) => string;
  };
  const perms = usePermissions();
  const dataSource = useAdapter();
  const readable = model.current.status === 'readable' && model.recordId !== null;
  // objectstack#42692 — the objects that point at the record's, by name.
  const objects = useObjectsReferencing(readable ? model.objectName : null);
  // The child row open in the read-only sheet (see "A child row opens to read" above).
  const [openRow, setOpenRow] = React.useState<OpenChildRow | null>(null);

  const tables = React.useMemo(() => {
    if (!readable) return [];
    const derived = deriveRelatedLists(model.objectDef as never, objects as never, {
      canRead: perms?.isLoaded ? (name: string) => perms.can(name, 'read') : undefined,
      listLabel: (child) => servedObjectPluralLabel(child as never, language, objectPluralLabel, child.name),
    });
    const children = derived.filter((relation) => relation.isPrimary || relation.isOwned);
    return [...children.filter((r) => r.isPrimary), ...children.filter((r) => !r.isPrimary)];
  }, [readable, model.objectDef, objects, perms, language, objectPluralLabel]);

  // A lookup value in a row (a line's product) links to its record.
  useLinkTargets(React.useMemo(() => {
    const drawn = new Set(tables.map((relation) => relation.childObject));
    return (objects as Array<{ name?: string }>).filter((o) => o?.name !== undefined && drawn.has(o.name));
  }, [tables, objects]));

  if (!readable || tables.length === 0 || !dataSource) return null;
  const note = String(t('approvalsInbox.snapshotChildCurrent', {
    defaultValue: 'Current rows: the submission does not keep child rows.',
  }));
  return (
    <div className={cn('space-y-4', className)} data-testid="submitted-child-tables">
      {tables.map((relation) => {
        const childDef = (objects as Array<{ name?: string }>).find((o) => o?.name === relation.childObject) as
          | { name: string; label?: unknown; pluralLabel?: unknown }
          | undefined;
        const title = relation.title
          || (childDef ? servedObjectPluralLabel(childDef, language, objectPluralLabel, relation.childLabel) : relation.childLabel);
        // objectstack#48062 — as on the record page, the columns of the field
        // group that places the table win over the list's own.
        const columns = relation.tableColumns?.length ? relation.tableColumns : relation.columns;
        return (
          <section
            key={`${relation.childObject}.${relation.referenceField}`}
            className="rounded-lg border bg-card px-4 py-3"
            data-submitted-child={relation.childObject}
          >
            <p className="mb-2 text-xs text-muted-foreground" data-submitted-child-note>{note}</p>
            <LazyRelatedList
              title={title}
              type="table"
              api={relation.childObject}
              objectName={relation.childObject}
              referenceField={relation.referenceField}
              parentId={model.recordId as never}
              dataSource={dataSource as never}
              pageSize={CHILD_TABLE_PAGE_SIZE}
              {...(Array.isArray(columns) && columns.length > 0 ? { columns } : {})}
              {...(relation.sort && relation.sort.length > 0 ? { defaultSort: relation.sort } : {})}
              {...(relation.filter ? { filter: relation.filter as never } : {})}
              onRowClick={(row: Record<string, unknown> | null | undefined) => {
                const id = row?.id ?? row?._id;
                if (id === null || id === undefined || String(id) === '') return;
                setOpenRow({ objectName: relation.childObject, recordId: String(id), row: row! });
              }}
            />
          </section>
        );
      })}
      <ChildRowSheet openRow={openRow} onClose={() => setOpenRow(null)} />
    </div>
  );
}

/** The child row the sheet shows: its object, its id, and the row as the table listed it. */
interface OpenChildRow {
  objectName: string;
  recordId: string;
  row: Record<string, unknown>;
}

/**
 * One child row, read in full, as a model the field sections draw: the
 * child's definition and default record page sections, the row narrowed by
 * the reader's field permissions, and nothing marked changed (a child row has
 * no submitted copy to compare with). Until the full read lands, and when it
 * fails, the row as the table listed it is drawn: the reader has just seen it.
 */
function useChildRowModel(openRow: OpenChildRow | null): SubmittedRecordModel | null {
  const objectName = openRow?.objectName ?? null;
  const recordId = openRow?.recordId ?? null;
  const { item } = useMetadataItem('object', objectName);
  const dataSource = useAdapter();
  const perms = usePermissions();
  const { t } = useObjectTranslation();
  const { sectionLabel } = useSafeFieldLabel();
  const key = objectName !== null && recordId !== null ? `${objectName}::${recordId}` : null;
  const [read, setRead] = React.useState<{ key: string; row: Record<string, unknown> } | null>(null);

  React.useEffect(() => {
    if (key === null || objectName === null || recordId === null || typeof dataSource?.findOne !== 'function') return;
    let cancelled = false;
    new Promise<unknown>((resolve) => resolve(dataSource.findOne(objectName, recordId))).then(
      (row) => {
        if (cancelled || !row || typeof row !== 'object' || Array.isArray(row)) return;
        setRead({ key, row: row as Record<string, unknown> });
      },
      () => {
        /* the listed row stays drawn */
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, objectName, recordId, dataSource]);

  const objectDef = objectName === null ? null : definitionOf(item, objectName);
  const fullRow = read && read.key === key ? read.row : null;
  return React.useMemo(() => {
    if (openRow === null || objectDef === null) return null;
    const row = withoutDeniedFields(fullRow ?? openRow.row, perms, openRow.objectName);
    const plan = planSubmittedRecord(resolveSections(objectDef, sectionLabel, t), objectDef.fields, row, null);
    return {
      objectName: openRow.objectName,
      recordId: openRow.recordId,
      objectDef,
      snapshot: row,
      display: undefined,
      plan,
      current: { status: 'readable', row },
      noFieldAccess: plan.sections.length === 0 && plan.attachments.length === 0,
      face: 'declared',
    };
  }, [openRow, objectDef, fullRow, perms, sectionLabel, t]);
}

/**
 * The read-only sheet a child row opens in, over the request (see "A child row
 * opens to read" above): the row's title and object, the note that it is the
 * current row, and its fields in the child's default record page sections. No
 * edit, delete or action: the request page never edits the record.
 */
function ChildRowSheet({ openRow, onClose }: { openRow: OpenChildRow | null; onClose: () => void }) {
  const { t, language } = useObjectTranslation();
  const { objectLabel } = useSafeFieldLabel() as unknown as {
    objectLabel: (def: { name: string; label: string }) => string;
  };
  const model = useChildRowModel(openRow);
  const headingId = React.useId();
  const title = model ? getRecordDisplayName(model.objectDef, model.snapshot) : '';
  const objectName = model ? servedObjectLabel(model.objectDef, language, objectLabel, model.objectName) : '';
  return (
    <Sheet open={openRow !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        side="right"
        className="@container flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-xl"
        data-testid="submitted-child-row"
        data-object={openRow?.objectName}
        data-record-id={openRow?.recordId}
      >
        <SheetHeader className="border-b px-4 py-3 pe-12 text-start">
          <SheetTitle id={headingId} className="break-words text-base">{title}</SheetTitle>
          <SheetDescription className="text-xs">
            {objectName}
            {objectName ? ' · ' : ''}
            {String(t('approvalsInbox.snapshotChildCurrent', {
              defaultValue: 'Current rows: the submission does not keep child rows.',
            }))}
          </SheetDescription>
        </SheetHeader>
        {model && <ChildRowBody model={model} labelledBy={headingId} />}
      </SheetContent>
    </Sheet>
  );
}

/** The open child row's fields: its sections, then its attachment fields. */
function ChildRowBody({ model, labelledBy }: { model: SubmittedRecordModel; labelledBy: string }) {
  const { t } = useObjectTranslation();
  const labels = useFieldLabels(model);
  return (
    <>
      {model.noFieldAccess && (
        <p className="px-4 py-3 text-sm text-muted-foreground" data-testid="submitted-child-row-no-access">
          {String(t('approvalsInbox.snapshotNoFieldAccess', {
            defaultValue: "You don't have access to this object's fields; ask an administrator.",
          }))}
        </p>
      )}
      <FieldSections model={model} labelledBy={labelledBy} />
      {model.plan.attachments.length > 0 && (
        <dl className="grid gap-y-3 px-4 pb-4 text-sm">
          {model.plan.attachments.map((field) => (
            <div key={field.key} className="min-w-0" data-submitted-field={field.key}>
              <dt className="text-xs text-muted-foreground">{labels.get(field.key)}</dt>
              <dd className="break-words"><SubmittedValue model={model} field={field} /></dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
