// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which rows of `object` a delete would be refused for, asked before the
 * delete: the read half of the referencing-relations walk, for a caller that
 * deletes a long set in several statements.
 *
 * One `delete()` refuses `DELETE_RESTRICTED` with its own rows intact. A set
 * too long for one statement (a purge of a synced object's rows, ADR-0153 D4)
 * is deleted in batches, and a batch refused half-way leaves the set half
 * deleted. {@link findRestrictingReferences} judges every relation onto
 * `object` as the walk does (`cascadeRelationBehavior`, the required
 * foreign key that cannot be cleared, the dependents probe) and answers the
 * references that would refuse, so such a caller refuses first and deletes
 * nothing.
 *
 * It judges the direct relations only. A row that cascades to a child whose
 * own delete is restricted, and a reference written after the answer, are
 * still refused by the delete itself. A row of `object` that references
 * another through a restricting field is answered too: the batches would
 * delete the two in different statements. The way out of that one is the
 * field's own `deleteBehavior`.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ServiceObject } from '@objectstack/spec/data';
import type { ObjectQL } from './engine.js';
import { CascadePlanningFacet } from './engine-cascade-planning.js';
import { declaredMultiValued } from './engine-top-level.js';

/** One referenced row a delete would be refused for, and the relation that refuses it. */
export interface RestrictingReference {
  /** The row of the object being deleted. */
  id: string;
  /** The object whose rows reference it, and the field they do it by. */
  object: string;
  field: string;
}

/** The engine's own relation readers, private to its class: this module is the engine's, split out for its length. */
interface RelationReaders {
  cascadeRelationBehavior(object: string, child: ServiceObject, fieldName: string, fdef: unknown): string | undefined;
  probeReferencingRowsOfSet(
    childName: string, fieldName: string, fdef: unknown, ids: ReadonlyArray<string | number>, context: ExecutionContext | undefined,
  ): Promise<Map<string, Array<Record<string, unknown>>>>;
}

/** The references that would refuse a delete of the rows `ids` of `object`, at most `limit` of them. */
export async function findRestrictingReferences(
  engine: ObjectQL,
  object: string,
  ids: ReadonlyArray<string>,
  options: { context?: ExecutionContext; limit: number },
): Promise<RestrictingReference[]> {
  const readers = engine as unknown as RelationReaders;
  const found: RestrictingReference[] = [];
  if (ids.length === 0) return found;
  for (const child of engine.registry.getAllObjects()) {
    for (const [field, fdef] of Object.entries((child.fields ?? {}) as Record<string, { type?: unknown; multiple?: unknown; required?: boolean }>)) {
      const behavior = readers.cascadeRelationBehavior(object, child, field, fdef);
      const requiredSetNull = behavior === 'set_null' && fdef.required === true;
      if (behavior !== 'restrict' && !requiredSetNull) continue;
      const multiValued = declaredMultiValued(fdef);
      const rows = await readers.probeReferencingRowsOfSet(child.name, field, fdef, ids, options.context);
      for (const [id, dependents] of rows) {
        // A required multi-value field refuses only where the removal would empty it.
        const refusing = requiredSetNull && multiValued
          ? dependents.filter((row) => CascadePlanningFacet.remainderAfterMemberRemoval(row[field], id).length === 0)
          : dependents;
        if (refusing.length === 0) continue;
        found.push({ id, object: child.name, field });
        if (found.length >= options.limit) return found;
      }
    }
  }
  return found;
}
