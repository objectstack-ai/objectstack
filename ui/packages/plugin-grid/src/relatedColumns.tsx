/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * How a list draws a RELATED COLUMN (`<lookup>.<field>`, `parseRelatedColumn`
 * in `@object-ui/core`): its header, its cell, and whether the reader may see
 * it at all. The grid's table, its phone card and the list blocks of
 * `@object-ui/plugin-list` read one answer from here, so a related column says
 * the same thing on each.
 *
 * The value and the right to read it come from the server: the value from the
 * related record the row carries, the right from the reader's permissions on
 * both objects, the look from the related object's own definition.
 */

import React, { useMemo } from 'react';
import { isSystemManagedField, type DataSource, type TableColumn } from '@object-ui/types';
import {
  columnIdentity,
  isDeadlineSettled,
  parseRelatedColumn,
  readRelatedCell,
  readWithheldFieldNames,
  relatedColumnTargets,
  type RelatedColumn,
} from '@object-ui/core';
import { EmptyValue } from '@object-ui/components';
import { MaskedCellRenderer } from '@object-ui/fields';
import { usePermissions } from '@object-ui/permissions';
import { usePredicateScope, useSafeFieldLabel } from '@object-ui/react';
import { canServeApiOperation, REFERENCE_VALUE_TYPES } from '@objectstack/spec/browser-safe';
import { Lock } from 'lucide-react';
import { linkCellRenderer, resolveGridCellRendering } from './cellRendererResolution';
import { useLookupTargetDefs } from './lookupGroupTargets';
import { useGridTranslation } from './objectGridTranslations';

type FieldDef = Record<string, any>;
type ListedFields = Parameters<typeof parseRelatedColumn>[1];

/** Everything a list needs to know to draw one related column. */
export interface RelatedColumnFace extends RelatedColumn {
  /**
   * What is known of the related object's definition: still being read
   * (`pending`), in hand (`ready`), or not to be had (`unread`).
   */
  status: 'pending' | 'ready' | 'unread';
  /**
   * Whether the reader may read the column: the lookup, and the field on the
   * related object. `false` ⇒ the list draws no such column. `true` while the
   * permission answer has not loaded, as every other column.
   *
   * Also `false` for a field the related object does not declare, to a reader
   * who may not edit lists: a definition served to them leaves out a field
   * they may not read, so whether it is gone cannot be said (ADR-0106 D1).
   */
  readable: boolean;
  /** 「Account › Industry」, both halves in the reader's language. */
  label: string;
  /**
   * The column's header: `own`, the label the view gives it, or else `label`.
   * Where the related object no longer has the field it says so, to a reader
   * who may edit lists. That reader is served the whole definition
   * (ADR-0106 D4), so a field missing from it is gone and not withheld.
   */
  header: (own?: string) => string;
  /** 「Industry」, the second half of `label`. */
  shortLabel: string;
  /**
   * Whether a reader who picks a field may pick this one: a lookup and a field
   * the reader may read, neither declared `hidden`, and no field that is a
   * reference itself (a cell would hold a record's id). `false` until the
   * related object's definition is in hand.
   */
  offered: boolean;
  /**
   * The related field's definition, its options translated and its label the
   * column's. A plain text field, `declared: false`, when the definition is
   * not in hand or does not declare the field.
   */
  def: FieldDef;
  /** Whether the related object's definition declares the field. */
  declared: boolean;
  /** The related object's fields, for a rule judged on its record. */
  targetFields: Record<string, FieldDef> | undefined;
  /**
   * Whether the data API lists the related object's records (its `enable`).
   * Where it does not, the server refuses a condition on them. `true` while
   * the definition is not in hand.
   */
  targetListed: boolean;
}

/** A related column's face by its name; `null` for every other column. */
export type RelatedColumnResolver = (column: unknown) => RelatedColumnFace | null;

/** The capability whose holder may edit a list for everyone. */
const LIST_AUTHORING_CAPABILITY = 'manage_metadata';

const sentenceCase = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' ');

const authoredLabel = (def: FieldDef | undefined, name: string): string =>
  (typeof def?.label === 'string' && def.label ? def.label : sentenceCase(name));

/**
 * The faces of the related columns among `columns`, read off the definitions
 * of the objects they point at. A list without one reads no definition.
 *
 * `targets` are those objects, for the list to re-read its rows when a record
 * of one of them is saved; `lookups` the fields the columns reach them through.
 */
