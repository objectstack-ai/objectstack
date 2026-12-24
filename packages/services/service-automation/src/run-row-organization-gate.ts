// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0093 D8.1] Who reads a flow's runs is a member of their organization,
 * at the generic data door too.
 *
 * A run is a `sys_automation_run` row, and the object declares `get` and
 * `list`, so the rows are read there, in a search, an aggregate and a related
 * list, as well as through the run reads (./run-organization-scope.ts). Both
 * keep one line: this gate adds the shared membership condition
 * (`memberOrganizationsWhere`, `@objectstack/core`) to every read of the object
 * a caller's context makes, under every tenancy posture.
 *
 * It adds to a read and never replaces a condition: the object grant and the
 * organization wall answer as before. Not bounded, as on every door that asks
 * the rule: a system context (the run store's own reads among them), platform
 * standing, and a context that names no person. A person who is a member of no
 * organization is served no row, one that names no organization included.
 */

import { memberOrganizationsOf, memberOrganizationsWhere } from '@objectstack/core';

const RUN_OBJECT = 'sys_automation_run';

/** The engine reads the gate narrows; a total and a grouped count are narrowed as the rows are. */
const READS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/** No stored row matches it. */
const NO_ROW: Readonly<Record<string, unknown>> = Object.freeze({ id: '__no_member_organization__' });

/** The one member of the data engine the gate needs. */
export interface MiddlewareEngine {
    registerMiddleware(
        fn: (opCtx: any, next: () => Promise<void>) => Promise<void> | void,
        options?: { object?: string },
    ): void;
}

/** The conjunct a read of run rows for `context` carries, or `undefined` for a caller the rule does not bound. */
export function runRowsWhere(context: unknown): Readonly<Record<string, unknown>> | undefined {
    const organizations = memberOrganizationsOf(context);
    return organizations?.length === 0 ? NO_ROW : memberOrganizationsWhere(organizations);
}

/** Register the gate on `engine`. */
export function bindRunRowOrganizationGate(engine: MiddlewareEngine): void {
    engine.registerMiddleware(async (opCtx, next) => {
        const ast = opCtx?.ast as { where?: unknown } | undefined;
        if (ast && READS.has(opCtx.operation)) {
            const member = runRowsWhere(opCtx.context);
            if (member) ast.where = ast.where ? { $and: [ast.where, member] } : member;
        }
        return next();
    }, { object: RUN_OBJECT });
}
