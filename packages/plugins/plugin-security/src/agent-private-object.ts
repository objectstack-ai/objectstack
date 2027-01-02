// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether the object read or write that was just refused to an assistant is
 * closed by the assistant's ceiling ALONE, because the object is marked
 * `access: { default: 'private' }`.
 *
 * The ceiling sets an OAuth MCP token resolves to (`MCP_AGENT_PERMISSION_SETS`)
 * grant by the `'*'` entry, and that entry does not cover a private object
 * (ADR-0066 D2), so the connection reaches none, whatever its person holds.
 * This module changes nothing of that. It answers one question for the WORDS of
 * the refusal: may they say so?
 *
 * They may only where the person could do the same thing themselves. Said to
 * anybody else, "this object is private" would confirm an object they may not
 * read. So the answer is `true` only when all of these hold, each asked of the
 * sets this call already resolved, through the evaluator that refused it:
 *
 * - the object is private, and the caller acts for a person (ADR-0090 D10) with
 *   nothing but ceiling sets of its own;
 * - reading the object requires no capability: a ceiling holds none, so there
 *   the posture is not the only thing that closes it;
 * - the ceiling grants the operation on an object that is not private. A
 *   read-only connection that asks to write is refused by its scope;
 * - the person's own sets grant reading the object, and the operation.
 */

import type { PermissionSet } from '@objectstack/spec/security';
import { MCP_AGENT_PERMISSION_SETS } from '@objectstack/spec/ai';
import type { PermissionEvaluator } from './permission-evaluator.js';

/** The value of `details.reason` on the refusal {@link closedByAgentCeilingAlone} words. */
export const AGENT_PRIVATE_OBJECT_REASON = 'agent_private_object';

const CEILING_SETS: ReadonlySet<string> = new Set(MCP_AGENT_PERMISSION_SETS);

export function closedByAgentCeilingAlone(
  evaluator: PermissionEvaluator,
  call: {
    readonly operation: string;
    readonly object: string;
    readonly isPrivate: boolean;
    /** The capabilities the object requires for a read (ADR-0066 D3). */
    readonly readCapabilities: readonly string[];
    /** The assistant's own resolved sets. */
    readonly permissionSets: PermissionSet[];
    /** The resolved sets of the person it acts for, when it acts for one. */
    readonly delegatorSets: PermissionSet[] | null | undefined;
  },
): boolean {
  const { operation, object, permissionSets, delegatorSets } = call;
  if (!call.isPrivate || !delegatorSets || permissionSets.length === 0) return false;
  if (!permissionSets.every((set) => CEILING_SETS.has(set.name))) return false;
  if (call.readCapabilities.length > 0) return false;
  if (!evaluator.checkObjectPermission(operation, object, permissionSets, { isPrivate: false })) return false;
  return ['find', operation].every((op) => evaluator.checkObjectPermission(op, object, delegatorSets, { isPrivate: true }));
}
