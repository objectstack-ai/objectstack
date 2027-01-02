// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Can the grid a parent's field group places ever save, for anybody?
 *
 * `relationship/inline-edit-needs-bulk` (`lintInlineEditBulk`) forecasts a 405
 * on the one `/api/v1/batch` the parent's form sends. A grid that is read-only
 * for everybody, always, sends none, so a missing `bulk` refuses nothing.
 * This reads that from declarations alone, and only from ones that cannot
 * change with a record or a reader:
 *
 *  - the parent's `uiReadonlyWhen` is the literal `true`, which locks the
 *    placed lines on every EDIT. Any other predicate may be false somewhere;
 *  - New saves nothing of it. The hand lock never judges a create, so an open
 *    New still offers the lines and saves them with the parent in the batch.
 *    New is closed by the parent's affordances ({@link resolveCrudAffordances})
 *    or by a parent whose `enable.apiMethods` grants no `create`. A child that
 *    grants none offers no Add line, so New then saves the parent alone;
 *  - no field owns a hand lock that can open. A field's own `uiReadonlyWhen`
 *    replaces the object's ({@link effectiveUiReadonlyWhen}), so such a child
 *    field keeps its cell editable on a locked parent, and such a parent field
 *    keeps the parent's own update, which travels in the same batch.
 */

import { effectiveUiReadonlyWhen, fieldStaticallyReadOnlyByHand } from '@objectstack/formula';
import { isApiOperationAllowed, resolveCrudAffordances, resolveEffectiveApiMethods } from '@objectstack/spec/data';
import { recordsOf } from './object-graph.js';

type AnyRec = Record<string, unknown>;

/** What the parent's form can still save of a grid one of its field groups places. */
export type PlacedGridSave =
  /** It may save, or the declarations do not settle it. */
  | 'may-save'
  /** Nothing but New saves it: closing New on the parent would end it. */
  | 'only-on-create'
  /** As `only-on-create`, but New saves the parent alone: the child grants no `create`. */
  | 'only-parent-on-create'
  /** It never saves, for anybody. */
  | 'never';

/** A predicate that is the literal `true`, as a string or in its CEL envelope. */
function isLiteralTrue(predicate: unknown): boolean {
  const source =
    predicate !== null && typeof predicate === 'object' ? (predicate as { source?: unknown }).source : predicate;
  return typeof source === 'string' && source.trim() === 'true';
}

/** Whether some field of `object` may be edited by hand although the object-level lock holds. */
function someFieldCanOpen(object: AnyRec): boolean {
  return recordsOf(object.fields).some((field) => {
    if (fieldStaticallyReadOnlyByHand(field)) return false;
    const own = effectiveUiReadonlyWhen(field, undefined);
    return own !== undefined && !isLiteralTrue(own);
  });
}

/** Whether the object's API grants `create`, the operation the form asks before it offers a new row. */
function grantsCreate(object: AnyRec): boolean {
  return isApiOperationAllowed(
    resolveEffectiveApiMethods(object.enable as Parameters<typeof resolveEffectiveApiMethods>[0]),
    'create',
  );
}

/**
 * What the save of a placed grid can still carry for `target`, the parent or
 * the child, whose `bulk` is in question. `parent` and `child` are read as
 * served (`objectsAsServed`), so a field an extension adds counts.
 */
export function placedGridSave(parent: AnyRec, child: AnyRec, target: 'parent' | 'child'): PlacedGridSave {
  if (!isLiteralTrue(parent.uiReadonlyWhen)) return 'may-save';
  // An opened child cell is saved by a batch that names the child alone; an
  // opened parent field, by one that names the parent alone.
  if (someFieldCanOpen(target === 'parent' ? parent : child)) return 'may-save';
  const newIsOpen =
    resolveCrudAffordances(parent as Parameters<typeof resolveCrudAffordances>[0]).create && grantsCreate(parent);
  if (!newIsOpen) return 'never';
  if (grantsCreate(child)) return 'only-on-create';
  return target === 'parent' ? 'only-parent-on-create' : 'never';
}
