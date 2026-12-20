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
 */

import {
  applyConversionsToStoredItems,
  storedBatchConversionIds,
  type ConversionNotice,
  type ConversionTodoNotice,
} from '@objectstack/spec';
import { pluralToSingular } from '@objectstack/spec/shared';

/** What the batch answers for one row a move touches. */
export interface StoredObjectBatchEntry {
  /** The row's body, converted with the rows of its batch beside it. */
  readonly item: unknown;
  /** Every notice of the row's conversion (the whole chain, the move included). */
  readonly notices: readonly ConversionNotice[];
}

/** A stored `sys_metadata` row, as the doors read it. */
interface StoredRowLike {
  readonly type?: unknown;
  readonly state?: unknown;
  readonly name?: unknown;
  readonly metadata?: unknown;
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
): Map<R, StoredObjectBatchEntry> {
  const out = new Map<R, StoredObjectBatchEntry>();
  const batches = new Map<string, Array<{ row: R; body: Record<string, unknown> }>>();
  for (const row of rows) {
    if (pluralToSingular(String(row.type ?? '')) !== 'object' || !include(row)) continue;
    let body: unknown;
    try {
      body = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    } catch {
      continue; // The door reports an unreadable body itself.
    }
    if (body == null || typeof body !== 'object' || Array.isArray(body)) continue;
    const state = String(row.state ?? 'active');
    const batch = batches.get(state) ?? [];
    batch.push({ row, body: body as Record<string, unknown> });
    batches.set(state, batch);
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
  return out;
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
  for (const n of entry.notices) {
    console.warn(
      `[Protocol] stored object/${String(row.name ?? '<unnamed>')} carries a pre-protocol shape; `
      + `${n.message} The row itself is unchanged, and this move spans two rows (the child that gives the value `
      + `and the parent that receives it): run "os migrate meta --stored --apply" to persist it on both. Do not `
      + `re-save either row in Studio first: Studio reads one row at a time, so a save of the child drops the `
      + `value before the parent holds it, and a save of the parent does not carry it.`,
    );
  }
  return entry.item;
}

/**
 * The stored pass's conversion of a row: the batch's item and notices where
 * the batch answers the row, the row's TODOs as its one-row conversion lists
 * them (the batch moves a key and adds no TODO); the one-row conversion as is
 * otherwise.
 */
export function withStoredBatch<R extends StoredRowLike>(
  batch: ReadonlyMap<R, StoredObjectBatchEntry>,
  row: R,
  alone: { item: unknown; notices: ConversionNotice[]; todos: ConversionTodoNotice[] },
): { item: unknown; notices: ConversionNotice[]; todos: ConversionTodoNotice[] } {
  const entry = batch.get(row);
  return entry ? { item: entry.item, notices: [...entry.notices], todos: alone.todos } : alone;
}
