// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The fail-closed object-name guard of every MCP tool that takes an
 * `objectName` (the record tools in `registerObjectTools`, the file tools in
 * `registerFileTools`), answered as an ADR-0112 refusal: a `code` and a
 * `status` beside the sentence, the envelope `codedErrorResult` renders and
 * every refusal thrown by the bridge already carries.
 *
 * The guard answers before any bridge is called, so its refusals never pass
 * through `errorResultFromThrown`; until this module they reached the client
 * as the sentence alone, and a client had to match English prose to tell a
 * system-object refusal from any other failure.
 *
 * The two codes are the standard catalogue's (`StandardErrorCode`), not
 * registered synonyms of it:
 *
 * - a missing `objectName` is `400 MISSING_REQUIRED_FIELD`, the catalogue's
 *   name for a missing request field (the package routes of `@objectstack/rest`
 *   answer the same condition with it);
 * - a `sys_*` object the call may not reach is `403 PERMISSION_DENIED`, the
 *   code this same guard's verdict already carries where the MCP door renders
 *   it for an object the call reaches indirectly: `query_records`' `expand`
 *   and `get_record`'s `related` (`mcp-relation-reads.ts`) and the
 *   `get_record_context` executor (`@objectstack/service-record-context`). The
 *   object a call names is answered as the objects it reaches are.
 *
 * The sentences are unchanged, so a reader of the message reads what it read
 * before.
 */

import { StandardErrorCode } from '@objectstack/spec/api';

/** The guard's refusal: the `error` member of a coded tool error. */
export interface ObjectGuardRefusal {
  readonly code: StandardErrorCode;
  readonly status: number;
  readonly message: string;
}

/**
 * The guard's verdict on `objectName`: `undefined` admits it, a refusal
 * refuses the call before the bridge is asked anything.
 *
 * @param admitSystem the host's `allowSystemObjects` switch: `true` admits a
 *   system object here (the bridge's own gates still run).
 * @param isSystemObject the tool layer's one reading of "a system object", so
 *   this module carries no second spelling of it.
 */
export function objectGuardRefusal(
  objectName: unknown,
  admitSystem: boolean,
  isSystemObject: (name: string) => boolean,
): ObjectGuardRefusal | undefined {
  if (!objectName || typeof objectName !== 'string') {
    return {
      code: StandardErrorCode.enum.MISSING_REQUIRED_FIELD,
      status: 400,
      message: 'objectName is required',
    };
  }
  if (!admitSystem && isSystemObject(objectName)) {
    return {
      code: StandardErrorCode.enum.PERMISSION_DENIED,
      status: 403,
      message: `Object "${objectName}" is a system object and is not exposed via MCP`,
    };
  }
  return undefined;
}