export function useRelatedColumns({ dataSource, objectName, fields, columns }: {
  dataSource: Pick<DataSource, 'getObjectSchema'> | null | undefined;
  objectName: string | undefined;
  /** The listed object's fields; nothing is a related column until they are known. */
  fields: ListedFields;
  columns: readonly unknown[] | undefined;
}): { relatedColumn: RelatedColumnResolver; targets: readonly string[]; lookups: ReadonlySet<string> } {
  const perms = usePermissions();
  const { fieldLabel, translateOptions } = useSafeFieldLabel();
  const { t } = useGridTranslation();
  const targetsKey = JSON.stringify(relatedColumnTargets(columns ?? [], fields));
  const targets = useMemo(() => JSON.parse(targetsKey) as string[], [targetsKey]);
  const lookups = new Set((columns ?? []).flatMap((column) => parseRelatedColumn(column, fields)?.lookup ?? []));
  const targetDefs = useLookupTargetDefs(dataSource, targets);
  // Nothing to ask ⇒ nothing to wait for.
  const pending = targetDefs === undefined && typeof dataSource?.getObjectSchema === 'function';

  const relatedColumn = useMemo((): RelatedColumnResolver => {
    const faces = new Map<string, RelatedColumnFace | null>();
    const faceOf = (name: string): RelatedColumnFace | null => {
      const related = parseRelatedColumn(name, fields);
      if (!related) return null;
      const { lookup, field, target } = related;
      const targetDef = targetDefs?.get(target) as
        { fields?: Record<string, FieldDef>; enable?: Parameters<typeof canServeApiOperation>[0] } | undefined;
      const targetFields = targetDef?.fields;
      const declared = targetFields !== undefined && Object.prototype.hasOwnProperty.call(targetFields, field);
      const own = declared ? targetFields[field] : undefined;
      const lookupDef = (Array.isArray(fields)
        ? fields.find((f) => (f as { name?: unknown } | null)?.name === lookup)
        : (fields as Record<string, unknown> | undefined)?.[lookup]) as FieldDef | undefined;
      const lookupLabel = authoredLabel(lookupDef, lookup);
      const shortLabel = fieldLabel(target, field, authoredLabel(own, field));
      const label = `${objectName ? fieldLabel(objectName, lookup, lookupLabel) : lookupLabel} › ${shortLabel}`;
      const withheld = readWithheldFieldNames(targetDef);
      const mayRead = (name: string) => (!perms?.isLoaded
        || ((!objectName || perms.checkField(objectName, lookup, 'read')) && perms.checkField(target, name, 'read')))
        && !withheld.has(name);
      // Every record has an `id`, whether or not its definition lists one.
      const undeclared = targetFields !== undefined && !declared && field !== 'id' && !withheld.has(field);
      // `undefined` while nothing says what the reader may do: the column stays, unmarked.
      const mayEditLists = perms?.isLoaded ? perms.systemPermissions?.includes(LIST_AUTHORING_CAPABILITY) : undefined;
      const readable = mayRead(field) && !(undeclared && mayEditLists === false);
      return {
        lookup, field, target, label, shortLabel, declared, targetFields, readable,
        header: (own) => (undeclared && mayEditLists ? t('grid.relatedColumn.fieldGone', { column: own || label }) : own || label),
        targetListed: canServeApiOperation(targetDef?.enable, 'list'),
        status: targetFields ? 'ready' : pending ? 'pending' : 'unread',
        // `id` answers for the related object as a whole.
        offered: !!own && readable && mayRead('id') && lookupDef?.hidden !== true && own.hidden !== true
          && !REFERENCE_VALUE_TYPES.has(own.type),
        def: own
          ? { ...own, name: field, label, ...(own.options ? { options: translateOptions(target, field, own.options) } : {}) }
          : { name: field, label, type: 'text' },
      };
    };
    return (column) => {
      const name = columnIdentity(column);
      if (!name || !name.includes('.')) return null;
      const held = faces.get(name);
      if (held !== undefined) return held;
      const face = faceOf(name);
      faces.set(name, face);
      return face;
    };
  }, [fields, objectName, targetDefs, pending, perms, fieldLabel, translateOptions, t]);

  return { relatedColumn, targets, lookups };
}

/** What one lookup offers a reader who picks the columns of a list. */
export interface RelatedFieldChoices {
  lookup: string;
  /** `pending` while the related object's definition is being read. */
  status: 'pending' | 'ready';
  /**
   * The fields that can become a column, business fields first: `name` is the
   * column (`account.industry`), `label` its full header, `shortLabel` the
   * field's own label.
   */
  fields: Array<{ name: string; label: string; shortLabel: string; type?: string }>;
}

/**
 * The fields of related records a reader may add to a list as columns, by
 * lookup, in the order the listed object declares its lookups.
 *
 * Offered is what the list would draw and the publish check would accept
 * (`offered` of {@link RelatedColumnFace}).
 *
 * Reads the definition of every object the lookups point at, so a list asks
 * (`enabled`) only once its field picker is open.
 */
