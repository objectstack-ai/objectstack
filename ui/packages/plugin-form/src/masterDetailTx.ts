/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Pure helpers that turn a master-detail (parent + line items) edit into a flat
 * list of cross-object batch operations. Kept free of React so the build logic
 * is unit-testable in isolation (see ADR-0001). Both <MasterDetailForm> and
 * <LineItemsPanel> build ops here and hand them to `dataSource.batchTransaction`
 * (via `runBatchTransaction`) — the persistence itself lives in the adapter,
 * not here (ObjectStack objectui #2679).
 */

import type { BatchTransactionOperation } from '@object-ui/types';
// `changedFields` is the ONE dirty-field comparison, shared with the edit
// form's own record diff (objectui#10156) — see `isSameStoredValue` there.
import { sanitizeFormData, changedFields } from './sanitize';
import { fieldWriteGate, type FieldWritePrincipal } from './fieldWriteGate';
import { decimalSum, holdsNoInput } from '@object-ui/fields';

export const idOf = (rec: any): string | undefined =>
  rec == null ? undefined : (rec.id ?? rec._id ?? rec.recordId);

/** Optional child object schema (`{ fields }`) used to strip non-writable
 *  values from a child payload before persisting. */
export type ChildSchema = { fields?: Record<string, any> } | null | undefined;

/**
 * Strip computed / read-only / server-managed / unknown fields from a child
 * row's write payload — the same guard the parent form applies via
 * `sanitizeFormData` (ObjectForm). Child rows are seeded from a full record
 * read (`dataSource.find`), so an edit round-trips computed columns (formula /
 * summary) the grid never let the user edit; the server rejects those as
 * unknown/non-writable fields. Gated on a schema being supplied so existing
 * callers that don't pass one keep their exact behavior (incl. sending `id`
 * inside an update payload). A stored client-computed column
 * (`type: currency` + `expression`, e.g. a line `amount`) is intentionally
 * preserved — only true computed *types* / `readonly` / unknown keys are dropped.
 *
 * objectstack#44719 — it also drops the fields this person may not write, by the
 * header form's own `fieldWriteGate`: the create question for a new line, the
 * edit question for a stored one. A new line holds every column of its grid,
 * empty or on its default, and the server refuses the whole save for a field the
 * person may not write, whatever its value. With no resolved principal the
 * payload is the one it was.
 */
const toWritable = (
  data: Record<string, any>,
  detail: BatchDetailInput,
  mode: 'create' | 'edit',
): Record<string, any> => {
  const canEdit = fieldWriteGate(detail.perms, detail.childObject, mode);
  const writable = detail.childSchema ? sanitizeFormData(data, detail.childSchema) : data;
  return canEdit ? Object.fromEntries(Object.entries(writable).filter(([name]) => canEdit(name))) : writable;
};

/**
 * Refuse the server-owned columns on the PARENT payload too.
 *
 * Both production callers hand this builder an already-sanitized payload — the
 * header `<ObjectForm>` sanitizes before it calls its `submitHandler`, and the
 * line-items panel passes a one-field rollup patch. That is the caller's habit,
 * not the builder's contract, and the defect this closes was exactly a payload
 * builder trusting what it was handed (objectui#10108). Passing `null` for the
 * schema applies the name roster alone — no parent schema reaches here, and no
 * business column is touched.
 */
const parentWritable = (data: Record<string, any>): Record<string, any> =>
  sanitizeFormData(data, null);

export interface RowDiff {
  toCreate: Record<string, any>[];
  toUpdate: Record<string, any>[];
  toDelete: string[];
}

/**
 * Diff the current rows against a loaded snapshot. Rows without an id are
 * creates; rows with an id are updates; snapshot ids no longer present are
 * deletes.
 */
export interface BatchDetailInput {
  childObject: string;
  relationshipField: string;
  rows: Record<string, any>[];
  /** When supplied, child write payloads are sanitized against it (drops
   *  computed / read-only / unknown fields). Omit to persist rows as-is. */
  childSchema?: ChildSchema;
  /** Who saves. When resolved, a field this person may not write is left out
   *  of the line's payload. Omit where there is nobody to ask. */
  perms?: FieldWritePrincipal | null;
}

/** Edit-mode detail input: current rows + the loaded snapshot to diff against. */
export interface BatchEditDetailInput extends BatchDetailInput {
  original: Record<string, any>[];
}

/**
 * @deprecated Use {@link BatchTransactionOperation} from `@object-ui/types`.
 * Retained as a structural alias so existing imports keep compiling. The
 * builders below always set `action`, so the widened (optional-action) alias
 * is a superset that costs nothing at the call sites.
 */
export type BatchOp = BatchTransactionOperation;

/**
 * A row that carries no user input — every field is blank once the back-
 * reference FK and id keys are set aside. Computed cells (e.g. amount) read
 * null while their inputs are blank, so they don't count as input. Used to
 * drop the always-present trailing "ghost" line (and any row the user cleared)
 * so it never persists as an empty child record.
 *
 * objectstack#35816 — a line `Add` started on its defaults that nobody has
 * edited (`isUntouchedNewRow`) is blank too: it holds only those defaults. A
 * line the user edited is judged by its values alone, so a value typed back to
 * the default still counts as input.
 *
 * objectstack#44589 — a computed default the form put in a cell is no input
 * either, while the cell still holds it, nor is a computed column of that line.
 * The rule itself is the grid's `holdsNoInput`, which the totals read too.
 */
export function isBlankRow(row: Record<string, any>, relationshipField?: string): boolean {
  return holdsNoInput(row, relationshipField);
}

/**
 * Build cross-object batch operations for an ATOMIC master-detail create:
 * the parent at index 0, then each child with its relationship FK set to
 * `{ $ref: 0 }` so the server resolves it to the parent's generated id inside
 * one transaction (commit all or roll back all).
 */
export function buildMasterDetailBatch(
  parentObject: string,
  parentData: Record<string, any>,
  details: BatchDetailInput[],
): BatchOp[] {
  const ops: BatchOp[] = [{ object: parentObject, action: 'create', data: parentWritable(parentData) }];
  for (const d of details) {
    for (const row of d.rows) {
      if (isBlankRow(row, d.relationshipField)) continue; // skip the ghost/empty line
      // Sanitize business fields, then attach the FK (a schema field, so it
      // survives sanitize anyway — attached explicitly for clarity/safety).
      ops.push({ object: d.childObject, action: 'create', data: { ...toWritable(row, d, 'create'), [d.relationshipField]: { $ref: 0 } } });
    }
  }
  return ops;
}

/**
 * [ADR-0162 D4] Does this header payload put the record into one of its
 * object's closed states? `closedStates` is the object's declaration as the
 * served definition carries it (`{ <select field>: [<closing value>, …] }`):
 * the payload closes the record when it carries a listed field holding one of
 * that field's listed values. A declaration in any other shape closes nothing.
 */
export function closesRecord(parentData: Record<string, any>, closedStates: unknown): boolean {
  if (closedStates === null || typeof closedStates !== 'object' || Array.isArray(closedStates)) return false;
  return Object.entries(closedStates as Record<string, unknown>).some(([field, values]) =>
    Array.isArray(values)
    && Object.prototype.hasOwnProperty.call(parentData, field)
    && typeof parentData[field] === 'string'
    && values.includes(parentData[field]));
}

/** What the edit builder is told about the header object. */
export interface MasterDetailEditOptions {
  /**
   * The header object's `closedStates`, as its served definition carries it.
   * A header write that closes the record is written after every line write
   * ({@link closesRecord}).
   */
  closedStates?: unknown;
}

/**
 * Build cross-object batch operations for an ATOMIC master-detail EDIT: update
 * the existing parent, then per child collection diff the current rows against
 * the loaded snapshot into create / update / delete ops. The parent id is
 * already known, so children reference it directly (no `$ref`). The whole set
 * commits or rolls back as one transaction.
 *
 * `parentData` is what the save writes to the parent. `null` says it writes
 * nothing there, and the batch then carries no parent operation
 * (objectstack#43205): an update holding the parent as first read would reset
 * what another session has changed since.
 *
 * The parent update is index 0, unless it closes the record
 * ({@link closesRecord}, ADR-0162 D4): then it is the LAST operation. Inside
 * one unit of work the closed-state lock is judged on the row as stored when
 * each write reaches it, so a line write after the closing header write would
 * meet a closed record and refuse the whole save. Read the parent's position
 * with {@link editBatchParentIndex}, never as a fixed index.
 */
export function buildMasterDetailEditBatch(
  parentObject: string,
  parentId: string,
  parentData: Record<string, any> | null,
  details: BatchEditDetailInput[],
  options: MasterDetailEditOptions = {},
): BatchOp[] {
  const parentOp: BatchOp | null = parentData
    ? { object: parentObject, action: 'update' as const, id: parentId, data: parentWritable(parentData) }
    : null;
  const closing = !!parentData && closesRecord(parentData, options.closedStates);
  const ops: BatchOp[] = parentOp && !closing ? [parentOp] : [];
  for (const d of details) {
    const withFk = (d.rows || []).map((r) => ({ ...r, [d.relationshipField]: parentId }));
    const { toCreate, toUpdate, toDelete } = diffRows(d.original || [], withFk);
    for (const row of toCreate) {
      if (isBlankRow(row, d.relationshipField)) continue; // skip the ghost/empty line
      // Strip any client-only id so the server generates one.
      const { id: _omit, _id: _omit2, recordId: _omit3, ...clean } = row as any;
      // The parent link is the save's own, set after the strip: a person who may
      // not write that field gets the server's answer, never a line without a parent.
      ops.push({ object: d.childObject, action: 'create', data: { ...toWritable(clean, d, 'create'), [d.relationshipField]: parentId } });
    }
    const originalById = new Map<string, Record<string, any>>();
    for (const r of d.original || []) {
      const rid = idOf(r);
      if (rid) originalById.set(rid, r);
    }
    for (const row of toUpdate) {
      // Route by id; the id is carried separately so sanitize can drop it (and
      // any computed columns) from the data payload without losing the target.
      const rowId = idOf(row)!;
      const before = originalById.get(rowId);
      const writable = toWritable(row, d, 'edit');
      // DIRTY FIELDS ONLY (objectui#10108). Every row of the collection is an
      // "update" — the diff above routes by id, not by whether anything moved —
      // so an untouched row used to be rewritten in full on every save. Against
      // a known snapshot, send what changed; with no snapshot for this id
      // (a row that arrived without one) fall back to the whole payload, which
      // is the prior behaviour and never drops an edit.
      const data = before ? changedFields(writable, before) : writable;
      // Nothing moved on this row: emit no operation at all. A no-op write is
      // not free — it is a full-row write to the server, and it is exactly the
      // write the platform's ownership guard refuses.
      if (before && Object.keys(data).length === 0) continue;
      ops.push({ object: d.childObject, action: 'update', id: rowId, data });
    }
    for (const id of toDelete) {
      ops.push({ object: d.childObject, action: 'delete', id });
    }
  }
  if (parentOp && closing) ops.push(parentOp);
  return ops;
}

/**
 * Where {@link buildMasterDetailEditBatch} put the parent update in `ops`: the
 * update of `parentId` on `parentObject` (0, or last when it closes the
 * record). `-1` when the list holds none: the save writes nothing to the
 * parent.
 */
export function editBatchParentIndex(ops: readonly BatchOp[], parentObject: string, parentId: string): number {
  return ops.findIndex((op) => op.action === 'update' && op.object === parentObject && op.id === parentId);
}

export function diffRows(
  original: Record<string, any>[],
  current: Record<string, any>[],
): RowDiff {
  const currentIds = new Set(current.map(idOf).filter(Boolean) as string[]);
  return {
    toCreate: current.filter((r) => !idOf(r)),
    toUpdate: current.filter((r) => idOf(r)),
    toDelete: (original || [])
      .map(idOf)
      .filter((id): id is string => !!id && !currentIds.has(id)),
  };
}

/**
 * Sum a numeric column across rows (blanks/NaN ignored), exactly
 * (`decimalSum`): a written `totalField` has no more decimals than the amounts.
 *
 * A line the save skips (`isBlankRow`: a seeded `initialRows` line nobody has
 * edited, a line that holds only what the form filled) is skipped here too: a
 * non-zero default amount on such a line would otherwise
 * count in the on-screen subtotal and in a written `totalField` while no
 * child record carries it.
 */
export function sumRows(rows: Record<string, any>[], field: string, relationshipField?: string): number {
  if (!Array.isArray(rows)) return 0;
  return decimalSum(rows.filter((r) => !isBlankRow(r, relationshipField)).map((r) => Number(r?.[field])));
}

