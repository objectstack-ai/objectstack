// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stored-metadata conversion pass (ADR-0087 D2 addendum, #3903).
 *
 * Every other entry point into the conversion layer serves **authored
 * source** — `normalizeStackInput` for `defineStack`/`validate`/`lint`, the
 * migration chain for `migrate meta`. Metadata **at rest** (`sys_metadata`
 * rows written by Studio or the runtime authoring APIs) is a different
 * compatibility problem: a row written under protocol N sits unchanged while
 * the platform moves to N+1, N+2, … and there is no author in the loop to
 * read a tombstone or run the chain against it.
 *
 * {@link applyConversionsToStoredItem} is the one primitive every stored-row
 * rehydration seam calls, and it encodes the policy for data at rest:
 *
 * - **The chain the installed release carries replays, including
 *   `retiredFromLoadPath` entries.**
 *   Retirement is an *authoring-surface* event — the schema tombstones the
 *   key so a live author is taught the canonical spelling. A stored row has
 *   no author; refusing its historical shape would not teach anyone, it
 *   would only break data that once worked. But a retirement kit ages out
 *   one major after it retires (ADR-0087 as amended, ruling 6434038284), and
 *   its conversion leaves with it: a row still in that shape is no longer
 *   recognized here, so it must be canonicalized by the stored pass
 *   (`os migrate meta --stored --apply`) on a release that still carries
 *   the row's conversions, before the deployment moves to the release that
 *   drops them.
 * - **Except the default flips a stored row must never take.** A DEFAULT
 *   FLIP's old shape still parses and still means something, so replaying it
 *   over a row is a reinterpretation, sound only where "this row predates the
 *   flip" is a fact — and nothing about a stored row says when it was saved.
 *   {@link STORED_ROWS_NOT_REWRITTEN} names those entries, and this seam
 *   refuses them by id on every read and in `os migrate meta --stored`.
 * - **Idempotent by construction.** Conversions only rewrite shapes they
 *   positively recognize, so re-converting an already-canonical item is a
 *   no-op — seams may safely stack (e.g. a row converted here and again at
 *   `AutomationEngine.registerFlow`).
 * - **Never throws, never validates.** Like {@link applyConversions}, this
 *   only rewrites; gating stays where it belongs (the write path's schema
 *   gate, and the caller's own parse where execution demands one).
 *
 * The **write** path must NOT use this: `saveMetaItem` rejects off-spec
 * bodies with the current schema (tombstones included), which is what keeps
 * new rows canonical and makes this pass a strictly shrinking concern.
 */

import { applyConversions, type ApplyConversionsOptions } from './apply.js';
import { ALL_CONVERSIONS } from './registry.js';
import type { ConversionNotice, ConversionTodoNotice } from './types.js';
import { pluralToSingular, singularToPlural } from '../shared/metadata-collection.zod.js';

/**
 * Stored row types whose conversions walk a stack collection the
 * MANIFEST-COLLECTION maps deliberately do not carry (#19620).
 *
 * `translation` is the first: `PLURAL_TO_SINGULAR` has no `translations`
 * spelling because a stack's `translations` entries are locale-keyed BUNDLES,
 * not named metadata items (`manifest-collection-spelling.ts` says why, and
 * `check:stack-collection-maps` holds that map to the stack schema). But the
 * translation conversions walk exactly that collection and are written for
 * BOTH shapes in it — a bundle entry and a bare `translation` item, the shape a
 * stored row is. Without this entry the stored pass had no collection to wrap
 * a `translation` row in and returned it untouched, so no rehydration seam
 * ever replayed a translation conversion over a stored row — which is how an
 * item's `settings`, taken off the item door by #19620, would have gone on
 * reaching the runtime from rows stored before. Kept HERE rather than added to
 * the shared maps, which would advertise `translations` as a named-item stack
 * collection to every other reader of them.
 *
 * `object_extension` is the second (ADR-0146 D10), for the same reason. A
 * stored extension row is exactly one `objectExtensions` entry (a body that
 * carries `extend` and no `name`), and every conversion that reaches an
 * extension walks that collection. But a stack's `objectExtensions` are not
 * named items either: the registry merges each one into its target, and
 * `check:stack-collection-maps` records the manifest map's omission of the key
 * as deliberate. Without this entry the stored pass returned every stored
 * extension row untouched, so no conversion and no refused-shape detector ever
 * ran over one, and `os migrate meta --stored` read each such row as already
 * on protocol. There is no plural row spelling to add: the protocol's
 * singular/plural read fallback finds none for `object_extension`, and the
 * stored-metadata pass reports a row stored under any other spelling of it as
 * `skipped` before its body is read.
 */
const STORED_ONLY_COLLECTIONS: Readonly<Record<string, string>> = {
  translation: 'translations',
  // The legacy plural row spelling, as the protocol's singular/plural read
  // fallback still finds it.
  translations: 'translations',
  object_extension: 'objectExtensions',
};

/**
 * ADR-0087 entries this seam NEVER replays over a stored row, whatever window
 * it opens: the default flips whose stored reading a ruling decided. Each id
 * owes its reason beside it. Merged into the caller's own
 * `excludeConversionIds`, so no rehydration seam — the database loader, the
 * ObjectQL stored-row read, the metadata-protocol read, the stored-metadata
 * migration pass — can opt back in. Module-local on purpose, as the artifact
 * door's `DEFAULT_FLIPS_NOT_REPLAYED_HERE` is: this is the seam's own refusal,
 * not a fact about the registry.
 *
 * - `permission-view-all-fields-beside-record-bypass` (protocol 19, ruling of
 *   record 7177446075, option A): writes `viewAllFields: true` beside
 *   `viewAllRecords: true` / `modifyAllRecords: true` so a SOURCE written while
 *   those bits voted on every field keeps its reads. A permission set stored in
 *   `sys_metadata` is read with the 19 meaning instead — View All and Modify
 *   All widen records and cast no field vote — and the row is never rewritten:
 *   Studio saves sets today, so a stored View All set is not evidence of a
 *   pre-19 author, and the rewrite would hand it a field bypass it may never
 *   have meant. The error direction is fewer fields read, never a field
 *   opened; the fix is adding `viewAllFields: true` to the entry through the
 *   metadata API.
 * - `view-forms-to-form-items` (protocol 19, ADR-0159 D7, #37112): moves each
 *   form a stack authors in `views[]` to `forms[]`, and deletes an internal
 *   record form. This seam wraps one row in its own type's collection and
 *   reads that collection back, so the move here would drop every form out of
 *   every stored `view` row — a switched-off public form among them, and with
 *   it the withdrawal that keeps its address closed. Not a default flip but a
 *   move between types, which a one-row seam cannot express. A stored row
 *   keeps its form, read through the projection (ADR-0159 D5), and moves
 *   through the ceremony `os migrate protocol --to 19 --apply` runs
 *   (`applyStoredFormsOf`, card ⑤a), which writes each `form` row and takes
 *   the old-shape member away in one transaction.
 * - `translation-view-form-tails-to-forms` (protocol 19, ADR-0159 D8,
 *   #37112): moves a bundle's `objects.O._views.K.title` / `.submitBehavior`
 *   to `forms['O.K']`. It is the move's companion: a stored `view` row keeps
 *   its form (above), so a stored translation row keeps the `_views` tail that
 *   form is read through. Replayed here, a stored pair's `_views` title would
 *   leave the key the served view reads, and `/meta` and the public form door
 *   would fall back to the override's own text over the pair's translation.
 */
const STORED_ROWS_NOT_REWRITTEN: readonly string[] = [
  'permission-view-all-fields-beside-record-bypass',
  'view-forms-to-form-items',
  'translation-view-form-tails-to-forms',
];

/**
 * Options for {@link applyConversionsToStoredItem} — everything
 * {@link ApplyConversionsOptions} offers except `includeRetired`, which this
 * seam pins to `true` (the whole point of the stored pass; see module doc).
 *
 * `onTodo` rides along unchanged: the stored-metadata migration pass passes it
 * to list the sites a conversion left as stored for want of a lossless rewrite
 * (ADR-0087 D3), which emit no notice and would otherwise read as canonical —
 * and, with it, every shape protocol 18 refuses that no conversion covers
 * (`refused-shapes.ts`: a `controlled_by_parent` object without exactly one
 * required master, a view bound to the retired view-level API source).
 *
 * [#25279] `knownDatasources` rides along with it: a stored object row arrives
 * alone, so the pass hands down the datasource each row names, as the save
 * door resolves it, and the listing judges an `external` binding on a stored
 * or registered managed datasource as that door does.
 */
export type StoredConversionOptions = Omit<ApplyConversionsOptions, 'includeRetired'>;

/** The stack collection a stored row of `type` is wrapped in, or `undefined`. */
function storedCollectionOf(type: string): string | undefined {
  const singular = pluralToSingular(type);
  const plural = singularToPlural(singular);
  return plural !== singular
    ? plural
    : Object.prototype.hasOwnProperty.call(STORED_ONLY_COLLECTIONS, singular) ? STORED_ONLY_COLLECTIONS[singular] : undefined;
}

/**
 * Canonicalize a single stored metadata item of the given type by replaying
 * the **full** ADR-0087 conversion chain (retired entries included) over it.
 *
 * `type` accepts the singular metadata type name (`'object'`, `'view'`,
 * `'action'`, …) or its legacy plural row spelling (`'objects'`) — both map
 * to the stack collection the conversion walkers target. A type with no
 * stack collection (e.g. `'hook'`-adjacent plugin types) and a non-object
 * item pass through unchanged: this seam never manufactures shape.
 *
 * **Answers `undefined` when the row yields no item**: the chain left the
 * collection the row was wrapped in empty, because a conversion deletes what
 * the row is (a stored `action` row of the retired action type, ADR-0160 D7).
 * A caller then registers and serves nothing for the row.
 *
 * Deliberately NOT applied to `'flow'` by the metadata-protocol seams: flows
 * canonicalize at `registerFlow` instead, with the same full-chain policy.
 * (The reason this was first written for — the callout rename's open-namespace
 * conflict guard, which needed the live executor registry — retired with that
 * guard at 18, #23543 F5-http: the engine refuses an executor under a reserved
 * name, so the rename is unconditional and a flow converts here like any other
 * stored item.)
 */
export function applyConversionsToStoredItem<T>(
  type: string,
  item: T,
  options: StoredConversionOptions = {},
): T | undefined {
  if (item == null || typeof item !== 'object' || Array.isArray(item)) return item;
  const collection = storedCollectionOf(type);
  if (!collection) return item;
  const converted = applyConversions(
    { [collection]: [item as Record<string, unknown>] },
    {
      ...options,
      includeRetired: true,
      excludeConversionIds: [...STORED_ROWS_NOT_REWRITTEN, ...(options.excludeConversionIds ?? [])],
    },
  );
  const items = converted[collection];
  // ADR-0160 D7, seventh amendment: a conversion may leave NO item of a row —
  // a stored `action` row whose type is the retired one IS the action
  // the conversion deletes. The seam says so with `undefined`, and its callers
  // register and serve nothing for that row; the row itself stays as stored
  // until it is deleted by name through the metadata API's delete door. A
  // chain that never touched the collection hands it back as it was.
  if (!Array.isArray(items)) return item;
  return items.length > 0 ? (items[0] as T) : undefined;
}

/**
 * ADR-0087 entries that need the WHOLE stored collection, not one row: a
 * one-row seam ({@link applyConversionsToStoredItem}) can only delete what
 * they move, so {@link applyConversionsToStoredItems} replays them once over
 * the batch, after every other entry has run row by row. Each id owes its
 * reason beside it, and its place AFTER the rest of the chain is pinned
 * (`stored-batch.test.ts`: no entry ordered after it touches its keys).
 *
 * - `field-related-list-columns-to-parent` (protocol 19.1, #41415, ruling
 *   7732150933 Q4 and its correction 7732180845): moves a child FK's
 *   `relatedListColumns` onto the PARENT row's `relatedLists` entry for the
 *   list (written with the lists drawn before it and `'*'` after where the
 *   parent names none), or onto the placing group's `tableColumns` where the
 *   parent's `relatedLists` gives the list no tab; the same two-row reason.
 *   Alone, the child row's columns are deleted with a notice naming what to
 *   write. It is ordered first of the batch (6.8), so the title move finds
 *   the entry it wrote and labels it, as in sources.
 * - `field-inline-grid-keys-to-placing-group` (protocol 19.1, #41414, ruling
 *   7732150933 Q4/Q5): moves a child FK's `inlineEdit` / `inlineColumns` /
 *   `inlineAmountField` onto the PARENT object's placing field group. The
 *   value lives on the child's row and lands on the parent's, so only a pass
 *   holding both rows can move it; alone, the child row's keys are deleted
 *   with a notice (the parent is not in its one-row stack).
 * - `field-title-keys-to-parent` (protocol 19.1, #41414 PR 2b): moves a child
 *   FK's `relatedListTitle` onto the parent row's `relatedLists` and its
 *   `inlineTitle` onto the parent's placing group label, and a translation
 *   row's strings for them under the parent; the same two-row reason. A
 *   translation row converts with the object rows `beside` it.
 * - `master-detail-amount-field-defaulted` (protocol 19, #41948, ruling of
 *   record 7884700813): writes the child column an `object-master-detail-form`
 *   `details[]` entry summed as its `amountField`, read off the CHILD object's
 *   relationship field. A stored page row holds no object, so alone the column
 *   is never proven and every such entry stays a TODO; a page row converts with
 *   the object and `object_extension` rows `beside` it, so an entry whose child
 *   is one of those rows gets its column. It is ordered before the two moves
 *   above, so it reads the child FK's `inlineAmountField` before they take it.
 */
const STORED_BATCH_CONVERSIONS: readonly string[] = [
  'field-related-list-columns-to-parent',
  'field-inline-grid-keys-to-placing-group',
  'field-title-keys-to-parent',
  'master-detail-amount-field-defaulted',
];

/** The stack collections a batch is answered for: the rows a batch entry reads or writes. */
const STORED_BATCH_COLLECTIONS: ReadonlySet<string> = new Set(['objects', 'translations', 'pages']);

const ALL_CONVERSION_IDS: readonly string[] = ALL_CONVERSIONS.map((c) => c.id);

/** The ids {@link applyConversionsToStoredItems} replays over the whole batch. */
export function storedBatchConversionIds(): readonly string[] {
  return STORED_BATCH_CONVERSIONS;
}

/**
 * Options for {@link applyConversionsToStoredItems}: the one-row options, with
 * the sinks told which item of the batch a notice or TODO belongs to.
 */
export interface StoredBatchConversionOptions extends Omit<StoredConversionOptions, 'onNotice' | 'onTodo'> {
  /**
   * Each notice, with the index of every item of the batch it is about. A move
   * between two rows (a child's key landing on its parent's group) is reported
   * once, to both: the parent row receives the value, the child row loses it.
   */
  onNotice?: (notice: ConversionNotice, itemIndexes: readonly number[]) => void;
  /**
   * Each TODO, with the index of the item it is about: the rows' own, then each
   * one a batch entry reports over the whole batch (a page row's detail entry
   * whose column the object rows beside it still do not prove).
   */
  onTodo?: (todo: ConversionTodoNotice, itemIndex: number) => void;
  /**
   * Stored rows read beside a batch of ANOTHER type, as context: a batch entry
   * that moves a translation row's strings under the parent reads the child's
   * relationship and the parent's layout off the object rows, and one that
   * writes a page row's `amountField` reads the child object and the extensions
   * of it (#41948). Converted like the batch's own rows; never answered.
   */
  beside?: { readonly objects?: readonly unknown[]; readonly objectExtensions?: readonly unknown[] };
}

/** The `<collection>[N]` indexes a batch notice names, in order, deduplicated. */
function batchIndexesOf(collection: string, ...texts: unknown[]): number[] {
  const out: number[] = [];
  const pattern = new RegExp(`(?:^|[^\\w.])${collection}\\[(\\d+)\\]`, 'g');
  for (const text of texts) {
    if (typeof text !== 'string') continue;
    for (const match of text.matchAll(pattern)) {
      const index = Number(match[1]);
      if (!out.includes(index)) out.push(index);
    }
  }
  return out;
}

/**
 * Canonicalize a BATCH of stored items of one type: every row of the type a
 * door reads together (one environment's active object rows, say). Each item
 * runs the {@link applyConversionsToStoredItem} chain on its own, minus
 * {@link STORED_BATCH_CONVERSIONS}; those then run once over all of them as one
 * stack, so a value that moves from one row onto another lands there instead
 * of being deleted.
 *
 * Answers the items in input order (`undefined` where the chain yields no item
 * of a row, as the one-row seam does). Pure: no row is written. A batch of one
 * answers what the one-row seam answers.
 *
 * The caller decides what a batch is: rows that are served together. Rows in
 * different states (active and draft) are different batches; so are rows of
 * different environments.
 */
export function applyConversionsToStoredItems<T>(
  type: string,
  items: readonly T[],
  options: StoredBatchConversionOptions = {},
): Array<T | undefined> {
  const { onNotice, onTodo, beside, ...rest } = options;
  const exclude = [...STORED_BATCH_CONVERSIONS, ...(rest.excludeConversionIds ?? [])];
  const perRow = items.map((item, index) => applyConversionsToStoredItem(type, item, {
    ...rest,
    excludeConversionIds: exclude,
    ...(onNotice ? { onNotice: (n: ConversionNotice) => onNotice(n, [index]) } : {}),
    ...(onTodo ? { onTodo: (t: ConversionTodoNotice) => onTodo(t, index) } : {}),
  }));
  const collection = storedCollectionOf(type);
  // Every batch entry walks `objects`, `translations` (objects beside) or `pages` (objects and extensions beside).
  if (collection === undefined || !STORED_BATCH_COLLECTIONS.has(collection)) return perRow;
  const batchIds = STORED_BATCH_CONVERSIONS.filter((id) => !(rest.excludeConversionIds ?? []).includes(id));
  if (batchIds.length === 0) return perRow;
  // The stack holds only the rows that yielded an item of a dictionary shape; `at` maps back.
  const isBody = (item: unknown): item is Record<string, unknown> =>
    item != null && typeof item === 'object' && !Array.isArray(item);
  const at: number[] = [];
  const own: Record<string, unknown>[] = [];
  perRow.forEach((item, index) => {
    if (!isBody(item)) return;
    at.push(index);
    own.push(item);
  });
  if (own.length === 0) return perRow;
  // Context rows, converted without the batch entries: a child FK keeps the keys a move takes.
  const besideOf = (rowType: string, rows: readonly unknown[] | undefined): Record<string, unknown>[] =>
    collection === 'objects' ? [] : (rows ?? [])
      .map((o) => applyConversionsToStoredItem(rowType, o, { ...rest, excludeConversionIds: exclude }))
      .filter(isBody);
  const besideObjects = besideOf('object', beside?.objects);
  const stack: Record<string, unknown> = collection === 'objects'
    ? { objects: own }
    : collection === 'translations'
      ? { objects: besideObjects, translations: own }
      : { objects: besideObjects, objectExtensions: besideOf('object_extension', beside?.objectExtensions), pages: own };
  const only = new Set(batchIds);
  const converted = applyConversions(
    stack,
    {
      includeRetired: true,
      excludeConversionIds: ALL_CONVERSION_IDS.filter((id) => !only.has(id)),
      // A batch entry's TODOs only: the rows' own (refused shapes included) were reported row by row.
      ...(onTodo
        ? {
            onTodo: (t: ConversionTodoNotice) => {
              if (!only.has(t.conversionId)) return;
              const index = at[batchIndexesOf(collection, t.path)[0] ?? -1];
              if (index !== undefined) onTodo(t, index);
            },
          }
        : {}),
      ...(onNotice
        ? {
            onNotice: (n: ConversionNotice) => {
              const indexes = batchIndexesOf(collection, n.path, n.from, n.to)
                .map((i) => at[i]).filter((i): i is number => i !== undefined);
              if (indexes.length > 0) onNotice(n, indexes);
            },
          }
        : {}),
    },
  );
  const out = [...perRow];
  const next = Array.isArray(converted[collection]) ? converted[collection] as unknown[] : own;
  at.forEach((index, i) => {
    out[index] = next[i] as T;
  });
  return out;
}
