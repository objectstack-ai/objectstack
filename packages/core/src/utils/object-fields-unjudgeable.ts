// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { StandardErrorCode } from '@objectstack/spec/api';
import { resolveDeclaredFieldSet } from '@objectstack/spec/data';

/**
 * The refusal an MCP data tool raises for an object the registry holds but
 * whose field schema this process cannot read — an external-datasource object,
 * or a package object registered with no field schema. A query name cannot be
 * judged against columns that are not declared, and a tool must not serve what
 * it cannot judge. `INVALID_FIELD` / 400, the data door's envelope.
 */
export function objectFieldsUnjudgeableError(object: string, operation: string): Error {
    const err: any = new Error(
        `Cannot ${operation} '${object}': the query was not run. '${object}' exposes no declared field schema `
        + 'to this process, so no query name can be checked against its columns and nothing is served. Declare '
        + "the object's fields (its `fields` map) so its names can be judged. An external-datasource object, or "
        + 'a package object registered with no field schema, reaches this.',
    );
    err.code = StandardErrorCode.enum.INVALID_FIELD;
    err.status = 400;
    err.httpStatus = 400;
    err.object = object;
    return err;
}

/**
 * Refuse a read on an object whose field schema this process cannot read, for
 * an MCP data tool. Three outcomes, by what the registry returns for the name:
 *
 *  - the registry does not hold the name (`schema == null`): the gate passes.
 *    The name may be a mistyped object name the registry holds nothing for, so
 *    the engine verbs settle existence and answer `OBJECT_NOT_FOUND` / 404 —
 *    this gate never turns a name the registry does not hold into a field
 *    refusal.
 *  - the registry holds it with a resolvable field set: the gate passes; the
 *    field-name and field-level guards judge the query.
 *  - the registry holds it WITHOUT a resolvable field set (none, a legacy array
 *    map, an empty one): refused, because no name can be checked against its
 *    columns and the tool must not serve what it cannot judge.
 *
 * A system caller passes throughout: the engine's own internal reads run on
 * objects it may hold no declaration for. Lives in `@objectstack/core`, beside
 * {@link objectPackageDisabledError}, so both MCP transports (the runtime HTTP
 * bridge and the `@objectstack/mcp` stdio bridge) raise the one refusal.
 */
export function assertObjectFieldsJudgeable(
    object: string,
    operation: string,
    schema: unknown,
    context: { isSystem?: unknown } | undefined,
): void {
    if (context?.isSystem === true) return;
    if (schema == null) return;
    if (resolveDeclaredFieldSet(schema)) return;
    throw objectFieldsUnjudgeableError(object, operation);
}
