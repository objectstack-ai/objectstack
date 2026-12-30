/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { parentRelationshipFieldDef, readWithheldFieldNames, servedFieldTest, type FieldContainerLike, type ServedFieldsPrincipal } from '@object-ui/core';

/** The part of a served object definition the list's names are judged by. */
export type ServedDefinition = { name?: string; fields?: FieldContainerLike } | null | undefined;

/**
 * Whether a name is missing from the definition served to this reader
 * (`servedFieldTest`, objectstack#44800): a field they may not use is taken out
 * of it, and the permission answer says nothing about that, so a refused field
 * and a deleted one read the same. A path is judged by its first segment.
 *
 * Nothing is missing for a reader who is served the whole definition (who
 * designs a view, who opens Studio), before the definition and the permission
 * answer are in hand, or from a definition that lists no field. Nor is a
 * platform column, a field a disabled package withholds (the list names it in
 * its own line), or a key of the rows the host handed in.
 */
export function isMissingFromServedDefinition(
  perms: ServedFieldsPrincipal,
  objectName: string | undefined,
  def: ServedDefinition,
  name: string,
  inlineRows?: readonly unknown[] | null,
): boolean {
  const fields = def?.fields;
  if (!fields || typeof fields !== 'object' || Object.keys(fields).length === 0) return false;
  // The definition of the object shown before, until this one's is read.
  if (def.name && objectName && def.name !== objectName) return false;
  const head = name.split('.')[0];
  return !servedFieldTest(def, perms)(head)
    && parentRelationshipFieldDef(fields, head) === undefined
    && !readWithheldFieldNames(def).has(head)
    && !inlineRows?.some((row) => !!row && typeof row === 'object' && head in row);
}
