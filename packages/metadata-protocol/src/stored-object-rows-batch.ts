// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Stored object rows converted as ONE batch (#41414, contract L2 S1 on PR
 * #42201).
 *
 * A stored row converts alone (`convertStoredItem`): its stack holds that one
 * row. The 19.1 entry `field-inline-grid-keys-to-placing-group` moves a child
 * FK's `inlineEdit` / `inlineColumns` / `inlineAmountField` onto the PARENT
 * object's placing field group, so on one row it can only delete them. The
 * doors that read every object row of the environment together — the boot
 * hydration (`loadMetaFromDb`) and the stored-metadata pass
 * (`migrateStoredMetadata`) — ask this module first: it converts the rows as
 * one batch (`applyConversionsToStoredItems`) and answers, for each row a move
 * touches (the parent that receives a value and the child that gives it), the
 * batch's item and notices. Every other row is absent from the answer, and the
 * door converts it one at a time, as before.
 *
 * Rows are batched by `state`: a draft parent does not receive an active
 * child's values. Nothing here writes; the stored pass's `--apply` re-saves
 * both rows through the save door.
 *
 * Stored translation rows (#41414 PR 2b): the 19.1 entry
 * `field-title-keys-to-parent` moves a child FK's `relatedListTitle` /
 * `inlineTitle` onto the parent, and a bundle's
 * `objects.<child>.fields.<fk>.relatedListTitle` / `.inlineTitle` string to
 * the parent's `_relatedLists.<list>.label` / `_sections.<group>.label`. Where
 * the string goes is read off the object rows, so a translation row converts
 * with the object rows of its `state` BESIDE it (as context, never changed
 * here), and the batch answers each translation row a string moved off. A
 * draft translation row also reads the active row of each object with no
 * draft row (#42373 item 3), so a draft bundle beside active objects moves
 * its strings rather than losing them.
 *
 * Stored page rows (#41948, ruling of record 7884700813): the 19 entry
 * `master-detail-amount-field-defaulted` writes the child column an
 * `object-master-detail-form` `details[]` entry summed as its `amountField`,
 * read off the child object's relationship field. A page row alone holds no
 * object, so every such entry stayed a TODO and its parent total stopped. A
 * page row converts with the object and `object_extension` rows of its `state`
 * BESIDE it, and the batch answers each page row whose entry it converted:
 * an entry whose child is a stored row of the state that proves its column
 * gets `amountField` written; the rest keep their TODO. An object row the
 * door's reads decline ({@link StoredObjectRowsBatchOptions.declinesObjectRow})
 * is not read beside a page.
 */

import {
  applyConversionsToStoredItem,
  applyConversionsToStoredItems,
  storedBatchConversionIds,
  type ConversionNotice,
  type ConversionTodoNotice,
} from '@objectstack/spec';
import { pluralToSingular } from '@objectstack/spec/shared';
import { withDeclaredPageTypeDefault } from './protocol-view-normalization.js';

/** The batch entry a page row converts under (#41948). */
const PAGE_BATCH_CONVERSION = 'master-detail-amount-field-defaulted';

/**
 * A notice of the page batch entry on an `object-master-detail-form` detail
 * entry: the one whose column is read off the object rows beside the page.
 * The entry's `record:line_items` notices need no object row.
 */
const isDetailEntryNotice = (n: ConversionNotice): boolean =>
  n.conversionId === PAGE_BATCH_CONVERSION && /\.details\[\d+\]\.amountField$/.test(n.path);

/** What the batch answers for one row a move touches. */
export interface StoredObjectBatchEntry {
  /** The row's body, converted with the rows of its batch beside it. */
  readonly item: unknown;
  /** Every notice of the row's conversion (the whole chain, the move included). */
  readonly notices: readonly ConversionNotice[];
  /**
   * A page row's TODOs from the batch entries, which replace the one-row
   * conversion's TODOs of those entries (#41948); absent for any other row,
   * where a move adds no TODO.
   */
  readonly todos?: readonly ConversionTodoNotice[];
}

/** A stored `sys_metadata` row, as the doors read it. */
interface StoredRowLike {
  readonly type?: unknown;
  readonly state?: unknown;
  readonly name?: unknown;
  readonly metadata?: unknown;
}

/** What a door tells the batch about the rows it reads. */
export interface StoredObjectRowsBatchOptions {
  /**
   * [#41948] Is a stored object row of this name one the door's reads decline
   * (`isUnservedSealedOverlay`: a code package ships the name, and the stored
   * row is not served)? Such a row is not read beside a page row: the column
   * a detail entry summed is read off the object the runtime serves, never off
   * a row it skips. Absent, every object row is read.
   */
  readonly declinesObjectRow?: (name: string) => boolean;
}

/**
 * The rows of `rows` a cross-row move touches, each with its batch answer.
 * `include` leaves a row out of every batch (a legacy organization's row,
 * which the stored pass never re-saves). Empty when no stored object row
 * carries a key the batch moves.
 */
export function storedObjectRowsBatch<R extends StoredRowLike>(
  rows: readonly R[],
  include: (row: R) => boolean = () => true,
  options: StoredObjectRowsBatchOptions = {},
): Map<R, StoredObjectBatchEntry> {
  const out = new Map<R, StoredObjectBatchEntry>();
  const batches = new Map<string, Array<{ row: R; body: Record<string, unknown> }>>();
  const translationBatches = new Map<string, Array<{ row: R; body: Record<string, unknown> }>>();
  const pageBatches = new Map<string, Array<{ row: R; body: Record<string, unknown> }>>();
  const extensionRows = new Map<string, Array<{ row: R; body: Record<string, unknown> }>>();
  const batchesOf: Readonly<Record<string, typeof batches>> = {
    object: batches,
    translation: translationBatches,
    page: pageBatches,
    object_extension: extensionRows,
  };
  for (const row of rows) {
    const singular = pluralToSingular(String(row.type ?? ''));
    const into = Object.prototype.hasOwnProperty.call(batchesOf, singular) ? batchesOf[singular] : undefined;
    if (!into || !include(row)) continue;
    let body: unknown;
    try {
      body = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    } catch {
      continue; // The door reports an unreadable body itself.
    }
    if (body == null || typeof body !== 'object' || Array.isArray(body)) continue;
    const state = String(row.state ?? 'active');
    const batch = into.get(state) ?? [];
    batch.push({ row, body: body as Record<string, unknown> });
    into.set(state, batch);
  }
  const batchIds = new Set(storedBatchConversionIds());
  for (const batch of batches.values()) {
    const notices: ConversionNotice[][] = batch.map(() => []);
    const moved = new Set<number>();
    const items = applyConversionsToStoredItems('object', batch.map((b) => b.body), {
      onNotice: (notice, indexes) => {
        for (const i of indexes) notices[i]?.push(notice);
        // A notice naming two rows is a move between them.
        if (batchIds.has(notice.conversionId) && indexes.length > 1) for (const i of indexes) moved.add(i);
      },
    });
    for (const i of moved) out.set(batch[i].row, { item: items[i], notices: notices[i] });
  }
  for (const [state, batch] of translationBatches) {
    // #42373 item 3: a draft translation row reads the object rows it would
    // be published beside — its own state's rows, and the active row of every
    // object with no row of its state — so a draft bundle beside active object
    // rows moves its strings instead of losing them. An active row reads only
    // the active rows: a draft object is not what it translates.
    const objects = translationContextObjects(batches, state);
    // No object row to read: no string can move, and the one-row conversion
    // deletes the retired keys as the batch would.
    if (objects.length === 0) continue;
    const notices: ConversionNotice[][] = batch.map(() => []);
    const moved = new Set<number>();
    const items = applyConversionsToStoredItems('translation', batch.map((b) => b.body), {
      beside: { objects },
      onNotice: (notice, indexes) => {
        for (const i of indexes) notices[i]?.push(notice);
        // A string that landed on a parent key (not removed) is a move off
        // the object rows beside the translation row.
        if (batchIds.has(notice.conversionId) && !String(notice.to ?? '').startsWith('(removed')) {
          for (const i of indexes) moved.add(i);
        }
      },
    });
    for (const i of moved) out.set(batch[i].row, { item: items[i], notices: notices[i] });
  }
  for (const [state, batch] of pageBatches) {
    // No object row of the state the door serves: no child can be read, and
    // the one-row conversion leaves the same TODOs the batch would.
    const declines = options.declinesObjectRow;
    const objects = (batches.get(state) ?? [])
      .filter((b) => !declines?.(String(b.row.name ?? b.body.name ?? '')))
      .map((b) => b.body);
    if (objects.length === 0) continue;
    const objectExtensions = extensionRows.get(state)?.map((b) => b.body) ?? [];
    const notices: ConversionNotice[][] = batch.map(() => []);
    const todos: ConversionTodoNotice[][] = batch.map(() => []);
    const converted = new Set<number>();
    const items = applyConversionsToStoredItems('page', batch.map((b) => b.body), {
      beside: { objects, objectExtensions },
      onNotice: (notice, indexes) => {
        for (const i of indexes) {
          notices[i]?.push(notice);
          if (notice.conversionId === PAGE_BATCH_CONVERSION) converted.add(i);
        }
      },
      onTodo: (todo, i) => {
        if (batchIds.has(todo.conversionId)) todos[i]?.push(todo);
      },
    });
    for (const i of converted) out.set(batch[i].row, { item: items[i], notices: notices[i], todos: todos[i] });
  }
  return out;
}

/**
 * The object bodies a translation row of `state` converts beside (#42373 item
 * 3): the rows of its state, then, for a state other than `active`, the
 * active row of each object name no row of the state carries.
 */
function translationContextObjects(
  batches: ReadonlyMap<string, ReadonlyArray<{ row: StoredRowLike; body: Record<string, unknown> }>>,
  state: string,
): Record<string, unknown>[] {
  const own = batches.get(state) ?? [];
  if (state === 'active') return own.map((b) => b.body);
  const nameOf = (b: { row: StoredRowLike; body: Record<string, unknown> }) => String(b.row.name ?? b.body.name ?? '');
  const shadowed = new Set(own.map(nameOf));
  const active = (batches.get('active') ?? []).filter((b) => !shadowed.has(nameOf(b)));
  return [...own, ...active].map((b) => b.body);
}

/**
 * The served body of a row the batch answers, with each notice warned; the
 * remedy names the stored pass only, since a Studio save reads one row and
 * loses the move (#42201 L1 delta N1). `undefined` for a row the batch does
 * not answer (the door converts that one alone).
 */
export function servedFromStoredBatch<R extends StoredRowLike>(
  batch: ReadonlyMap<R, StoredObjectBatchEntry>,
  row: R,
): unknown {
  const entry = batch.get(row);
  if (!entry) return undefined;
  const singular = pluralToSingular(String(row.type ?? ''));
  const translation = singular === 'translation';
  if (singular === 'page') {
    for (const n of entry.notices) {
      console.warn(
        `[Protocol] stored page/${String(row.name ?? '<unnamed>')} carries a pre-protocol shape; ${n.message} `
        + (isDetailEntryNotice(n)
          // The child's one-row delete itself: #42392.
          ? `The row itself is unchanged, and the column is read off the stored object rows beside it: run `
            + `"os migrate meta --stored --apply" to persist it. A Studio edit reads the page alone, without the `
            + `object rows, so it cannot name the column for you. Run the whole pass, pages included (no --type), `
            + `before any edit of the child object: the save door refuses a save of the child until then, and the `
            + `pass's own object rewrite ("--type object" alone) drops the key the column is read from.`
          // Any other notice of the row converts alone too: the one-row read's remedy (`convertStoredItem`).
          : `The row itself is unchanged — re-save it (Studio edit → save, or run `
            + `"os migrate meta --stored --apply") to persist the canonical shape.`),
      );
    }
    // The served page as the one-row read serves it (`convertStoredItem`).
    return withDeclaredPageTypeDefault(singular, entry.item);
  }
  for (const n of entry.notices) {
    console.warn(
      translation
        ? `[Protocol] stored translation/${String(row.name ?? '<unnamed>')} carries a pre-protocol shape; `
          + `${n.message} The row itself is unchanged, and where the string moves is read off the stored object `
          + `rows beside it: run "os migrate meta --stored --apply" to persist it. Do not re-save the row first: `
          + `a save reads it alone, without the object rows, so it drops the string instead of moving it.`
        : `[Protocol] stored object/${String(row.name ?? '<unnamed>')} carries a pre-protocol shape; `
          + `${n.message} The row itself is unchanged, and this move spans two rows (the child that gives the value `
          + `and the parent that receives it): run "os migrate meta --stored --apply" over every type (no --type) `
          + `to persist it on both. Do not edit either row in Studio first: Studio reads one row at a time, so the `
          + `save door refuses a save of the child until the pass has run, and a save of the parent does not carry `
          + `the value.`,
    );
  }
  return entry.item;
}

/**
 * The stored pass's conversion of a row: the batch's item and notices where
 * the batch answers the row, the row's TODOs as its one-row conversion lists
 * them (a move adds no TODO), except that a page row's TODOs of the batch
 * entries are the batch's (#41948: an entry it converted is no longer one);
 * the one-row conversion as is otherwise.
 */
export function withStoredBatch<R extends StoredRowLike>(
  batch: ReadonlyMap<R, StoredObjectBatchEntry>,
  row: R,
  alone: { item: unknown; notices: ConversionNotice[]; todos: ConversionTodoNotice[] },
): { item: unknown; notices: ConversionNotice[]; todos: ConversionTodoNotice[] } {
  const entry = batch.get(row);
  if (!entry) return alone;
  const batchIds = new Set(storedBatchConversionIds());
  const todos = entry.todos === undefined
    ? alone.todos
    : [...alone.todos.filter((t) => !batchIds.has(t.conversionId)), ...entry.todos];
  return { item: entry.item, notices: [...entry.notices], todos };
}

/** A field type whose value names another object: the kind a batch entry moves keys off. */
const RELATIONSHIP_TYPES: ReadonlySet<unknown> = new Set(['lookup', 'master_detail']);

/** A one-row notice about a key of a field of the row itself: `objects[0].fields.FIELD.KEY`. */
const OWN_FIELD_KEY = /^objects\[0\]\.fields\.([^.]+)\.([^.]+)$/;

/**
 * The keys of a stored object row that only the stored pass can place, as
 * `fields.FIELD.KEY` paths; empty when there are none (#42392).
 *
 * A batch entry ({@link storedBatchConversionIds}) moves a key off a child's
 * relationship field onto ANOTHER row (the parent's placing field group, the
 * parent's related-list title), and a stored master-detail page reads the
 * child FK's `inlineAmountField` for the column it summed. A read of the row
 * alone (`convertStoredItem`, the `/meta` item read Studio's object editor
 * saves from) has no other row, so the same entries delete those keys. A save
 * built from that read stores the row without them, and the pass that runs
 * after it has nothing left to move: the parent's group loses the grid and its
 * total, and a page beside the child is converted to sum another column.
 *
 * Read off the one-row seam itself, so the list follows the entries: each
 * notice of a batch entry that {@link batchPassKeyOfNotice} keeps.
 */
export function storedKeysAwaitingBatchPass(body: unknown): string[] {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) return [];
  const out: string[] = [];
  applyConversionsToStoredItem('object', body, {
    onNotice: (notice) => {
      const path = batchPassKeyOfNotice(body, notice);
      if (path !== undefined && !out.includes(path)) out.push(path);
    },
  });
  return out;
}

/**
 * The `fields.FIELD.KEY` path of a one-row conversion notice of a stored
 * object row `body` that deletes a key only the stored pass can place, else
 * `undefined` (#42392). The one filter behind both the save door's refusal
 * ({@link storedKeysAwaitingBatchPass}) and the one-row read's remedy
 * (`convertStoredItem`), so the warning names the refusal exactly where the
 * door makes it.
 *
 * Kept: a notice of a batch entry ({@link storedBatchConversionIds}) about a
 * key of a `lookup` / `master_detail` field of the row itself whose
 * `reference` names another object. Left out, because a re-save of the read
 * loses nothing the pass would place: a key on a field that is not a
 * relationship (the pass deletes it too: it never acted), and a field whose
 * `reference` is the row itself (the one-row read holds the parent then and
 * converts it as the batch does), and the only two `relatedListColumns`
 * shapes the pass deletes whatever the parent row says
 * ({@link deletedWithParentBeside}: columns equal to the child's
 * `highlightFields` led by its name field, or a relationship that derives no
 * list). Every other key is kept, whether the pass then places it or only
 * deletes it, since the body alone does not say which rows the pass reads or
 * what they declare. Kept although the pass places nothing: any key whose
 * parent is not a stored row of the state (a code-defined object); and a
 * `relatedListColumns` whose parent row makes the pass delete it (a
 * `relatedLists` that is not a list, or names other entries but no `'*'` and
 * none that draws the list, with no field group placing it; an entry that
 * declares its own `columns`; a placing group that declares its own
 * `tableColumns`), or a draft child whose parent has only an active row. The
 * save then waits for a pass that deletes the key. Any row that is not an
 * object row answers nothing: its notice paths are not `objects[0].…`.
 */
export function batchPassKeyOfNotice(body: unknown, notice: ConversionNotice): string | undefined {
  if (!storedBatchConversionIds().includes(notice.conversionId)) return undefined;
  if (body == null || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const own = body as { name?: unknown; fields?: unknown };
  const fields = own.fields;
  if (fields == null || typeof fields !== 'object' || Array.isArray(fields)) return undefined;
  const match = OWN_FIELD_KEY.exec(notice.path);
  if (!match) return undefined;
  const def = (fields as Record<string, unknown>)[match[1]] as { type?: unknown; reference?: unknown } | undefined;
  if (!def || !RELATIONSHIP_TYPES.has(def.type) || typeof def.reference !== 'string') return undefined;
  if (def.reference === own.name) return undefined;
  if (match[2] === RELATED_LIST_COLUMNS && deletedWithParentBeside(body, def.reference, notice)) return undefined;
  return `fields.${match[1]}.${match[2]}`;
}

/** The batch entry that moves a child FK's `relatedListColumns` onto the parent (#41415). */
const RELATED_LIST_COLUMNS_CONVERSION = 'field-related-list-columns-to-parent';
const RELATED_LIST_COLUMNS = 'relatedListColumns';

/**
 * Does the stored pass delete this `relatedListColumns` notice's key even with
 * the parent row beside the child? Read off the batch entry itself: the row
 * converts as a batch with a stand-in parent row of the `reference` name, and
 * the entry deletes the key on the child's own path there exactly when it
 * places it nowhere (columns the list derives anyway, a relationship that
 * derives no list); a move is reported on the parent's path instead (#41415,
 * L2 ③ on PR #42445).
 */
function deletedWithParentBeside(body: object, parent: string, notice: ConversionNotice): boolean {
  if (notice.conversionId !== RELATED_LIST_COLUMNS_CONVERSION) return false;
  let deleted = false;
  applyConversionsToStoredItems('object', [body, { name: parent, fields: {} }], {
    onNotice: (n, indexes) => {
      if (n.conversionId === RELATED_LIST_COLUMNS_CONVERSION && n.path === notice.path && !indexes.includes(1)) deleted = true;
    },
  });
  return deleted;
}

/**
 * The save door's refusal of a write over a stored object row that still
 * carries {@link storedKeysAwaitingBatchPass} (#42392): `RESOURCE_CONFLICT`,
 * 409, a refusal from the stored state rather than from the body, which is
 * canonical. It names the keys and the one remedy, the whole stored pass; the
 * same save then succeeds.
 */
export function storedBatchPassPendingRefusal(
  name: string,
  state: 'active' | 'draft',
  paths: readonly string[],
): Error & { code: string; status: number; details: { paths: readonly string[]; state: string } } {
  const err = new Error(
    `object/${name} cannot be saved yet: its stored ${state} row still carries ${paths.join(', ')}, which the `
    + `stored-metadata pass places on the parent object (its placing field group or its related list) and `
    + `which a stored master-detail page reads its summed column from. A save writes this row alone, so it `
    + `would drop them before they are placed, and the pass would find nothing to move. Run `
    + `"os migrate meta --stored --apply" over every type (no --type) first, then save again.`,
  ) as Error & { code: string; status: number; details: { paths: readonly string[]; state: string } };
  err.code = 'RESOURCE_CONFLICT';
  err.status = 409;
  err.details = { paths: [...paths], state };
  return err;
}
