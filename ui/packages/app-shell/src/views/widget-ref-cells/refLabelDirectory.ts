/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The label directory behind the console's faces for the two widget-hinted
 * reference keys of `@object-ui/fields` (objectui#12613): `object-ref` (a stored
 * object name) and `recipient-picker` (a stored recipient id or name, whose kind
 * a sibling `recipient_type` names).
 *
 * ## Where each answer comes from
 *
 *   - `object-ref` → the console's metadata store, `ensureType('object')`: the
 *     same `GET /meta/object` list `ObjectRefField` offers, as full object
 *     definitions, so the label AND the icon come from one read the console
 *     already caches for the session;
 *   - a record kind (`user`, `team`, `business_unit`, `unit_and_subordinates`,
 *     `RECIPIENT_RECORD_KINDS`) → the stored ids THEMSELVES, read by exact id:
 *     every id any cell asks for in one tick goes out as one `$in` query per
 *     kind. ⛔ Not the picker's candidate list: that query stops at 500 rows by
 *     name, and a recipient past it is a real recipient the list must still
 *     name. The ROW is kept, and its label is built at render with the fields
 *     the viewer may not read removed (`withoutDeniedFields`), as the lookup
 *     picker builds its option labels;
 *   - a registry kind (`position`, `RECIPIENT_REGISTRY_KINDS`) → the metadata
 *     store, `ensureType(<type>)`, the reader `RecipientPickerField` lists it
 *     with;
 *   - a two-source kind (`queue`, `RECIPIENT_REGISTRY_AND_RECORD_KINDS`,
 *     ADR-0142 D7) → both lists the picker reads, the metadata store's
 *     `ensureType(<type>)` and the organization's rows of `<object>`, merged by
 *     `mergeQueueCandidates`, the picker's own merge. A catalog read like a
 *     registry kind's, so it carries the picker's 500-row cap on the rows: a
 *     queue past it is `unresolved` and draws its stored name;
 *   - the `field` kind → the shared object's schema through
 *     `deriveUserFields`, the picker's own column derivation; for a rule that
 *     takes a BUSINESS UNIT from the record, any field of that object by its label
 *     (which fields may be named is the server's verdict, not this reader's);
 *   - `setting-ref` (a setting's key, named with the row's `namespace`,
 *     objectstack#41947) → the settings manifest list, `GET /api/settings`,
 *     read once: the manifests the reader may read, which are exactly the
 *     namespaces whose rows the data API serves them. The key's label is the
 *     manifest's literal, translated at render by the settings pages' own
 *     convention (`resolveSettingsText`), so it follows the reader's language;
 *   - `job-ref` (the name a job is scheduled under, objectstack#45905) → the
 *     loaded translations, `messages.jobName_<stored name>`, contributed by
 *     the package that schedules the job. A job without one is a flow's or an
 *     app's (objectstack#46018), and is named by the metadata store's `flow`
 *     or `job` list; a flow's wait timer names a run, whose row names the flow;
 *   - `notification-topic` (the topic a notification was sent under) → the
 *     messaging service's preference options, the list the edit widget offers,
 *     read once per language: the sender's own name for the topic, served in
 *     the language asked for;
 *   - `sharing-rule-ref` (a sharing grant's `source_id`, objectstack#39706) →
 *     the metadata store's `ensureType('sharing_rule')` by NAME (a declared
 *     rule, which has no row), and otherwise `sys_sharing_rule` by exact row
 *     id (an organization's rule), batched like a record kind.
 *
 * Nothing is read per cell: a catalog (the objects, a registry type, one
 * object's user columns) is read the first time any cell asks it, and again
 * only for a name it lacks; record ids are batched per kind, once per data
 * source.
 *
 * ## The answers a face gets
 *
 *   - `unasked` — the edit widget could not list it either: no data source, no
 *     sibling kind, a kind it does not know, no metadata store for a store-read
 *     kind. The face draws the stored text exactly as the text cell does, so a
 *     call site that cannot supply what the face needs changes nothing.
 *   - `pending` — asked, not answered yet. Drawn the same as `unasked`.
 *   - `resolved` — the label (and, for an object, its icon).
 *   - `unresolved` — the read answered without the value (a deleted record, a
 *     renamed object), or failed (no read access). The face draws the raw
 *     stored value, muted, never a blank.
 *
 * ## Cache lifetime
 *
 * A catalog name that was not found is asked again by the next cell that
 * mounts with it, since it may have been created meanwhile. Every other answer
 * (a sharing rule called deleted, too: {@link LabelBook.askSharingRule} asks
 * once) lives for the data source's lifetime, which is the page session: a
 * display label, not a decision input, so an item renamed mid-session reading
 * its old label until reload is the right trade (the same one
 * `useApproverDirectory` makes). Keyed by the data source object, so two hosts,
 * and two tests, never share an answer. The record LABEL is not cached: it is
 * rebuilt from the cached row on every render, so a read policy that loads
 * after the row arrived relabels the cell.
 *
 * ## Why it lives here, behind a lazy import
 *
 * Every `packages/fields` module rides the console's eager `ui-components`
 * chunk, whatever imports it lazily (`scripts/vite-ineffective-dynamic-imports.ts`
 * says why), and that chunk has a ceiling of its own in
 * `scripts/check-eager-closure-budget.mjs` with no room for a label reader. So
 * `@object-ui/fields` keeps the rule and the keys with a text default, as it
 * does for `RECORD_POINTER_CARD_TYPE`, and this package registers the faces,
 * loading this module and the faces only when a cell first draws one
 * (`./widget-ref-cell-renderers.tsx`).
 */

import React from 'react';
import { MetadataCtx, SchemaRendererContext } from '@object-ui/react';
import { extractRecords, withoutDeniedFields } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { useFlowLabelTranslations, useObjectTranslation } from '@object-ui/i18n';
import { resolveSettingsText } from '../../utils/settingsText.js';
import type { DataSource } from '@object-ui/types';
import {
  FIELD_RECIPIENT_TYPE,
  RECIPIENT_RECORD_KINDS,
  RECIPIENT_REGISTRY_AND_RECORD_KINDS,
  RECIPIENT_REGISTRY_KINDS,
  deriveUserFields,
  mergeQueueCandidates,
  readsUnitFromRecord,
  recipientCandidateLabel,
} from '@object-ui/fields';
import { fieldLabelsOf } from '../setup/sharing-rule-form/useFieldLabels.js';

/** What a face knows about one stored reference. See the module doc. */
export type RefLabel =
  | { readonly state: 'unasked' }
  | { readonly state: 'pending' }
  | { readonly state: 'resolved'; readonly label: string; readonly icon?: string }
  | { readonly state: 'unresolved' };

/** A book entry: a `RefLabel`, or — for a record kind — the row it was read as. */
type Entry = RefLabel | { readonly state: 'record'; readonly row: Readonly<Record<string, unknown>> };

const UNASKED: RefLabel = Object.freeze({ state: 'unasked' });
const PENDING: RefLabel = Object.freeze({ state: 'pending' });
const UNRESOLVED: RefLabel = Object.freeze({ state: 'unresolved' });

/**
 * The record kind a `sharing-rule-ref` value is read as when no declared rule
 * holds its name: an organization's own `sys_sharing_rule` row, by exact id.
 * Not a recipient kind, so it lives here rather than in the picker's table.
 */
const SHARING_RULE_RECORD_KIND = 'sharing_rule_row';
const SHARING_RULE_RECORD = Object.freeze({ object: 'sys_sharing_rule', storeField: 'id' });
/** The registry type a declared sharing rule is listed under (`GET /meta/sharing_rule`). */
const DECLARED_SHARING_RULE_TYPE = 'sharing_rule';

/** The run a flow's wait timer belongs to: read for its flow's name alone, never for the run's stored state. */
const AUTOMATION_RUN_KIND = 'automation_run';
const AUTOMATION_RUN = Object.freeze({
  object: 'sys_automation_run',
  storeField: 'id',
  select: Object.freeze(['id', 'flow_name']),
});

/** The `{ object, storeField }` a record kind is read from, and the columns to read where not all of them. */
function recordKindMapping(
  kind: string,
): { object: string; storeField: string; select?: readonly string[] } | undefined {
  if (kind === SHARING_RULE_RECORD_KIND) return SHARING_RULE_RECORD;
  if (kind === AUTOMATION_RUN_KIND) return AUTOMATION_RUN;
  return RECIPIENT_RECORD_KINDS[kind];
}

/** One queued record read: the entry it fills, and what a miss or a failure leaves there. */
interface RecordAsk {
  key: string;
  onMiss: RefLabel;
  onFail: RefLabel;
}

/** At most this many ids go into one `$in` query. */
const ID_QUERY_CHUNK = 100;

/** One catalog member's face: its label, and an icon when the list has one. */
interface CatalogItem {
  label: string;
  icon?: string;
}
/** A catalog's members by name, or `null` when its read failed. */
type Catalog = ReadonlyMap<string, CatalogItem> | null;
type CatalogLoad = () => Promise<ReadonlyMap<string, CatalogItem>>;
/** One read of a catalog: its answer, and the same answer held once it arrived (`undefined` until then). */
interface CatalogRead {
  readonly answer: Promise<Catalog>;
  held?: Catalog;
}

/** Every answer one data source has given, and the reads still in flight. */
class LabelBook {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();
  private readonly catalogs = new Map<string, CatalogRead>();
  /** Keys drawn `unresolved` whose name is being asked once more. */
  private readonly askedAgain = new Set<string>();
  /** Record kind → id → the ask it fills, waiting for the next flush. */
  private recordQueue = new Map<string, Map<string, RecordAsk>>();
  private flushScheduled = false;

  constructor(private readonly dataSource: DataSource) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  read(key: string): Entry | undefined {
    return this.entries.get(key);
  }

  private publish(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /**
   * Ask catalog `catalogId` for `name`, loading it with `load` the first time
   * any cell asks it. The answer is published from a promise callback, so a
   * subscriber registering right now always hears it.
   *
   * An answer that named the value is kept. `unresolved` is not final: a cell
   * that subscribes later asks again, and draws the raw value meanwhile.
   */
  ask(catalogId: string, name: string, key: string, load: CatalogLoad, onFail: RefLabel = UNRESOLVED): void {
    const known = this.entries.get(key);
    if (known && known.state !== 'unresolved') return;
    if (this.askedAgain.has(key)) return;
    if (known) this.askedAgain.add(key);
    else this.entries.set(key, PENDING);
    void this.catalog(catalogId, name, load).then((map) => {
      this.askedAgain.delete(key);
      const item = map?.get(name);
      this.entries.set(key, item ? Object.freeze({ state: 'resolved', ...item }) : map ? UNRESOLVED : onFail);
      this.publish();
    });
  }

  /**
   * Catalog `catalogId` as far as `name` needs it; `null` when its read failed.
   * A list that arrived earlier is no proof that `name` does not exist: a
   * position created since is not on it (objectstack#47928). So a name it lacks
   * reads the list again, once for every cell that asks while that read is out.
   */
  private catalog(catalogId: string, name: string, load: CatalogLoad): Promise<Catalog> {
    const last = this.catalogs.get(catalogId);
    if (last && (last.held === undefined || last.held?.has(name))) return last.answer;
    const read: CatalogRead = {
      answer: Promise.resolve()
        .then(load)
        .catch(() => null)
        .then((map) => (read.held = map)),
    };
    this.catalogs.set(catalogId, read);
    return read.answer;
  }

  /** Ask for one record of a record kind by its stored id; batched per kind. */
  askRecord(kind: string, id: string, key: string): void {
    if (this.entries.has(key)) return;
    this.entries.set(key, PENDING);
    this.queueRecord(kind, id, { key, onMiss: UNRESOLVED, onFail: UNRESOLVED });
  }

  /**
   * Ask for the sharing rule a grant's `source_id` names (objectstack#39706).
   * The value is one of two things, and nothing on the row says which: a
   * DECLARED rule's name (the rule has no row) or an organization rule's
   * `sys_sharing_rule` row id. So the declared list, `loadDeclared`, is asked
   * first, by name; a value it does not hold is then read as a row id, batched
   * with every other one asked this tick.
   *
   * Only an answer from BOTH reads that holds the value nowhere is
   * `unresolved` (the rule was deleted). A read that failed leaves `unasked`,
   * so the face draws the stored text rather than calling a rule it could not
   * look up deleted.
   */
  askSharingRule(id: string, key: string, loadDeclared: CatalogLoad): void {
    if (this.entries.has(key)) return;
    this.entries.set(key, PENDING);
    void this.catalog(`registry:${DECLARED_SHARING_RULE_TYPE}`, id, loadDeclared).then((declared) => {
      const item = declared?.get(id);
      if (item) {
        this.entries.set(key, Object.freeze({ state: 'resolved', ...item }));
        this.publish();
        return;
      }
      this.queueRecord(SHARING_RULE_RECORD_KIND, id, {
        key,
        onMiss: declared ? UNRESOLVED : UNASKED,
        onFail: UNASKED,
      });
    });
  }

  private queueRecord(kind: string, id: string, recordAsk: RecordAsk): void {
    let ids = this.recordQueue.get(kind);
    if (!ids) {
      ids = new Map();
      this.recordQueue.set(kind, ids);
    }
    ids.set(id, recordAsk);
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    queueMicrotask(() => {
      this.flushScheduled = false;
      const queue = this.recordQueue;
      this.recordQueue = new Map();
      for (const [queuedKind, queuedIds] of queue) void this.readRecords(queuedKind, queuedIds);
    });
  }

  /** One `$in` query per kind (per chunk) over the ids asked this tick. */
  private async readRecords(kind: string, ids: ReadonlyMap<string, RecordAsk>): Promise<void> {
    const mapping = recordKindMapping(kind);
    const rowsById = new Map<string, Readonly<Record<string, unknown>>>();
    let failed = !mapping;
    if (mapping) {
      try {
        const all = [...ids.keys()];
        for (let i = 0; i < all.length; i += ID_QUERY_CHUNK) {
          const chunk = all.slice(i, i + ID_QUERY_CHUNK);
          const res = await this.dataSource.find(mapping.object, {
            $filter: { [mapping.storeField]: { $in: chunk } },
            $top: chunk.length,
            ...(mapping.select ? { $select: [...mapping.select] } : {}),
          });
          for (const row of extractRecords(res)) {
            const stored = (row as Record<string, unknown> | null)?.[mapping.storeField];
            if (stored != null) rowsById.set(String(stored), row as Readonly<Record<string, unknown>>);
          }
        }
      } catch {
        failed = true;
      }
    }
    for (const [id, { key, onMiss, onFail }] of ids) {
      const row = failed ? undefined : rowsById.get(id);
      this.entries.set(key, row ? Object.freeze({ state: 'record', row }) : failed ? onFail : onMiss);
    }
    this.publish();
  }
}

const books = new WeakMap<DataSource, LabelBook>();

function bookFor(dataSource: DataSource): LabelBook {
  let book = books.get(dataSource);
  if (!book) {
    book = new LabelBook(dataSource);
    books.set(dataSource, book);
  }
  return book;
}

const noSubscription = (): (() => void) => () => {};

/**
 * The one store subscription both faces make: the entry under `key`, asked by
 * `ask` when a cell first subscribes (`key` '' = nothing can be asked). `ask` is
 * read through a ref so a render's fresh closure never re-subscribes a cell.
 */
function useBookEntry(dataSource: DataSource | null, key: string, ask: (book: LabelBook) => void): Entry {
  const book = key && dataSource ? bookFor(dataSource) : null;
  const askRef = React.useRef(ask);
  // An effect, so it runs before the subscription's own effect below.
  React.useEffect(() => {
    askRef.current = ask;
  });
  const subscribe = React.useCallback(
    (listener: () => void) => {
      if (!book) return noSubscription();
      const off = book.subscribe(listener);
      askRef.current(book);
      return off;
    },
    [book, key],
  );
  const getSnapshot = React.useCallback(() => (book ? book.read(key) ?? PENDING : UNASKED), [book, key]);
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * The console's metadata store, read raw — an absent store and an empty
 * registry are different facts — and through a ref, because the store's
 * context value is rebuilt whenever any type it caches settles (AGENTS.md #10).
 */
function useMetadataStoreRef() {
  const store = React.useContext(MetadataCtx);
  const ref = React.useRef(store);
  React.useEffect(() => {
    ref.current = store;
  });
  return { present: !!store, ref };
}

/** The registered object a stored `object-ref` value names: its label and icon. */
export function useObjectRefLabel(value: unknown): RefLabel {
  const dataSource = React.useContext(SchemaRendererContext)?.dataSource ?? null;
  const store = useMetadataStoreRef();
  const name = typeof value === 'string' ? value : '';
  const key = name && store.present ? JSON.stringify(['object', name]) : '';
  return useBookEntry(dataSource, key, (book) =>
    book.ask('object', name, key, async () => {
      const items = (await store.ref.current?.ensureType('object')) ?? [];
      const map = new Map<string, CatalogItem>();
      for (const item of Array.isArray(items) ? items : []) {
        if (typeof item?.name !== 'string' || !item.name) continue;
        map.set(item.name, {
          label: typeof item.label === 'string' ? item.label : '',
          ...(typeof item.icon === 'string' && item.icon ? { icon: item.icon } : {}),
        });
      }
      return map;
    }),
  ) as RefLabel;
}

/** The served label of one field of a registered object. Nothing is asked for an empty `field`. */
export function useFieldRefLabel(object: string, field: string): RefLabel {
  const dataSource = React.useContext(SchemaRendererContext)?.dataSource ?? null;
  const store = useMetadataStoreRef();
  const key = field && store.present ? JSON.stringify(['object-field', object, field]) : '';
  return useBookEntry(dataSource, key, (book) =>
    book.ask(`object-field:${object}`, field, key, async () => {
      const items = (await store.ref.current?.ensureType('object')) ?? [];
      const fields = (Array.isArray(items) ? items : []).find((item) => item?.name === object)?.fields;
      const map = new Map<string, CatalogItem>();
      for (const [key, def] of Object.entries((fields ?? {}) as Record<string, { name?: unknown; label?: unknown } | null>)) {
        const name = Array.isArray(fields) ? def?.name : key;
        if (typeof name === 'string' && typeof def?.label === 'string' && def.label) map.set(name, { label: def.label });
      }
      return map;
    }),
  ) as RefLabel;
}

/**
 * The recipient a stored `recipient-picker` value names. `dependentValues` is
 * the row's sibling values, as the edit widget gets them; without them the kind
 * is unknown and nothing is asked.
 */
export function useRecipientLabel(
  value: unknown,
  dependentValues: Readonly<Record<string, unknown>> | undefined,
): RefLabel {
  const dataSource = React.useContext(SchemaRendererContext)?.dataSource ?? null;
  const store = useMetadataStoreRef();
  const perms = usePermissions();
  // The same sibling reads the edit widget makes: `recipient_type` picks the
  // kind, and in `field` mode `object_name` names the object whose columns
  // are offered — both declared in the field's own `dependsOn`.
  const kind = String(dependentValues?.recipient_type ?? '');
  const objectName = String(dependentValues?.object_name ?? '');
  const record = RECIPIENT_RECORD_KINDS[kind];
  const registry = RECIPIENT_REGISTRY_KINDS[kind];
  const twoSource = RECIPIENT_REGISTRY_AND_RECORD_KINDS[kind];
  // Any field of the object for a rule that takes the unit from the record, else its user fields.
  const fieldCatalog = readsUnitFromRecord(dependentValues) ? 'unit-field' : 'field';
  const id = dependentValues && typeof value === 'string' ? value : '';
  const key = !id
    ? ''
    : record
      ? typeof dataSource?.find === 'function' ? JSON.stringify(['record', kind, id]) : ''
      : registry
        ? store.present ? JSON.stringify(['registry', registry.type, id]) : ''
        : twoSource
          // Both readers or none, as the picker requires them.
          ? store.present && typeof dataSource?.find === 'function'
            ? JSON.stringify(['two-source', twoSource.type, id])
            : ''
          : kind === FIELD_RECIPIENT_TYPE && objectName && typeof dataSource?.getObjectSchema === 'function'
            ? JSON.stringify([fieldCatalog, objectName, id])
            : '';
  const entry = useBookEntry(dataSource, key, (book) => {
    if (record) return book.askRecord(kind, id, key);
    if (registry) {
      return book.ask(`registry:${registry.type}`, id, key, async () => {
        const items = (await store.ref.current?.ensureType(registry.type)) ?? [];
        const map = new Map<string, CatalogItem>();
        for (const item of Array.isArray(items) ? items : []) {
          if (typeof item?.name === 'string' && item.name) {
            map.set(item.name, { label: recipientCandidateLabel(registry.labelFields, item) });
          }
        }
        return map;
      });
    }
    if (twoSource) {
      return book.ask(`two-source:${twoSource.type}`, id, key, async () => {
        const [declared, rows] = await Promise.allSettled([
          store.ref.current?.ensureType(twoSource.type) ?? Promise.resolve([]),
          dataSource ? dataSource.find(twoSource.object, { $top: 500, $orderby: { name: 'asc' } }) : Promise.resolve([]),
        ]);
        const map = new Map<string, CatalogItem>();
        const merged = mergeQueueCandidates(
          declared.status === 'fulfilled' ? declared.value : [],
          rows.status === 'fulfilled' ? rows.value : [],
        );
        for (const c of merged) map.set(c.name, { label: c.label });
        return map;
      });
    }
    book.ask(`${fieldCatalog}:${objectName}`, id, key, async () => {
      const schema = dataSource ? await dataSource.getObjectSchema(objectName) : null;
      if (fieldCatalog === 'unit-field') return new Map([...fieldLabelsOf(schema)].map(([name, label]) => [name, { label }]));
      return new Map(deriveUserFields(schema).map((f) => [f.name, { label: f.label }]));
    });
  });
  if (entry.state !== 'record') return entry;
  // Built at render, from the row with the fields this viewer may not read
  // removed, so a policy that loads after the row relabels the cell.
  const shown = withoutDeniedFields(entry.row, perms, record?.object, record ? [record.storeField] : undefined);
  return { state: 'resolved', label: recipientCandidateLabel(record?.labelFields, shown) };
}


/** A rule's display label: its `label`, else its machine name. */
function sharingRuleLabel(rule: Readonly<Record<string, unknown>> | null | undefined): string {
  const label = typeof rule?.label === 'string' ? rule.label.trim() : '';
  if (label) return label;
  return typeof rule?.name === 'string' ? rule.name : '';
}

/**
 * The sharing rule a stored `sharing-rule-ref` value names (objectstack#39706):
 * a grant's `source_id`, which is a declared rule's name or an organization
 * rule's row id ({@link LabelBook.askSharingRule} says how both are read).
 *
 * Only a RULE grant's value names a rule, so the row's `source` sibling must
 * be `rule`; any other row, or one without siblings, asks nothing and its face
 * draws the stored text.
 */
export function useSharingRuleLabel(
  value: unknown,
  dependentValues: Readonly<Record<string, unknown>> | undefined,
): RefLabel {
  const dataSource = React.useContext(SchemaRendererContext)?.dataSource ?? null;
  const store = useMetadataStoreRef();
  const perms = usePermissions();
  const id = dependentValues?.source === 'rule' && typeof value === 'string' ? value : '';
  // Both readers or none: without either, a miss could not be told from a
  // rule the missing reader holds.
  const key = id && store.present && typeof dataSource?.find === 'function'
    ? JSON.stringify(['sharing-rule', id])
    : '';
  const entry = useBookEntry(dataSource, key, (book) =>
    book.askSharingRule(id, key, async () => {
      const items = (await store.ref.current?.ensureType(DECLARED_SHARING_RULE_TYPE)) ?? [];
      // The console's store never rejects: a failed list read resolves `[]`
      // and records the failure as the type's status. An empty list read that
      // way is not "no rule is declared", and taking it as one would call a
      // live declared rule deleted, so it is a failed read here.
      if (store.ref.current?.getTypeStatus?.(DECLARED_SHARING_RULE_TYPE) === 'error') {
        throw new Error(`metadata type ${DECLARED_SHARING_RULE_TYPE} failed to load`);
      }
      const map = new Map<string, CatalogItem>();
      for (const item of Array.isArray(items) ? items : []) {
        if (typeof item?.name === 'string' && item.name) map.set(item.name, { label: sharingRuleLabel(item) });
      }
      return map;
    }),
  );
  if (entry.state !== 'record') return entry;
  // Built at render, from the row with the fields this viewer may not read
  // removed, as a recipient row's label is.
  const shown = withoutDeniedFields(entry.row, perms, SHARING_RULE_RECORD.object, [SHARING_RULE_RECORD.storeField]);
  return { state: 'resolved', label: sharingRuleLabel(shown) || id };
}


/** The settings manifest list the `setting-ref` face names keys from. */
const SETTINGS_CATALOG = 'settings';
const serverBase = (): string =>
  String((import.meta as { env?: { VITE_SERVER_URL?: string } }).env?.VITE_SERVER_URL || '').replace(/\/$/, '');
const settingsListUrl = (): string => `${serverBase()}/api/settings`;

/** A specifier's authored label: a string, or an i18n label's default text. */
function specifierLabel(label: unknown): string {
  if (typeof label === 'string') return label;
  const text = (label as { defaultValue?: unknown } | null)?.defaultValue;
  return typeof text === 'string' ? text : '';
}

/**
 * Every key of every manifest the reader may read, by `namespace` and `key`,
 * with its authored label. Throws on a refusal or a body that is not the
 * declared envelope, so the face draws the stored key rather than calling a
 * live key unknown.
 */
async function loadSettingsCatalog(): Promise<ReadonlyMap<string, CatalogItem>> {
  const res = await createAuthenticatedFetch()(settingsListUrl(), {
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`GET /api/settings answered ${res.status}`);
  const body = (await res.json()) as { success?: unknown; data?: { manifests?: unknown } } | null;
  const manifests = body?.success === true ? body.data?.manifests : undefined;
  if (!Array.isArray(manifests)) throw new Error('GET /api/settings answered no manifest list');
  const map = new Map<string, CatalogItem>();
  for (const manifest of manifests as Array<{ namespace?: unknown; specifiers?: unknown }>) {
    if (typeof manifest?.namespace !== 'string' || !Array.isArray(manifest.specifiers)) continue;
    for (const spec of manifest.specifiers as Array<{ key?: unknown; label?: unknown }>) {
      if (typeof spec?.key !== 'string' || !spec.key) continue;
      map.set(JSON.stringify([manifest.namespace, spec.key]), { label: specifierLabel(spec.label) });
    }
  }
  return map;
}

/**
 * The setting a stored `setting-ref` value names (objectstack#41947): the key,
 * within the namespace the row's `namespace` sibling names, labelled as its
 * settings page labels it, in the reader's language.
 *
 *   - `resolved` — the manifest declares the key: its translated label;
 *   - `unresolved` — the list was read and holds no such key (a namespace no
 *     manifest registers, or one the deployment does not offer here);
 *   - `unasked` — no namespace on the row, no data source, or the list could
 *     not be read: the face draws the stored key as the text cell does.
 */
export function useSettingRefLabel(
  value: unknown,
  dependentValues: Readonly<Record<string, unknown>> | undefined,
): RefLabel {
  const dataSource = React.useContext(SchemaRendererContext)?.dataSource ?? null;
  const { t, i18n } = useObjectTranslation();
  const namespace = typeof dependentValues?.namespace === 'string' ? dependentValues.namespace : '';
  const settingKey = typeof value === 'string' ? value : '';
  const name = namespace && settingKey ? JSON.stringify([namespace, settingKey]) : '';
  const key = name ? JSON.stringify(['setting', namespace, settingKey]) : '';
  const entry = useBookEntry(dataSource, key, (book) =>
    book.ask(SETTINGS_CATALOG, name, key, loadSettingsCatalog, UNASKED),
  ) as RefLabel;
  if (entry.state !== 'resolved') return entry;
  // Translated at render, so a language switch relabels the cell.
  const label = resolveSettingsText(i18n, t, namespace, `keys.${settingKey}.label`, entry.label || settingKey);
  return { state: 'resolved', label: label || settingKey };
}

/** The topics a feature registered, by stored topic, each under the name its sender gives it in `language`. */
async function loadTopicCatalog(language: string): Promise<ReadonlyMap<string, CatalogItem>> {
  const res = await createAuthenticatedFetch()(`${serverBase()}/api/v1/messaging/preference-options`, {
    credentials: 'include',
    headers: { Accept: 'application/json', 'Accept-Language': language },
  });
  if (!res.ok) throw new Error(`GET /api/v1/messaging/preference-options answered ${res.status}`);
  const body = (await res.json()) as { data?: { topics?: unknown } } | null;
  const topics = body?.data?.topics;
  if (!Array.isArray(topics)) throw new Error('GET /api/v1/messaging/preference-options answered no topics list');
  const map = new Map<string, CatalogItem>();
  for (const topic of topics as Array<{ value?: unknown; label?: unknown } | null>) {
    if (typeof topic?.value === 'string' && typeof topic.label === 'string' && topic.label) {
      map.set(topic.value, { label: topic.label });
    }
  }
  return map;
}

/**
 * The topic a stored `notification-topic` value names, in the reader's
 * language. `unresolved` for a topic no feature gives a name; `unasked` where
 * the list could not be read, so a live topic is never called unknown.
 */
export function useNotificationTopicLabel(value: unknown): RefLabel {
  const dataSource = React.useContext(SchemaRendererContext)?.dataSource ?? null;
  const { language } = useObjectTranslation();
  const topic = typeof value === 'string' ? value : '';
  const catalog = `notification-topic:${language}`;
  const key = topic ? JSON.stringify([catalog, topic]) : '';
  return useBookEntry(dataSource, key, (book) =>
    book.ask(catalog, topic, key, () => loadTopicCatalog(language), UNASKED),
  ) as RefLabel;
}

/** Job names hold `:` (`mailbox:imap-sync`), which i18next would take for a namespace. */
const JOB_NAME_KEY = Object.freeze({ nsSeparator: false as const });

/** The flow or the job whose label names a scheduled job: by name, and by package where the stored name says it. */
interface JobSource {
  type: 'flow' | 'job';
  name: string;
  packageId?: string;
}

/**
 * What a stored job name says of the job, by the shapes the schedulers write:
 *
 *   - `flow-schedule:FLOW` and `flow-time-relative:FLOW`, a flow's schedule
 *     (`@objectstack/trigger-schedule`); FLOW is `PACKAGE/NAME` while two
 *     packages hold a flow of the name;
 *   - `flow-wait:RUN:NODE`, the timer of a run parked at a wait step
 *     (`@objectstack/service-automation`): it names the run, whose row names
 *     the flow;
 *   - `NAME`, an app's own job, `PACKAGE:NAME` while another package holds the
 *     name, and either behind `runtime:` for a job stored in the environment
 *     (`@objectstack/runtime`).
 */
function parseJobName(stored: string): { source?: JobSource; runId?: string } {
  const wait = /^flow-wait:([^:]+):./.exec(stored);
  if (wait) return { runId: wait[1] };
  const flow = /^flow-(?:schedule|time-relative):(?:(.+)\/)?([^/]+)$/.exec(stored);
  if (flow) return { source: { type: 'flow', name: flow[2], packageId: flow[1] } };
  const job = /^(?:runtime:)?(?:(.+):)?([^:]+)$/.exec(stored);
  return job ? { source: { type: 'job', name: job[2], packageId: job[1] } } : {};
}

/** The catalog key of `source`. */
const jobSourceKey = ({ name, packageId }: Omit<JobSource, 'type'>): string => JSON.stringify([packageId ?? null, name]);

/**
 * Every listed flow or job by its package and name, and by its name alone. A
 * name two packages give different labels is left out by name alone: the
 * stored name then does not say which of the two it is.
 */
function jobSourceCatalog(items: unknown): ReadonlyMap<string, CatalogItem> {
  const map = new Map<string, CatalogItem>();
  const ambiguous = new Set<string>();
  for (const item of Array.isArray(items) ? items : []) {
    const { name, label: authored, _packageId: packageId } = (item ?? {}) as Record<string, unknown>;
    if (typeof name !== 'string' || !name) continue;
    const label = typeof authored === 'string' && authored.trim() ? authored : name;
    if (typeof packageId === 'string' && packageId) map.set(jobSourceKey({ name, packageId }), { label });
    const bare = jobSourceKey({ name });
    if ((map.get(bare)?.label ?? label) !== label) ambiguous.add(bare);
    map.set(bare, { label });
  }
  for (const bare of ambiguous) map.delete(bare);
  return map;
}

/**
 * The flow of the run `runId`, or `''` until it is read and where no row names
 * it. A parked run's row is stored under the run id; the row kept once the run
 * has ended is stored under `run_` and that id. Both are asked in one read.
 */
function useFlowNameOfRun(runId: string): string {
  const dataSource = React.useContext(SchemaRendererContext)?.dataSource ?? null;
  const readable = !!runId && typeof dataSource?.find === 'function';
  const endedId = `run_${runId}`;
  const keyOf = (id: string) => (readable ? JSON.stringify(['record', AUTOMATION_RUN_KIND, id]) : '');
  const parked = useBookEntry(dataSource, keyOf(runId), (book) =>
    book.askRecord(AUTOMATION_RUN_KIND, runId, keyOf(runId)));
  const ended = useBookEntry(dataSource, keyOf(endedId), (book) =>
    book.askRecord(AUTOMATION_RUN_KIND, endedId, keyOf(endedId)));
  for (const entry of [parked, ended]) {
    if (entry.state === 'record' && typeof entry.row.flow_name === 'string') return entry.row.flow_name;
  }
  return '';
}

/**
 * The job a stored `job-ref` value names, in the reader's language, or
 * `undefined` for one nothing names (its flow or its app is gone, a list that
 * could not be read, a name two packages label differently): the face then
 * draws the stored name. In order:
 *
 *   1. the message the job's package gives it (objectstack#45905). The served
 *      `messages` lie under the `app` namespace (`transformSpecTranslations`),
 *      and nothing is read for them;
 *   2. for a flow's job, the flow's label (objectstack#46018), translated as
 *      every other surface translates it (`flows.<flow>.label`);
 *   3. for an app's own job, the label the app gives it, else its name.
 */
export function useJobRefLabel(value: unknown): string | undefined {
  const { t, i18n } = useObjectTranslation();
  const dataSource = React.useContext(SchemaRendererContext)?.dataSource ?? null;
  const store = useMetadataStoreRef();
  const stored = typeof value === 'string' ? value : '';
  const messageKey = `app.messages.jobName_${stored}`;
  // Asked before it is read: a miss is an app's or a flow's job, not a missing string.
  const named = !!stored && typeof i18n?.exists === 'function' && i18n.exists(messageKey, JOB_NAME_KEY);
  const message: unknown = named ? t(messageKey, JOB_NAME_KEY) : undefined;
  const hasMessage = typeof message === 'string' && !!message;

  const parsed = stored && !hasMessage && store.present ? parseJobName(stored) : {};
  const flowOfRun = useFlowNameOfRun(parsed.runId ?? '');
  const source: JobSource | undefined = parsed.source ?? (flowOfRun ? { type: 'flow', name: flowOfRun } : undefined);
  const key = source ? JSON.stringify(['job-source', source.type, jobSourceKey(source)]) : '';
  const entry = useBookEntry(dataSource, key, (book) => {
    if (!source) return;
    book.ask(`job-source:${source.type}`, jobSourceKey(source), key, async () =>
      jobSourceCatalog(await store.ref.current?.ensureType(source.type)));
  });
  const flowLabel = useFlowLabelTranslations(source?.type === 'flow' ? source.name : '')?.flowLabel;

  if (hasMessage) return message as string;
  if (entry.state !== 'resolved') return undefined;
  return flowLabel ?? entry.label;
}
