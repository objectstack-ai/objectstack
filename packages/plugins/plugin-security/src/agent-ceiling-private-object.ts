// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48407] A browser-signed-in assistant follows its person onto private
 * business objects.
 *
 * ADR-0066 D2 keeps a plain `'*'` off an object declared
 * `access: { default: 'private' }`: a person reaches it by a grant that names
 * it. An assistant connected through the OAuth consent carries one of the
 * ceiling sets (`MCP_AGENT_PERMISSION_SETS`), which name no business object, so
 * the same rule kept it off every private object whatever its person held.
 *
 * The maintainer ruled (#48407, 2027-01-02) that the assistant follows the
 * person by default. The ceiling's `'*'` therefore covers a private business
 * object, for the bits it carries and no more: read under read consent, write
 * under write consent. It grants nothing by itself. Every gate asks the
 * person's own sets beside it (ADR-0090 D10), and there D2 is unchanged.
 *
 * The sets are recognised by name. No person or account can hold one
 * (`agent-ceiling-grant-refusal.ts`) and no other set may take its name.
 *
 * ## What stays closed
 *
 * A private SYSTEM object: named `sys_*`, or declaring `isSystem: true`
 * (`isPlatformObjectSchema`, the one spelling of that test). An object whose
 * declaration cannot be read counts as one, so the answer fails closed.
 */

import type { PermissionSet } from '@objectstack/spec/security';
import { MCP_AGENT_PERMISSION_SETS } from '@objectstack/spec/ai';
import { isPlatformObjectSchema } from '@objectstack/spec/data';

/** Reads a registered object's declaration by name; nothing when it is not registered. */
export type ReadObjectDeclaration = (objectName: string) => unknown;

const AGENT_CEILING_SETS: ReadonlySet<string> = new Set<string>(MCP_AGENT_PERMISSION_SETS);

function isBusinessObject(objectName: string, readObject: ReadObjectDeclaration | undefined): boolean {
  if (objectName.startsWith('sys_')) return false;
  const declared = readObject?.(objectName);
  return !!declared && !isPlatformObjectSchema(declared);
}

/** Does this set's plain `'*'` cover the private object `objectName`? Only a ceiling set's does, and only on a business object. */
export function agentCeilingCoversPrivate(
  ps: PermissionSet,
  objectName: string,
  readObject?: ReadObjectDeclaration,
): boolean {
  return AGENT_CEILING_SETS.has(ps.name) && isBusinessObject(objectName, readObject);
}