export function useRelatedFieldChoices({ dataSource, objectName, fields, enabled }: {
  dataSource: Pick<DataSource, 'getObjectSchema'> | null | undefined;
  objectName: string | undefined;
  fields: Record<string, unknown> | undefined;
  enabled: boolean;
}): RelatedFieldChoices[] {
  const probe = (lookup: string) => `${lookup}.id`;
  const lookups = enabled && fields
    ? Object.keys(fields).filter((name) =>
      (fields[name] as FieldDef | undefined)?.hidden !== true && parseRelatedColumn(probe(name), fields) !== null)
    : [];
  const { relatedColumn } = useRelatedColumns({ dataSource, objectName, fields, columns: lookups.map(probe) });

  return lookups.flatMap((lookup): RelatedFieldChoices[] => {
    const head = relatedColumn(probe(lookup));
    // `readable` of the probe answers for the related object's `id` too.
    if (!head || !head.readable || head.status === 'unread') return [];
    if (head.status === 'pending') return [{ lookup, status: 'pending', fields: [] }];
    const offered = Object.entries(head.targetFields ?? {}).flatMap(([field, def]) => {
      const face = relatedColumn(`${lookup}.${field}`);
      if (!face?.offered) return [];
      const type = typeof def.type === 'string' ? def.type : undefined;
      return [{
        system: isSystemManagedField(field, def),
        choice: {
          name: `${lookup}.${field}`,
          label: face.label,
          shortLabel: face.shortLabel,
          ...(type !== undefined && { type }),
        },
      }];
    });
    const choices = [...offered.filter((o) => !o.system), ...offered.filter((o) => o.system)].map((o) => o.choice);
    return choices.length > 0 ? [{ lookup, status: 'ready', fields: choices }] : [];
  });
}

/**
 * Rows drawn from a save of their own lookup: the write answers with the new
 * record's id alone, so what its related columns show is not known until the
 * list has read the row again.
 */
const rowsAwaitingRelated = new WeakMap<object, ReadonlySet<string>>();

/**
 * Mark `row` as holding a just-saved `lookups` id whose record was not read
 * yet. A second save before that read makes a new row of `before`, so what
 * `before` still waits for is carried over.
 */
export function awaitRelatedRecords(row: object, lookups: readonly string[], before?: object): void {
  const waiting = new Set([...(before && rowsAwaitingRelated.get(before) || []), ...lookups]);
  if (waiting.size > 0) rowsAwaitingRelated.set(row, waiting);
}

/**
 * Whether the row names a related record this reader was not handed. Such a
 * cell is not empty: it says so.
 */
export function relatedRecordRefused(row: unknown, face: RelatedColumn): boolean {
  if (readRelatedCell(row, face).state !== 'refused') return false;
  return !rowsAwaitingRelated.get(row as object)?.has(face.lookup);
}

/**
 * The value a related column holds for `row`, for whatever a list reads beside
 * the drawn cell: the copied text, the tooltip, the column's width. `undefined`
 * whenever the cell draws none.
 */
export function relatedCellValue(row: unknown, face: RelatedColumnFace): unknown {
  if (face.status !== 'ready' || !face.declared) return undefined;
  const cell = readRelatedCell(row, face);
  return cell.state === 'value' ? cell.value : undefined;
}

/** What a related column writes on its table column, on top of its look. */
export function relatedTableColumn(
  face: RelatedColumnFace,
  t: (key: string) => string,
): Pick<TableColumn, 'cellValue' | 'editable' | 'sortable' | 'sortDisabledReason' | 'masked'> {
  return {
    cellValue: (row: unknown) => relatedCellValue(row, face),
    // The value belongs to another record: no editor, no paste, no fill.
    editable: false,
    sortable: false,
    sortDisabledReason: t('grid.relatedColumn.sortUnsupported'),
    // Until the related field's type is known, nothing says the value may be
    // shown: it could be a credential.
    ...(face.status === 'ready' ? {} : { masked: true }),
  };
}

/** The words of a related record the reader was not handed. */
function NoAccess(): React.ReactElement {
  const { t } = useGridTranslation();
  const label = t('grid.relatedColumn.noAccess');
  return (
    <span
      data-slot="related-no-access"
      className="inline-flex min-w-0 max-w-full items-center gap-1 text-muted-foreground"
      title={label}
    >
      <Lock className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
}

/**
 * One cell of a related column, drawn by the related field's own type and
 * judged on the related record: its currency, its deadline rule.
 *
 * `insideLink`: the cell stands inside the row's record link, so an email or a
 * phone number is drawn without a link of its own.
 */
export function RelatedColumnCell({ face, row, insideLink, inGridColumn }: {
  face: RelatedColumnFace;
  row: unknown;
  insideLink?: boolean;
  inGridColumn?: boolean;
}): React.ReactElement | null {
  const predicateScope = usePredicateScope();
  if (face.status === 'pending') return null;
  const cell = readRelatedCell(row, face);
  if (cell.state === 'refused') return relatedRecordRefused(row, face) ? <NoAccess /> : null;
  if (cell.state === 'none') return <EmptyValue />;
  if (face.status === 'unread') return <MaskedCellRenderer value={cell.value} />;
  if (!face.declared) return <EmptyValue />;
  const { rendererType, Renderer } = resolveGridCellRendering(face.def);
  const Face = (insideLink && linkCellRenderer(rendererType, Renderer)) || Renderer;
  return (
    // eslint-disable-next-line react-hooks/static-components -- both sides answer a renderer the registry already holds, not a component created during render
    <Face
      value={cell.value}
      field={face.def as never}
      dependentValues={cell.record}
      deadlineSettled={isDeadlineSettled(face.def as Parameters<typeof isDeadlineSettled>[0], cell.record, {
        scope: predicateScope,
        fields: face.targetFields as never,
      })}
      inGridColumn={inGridColumn}
    />
  );
}
