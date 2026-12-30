/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Which field names of an authored page block the reader is SERVED
 * (objectstack#44800).
 *
 * A field guarded by its own `requiredPermissions` (ADR-0066 D3) is taken out
 * of the object definition and the rows of a reader without that capability,
 * and `/auth/me/permissions` names nothing for it. `checkField` therefore
 * answers "readable", and a block that asks only that draws the field empty,
 * under its raw name. The served definition is the only place the client can
 * see the refusal, so this rule reads that. (A reader who is served the whole
 * definition is told of the refusal by `/auth/me/permissions` itself, and
 * `checkField` answers it: objectstack#46825.)
 *
 * ## A wrong field name must still reach its author
 *
 * A name the served definition lacks is either a refused field or a wrong name.
 * For a list view the server tells the two apart: it drops the refused columns
 * from the view it serves, and the list draws what is still unknown. A page is
 * served as authored, so here the READER tells them apart. One who is served
 * the whole definition is refused nothing, so an unknown name is a wrong one
 * and stays on the page. For anyone else the field is left out.
 */

import { isProjectableField } from './predicate-fields.js';

/**
 * The capabilities whose holder is served an object's whole definition
 * (ADR-0106 D4: `OBJECT_SCHEMA_MASK_EXEMPT_CAPABILITIES` in
 * `@objectstack/metadata-core`). Any one is enough.
 */
const WHOLE_DEFINITION_CAPABILITIES: readonly string[] = ['studio.access', 'setup.access', 'manage_metadata'];

/** The part of `usePermissions()` this rule reads. */
export interface ServedFieldsPrincipal {
  isLoaded: boolean;
  /** Holds ALL of `required`; `true` when the server reported no capabilities. */
  hasCapabilities(required: string[]): boolean;
}

/**
 * The verdict per field name: `false` only for a name this reader's definition
 * lacks. With no definition, no permission answer or no reported capabilities
 * nothing is known to be refused, and every name is served. A path through a
 * relation (`owner.name`) is judged by its first segment.
 */
export function servedFieldTest(
  objectSchema: { fields?: unknown } | null | undefined,
  perms: ServedFieldsPrincipal | null | undefined,
): (name: string) => boolean {
  const fields = objectSchema?.fields;
  if (!fields || typeof fields !== 'object' || !perms?.isLoaded) return () => true;
  if (WHOLE_DEFINITION_CAPABILITIES.some((capability) => perms.hasCapabilities([capability]))) return () => true;
  return (name) => isProjectableField(name.split('.')[0], fields as Record<string, unknown>);
}
