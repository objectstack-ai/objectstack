/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The list grid's face for a `referenceVia` pointer pair (objectui#12608).
 *
 * `@objectstack/spec`'s `FieldSchema.referenceVia` declares a `text` field as
 * the id half of a two-column pointer pair: its value is a record id of the
 * object the sibling column names on the same row
 * (`sys_approval_request.record_id` with `referenceVia: 'object_name'`). The
 * rule that reads the pair is `resolveRecordPointer` in `@object-ui/fields`,
 * and the grid asks it per row, where the row is in hand; this module only
 * draws the pair it answers. There is no second resolver here.
 *
 * ## What the cell draws
 *
 * - `readable` — the target object's icon and the record's name, linking to
 *   the record through the host's record-URL builder (`recordHref` /
 *   `openRecord` on `RelatedRecordActionsContext`, the one lookup values link
 *   through). The name is `getRecordDisplayName`, the ADR-0079 ladder the
 *   record page's own title reads, over the row with the fields the viewer may
 *   not read removed; a name field whose `widget` has a face of its own is
 *   drawn through that face (`recordNameFace`). The tooltip is the
 *   name, whole, never the record id (objectstack#45396).
 * - `unreadable` — the target object's label and "record unavailable", with the
 *   raw id as the tooltip; never the id alone. One rendering for every cause
 *   (deleted, outside the viewer's row set, definition unavailable, read
 *   failed): the platform answers a record outside the viewer's row set the
 *   same way it answers a deleted one, so a cell that told them apart would be
 *   an existence oracle (the rule `RecordPreviewCard` states for the details
 *   grid's face).
 * - `loading` — a placeholder bar, until both reads answer.
 * - `unreached` — the target object's icon and label, no link and no claim
 *   about the record, with the raw id as the tooltip. Drawn, with no record
 *   read sent, when the viewer has no read path to the target object at all:
 *   the permissions policy denies object-level `read`, or the object's
 *   effective operation set (`/me/permissions` `apiOperations`, through
 *   `usePermissions().getObjectApiOperations`) leaves `list` out — an object
 *   declaring `enable.apiEnabled: false` (`sys_jwks`) has no data route, and
 *   a read of it only answers `404 OBJECT_API_DISABLED`. "Record unavailable"
 *   would claim something about a record the cell never asked about; what it
 *   knows is object-level, the same for every row naming that object, so the
 *   face tells nothing about any one record either. Before the policy has
 *   answered, every object keeps the default-allow path, as every other
 *   affordance does (the console mounts its content only once it has).
 *
 * ## Cost: one read per target object per tick, not one per row
 *
 * The details grid's face (`RecordPreviewCard`) reads its target with one
 * `findOne`; a list draws a page of such cells, so the list face batches. Every
 * cell that mounts in the same tick queues its id under its target object, and
 * one `find` per object then asks for all of them with an `id` `$in` filter.
 * The target object's definition is read once per object through
 * `getObjectSchema`. Both answers are cached per data source, so a re-render
 * or a second page that names a record already read costs nothing.
 */

import React, { useEffect, useSyncExternalStore } from 'react';
import { ObjectIconTile, Skeleton, resolveIcon } from '@object-ui/components';
import { buildExpandFields, declaredNameField, extractRecords, getRecordDisplayName, isEmptyValue, resolveNameField, withoutDeniedFields } from '@object-ui/core';
import type { CellRendererProps, RecordPointer } from '@object-ui/fields';
import { createSafeTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { useObjectLabel, useRelatedRecordActions } from '@object-ui/react';
import { resolveGridCellRendering } from './cellRendererResolution';
import { PhoneCardTitleFace, titleFieldDrawsWidgetFace, titleFieldStoresOptionCode } from './objectGridPhoneCardFace';

/** The two reads the cell makes. Structural, so the console's adapter fits. */
export interface RecordPointerSource {
  find?: (objectName: string, params?: Record<string, unknown>) => Promise<unknown>;
  getObjectSchema?: (objectName: string) => Promise<unknown>;
}

type RecordAnswer =
  | { state: 'pending' }
  | { state: 'readable'; record: Record<string, unknown> }
  | { state: 'unreadable' };

type DefAnswer =
  | { state: 'pending' }
  | { state: 'ok'; def: ObjectDefLike }
  | { state: 'unavailable' };

interface ObjectDefLike {
  name?: string;
  label?: string;
  icon?: string;
  color?: string;
  [key: string]: unknown;
}

/** Everything one data source has answered, and what it still owes. */
interface PointerStore {
  records: Map<string, RecordAnswer>;
  defs: Map<string, DefAnswer>;
  /** Ids queued for the next flush, per target object. */
  queued: Map<string, Set<string>>;
  /** Settles once `defs` holds a settled answer for the object. */
  defSettled: Map<string, Promise<void>>;
  /** Whether the viewer may read a field; the latest cell to ask supplies it. */
  canReadField: (objectName: string, field: string) => boolean;
  flushScheduled: boolean;
  listeners: Set<() => void>;
  /** Bumped on every settled answer; what `useSyncExternalStore` compares. */
  version: number;
}

/**
 * The most ids one `find` asks for. A page is at most a few hundred rows, so
 * this only splits an unusually large page; the request carries `$top` equal
 * to its id count, so the server's default window never truncates it.
 */
const MAX_IDS_PER_READ = 200;

const stores = new WeakMap<object, PointerStore>();

/** The field gate before a permission policy has answered: nothing is filtered. */
const readsEveryField = (): boolean => true;

function storeFor(source: object): PointerStore {
  let store = stores.get(source);
  if (!store) {
    store = {
      records: new Map(),
      defs: new Map(),
      queued: new Map(),
      defSettled: new Map(),
      canReadField: readsEveryField,
      flushScheduled: false,
      listeners: new Set(),
      version: 0,
    };
    stores.set(source, store);
  }
  return store;
}

function recordKey(objectName: string, recordId: string): string {
  return `${objectName}::${recordId}`;
}

function settle(store: PointerStore): void {
  store.version += 1;
  for (const listener of store.listeners) listener();
}

function readDef(source: RecordPointerSource, store: PointerStore, objectName: string): void {
  if (store.defs.has(objectName)) return;
  if (typeof source.getObjectSchema !== 'function') {
    store.defs.set(objectName, { state: 'unavailable' });
    store.defSettled.set(objectName, Promise.resolve());
    return;
  }
  store.defs.set(objectName, { state: 'pending' });
  // The executor runs synchronously, so a source that THROWS lands in the same
  // branch as one that rejects.
  const settled = new Promise<unknown>((resolve) => resolve(source.getObjectSchema!(objectName))).then(
    (def) => {
      store.defs.set(
        objectName,
        def && typeof def === 'object' ? { state: 'ok', def: def as ObjectDefLike } : { state: 'unavailable' },
      );
      settle(store);
    },
    () => {
      store.defs.set(objectName, { state: 'unavailable' });
      settle(store);
    },
  );
  store.defSettled.set(objectName, settled);
}

/**
 * The `$expand` a read of `objectName` carries: its name field, when that field
 * is a reference (`lookup`, `master_detail`, `user`, …) the viewer may read. A
 * session is named by its user, and the user id it stores is no name; expanded,
 * the name ladder reads the user's name off the embedded record, as the record
 * page's own title does. Every other name field reads as stored.
 */
function nameFieldExpand(store: PointerStore, objectName: string): string[] {
  const answer = store.defs.get(objectName);
  if (answer?.state !== 'ok') return [];
  const nameField = resolveNameField(answer.def);
  const fields = answer.def.fields;
  if (!nameField || !fields || typeof fields !== 'object' || Array.isArray(fields)) return [];
  return buildExpandFields(fields as Record<string, unknown>, [nameField]).filter((f) =>
    store.canReadField(objectName, f),
  );
}

function flush(source: RecordPointerSource, store: PointerStore): void {
  store.flushScheduled = false;
  const queued = Array.from(store.queued.entries());
  store.queued.clear();
  for (const [objectName, idSet] of queued) {
    const ids = Array.from(idSet);
    for (let start = 0; start < ids.length; start += MAX_IDS_PER_READ) {
      const chunk = ids.slice(start, start + MAX_IDS_PER_READ);
      const markAll = (answer: (id: string) => RecordAnswer) => {
        for (const id of chunk) store.records.set(recordKey(objectName, id), answer(id));
        settle(store);
      };
      if (typeof source.find !== 'function') {
        markAll(() => ({ state: 'unreadable' }));
        continue;
      }
      // The read waits for the definition (already in flight, one per object)
      // so it knows whether the name field needs expanding.
      (store.defSettled.get(objectName) ?? Promise.resolve())
        .then(() => {
          const expand = nameFieldExpand(store, objectName);
          return source.find!(objectName, {
            $filter: { id: { $in: chunk } },
            $top: chunk.length,
            ...(expand.length > 0 ? { $expand: expand } : {}),
          });
        })
        .then(
        (result) => {
          const byId = new Map<string, Record<string, unknown>>();
          for (const row of extractRecords(result) as Array<Record<string, unknown>>) {
            const id = row?.id ?? row?._id;
            if (id != null) byId.set(String(id), row);
          }
          // An id the read did not return is unreadable: deleted and not
          // visible are one answer (see the module header).
          markAll((id) => {
            const record = byId.get(id);
            return record ? { state: 'readable', record } : { state: 'unreadable' };
          });
        },
        () => markAll(() => ({ state: 'unreadable' })),
      );
    }
  }
}

/** Queue one target for the next batched read, unless it is already known. */
function requestRecord(
  source: RecordPointerSource,
  objectName: string,
  recordId: string,
  canReadField: (objectName: string, field: string) => boolean,
): void {
  const store = storeFor(source);
  store.canReadField = canReadField;
  readDef(source, store, objectName);
  const key = recordKey(objectName, recordId);
  if (store.records.has(key)) return;
  store.records.set(key, { state: 'pending' });
  let ids = store.queued.get(objectName);
  if (!ids) {
    ids = new Set();
    store.queued.set(objectName, ids);
  }
  ids.add(recordId);
  if (!store.flushScheduled) {
    store.flushScheduled = true;
    // A macrotask, not a microtask: every cell of the page commits its effect
    // before the flush runs, so the page shares one read per object.
    setTimeout(() => flush(source, store), 0);
  }
}

const NO_SOURCE_STORE: PointerStore = {
  records: new Map(),
  defs: new Map(),
  queued: new Map(),
  defSettled: new Map(),
  canReadField: readsEveryField,
  flushScheduled: false,
  listeners: new Set(),
  version: 0,
};

function useStoreVersion(store: PointerStore): number {
  return useSyncExternalStore(
    (listener) => {
      store.listeners.add(listener);
      return () => {
        store.listeners.delete(listener);
      };
    },
    () => store.version,
    () => store.version,
  );
}

/** The subset of `usePermissions()` {@link hasReadPath} reads. */
interface ReadPathPrincipal {
  isLoaded?: boolean;
  can?: (object: string, action: 'read') => boolean;
  getObjectApiOperations?: (object: string) => readonly string[] | undefined;
}

/**
 * Whether the viewer can read records of `objectName` through the data API at
 * all — the `find` this cell batches. No when the policy denies object-level
 * `read`, or when the object's effective operation set leaves `list` out (no
 * set: unrestricted, so yes). An unanswered policy answers yes.
 */
function hasReadPath(perms: ReadPathPrincipal | null | undefined, objectName: string): boolean {
  if (!perms?.isLoaded) return true;
  if (typeof perms.can === 'function' && !perms.can(objectName, 'read')) return false;
  const ops = perms.getObjectApiOperations?.(objectName);
  return !Array.isArray(ops) || ops.includes('list');
}

const useRecordPointerTranslation = createSafeTranslation(
  { 'grid.recordUnavailable': '{{object}} · record unavailable' },
  'grid.recordUnavailable',
);

export interface RecordPointerCellProps {
  /** The pair `resolveRecordPointer` answered for this row. */
  pointer: RecordPointer;
  /** Where the target is read from: the grid's own data source. */
  dataSource?: RecordPointerSource | null;
}

/**
 * The record's name drawn through its name field's own face (objectstack#41947),
 * or `null` to keep the ladder's text. A declared name field whose `widget`
 * promotes its stored text to a read cell (`object-ref`, `setting-ref`) stores
 * a machine name the face names: an import job titled by `object_name` reads
 * as the object's label, a setting titled by `key` as the setting's label. A
 * name field that is a choice stores the option's code, and its face reads the
 * option's label (objectstack#45507). Both rules are the phone card title's
 * (`titleFieldDrawsWidgetFace`, `titleFieldStoresOptionCode`), shared; the face
 * is drawn with no link of its own, since the cell's anchor already opens the
 * record. A value the row lacks (empty, or a field the viewer may not read)
 * keeps the ladder, which then reads the next rung.
 */
function recordNameFace(def: ObjectDefLike, row: Record<string, unknown>): React.ReactElement | null {
  const nameKey = declaredNameField(def);
  if (typeof nameKey !== 'string' || nameKey === '') return null;
  const fields = def.fields as Record<string, unknown> | undefined;
  const fieldDef = fields && typeof fields === 'object' ? fields[nameKey] : undefined;
  if (isEmptyValue(row[nameKey])) return null;
  if (!titleFieldDrawsWidgetFace(fieldDef) && !titleFieldStoresOptionCode(fieldDef)) return null;
  const { Renderer } = resolveGridCellRendering(fieldDef as Parameters<typeof resolveGridCellRendering>[0]);
  return (
    <PhoneCardTitleFace>
      <NameFieldFace
        Renderer={Renderer}
        objectName={def.name}
        fieldName={nameKey}
        value={row[nameKey]}
        field={fieldDef as CellRendererProps['field']}
        dependentValues={row}
      />
    </PhoneCardTitleFace>
  );
}

/** A name field's cell, its options (when it declares any) in the reader's language. */
function NameFieldFace({ Renderer, objectName, fieldName, field, ...cell }: CellRendererProps & {
  Renderer: React.FC<CellRendererProps>;
  objectName: string | undefined;
  fieldName: string;
}): React.ReactElement {
  const { translateOptions } = useObjectLabel();
  const options = (field as { options?: Parameters<typeof translateOptions>[2] }).options;
  const drawn = objectName && Array.isArray(options)
    ? { ...field, options: translateOptions(objectName, fieldName, options) }
    : field;
  return <Renderer {...cell} field={drawn as CellRendererProps['field']} />;
}

/** Draws the record a pointer pair names: its icon and name, or "unavailable". */
export function RecordPointerCell({ pointer, dataSource }: RecordPointerCellProps): React.ReactElement {
  const { objectName, recordId } = pointer;
  const store = dataSource ? storeFor(dataSource) : NO_SOURCE_STORE;
  useStoreVersion(store);

  const perms = usePermissions();
  // An unanswered policy filters nothing, as the record page's own `$expand`
  // gate defers; the server masks a denied field either way.
  const canReadField = perms?.isLoaded
    ? (object: string, field: string) => perms.checkField(object, field, 'read')
    : readsEveryField;

  const reachable = hasReadPath(perms, objectName);

  useEffect(() => {
    if (!dataSource) return;
    // An object the viewer has no read path to is never asked for its
    // records; its definition still names the cell.
    if (reachable) requestRecord(dataSource, objectName, recordId, canReadField);
    else readDef(dataSource, storeFor(dataSource), objectName);
    // `canReadField` is read when the batch flushes, never compared: re-keying
    // on it would re-run the request for an answer already cached.
  }, [dataSource, objectName, recordId, reachable]);

  const { objectLabel } = useObjectLabel();
  const { t } = useRecordPointerTranslation();
  const recordLinks = useRelatedRecordActions();

  const defAnswer: DefAnswer = dataSource ? store.defs.get(objectName) ?? { state: 'pending' } : { state: 'unavailable' };
  const recordAnswer: RecordAnswer | null = !reachable
    ? null
    : dataSource
      ? store.records.get(recordKey(objectName, recordId)) ?? { state: 'pending' }
      : { state: 'unreadable' };

  if (defAnswer.state === 'pending' || recordAnswer?.state === 'pending') {
    return (
      <span data-record-pointer="loading" role="status" aria-busy="true" className="block">
        <Skeleton className="h-4 w-24" />
      </span>
    );
  }

  const def = defAnswer.state === 'ok' ? defAnswer.def : null;
  // The served label as given — the server already translated it — and the
  // bundle only when none is served (objectstack#30390).
  const typeLabel = def?.label || objectLabel({ name: objectName, label: objectName });
  const Icon = def?.icon ? resolveIcon(def.icon) : null;
  // The target object's tile, in its colour, as the menu draws it
  // (objectstack#35985).
  const icon = Icon ? <ObjectIconTile glyph={Icon} color={def?.color} size="xs" /> : null;

  if (!recordAnswer) {
    return (
      <span data-record-pointer="unreached" className="flex min-w-0 items-center gap-1.5" title={recordId}>
        {icon}
        <span className="truncate">{typeLabel}</span>
      </span>
    );
  }

  if (def && recordAnswer.state === 'readable') {
    const row = withoutDeniedFields(recordAnswer.record, perms, objectName);
    const face = recordNameFace(def, row);
    const text = getRecordDisplayName(def as Parameters<typeof getRecordDisplayName>[0], row);
    const name = face ?? text;
    const href = recordLinks?.recordHref ? recordLinks.recordHref(objectName, recordId) : null;
    return (
      // The whole name on hover, as the cell cuts a long one. A name field drawn
      // through its own face stores a machine name, which is no hover text.
      <span data-record-pointer="readable" className="flex min-w-0 items-center gap-1.5" title={face ? undefined : text}>
        {icon}
        {href ? (
          <a
            href={href}
            className="min-w-0 truncate text-primary underline-offset-4 hover:underline"
            onClick={(e) => {
              // The row opens ITS own record on click; following the pointer
              // must not also do that.
              e.stopPropagation();
              // Modifier and non-primary clicks belong to the browser.
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              if (!recordLinks?.openRecord) return;
              e.preventDefault();
              recordLinks.openRecord(objectName, recordId);
            }}
          >
            {name}
          </a>
        ) : (
          <span className="truncate">{name}</span>
        )}
      </span>
    );
  }

  // `unreadable`, or a record with no definition to name it by.
  const unavailable = String(t('grid.recordUnavailable', { object: typeLabel }));
  return (
    <span
      data-record-pointer="unreadable"
      className="flex min-w-0 items-center gap-1.5 text-muted-foreground"
      title={recordId}
    >
      {icon}
      <span className="truncate italic">{unavailable}</span>
    </span>
  );
}
