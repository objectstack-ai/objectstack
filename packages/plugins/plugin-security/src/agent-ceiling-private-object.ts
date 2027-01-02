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
 * The private-object rule applies to agent principals only. Sets are resolved
 * per request in one place (`resolvePermissionSetsForContextUnmemoized`), and
 * only there, for an agent acting on behalf of a person, are its ceiling sets
 * marked ({@link markAgentCeilings}). The mark is on the resolved copy: the
 * same set resolved for any other request carries none, and D2 holds for it.
 * A copy that loses the mark on its way to the evaluator opens nothing.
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

/** The marked copies, and the copy each resolved set has: one each, so a set keeps its identity across calls. */
const MARKED = new WeakSet<PermissionSet>();
const COPIES = new WeakMap<PermissionSet, PermissionSet>();

/** Is this request an agent's, made on behalf of a person? */
export function isDelegatedAgent(context: any): boolean {
  return context?.principalKind === 'agent' && !!context?.onBehalfOf?.userId;
}

/** The sets resolved for a delegated agent ({@link isDelegatedAgent}), its ceiling sets marked as such. The sets handed in are never changed. */
export function markAgentCeilings(sets: readonly PermissionSet[]): PermissionSet[] {
  return sets.map((set) => {
    if (!AGENT_CEILING_SETS.has(set.name)) return set;
    let copy = COPIES.get(set);
    if (!copy) {
      copy = { ...set };
      COPIES.set(set, copy);
      MARKED.add(copy);
    }
    return copy;
  });
}

/** Does this set's plain `'*'` cover the private object `objectName`? Only a delegated agent's ceiling set does, and only on a business object. */
export function agentCeilingCoversPrivate(
  ps: PermissionSet,
  objectName: string,
  readObject?: ReadObjectDeclaration,
): boolean {
  return MARKED.has(ps) && isBusinessObject(objectName, readObject);
}
